package dawn;

import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import dawn.JournalStore.ConflictException;
import dawn.JournalStore.DraftSummary;
import dawn.JournalStore.NotFoundException;
import dawn.JournalStore.SaveResult;
import dawn.MarkdownCodec.JournalRecord;
import dawn.MarkdownCodec.UnsupportedSchemaException;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;

/** 127.0.0.1 限定・同一オリジン・トークン検証付きの軽量ローカル HTTP サーバー。 */
public final class DawnHttpServer {
    private static final int MAX_BODY_BYTES = 2 * 1024 * 1024;

    private final JournalStore store;
    private final Path webRoot;
    private final String sessionToken;
    private final HttpServer server;
    private final int port;

    public DawnHttpServer(JournalStore store, Path webRoot, int port) throws IOException {
        this.store = store;
        this.webRoot = webRoot.toAbsolutePath().normalize();
        this.sessionToken = generateToken();
        this.server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
        this.port = this.server.getAddress().getPort();
        this.server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        this.server.createContext("/api/", this::handleApi);
        this.server.createContext("/", this::handleStatic);
    }

    public int port() {
        return port;
    }

    public String sessionToken() {
        return sessionToken;
    }

    public void start() {
        server.start();
    }

    public void stop() {
        server.stop(0);
    }

    private static String generateToken() {
        byte[] buf = new byte[24];
        new SecureRandom().nextBytes(buf);
        return HexFormat.of().formatHex(buf);
    }

