package com.local.jury;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;
import java.io.File;
import java.io.FileInputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "Jury")
public class JuryPlugin extends Plugin {
    private static WeakReference<JuryPlugin> current = new WeakReference<>(null);
    private final Map<String, Uri> picked = new HashMap<>();
    private final Map<String, Long> pickedAt = new HashMap<>();
    private String pendingExport;
    private boolean notificationRequested;

    @Override public void load() { current = new WeakReference<>(this); }
    static void stopFromNotification() {
        JuryPlugin plugin = current.get();
        if (plugin != null) plugin.notifyListeners("stopGeneration", new JSObject());
    }
    void back() { notifyListeners("back", new JSObject()); }
    @Override protected void handleOnPause() { notifyListeners("lifecycle", new JSObject().put("active", false)); }
    @Override protected void handleOnResume() { notifyListeners("lifecycle", new JSObject().put("active", true)); }
    @Override protected void handleOnDestroy() {
        // A destroyed web view has no parser or orchestration left. Stop charging
        // requests; persisted partial answers are recovered on the next launch.
        HttpTransport.cancelAll();
        GenerationService.end(getContext());
        if (current.get() == this) current.clear();
    }
    private void reject(PluginCall call, Exception error) { call.reject(error.getMessage() == null ? "操作失败" : error.getMessage()); }
    @PluginMethod public void getAll(PluginCall call) { try { call.resolve(JuryStore.get(getContext()).getAll()); } catch (Exception e) { reject(call, e); } }
    @PluginMethod public void saveAll(PluginCall call) { try { call.resolve(JuryStore.get(getContext()).save(call.getData())); } catch (Exception e) { reject(call, e); } }
    @PluginMethod public void setSecret(PluginCall call) { try { call.resolve(JuryStore.get(getContext()).setSecret(call.getString("id", ""), call.getString("key", ""))); } catch (Exception e) { reject(call, e); } }

