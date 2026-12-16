// Pont vers l'appli Android (Capacitor). Sans appli native, toutes les fonctions sont inactives.
const C = window.Capacitor;
export const isNative = !!(C && C.isNativePlatform && C.isNativePlatform());
// L'appli charge le site distant : @capacitor/core n'est pas embarqué, on parle directement au pont natif.
function bridge(name) {
  if (C.Plugins && C.Plugins[name] && typeof C.Plugins[name].keepAlive === "function") return C.Plugins[name];
  return new Proxy({}, {
    get: (_, m) => m === "addListener"
      ? (ev, cb) => C.nativeCallback(name, "addListener", { eventName: ev }, cb)
      : (opts) => C.nativePromise(name, m, opts || {}),
  });
}
export const P = isNative ? bridge("Passalis") : null;

const SLICE = 3 * 256 * 1024; // 768 Ko par appel (multiple de 3 : base64 propre)
function b64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1] || "");
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}
/** Copie un fichier du JS vers le stockage natif ; dest = "cache" | "downloads". */
export async function writeNative(file, dest = "cache", onProgress) {
  const { id } = await P.fileOpen({ name: file.name.split("/").pop() });
  for (let o = 0; o < file.size; o += SLICE) {
    await P.fileAppend({ id, data: await b64(file.slice(o, o + SLICE)) });
    onProgress && onProgress(Math.min(file.size, o + SLICE), file.size);
  }
  return P.fileClose({ id, dest, name: file.name.split("/").pop(), mime: file.type || "application/octet-stream" });
}
export async function fileFromPath(path, name, type) {
  const r = await fetch(C.convertFileSrc(path));
  const b = await r.blob();
  return new File([b], name, { type: type || b.type || "", lastModified: Date.now() });
}
export async function saveToDownloads(file, onProgress) { return writeNative(file, "downloads", onProgress); }
/** Photos et vidéos → galerie (Pictures/Movies › Passalis), le reste → Téléchargements › Passalis. */
export async function saveToDevice(file, onProgress) {
  const media = /^(image|video|audio)\//.test(file.type);
  return writeNative(file, media ? "gallery" : "downloads", onProgress);
}
export async function shareNative(files, text) {
  const paths = [];
  for (const f of files) paths.push((await writeNative(f, "cache")).path);
  const types = [...new Set(files.map((f) => f.type.split("/")[0] || "*"))];
  await P.shareFiles({ paths, mime: types.length === 1 && types[0] !== "*" ? types[0] + "/*" : "*/*", text });
}
export async function compressVideo(file, height = 720, onStep) {
  onStep && onStep("Préparation de la vidéo…");
  const { path } = await writeNative(file, "cache");
  onStep && onStep("Compression de la vidéo…");
  const r = await P.compressVideo({ path, height });
  P.deleteFile({ path });
  const out = await fileFromPath(r.path, file.name.replace(/\.[^.]+$/, "") + ".mp4", "video/mp4");
  P.deleteFile({ path: r.path });
  return out;
}
