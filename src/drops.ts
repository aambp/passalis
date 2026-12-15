/** Dépôts chiffrés bout en bout sur R2 : liens de téléchargement et file d'attente « Mes appareils ».
 *  Le serveur ne voit que des octets chiffrés : la clé reste dans le fragment du lien ou sur les appareils. */
import { userFromRequest, type AuthEnv, type User } from "./auth";

export interface DropsEnv extends AuthEnv {
  DROPS: R2Bucket;
}

const MAX_DROP = 2 * 1024 ** 3;        // 2 Go par dépôt
const MAX_DAY = 10 * 1024 ** 3;        // 10 Go par jour et par compte
const MAX_DROPS_DAY = 50;
const MAX_FILES = 500;
const ID_RE = /^[a-z0-9]{20}$/;

let ready: Promise<unknown> | null = null;
export function ensureDropsSchema(db: D1Database) {
  ready ??= db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS drops (
      id TEXT PRIMARY KEY, user TEXT NOT NULL, kind TEXT NOT NULL, target TEXT, from_uid TEXT, from_name TEXT,
      n INTEGER NOT NULL, bytes INTEGER NOT NULL, has_pw INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL, expires INTEGER NOT NULL, ready INTEGER NOT NULL DEFAULT 0, downloads INTEGER NOT NULL DEFAULT 0)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS drops_user ON drops(user, created)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS drops_exp ON drops(expires)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS drop_acks (drop_id TEXT NOT NULL, uid TEXT NOT NULL, PRIMARY KEY (drop_id, uid))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS devices (user TEXT NOT NULL, uid TEXT NOT NULL, name TEXT, device TEXT, last_seen INTEGER, PRIMARY KEY (user, uid))`),
  ]).catch((e) => { ready = null; throw e; });
  return ready;
}

const json = (d: unknown, status = 200) => Response.json(d, { status, headers: { "Cache-Control": "no-store" } });
const rid = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");

async function deleteDrop(env: DropsEnv, id: string) {
  let cursor: string | undefined;
  do {
    const l = await env.DROPS.list({ prefix: id + "/", cursor });
    if (l.objects.length) await env.DROPS.delete(l.objects.map((o) => o.key));
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
  await env.DB.batch([env.DB.prepare("DELETE FROM drops WHERE id = ?").bind(id), env.DB.prepare("DELETE FROM drop_acks WHERE drop_id = ?").bind(id)]);
}

/** Enregistre / met à jour un appareil du compte (appelé à la connexion à la salle « compte »). */
export async function touchDevice(env: DropsEnv, user: User, uid: string, name: string, device: string) {
  if (!uid) return;
  await ensureDropsSchema(env.DB);
  await env.DB.prepare(`INSERT INTO devices (user, uid, name, device, last_seen) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user, uid) DO UPDATE SET name = excluded.name, device = excluded.device, last_seen = excluded.last_seen`)
    .bind(user.id, uid.slice(0, 40), name.slice(0, 40), device.slice(0, 20), Date.now()).run();
}

/** Nettoyage périodique (cron) */
export async function purgeExpired(env: DropsEnv) {
  await ensureDropsSchema(env.DB);
  const { results } = await env.DB.prepare("SELECT id FROM drops WHERE expires < ? OR (ready = 0 AND created < ?) LIMIT 200")
    .bind(Date.now(), Date.now() - 864e5).all<{ id: string }>();
  for (const r of results) await deleteDrop(env, r.id);
  await env.DB.prepare("DELETE FROM devices WHERE last_seen < ?").bind(Date.now() - 180 * 864e5).run();
}

export async function handleDrops(req: Request, env: DropsEnv, url: URL): Promise<Response> {
  await ensureDropsSchema(env.DB);
  const p = url.pathname.split("/").filter(Boolean); // api, drops|inbox|devices, ...
  const user = await userFromRequest(req, env);
  const m = req.method;

  /* ---------- Appareils du compte ---------- */
  if (p[1] === "devices") {
    if (!user) return json({ error: "Non connecté" }, 401);
    if (m === "GET" && p.length === 2) {
      const { results } = await env.DB.prepare("SELECT uid, name, device, last_seen FROM devices WHERE user = ? ORDER BY last_seen DESC LIMIT 50").bind(user.id).all();
      return json({ devices: results });
    }
    if (m === "DELETE" && p[2]) {
      await env.DB.prepare("DELETE FROM devices WHERE user = ? AND uid = ?").bind(user.id, p[2]).run();
      return json({ ok: true });
    }
    return json({ error: "Introuvable" }, 404);
  }

  /* ---------- Boîte de réception (file d'attente entre mes appareils) ---------- */
  if (p[1] === "inbox") {
    if (!user) return json({ error: "Non connecté" }, 401);
    const uid = url.searchParams.get("uid") || "";
    if (m === "GET" && p.length === 2) {
      const { results } = await env.DB.prepare(`SELECT d.id, d.from_uid, d.from_name, d.created, d.n, d.bytes FROM drops d
        WHERE d.user = ? AND d.kind = 'queue' AND d.ready = 1 AND d.expires > ? AND (d.target = ? OR d.target = 'all') AND IFNULL(d.from_uid, '') != ?
        AND NOT EXISTS (SELECT 1 FROM drop_acks a WHERE a.drop_id = d.id AND a.uid = ?) ORDER BY d.created LIMIT 50`)
        .bind(user.id, Date.now(), uid, uid, uid).all();
      return json({ items: results });
    }
    if (m === "POST" && p[2] && p[3] === "ack") {
      const d = await env.DB.prepare("SELECT target FROM drops WHERE id = ? AND user = ?").bind(p[2], user.id).first<{ target: string }>();
      if (!d) return json({ error: "Introuvable" }, 404);
      await env.DB.prepare("INSERT OR IGNORE INTO drop_acks (drop_id, uid) VALUES (?, ?)").bind(p[2], uid).run();
      if (d.target !== "all") await deleteDrop(env, p[2]); // envoyé à un seul appareil : supprimé dès réception
      return json({ ok: true });
    }
    return json({ error: "Introuvable" }, 404);
  }

  /* ---------- Dépôts ---------- */
  // Création
  if (m === "POST" && p.length === 2) {
    if (!user) return json({ error: "Connecte-toi pour créer un lien" }, 401);
    let b: any; try { b = await req.json(); } catch { return json({ error: "Requête invalide" }, 400); }
    const kind = b.kind === "queue" ? "queue" : "link";
    const n = Math.max(0, Math.min(MAX_FILES, Number(b.n) | 0));
    const bytes = Math.max(0, Number(b.bytes) || 0);
    if (bytes > MAX_DROP) return json({ error: "2 Go maximum par envoi" }, 413);
    const day = await env.DB.prepare("SELECT COUNT(*) AS c, IFNULL(SUM(bytes), 0) AS s FROM drops WHERE user = ? AND created > ?").bind(user.id, Date.now() - 864e5).first<{ c: number; s: number }>();
    if ((day?.c ?? 0) >= MAX_DROPS_DAY || (day?.s ?? 0) + bytes > MAX_DAY) return json({ error: "Quota journalier atteint (10 Go / 50 envois)" }, 429);
    const ttlH = Math.max(1, Math.min(kind === "queue" ? 168 : 168, Number(b.ttlHours) || 24));
    const id = rid(20);
    await env.DB.prepare(`INSERT INTO drops (id, user, kind, target, from_uid, from_name, n, bytes, has_pw, created, expires) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(id, user.id, kind, kind === "queue" ? String(b.target || "all").slice(0, 40) : null, String(b.fromUid || "").slice(0, 40), String(b.fromName || "").slice(0, 40),
        n, bytes, b.hasPw ? 1 : 0, Date.now(), Date.now() + ttlH * 3600e3).run();
    return json({ id, expires: Date.now() + ttlH * 3600e3 });
  }

  const id = p[2] || "";
  if (!ID_RE.test(id)) return json({ error: "Introuvable" }, 404);
  const drop = await env.DB.prepare("SELECT * FROM drops WHERE id = ?").bind(id).first<any>();
  if (!drop || drop.expires < Date.now()) return json({ error: "Ce lien a expiré ou n'existe pas" }, 404);
  const owner = !!user && user.id === drop.user;

  // Envoi (propriétaire uniquement)
  if (m !== "GET") {
    if (!owner) return json({ error: "Interdit" }, 403);
    if (m === "DELETE" && p.length === 3) { await deleteDrop(env, id); return json({ ok: true }); }
    if (m === "PUT" && p[3] === "meta") {
      const body = await req.arrayBuffer();
      if (body.byteLength > 2 * 1024 * 1024) return json({ error: "Trop gros" }, 413);
      await env.DROPS.put(`${id}/meta`, body);
      return json({ ok: true });
    }
    if (m === "POST" && p[3] === "ready") {
      await env.DB.prepare("UPDATE drops SET ready = 1 WHERE id = ?").bind(id).run();
      return json({ ok: true });
    }
    if (p[3] === "f" && /^\d+$/.test(p[4] || "") && Number(p[4]) < drop.n) {
      const key = `${id}/${p[4]}`;
      if (m === "POST" && p[5] === "start") {
        const mpu = await env.DROPS.createMultipartUpload(key);
        return json({ uploadId: mpu.uploadId });
      }
      if (m === "PUT" && p[5] === "part" && /^\d+$/.test(p[6] || "")) {
        const body = await req.arrayBuffer();
        if (body.byteLength > 64 * 1024 * 1024) return json({ error: "Morceau trop gros" }, 413);
        const part = await env.DROPS.resumeMultipartUpload(key, url.searchParams.get("u") || "").uploadPart(Number(p[6]), body);
        return json({ partNumber: part.partNumber, etag: part.etag });
      }
      if (m === "POST" && p[5] === "complete") {
        const b: any = await req.json();
        await env.DROPS.resumeMultipartUpload(key, String(b.uploadId)).complete(b.parts || []);
        return json({ ok: true });
      }
      if (m === "PUT" && p.length === 5) { // petit fichier : envoi direct
        const body = await req.arrayBuffer();
        if (body.byteLength > 64 * 1024 * 1024) return json({ error: "Trop gros" }, 413);
        await env.DROPS.put(key, body);
        return json({ ok: true });
      }
    }
    return json({ error: "Introuvable" }, 404);
  }

  // Lecture (publique, contenu chiffré)
  if (!drop.ready && !owner) return json({ error: "Envoi en cours, réessaie dans un instant" }, 409);
  if (p.length === 3) {
    return json({ id, kind: drop.kind, n: drop.n, bytes: drop.bytes, hasPw: !!drop.has_pw, expires: drop.expires, created: drop.created, fromName: drop.from_name, downloads: drop.downloads });
  }
  if (p[3] === "meta") {
    const o = await env.DROPS.get(`${id}/meta`);
    if (!o) return json({ error: "Introuvable" }, 404);
    if (drop.kind === "link") await env.DB.prepare("UPDATE drops SET downloads = downloads + 1 WHERE id = ?").bind(id).run();
    return new Response(o.body, { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } });
  }
  if (p[3] === "f" && /^\d+$/.test(p[4] || "")) {
    const o = url.searchParams.has("o")
      ? await env.DROPS.get(`${id}/${p[4]}`, { range: { offset: Number(url.searchParams.get("o")), length: Number(url.searchParams.get("l")) } })
      : await env.DROPS.get(`${id}/${p[4]}`);
    if (!o) return json({ error: "Introuvable" }, 404);
    return new Response(o.body, { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "private, max-age=3600" } });
  }
  return json({ error: "Introuvable" }, 404);
}
