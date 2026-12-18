/** « Enregistrés » : liens, publications (Facebook…), textes et captures gardés sur le compte et synchronisés
 *  entre tous les appareils. Contrairement aux transferts, ces données sont stockées en clair côté serveur
 *  (nécessaire pour l'aperçu automatique et l'enregistrement depuis l'extension ou le Raccourci iOS). */
import { userFromRequest, type AuthEnv, type User } from "./auth";

export interface SavesEnv extends AuthEnv {
  ROOMS: DurableObjectNamespace;
}

const MAX_SAVES = 5000;               // par compte
const MAX_SHOT = 1_800_000;           // capture : 1,8 Mo (limite D1 ≈ 2 Mo par valeur)
const MAX_KEYS = 10;
const ID_RE = /^[a-z0-9]{16}$/;

let ready: Promise<unknown> | null = null;
function ensureSchema(db: D1Database) {
  ready ??= db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS saves (
      id TEXT PRIMARY KEY, user TEXT NOT NULL, kind TEXT NOT NULL, url TEXT, title TEXT, descr TEXT, site TEXT, image TEXT,
      text TEXT, note TEXT, tags TEXT NOT NULL DEFAULT '', is_read INTEGER NOT NULL DEFAULT 0, source TEXT,
      shot BLOB, shot_type TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS saves_user ON saves(user, updated)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS saves_url ON saves(user, url)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS saves_deleted (id TEXT PRIMARY KEY, user TEXT NOT NULL, at INTEGER NOT NULL)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS saves_deleted_user ON saves_deleted(user, at)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS save_keys (id TEXT PRIMARY KEY, user TEXT NOT NULL, hash TEXT UNIQUE NOT NULL,
      label TEXT, created INTEGER NOT NULL, last_used INTEGER)`),
  ]).catch((e) => { ready = null; throw e; });
  return ready;
}

const json = (d: unknown, status = 200) => Response.json(d, { status, headers: { "Cache-Control": "no-store", ...CORS } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS" };
const rid = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
const sha256 = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const clip = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);

/** Session de l'appli OU clé personnelle « psk_… » (extension, Raccourci iOS). */
async function authUser(req: Request, env: SavesEnv): Promise<User | null> {
  const u = await userFromRequest(req, env);
  if (u) return u;
  const m = /^Bearer (psk_[a-f0-9]{40})$/.exec(req.headers.get("Authorization") || "");
  if (!m) return null;
  const row = await env.DB.prepare(`SELECT k.id AS kid, u.id, u.email, u.name FROM save_keys k JOIN users u ON u.id = k.user WHERE k.hash = ?`)
    .bind(await sha256(m[1])).first<any>();
  if (!row) return null;
  if (Math.random() < 0.2) await env.DB.prepare("UPDATE save_keys SET last_used = ? WHERE id = ?").bind(Date.now(), row.kid).run();
  return { id: row.id, email: row.email, name: row.name };
}

/** Prévient en direct les appareils connectés au compte (salle « user:<id> »). */
async function notify(env: SavesEnv, user: string) {
  try { await env.ROOMS.get(env.ROOMS.idFromName("user:" + user)).fetch("https://room/notify", { method: "POST", body: JSON.stringify({ type: "saves" }) }); } catch {}
}

const tagsIn = (v: unknown): string => {
  const arr = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,#]/) : [];
  const t = [...new Set(arr.map((x) => String(x).trim().toLowerCase().replace(/\s+/g, "-").slice(0, 30)).filter(Boolean))].slice(0, 12);
  return t.length ? "," + t.join(",") + "," : "";
};
const tagsOut = (s: string) => (s ? s.split(",").filter(Boolean) : []);

function firstUrl(text: string | null): string | null {
  const m = text && /\bhttps?:\/\/[^\s<>"']+/i.exec(text);
  return m ? m[0].replace(/[).,;!?]+$/, "") : null;
}
function cleanUrl(u: string | null): string | null {
  if (!u) return null;
  try {
    const x = new URL(u);
    if (!/^https?:$/.test(x.protocol)) return null;
    for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid$|mibextid$|igsh$|si$|gclid$|ref_src$)/.test(k)) x.searchParams.delete(k);
    return x.toString().slice(0, 2000);
  } catch { return null; }
}

/** Aperçu : og:title, og:description, og:image, via HTMLRewriter (4 s max). */
async function preview(url: string) {
  const host = new URL(url).hostname.replace(/^www\.|^m\.|^mbasic\.|^web\./, "");
  const isFb = /(^|\.)(facebook\.com|fb\.com|fb\.watch|instagram\.com|threads\.net)$/.test(host);
  const out: Record<string, string> = {};
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
    const res = await fetch(url, {
      signal: ctl.signal, redirect: "follow",
      // Facebook sert ses balises Open Graph à son propre robot d'aperçu, pas aux navigateurs non connectés
      headers: { "User-Agent": isFb ? "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)" : "Mozilla/5.0 (compatible; PassalisBot/1.0; +https://passalis.amn-conseil.fr)", "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.6" },
    });
    clearTimeout(t);
    if (!res.ok || !(res.headers.get("content-type") || "").includes("html")) return { site: host };
    let title = "";
    const rw = new HTMLRewriter()
      .on("meta", { element(e) {
        const k = (e.getAttribute("property") || e.getAttribute("name") || "").toLowerCase();
        const v = e.getAttribute("content");
        if (v && ["og:title", "og:description", "og:image", "og:site_name", "twitter:title", "twitter:description", "twitter:image", "description"].includes(k) && !out[k]) out[k] = v;
      } })
      .on("title", { text(t) { if (title.length < 300) title += t.text; } });
    const ctl2 = new AbortController(); const t2 = setTimeout(() => ctl2.abort(), 3000);
    await rw.transform(res).text().catch(() => {}); clearTimeout(t2);
    const dec = (s?: string) => (s || "").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#039;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
    let ttl = dec(out["og:title"] || out["twitter:title"] || title);
    // Page de connexion Facebook renvoyée à la place de la publication : on n'en garde rien
    if (/^(facebook|log in|connexion|se connecter)/i.test(ttl) && !out["og:image"]) ttl = "";
    let img = dec(out["og:image"] || out["twitter:image"]);
    try { if (img) img = new URL(img, res.url).toString(); } catch { img = ""; }
    return { title: ttl.slice(0, 300) || null, descr: dec(out["og:description"] || out["twitter:description"] || out["description"]).slice(0, 600) || null,
      image: img.slice(0, 1000) || null, site: dec(out["og:site_name"]).slice(0, 80) || host };
  } catch { return { site: host }; }
}

const COLS = "id, kind, url, title, descr, site, image, text, note, tags, is_read, source, shot_type, created, updated";
const shape = (r: any) => ({ ...r, tags: tagsOut(r.tags), read: !!r.is_read, is_read: undefined, shot: !!r.shot_type, shot_type: undefined });

export async function handleSaves(req: Request, env: SavesEnv, url: URL): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...CORS, "Access-Control-Max-Age": "86400" } });
  await ensureSchema(env.DB);
  const p = url.pathname.split("/").filter(Boolean); // api, saves, …
  const m = req.method;
  const user = await authUser(req, env);
  if (!user) return json({ error: "Non connecté" }, 401);

  /* ---------- Clés personnelles (extension, Raccourci iOS) ---------- */
  if (p[2] === "keys") {
    // Seule une vraie session de l'appli peut gérer les clés
    if (!(await userFromRequest(req, env))) return json({ error: "Session de l'appli requise" }, 403);
    if (m === "GET") {
      const { results } = await env.DB.prepare("SELECT id, label, created, last_used FROM save_keys WHERE user = ? ORDER BY created DESC").bind(user.id).all();
      return json({ keys: results });
    }
    if (m === "POST") {
      const b: any = await req.json().catch(() => ({}));
      const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM save_keys WHERE user = ?").bind(user.id).first<{ n: number }>();
      if ((n?.n ?? 0) >= MAX_KEYS) return json({ error: `${MAX_KEYS} clés maximum : supprimes-en une` }, 429);
      const key = "psk_" + [...crypto.getRandomValues(new Uint8Array(20))].map((b) => b.toString(16).padStart(2, "0")).join("");
      const id = rid(12);
      await env.DB.prepare("INSERT INTO save_keys (id, user, hash, label, created) VALUES (?, ?, ?, ?, ?)")
        .bind(id, user.id, await sha256(key), clip(b?.label, 60) || "Clé", Date.now()).run();
      return json({ id, key });
    }
    if (m === "DELETE" && p[3]) {
      await env.DB.prepare("DELETE FROM save_keys WHERE user = ? AND id = ?").bind(user.id, p[3]).run();
      return json({ ok: true });
    }
    return json({ error: "Introuvable" }, 404);
  }

  /* ---------- Liste (synchro incrémentale avec ?since=) ---------- */
  if (m === "GET" && p.length === 2) {
    const since = Number(url.searchParams.get("since") || 0) || 0;
    const { results } = await env.DB.prepare(`SELECT ${COLS} FROM saves WHERE user = ? AND updated > ? ORDER BY updated DESC LIMIT 2000`).bind(user.id, since).all();
    const deleted = since
      ? (await env.DB.prepare("SELECT id FROM saves_deleted WHERE user = ? AND at > ?").bind(user.id, since).all<{ id: string }>()).results.map((r) => r.id)
      : [];
    return json({ saves: results.map(shape), deleted, now: Date.now() });
  }

  /* ---------- Capture ---------- */
  if (m === "GET" && p[3] === "shot" && ID_RE.test(p[2] || "")) {
    const r = await env.DB.prepare("SELECT shot, shot_type FROM saves WHERE user = ? AND id = ?").bind(user.id, p[2]).first<any>();
    if (!r?.shot) return json({ error: "Introuvable" }, 404);
    return new Response(new Uint8Array(r.shot), { headers: { "Content-Type": r.shot_type || "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable", ...CORS } });
  }

  /* ---------- Ajout ---------- */
  if (m === "POST" && p.length === 2) {
    let b: any = {}, shot: File | null = null;
    const ct = req.headers.get("content-type") || "";
    try {
      if (ct.includes("multipart/form-data") || ct.includes("application/x-www-form-urlencoded")) {
        const f = await req.formData();
        for (const [k, v] of f.entries()) {
          if (typeof v === "string") b[k] = v;
          else if ((k === "shot" || k === "file" || k === "image") && (v as File).size) shot = v as File;
        }
      } else if (ct.includes("json")) b = await req.json();
      else { const t = await req.text(); b = { text: t }; }
    } catch { return json({ error: "Requête invalide" }, 400); }
    if (shot && (shot.size > MAX_SHOT || !/^image\/(jpeg|png|webp|gif|heic)$/.test(shot.type || "image/jpeg")))
      return json({ error: "Image trop lourde (1,8 Mo max) ou format non pris en charge" }, 413);

    let text = clip(b.text, 20000);
    const link = cleanUrl(clip(b.url, 2000) || firstUrl(text));
    // Texte partagé = seulement le lien (cas fréquent depuis l'appli Facebook) : on ne le garde pas en double
    if (text && link && text.replace(/\s+/g, "") === (b.url || firstUrl(text) || "").replace(/\s+/g, "")) text = null;
    if (!link && !text && !shot) return json({ error: "Rien à enregistrer" }, 400);

    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM saves WHERE user = ?").bind(user.id).first<{ n: number }>();
    if ((n?.n ?? 0) >= MAX_SAVES) return json({ error: `Limite de ${MAX_SAVES} enregistrements atteinte` }, 429);

    const now = Date.now();
    const note = clip(b.note, 4000), tags = tagsIn(b.tags), source = clip(b.source, 40);
    // Même lien déjà enregistré : on le remonte en tête (et on complète note / tags)
    if (link && !shot) {
      const ex = await env.DB.prepare("SELECT id, note, tags FROM saves WHERE user = ? AND url = ?").bind(user.id, link).first<any>();
      if (ex) {
        const mergedTags = tagsIn([...tagsOut(ex.tags), ...tagsOut(tags)]);
        await env.DB.prepare("UPDATE saves SET note = COALESCE(?, note), tags = ?, text = COALESCE(?, text), is_read = 0, updated = ? WHERE id = ?")
          .bind(note, mergedTags, text, now, ex.id).run();
        await notify(env, user.id);
        const row = await env.DB.prepare(`SELECT ${COLS} FROM saves WHERE id = ?`).bind(ex.id).first();
        return json({ save: shape(row), existed: true });
      }
    }
    const meta = link ? await preview(link) : {} as any;
    const id = rid(16);
    const kind = link ? "link" : shot ? "image" : "text";
    const title = clip(b.title, 300) && !/^https?:\/\//.test(b.title) ? clip(b.title, 300) : meta.title || null;
    await env.DB.prepare(`INSERT INTO saves (id, user, kind, url, title, descr, site, image, text, note, tags, source, shot, shot_type, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, user.id, kind, link, title, meta.descr || null, meta.site || null, meta.image || null, text, note, tags, source,
        shot ? await shot.arrayBuffer() : null, shot ? shot.type || "image/jpeg" : null, now, now).run();
    await notify(env, user.id);
    const row = await env.DB.prepare(`SELECT ${COLS} FROM saves WHERE id = ?`).bind(id).first();
    return json({ save: shape(row) }, 201);
  }

  /* ---------- Modification / suppression ---------- */
  if (ID_RE.test(p[2] || "") && p.length === 3) {
    const id = p[2];
    if (m === "PATCH") {
      const b: any = await req.json().catch(() => ({}));
      const sets: string[] = [], vals: unknown[] = [];
      if ("note" in b) { sets.push("note = ?"); vals.push(clip(b.note, 4000)); }
      if ("title" in b) { sets.push("title = ?"); vals.push(clip(b.title, 300)); }
      if ("tags" in b) { sets.push("tags = ?"); vals.push(tagsIn(b.tags)); }
      if ("read" in b) { sets.push("is_read = ?"); vals.push(b.read ? 1 : 0); }
      if (b.refresh) {
        const r = await env.DB.prepare("SELECT url FROM saves WHERE user = ? AND id = ?").bind(user.id, id).first<any>();
        if (r?.url) { const mt = await preview(r.url); sets.push("title = COALESCE(?, title)", "descr = COALESCE(?, descr)", "image = COALESCE(?, image)", "site = COALESCE(?, site)"); vals.push(mt.title || null, (mt as any).descr || null, (mt as any).image || null, mt.site || null); }
      }
      if (!sets.length) return json({ error: "Rien à modifier" }, 400);
      const r = await env.DB.prepare(`UPDATE saves SET ${sets.join(", ")}, updated = ? WHERE user = ? AND id = ?`).bind(...vals, Date.now(), user.id, id).run();
      if (!r.meta.changes) return json({ error: "Introuvable" }, 404);
      await notify(env, user.id);
      return json({ save: shape(await env.DB.prepare(`SELECT ${COLS} FROM saves WHERE id = ?`).bind(id).first()) });
    }
    if (m === "DELETE") {
      const now = Date.now();
      await env.DB.batch([
        env.DB.prepare("DELETE FROM saves WHERE user = ? AND id = ?").bind(user.id, id),
        env.DB.prepare("INSERT OR REPLACE INTO saves_deleted (id, user, at) VALUES (?, ?, ?)").bind(id, user.id, now),
      ]);
      await notify(env, user.id);
      return json({ ok: true });
    }
  }
  return json({ error: "Introuvable" }, 404);
}

/** Ménage (cron) : traces de suppression de plus de 90 jours. */
export async function purgeSaves(env: SavesEnv) {
  await ensureSchema(env.DB);
  await env.DB.prepare("DELETE FROM saves_deleted WHERE at < ?").bind(Date.now() - 90 * 864e5).run();
}
