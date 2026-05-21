import Phaser from "phaser";
import { LobbyScene } from "./scenes/LobbyScene";
import { GameScene } from "./scenes/GameScene";

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: "game",
  width: 960,
  height: 540,
  backgroundColor: "#1a1a1a",
  pixelArt: false,
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  physics: {
    default: "arcade",
    arcade: {
      gravity: { x: 0, y: 1500 },
      debug: false,
    },
  },
  scene: [LobbyScene, GameScene],
});

const lobbyBtn = document.createElement("button");
lobbyBtn.id = "lobby-button";
lobbyBtn.textContent = "LOBBY";
document.body.appendChild(lobbyBtn);

const fullBtn = document.createElement("button");
fullBtn.id = "fullscreen-button";
fullBtn.textContent = "FULL";
document.body.appendChild(fullBtn);

const doc = document as Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element;
  webkitExitFullscreen?: () => Promise<void>;
};
const docEl = document.documentElement as HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void>;
};

const fullscreenSupported = !!(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);
if (!fullscreenSupported) {
  fullBtn.style.display = "none";
}

fullBtn.addEventListener("click", () => {
  const inFullscreen = doc.fullscreenElement || doc.webkitFullscreenElement;
  if (inFullscreen) {
    (doc.exitFullscreen || doc.webkitExitFullscreen)?.call(doc);
  } else {
    (docEl.requestFullscreen || docEl.webkitRequestFullscreen)?.call(docEl);
  }
});

const muteBtn = document.createElement("button");
muteBtn.id = "mute-button";
muteBtn.textContent = "MUSIC";
document.body.appendChild(muteBtn);

const applyMute = (muted: boolean) => {
  game.sound.mute = muted;
  muteBtn.classList.toggle("muted", muted);
  localStorage.setItem("kungfu-mute", muted ? "1" : "0");
};

applyMute(localStorage.getItem("kungfu-mute") === "1");
muteBtn.addEventListener("click", () => applyMute(!game.sound.mute));

lobbyBtn.addEventListener("click", () => {
  if (!game.scene.isActive("GameScene")) return;
  const gameScene = game.scene.getScene("GameScene") as GameScene | null;
  gameScene?.returnToLobby();
});
