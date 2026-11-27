import Phaser from "phaser";
import type { FighterInput } from "../input/FighterInput";

export type FighterStateName =
  | "idle"
  | "run"
  | "jump"
  | "fall"
  | "attack1"
  | "attack2"
  | "hit"
  | "death"
  | "victory"
  | "knockdown"
  | "guardbreak"
  | "crouch"
  | "lowkick"
  | "block"
  | "dodge"
  | "heavy"
  | "combo"
  | "downsmash";

export interface FighterConfig {
  spriteKey: string;
  facing: "left" | "right";
  speed: number;
  jumpVelocity: number;
  hp: number;
  scale: number;
  bodySize: { w: number; h: number };
  bodyOffset: { x: number; y: number };
  attackReach: number;
  attackDamage: number;
  tint?: number;
}

export interface FighterSnapshot {
  x: number;
  y: number;
  facing: 0 | 1;
  state: string;
  anim: string;
  frame: number;
  hp: number;
  guard?: number;
}

const ATTACK_DAMAGE = 10;
export const MAX_GUARD = 100;

/** Knockback slows by this factor per 1/60 s, whatever the screen's refresh rate. */
const KNOCKBACK_DECAY_PER_60TH = 0.9;
const MS_PER_60TH = 1000 / 60;

const ATTACK_STATES: readonly FighterStateName[] = [
  "attack1",
  "attack2",
  "lowkick",
  "heavy",
  "combo",
  "downsmash",
];

/** States where the fighter is sliding from a hit or roll and ignores input. */
const SLIDE_STATES: readonly FighterStateName[] = ["hit", "knockdown", "dodge", "guardbreak"];

export class Fighter {
  readonly sprite: Phaser.Physics.Arcade.Sprite;
  readonly maxHp: number;
  hp: number;
  guard = MAX_GUARD;
  facing: "left" | "right";
  state: FighterStateName = "idle";
  /** Called for every sound this fighter plays; the online host forwards them to the guest. */
  onSfx?: (key: string, volume: number) => void;

  private input?: FighterInput;
  private opponent?: Fighter;
  private readonly spriteKey: string;
  private readonly speed: number;
  private readonly jumpVelocity: number;
  private readonly attackReach: number;
  private readonly attackDamage: number;
  private isAttacking = false;
  private attackHasLanded = false;
  private currentAttackDamage = 0;
  private currentAttackLow = false;
  private lastPunchEndedAt = 0;
  private lastDodgeAt = 0;
  private lastBlockedAt = 0;
  private lastFootstepAt = 0;
  private wasOnFloor = true;

  /** Measured from the start of the roll (about 615 ms long), so roughly 0.5 s of recovery. */
  private static readonly DODGE_COOLDOWN_MS = 1100;
  /** Only the first half of the roll avoids hits. */
  private static readonly DODGE_INVULN_MS = 300;
  private static readonly COMBO_WINDOW_MS = 400;
  /** Guard lost per point of blocked damage: three punches or two heavies break it. */
  private static readonly GUARD_COST_PER_DAMAGE = 3;
  /** Share of a blocked hit's damage that still gets through. */
  private static readonly CHIP_FRACTION = 0.2;
  private static readonly GUARD_REGEN_PER_SEC = 30;
  private static readonly GUARD_REGEN_DELAY_MS = 600;
  /** After a guard break, blocking needs this much guard back. */
  private static readonly GUARD_MIN_TO_BLOCK = 25;

  constructor(scene: Phaser.Scene, x: number, y: number, config: FighterConfig) {
    this.sprite = scene.physics.add.sprite(x, y, `${config.spriteKey}-idle`);
    this.sprite.setScale(config.scale);

    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    body.setSize(config.bodySize.w, config.bodySize.h);
    body.setOffset(config.bodyOffset.x, config.bodyOffset.y);
    body.setCollideWorldBounds(true);

    this.facing = config.facing;
    this.spriteKey = config.spriteKey;
    this.speed = config.speed;
    this.jumpVelocity = config.jumpVelocity;
    this.attackReach = config.attackReach;
    this.attackDamage = config.attackDamage ?? ATTACK_DAMAGE;
    this.hp = config.hp;
    this.maxHp = config.hp;

    if (config.tint !== undefined) {
      this.sprite.setTint(config.tint);
    }

    this.applyFacing();
    this.playAnim("idle");

    this.sprite.on(
      Phaser.Animations.Events.ANIMATION_COMPLETE,
      (anim: Phaser.Animations.Animation) => {
        const ended = (s: FighterStateName) => anim.key === `${this.spriteKey}-${s}`;

        if (ATTACK_STATES.some(ended)) {
          if (ended("attack1")) {
            this.lastPunchEndedAt = performance.now();
          }
          if (!this.attackHasLanded) {
            this.playSfx("sfx-whiff", 0.4);
          }
          this.isAttacking = false;
          this.attackHasLanded = false;
          if (ATTACK_STATES.includes(this.state)) {
            this.toIdle();
          }
        }
        for (const s of SLIDE_STATES) {
          if (ended(s) && this.state === s) this.toIdle();
        }
        if (ended("death") || ended("victory")) {
          this.sprite.anims.pause();
        }
      },
    );
  }

