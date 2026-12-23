/** Coffre-fort : le serveur ne stocke que des blocs chiffrés sur l'appareil (AES-GCM 256).
 *  La clé de données (DEK) est elle-même chiffrée par une clé dérivée du code maître (PBKDF2) :
 *  ni le serveur ni la base ne peuvent rien lire. Accès réservé à une vraie session de l'appli. */
import { userFromRequest, type AuthEnv } from "./auth";

const MAX_ITEMS = 3000;
const MAX_BLOB = 64_000;          // base64, par élément
const ID_RE = /^[a-z0-9]{16}$/;
const B64 = /^[A-Za-z0-9_-]+$/;

let ready: Promise<unknown> | null = null;
function ensureSchema(db: D1Database) {
  ready ??= db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS vault_meta (user TEXT PRIMARY KEY, salt TEXT NOT NULL, iter INTEGER NOT NULL,
      wrapped TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, updated INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS vault_items (id TEXT PRIMARY KEY, user TEXT NOT NULL, blob TEXT NOT NULL,
      created INTEGER NOT NULL, updated INTEGER NOT NULL)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS vault_items_user ON vault_items(user, updated)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS vault_deleted (id TEXT PRIMARY KEY, user TEXT NOT NULL, at INTEGER NOT NULL)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS vault_deleted_user ON vault_deleted(user, at)`),
  ]).catch((e) => { ready = null; throw e; });
  return ready;
}
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: { "Cache-Control": "no-store" } });
const okB64 = (s: unknown, max: number) => typeof s === "string" && s.length > 0 && s.length <= max && B64.test(s);

export async function handleVault(req: Request, env: AuthEnv, url: URL): Promise<Response> {
  await ensureSchema(env.DB);
  const user = await userFromRequest(req, env);
  if (!user) return json({ error: "Non connecté" }, 401);
  const p = url.pathname.split("/").filter(Boolean); // api, vault, …
  const m = req.method;

  /* Paramètres de déverrouillage (sel, itérations, DEK chiffrée) */
  if (p[2] === "meta") {
    if (m === "GET") return json({ meta: await env.DB.prepare("SELECT salt, iter, wrapped, version, updated FROM vault_meta WHERE user = ?").bind(user.id).first() });
    if (m === "PUT") {
      const b: any = await req.json().catch(() => ({}));
      if (!okB64(b.salt, 64) || !okB64(b.wrapped, 400) || !Number.isInteger(b.iter) || b.iter < 100_000 || b.iter > 5_000_000)
        return json({ error: "Paramètres invalides" }, 400);
      // Création seulement si absent, sauf remplacement explicite (changement de code ou restauration)
      const ex = await env.DB.prepare("SELECT updated FROM vault_meta WHERE user = ?").bind(user.id).first<{ updated: number }>();
      if (ex && !b.replace) return json({ error: "Un coffre existe déjà" }, 409);
      const now = Date.now();
      const stmts = [env.DB.prepare("INSERT OR REPLACE INTO vault_meta (user, salt, iter, wrapped, version, updated) VALUES (?, ?, ?, ?, 1, ?)").bind(user.id, b.salt, b.iter, b.wrapped, now)];
      // Restauration d'une sauvegarde : on remplace tout le contenu
      if (b.reset) {
        stmts.push(env.DB.prepare("INSERT OR REPLACE INTO vault_deleted (id, user, at) SELECT id, user, ? FROM vault_items WHERE user = ?").bind(now, user.id));
        stmts.push(env.DB.prepare("DELETE FROM vault_items WHERE user = ?").bind(user.id));
      }
      await env.DB.batch(stmts);
      return json({ ok: true, updated: now });
    }
  }

  /* Liste incrémentale */
  if (m === "GET" && p[2] === "items" && !p[3]) {
    const since = Number(url.searchParams.get("since") || 0) || 0;
    const { results } = await env.DB.prepare("SELECT id, blob, created, updated FROM vault_items WHERE user = ? AND updated > ? ORDER BY updated").bind(user.id, since).all();
    const deleted = since ? (await env.DB.prepare("SELECT id FROM vault_deleted WHERE user = ? AND at > ?").bind(user.id, since).all<{ id: string }>()).results.map((r) => r.id) : [];
    return json({ items: results, deleted, now: Date.now() });
  }

  /* Ajout / modification / suppression d'un élément (id choisi par l'appareil) */
  if (p[2] === "items" && ID_RE.test(p[3] || "")) {
    const id = p[3], now = Date.now();
    if (m === "PUT") {
      const b: any = await req.json().catch(() => ({}));
      if (!okB64(b.blob, MAX_BLOB)) return json({ error: "Élément trop volumineux ou invalide" }, 413);
      const own = await env.DB.prepare("SELECT user FROM vault_items WHERE id = ?").bind(id).first<{ user: string }>();
      if (own && own.user !== user.id) return json({ error: "Identifiant déjà pris" }, 409);
      if (!own) {
        const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM vault_items WHERE user = ?").bind(user.id).first<{ n: number }>();
        if ((n?.n ?? 0) >= MAX_ITEMS) return json({ error: `Limite de ${MAX_ITEMS} éléments atteinte` }, 429);
      }
      await env.DB.prepare(`INSERT INTO vault_items (id, user, blob, created, updated) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET blob = excluded.blob, updated = excluded.updated`).bind(id, user.id, b.blob, now, now).run();
      return json({ ok: true, updated: now });
    }
    if (m === "DELETE") {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM vault_items WHERE user = ? AND id = ?").bind(user.id, id),
        env.DB.prepare("INSERT OR REPLACE INTO vault_deleted (id, user, at) VALUES (?, ?, ?)").bind(id, user.id, now),
      ]);
      return json({ ok: true });
    }
  }
  return json({ error: "Introuvable" }, 404);
}

export async function purgeVault(env: AuthEnv) {
  await ensureSchema(env.DB);
  await env.DB.prepare("DELETE FROM vault_deleted WHERE at < ?").bind(Date.now() - 90 * 864e5).run();
}
