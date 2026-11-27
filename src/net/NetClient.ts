import type {
  AnyMsg,
  GameMsg,
  InputMsg,
  Role,
  ServerMsg,
  SetupMsg,
  StateMsg,
} from "./Protocol";

const RELAY_URL =
  (import.meta.env.VITE_RELAY_URL as string | undefined) ||
  "wss://kungfu-relay.engineerbk.workers.dev";

export type ConnectionState = "idle" | "connecting" | "waiting" | "ready" | "closed";

export interface ConnectOptions {
  /** Host password, needed only when creating a room. */
  token?: string;
  /** Create a new room (host) instead of joining one (guest). */
  create?: boolean;
}

export class NetClient {
  private ws: WebSocket | null = null;
  /** Set when we close on purpose, so onClose only reports unexpected drops. */
  private closedByUs = false;
  state: ConnectionState = "idle";
  role: Role | null = null;
  code: string | null = null;

  // Callbacks (set by consumers)
  onJoined?: (role: Role) => void;
  onReady?: () => void;
  onPeerDisconnected?: () => void;
  onClose?: () => void;
  onError?: (message: string) => void;
  /** The code picked for a new room is already in use. */
  onRoomTaken?: () => void;
  onInput?: (msg: InputMsg) => void;
  onState?: (msg: StateMsg) => void;
  onSetup?: (msg: SetupMsg) => void;
  /** Kept because the host's setup can arrive before the guest's game scene is listening. */
  setup: SetupMsg | null = null;

  connect(code: string, opts: ConnectOptions = {}): Promise<void> {
    this.code = code;
    this.state = "connecting";
    const params = new URLSearchParams();
    if (opts.create) params.set("create", "1");
    if (opts.token) params.set("token", opts.token);
    const qs = params.toString() ? `?${params}` : "";
    const url = `${RELAY_URL}/${encodeURIComponent(code)}${qs}`;
    return new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;

      const settleOpen = () => resolve();
      const settleErr = () => {
        this.state = "closed";
        reject(new Error("WebSocket failed to connect"));
        ws.removeEventListener("error", settleErr);
        ws.removeEventListener("open", settleOpen);
      };

      ws.addEventListener("open", settleOpen, { once: true });
      ws.addEventListener("error", settleErr);

      ws.addEventListener("message", (event) => {
        let msg: AnyMsg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        this.handleMessage(msg);
      });

      ws.addEventListener("close", () => {
        this.state = "closed";
        if (!this.closedByUs) this.onClose?.();
      });
    });
  }

  private handleMessage(msg: AnyMsg) {
    switch (msg.type) {
      case "joined":
        this.role = (msg as ServerMsg & { role: Role }).role;
        this.state = "waiting";
        this.onJoined?.(this.role);
        break;
      case "ready":
        this.state = "ready";
        this.onReady?.();
        break;
      case "peer_disconnected":
        this.state = "waiting";
        this.onPeerDisconnected?.();
        break;
      case "room_full":
        this.close();
        this.onError?.("Room is full");
        break;
      case "no_room":
        this.close();
        this.onError?.("No room with that code");
        break;
      case "room_taken":
        this.close();
        this.onRoomTaken?.();
        break;
      case "auth_failed":
        this.close();
        this.onError?.("Wrong host password");
        break;
      case "error":
        this.onError?.((msg as { message: string }).message);
        break;
      case "input":
        this.onInput?.(msg);
        break;
      case "state":
        this.onState?.(msg);
        break;
      case "setup":
        this.setup = msg;
        this.onSetup?.(msg);
        break;
    }
  }

  send(msg: GameMsg) {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(msg));
  }

  close() {
    this.closedByUs = true;
    this.ws?.close();
    this.ws = null;
    this.state = "closed";
  }
}
