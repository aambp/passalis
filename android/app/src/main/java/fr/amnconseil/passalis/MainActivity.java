package fr.amnconseil.passalis;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.UUID;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(PassalisPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // Liens de téléchargement (ex. APK) : ouverts dans le navigateur du téléphone
        if (getBridge() != null) getBridge().getWebView().setDownloadListener((url, ua, cd, mime, len) -> {
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) {}
        });
        handleShare(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShare(intent);
    }

    /** Fichiers ou texte partagés depuis une autre appli : copiés dans le cache puis transmis au JS. */
    private void handleShare(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null && "passalis.amn-conseil.fr".equals(intent.getData().getHost())) {
            final String url = intent.getData().toString();
            intent.setAction(Intent.ACTION_MAIN);
            if (getBridge() != null) getBridge().getWebView().post(() -> getBridge().getWebView().loadUrl(url));
            return;
        }
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        final ArrayList<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else {
            ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        }
        final String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        final String type = intent.getType();
        intent.setAction(Intent.ACTION_MAIN); // ne pas retraiter au retour dans l'appli
        new Thread(() -> {
            JSArray files = new JSArray();
            File dir = new File(getCacheDir(), "passalis");
            if (!dir.exists()) dir.mkdirs();
            for (Uri u : uris) {
                try {
                    String name = displayName(u);
                    File dst = new File(dir, UUID.randomUUID().toString().substring(0, 8) + "-" + PassalisPlugin.safeName(name));
                    try (InputStream in = getContentResolver().openInputStream(u); OutputStream out = new FileOutputStream(dst)) {
                        PassalisPlugin.copy(in, out);
                    }
                    String mime = getContentResolver().getType(u);
                    JSObject f = new JSObject();
                    f.put("path", dst.getAbsolutePath());
                    f.put("name", name);
                    f.put("type", mime != null ? mime : (type != null ? type : ""));
                    f.put("size", dst.length());
                    files.put(f);
                } catch (Exception ignored) {}
            }
            JSObject data = new JSObject();
            data.put("files", files);
            if (text != null && uris.isEmpty()) data.put("text", text);
            runOnUiThread(() -> PassalisPlugin.deliverShare(data));
        }).start();
    }

    private String displayName(Uri u) {
        String name = null;
        try (Cursor c = getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) {}
        if (name == null) { name = u.getLastPathSegment(); }
        return name != null ? name : "fichier";
    }
}
