package com.local.jury;

import android.content.Context;
import android.util.Base64;
import com.getcapacitor.JSObject;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.json.JSONObject;

final class HttpTransport {
    private static final ExecutorService executor = Executors.newFixedThreadPool(6);
    private static final Map<String, Job> jobs = new ConcurrentHashMap<>();
    private static class Job { volatile boolean canceled; volatile HttpURLConnection connection; }

    static boolean busy() { return !jobs.isEmpty(); }
    static void cancel(String id) {
        Job job = jobs.get(id);
        if (job != null) { job.canceled = true; if (job.connection != null) job.connection.disconnect(); }
    }
    static void cancelAll() { for (String id : jobs.keySet()) cancel(id); }

    static boolean sameEndpoint(URI base, URI target, boolean fullUrl) {
        int basePort = base.getPort() >= 0 ? base.getPort() : ("https".equalsIgnoreCase(base.getScheme()) ? 443 : 80);
        int targetPort = target.getPort() >= 0 ? target.getPort() : ("https".equalsIgnoreCase(target.getScheme()) ? 443 : 80);
        if (base.getHost() == null || target.getHost() == null || target.getUserInfo() != null || target.getFragment() != null) return false;
        if (!base.getScheme().equalsIgnoreCase(target.getScheme()) || !base.getHost().equalsIgnoreCase(target.getHost()) || basePort != targetPort) return false;
        if (!target.normalize().getRawPath().equals(target.getRawPath())) return false;
        if (target.getRawPath().matches("(?i).*(%2e|%2f|%5c).*")) return false;
        if (fullUrl) return base.equals(target);
        String path = base.getPath() == null ? "" : base.getPath().replaceAll("/+$", "");
        return target.getPath().equals(path) || target.getPath().startsWith(path + "/");
    }

    static void start(Context context, JSObject request, Consumer<JSObject> event) throws Exception {
        String id = request.getString("id", "");
        if (id.isEmpty() || jobs.containsKey(id)) throw new Exception("无效或重复的 HTTP 请求编号");
        URI target = new URI(request.getString("url", ""));
        if (!("https".equalsIgnoreCase(target.getScheme()) || "http".equalsIgnoreCase(target.getScheme())) || target.getHost() == null || target.getUserInfo() != null) throw new Exception("无效的服务地址");
        JSONObject headers = request.optJSONObject("headers");
        if (headers == null) headers = new JSONObject();
        headers = new JSONObject(headers.toString());
        String secretId = request.getString("secretId", "");
        String body = request.getString("body", "");
        // Authentication is constructed from native saved configuration, never
        // from arbitrary destinations/headers supplied by the web view.
        for (Iterator<String> it = headers.keys(); it.hasNext();) {
            String header = it.next();
            if (header.equalsIgnoreCase("authorization") || header.equalsIgnoreCase("x-api-key") || header.equalsIgnoreCase("cookie") || header.equalsIgnoreCase("host")) it.remove();
        }
        if (!secretId.isEmpty()) {
            JSONObject provider = JuryStore.get(context).provider(secretId);
            if (provider == null) throw new Exception("服务商未保存，已阻止请求");
            String key = provider.optString("apiKey");
            if ("search".equals(secretId)) {
                String type = provider.optString("provider");
                String allowed = "tavily".equals(type) ? "https://api.tavily.com/search" : "bocha".equals(type) ? "https://api.bochaai.com/v1/web-search" : "";
                if (!allowed.equals(target.toString())) throw new Exception("搜索地址与已保存配置不一致，已阻止请求");
                if (key.isEmpty()) throw new Exception("请先填写搜索 API 密钥");
                if ("tavily".equals(type)) body = new JSONObject(body).put("api_key", key).toString();
                else headers.put("Authorization", "Bearer " + key);
            } else {
                URI base = new URI(provider.optString("baseUrl").replaceAll("/+$", ""));
                if (!sameEndpoint(base, target, provider.optBoolean("fullUrl"))) throw new Exception("模型地址与已保存配置不一致，已阻止请求");
                if ("anthropic".equals(provider.optString("apiFormat"))) { headers.put("x-api-key", key); headers.put("anthropic-version", "2023-06-01"); }
                else headers.put("Authorization", "Bearer " + key);
            }
        } else {
            String host = target.getHost();
            boolean allowed = "https".equals(target.getScheme()) && ("models.dev".equals(host) && "/api.json".equals(target.getPath())
                || ("www.bing.com".equals(host) || "cn.bing.com".equals(host)) && "/search".equals(target.getPath()));
            if (!allowed) throw new Exception("请求地址未授权，请先在设置中保存服务商");
        }
        Job job = new Job();
        jobs.put(id, job);
        JSONObject finalHeaders = headers;
        String finalBody = body;
        executor.execute(() -> {
            try {
                if (job.canceled) throw new Exception("已停止");
                HttpURLConnection connection = (HttpURLConnection) target.toURL().openConnection();
                job.connection = connection;
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(30000);
                connection.setReadTimeout(120000);
                connection.setRequestMethod(request.getString("method", "GET"));
                for (Iterator<String> it = finalHeaders.keys(); it.hasNext();) { String name = it.next(); connection.setRequestProperty(name, finalHeaders.optString(name)); }
                connection.setRequestProperty("Accept-Encoding", "identity");
                if (!finalBody.isEmpty()) {
                    connection.setDoOutput(true);
                    byte[] bytes = finalBody.getBytes(StandardCharsets.UTF_8);
                    connection.setFixedLengthStreamingMode(bytes.length);
                    try (java.io.OutputStream out = connection.getOutputStream()) { out.write(bytes); }
                }
                if (job.canceled) throw new Exception("已停止");
                int status = connection.getResponseCode();
                JSObject responseHeaders = new JSObject();
                for (Map.Entry<String, java.util.List<String>> entry : connection.getHeaderFields().entrySet()) {
                    if (entry.getKey() != null) responseHeaders.put(entry.getKey(), String.join(", ", entry.getValue()));
                }
                event.accept(new JSObject().put("id", id).put("type", "headers").put("status", status).put("headers", responseHeaders));
                InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                if (stream != null) try (InputStream in = stream) {
                    byte[] buffer = new byte[8192]; int count; long total = 0;
                    while ((count = in.read(buffer)) != -1) {
                        if (job.canceled) throw new Exception("已停止");
                        total += count;
                        if (total > 10 * 1024 * 1024) throw new Exception("服务端响应超过 10MB，已停止接收");
                        GenerationService.heartbeat();
                        event.accept(new JSObject().put("id", id).put("type", "data").put("data", Base64.encodeToString(buffer, 0, count, Base64.NO_WRAP)));
                    }
                }
                if (job.canceled) throw new Exception("已停止");
                event.accept(new JSObject().put("id", id).put("type", "end"));
            } catch (Exception error) {
                event.accept(new JSObject().put("id", id).put("type", "error").put("message", job.canceled ? "已停止" : error.getMessage()));
            } finally {
                if (job.connection != null) job.connection.disconnect();
                jobs.remove(id, job);
            }
        });
    }
}
