package fr.amnconseil.passalis;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.effect.Presentation;
import androidx.media3.transformer.Composition;
import androidx.media3.transformer.EditedMediaItem;
import androidx.media3.transformer.Effects;
import androidx.media3.transformer.ExportException;
import androidx.media3.transformer.ExportResult;
import androidx.media3.transformer.Transformer;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Pont natif de Passalis : service de premier plan pendant les transferts, fichiers reçus via « Partager »,
 * enregistrement dans Téléchargements, partage, notifications et compression vidéo (Media3).
 */
@CapacitorPlugin(
    name = "Passalis",
    permissions = { @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications") }
)
public class PassalisPlugin extends Plugin {

    static final String CHANNEL_EVENTS = "passalis_events";
    private static PassalisPlugin instance;
    private static JSObject pendingShare;

    private final Map<String, FileOutputStream> writers = new HashMap<>();
    private final Map<String, File> files = new HashMap<>();

    @Override
    public void load() {
        instance = this;
        ensureChannel(getContext());
        if (pendingShare != null) { notifyListeners("shared", pendingShare, true); }
    }

    /* ---------- Version de l'appli installée ---------- */
    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        try {
            android.content.pm.PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            r.put("versionName", pi.versionName);
            r.put("versionCode", Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode);
        } catch (Exception ignored) {}
        r.put("android", Build.VERSION.RELEASE);
        call.resolve(r);
    }

    /* ---------- Fichiers reçus depuis le menu « Partager » d'Android ---------- */
    static void deliverShare(JSObject data) {
        pendingShare = data;
        if (instance != null) instance.notifyListeners("shared", data, true);
    }

    @PluginMethod
    public void getShared(PluginCall call) {
        JSObject r = new JSObject();
        r.put("share", pendingShare);
        pendingShare = null;
        call.resolve(r);
    }

    /* ---------- Service de premier plan pendant les transferts ---------- */
    @PluginMethod
    public void keepAlive(PluginCall call) {
        boolean active = Boolean.TRUE.equals(call.getBoolean("active", false));
        Context ctx = getContext();
        Intent i = new Intent(ctx, TransferService.class);
        try {
            if (active) {
                i.putExtra("text", call.getString("text", "Transfert en cours…"));
                i.putExtra("progress", call.getInt("progress", -1));
                ContextCompat.startForegroundService(ctx, i);
            } else {
                ctx.stopService(i);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /* ---------- Notifications ---------- */
    static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = ctx.getSystemService(NotificationManager.class);
            if (nm.getNotificationChannel(CHANNEL_EVENTS) == null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL_EVENTS, "Réceptions", NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription("Fichiers et messages reçus");
                nm.createNotificationChannel(ch);
            }
        }
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject r = new JSObject(); r.put("granted", true); call.resolve(r); return;
        }
        requestPermissionForAlias("notifications", call, "notifPermCallback");
    }

    @PermissionCallback
    private void notifPermCallback(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(r);
    }

    @PluginMethod
    public void notify(PluginCall call) {
        Context ctx = getContext();
        Intent open = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL_EVENTS)
            .setSmallIcon(R.drawable.ic_stat_passalis)
            .setContentTitle(call.getString("title", "Passalis"))
            .setContentText(call.getString("body", ""))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(call.getString("body", "")))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pi);
        try { NotificationManagerCompat.from(ctx).notify(1001, b.build()); } catch (SecurityException ignored) {}
        call.resolve();
    }

    /* ---------- Écriture de fichiers par morceaux (depuis le JS) ---------- */
    @PluginMethod
    public void fileOpen(PluginCall call) {
        try {
            String name = safeName(call.getString("name", "fichier"));
            File dir = new File(getContext().getCacheDir(), "passalis");
            if (!dir.exists()) dir.mkdirs();
            File f = new File(dir, UUID.randomUUID().toString().substring(0, 8) + "-" + name);
            String id = UUID.randomUUID().toString();
            writers.put(id, new FileOutputStream(f));
            files.put(id, f);
            JSObject r = new JSObject(); r.put("id", id); r.put("path", f.getAbsolutePath());
            call.resolve(r);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void fileAppend(PluginCall call) {
        FileOutputStream out = writers.get(call.getString("id", ""));
        if (out == null) { call.reject("fichier inconnu"); return; }
        try {
            out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void fileClose(PluginCall call) {
        String id = call.getString("id", "");
        FileOutputStream out = writers.remove(id);
        File f = files.remove(id);
        if (out == null || f == null) { call.reject("fichier inconnu"); return; }
        try {
            out.close();
            JSObject r = new JSObject();
            r.put("path", f.getAbsolutePath());
            String dest = call.getString("dest", "cache");
            if ("downloads".equals(dest) || "gallery".equals(dest)) {
                String display = call.getString("name", f.getName());
                String mime = call.getString("mime", "application/octet-stream");
                String uri = "gallery".equals(dest) ? publishToGallery(f, display, mime) : publishToDownloads(f, display, mime);
                r.put("uri", uri);
                r.put("where", "gallery".equals(dest) ? "galerie" : "téléchargements");
                f.delete();
            }
            call.resolve(r);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    private String publishToDownloads(File src, String name, String mime) throws Exception {
        Context ctx = getContext();
        name = safeName(name);
        if (Build.VERSION.SDK_INT >= 29) {
            ContentResolver cr = ctx.getContentResolver();
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, name);
            v.put(MediaStore.Downloads.MIME_TYPE, mime);
            v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Passalis");
            v.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new Exception("Impossible de créer le fichier");
            try (InputStream in = new FileInputStream(src); OutputStream out = cr.openOutputStream(uri)) { copy(in, out); }
            v.clear(); v.put(MediaStore.Downloads.IS_PENDING, 0);
            cr.update(uri, v, null, null);
            return uri.toString();
        } else {
            File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Passalis");
            if (!dir.exists()) dir.mkdirs();
            File dst = new File(dir, name);
            try (InputStream in = new FileInputStream(src); OutputStream out = new FileOutputStream(dst)) { copy(in, out); }
            return Uri.fromFile(dst).toString();
        }
    }

    /** Photos / vidéos / audio : visibles dans la Galerie (Pictures, Movies, Music › Passalis). */
    private String publishToGallery(File src, String name, String mime) throws Exception {
        if (Build.VERSION.SDK_INT < 29) return publishToDownloads(src, name, mime);
        Context ctx = getContext();
        ContentResolver cr = ctx.getContentResolver();
        Uri coll; String dir;
        if (mime.startsWith("video/")) { coll = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY); dir = Environment.DIRECTORY_MOVIES; }
        else if (mime.startsWith("audio/")) { coll = MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY); dir = Environment.DIRECTORY_MUSIC; }
        else { coll = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY); dir = Environment.DIRECTORY_PICTURES; }
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName(name));
        v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, dir + "/Passalis");
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = cr.insert(coll, v);
        if (uri == null) throw new Exception("Impossible de créer le fichier");
        try (InputStream in = new FileInputStream(src); OutputStream out = cr.openOutputStream(uri)) { copy(in, out); }
        v.clear(); v.put(MediaStore.MediaColumns.IS_PENDING, 0);
        cr.update(uri, v, null, null);
        return uri.toString();
    }

    /** Ouvre un fichier enregistré avec l'appli adaptée (galerie, lecteur PDF…). */
    @PluginMethod
    public void openUri(PluginCall call) {
        try {
            Uri uri = Uri.parse(call.getString("uri", ""));
            String mime = call.getString("mime", "*/*");
            if ("file".equals(uri.getScheme())) uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", new File(uri.getPath()));
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, mime == null || mime.isEmpty() ? "*/*" : mime);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(Intent.createChooser(i, "Ouvrir avec").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        } catch (Exception e) { call.reject("Aucune appli pour ouvrir ce fichier"); }
    }

    /** Ouvre le dossier Passalis où le fichier a été rangé (gestionnaire de fichiers). */
    /** Mise à jour intégrée : télécharge l'APK puis lance l'installeur Android. */
    @PluginMethod
    public void installUpdate(PluginCall call) {
        final String url = call.getString("url", "https://passalis.amn-conseil.fr/passalis.apk");
        final Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= 26 && !ctx.getPackageManager().canRequestPackageInstalls()) {
            try {
                ctx.startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Exception ignored) {}
            call.reject("permission");
            return;
        }
        new Thread(() -> {
            try {
                File out = new File(ctx.getCacheDir(), "passalis-update.apk");
                java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url + (url.contains("?") ? "&" : "?") + "t=" + System.currentTimeMillis()).openConnection();
                c.setUseCaches(false);
                long total = c.getContentLengthLong(), done = 0, last = 0;
                try (InputStream in = c.getInputStream(); OutputStream os = new FileOutputStream(out)) {
                    byte[] buf = new byte[65536]; int n;
                    while ((n = in.read(buf)) > 0) {
                        os.write(buf, 0, n); done += n;
                        if (total > 0 && done - last > total / 50) { last = done; JSObject p = new JSObject(); p.put("pct", (int) (done * 100 / total)); notifyListeners("updProgress", p); }
                    }
                }
                Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", out);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(i);
                call.resolve();
            } catch (Exception e) { call.reject("Téléchargement impossible : " + e.getMessage()); }
        }).start();
    }

    @PluginMethod
    public void openFolder(PluginCall call) {
        String mime = call.getString("mime", "");
        boolean gallery = "galerie".equals(call.getString("where", ""));
        String dir = !gallery ? "Download" : mime.startsWith("video/") ? "Movies" : mime.startsWith("audio/") ? "Music" : "Pictures";
        Context ctx = getContext();
        try {
            Uri u = Uri.parse("content://com.android.externalstorage.documents/document/primary%3A" + dir + "%2FPassalis");
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(u, "vnd.android.document/directory");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            call.resolve(); return;
        } catch (Exception ignored) {}
        try {
            Intent i = gallery ? Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_GALLERY) : new Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("Impossible d'ouvrir le dossier"); }
    }

    @PluginMethod
    public void deleteFile(PluginCall call) {
        String p = call.getString("path", "");
        File f = new File(p);
        if (f.getAbsolutePath().startsWith(getContext().getCacheDir().getAbsolutePath())) f.delete();
        call.resolve();
    }

    /* ---------- Partage natif ---------- */
    @PluginMethod
    public void shareFiles(PluginCall call) {
        try {
            JSArray paths = call.getArray("paths", new JSArray());
            ArrayList<Uri> uris = new ArrayList<>();
            String mime = call.getString("mime", "*/*");
            for (int i = 0; i < paths.length(); i++) {
                File f = new File(paths.getString(i));
                uris.add(FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f));
            }
            Intent send = new Intent(uris.size() > 1 ? Intent.ACTION_SEND_MULTIPLE : Intent.ACTION_SEND);
            send.setType(mime);
            if (uris.size() > 1) send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            else if (uris.size() == 1) send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            String text = call.getString("text", null);
            if (text != null) send.putExtra(Intent.EXTRA_TEXT, text);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, "Partager");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    /* ---------- Compression vidéo (H.264, hauteur réduite) ---------- */
    @PluginMethod
    public void compressVideo(PluginCall call) {
        String in = call.getString("path", "");
        int height = call.getInt("height", 720);
        File src = new File(in);
        if (!src.exists()) { call.reject("fichier introuvable"); return; }
        File out = new File(src.getParentFile(), "c-" + UUID.randomUUID().toString().substring(0, 8) + ".mp4");
        call.setKeepAlive(true);
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                Transformer t = new Transformer.Builder(getContext())
                    .setVideoMimeType(MimeTypes.VIDEO_H264)
                    .setAudioMimeType(MimeTypes.AUDIO_AAC)
                    .addListener(new Transformer.Listener() {
                        @Override
                        public void onCompleted(Composition composition, ExportResult result) {
                            JSObject r = new JSObject();
                            r.put("path", out.getAbsolutePath());
                            r.put("size", out.length());
                            call.resolve(r);
                            call.setKeepAlive(false);
                        }
                        @Override
                        public void onError(Composition composition, ExportResult result, ExportException e) {
                            out.delete();
                            call.reject(e.getMessage());
                            call.setKeepAlive(false);
                        }
                    })
                    .build();
                EditedMediaItem item = new EditedMediaItem.Builder(MediaItem.fromUri(Uri.fromFile(src)))
                    .setEffects(new Effects(Collections.emptyList(), Collections.singletonList(Presentation.createForHeight(height))))
                    .build();
                t.start(item, out.getAbsolutePath());
            } catch (Exception e) {
                call.reject(e.getMessage());
                call.setKeepAlive(false);
            }
        });
    }

    /* ---------- Utilitaires ---------- */
    static String safeName(String n) {
        if (n == null || n.isEmpty()) return "fichier";
        n = n.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_");
        return n.length() > 120 ? n.substring(n.length() - 120) : n;
    }

    static void copy(InputStream in, OutputStream out) throws Exception {
        byte[] buf = new byte[1 << 16];
        int r;
        while ((r = in.read(buf)) > 0) out.write(buf, 0, r);
    }
}
