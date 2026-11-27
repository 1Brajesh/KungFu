import type { FighterInput } from "../input/FighterInput";
import type { InputMsg } from "./Protocol";

type EdgeKey = "jump" | "attack1" | "attack2" | "heavy" | "dodge";

const EDGE_FIELDS: Record<EdgeKey, keyof InputMsg> = {
  jump: "jumpDown",
  attack1: "attack1Down",
  attack2: "attack2Down",
  heavy: "heavyDown",
  dodge: "dodgeDown",
};

const EDGE_KEYS = Object.keys(EDGE_FIELDS) as EdgeKey[];

const noEdges = (): Record<EdgeKey, boolean> => ({
  jump: false,
  attack1: false,
  attack2: false,
  heavy: false,
  dodge: false,
});

/**
 * FighterInput driven by remote input messages.
 *
 * The wire format only carries "is this key currently down" booleans (see
 * `InputMsg`). Presses are detected per message, not per frame, and held
 * until the next update(). A quick tap whose press and release both arrive
 * between two host frames still counts.
 */
export class NetworkInput implements FighterInput {
  leftDown = false;
  rightDown = false;
  crouchDown = false;
  blockDown = false;
  jumpJustPressed = false;
  attack1JustPressed = false;
  attack2JustPressed = false;
  heavyJustPressed = false;
  dodgeJustPressed = false;

  private latest: InputMsg | null = null;
  private lastHeld = noEdges();
  private pressed = noEdges();

  applyMessage(msg: InputMsg) {
    this.latest = msg;
    for (const k of EDGE_KEYS) {
      const down = msg[EDGE_FIELDS[k]] === true;
      if (down && !this.lastHeld[k]) this.pressed[k] = true;
      this.lastHeld[k] = down;
    }
  }

  update() {
    const m = this.latest;
    this.leftDown = !!m?.leftDown;
    this.rightDown = !!m?.rightDown;
    this.crouchDown = !!m?.crouchDown;
    this.blockDown = !!m?.blockDown;

    this.jumpJustPressed = this.pressed.jump;
    this.attack1JustPressed = this.pressed.attack1;
    this.attack2JustPressed = this.pressed.attack2;
    this.heavyJustPressed = this.pressed.heavy;
    this.dodgeJustPressed = this.pressed.dodge;
    this.pressed = noEdges();
  }
}