    private void handleStatic(HttpExchange ex) throws IOException {
        if (!"GET".equalsIgnoreCase(ex.getRequestMethod())) {
            sendText(ex, 405, "text/plain; charset=utf-8", "Method Not Allowed");
            return;
        }
        String reqPath = ex.getRequestURI().getPath();
        String rel = (reqPath == null || reqPath.equals("/")) ? "index.html" : reqPath.replaceFirst("^/+", "");
        if (rel.contains("..")) {
            sendText(ex, 400, "text/plain; charset=utf-8", "Bad Request");
            return;
        }
        Path file = webRoot.resolve(rel).normalize();
        if (!file.startsWith(webRoot) || !Files.isRegularFile(file)) {
            sendText(ex, 404, "text/plain; charset=utf-8", "Not Found");
            return;
        }
        byte[] bytes = Files.readAllBytes(file);
        Headers h = ex.getResponseHeaders();
        h.set("Content-Type", contentTypeFor(rel));
        h.set("Cache-Control", "no-store");
        h.set("X-Content-Type-Options", "nosniff");
        ex.sendResponseHeaders(200, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }

    private void handleApi(HttpExchange ex) throws IOException {
        try {
            if (!isAllowedHostAndOrigin(ex)) {
                sendError(ex, 403, "FORBIDDEN_ORIGIN", "許可されていないアクセス元です。");
                return;
            }
            String method = ex.getRequestMethod().toUpperCase();
            String path = ex.getRequestURI().getPath();

            if (("PUT".equals(method) || "POST".equals(method) || "DELETE".equals(method))
                    && !sessionToken.equals(ex.getRequestHeaders().getFirst("X-Dawn-Token"))) {
                sendError(ex, 403, "INVALID_TOKEN", "セッション用トークンが一致しません。ページを再読み込みしてください。");
                return;
            }

            if ("GET".equals(method) && "/api/bootstrap".equals(path)) {
                handleBootstrap(ex);
                return;
            }
            if ("GET".equals(method) && "/api/settings".equals(path)) {
                sendJson(ex, 200, store.loadSettings());
                return;
            }
            if ("PUT".equals(method) && "/api/settings".equals(path)) {
                Map<String, Object> body = readJsonBody(ex);
                sendJson(ex, 200, store.saveSettings(body));
                return;
            }
            if ("POST".equals(method) && "/api/actions/shutdown".equals(path)) {
                sendJson(ex, 200, Map.of("ok", true, "message", "Dawn を終了します。"));
                Thread.ofPlatform().daemon(false).start(() -> {
                    try {
                        Thread.sleep(250);
                    } catch (InterruptedException ignored) {
                    }
                    server.stop(1);
                });
                return;
            }

            if (path.startsWith("/api/sessions/")) {
                handleSessions(ex, method, path.substring("/api/sessions/".length()));
                return;
            }

            sendError(ex, 404, "NOT_FOUND", "API が見つかりません。");
        } catch (ConflictException e) {
            sendError(ex, 409, e.code(), e.getMessage());
        } catch (NotFoundException e) {
            sendError(ex, 404, "NOT_FOUND", e.getMessage());
        } catch (UnsupportedSchemaException e) {
            sendError(ex, 422, "UNSUPPORTED_SCHEMA", e.getMessage());
        } catch (IllegalArgumentException e) {
            sendError(ex, 400, "INVALID_REQUEST", e.getMessage());
        } catch (Exception e) {
            sendError(ex, 500, "INTERNAL_ERROR", "保存または読み込みでエラーが発生しました。本文をコピーして退避してください。");
        }
    }

    private void handleBootstrap(HttpExchange ex) throws IOException {
        List<Map<String, Object>> drafts = new ArrayList<>();
        for (DraftSummary d : store.listDrafts()) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("sessionId", d.sessionId());
            item.put("revision", d.revision());
            item.put("startedAt", d.startedAt());
            item.put("savedAt", d.savedAt());
            item.put("charCount", d.charCount());
            item.put("preview", d.preview());
            drafts.add(item);
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("app", "dawn-journal");
        payload.put("pid", ProcessHandle.current().pid());
        payload.put("token", sessionToken);
        payload.put("settings", store.loadSettings());
        payload.put("drafts", drafts);
        payload.put("lastClosingSentence", store.findLastCompletedClosingSentence());
        sendJson(ex, 200, payload);
    }

    private void handleSessions(HttpExchange ex, String method, String tail) throws IOException {
        String[] parts = tail.split("/");
        if (parts.length == 1 && "GET".equals(method)) {
            SaveResult res = store.loadSession(parts[0]);
            sendJson(ex, 200, toSessionMap(res));
            return;
        }
        if (parts.length == 2 && "draft".equals(parts[1]) && "PUT".equals(method)) {
            Map<String, Object> body = readJsonBody(ex);
            int expectedRev = readInt(body, "expectedRevision", 0);
            String reqId = readString(body, "requestId");
            String text = readString(body, "body");
            double prog = readDouble(body, "presentationProgress", 0.0);
            SaveResult res = store.saveDraft(parts[0], expectedRev, reqId, text, prog);
            sendJson(ex, 200, toSessionMap(res));
            return;
        }
        if (parts.length == 2 && "draft".equals(parts[1]) && "DELETE".equals(method)) {
            store.archiveDraft(parts[0]);
            sendJson(ex, 200, Map.of("ok", true));
            return;
        }
        if (parts.length == 2 && "complete".equals(parts[1]) && "POST".equals(method)) {
            Map<String, Object> body = readJsonBody(ex);
            int expectedRev = readInt(body, "expectedRevision", 0);
            String reqId = readString(body, "requestId");
            String text = readString(body, "body");
            double prog = readDouble(body, "presentationProgress", 0.0);
            String affect = readString(body, "affectLabel");
            String metrics = readString(body, "cognitiveMetrics");
            SaveResult res = store.completeSession(parts[0], expectedRev, reqId, text, prog, affect, metrics);
            sendJson(ex, 200, toSessionMap(res));
            return;
        }
        if (parts.length == 2 && "closure".equals(parts[1]) && "PUT".equals(method)) {
            Map<String, Object> body = readJsonBody(ex);
            String affect = readString(body, "affectLabel");
            String ifThen = readString(body, "ifThenPlan");
            SaveResult res = store.saveClosureMeta(parts[0], affect, ifThen);
            sendJson(ex, 200, toSessionMap(res));
            return;
        }
        if (parts.length == 2 && "export".equals(parts[1]) && "GET".equals(method)) {
            SaveResult loaded = store.loadSession(parts[0]);
            String md = MarkdownCodec.serialize(loaded.record());
            byte[] bytes = md.getBytes(StandardCharsets.UTF_8);
            String dlName = loaded.filePath() != null && loaded.filePath().endsWith(".md")
                    ? loaded.filePath()
                    : "dawn-" + parts[0] + ".md";
            Headers h = ex.getResponseHeaders();
            h.set("Content-Type", "text/markdown; charset=utf-8");
            h.set("Content-Disposition", "attachment; filename=\"" + dlName + "\"");
            h.set("Cache-Control", "no-store");
            ex.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = ex.getResponseBody()) {
                os.write(bytes);
            }
            return;
        }
        sendError(ex, 404, "NOT_FOUND", "セッションAPIが見つかりません。");
    }

