package com.local.jury;

import static org.junit.Assert.*;
import android.content.Context;
import android.content.ContextWrapper;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.lang.reflect.Constructor;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class JuryStoreTest {
    private File directory;
    private String read(File file) throws Exception { return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8); }
    private JuryStore fresh() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        directory = Files.createTempDirectory(app.getCacheDir().toPath(), "store-audit-").toFile();
        return open(app, directory);
    }
    private JuryStore open(Context app, File dir) throws Exception {
        Constructor<JuryStore> constructor = JuryStore.class.getDeclaredConstructor(Context.class);
        constructor.setAccessible(true);
        return constructor.newInstance(new ContextWrapper(app) { @Override public File getFilesDir() { return dir; } });
    }
    private JSONObject data(String text) throws Exception {
        return new JSONObject().put("config", new JSONObject().put("providers", new JSONArray().put(new JSONObject().put("id", "audit"))))
            .put("sessions", new JSONArray().put(new JSONObject().put("id", "session").put("messages", new JSONArray().put(new JSONObject().put("content", text)))));
    }
    @Test public void failedSaveKeepsMemoryAndDisk() throws Exception {
        JuryStore store = fresh(); store.save(data("before"));
        String before = read(new File(directory, "jury.json"));
        File blocked = new File(directory, "jury.json.new"); assertTrue(blocked.mkdir());
        try { store.save(data("after")); fail("write unexpectedly succeeded"); } catch (Exception expected) { }
        assertTrue(store.exportData().toString().contains("before"));
        assertEquals(before, read(new File(directory, "jury.json")));
        blocked.delete();
        store.save(data("after")); assertTrue(store.exportData().toString().contains("after"));
    }
    @Test public void secretsStayEncryptedAndConfigSaveKeepsCurrentSecret() throws Exception {
        JuryStore store = fresh(); store.save(data("saved")); store.setSecret("audit", "native-audit-secret");
        JSONObject redacted = store.getAll();
        assertFalse(redacted.toString().contains("native-audit-secret"));
        assertFalse(read(new File(directory, "jury.json")).contains("native-audit-secret"));
        store.setSecret("audit", "updated-secret"); store.save(redacted);
        assertEquals("updated-secret", store.provider("audit").getString("apiKey"));
        store.setSecret("audit", ""); store.save(redacted);
        assertEquals("", store.provider("audit").getString("apiKey"));
    }
    @Test public void invalidImportAndCorruptionDoNotOverwriteExistingData() throws Exception {
        JuryStore store = fresh(); store.save(data("original"));
        try { store.importData(new JSONObject().put("sessions", new JSONArray())); fail("invalid import accepted"); } catch (Exception expected) { }
        assertTrue(store.exportData().toString().contains("original"));
        File file = new File(directory, "jury.json"); Files.write(file.toPath(), "{broken".getBytes(StandardCharsets.UTF_8));
        try { open(InstrumentationRegistry.getInstrumentation().getTargetContext(), directory); fail("corrupt data accepted"); } catch (Exception expected) { }
        assertEquals("{broken", read(file));
    }
    @Test public void importSnapshotAndInterruptedRepliesSurviveRestart() throws Exception {
        JuryStore store = fresh(); store.save(data("original"));
        JSONObject incoming = data("new");
        incoming.getJSONArray("sessions").getJSONObject(0).getJSONArray("messages").getJSONObject(0)
            .put("results", new JSONArray().put(new JSONObject().put("status", "streaming").put("content", "partial")));
        String backup = store.importData(incoming).getString("backup");
        assertTrue(read(new File(backup)).contains("original"));
        JuryStore reopened = open(InstrumentationRegistry.getInstrumentation().getTargetContext(), directory);
        JSONObject result = reopened.getAll().getJSONArray("sessions").getJSONObject(0).getJSONArray("messages").getJSONObject(0).getJSONArray("results").getJSONObject(0);
        assertEquals("stopped", result.getString("status")); assertEquals("partial", result.getString("content"));
    }
}
