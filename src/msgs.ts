/** Messages secrets « serveur » : lecture unique / N lectures, vraie capsule temporelle, accusés de lecture,
 *  réponses chiffrées, cartes collectives, calendriers à surprises, pièces jointes (photo, vocal, vidéo).
 *  Tout est chiffré côté client : la clé finale = HKDF(k1 du lien # + k2 du serveur [+ mot de passe]).
 *  Le serveur ne détient que k2 et le retient tant que la date n'est pas atteinte ou si les lectures sont épuisées. */
import type { AuthEnv } from "./auth";

export interface MsgEnv extends AuthEnv { DROPS: R2Bucket; AUTH_SECRET?: string }

const ID_RE = /^[a-z0-9]{20}$/;
const MAX_ITEM = 120_000;          // chiffré base64 par élément
const MAX_MEDIA = 30 * 1024 * 1024;
const MAX_ITEMS = 120;
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: { "Cache-Control": "no-store" } });
const now = () => Date.now();

let ready: Promise<unknown> | null = null;
function schema(db: D1Database) {
  ready ??= db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS msgs (id TEXT PRIMARY KEY, owner_hash TEXT NOT NULL, contrib_hash TEXT, ip TEXT, kind TEXT NOT NULL,
      theme TEXT, title TEXT, hint TEXT, created INTEGER NOT NULL, expires INTEGER NOT NULL, unlock_at INTEGER NOT NULL DEFAULT 0,
      max_reads INTEGER NOT NULL DEFAULT 0, reads INTEGER NOT NULL DEFAULT 0, pw_verifier TEXT, allow_reply INTEGER NOT NULL DEFAULT 0,
      k2 TEXT NOT NULL, burned_at INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS msg_items (msg_id TEXT NOT NULL, idx INTEGER NOT NULL, unlock_at INTEGER NOT NULL DEFAULT 0, k2 TEXT,
      ct TEXT, media INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, PRIMARY KEY (msg_id, idx))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS msg_events (msg_id TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, device TEXT, ct TEXT)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS msg_events_id ON msg_events(msg_id, at)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS msgs_ip ON msgs(ip, created)`),
  ]).catch((e) => { ready = null; throw e; });
  return ready;
}

async function sha(s: string) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function hmac(secret: string, data: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(data)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
function device(ua: string) {
  return /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "PC Windows" : /Linux/.test(ua) ? "Linux" : "Appareil";
}
const b64ok = (s: unknown, max: number) => typeof s === "string" && s.length <= max && /^[A-Za-z0-9_-]*$/.test(s);

async function destroy(env: MsgEnv, id: string, items: boolean) {
  const l = await env.DROPS.list({ prefix: `m/${id}/` });
  if (l.objects.length) await env.DROPS.delete(l.objects.map((o) => o.key));
  if (items) await env.DB.prepare("UPDATE msg_items SET ct = NULL, k2 = NULL, media = 0 WHERE msg_id = ?").bind(id).run();
}

export async function purgeMsgs(env: MsgEnv) {
  await schema(env.DB);
  const { results } = await env.DB.prepare("SELECT id FROM msgs WHERE expires < ? LIMIT 200").bind(now()).all<{ id: string }>();
  for (const r of results) {
    await destroy(env, r.id, false);
    await env.DB.batch(["msgs", "msg_items", "msg_events"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE ${t === "msgs" ? "id" : "msg_id"} = ?`).bind(r.id)));
  }
  // Médias des messages détruits : conservés 15 min pour finir l'affichage, puis supprimés
  const burned = await env.DB.prepare("SELECT id FROM msgs WHERE burned_at IS NOT NULL AND burned_at < ? AND burned_at > ?").bind(now() - 15 * 60e3, now() - 3 * 3600e3).all<{ id: string }>();
  for (const r of burned.results) await destroy(env, r.id, false);
}

