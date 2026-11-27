import type { FighterInput } from "../input/FighterInput";
import type { Fighter } from "../entities/Fighter";

export type AIDifficulty = "easy" | "medium" | "hard";
export const AI_DIFFICULTIES: readonly AIDifficulty[] = ["easy", "medium", "hard"];

interface DifficultyParams {
  /** How often the CPU rethinks what to do. */
  reactionMs: number;
  /** How long after you start an attack before it can respond. Attacks land about 250 ms in. */
  defenseDelayMs: number;
  attackRangePx: number;
  attackChanceWhenInRange: number;
  jumpChancePerDecision: number;
  retreatHpFraction: number;
  retreatChance: number;
  /** Chance to block an incoming attack. */
  blockChance: number;
  /** Chance to roll through an incoming attack instead. */
  dodgeChance: number;
  /** Chance to spot a low kick (which beats block) and roll instead. */
  readsLowChance: number;
  /** Chance to follow a punch with the combo. */
  comboChance: number;
  /** Chance that a jump turns into the aerial spin. */
  aerialChance: number;
}

const PARAMS: Record<AIDifficulty, DifficultyParams> = {
  easy: {
    reactionMs: 500,
    defenseDelayMs: 320,
    attackRangePx: 130,
    attackChanceWhenInRange: 0.45,
    jumpChancePerDecision: 0.05,
    retreatHpFraction: 0.4,
    retreatChance: 0.5,
    blockChance: 0.15,
    dodgeChance: 0.05,
    readsLowChance: 0.1,
    comboChance: 0.1,
    aerialChance: 0.2,
  },
  medium: {
    reactionMs: 280,
    defenseDelayMs: 180,
    attackRangePx: 130,
    attackChanceWhenInRange: 0.7,
    jumpChancePerDecision: 0.1,
    retreatHpFraction: 0.3,
    retreatChance: 0.35,
    blockChance: 0.4,
    dodgeChance: 0.12,
    readsLowChance: 0.4,
    comboChance: 0.35,
    aerialChance: 0.4,
  },
  hard: {
    reactionMs: 150,
    defenseDelayMs: 90,
    attackRangePx: 140,
    attackChanceWhenInRange: 0.85,
    jumpChancePerDecision: 0.15,
    retreatHpFraction: 0.2,
    retreatChance: 0.2,
    blockChance: 0.6,
    dodgeChance: 0.2,
    readsLowChance: 0.8,
    comboChance: 0.7,
    aerialChance: 0.6,
  },
};

/** Only react to attacks from this close. */
const DEFEND_RANGE_PX = 220;
const AERIAL_RANGE_PX = 170;

type Intent = "approach" | "retreat" | "attack";

export class AIController implements FighterInput {
  leftDown = false;
  rightDown = false;
  crouchDown = false;
  blockDown = false;
  jumpJustPressed = false;
  attack1JustPressed = false;
  attack2JustPressed = false;
  heavyJustPressed = false;
  dodgeJustPressed = false;

  private intent: Intent = "approach";
  private nextDecisionAt = 0;
  private params: DifficultyParams;
  private difficulty: AIDifficulty;

  private sawTargetAttacking = false;
  private defendAt = 0;
  private blockUntil = 0;
  private comboUntil = 0;
  private aerialUntil = 0;

  constructor(
    private readonly self: Fighter,
    private readonly target: Fighter,
    difficulty: AIDifficulty = "medium",
  ) {
    this.difficulty = difficulty;
    this.params = PARAMS[difficulty];
  }

  getDifficulty(): AIDifficulty {
    return this.difficulty;
  }

  setDifficulty(d: AIDifficulty) {
    this.difficulty = d;
    this.params = PARAMS[d];
  }

