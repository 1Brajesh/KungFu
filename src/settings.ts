import { AI_DIFFICULTIES, type AIDifficulty } from "./ai/AIController";

const DIFFICULTY_KEY = "kungfu-cpu-difficulty";

/** The CPU difficulty picked in the lobby, remembered in this browser. */
export function loadDifficulty(): AIDifficulty {
  try {
    const saved = localStorage.getItem(DIFFICULTY_KEY);
    if (saved && (AI_DIFFICULTIES as readonly string[]).includes(saved)) {
      return saved as AIDifficulty;
    }
  } catch {
    // storage blocked (private mode); fall through to the default
  }
  return "medium";
}

export function saveDifficulty(d: AIDifficulty) {
  try {
    localStorage.setItem(DIFFICULTY_KEY, d);
  } catch {
    // not remembered; harmless
  }
}

const MUTE_KEY = "kungfu-mute";
const HOST_TOKEN_KEY = "kungfu-host-token";

// Storage can throw (blocked site data, some private modes), so every access is guarded.
function readItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeItem(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // not remembered; harmless
  }
}

export const loadMuted = (): boolean => readItem(MUTE_KEY) === "1";
export const saveMuted = (muted: boolean) => writeItem(MUTE_KEY, muted ? "1" : "0");

export const loadHostToken = (): string => readItem(HOST_TOKEN_KEY) ?? "";
export const saveHostToken = (token: string) => writeItem(HOST_TOKEN_KEY, token);
export const clearHostToken = () => writeItem(HOST_TOKEN_KEY, null);
