/** Coffre-fort : le serveur ne stocke que des blocs chiffrés sur l'appareil (AES-GCM 256).
 *  - Coffre perso : DEK chiffrée par une clé dérivée du code maître (PBKDF2).
 *  - Coffres partagés : chaque coffre a sa propre clé, chiffrée pour chaque membre avec sa clé publique RSA-OAEP
 *    (la clé privée est elle-même chiffrée par la DEK du membre). Le serveur ne voit jamais aucune clé en clair.
 *  Accès réservé à une vraie session de l'appli. */
import { userFromRequest, type AuthEnv } from "./auth";

const MAX_ITEMS = 3000, MAX_BLOB = 64_000, MAX_FILE = 1_700_000, MAX_FILES_BYTES = 200_000_000, MAX_SPACES = 10, MAX_MEMBERS = 12;
const ID_RE = /^[a-z0-9]{16}$/;
const B64 = /^[A-Za-z0-9_-]+$/;

let ready: Promise<unknown> | null = null;
function ensureSchema(db: D1Database) {
  ready ??= (async () => {
    await db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS vault_meta (user TEXT PRIMARY KEY, salt TEXT NOT NULL, iter INTEGER NOT NULL,
        wrapped TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, updated INTEGER NOT NULL)`),
      db.prepare(`CREATE TABLE IF NOT EXISTS vault_items (id TEXT PRIMARY KEY, user TEXT NOT NULL, blob TEXT NOT NULL,
        created INTEGER NOT NULL, updated INTEGER NOT NULL)`),
      db.prepare(`CREATE INDEX IF NOT EXISTS vault_items_user ON vault_items(user, updated)`),
      db.prepare(`CREATE TABLE IF NOT EXISTS vault_deleted (id TEXT PRIMARY KEY, user TEXT NOT NULL, at INTEGER NOT NULL)`),
      db.prepare(`CREATE INDEX IF NOT EXISTS vault_deleted_user ON vault_deleted(user, at)`),
      db.prepare(`CREATE TABLE IF NOT EXISTS vault_spaces (id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL)`),
      db.prepare(`CREATE TABLE IF NOT EXISTS vault_members (space TEXT NOT NULL, user TEXT NOT NULL, wrapped TEXT NOT NULL, added INTEGER NOT NULL, PRIMARY KEY (space, user))`),
      db.prepare(`CREATE INDEX IF NOT EXISTS vault_members_user ON vault_members(user)`),
      db.prepare(`CREATE TABLE IF NOT EXISTS vault_files (id TEXT PRIMARY KEY, user TEXT NOT NULL, space TEXT, data BLOB NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL)`),
      db.prepare(`CREATE INDEX IF NOT EXISTS vault_files_user ON vault_files(user)`),
      db.prepare(`CREATE TABLE IF NOT EXISTS vault_emergency (owner TEXT NOT NULL, contact TEXT NOT NULL, wrapped TEXT NOT NULL, delay_days INTEGER NOT NULL,
        requested INTEGER, created INTEGER NOT NULL, PRIMARY KEY (owner, contact))`),
      db.prepare(`CREATE INDEX IF NOT EXISTS vault_emergency_contact ON vault_emergency(contact)`),
      db.prepare(`CREATE TABLE IF NOT EXISTS vault_shares (id TEXT PRIMARY KEY, user TEXT NOT NULL, blob TEXT NOT NULL, expires INTEGER NOT NULL, created INTEGER NOT NULL)`),
    ]);
    // Colonnes ajoutées après la première version (ignorées si déjà présentes)
    for (const sql of ["ALTER TABLE vault_meta ADD COLUMN pub TEXT", "ALTER TABLE vault_meta ADD COLUMN priv TEXT",
      "ALTER TABLE vault_items ADD COLUMN space TEXT", "ALTER TABLE vault_deleted ADD COLUMN space TEXT"])
      await db.prepare(sql).run().catch(() => {});
    await db.prepare("CREATE INDEX IF NOT EXISTS vault_items_space ON vault_items(space, updated)").run();
  })().catch((e) => { ready = null; throw e; });
  return ready;
}
const json = (d: unknown, status = 200) => Response.json(d, { status, headers: { "Cache-Control": "no-store" } });
const okB64 = (s: unknown, max: number) => typeof s === "string" && s.length > 0 && s.length <= max && B64.test(s);
const rid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");

async function mySpaces(db: D1Database, user: string): Promise<string[]> {
  return (await db.prepare("SELECT space FROM vault_members WHERE user = ?").bind(user).all<{ space: string }>()).results.map((r) => r.space);
}
async function canUse(db: D1Database, user: string, space: string | null) {
  if (!space) return true;
  return !!(await db.prepare("SELECT 1 FROM vault_members WHERE space = ? AND user = ?").bind(space, user).first());
}

export async function handleVault(req: Request, env: AuthEnv, url: URL): Promise<Response> {
  await ensureSchema(env.DB);
  const p = url.pathname.split("/").filter(Boolean); // api, vault, …
  const m = req.method, now = Date.now(), db = env.DB;
  /* Lien de partage à usage unique : lecture publique, supprimé dès la 1re lecture (la clé reste dans l'ancre #, jamais envoyée) */
  if (p[2] === "share" && m === "GET" && ID_RE.test(p[3] || "")) {
    const r = await db.prepare("DELETE FROM vault_shares WHERE id = ? RETURNING blob, expires").bind(p[3]).first<{ blob: string; expires: number }>();
    if (!r || r.expires < now) return json({ error: "Lien expiré ou déjà ouvert" }, 410);
    return json({ blob: r.blob });
  }
  const user = await userFromRequest(req, env);
  if (!user) return json({ error: "Non connecté" }, 401);

  /* ---------- Paramètres du coffre perso ---------- */
  if (p[2] === "meta") {
    if (m === "GET") return json({ meta: await db.prepare("SELECT salt, iter, wrapped, pub, priv, version, updated FROM vault_meta WHERE user = ?").bind(user.id).first() });
    if (m === "PUT") {
      const b: any = await req.json().catch(() => ({}));
      if (!okB64(b.salt, 64) || !okB64(b.wrapped, 400) || !Number.isInteger(b.iter) || b.iter < 100_000 || b.iter > 5_000_000)
        return json({ error: "Paramètres invalides" }, 400);
      const ex = await db.prepare("SELECT updated FROM vault_meta WHERE user = ?").bind(user.id).first();
      if (ex && !b.replace) return json({ error: "Un coffre existe déjà" }, 409);
      const pub = okB64(b.pub, 1200) ? b.pub : null, priv = okB64(b.priv, 4000) ? b.priv : null;
      const stmts = [ex && !b.reset && !pub
        ? db.prepare("UPDATE vault_meta SET salt = ?, iter = ?, wrapped = ?, updated = ? WHERE user = ?").bind(b.salt, b.iter, b.wrapped, now, user.id)
        : db.prepare("INSERT OR REPLACE INTO vault_meta (user, salt, iter, wrapped, pub, priv, version, updated) VALUES (?, ?, ?, ?, ?, ?, 1, ?)").bind(user.id, b.salt, b.iter, b.wrapped, pub, priv, now)];
      if (b.reset) { // restauration : on vide le coffre perso (et les accès d'urgence, liés à l'ancienne clé)
        stmts.push(db.prepare("DELETE FROM vault_emergency WHERE owner = ?").bind(user.id));
        stmts.push(db.prepare("INSERT OR REPLACE INTO vault_deleted (id, user, at, space) SELECT id, user, ?, NULL FROM vault_items WHERE user = ? AND space IS NULL").bind(now, user.id));
        stmts.push(db.prepare("DELETE FROM vault_items WHERE user = ? AND space IS NULL").bind(user.id));
      }
      await db.batch(stmts);
      return json({ ok: true, updated: now });
    }
  }
  /* Paire de clés pour le partage (ajoutée au 1er déverrouillage si absente) */
  if (p[2] === "keys" && m === "PUT") {
    const b: any = await req.json().catch(() => ({}));
    if (!okB64(b.pub, 1200) || !okB64(b.priv, 4000)) return json({ error: "Clés invalides" }, 400);
    const r = await db.prepare("UPDATE vault_meta SET pub = ?, priv = ? WHERE user = ? AND pub IS NULL").bind(b.pub, b.priv, user.id).run();
    return json({ ok: !!r.meta.changes });
  }
  /* Clé publique d'un membre (pour lui partager un coffre) */
  if (p[2] === "pubkey" && m === "GET") {
    const email = (url.searchParams.get("email") || "").trim().toLowerCase();
    const r = await db.prepare("SELECT u.id, u.name, u.email, v.pub FROM users u JOIN vault_meta v ON v.user = u.id WHERE lower(u.email) = ?").bind(email).first<any>();
    if (!r) return json({ error: "Aucun compte Passalis avec un coffre pour cet e-mail" }, 404);
    if (!r.pub) return json({ error: "Cette personne doit d'abord ouvrir son coffre une fois" }, 409);
    return json({ user: r.id, name: r.name, email: r.email, pub: r.pub });
  }

  /* ---------- Lien de partage à usage unique (création) ---------- */
  if (p[2] === "share" && m === "POST" && !p[3]) {
    const b: any = await req.json().catch(() => ({}));
    if (!okB64(b.blob, 40_000)) return json({ error: "Contenu invalide" }, 400);
    const hours = Math.min(168, Math.max(1, Number(b.hours) || 24));
    const n = await db.prepare("SELECT COUNT(*) AS n FROM vault_shares WHERE user = ? AND expires > ?").bind(user.id, now).first<{ n: number }>();
    if ((n?.n ?? 0) >= 50) return json({ error: "Trop de liens actifs" }, 429);
    const id = rid();
    await db.prepare("INSERT INTO vault_shares (id, user, blob, expires, created) VALUES (?, ?, ?, ?, ?)").bind(id, user.id, b.blob, now + hours * 3600e3, now).run();
    return json({ id, expires: now + hours * 3600e3 });
  }

  /* ---------- Accès d'urgence ---------- */
  if (p[2] === "emergency") {
    if (m === "GET" && !p[3]) {
      const granted = (await db.prepare(`SELECT e.contact AS id, u.email, u.name, e.delay_days AS delay, e.requested, e.created FROM vault_emergency e JOIN users u ON u.id = e.contact WHERE e.owner = ?`).bind(user.id).all<any>()).results;
      const received = (await db.prepare(`SELECT e.owner AS id, u.email, u.name, e.delay_days AS delay, e.requested, e.created FROM vault_emergency e JOIN users u ON u.id = e.owner WHERE e.contact = ?`).bind(user.id).all<any>()).results
        .map((r) => ({ ...r, available: !!r.requested && now >= r.requested + r.delay * 864e5 }));
      return json({ granted, received, now });
    }
    if (m === "POST" && !p[3]) { // le propriétaire désigne un contact (DEK chiffrée avec la clé publique du contact)
      const b: any = await req.json().catch(() => ({}));
      const delay = Math.min(90, Math.max(1, Math.round(Number(b.delay) || 7)));
      if (typeof b.contact !== "string" || b.contact === user.id || !okB64(b.wrapped, 1200)) return json({ error: "Paramètres invalides" }, 400);
      const n = await db.prepare("SELECT COUNT(*) AS n FROM vault_emergency WHERE owner = ?").bind(user.id).first<{ n: number }>();
      if ((n?.n ?? 0) >= 5) return json({ error: "5 contacts d'urgence maximum" }, 429);
      await db.prepare("INSERT OR REPLACE INTO vault_emergency (owner, contact, wrapped, delay_days, requested, created) VALUES (?, ?, ?, ?, NULL, ?)").bind(user.id, b.contact, b.wrapped, delay, now).run();
      return json({ ok: true });
    }
    const other = p[3] || "";
    if (m === "DELETE" && !p[4]) { // révoquer (propriétaire) ou renoncer (contact)
      await db.prepare("DELETE FROM vault_emergency WHERE (owner = ? AND contact = ?) OR (owner = ? AND contact = ?)").bind(user.id, other, other, user.id).run();
      return json({ ok: true });
    }
    if (m === "POST" && p[4] === "deny") {
      await db.prepare("UPDATE vault_emergency SET requested = NULL WHERE owner = ? AND contact = ?").bind(user.id, other).run();
      return json({ ok: true });
    }
    if (m === "POST" && p[4] === "request") {
      const r = await db.prepare("UPDATE vault_emergency SET requested = COALESCE(requested, ?) WHERE owner = ? AND contact = ?").bind(now, other, user.id).run();
      if (!r.meta.changes) return json({ error: "Introuvable" }, 404);
      return json({ ok: true });
    }
    if (m === "GET" && p[4] === "open") {
      const e = await db.prepare("SELECT wrapped, delay_days, requested FROM vault_emergency WHERE owner = ? AND contact = ?").bind(other, user.id).first<any>();
      if (!e) return json({ error: "Introuvable" }, 404);
      if (!e.requested || now < e.requested + e.delay_days * 864e5) return json({ error: "Accès pas encore disponible" }, 403);
      const { results } = await db.prepare("SELECT id, blob FROM vault_items WHERE user = ? AND space IS NULL").bind(other).all();
      return json({ wrapped: e.wrapped, items: results });
    }
    return json({ error: "Introuvable" }, 404);
  }

  /* ---------- Coffres partagés ---------- */
  if (p[2] === "spaces") {
    const sid = p[3];
    if (m === "GET" && !sid) {
      const { results } = await db.prepare(`SELECT s.id, s.name, s.owner, s.created, m.wrapped FROM vault_members m JOIN vault_spaces s ON s.id = m.space WHERE m.user = ? ORDER BY s.created`).bind(user.id).all<any>();
      for (const s of results) {
        s.members = (await db.prepare("SELECT u.id, u.email, u.name FROM vault_members m JOIN users u ON u.id = m.user WHERE m.space = ? ORDER BY m.added").bind(s.id).all()).results;
      }
      return json({ spaces: results });
    }
    if (m === "POST" && !sid) {
      const b: any = await req.json().catch(() => ({}));
      const name = typeof b.name === "string" ? b.name.trim().slice(0, 60) : "";
      if (!name || !okB64(b.wrapped, 1200)) return json({ error: "Nom ou clé invalide" }, 400);
      const n = await db.prepare("SELECT COUNT(*) AS n FROM vault_spaces WHERE owner = ?").bind(user.id).first<{ n: number }>();
      if ((n?.n ?? 0) >= MAX_SPACES) return json({ error: `${MAX_SPACES} coffres partagés maximum` }, 429);
      const id = rid();
      await db.batch([
        db.prepare("INSERT INTO vault_spaces (id, owner, name, created) VALUES (?, ?, ?, ?)").bind(id, user.id, name, now),
        db.prepare("INSERT INTO vault_members (space, user, wrapped, added) VALUES (?, ?, ?, ?)").bind(id, user.id, b.wrapped, now),
      ]);
      return json({ id });
    }
    if (!ID_RE.test(sid || "")) return json({ error: "Introuvable" }, 404);
    const sp = await db.prepare("SELECT owner, name FROM vault_spaces WHERE id = ?").bind(sid).first<{ owner: string; name: string }>();
    if (!sp || !(await canUse(db, user.id, sid))) return json({ error: "Introuvable" }, 404);
    const isOwner = sp.owner === user.id;
    if (p[4] === "members") {
      if (m === "POST") {
        if (!isOwner) return json({ error: "Seul le créateur peut ajouter des membres" }, 403);
        const b: any = await req.json().catch(() => ({}));
        if (typeof b.user !== "string" || !okB64(b.wrapped, 1200)) return json({ error: "Paramètres invalides" }, 400);
        const n = await db.prepare("SELECT COUNT(*) AS n FROM vault_members WHERE space = ?").bind(sid).first<{ n: number }>();
        if ((n?.n ?? 0) >= MAX_MEMBERS) return json({ error: `${MAX_MEMBERS} membres maximum` }, 429);
        await db.prepare("INSERT OR REPLACE INTO vault_members (space, user, wrapped, added) VALUES (?, ?, ?, ?)").bind(sid, b.user, b.wrapped, now).run();
        return json({ ok: true });
      }
      if (m === "DELETE" && p[5]) {
        if (!isOwner && p[5] !== user.id) return json({ error: "Non autorisé" }, 403);
        if (p[5] === sp.owner) return json({ error: "Le créateur ne peut pas quitter : supprime le coffre" }, 400);
        await db.prepare("DELETE FROM vault_members WHERE space = ? AND user = ?").bind(sid, p[5]).run();
        return json({ ok: true });
      }
    }
    if (!p[4] && m === "PATCH" && isOwner) {
      const b: any = await req.json().catch(() => ({}));
      const name = typeof b.name === "string" ? b.name.trim().slice(0, 60) : "";
      if (!name) return json({ error: "Nom invalide" }, 400);
      await db.prepare("UPDATE vault_spaces SET name = ? WHERE id = ?").bind(name, sid).run();
      return json({ ok: true });
    }
    if (!p[4] && m === "DELETE") {
      if (!isOwner) return json({ error: "Seul le créateur peut supprimer ce coffre" }, 403);
      await db.batch([
        db.prepare("INSERT OR REPLACE INTO vault_deleted (id, user, at, space) SELECT id, user, ?, space FROM vault_items WHERE space = ?").bind(now, sid),
        db.prepare("DELETE FROM vault_items WHERE space = ?").bind(sid),
        db.prepare("DELETE FROM vault_files WHERE space = ?").bind(sid),
        db.prepare("DELETE FROM vault_members WHERE space = ?").bind(sid),
        db.prepare("DELETE FROM vault_spaces WHERE id = ?").bind(sid),
      ]);
      return json({ ok: true });
    }
    return json({ error: "Introuvable" }, 404);
  }

  /* ---------- Éléments ---------- */
  if (m === "GET" && p[2] === "items" && !p[3]) {
    const since = Number(url.searchParams.get("since") || 0) || 0;
    const spaces = await mySpaces(db, user.id);
    const inSp = spaces.length ? ` OR space IN (${spaces.map(() => "?").join(",")})` : "";
    const { results } = await db.prepare(`SELECT id, blob, space, created, updated FROM vault_items WHERE ((user = ? AND space IS NULL)${inSp}) AND updated > ? ORDER BY updated`)
      .bind(user.id, ...spaces, since).all();
    const deleted = since ? (await db.prepare(`SELECT id FROM vault_deleted WHERE ((user = ? AND space IS NULL)${inSp}) AND at > ?`).bind(user.id, ...spaces, since).all<{ id: string }>()).results.map((r) => r.id) : [];
    return json({ items: results, deleted, spaces, now });
  }
  if (p[2] === "items" && ID_RE.test(p[3] || "")) {
    const id = p[3];
    const ex = await db.prepare("SELECT user, space FROM vault_items WHERE id = ?").bind(id).first<{ user: string; space: string | null }>();
    if (ex && !(ex.space ? await canUse(db, user.id, ex.space) : ex.user === user.id)) return json({ error: "Introuvable" }, 404);
    if (m === "PUT") {
      const b: any = await req.json().catch(() => ({}));
      if (!okB64(b.blob, MAX_BLOB)) return json({ error: "Élément trop volumineux ou invalide" }, 413);
      const space = typeof b.space === "string" && ID_RE.test(b.space) ? b.space : null;
      if (!(await canUse(db, user.id, space))) return json({ error: "Coffre partagé introuvable" }, 404);
      if (!ex) {
        const n = await db.prepare("SELECT COUNT(*) AS n FROM vault_items WHERE user = ?").bind(user.id).first<{ n: number }>();
        if ((n?.n ?? 0) >= MAX_ITEMS) return json({ error: `Limite de ${MAX_ITEMS} éléments atteinte` }, 429);
      }
      const stmts = [db.prepare(`INSERT INTO vault_items (id, user, blob, space, created, updated) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET blob = excluded.blob, space = excluded.space, updated = excluded.updated`).bind(id, ex?.user || user.id, b.blob, space, now, now)];
      // Déplacé vers un autre coffre : on le signale comme supprimé de l'ancien
      if (ex && ex.space !== space) stmts.push(db.prepare("UPDATE vault_files SET space = ? WHERE id IN (SELECT value FROM json_each(?))").bind(space, JSON.stringify(Array.isArray(b.files) ? b.files.filter((f: unknown) => typeof f === "string" && ID_RE.test(f)) : [])));
      await db.batch(stmts);
      return json({ ok: true, updated: now });
    }
    if (m === "DELETE") {
      await db.batch([
        db.prepare("DELETE FROM vault_items WHERE id = ?").bind(id),
        db.prepare("INSERT OR REPLACE INTO vault_deleted (id, user, at, space) VALUES (?, ?, ?, ?)").bind(id, user.id, now, ex?.space ?? null),
      ]);
      return json({ ok: true });
    }
  }

  /* ---------- Pièces jointes chiffrées ---------- */
  if (p[2] === "files" && ID_RE.test(p[3] || "")) {
    const fid = p[3];
    const ex = await db.prepare("SELECT user, space FROM vault_files WHERE id = ?").bind(fid).first<{ user: string; space: string | null }>();
    const allowed = ex && (ex.space ? await canUse(db, user.id, ex.space) : ex.user === user.id);
    if (m === "GET") {
      if (!allowed) return json({ error: "Introuvable" }, 404);
      const r = await db.prepare("SELECT data FROM vault_files WHERE id = ?").bind(fid).first<{ data: ArrayBuffer }>();
      return new Response(new Uint8Array(r!.data), { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "private, max-age=31536000, immutable" } });
    }
    if (m === "PUT") {
      if (ex) return json({ error: "Déjà envoyé" }, 409);
      const space = url.searchParams.get("space");
      const sp = space && ID_RE.test(space) ? space : null;
      if (!(await canUse(db, user.id, sp))) return json({ error: "Coffre partagé introuvable" }, 404);
      const data = await req.arrayBuffer();
      if (!data.byteLength || data.byteLength > MAX_FILE) return json({ error: "Fichier trop lourd (1,6 Mo max après compression)" }, 413);
      const used = await db.prepare("SELECT COALESCE(SUM(size), 0) AS s FROM vault_files WHERE user = ?").bind(user.id).first<{ s: number }>();
      if ((used?.s ?? 0) + data.byteLength > MAX_FILES_BYTES) return json({ error: "Espace des pièces jointes plein (200 Mo)" }, 429);
      await db.prepare("INSERT INTO vault_files (id, user, space, data, size, created) VALUES (?, ?, ?, ?, ?, ?)").bind(fid, user.id, sp, data, data.byteLength, now).run();
      return json({ ok: true });
    }
    if (m === "DELETE") {
      if (allowed) await db.prepare("DELETE FROM vault_files WHERE id = ?").bind(fid).run();
      return json({ ok: true });
    }
  }
  return json({ error: "Introuvable" }, 404);
}

export async function purgeVault(env: AuthEnv) {
  await ensureSchema(env.DB);
  await env.DB.prepare("DELETE FROM vault_deleted WHERE at < ?").bind(Date.now() - 90 * 864e5).run();
  await env.DB.prepare("DELETE FROM vault_shares WHERE expires < ?").bind(Date.now()).run();
}