  update() {
    this.leftDown = false;
    this.rightDown = false;
    this.crouchDown = false;
    this.blockDown = false;
    this.jumpJustPressed = false;
    this.attack1JustPressed = false;
    this.attack2JustPressed = false;
    this.heavyJustPressed = false;
    this.dodgeJustPressed = false;

    if (!this.self.isAlive() || !this.target.isAlive()) return;

    const now = performance.now();
    const dx = this.target.sprite.x - this.self.sprite.x;
    const dist = Math.abs(dx);

    // Notice each new attack from the opponent, then respond after a delay.
    const targetAttacking = this.target.attacking;
    if (targetAttacking && !this.sawTargetAttacking && dist < DEFEND_RANGE_PX) {
      this.defendAt = now + this.params.defenseDelayMs;
    }
    this.sawTargetAttacking = targetAttacking;

    if (this.defendAt && now >= this.defendAt) {
      this.defendAt = 0;
      if (this.target.attacking) this.chooseDefense(now);
    }

    if (now < this.blockUntil) {
      // Keep the guard up while the opponent keeps swinging.
      if (this.target.attacking) this.blockUntil = Math.max(this.blockUntil, now + 120);
      this.blockDown = true;
      return;
    }
    if (this.dodgeJustPressed) return;

    // Follow-ups queued by an earlier decision.
    if (this.comboUntil) {
      if (now > this.comboUntil) {
        this.comboUntil = 0;
      } else if (this.self.state === "idle") {
        // Punch just ended: a second punch inside the window becomes the combo.
        this.comboUntil = 0;
        this.attack1JustPressed = true;
        return;
      }
    }
    if (this.aerialUntil) {
      const airborne = this.self.state === "jump" || this.self.state === "fall";
      if (airborne && dist < AERIAL_RANGE_PX) {
        this.aerialUntil = 0;
        this.attack1JustPressed = true;
        return;
      }
      if (now > this.aerialUntil) this.aerialUntil = 0;
    }

    if (now >= this.nextDecisionAt) {
      this.decide(dist);
      this.nextDecisionAt = now + this.params.reactionMs;

      if (this.intent === "attack") {
        this.pressAttack(now);
        return;
      }
      if (this.intent === "approach" && Math.random() < this.params.jumpChancePerDecision) {
        this.jumpJustPressed = true;
        if (Math.random() < this.params.aerialChance) this.aerialUntil = now + 900;
      }
    }

    if (this.intent === "approach") {
      if (dx < -8) this.leftDown = true;
      else if (dx > 8) this.rightDown = true;
    } else if (this.intent === "retreat") {
      if (dx > 0) this.leftDown = true;
      else this.rightDown = true;
    }
  }

  private chooseDefense(now: number) {
    const p = this.params;
    const r = Math.random();
    const rollThroughLow = this.target.attackIsLow && Math.random() < p.readsLowChance;

    if ((r < p.dodgeChance || rollThroughLow) && this.self.canDodge()) {
      this.dodgeJustPressed = true;
      return;
    }
    if (r < p.dodgeChance + p.blockChance) {
      this.blockUntil = now + 250;
    }
  }

  private pressAttack(now: number) {
    // A staggered opponent is free damage: hit hard.
    if (this.target.state === "guardbreak") {
      this.heavyJustPressed = true;
      return;
    }

    const r = Math.random();
    if (r < 0.15) {
      this.heavyJustPressed = true;
    } else if (r < 0.35) {
      this.crouchDown = true;
      this.attack1JustPressed = true; // crouch + punch = low kick
    } else if (r < 0.65) {
      this.attack2JustPressed = true;
    } else {
      this.attack1JustPressed = true;
      if (Math.random() < this.params.comboChance) this.comboUntil = now + 1100;
    }
  }

  private decide(dist: number) {
    const hpFrac = this.self.hp / this.self.maxHp;

    if (this.target.state === "guardbreak" && dist < this.params.attackRangePx) {
      this.intent = "attack";
      return;
    }

    if (
      hpFrac < this.params.retreatHpFraction &&
      Math.random() < this.params.retreatChance
    ) {
      this.intent = "retreat";
      return;
    }

    if (
      dist < this.params.attackRangePx &&
      Math.random() < this.params.attackChanceWhenInRange
    ) {
      this.intent = "attack";
      return;
    }

    this.intent = "approach";
  }
}