  setInput(i: FighterInput) {
    this.input = i;
  }

  getInput(): FighterInput | undefined {
    return this.input;
  }

  setOpponent(o: Fighter) {
    this.opponent = o;
  }

  isAlive(): boolean {
    return this.state !== "death";
  }

  /** True while an attack animation is playing (used by the CPU to react). */
  get attacking(): boolean {
    return this.isAttacking;
  }

  /** True while a low kick is playing; standing block can't stop it. */
  get attackIsLow(): boolean {
    return this.isAttacking && this.currentAttackLow;
  }

  canDodge(): boolean {
    return performance.now() - this.lastDodgeAt >= Fighter.DODGE_COOLDOWN_MS;
  }

  enterVictory() {
    if (this.state === "death" || this.state === "victory") return;
    this.state = "victory";
    this.isAttacking = false;
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    body.setVelocityX(0);
    this.sprite.play(`${this.spriteKey}-victory`);
    this.playSfx("sfx-victory", 0.8);
  }

  /**
   * For online guest mode: snap the visible fighter to the host's
   * authoritative state. Does NOT advance the state machine — caller is
   * responsible for not calling update() on this fighter.
   */
  applyRemoteState(snap: FighterSnapshot) {
    this.sprite.setPosition(snap.x, snap.y);
    this.facing = snap.facing === 1 ? "left" : "right";
    this.sprite.setFlipX(this.facing === "left");
    this.hp = snap.hp;
    if (snap.guard !== undefined) this.guard = snap.guard;
    this.state = snap.state as FighterStateName;

    if (snap.anim && this.sprite.anims.currentAnim?.key !== snap.anim) {
      this.sprite.play(snap.anim);
    }
    const currentAnim = this.sprite.anims.currentAnim;
    if (currentAnim && snap.frame >= 1) {
      const target = currentAnim.frames[snap.frame - 1];
      if (target) this.sprite.anims.setCurrentFrame(target);
    }
  }

  /** Disable physics simulation; used on guest where positions come from host. */
  disablePhysics() {
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    body.setAllowGravity(false);
    body.setVelocity(0, 0);
    body.enable = false;
  }

