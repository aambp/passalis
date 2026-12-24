import { DurableObject } from "cloudflare:workers";
import { handleAuth, userFromRequest } from "./auth";
import { handleDrops, purgeExpired, touchDevice } from "./drops";
import { handleMsgs, purgeMsgs } from "./msgs";
import { handleSaves, purgeSaves } from "./saves";
import { handleVault, purgeVault } from "./vault";
import { handleCode, purgeCode } from "./code";

export interface Env {
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace<Room>;
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  AUTH_SECRET?: string;
  DB: D1Database;
  DROPS: R2Bucket;
}

type Peer = { id: string; uid: string; name: string; device: string; slot?: string; t?: number };

const ID_RE = /^[a-zA-Z0-9_-]{4,40}$/;
const CODE_RE = /^\d{6}$/;

function ipKey(ip: string): string | null {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return "ip4:" + ip;
  if (/^[0-9a-f:]{2,39}$/i.test(ip) && ip.includes(":")) {
    // préfixe /64 (le réseau local), en développant les "::"
    let parts = ip.toLowerCase().split("::");
    const head = parts[0] ? parts[0].split(":") : [];
    const tail = parts[1] ? parts[1].split(":") : [];
    const full = parts.length === 2 ? [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail] : head;
    return "ip6:" + full.slice(0, 4).map((h) => h.replace(/^0+(?=.)/, "")).join(":");
  }
  return null;
}
/** Salle "locale" : même IP publique (IPv4) ou même préfixe /64 (IPv6). */
function localRoomKey(req: Request): string {
  return ipKey(req.headers.get("CF-Connecting-IP") || "") || "ip4:0.0.0.0";
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === "/api/ws") {
      if (req.headers.get("Upgrade") !== "websocket") return new Response("WebSocket attendu", { status: 426 });
      const room = url.searchParams.get("room") || "local";
      const id = url.searchParams.get("id") || "";
      if (!ID_RE.test(id)) return new Response("id invalide", { status: 400 });
      let key: string | null = null;
      if (room === "local") key = localRoomKey(req);
      else if (CODE_RE.test(room)) key = "code:" + room;
      // Autre famille d'adresse du même appareil (IPv4 <-> IPv6) détectée côté client
      else if (/^net:[0-9a-f:.]{3,39}$/i.test(room)) key = ipKey(room.slice(4));
      // Groupe permanent (famille, équipe…) : salon partagé via un lien d'invitation
      else if (/^grp:[a-z0-9]{12}$/.test(room)) key = room;
      // Tous les appareils connectés au même compte
      else if (room === "account") {
        const token = url.searchParams.get("token") || "";
        const u = await userFromRequest(new Request(req.url, { headers: { Authorization: `Bearer ${token}` } }), env);
        if (!u) return new Response("non connecté", { status: 401 });
        key = "user:" + u.id;
        await touchDevice(env, u, url.searchParams.get("uid") || "", url.searchParams.get("name") || "", url.searchParams.get("device") || "");
      }
      if (!key) return new Response("salle invalide", { status: 400 });
      const stub = env.ROOMS.get(env.ROOMS.idFromName(key));
      return stub.fetch(req);
    }

    if (url.pathname.startsWith("/api/auth/")) return handleAuth(req, env, url.pathname);
    if (/^\/api\/(drops|inbox|devices)(\/|$)/.test(url.pathname)) return handleDrops(req, env, url);
    if (/^\/api\/msg(\/|$)/.test(url.pathname)) return handleMsgs(req, env, url);
    if (/^\/api\/saves(\/|$)/.test(url.pathname)) return handleSaves(req, env, url);
    if (/^\/api\/vault(\/|$)/.test(url.pathname)) return handleVault(req, env, url);
    if (/^\/api\/code(\/|$)/.test(url.pathname)) return handleCode(req, env, url);
    // Page de lecture d'un message secret « serveur »
    if (/^\/s\/[a-z0-9]{20}$/.test(url.pathname)) return env.ASSETS.fetch(new Request(new URL("/s", url), req));
    // Page de téléchargement d'un lien
    if (/^\/d\/[a-z0-9]{20}$/.test(url.pathname)) return env.ASSETS.fetch(new Request(new URL("/d", url), req));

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

    // Liens Android vérifiés : les liens passalis.amn-conseil.fr s'ouvrent dans l'appli
    if (url.pathname === "/.well-known/assetlinks.json") {
      return Response.json([{
        relation: ["delegate_permission/common.handle_all_urls"],
        target: { namespace: "android_app", package_name: "fr.amnconseil.passalis",
          sha256_cert_fingerprints: ["E6:8D:9E:54:14:92:8F:1A:AC:AA:7B:CA:FA:02:7B:F1:D5:24:64:5B:8A:15:B4:98:B4:00:6B:45:C3:8C:CE:64"] },
      }]);
    }

    // Partage reçu sans service worker actif : on renvoie simplement vers l'appli
    if (url.pathname === "/share-target") return Response.redirect(url.origin + "/", 303);

    if (url.pathname.startsWith("/api/")) return new Response("Introuvable", { status: 404 });
    return env.ASSETS.fetch(req);
  },

  async scheduled(_c: ScheduledController, env: Env) {
    await purgeExpired(env);
    await purgeMsgs(env);
    await purgeSaves(env);
    await purgeVault(env);
    await purgeCode(env);
  },
} satisfies ExportedHandler<Env>;

