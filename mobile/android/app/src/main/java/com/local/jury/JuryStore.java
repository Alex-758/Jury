package com.local.jury;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;

final class JuryStore {
    private static JuryStore instance;
    private final File directory;
    private JSONObject data;
    private static final String KEY_ALIAS = "jury-api-secrets-v1";

    static synchronized JuryStore get(Context context) throws Exception {
        if (instance == null) instance = new JuryStore(context.getApplicationContext());
        return instance;
    }

    private JuryStore(Context context) throws Exception {
        directory = context.getFilesDir();
        AtomicFile file = new AtomicFile(new File(directory, "jury.json"));
        if (file.getBaseFile().exists() || new File(directory, "jury.json.bak").exists()) {
            data = new JSONObject(new String(file.readFully(), StandardCharsets.UTF_8));
            transformSecrets(data.optJSONObject("config"), false);
        } else data = new JSONObject().put("config", new JSONObject()).put("sessions", new JSONArray());
        // The service cannot survive a force-stop/process death. Keep partial text
        // and make the interruption explicit when opening the next process.
        JSONArray sessions = data.optJSONArray("sessions");
        if (sessions != null) {
            boolean recovered = false;
            for (int i = 0; i < sessions.length(); i++) {
                JSONObject session = sessions.optJSONObject(i);
                JSONArray messages = session == null ? null : session.optJSONArray("messages");
                if (messages == null) continue;
                for (int j = 0; j < messages.length(); j++) {
                    JSONObject message = messages.optJSONObject(j);
                    if (message == null) continue;
                    JSONArray results = message.optJSONArray("results");
                    if (results != null) for (int k = 0; k < results.length(); k++) recovered |= recoverResult(results.optJSONObject(k));
                    recovered |= recoverResult(message.optJSONObject("merge"));
                    recovered |= recoverReview(message.optJSONObject("review"));
                    JSONArray reviews = message.optJSONArray("reviews");
                    if (reviews != null) for (int k = 0; k < reviews.length(); k++) recovered |= recoverReview(reviews.optJSONObject(k));
                }
            }
            if (recovered) persist(data);
        }
    }

    private boolean recoverResult(JSONObject result) throws Exception {
        if (result == null || !("streaming".equals(result.optString("status")) || "pending".equals(result.optString("status")))) return false;
        result.put("status", "stopped").put("error", "应用进程已结束，已保留保存的部分回答，可重新生成");
        return true;
    }