  /** @param deltaMs time since the last frame, so behaviour is the same at 60 Hz and 120 Hz. */
  update(deltaMs: number = MS_PER_60TH) {
    if (this.state === "death" || this.state === "victory") return;

    const body = this.sprite.body as Phaser.Physics.Arcade.Body;

    this.regenGuard(deltaMs);

    const onFloor = body.onFloor();
    if (onFloor && !this.wasOnFloor) {
      this.playSfx("sfx-land", 0.5);
    }
    this.wasOnFloor = onFloor;

    if (this.opponent && !this.opponent.isAlive()) {
      body.setVelocityX(0);
      this.state = "victory";
      this.sprite.play(`${this.spriteKey}-victory`);
      this.applyFacing();
      return;
    }

    if (this.opponent && body.onFloor() && !this.isAttacking && this.state !== "hit") {
      this.facing = this.opponent.sprite.x < this.sprite.x ? "left" : "right";
    }

    if (SLIDE_STATES.includes(this.state)) {
      // Knockback / dodge velocity decays naturally rather than being zeroed
      const decay = Math.pow(KNOCKBACK_DECAY_PER_60TH, deltaMs / MS_PER_60TH);
      const decayed = body.velocity.x * decay;
      body.setVelocityX(Math.abs(decayed) < 5 ? 0 : decayed);
      this.applyFacing();
      return;
    }

    if (this.isAttacking) {
      body.setVelocityX(0);
      this.checkAttackHit();
      this.applyFacing();
      return;
    }

    if (!this.input) {
      body.setVelocityX(0);
      if (body.onFloor()) this.transitionTo("idle");
      this.applyFacing();
      return;
    }

    // Dodge — edge-triggered, top priority among inputs (cancels into roll)
    if (this.input.dodgeJustPressed && body.onFloor() && this.canDodge()) {
      this.startDodge();
      return;
    }

    // Block — held key, locks the fighter while it has guard left
    const canBlock = this.state === "block" || this.guard >= Fighter.GUARD_MIN_TO_BLOCK;
    if (this.input.blockDown && body.onFloor() && canBlock) {
      body.setVelocityX(0);
      this.transitionTo("block");
      this.applyFacing();
      return;
    }

    // Crouch — held key, locks horizontal movement, enables LowKick variant
    if (this.input.crouchDown && body.onFloor()) {
      body.setVelocityX(0);
      if (this.input.attack1JustPressed) {
        this.startLowKick();
        return;
      }
      this.transitionTo("crouch");
      this.applyFacing();
      return;
    }

    if (body.onFloor()) {
      if (this.input.heavyJustPressed) {
        this.startHeavy();
        return;
      }
      if (this.input.attack1JustPressed) {
        const sinceLastPunch = performance.now() - this.lastPunchEndedAt;
        if (sinceLastPunch <= Fighter.COMBO_WINDOW_MS) {
          this.startCombo();
        } else {
          this.startAttack(1);
        }
        return;
      }
      if (this.input.attack2JustPressed) {
        this.startAttack(2);
        return;
      }
    } else if (this.input.attack1JustPressed) {
      // Airborne + Punch = DownSmash (aerial spin)
      this.startDownSmash();
      return;
    }

    if (this.input.jumpJustPressed && body.onFloor()) {
      body.setVelocityY(this.jumpVelocity);
      this.playSfx("sfx-jump", 0.4);
    }

    const left = this.input.leftDown;
    const right = this.input.rightDown;
    if (left && !right) {
      body.setVelocityX(-this.speed);
    } else if (right && !left) {
      body.setVelocityX(this.speed);
    } else {
      body.setVelocityX(0);
    }

    if (!body.onFloor()) {
      this.transitionTo(body.velocity.y < 0 ? "jump" : "fall");
    } else if (body.velocity.x !== 0) {
      this.transitionTo("run");
    } else {
      this.transitionTo("idle");
    }

    if (this.state === "run") {
      const now = performance.now();
      if (now - this.lastFootstepAt > 350) {
        this.lastFootstepAt = now;
        this.playSfx("sfx-footstep", 0.25);
      }
    }

    this.applyFacing();
  }

  takeHit(damage: number, low = false) {
    if (this.state === "death") return;

    // Only the start of a roll avoids hits; the tail end can be punished.
    if (
      this.state === "dodge" &&
      performance.now() - this.lastDodgeAt < Fighter.DODGE_INVULN_MS
    ) {
      return;
    }

    // Standing block stops high and mid attacks but not low kicks. Each
    // blocked hit lets a little damage through and wears the guard down.
    if (this.state === "block" && !low) {
      this.lastBlockedAt = performance.now();
      this.guard -= damage * Fighter.GUARD_COST_PER_DAMAGE;
      this.hp = Math.max(0, this.hp - Math.ceil(damage * Fighter.CHIP_FRACTION));
      if (this.hp <= 0) {
        this.die();
      } else if (this.guard <= 0) {
        this.guard = 0;
        this.guardBreak();
      } else {
        this.playSfx("sfx-block", 0.5);
      }
      return;
    }

    this.hp -= damage;
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;

    if (this.hp <= 0) {
      this.die();
    } else if (damage >= 20) {
      this.state = "knockdown";
      this.isAttacking = false;
      body.setVelocityX(this.knockbackDir() * 350);
      this.sprite.play(`${this.spriteKey}-knockdown`);
      this.playSfx("sfx-hit-heavy", 0.8);
      // Body-hits-floor thud follows the impact; delay matches mid-anim.
      this.sprite.scene.time.delayedCall(400, () => this.playSfx("sfx-knockdown", 0.6));
    } else {
      this.state = "hit";
      this.isAttacking = false;
      body.setVelocityX(this.knockbackDir() * 200);
      this.sprite.play(`${this.spriteKey}-hit`);
      this.playSfx("sfx-hit-light", 0.7);
    }
  }

  getHurtbox(): Phaser.Geom.Rectangle {
    const w = 70;
    const h = 140;
    return new Phaser.Geom.Rectangle(this.sprite.x - w / 2, this.sprite.y - 80, w, h);
  }

  /** Push away from the attacker. */
  private knockbackDir(): 1 | -1 {
    return this.opponent && this.opponent.sprite.x < this.sprite.x ? 1 : -1;
  }

  private die() {
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    this.hp = 0;
    this.state = "death";
    this.isAttacking = false;
    body.setVelocityX(0); // corpse does not slide
    this.sprite.play(`${this.spriteKey}-death`);
    this.playSfx("sfx-ko", 0.9);
    // The killing blow happens on the attacker's frame; gameOver will
    // halt fighter.update() next frame, so trigger victory on the
    // survivor right now while we still have the chance.
    if (this.opponent && this.opponent.isAlive()) {
      this.opponent.enterVictory();
    }
  }

