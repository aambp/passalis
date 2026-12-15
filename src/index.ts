import { DurableObject } from "cloudflare:workers";
import { handleAuth, userFromRequest } from "./auth";

export interface Env {
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace<Room>;
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  AUTH_SECRET?: string;
  DB: D1Database;
}

type Peer = { id: string; uid: string; name: string; device: string };

const ID_RE = /^[a-zA-Z0-9_-]{4,40}$/;
const CODE_RE = /^\d{6}$/;

/** Salle "locale" : même IP publique (IPv4) ou même préfixe /64 (IPv6). */
function localRoomKey(req: Request): string {
  const ip = req.headers.get("CF-Connecting-IP") || "0.0.0.0";
  if (ip.includes(":")) {
    const parts = ip.split(":");
    return "ip6:" + parts.slice(0, 4).join(":");
  }
  return "ip4:" + ip;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === "/api/ws") {
      if (req.headers.get("Upgrade") !== "websocket") return new Response("WebSocket attendu", { status: 426 });
      const room = url.searchParams.get("room") || "local";
      const id = url.searchParams.get("id") || "";
      if (!ID_RE.test(id)) return new Response("id invalide", { status: 400 });
      let key: string;
      if (room === "local") key = localRoomKey(req);
      else if (CODE_RE.test(room)) key = "code:" + room;
      else return new Response("salle invalide", { status: 400 });
      const stub = env.ROOMS.get(env.ROOMS.idFromName(key));
      return stub.fetch(req);
    }

    if (url.pathname.startsWith("/api/auth/")) return handleAuth(req, env, url.pathname);

    if (url.pathname === "/api/ice") {
      const stun = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
      const noStore = { "Cache-Control": "no-store" };
      // Le relais TURN est réservé aux utilisateurs connectés
      const user = await userFromRequest(req, env);
      if (!user) return Response.json({ iceServers: stun, turn: false, reason: "login" }, { headers: noStore });
      if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return Response.json({ iceServers: stun, turn: false, reason: "config" }, { headers: noStore });
      try {
        const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
          method: "POST",
          headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, "Content-Type": "application/json" },
          body: JSON.stringify({ ttl: 600 }), // identifiants valables 10 minutes
        });
        if (r.ok) {
          const j: any = await r.json();
          return Response.json({ iceServers: [...stun, ...[].concat(j.iceServers)], turn: true, ttl: 600 }, { headers: noStore });
        }
      } catch {}
      return Response.json({ iceServers: stun, turn: false, reason: "upstream" }, { headers: noStore });
    }

    // Partage reçu sans service worker actif : on renvoie simplement vers l'appli
    if (url.pathname === "/share-target") return Response.redirect(url.origin + "/", 303);

    if (url.pathname.startsWith("/api/")) return new Response("Introuvable", { status: 404 });
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;

export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const peer: Peer = {
      id: url.searchParams.get("id")!,
      uid: (url.searchParams.get("uid") || "").slice(0, 40),
      name: (url.searchParams.get("name") || "Appareil").slice(0, 40),
      device: (url.searchParams.get("device") || "other").slice(0, 20),
    };
    // Même appareil reconnecté : on ferme l'ancienne socket
    for (const ws of this.ctx.getWebSockets()) {
      const p = ws.deserializeAttachment() as Peer | null;
      if (p?.id === peer.id) try { ws.close(4000, "remplacé"); } catch {}
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(peer);
    this.broadcast();
    return new Response(null, { status: 101, webSocket: client });
  }

  private live(except?: WebSocket) {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws !== except && ws.readyState === WebSocket.OPEN)
      .map((ws) => ({ ws, peer: ws.deserializeAttachment() as Peer }));
  }

  private broadcast(except?: WebSocket) {
    const all = this.live(except);
    for (const { ws, peer } of all) {
      const peers = all.filter((x) => x.peer.id !== peer.id).map((x) => x.peer);
      try { ws.send(JSON.stringify({ type: "peers", peers })); } catch {}
    }
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string" || raw.length > 64_000) return;
    let msg: any;
    try { msg = JSON.parse(raw); } catch { return; }
    const me = ws.deserializeAttachment() as Peer;
    if (msg.type === "signal" && typeof msg.to === "string") {
      const target = this.live().find((x) => x.peer.id === msg.to);
      target?.ws.send(JSON.stringify({ type: "signal", from: me.id, data: msg.data }));
    } else if (msg.type === "rename" && typeof msg.name === "string") {
      ws.serializeAttachment({ ...me, name: msg.name.slice(0, 40) });
      this.broadcast();
    }
  }

  async webSocketClose(ws: WebSocket) {
    try { ws.close(); } catch {}
    this.broadcast(ws);
  }

  async webSocketError(ws: WebSocket) {
    this.broadcast(ws);
  }
}