    private boolean recoverReview(JSONObject review) throws Exception {
        if (review == null) return false;
        boolean changed = false;
        JSONArray items = review.optJSONArray("items");
        if (items != null) for (int i = 0; i < items.length(); i++) changed |= recoverResult(items.optJSONObject(i));
        changed |= recoverResult(review.optJSONObject("verdict"));
        if (changed) review.put("stopped", true);
        return changed;
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) return (SecretKey) store.getKey(KEY_ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    private Object protect(Object value, boolean encrypt) throws Exception {
        if (value == null || value == JSONObject.NULL || "".equals(value)) return "";
        if (encrypt) {
            if (!(value instanceof String)) throw new Exception("密钥格式无效，请重新填写 API 密钥");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key());
            return new JSONObject().put("androidEnc", Base64.encodeToString(cipher.doFinal(((String) value).getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP))
                .put("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP));
        }
        if (!(value instanceof JSONObject)) return value;
        JSONObject object = (JSONObject) value;
        if (!object.has("androidEnc")) throw new Exception("此密钥来自其他设备的加密存储，请在电脑版导出备份后导入");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(object.getString("iv"), Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(object.getString("androidEnc"), Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    private void transformSecrets(JSONObject config, boolean encrypt) throws Exception {
        if (config == null) return;
        for (String field : new String[] { "providers", "models" }) {
            JSONArray list = config.optJSONArray(field);
            if (list != null) for (int i = 0; i < list.length(); i++) {
                JSONObject provider = list.optJSONObject(i);
                if (provider != null && provider.has("apiKey")) provider.put("apiKey", protect(provider.opt("apiKey"), encrypt));
            }
        }
        JSONObject search = config.optJSONObject("search");
        if (search != null && search.has("apiKey")) search.put("apiKey", protect(search.opt("apiKey"), encrypt));
    }

    private void persist(JSONObject next) throws Exception {
        JSONObject disk = new JSONObject(next.toString());
        transformSecrets(disk.optJSONObject("config"), true);
        atomicWrite(new File(directory, "jury.json"), disk.toString());
    }

    static void atomicWrite(File destination, String text) throws Exception {
        AtomicFile file = new AtomicFile(destination);
        FileOutputStream out = null;
        try {
            out = file.startWrite();
            out.write(text.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
            file.finishWrite(out);
        } catch (Exception error) { file.failWrite(out); throw error; }
    }

    synchronized JSObject getAll() throws Exception {
        JSONObject result = new JSONObject(data.toString());
        sanitize(result.optJSONObject("config"));
        result.put("imagesDir", new File(directory, "images").getAbsolutePath());
        return new JSObject(result.toString());
    }

    private void sanitize(JSONObject config) throws Exception {
        if (config == null) return;
        for (String field : new String[] { "providers", "models" }) {
            JSONArray list = config.optJSONArray(field);
            if (list != null) for (int i = 0; i < list.length(); i++) {
                JSONObject provider = list.optJSONObject(i);
                if (provider != null) { provider.put("hasKey", !provider.optString("apiKey").isEmpty()); provider.remove("apiKey"); }
            }
        }
        JSONObject search = config.optJSONObject("search");
        if (search != null) { search.put("hasKey", !search.optString("apiKey").isEmpty()); search.remove("apiKey"); }
    }

    synchronized JSObject save(JSONObject incoming) throws Exception {
        JSONObject config = incoming.optJSONObject("config");
        if (config == null) throw new Exception("配置格式无效");
        config = new JSONObject(config.toString());
        JSONArray providers = config.optJSONArray("providers");
        if (providers != null) for (int i = 0; i < providers.length(); i++) {
            JSONObject provider = providers.optJSONObject(i);
            if (provider == null) continue;
            JSONObject old = provider(provider.optString("id"));
            if (!provider.has("apiKey") && old != null) provider.put("apiKey", old.optString("apiKey"));
            provider.remove("hasKey");
        }
        JSONObject search = config.optJSONObject("search");
        JSONObject oldSearch = data.getJSONObject("config").optJSONObject("search");
        if (search != null) {
            if (!search.has("apiKey") && oldSearch != null) search.put("apiKey", oldSearch.optString("apiKey"));
            search.remove("hasKey");
        }
        JSONObject next = new JSONObject().put("config", config).put("sessions", incoming.has("sessions") ? incoming.getJSONArray("sessions") : data.getJSONArray("sessions"));
        persist(next);
        data = new JSONObject(next.toString());
        return getAll();
    }

    synchronized JSObject setSecret(String id, String secret) throws Exception {
        JSONObject next = new JSONObject(data.toString());
        JSONObject config = next.getJSONObject("config");
        JSONObject target = null;
        if ("search".equals(id)) { target = config.optJSONObject("search"); if (target == null) { target = new JSONObject(); config.put("search", target); } }
        else {
            JSONArray providers = config.optJSONArray("providers");
            if (providers != null) for (int i = 0; i < providers.length(); i++) {
                JSONObject p = providers.optJSONObject(i);
                if (p != null && id.equals(p.optString("id"))) { target = p; break; }
            }
        }
        if (target == null) throw new Exception("服务商不存在，请先保存服务商配置");
        target.put("apiKey", secret.trim());
        persist(next); data = next;
        return getAll();
    }

    synchronized JSONObject provider(String id) throws Exception {
        JSONObject config = data.optJSONObject("config");
        if ("search".equals(id)) {
            JSONObject search = config == null ? null : config.optJSONObject("search");
            return search == null ? null : new JSONObject(search.toString());
        }
        JSONArray list = config == null ? null : config.optJSONArray("providers");
        if (list != null) for (int i = 0; i < list.length(); i++) {
            JSONObject p = list.optJSONObject(i);
            if (p != null && id.equals(p.optString("id"))) return new JSONObject(p.toString());
        }
        JSONArray legacy = config == null ? null : config.optJSONArray("models");
        JSONObject found = null;
        if (legacy != null) for (int i = 0; i < legacy.length(); i++) {
            JSONObject model = legacy.optJSONObject(i);
            if (model == null) continue;
            String pid = model.optBoolean("preset") && !model.optString("provider").isEmpty() ? model.optString("provider") : model.optString("id");
            if (id.equals(pid) && (found == null || found.optString("apiKey").isEmpty())) found = model;
        }
        if (found != null) return new JSONObject(found.toString());
        return null;
    }

    synchronized JSONObject exportData() throws Exception { return new JSONObject(data.toString()); }

    synchronized String snapshot() throws Exception {
        File directory = new File(this.directory, "backups");
        if (!directory.exists() && !directory.mkdirs()) throw new Exception("无法创建备份目录");
        File file = new File(directory, "pre-import-" + System.currentTimeMillis() + ".json");
        JSONObject copy = new JSONObject(data.toString());
        transformSecrets(copy.optJSONObject("config"), true);
        atomicWrite(file, copy.toString());
        return file.getAbsolutePath();
    }

    synchronized JSObject importData(JSONObject incoming) throws Exception {
        if (incoming.optJSONObject("config") == null || incoming.optJSONArray("sessions") == null) throw new Exception("备份缺少 config/sessions 字段");
        JSONObject next = new JSONObject(incoming.toString());
        // Portable exports contain plaintext keys; device-bound ciphertext is never guessed.
        transformSecrets(next.getJSONObject("config"), false);
        String backup = snapshot();
        persist(next); data = next;
        JSObject result = getAll(); result.put("backup", backup);
        return result;
    }
}