    @PluginMethod public void beginGeneration(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= 33 && !notificationRequested && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    notificationRequested = true;
                    ActivityCompat.requestPermissions(getActivity(), new String[] { Manifest.permission.POST_NOTIFICATIONS }, 156);
                }
                GenerationService.begin(getContext());
                call.resolve();
            } catch (Exception e) { reject(call, e); }
        });
    }
    @PluginMethod public void endGeneration(PluginCall call) { GenerationService.end(getContext()); call.resolve(); }
    @PluginMethod public void http(PluginCall call) {
        try { HttpTransport.start(getContext(), call.getData(), event -> notifyListeners("http", event)); call.resolve(); }
        catch (Exception e) { reject(call, e); }
    }
    @PluginMethod public void cancelHttp(PluginCall call) { HttpTransport.cancel(call.getString("id", "")); call.resolve(); }
    @PluginMethod public void moveToBackground(PluginCall call) { getActivity().runOnUiThread(() -> getActivity().moveTaskToBack(true)); call.resolve(); }
    @PluginMethod public void openExternal(PluginCall call) {
        try {
            Uri uri = Uri.parse(call.getString("url", ""));
            if (!("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))) throw new Exception("仅允许打开 HTTP/HTTPS 链接");
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, uri)); call.resolve();
        } catch (Exception e) { reject(call, e); }
    }
    @PluginMethod public void copyText(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            ClipboardManager manager = getContext().getSystemService(ClipboardManager.class);
            manager.setPrimaryClip(ClipData.newPlainText("Jury", call.getString("text", ""))); call.resolve();
        });
    }
    @PluginMethod public void readCatalog(PluginCall call) {
        try {
            File file = new File(getContext().getFilesDir(), "catalog.json");
            JSONObject object = new JSONObject(new String(JuryDocuments.read(new FileInputStream(file), 10 * 1024 * 1024), StandardCharsets.UTF_8));
            call.resolve(new JSObject().put("catalog", object));
        } catch (Exception e) { call.resolve(new JSObject()); }
    }
    @PluginMethod public void writeCatalog(PluginCall call) {
        try { JuryStore.atomicWrite(new File(getContext().getFilesDir(), "catalog.json"), call.getObject("catalog").toString()); call.resolve(); }
        catch (Exception e) { reject(call, e); }
    }

    @PluginMethod public void saveImage(PluginCall call) {
        try {
            JSONObject result = JuryDocuments.saveImage(getContext(), call.getString("mime", ""), call.getString("base64", ""));
            File file = JuryDocuments.imageFile(getContext(), result.getString("id"), result.getString("ext"));
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(file.getAbsolutePath(), options);
            if (options.outWidth <= 0 || options.outHeight <= 0) throw new Exception("图片解码失败");
            options.inSampleSize = 1;
            while ((long) (options.outWidth / options.inSampleSize) * (options.outHeight / options.inSampleSize) > 12000000L) options.inSampleSize *= 2;
            options.inJustDecodeBounds = false;
            Bitmap bitmap = BitmapFactory.decodeFile(file.getAbsolutePath(), options);
            if (bitmap == null) throw new Exception("图片解码失败");
            com.google.mlkit.vision.text.TextRecognizer recognizer = TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build());
            recognizer.process(InputImage.fromBitmap(bitmap, 0)).addOnSuccessListener(text -> {
                try { result.put("text", text.getText()); call.resolve(new JSObject(result.toString())); }
                catch (Exception e) { reject(call, e); }
            }).addOnFailureListener(error -> {
                try { call.resolve(new JSObject(result.toString())); } catch (Exception e) { reject(call, e); }
            }).addOnCompleteListener(task -> { bitmap.recycle(); recognizer.close(); });
        } catch (Exception e) { reject(call, e); }
    }
    @PluginMethod public void readImage(PluginCall call) {
        try {
            String ext = call.getString("ext", "");
            File file = JuryDocuments.imageFile(getContext(), call.getString("id", ""), ext);
            byte[] bytes = JuryDocuments.read(new FileInputStream(file), 5 * 1024 * 1024);
            call.resolve(new JSObject().put("base64", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)).put("mime", JuryDocuments.imageMime(ext)));
        } catch (Exception e) { reject(call, e); }
    }
    @PluginMethod public void extractOffice(PluginCall call) {
        try { call.resolve(new JSObject().put("text", JuryDocuments.extractOffice(call.getString("name", ""), call.getString("base64", "")))); }
        catch (Exception e) { reject(call, e); }
    }

    @PluginMethod public void pickFiles(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(call, intent, "filesPicked");
    }
    @ActivityCallback private void filesPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) { call.resolve(new JSObject()); return; }
        try {
            picked.entrySet().removeIf(entry -> System.currentTimeMillis() - pickedAt.getOrDefault(entry.getKey(), 0L) > 600000);
            pickedAt.keySet().retainAll(picked.keySet());
            Intent intent = result.getData();
            JSArray files = new JSArray(), tooLarge = new JSArray();
            java.util.List<Uri> uris = new java.util.ArrayList<>();
            if (intent.getClipData() != null) for (int i = 0; i < Math.min(intent.getClipData().getItemCount(), 6); i++) uris.add(intent.getClipData().getItemAt(i).getUri());
            else if (intent.getData() != null) uris.add(intent.getData());
            for (Uri uri : uris) {
                JSONObject file = JuryDocuments.metadata(getContext(), uri);
                if (file.optLong("size") > 20 * 1024 * 1024) { tooLarge.put(file.optString("name")); continue; }
                String ext = JuryDocuments.extension(file.getString("name"));
                String mime = JuryDocuments.imageMime(ext);
                if (!mime.isEmpty()) {
                    byte[] bytes = JuryDocuments.read(getContext().getContentResolver().openInputStream(uri), 20 * 1024 * 1024);
                    file.put("mime", mime).put("base64", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP));
                } else file.put("mime", "");
                String token = UUID.randomUUID().toString();
                picked.put(token, uri); pickedAt.put(token, System.currentTimeMillis());
                file.put("path", token); files.put(file);
            }
            call.resolve(new JSObject().put("files", files).put("tooLarge", tooLarge));
        } catch (Exception e) { reject(call, e); }
    }
    @PluginMethod public void readPicked(PluginCall call) {
        try {
            String token = call.getString("path", "");
            Uri uri = picked.remove(token); Long when = pickedAt.remove(token);
            if (uri == null || when == null || System.currentTimeMillis() - when > 600000) throw new Exception("文件未授权或已过期，请重新选择附件");
            JSONObject meta = JuryDocuments.metadata(getContext(), uri);
            byte[] bytes = JuryDocuments.read(getContext().getContentResolver().openInputStream(uri), 20 * 1024 * 1024);
            call.resolve(new JSObject().put("name", meta.optString("name")).put("base64", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)));
        } catch (Exception e) { reject(call, e); }
    }

    private void createDocument(PluginCall call, String mime, String filename, String content) throws Exception {
        if (pendingExport != null) throw new Exception("已有文件正在导出");
        pendingExport = content;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).setType(mime).addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE, filename);
        startActivityForResult(call, intent, "exported");
    }
    @PluginMethod public void exportData(PluginCall call) {
        try {
            JSONObject data = JuryStore.get(getContext()).exportData();
            JuryDocuments.portableImages(getContext(), data, true);
            createDocument(call, "application/json", "jury-backup.json", data.toString(1));
        } catch (Exception e) { reject(call, e); }
    }
    @PluginMethod public void exportText(PluginCall call) {
        try { createDocument(call, "text/markdown", call.getString("filename", "对话导出.md"), call.getString("content", "")); }
        catch (Exception e) { reject(call, e); }
    }
    @ActivityCallback private void exported(PluginCall call, ActivityResult result) {
        String content = pendingExport; pendingExport = null;
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || content == null) { call.resolve(new JSObject()); return; }
        try {
            Uri uri = result.getData().getData();
            try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) { out.write(content.getBytes(StandardCharsets.UTF_8)); }
            call.resolve(new JSObject().put("path", uri.toString()));
        } catch (Exception e) { reject(call, e); }
    }
    @PluginMethod public void importData(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
        startActivityForResult(call, intent, "imported");
    }
    @ActivityCallback private void imported(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) { call.resolve(new JSObject().put("canceled", true)); return; }
        try {
            byte[] bytes = JuryDocuments.read(getContext().getContentResolver().openInputStream(result.getData().getData()), 256 * 1024 * 1024);
            JSONObject incoming = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            if (incoming.optJSONObject("config") == null || incoming.optJSONArray("sessions") == null) throw new Exception("不是有效的 Jury 备份");
            HttpTransport.cancelAll();
            JuryDocuments.portableImages(getContext(), incoming, false);
            call.resolve(JuryStore.get(getContext()).importData(incoming));
        } catch (Exception e) { reject(call, e); }
    }
}