    private static Map<String, Object> toSessionMap(SaveResult res) {
        JournalRecord r = res.record();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("sessionId", r.sessionId());
        m.put("revision", r.revision());
        m.put("state", r.state());
        m.put("startedAt", r.startedAt());
        m.put("savedAt", r.savedAt());
        m.put("completedAt", r.completedAt());
        m.put("presentationProgress", r.presentationProgress());
        m.put("body", r.body());
        m.put("fileName", res.filePath());
        m.put("contentHash", res.contentHash());
        return m;
    }

    private boolean isAllowedHostAndOrigin(HttpExchange ex) {
        String host = ex.getRequestHeaders().getFirst("Host");
        if (host != null && !host.startsWith("127.0.0.1:") && !host.equals("127.0.0.1")
                && !host.startsWith("localhost:") && !host.equals("localhost")) {
            return false;
        }
        String origin = ex.getRequestHeaders().getFirst("Origin");
        if (origin != null && !origin.isBlank()) {
            String expected1 = "http://127.0.0.1:" + port;
            String expected2 = "http://localhost:" + port;
            return origin.equals(expected1) || origin.equals(expected2);
        }
        return true;
    }

    private static Map<String, Object> readJsonBody(HttpExchange ex) throws IOException {
        String ct = ex.getRequestHeaders().getFirst("Content-Type");
        if (ct == null || !ct.toLowerCase().contains("application/json")) {
            throw new IllegalArgumentException("Content-Type は application/json が必要です。");
        }
        try (InputStream is = ex.getRequestBody()) {
            byte[] raw = is.readNBytes(MAX_BODY_BYTES + 1);
            if (raw.length > MAX_BODY_BYTES) {
                throw new IllegalArgumentException("リクエストサイズが大きすぎます。");
            }
            return JsonUtil.parseObject(new String(raw, StandardCharsets.UTF_8));
        }
    }

    private static int readInt(Map<String, Object> map, String key, int fallback) {
        Object v = map.get(key);
        return (v instanceof Number n) ? n.intValue() : fallback;
    }

    private static double readDouble(Map<String, Object> map, String key, double fallback) {
        Object v = map.get(key);
        return (v instanceof Number n) ? n.doubleValue() : fallback;
    }

    private static String readString(Map<String, Object> map, String key) {
        Object v = map.get(key);
        return v == null ? "" : String.valueOf(v);
    }

    private static void sendJson(HttpExchange ex, int status, Object payload) throws IOException {
        sendText(ex, status, "application/json; charset=utf-8", JsonUtil.stringify(payload));
    }

    private static void sendError(HttpExchange ex, int status, String code, String message) throws IOException {
        Map<String, Object> err = new LinkedHashMap<>();
        err.put("code", code);
        err.put("message", message);
        sendJson(ex, status, err);
    }

    private static void sendText(HttpExchange ex, int status, String contentType, String text) throws IOException {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        Headers h = ex.getResponseHeaders();
        h.set("Content-Type", contentType);
        h.set("Cache-Control", "no-store");
        h.set("X-Content-Type-Options", "nosniff");
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }

    private static String contentTypeFor(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".wav")) return "audio/wav";
        if (lower.endsWith(".ogg")) return "audio/ogg";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }
}
