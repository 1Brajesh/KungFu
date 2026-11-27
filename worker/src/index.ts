/**
 * Kung Fu game relay — a Cloudflare Worker + Durable Object.
 *
 * Each room is one Durable Object instance keyed by the room code, with one
 * host slot and one guest slot. Messages from one are forwarded to the other.
 *
 * - Create: wss://kungfu-relay.<account>.workers.dev/<CODE>?create=1&token=<password>
 *   Fails with `room_taken` if the code already has a host (the client picks
 *   another code), or `auth_failed` on a wrong password.
 * - Join:   wss://kungfu-relay.<account>.workers.dev/<CODE>
 *   Fails with `no_room` if nobody is hosting that code, `room_full` if a
 *   guest is already in.
 *
 * Server-originated messages: `joined`, `ready`, `peer_disconnected`,
 * `room_full`, `room_taken`, `no_room`, `auth_failed`. When the host leaves,
 * the guest is told and disconnected, so the room is free again.
 */

export interface Env {
  ROOM: DurableObjectNamespace;
  HOST_TOKEN?: string;
}

type Role = "host" | "guest";

function sendSafe(ws: WebSocket | null, msg: unknown) {
  if (!ws || ws.readyState !== WebSocket.READY_STATE_OPEN) return;
  try {
    ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
  } catch {
    // best-effort; the close handler cleans up
  }
}

function closeSafe(ws: WebSocket, code: number, reason: string) {
  try {
    ws.close(code, reason);
  } catch {
    // already closed
  }
}

/** Accept the socket only to tell the client why it can't come in. */
function reject(type: string, code: number, reason: string): Response {
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();
  server.send(JSON.stringify({ type }));
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: client });
}

export class Room implements DurableObject {
  state: DurableObjectState;
  env: Env;
  host: WebSocket | null = null;
  guest: WebSocket | null = null;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const url = new URL(request.url);
    const create = url.searchParams.get("create") === "1";
    let role: Role;

    if (create) {
      if (this.host) return reject("room_taken", 1013, "Room code in use");
      const token = url.searchParams.get("token") ?? "";
      if (this.env.HOST_TOKEN && token !== this.env.HOST_TOKEN) {
        return reject("auth_failed", 1008, "Not authorized to host");
      }
      role = "host";
    } else {
      if (!this.host) return reject("no_room", 1008, "No such room");
      if (this.guest) return reject("room_full", 1013, "Room full");
      role = "guest";
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    if (role === "host") {
      this.host = server;
    } else {
      this.guest = server;
    }
    server.send(JSON.stringify({ type: "joined", role }));
    if (this.host && this.guest) {
      sendSafe(this.host, { type: "ready" });
      sendSafe(this.guest, { type: "ready" });
    }

    server.addEventListener("message", (event: MessageEvent) => {
      // Pass through to the other side without parsing the payload.
      const peer = server === this.host ? this.guest : this.host;
      sendSafe(peer, event.data);
    });

    const gone = () => {
      if (server === this.host) {
        this.host = null;
        const guest = this.guest;
        this.guest = null;
        if (guest) {
          sendSafe(guest, { type: "peer_disconnected" });
          closeSafe(guest, 1000, "Host left");
        }
      } else if (server === this.guest) {
        this.guest = null;
        sendSafe(this.host, { type: "peer_disconnected" });
      }
      closeSafe(server, 1000, "Bye");
    };

    server.addEventListener("close", gone);
    server.addEventListener("error", gone);

    return new Response(null, { status: 101, webSocket: client });
  }
}

const CORS_HEADERS: HeadersInit = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Upgrade",
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // Health-check / root
    if (url.pathname === "/" || url.pathname === "") {
      return new Response("kungfu relay ok", {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "text/plain" },
      });
    }

    const code = decodeURIComponent(url.pathname.replace(/^\/+/, "")).toUpperCase();
    if (!code || code.length > 12 || !/^[A-Z0-9]+$/.test(code)) {
      return new Response("bad room code", { status: 400, headers: CORS_HEADERS });
    }

    const id = env.ROOM.idFromName(code);
    const stub = env.ROOM.get(id);
    return stub.fetch(request);
  },
};
