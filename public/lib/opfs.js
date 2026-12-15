// Stockage des fichiers reçus : sur disque (OPFS) quand c'est possible, en mémoire sinon.
let worker = null, seq = 0, ok = null;
const pend = new Map();
const mem = new Map(); // repli mémoire : name -> { parts: Map(offset -> Uint8Array), size }

function call(msg, transfer) {
  return new Promise((res, rej) => {
    const id = ++seq; pend.set(id, { res, rej });
    worker.postMessage({ ...msg, id }, transfer || []);
  });
}

export async function available() {
  if (ok !== null) return ok;
  try {
    if (!navigator.storage?.getDirectory || !window.Worker) return (ok = false);
    worker = new Worker("/lib/opfs-worker.js");
    worker.onmessage = (e) => { const p = pend.get(e.data.id); if (!p) return; pend.delete(e.data.id); e.data.error ? p.rej(new Error(e.data.error)) : p.res(e.data); };
    worker.onerror = () => {};
    await Promise.race([call({ op: "open", name: "__probe" }), new Promise((_, r) => setTimeout(() => r(new Error("timeout")), 3000))]);
    await call({ op: "delete", name: "__probe" });
    ok = true;
    try { navigator.storage.persist && navigator.storage.persist(); } catch {}
  } catch { ok = false; }
  return ok;
}

/** Fichier en cours d'écriture. `offset` de départ = taille déjà présente (reprise). */
export async function openSink(name) {
  if (await available()) {
    const r = await call({ op: "open", name });
    return {
      size: r.size,
      write: (offset, u8) => { const b = u8.byteOffset || u8.byteLength !== u8.buffer.byteLength ? u8.slice() : u8; return call({ op: "write", name, offset, data: b.buffer }, [b.buffer]); },
      truncate: (size) => call({ op: "truncate", name, size }),
      close: () => call({ op: "close", name }),
    };
  }
  let m = mem.get(name); if (!m) { m = { parts: [], size: 0 }; mem.set(name, m); }
  return {
    size: m.size,
    write: async (offset, u8) => { if (offset !== m.size) { m.parts = m.parts.filter((x) => x.o < offset); m.size = offset; } m.parts.push({ o: offset, b: u8 }); m.size = offset + u8.byteLength; },
    truncate: async (size) => { m.parts = m.parts.filter((x) => x.o < size); m.size = Math.min(m.size, size); },
    close: async () => {},
  };
}

/** Récupère un fichier terminé (adossé au disque si OPFS). */
export async function getFile(name, fname, type, lastModified) {
  if (await available()) {
    const root = await navigator.storage.getDirectory();
    const d = await root.getDirectoryHandle("recv", { create: true });
    const f = await (await d.getFileHandle(name)).getFile();
    return new File([f], fname, { type: type || f.type || "", lastModified: lastModified || f.lastModified });
  }
  const m = mem.get(name);
  return new File(m ? m.parts.map((x) => x.b) : [], fname, { type: type || "", lastModified: lastModified || Date.now() });
}

export async function remove(name) {
  if (await available()) return call({ op: "delete", name }).catch(() => {});
  mem.delete(name);
}
export async function list() { return (await available()) ? (await call({ op: "list" })).names : [...mem.keys()]; }
export const persistent = () => ok === true;
