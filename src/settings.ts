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
