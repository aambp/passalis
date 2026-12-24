/** Espace code & presse-papiers partagé entre les appareils d'un même compte (relais, ex. machine virtuelle → poste local).
 *  Deux sortes d'éléments : « clip » (presse-papiers poussé automatiquement) et « code » (extrait gardé, épinglable).
 *  Stocké en clair côté serveur comme les Enregistrés (pas de bout en bout) : réservé à une vraie session de l'appli. */
import { userFromRequest } from "./auth";

export interface CodeEnv { DB: D1Database; ROOMS: DurableObjectNamespace; AUTH_SECRET?: string }

const MAX_TEXT = 200_000;      // par élément
const MAX_CODE = 500;          // extraits gardés
const MAX_CLIPS = 100;         // historique presse-papiers (les plus vieux sont purgés)
const CLIP_TTL = 7 * 864e5;    // les clips expirent au bout de 7 jours
const ID_RE = /^[a-z0-9]{16}$/;

let ready: Promise<unknown> | null = null;
function schema(db: D1Database) {
  ready ??= db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS code_items (id TEXT PRIMARY KEY, user TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'code',
      text TEXT NOT NULL, lang TEXT, title TEXT, pinned INTEGER NOT NULL DEFAULT 0, device TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS code_items_user ON code_items(user, updated)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS code_deleted (id TEXT PRIMARY KEY, user TEXT NOT NULL, at INTEGER NOT NULL)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS code_deleted_user ON code_deleted(user, at)`),
  ]).catch((e) => { ready = null; throw e; });
  return ready;
}
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: { "Cache-Control": "no-store" } });
const rid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
const clip = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.slice(0, n) : null);

async function notify(env: CodeEnv, user: string, from?: string) {
  try { await env.ROOMS.get(env.ROOMS.idFromName("user:" + user)).fetch("https://room/notify", { method: "POST", body: JSON.stringify({ type: "code", from }) }); } catch {}
}
const COLS = "id, kind, text, lang, title, pinned, device, created, updated";
const shape = (r: any) => ({ ...r, pinned: !!r.pinned });

export async function handleCode(req: Request, env: CodeEnv, url: URL): Promise<Response> {
  await schema(env.DB);
  const user = await userFromRequest(req, env);
  if (!user) return json({ error: "Non connecté" }, 401);
  const p = url.pathname.split("/").filter(Boolean); // api, code, …
  const m = req.method, now = Date.now(), db = env.DB;

  if (m === "GET" && p.length === 2) {
    const since = Number(url.searchParams.get("since") || 0) || 0;
    const { results } = await db.prepare(`SELECT ${COLS} FROM code_items WHERE user = ? AND updated > ? ORDER BY updated`).bind(user.id, since).all();
    const deleted = since ? (await db.prepare("SELECT id FROM code_deleted WHERE user = ? AND at > ?").bind(user.id, since).all<{ id: string }>()).results.map((r) => r.id) : [];
    return json({ items: results.map(shape), deleted, now });
  }

  if (m === "POST" && p.length === 2) {
    const b: any = await req.json().catch(() => ({}));
    const text = clip(b.text, MAX_TEXT);
    if (!text) return json({ error: "Vide" }, 400);
    const kind = b.kind === "clip" ? "clip" : "code";
    const device = clip(b.device, 40);
    // Presse-papiers : on ignore si identique au dernier clip, et on purge les plus vieux
    if (kind === "clip") {
      const last = await db.prepare("SELECT text FROM code_items WHERE user = ? AND kind = 'clip' ORDER BY updated DESC LIMIT 1").bind(user.id).first<{ text: string }>();
      if (last?.text === text) return json({ ok: true, dup: true });
    }
    const id = rid();
    await db.prepare(`INSERT INTO code_items (id, user, kind, text, lang, title, pinned, device, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, user.id, kind, text, clip(b.lang, 20), clip(b.title, 200), b.pinned ? 1 : 0, device, now, now).run();
    // Nettoyage
    if (kind === "clip") await db.prepare("DELETE FROM code_items WHERE user = ? AND kind = 'clip' AND pinned = 0 AND id NOT IN (SELECT id FROM code_items WHERE user = ? AND kind = 'clip' ORDER BY updated DESC LIMIT ?)").bind(user.id, user.id, MAX_CLIPS).run();
    else {
      const n = await db.prepare("SELECT COUNT(*) AS n FROM code_items WHERE user = ? AND kind = 'code'").bind(user.id).first<{ n: number }>();
      if ((n?.n ?? 0) > MAX_CODE) await db.prepare("DELETE FROM code_items WHERE user = ? AND kind = 'code' AND pinned = 0 AND id NOT IN (SELECT id FROM code_items WHERE user = ? AND kind = 'code' ORDER BY pinned DESC, updated DESC LIMIT ?)").bind(user.id, user.id, MAX_CODE).run();
    }
    await notify(env, user.id, device || undefined);
    return json({ item: shape(await db.prepare(`SELECT ${COLS} FROM code_items WHERE id = ?`).bind(id).first()) }, 201);
  }

  if (ID_RE.test(p[2] || "") && p.length === 3) {
    const id = p[2];
    if (m === "PATCH") {
      const b: any = await req.json().catch(() => ({}));
      const sets: string[] = [], vals: unknown[] = [];
      if ("text" in b) { const t = clip(b.text, MAX_TEXT); if (!t) return json({ error: "Vide" }, 400); sets.push("text = ?"); vals.push(t); }
      if ("title" in b) { sets.push("title = ?"); vals.push(clip(b.title, 200)); }
      if ("lang" in b) { sets.push("lang = ?"); vals.push(clip(b.lang, 20)); }
      if ("pinned" in b) { sets.push("pinned = ?", "kind = 'code'"); vals.push(b.pinned ? 1 : 0); } // épingler un clip le garde comme extrait
      if (!sets.length) return json({ error: "Rien à modifier" }, 400);
      const r = await db.prepare(`UPDATE code_items SET ${sets.join(", ")}, updated = ? WHERE user = ? AND id = ?`).bind(...vals, now, user.id, id).run();
      if (!r.meta.changes) return json({ error: "Introuvable" }, 404);
      await notify(env, user.id);
      return json({ item: shape(await db.prepare(`SELECT ${COLS} FROM code_items WHERE id = ?`).bind(id).first()) });
    }
    if (m === "DELETE") {
      await db.batch([
        db.prepare("DELETE FROM code_items WHERE user = ? AND id = ?").bind(user.id, id),
        db.prepare("INSERT OR REPLACE INTO code_deleted (id, user, at) VALUES (?, ?, ?)").bind(id, user.id, now),
      ]);
      await notify(env, user.id);
      return json({ ok: true });
    }
  }
  return json({ error: "Introuvable" }, 404);
}

export async function purgeCode(env: CodeEnv) {
  await schema(env.DB);
  await env.DB.prepare("DELETE FROM code_items WHERE kind = 'clip' AND pinned = 0 AND updated < ?").bind(Date.now() - CLIP_TTL).run();
  await env.DB.prepare("DELETE FROM code_deleted WHERE at < ?").bind(Date.now() - 90 * 864e5).run();
}
