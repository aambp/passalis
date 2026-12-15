// Écriture sur disque (Origin Private File System) hors du fil principal : les gros fichiers ne passent pas par la RAM.
const handles = new Map();
let dirP = null;
const dir = () => (dirP ??= navigator.storage.getDirectory().then((r) => r.getDirectoryHandle("recv", { create: true })));

self.onmessage = async (e) => {
  const { id, op, name, offset, data, size } = e.data;
  try {
    const d = await dir();
    if (op === "open") {
      let ah = handles.get(name);
      if (!ah) { const fh = await d.getFileHandle(name, { create: true }); ah = await fh.createSyncAccessHandle(); handles.set(name, ah); }
      return self.postMessage({ id, size: ah.getSize() });
    }
    if (op === "write") {
      const ah = handles.get(name); if (!ah) throw new Error("fichier non ouvert");
      ah.write(new Uint8Array(data), { at: offset });
      return self.postMessage({ id });
    }
    if (op === "truncate") {
      const ah = handles.get(name); if (ah) ah.truncate(size);
      return self.postMessage({ id });
    }
    if (op === "close") {
      const ah = handles.get(name); if (ah) { ah.flush(); ah.close(); handles.delete(name); }
      return self.postMessage({ id });
    }
    if (op === "delete") {
      const ah = handles.get(name); if (ah) { try { ah.close(); } catch {} handles.delete(name); }
      await d.removeEntry(name).catch(() => {});
      return self.postMessage({ id });
    }
    if (op === "list") {
      const names = []; for await (const k of d.keys()) names.push(k);
      return self.postMessage({ id, names });
    }
    throw new Error("op inconnue");
  } catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
};
