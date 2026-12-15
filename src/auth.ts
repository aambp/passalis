/** Comptes Passalis : e-mail + mot de passe (PBKDF2), sessions signées HMAC, anti-force-brute D1. */

export interface AuthEnv {
  DB: D1Database;
  AUTH_SECRET?: string;
}

const enc = new TextEncoder();
const SESSION_DAYS = 90;
const PBKDF2_ITER = 100_000; // maximum accepté par Workers
const MAX_FAILS = 8;          // tentatives ratées par IP / 15 min
const MAX_SIGNUPS = 5;        // inscriptions par IP / heure

let schemaReady: Promise<unknown> | null = null;
function ensureSchema(db: D1Database) {
  schemaReady ??= db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, pass_hash TEXT NOT NULL, salt TEXT NOT NULL,
      token_version INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_login INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS auth_events (ip TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS auth_events_ip ON auth_events(ip, kind, at)`),
  ]).catch((e) => { schemaReady = null; throw e; });
  return schemaReady;
}

const b64u = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const randHex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hashPassword(password: string, saltHex: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = Uint8Array.from(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITER }, key, 256);
  return b64u(bits);
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function hmac(secret: string, data: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

/** Jeton : base64url(JSON {u, v, e}) . signature */
async function makeToken(env: AuthEnv, uid: string, version: number) {
  const body = b64u(enc.encode(JSON.stringify({ u: uid, v: version, e: Date.now() + SESSION_DAYS * 864e5 })));
  return `${body}.${await hmac(env.AUTH_SECRET!, body)}`;
}

export type User = { id: string; email: string; name: string | null };

/** Utilisateur du jeton « Authorization: Bearer … », ou null. */
export async function userFromRequest(req: Request, env: AuthEnv): Promise<User | null> {
  if (!env.AUTH_SECRET) return null;
  const m = /^Bearer (.+)$/.exec(req.headers.get("Authorization") || "");
  if (!m) return null;
  const [body, sig] = m[1].split(".");
  if (!body || !sig || !safeEqual(sig, await hmac(env.AUTH_SECRET, body))) return null;
  let p: { u: string; v: number; e: number };
  try { p = JSON.parse(new TextDecoder().decode(fromB64u(body))); } catch { return null; }
  if (!p || p.e < Date.now()) return null;
  await ensureSchema(env.DB);
  const row = await env.DB.prepare("SELECT id, email, name, token_version FROM users WHERE id = ?").bind(p.u).first<any>();
  if (!row || row.token_version !== p.v) return null;
  return { id: row.id, email: row.email, name: row.name };
}

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const clientIp = (req: Request) => req.headers.get("CF-Connecting-IP") || "?";

async function countEvents(env: AuthEnv, ip: string, kind: string, sinceMs: number) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM auth_events WHERE ip = ? AND kind = ? AND at > ?").bind(ip, kind, Date.now() - sinceMs).first<{ n: number }>();
  return r?.n ?? 0;
}
const logEvent = (env: AuthEnv, ip: string, kind: string) =>
  env.DB.prepare("INSERT INTO auth_events (ip, kind, at) VALUES (?, ?, ?)").bind(ip, kind, Date.now()).run();

/** Routes /api/auth/* */
export async function handleAuth(req: Request, env: AuthEnv, path: string): Promise<Response> {
  if (!env.AUTH_SECRET) return json({ error: "Comptes non configurés sur le serveur" }, 503);
  await ensureSchema(env.DB);

  if (path === "/api/auth/me" && req.method === "GET") {
    const u = await userFromRequest(req, env);
    return u ? json({ user: u }) : json({ error: "Non connecté" }, 401);
  }

  if (path === "/api/auth/logout-all" && req.method === "POST") {
    const u = await userFromRequest(req, env);
    if (!u) return json({ error: "Non connecté" }, 401);
    await env.DB.prepare("UPDATE users SET token_version = token_version + 1 WHERE id = ?").bind(u.id).run();
    return json({ ok: true });
  }

  if (req.method !== "POST" || (path !== "/api/auth/signup" && path !== "/api/auth/login")) return json({ error: "Introuvable" }, 404);

  let b: any;
  try { b = await req.json(); } catch { return json({ error: "Requête invalide" }, 400); }
  const email = String(b?.email || "").trim().toLowerCase();
  const password = String(b?.password || "");
  const ip = clientIp(req);
  // Ménage occasionnel des traces anciennes
  if (Math.random() < 0.05) await env.DB.prepare("DELETE FROM auth_events WHERE at < ?").bind(Date.now() - 864e5).run();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return json({ error: "Adresse e-mail invalide" }, 400);

  if (path === "/api/auth/signup") {
    if (password.length < 8 || password.length > 200) return json({ error: "Mot de passe : 8 caractères minimum" }, 400);
    if ((await countEvents(env, ip, "signup", 3600e3)) >= MAX_SIGNUPS) return json({ error: "Trop d'inscriptions depuis ce réseau, réessaie plus tard" }, 429);
    const name = String(b?.name || "").trim().slice(0, 60) || null;
    const id = randHex(12), salt = randHex(16);
    const hash = await hashPassword(password, salt);
    try {
      await env.DB.prepare("INSERT INTO users (id, email, name, pass_hash, salt, created_at, last_login) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(id, email, name, hash, salt, Date.now(), Date.now()).run();
    } catch {
      return json({ error: "Un compte existe déjà avec cet e-mail" }, 409);
    }
    await logEvent(env, ip, "signup");
    return json({ token: await makeToken(env, id, 0), user: { id, email, name } });
  }

  // Connexion
  if ((await countEvents(env, ip, "fail", 15 * 60e3)) >= MAX_FAILS) return json({ error: "Trop de tentatives, réessaie dans 15 minutes" }, 429);
  const row = await env.DB.prepare("SELECT id, email, name, pass_hash, salt, token_version FROM users WHERE email = ?").bind(email).first<any>();
  const hash = await hashPassword(password, row?.salt || "00".repeat(16)); // même coût si l'e-mail n'existe pas
  if (!row || !safeEqual(hash, row.pass_hash)) {
    await logEvent(env, ip, "fail");
    return json({ error: "E-mail ou mot de passe incorrect" }, 401);
  }
  await env.DB.prepare("UPDATE users SET last_login = ? WHERE id = ?").bind(Date.now(), row.id).run();
  return json({ token: await makeToken(env, row.id, row.token_version), user: { id: row.id, email: row.email, name: row.name } });
}
