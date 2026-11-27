// Wire format shared between the browser client and the Cloudflare relay.
// Keep it small; both directions go over a single WebSocket per client.

export type Role = "host" | "guest";

// === Server -> Client (control plane) ===
export interface ServerJoinedMsg {
  type: "joined";
  role: Role;
}
export interface ServerReadyMsg {
  type: "ready";
}
export interface ServerPeerDisconnectedMsg {
  type: "peer_disconnected";
}
export interface ServerRoomFullMsg {
  type: "room_full";
}
export interface ServerErrorMsg {
  type: "error";
  message: string;
}
export interface ServerAuthFailedMsg {
  type: "auth_failed";
}
/** Sent to someone creating a room whose code is already in use: pick another. */
export interface ServerRoomTakenMsg {
  type: "room_taken";
}
/** Sent to someone joining a code that has no host waiting. */
export interface ServerNoRoomMsg {
  type: "no_room";
}

export type ServerMsg =
  | ServerJoinedMsg
  | ServerReadyMsg
  | ServerPeerDisconnectedMsg
  | ServerRoomFullMsg
  | ServerErrorMsg
  | ServerAuthFailedMsg
  | ServerRoomTakenMsg
  | ServerNoRoomMsg;

// === Game messages (relayed peer-to-peer through the room) ===

// Guest -> Host: raw key state, sent when it changes plus a heartbeat. The
// host turns up-to-down changes into presses (see NetworkInput).
export interface InputMsg {
  type: "input";
  leftDown: boolean;
  rightDown: boolean;
  crouchDown: boolean;
  blockDown: boolean;
  jumpDown: boolean;
  attack1Down: boolean;
  attack2Down: boolean;
  heavyDown: boolean;
  dodgeDown: boolean;
}

// Host -> Guest: full snapshot of both fighters, up to 60 times a second.
export interface FighterSnap {
  x: number;
  y: number;
  facing: 0 | 1; // 0 = right, 1 = left (small ints to keep messages tight)
  state: string;
  anim: string;
  frame: number; // 1-indexed Phaser frame index inside the current anim
  hp: number;
  guard: number;
}

/** A sound the host played: [audio key, volume]. */
export type SfxEvent = [string, number];

export interface StateMsg {
  type: "state";
  p1: FighterSnap;
  p2: FighterSnap;
  gameOver: boolean;
  /** Sounds played since the last snapshot, so the guest hears the fight too. Omitted when none. */
  sfx?: SfxEvent[];
}

// Host -> Guest, once at the start of a match: match settings both sides must share.
export interface SetupMsg {
  type: "setup";
  background: string;
}

export type GameMsg = InputMsg | StateMsg | SetupMsg;
export type AnyMsg = ServerMsg | GameMsg;

export const ROOM_CODE_CHARS = "0123456789";
export const ROOM_CODE_LENGTH = 2;

export function generateRoomCode(): string {
  let s = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    s += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
  }
  return s;
}

export function isValidRoomCode(s: string): boolean {
  if (s.length !== ROOM_CODE_LENGTH) return false;
  return s.split("").every((c) => ROOM_CODE_CHARS.includes(c));
}