export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    // Notification interne (ex. « Enregistrés » modifiés) relayée à tous les appareils de la salle
    if (url.pathname === "/notify" && req.method === "POST") {
      const body = (await req.text()).slice(0, 2000);
      for (const { ws } of this.live()) try { ws.send(body); } catch {}
      return new Response("ok");
    }
    const peer: Peer = {
      id: url.searchParams.get("id")!,
      uid: (url.searchParams.get("uid") || "").slice(0, 40),
      name: (url.searchParams.get("name") || "Appareil").slice(0, 40),
      device: (url.searchParams.get("device") || "other").slice(0, 20),
      slot: (url.searchParams.get("room") || "").slice(0, 50),
      t: Date.now(),
    };
    // Même appareil reconnecté : on ferme l'ancienne socket
    for (const ws of this.ctx.getWebSockets()) {
      const p = ws.deserializeAttachment() as Peer | null;
      if (p?.id === peer.id && p.slot === peer.slot) try { ws.close(4000, "remplacé"); } catch {}
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(peer);
    this.broadcast();
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 60_000);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Socket fantôme : plus de ping depuis 3 min (onglet fermé, appareil en veille, réseau coupé). */
  private stale(ws: WebSocket) {
    const p = ws.deserializeAttachment() as Peer | null;
    const last = Math.max(this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() || 0, p?.t || 0);
    return last > 0 && Date.now() - last > 180_000;
  }
  private live(except?: WebSocket) {
    return this.ctx
      .getWebSockets()
      .filter((ws) => {
        if (ws === except || ws.readyState !== WebSocket.OPEN) return false;
        if (this.stale(ws)) { try { ws.close(4001, "inactif"); } catch {} return false; }
        return true;
      })
      .map((ws) => ({ ws, peer: ws.deserializeAttachment() as Peer }));
  }

  async alarm() {
    const before = this.ctx.getWebSockets().filter((w) => w.readyState === WebSocket.OPEN).length;
    const alive = this.live();
    if (alive.length !== before) this.broadcast();
    if (alive.length) await this.ctx.storage.setAlarm(Date.now() + 60_000);
  }

  private broadcast(except?: WebSocket) {
    const all = this.live(except);
    for (const { ws, peer } of all) {
      const seen = new Set<string>();
      const peers = all
        .filter((x) => x.peer.id !== peer.id && !seen.has(x.peer.id) && seen.add(x.peer.id))
        .map(({ peer: { id, uid, name, device, t } }) => ({ id, uid, name, device, t }));
      try { ws.send(JSON.stringify({ type: "peers", peers })); } catch {}
    }
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string" || raw.length > 64_000) return;
    let msg: any;
    try { msg = JSON.parse(raw); } catch { return; }
    const me = ws.deserializeAttachment() as Peer;
    if (msg.type === "signal" && typeof msg.to === "string") {
      const target = this.live().find((x) => x.peer.id === msg.to && x.ws.readyState === WebSocket.OPEN);
      target?.ws.send(JSON.stringify({ type: "signal", from: me.id, data: msg.data }));
    } else if (msg.type === "rename" && typeof msg.name === "string") {
      for (const x of this.live()) if (x.peer.id === me.id) x.ws.serializeAttachment({ ...x.peer, name: msg.name.slice(0, 40) });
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