  /** Guard ran out: stagger, open to a punish. */
  private guardBreak() {
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    this.state = "guardbreak";
    this.isAttacking = false;
    body.setVelocityX(this.knockbackDir() * 150);
    this.sprite.play(`${this.spriteKey}-guardbreak`);
    this.playSfx("sfx-hit-heavy", 0.7);
  }

  private regenGuard(deltaMs: number) {
    if (this.guard >= MAX_GUARD || this.state === "block") return;
    if (performance.now() - this.lastBlockedAt < Fighter.GUARD_REGEN_DELAY_MS) return;
    this.guard = Math.min(MAX_GUARD, this.guard + (Fighter.GUARD_REGEN_PER_SEC * deltaMs) / 1000);
  }

  private getAttackHitbox(): Phaser.Geom.Rectangle {
    const w = this.attackReach;
    const h = 90;
    const x = this.facing === "right" ? this.sprite.x : this.sprite.x - w;
    const y = this.sprite.y - 50;
    return new Phaser.Geom.Rectangle(x, y, w, h);
  }

  private checkAttackHit() {
    if (this.attackHasLanded || !this.opponent || !this.opponent.isAlive()) return;

    const frame = this.sprite.anims.currentFrame;
    const anim = this.sprite.anims.currentAnim;
    if (!frame || !anim) return;

    const total = anim.frames.length;
    const activeStart = Math.max(1, Math.floor(total * 0.4));
    const activeEnd = Math.max(activeStart, Math.floor(total * 0.75));
    if (frame.index < activeStart || frame.index > activeEnd) return;

    const myHit = this.getAttackHitbox();
    const oppHurt = this.opponent.getHurtbox();
    if (Phaser.Geom.Intersects.RectangleToRectangle(myHit, oppHurt)) {
      this.attackHasLanded = true;
      this.opponent.takeHit(this.currentAttackDamage, this.currentAttackLow);
    }
  }

  private toIdle() {
    this.state = "idle";
    this.playAnim("idle");
  }

  private transitionTo(s: FighterStateName) {
    if (this.state === s) return;
    if (s === "crouch") this.playSfx("sfx-crouch", 0.3);
    this.state = s;
    this.playAnim(s);
  }

  private playAnim(s: FighterStateName) {
    this.sprite.play(`${this.spriteKey}-${s}`, true);
  }

  private applyFacing() {
    this.sprite.setFlipX(this.facing === "left");
  }

  private beginAttack(state: FighterStateName, damage: number, low = false) {
    this.isAttacking = true;
    this.attackHasLanded = false;
    this.currentAttackDamage = damage;
    this.currentAttackLow = low;
    this.state = state;
    this.sprite.play(`${this.spriteKey}-${state}`);
  }

  private startAttack(which: 1 | 2) {
    this.beginAttack(which === 1 ? "attack1" : "attack2", this.attackDamage);
    (this.sprite.body as Phaser.Physics.Arcade.Body).setVelocityX(0);
  }

  private startLowKick() {
    this.beginAttack("lowkick", this.attackDamage, true);
    (this.sprite.body as Phaser.Physics.Arcade.Body).setVelocityX(0);
  }

  private startHeavy() {
    this.beginAttack("heavy", 25);
    (this.sprite.body as Phaser.Physics.Arcade.Body).setVelocityX(0);
  }

  private startDownSmash() {
    this.beginAttack("downsmash", 20);
    // The anim is a leap-into-aerial-spin (NOT a downward slam, despite
    // the name). Give an upward impulse so the spin frames play at
    // altitude; gravity brings the fighter back down to land naturally.
    (this.sprite.body as Phaser.Physics.Arcade.Body).setVelocityY(-300);
    this.playSfx("sfx-spin-attack", 0.7);
  }

  private startCombo() {
    this.beginAttack("combo", 20);
    this.lastPunchEndedAt = 0; // can't combo from a combo
    (this.sprite.body as Phaser.Physics.Arcade.Body).setVelocityX(0);
  }

  private startDodge() {
    this.lastDodgeAt = performance.now();
    this.state = "dodge";
    this.isAttacking = false;
    this.sprite.play(`${this.spriteKey}-dodge`);
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    const dir = this.facing === "right" ? 1 : -1;
    body.setVelocityX(dir * 800);
    this.playSfx("sfx-dodge", 0.6);
  }

  private playSfx(key: string, volume = 0.7) {
    this.onSfx?.(key, volume);
    const scene = this.sprite.scene;
    if (scene.cache.audio.has(key)) {
      scene.sound.play(key, { volume });
    }
  }
}
