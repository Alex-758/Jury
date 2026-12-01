package com.local.jury;

import android.content.Context;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.database.Cursor;
import android.text.Html;
import android.util.Base64;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import javax.xml.parsers.DocumentBuilderFactory;
import org.json.JSONArray;
import org.json.JSONObject;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;
import org.xmlpull.v1.XmlPullParser;
import org.xml.sax.SAXException;

final class JuryDocuments {
    static byte[] read(InputStream input, int limit) throws Exception {
        if (input == null) throw new Exception("无法读取文件");
        try (InputStream in = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192]; int count;
            while ((count = in.read(buffer)) != -1) {
                if (out.size() + count > limit) throw new Exception("文件超过允许的大小上限");
                out.write(buffer, 0, count);
            }
            return out.toByteArray();
        }
    }

    static JSONObject metadata(Context context, Uri uri) throws Exception {
        String name = "附件"; long size = -1;
        try (Cursor cursor = context.getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                name = cursor.getString(0);
                if (!cursor.isNull(1)) size = cursor.getLong(1);
            }
        }
        String mime = context.getContentResolver().getType(uri);
        return new JSONObject().put("name", name == null ? "附件" : name).put("size", size).put("mime", mime == null ? "" : mime);
    }

    static String extension(String name) { int dot = name.lastIndexOf('.'); return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(java.util.Locale.ROOT); }
    static String imageMime(String ext) {
        switch (ext) { case "png": return "image/png"; case "jpg": case "jpeg": return "image/jpeg"; case "webp": return "image/webp"; case "bmp": return "image/bmp"; default: return ""; }
    }

    static File imageFile(Context context, String id, String ext) throws Exception {
        if (!id.matches("[a-f0-9]{6,32}") || imageMime(ext).isEmpty()) throw new Exception("无效的图片引用");
        return new File(new File(context.getFilesDir(), "images"), id + "." + ext);
    }

    static JSONObject saveImage(Context context, String mime, String encoded) throws Exception {
        String ext;
        switch (mime) { case "image/png": ext = "png"; break; case "image/jpeg": ext = "jpg"; break; case "image/webp": ext = "webp"; break; case "image/bmp": ext = "bmp"; break; default: throw new Exception("不支持的图片格式"); }
        if (encoded.length() > 7500000) throw new Exception("图片超过 5MB");
        byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
        if (bytes.length == 0 || bytes.length > 5 * 1024 * 1024) throw new Exception("图片数据无效或超过 5MB");
        String id = UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        File file = imageFile(context, id, ext);
        if (!file.getParentFile().exists() && !file.getParentFile().mkdirs()) throw new Exception("无法创建图片目录");
        try (FileOutputStream out = new FileOutputStream(file)) { out.write(bytes); out.getFD().sync(); }
        return new JSONObject().put("id", id).put("ext", ext).put("text", "");
    }

    static void portableImages(Context context, JSONObject backup, boolean exporting) throws Exception {
        JSONArray sessions = backup.optJSONArray("sessions");
        if (sessions == null) return;
        Map<String, JSONObject> imported = new HashMap<>();
        for (int i = 0; i < sessions.length(); i++) {
            JSONObject session = sessions.optJSONObject(i);
            JSONArray messages = session == null ? null : session.optJSONArray("messages");
            if (messages == null) continue;
            for (int j = 0; j < messages.length(); j++) {
                JSONObject message = messages.optJSONObject(j);
                JSONArray images = message == null ? null : message.optJSONArray("images");
                if (images == null) continue;
                for (int k = 0; k < images.length(); k++) {
                    JSONObject image = images.optJSONObject(k);
                    if (image == null) continue;
                    String id = image.optString("id"), ext = image.optString("ext");
                    if (exporting) {
                        File file = imageFile(context, id, ext);
                        if (file.exists()) image.put("dataB64", Base64.encodeToString(read(new java.io.FileInputStream(file), 5 * 1024 * 1024), Base64.NO_WRAP));
                    } else if (image.has("dataB64")) {
                        String key = id + "." + ext;
                        JSONObject replacement = imported.get(key);
                        if (replacement == null) { replacement = saveImage(context, imageMime(ext), image.getString("dataB64")); imported.put(key, replacement); }
                        image.put("id", replacement.getString("id")).put("ext", replacement.getString("ext"));
                        image.remove("dataB64");
                    }
                }
            }
        }
    }

    private static Document xml(byte[] bytes) throws Exception {
        // Android's DOM parser does not implement the Xerces feature flags.
        // Inspect declarations with its non-resolving pull parser before DOM parsing.
        XmlPullParser preflight = android.util.Xml.newPullParser();
        preflight.setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL, false);
        preflight.setInput(new ByteArrayInputStream(bytes), null);
        for (int token = preflight.nextToken(); token != XmlPullParser.END_DOCUMENT; token = preflight.nextToken()) {
            if (token == XmlPullParser.DOCDECL) throw new Exception("文档含不允许的 DTD 声明");
        }
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        factory.setExpandEntityReferences(false);
        javax.xml.parsers.DocumentBuilder builder = factory.newDocumentBuilder();
        builder.setEntityResolver((publicId, systemId) -> { throw new SAXException("不允许读取外部 XML 实体"); });
        return builder.parse(new ByteArrayInputStream(bytes));
    }

    private static String textNodes(Element root, String localName) {
        NodeList nodes = root.getElementsByTagNameNS("*", localName);
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < nodes.getLength(); i++) text.append(nodes.item(i).getTextContent());
        return text.toString();
    }

    static String extractOffice(String name, String encoded) throws Exception {
        if (encoded.length() > 28000000) throw new Exception("文件超过 20MB");
        byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
        String ext = extension(name);
        if (ext.equals("html") || ext.equals("htm")) return Html.fromHtml(new String(bytes, StandardCharsets.UTF_8), Html.FROM_HTML_MODE_LEGACY).toString();
        if (ext.equals("doc") || ext.equals("xls") || ext.equals("ppt")) throw new Exception("请先将旧版 Office 文件另存为 DOCX / XLSX / PPTX 后添加");
        if (ext.equals("rtf")) throw new Exception("安卓版暂不支持 RTF，请先另存为 TXT 或 DOCX");
        if (!ext.equals("xlsx") && !ext.equals("pptx") && !ext.equals("epub")) throw new Exception("安卓版支持 PDF / DOCX / XLSX / PPTX / EPUB / HTML 与文本文件");
        Map<String, byte[]> entries = new HashMap<>();
        long total = 0; int count = 0;
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                if (++count > 4096) throw new Exception("文档包含过多压缩条目");
                if (entry.isDirectory()) continue;
                byte[] content = readEntry(zip, 32 * 1024 * 1024 - (int) total);
                total += content.length;
                String path = entry.getName();
                if (path.matches("xl/(sharedStrings\\.xml|worksheets/sheet[0-9]+\\.xml)") || path.matches("ppt/slides/slide[0-9]+\\.xml") || path.matches("(?i).*\\.(xhtml|html|htm)$")) entries.put(path, content);
            }
        }
        List<String> paths = new ArrayList<>(entries.keySet());
        paths.sort(Comparator.comparingInt(JuryDocuments::partNumber).thenComparing(path -> path));
        List<String> shared = new ArrayList<>();
        if (entries.containsKey("xl/sharedStrings.xml")) {
            NodeList nodes = xml(entries.get("xl/sharedStrings.xml")).getElementsByTagNameNS("*", "si");
            for (int i = 0; i < nodes.getLength(); i++) shared.add(textNodes((Element) nodes.item(i), "t"));
        }
        StringBuilder out = new StringBuilder();
        for (String path : paths) {
            if (path.equals("xl/sharedStrings.xml")) continue;
            if (ext.equals("xlsx")) {
                out.append("\n[工作表 ").append(partNumber(path)).append("]\n");
                NodeList rows = xml(entries.get(path)).getElementsByTagNameNS("*", "row");
                for (int i = 0; i < rows.getLength(); i++) {
                    NodeList cells = ((Element) rows.item(i)).getElementsByTagNameNS("*", "c");
                    for (int j = 0; j < cells.getLength(); j++) {
                        Element cell = (Element) cells.item(j);
                        String value = textNodes(cell, "v");
                        if ("s".equals(cell.getAttribute("t"))) { int index = Integer.parseInt(value); value = index >= 0 && index < shared.size() ? shared.get(index) : ""; }
                        else if ("inlineStr".equals(cell.getAttribute("t"))) value = textNodes(cell, "t");
                        out.append(cell.getAttribute("r")).append(": ").append(value).append('\t');
                    }
                    out.append('\n');
                }
            } else if (ext.equals("pptx")) {
                out.append("\n[幻灯片 ").append(partNumber(path)).append("]\n");
                NodeList paragraphs = xml(entries.get(path)).getElementsByTagNameNS("*", "p");
                for (int i = 0; i < paragraphs.getLength(); i++) out.append(textNodes((Element) paragraphs.item(i), "t")).append('\n');
            } else out.append(Html.fromHtml(new String(entries.get(path), StandardCharsets.UTF_8), Html.FROM_HTML_MODE_LEGACY)).append('\n');
            if (out.length() > 100000) { out.append("\n……（文档过长，已截断）"); break; }
        }
        if (out.toString().trim().isEmpty()) throw new Exception("未能从文档中提取到文字，文件可能已加密或格式无效");
        return out.toString();
    }

    private static int partNumber(String path) {
        java.util.regex.Matcher matcher = java.util.regex.Pattern.compile("([0-9]+)\\.xml$").matcher(path);
        try { return matcher.find() ? Integer.parseInt(matcher.group(1)) : 0; } catch (NumberFormatException error) { return 0; }
    }

    private static byte[] readEntry(ZipInputStream zip, int remaining) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream(); byte[] buffer = new byte[8192]; int count;
        while ((count = zip.read(buffer)) != -1) {
            if (out.size() + count > remaining) throw new Exception("文档解压后超过 32MB，已停止处理");
            out.write(buffer, 0, count);
        }
        return out.toByteArray();
    }
}