export async function handleMsgs(req: Request, env: MsgEnv, url: URL): Promise<Response> {
  await schema(env.DB);
  const p = url.pathname.split("/").filter(Boolean); // api, msg, id, ...
  const m = req.method;
  const ip = req.headers.get("CF-Connecting-IP") || "?";

  // Création
  if (m === "POST" && p.length === 2) {
    let b: any; try { b = await req.json(); } catch { return json({ error: "Requête invalide" }, 400); }
    const id = String(b.id || "");
    if (!ID_RE.test(id)) return json({ error: "Identifiant invalide" }, 400);
    const day = await env.DB.prepare("SELECT COUNT(*) AS n FROM msgs WHERE ip = ? AND created > ?").bind(ip, now() - 864e5).first<{ n: number }>();
    if ((day?.n ?? 0) >= 40) return json({ error: "Trop de messages créés aujourd'hui depuis ce réseau" }, 429);
    const kind = ["msg", "card", "advent"].includes(b.kind) ? b.kind : "msg";
    const items: any[] = Array.isArray(b.items) ? b.items.slice(0, MAX_ITEMS) : [];
    if (!b64ok(b.k2, 64) || items.some((it) => !b64ok(it.ct, MAX_ITEM) || (it.k2 && !b64ok(it.k2, 64)))) return json({ error: "Contenu invalide" }, 400);
    const days = Math.max(1, Math.min(kind === "msg" && !b.unlockAt ? 90 : 1830, Number(b.expiresDays) || 30));
    const owner = crypto.randomUUID().replace(/-/g, "");
    const unlock = Math.max(0, Number(b.unlockAt) || 0);
    try {
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO msgs (id, owner_hash, contrib_hash, ip, kind, theme, title, hint, created, expires, unlock_at, max_reads, pw_verifier, allow_reply, k2)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id, await sha(owner), b.contribHash ? String(b.contribHash).slice(0, 64) : null, ip, kind,
          String(b.theme || "secret").slice(0, 20), String(b.title || "").slice(0, 120), String(b.hint || "").slice(0, 120), now(),
          Math.max(now(), unlock) + days * 864e5, unlock, Math.max(0, Math.min(1000, Number(b.maxReads) || 0)),
          b.pwVerifier ? String(b.pwVerifier).slice(0, 64) : null, b.allowReply ? 1 : 0, b.k2),
        ...items.map((it, i) => env.DB.prepare("INSERT INTO msg_items (msg_id, idx, unlock_at, k2, ct, created) VALUES (?,?,?,?,?,?)")
          .bind(id, i, Math.max(0, Number(it.unlockAt) || 0), it.k2 || null, it.ct, now())),
      ]);
    } catch { return json({ error: "Identifiant déjà utilisé" }, 409); }
    return json({ id, owner });
  }

  const id = p[2] || "";
  if (!ID_RE.test(id)) return json({ error: "Introuvable" }, 404);
  const msg = await env.DB.prepare("SELECT * FROM msgs WHERE id = ?").bind(id).first<any>();
  if (!msg || msg.expires < now()) return json({ error: "Ce message n'existe pas ou a expiré" }, 404);
  const isOwner = async () => !!req.headers.get("X-Owner") && (await sha(req.headers.get("X-Owner")!)) === msg.owner_hash;
  const isContrib = async () => !!msg.contrib_hash && !!req.headers.get("X-Contrib") && (await sha(req.headers.get("X-Contrib")!)) === msg.contrib_hash;
  const sub = p[3] || "";

  // Métadonnées publiques
  if (m === "GET" && !sub) {
    const { results } = await env.DB.prepare("SELECT idx, unlock_at, media, ct IS NOT NULL AS has FROM msg_items WHERE msg_id = ? ORDER BY idx").bind(id).all<any>();
    return json({
      kind: msg.kind, theme: msg.theme, title: msg.title, hint: msg.hint, hasPw: !!msg.pw_verifier, allowReply: !!msg.allow_reply,
      unlockAt: msg.unlock_at, now: now(), maxReads: msg.max_reads, reads: msg.reads, burned: !!msg.burned_at,
      items: results.map((r) => ({ idx: r.idx, unlockAt: r.unlock_at, media: r.media, has: !!r.has })),
    });
  }

  // Ouverture : vérifie mot de passe / date / lectures, compte la lecture, libère k2
  if (m === "POST" && sub === "open") {
    let b: any = {}; try { b = await req.json(); } catch {}
    if (msg.burned_at) return json({ error: "Ce message s'est autodétruit après lecture", burned: true }, 410);
    if (msg.pw_verifier) {
      const fails = await env.DB.prepare("SELECT COUNT(*) AS n FROM msg_events WHERE msg_id = ? AND kind = 'badpw' AND at > ?").bind(id, now() - 15 * 60e3).first<{ n: number }>();
      if ((fails?.n ?? 0) >= 10) return json({ error: "Trop d'essais, réessaie dans 15 minutes" }, 429);
      if (String(b.v || "") !== msg.pw_verifier) {
        await env.DB.prepare("INSERT INTO msg_events (msg_id, at, kind, device) VALUES (?,?,?,?)").bind(id, now(), "badpw", device(req.headers.get("User-Agent") || "")).run();
        return json({ error: "Mauvais mot de passe" }, 403);
      }
    }
    if (msg.unlock_at > now()) return json({ error: "Pas encore", unlockAt: msg.unlock_at, now: now() }, 423);
    const owner = await isOwner();
    const { results } = await env.DB.prepare("SELECT idx, unlock_at, k2, ct, media FROM msg_items WHERE msg_id = ? ORDER BY idx").bind(id).all<any>();
    let burn = false;
    if (!owner) {
      const r = await env.DB.prepare("UPDATE msgs SET reads = reads + 1 WHERE id = ? AND burned_at IS NULL AND (max_reads = 0 OR reads < max_reads) RETURNING reads, max_reads").bind(id).first<any>();
      if (!r) return json({ error: "Ce message s'est autodétruit après lecture", burned: true }, 410);
      await env.DB.prepare("INSERT INTO msg_events (msg_id, at, kind, device) VALUES (?,?,?,?)").bind(id, now(), "open", device(req.headers.get("User-Agent") || "")).run();
      if (r.max_reads && r.reads >= r.max_reads) burn = true;
    }
    const exp = now() + 15 * 60e3;
    const items = [];
    for (const it of results) {
      const open = it.unlock_at <= now();
      items.push({ idx: it.idx, unlockAt: it.unlock_at, media: it.media, ct: open ? it.ct : null, k2: open ? it.k2 : null,
        mt: open && it.media && env.AUTH_SECRET ? `${exp}.${await hmac(env.AUTH_SECRET, `${id}.${it.idx}.${exp}`)}` : null });
    }
    if (burn) {
      await env.DB.prepare("UPDATE msgs SET burned_at = ? WHERE id = ?").bind(now(), id).run();
      await env.DB.prepare("UPDATE msg_items SET ct = NULL, k2 = NULL WHERE msg_id = ?").bind(id).run();
    }
    return json({ k2: msg.k2, items, burned: burn, readsLeft: msg.max_reads ? Math.max(0, msg.max_reads - msg.reads - (owner ? 0 : 1)) : null });
  }

  // Pièces jointes
  if (sub === "media" && /^\d+$/.test(p[4] || "")) {
    const key = `m/${id}/${p[4]}`;
    if (m === "GET") {
      const [exp, sig] = String(url.searchParams.get("t") || "").split(".");
      if (!env.AUTH_SECRET || Number(exp) < now() || sig !== (await hmac(env.AUTH_SECRET, `${id}.${p[4]}.${exp}`))) return json({ error: "Lien expiré" }, 403);
      const o = await env.DROPS.get(key);
      if (!o) return json({ error: "Introuvable" }, 404);
      return new Response(o.body, { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "private, max-age=900" } });
    }
    if (m === "PUT") {
      if (!(await isOwner()) && !(await isContrib())) return json({ error: "Interdit" }, 403);
      const body = await req.arrayBuffer();
      if (body.byteLength > MAX_MEDIA) return json({ error: "30 Mo maximum par pièce jointe" }, 413);
      const it = await env.DB.prepare("SELECT idx FROM msg_items WHERE msg_id = ? AND idx = ?").bind(id, Number(p[4])).first();
      if (!it) return json({ error: "Élément inconnu" }, 404);
      await env.DROPS.put(key, body);
      await env.DB.prepare("UPDATE msg_items SET media = ? WHERE msg_id = ? AND idx = ?").bind(body.byteLength, id, Number(p[4])).run();
      return json({ ok: true });
    }
  }

  // Carte collective : clé et ajout d'un mot par un contributeur
  if (sub === "contrib") {
    if (!(await isContrib()) && !(await isOwner())) return json({ error: "Lien de participation invalide" }, 403);
    if (m === "GET") return json({ k2: msg.k2, title: msg.title, theme: msg.theme, unlockAt: msg.unlock_at });
    if (m === "POST") {
      let b: any; try { b = await req.json(); } catch { return json({ error: "Requête invalide" }, 400); }
      if (!b64ok(b.ct, MAX_ITEM) || !b.ct) return json({ error: "Contenu invalide" }, 400);
      const n = await env.DB.prepare("SELECT COUNT(*) AS n, IFNULL(MAX(idx), -1) AS mx FROM msg_items WHERE msg_id = ?").bind(id).first<{ n: number; mx: number }>();
      if ((n?.n ?? 0) >= 300) return json({ error: "Carte pleine" }, 409);
      const idx = (n?.mx ?? -1) + 1;
      await env.DB.prepare("INSERT INTO msg_items (msg_id, idx, ct, created) VALUES (?,?,?,?)").bind(id, idx, b.ct, now()).run();
      await env.DB.prepare("INSERT INTO msg_events (msg_id, at, kind, device) VALUES (?,?,?,?)").bind(id, now(), "contrib", device(req.headers.get("User-Agent") || "")).run();
      return json({ idx });
    }
  }

  // Réponse chiffrée du destinataire
  if (m === "POST" && sub === "reply") {
    if (!msg.allow_reply) return json({ error: "Réponses désactivées" }, 403);
    let b: any; try { b = await req.json(); } catch { return json({ error: "Requête invalide" }, 400); }
    if (!b64ok(b.ct, 20000) || !b.ct) return json({ error: "Contenu invalide" }, 400);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM msg_events WHERE msg_id = ? AND kind = 'reply'").bind(id).first<{ n: number }>();
    if ((n?.n ?? 0) >= 50) return json({ error: "Trop de réponses" }, 429);
    await env.DB.prepare("INSERT INTO msg_events (msg_id, at, kind, device, ct) VALUES (?,?,?,?,?)").bind(id, now(), "reply", device(req.headers.get("User-Agent") || ""), b.ct).run();
    return json({ ok: true });
  }

  // Suivi par le créateur (accusés de lecture, réponses)
  if (m === "GET" && sub === "status") {
    if (!(await isOwner())) return json({ error: "Interdit" }, 403);
    const { results } = await env.DB.prepare("SELECT at, kind, device, ct FROM msg_events WHERE msg_id = ? ORDER BY at DESC LIMIT 200").bind(id).all();
    const items = await env.DB.prepare("SELECT COUNT(*) AS n FROM msg_items WHERE msg_id = ?").bind(id).first<{ n: number }>();
    return json({ reads: msg.reads, maxReads: msg.max_reads, burned: !!msg.burned_at, expires: msg.expires, unlockAt: msg.unlock_at, items: items?.n ?? 0, events: results });
  }
  if (m === "DELETE" && !sub) {
    if (!(await isOwner())) return json({ error: "Interdit" }, 403);
    await destroy(env, id, false);
    await env.DB.batch(["msgs", "msg_items", "msg_events"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE ${t === "msgs" ? "id" : "msg_id"} = ?`).bind(id)));
    return json({ ok: true });
  }
  return json({ error: "Introuvable" }, 404);
}
