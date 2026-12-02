package dawn;

import dawn.MarkdownCodec.JournalRecord;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/** UTF-8 Markdown の安全な公開・版管理・競合検知・設定保存を担うストア。 */
public final class JournalStore {
    private static final ZoneId TOKYO = ZoneId.of("Asia/Tokyo");
    private static final DateTimeFormatter FILE_TS = DateTimeFormatter.ofPattern("yyyy-MM-dd_HHmmss");
    private static final Pattern VALID_ID = Pattern.compile("^[a-zA-Z0-9][a-zA-Z0-9_-]{3,63}$");

    private final Path dataDir;
    private final Path draftsDir;
    private final Path settingsPath;
    private final Path recoveryDir;

    private final ConcurrentHashMap<String, Object> sessionLocks = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, RequestMemo> lastRequests = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, String> knownFileHashes = new ConcurrentHashMap<>();

    private record RequestMemo(String requestId, String bodyHash, SaveResult result) {}

    public record SaveResult(JournalRecord record, String filePath, String contentHash) {}

    public record DraftSummary(String sessionId, int revision, String startedAt, String savedAt, int charCount, String preview) {}

    public static final class ConflictException extends RuntimeException {
        private final String code;

        public ConflictException(String code, String message) {
            super(message);
            this.code = code;
        }

        public String code() {
            return code;
        }
    }

    public static final class NotFoundException extends RuntimeException {
        public NotFoundException(String message) {
            super(message);
        }
    }

    public JournalStore(Path dataDir) throws IOException {
        this.dataDir = dataDir.toAbsolutePath().normalize();
        Path internalDir = this.dataDir.resolve("_dawn");
        this.draftsDir = internalDir.resolve("drafts");
        this.settingsPath = internalDir.resolve("settings").resolve("settings.json");
        this.recoveryDir = internalDir.resolve("recovery");
        Files.createDirectories(this.dataDir);
        Files.createDirectories(this.draftsDir);
        Files.createDirectories(this.settingsPath.getParent());
        Files.createDirectories(this.recoveryDir);
    }

    public Path dataDir() {
        return dataDir;
    }

    private static void validateSessionId(String sessionId) {
        if (sessionId == null || !VALID_ID.matcher(sessionId).matches()) {
            throw new IllegalArgumentException("session_id の形式が不正です。");
        }
    }

    private Object lockFor(String sessionId) {
        return sessionLocks.computeIfAbsent(sessionId, k -> new Object());
    }

    private Path draftPath(String sessionId) {
        Path resolved = draftsDir.resolve(sessionId + ".md").normalize();
        if (!resolved.startsWith(draftsDir)) {
            throw new IllegalArgumentException("許可されないパスです。");
        }
        return resolved;
    }

    public List<DraftSummary> listDrafts() throws IOException {
        List<DraftSummary> result = new ArrayList<>();
        try (DirectoryStream<Path> stream = Files.newDirectoryStream(draftsDir, "*.md")) {
            for (Path p : stream) {
                if (!Files.isRegularFile(p)) continue;
                try {
                    String raw = Files.readString(p, StandardCharsets.UTF_8);
                    JournalRecord rec = MarkdownCodec.parse(raw);
                    knownFileHashes.putIfAbsent(rec.sessionId(), MarkdownCodec.sha256Utf8(raw));
                    String flat = rec.body().replace("\n", "");
                    int chars = flat.codePointCount(0, flat.length());
                    String preview = makePreview(rec.body());
                    result.add(new DraftSummary(rec.sessionId(), rec.revision(), rec.startedAt(), rec.savedAt(), chars, preview));
                } catch (Exception broken) {
                    // 1件の破損下書きでアプリ全体が起動不能にならないよう recoveryDir へ安全退避
                    quarantineBrokenDraft(p);
                }
            }
        }
        result.sort(Comparator.comparing(DraftSummary::savedAt).reversed());
        return result;
    }

    /** 不要な下書きを物理削除せず _dawn/recovery/ へ安全に退避する。 */
    public void archiveDraft(String sessionId) throws IOException {
        validateSessionId(sessionId);
        synchronized (lockFor(sessionId)) {
            Path draft = draftPath(sessionId);
            if (!Files.isRegularFile(draft)) {
                throw new NotFoundException("指定された下書きが見つかりません: " + sessionId);
            }
            Path dest = recoveryDir.resolve("archived_" + FILE_TS.format(ZonedDateTime.now(TOKYO)) + "_" + sessionId + ".md");
            try {
                Files.move(draft, dest, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(draft, dest, StandardCopyOption.REPLACE_EXISTING);
            }
            knownFileHashes.remove(sessionId);
            lastRequests.remove(sessionId);
        }
    }

    private void quarantineBrokenDraft(Path brokenPath) {
        try {
            Path dest = recoveryDir.resolve("broken_" + System.currentTimeMillis() + "_" + brokenPath.getFileName());
            Files.move(brokenPath, dest, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException ignored) {
        }
    }

    private static String makePreview(String body) {
        if (body == null) return "";
        String compact = body.replaceAll("\\s+", " ").trim();
        if (compact.codePointCount(0, compact.length()) <= 36) return compact;
        int endIdx = compact.offsetByCodePoints(0, 36);
        return compact.substring(0, endIdx) + "…";
    }

    public SaveResult loadSession(String sessionId) throws IOException {
        validateSessionId(sessionId);
        synchronized (lockFor(sessionId)) {
            Path draft = draftPath(sessionId);
            if (Files.isRegularFile(draft)) {
                String raw = Files.readString(draft, StandardCharsets.UTF_8);
                JournalRecord rec = MarkdownCodec.parse(raw);
                String hash = MarkdownCodec.sha256Utf8(raw);
                knownFileHashes.put(sessionId, hash);
                return new SaveResult(rec, draft.getFileName().toString(), hash);
            }
            Path completed = findCompletedFile(sessionId);
            if (completed != null) {
                String raw = Files.readString(completed, StandardCharsets.UTF_8);
                JournalRecord rec = MarkdownCodec.parse(raw);
                return new SaveResult(rec, completed.getFileName().toString(), MarkdownCodec.sha256Utf8(raw));
            }
            throw new NotFoundException("指定された記録が見つかりません: " + sessionId);
        }
    }

    public SaveResult saveDraft(String sessionId, int expectedRevision, String requestId, String body) throws IOException {
        return saveDraft(sessionId, expectedRevision, requestId, body, 0.0);
    }

    public SaveResult saveDraft(String sessionId, int expectedRevision, String requestId, String body, double presentationProgress) throws IOException {
        validateSessionId(sessionId);
        if (requestId == null || requestId.isBlank()) {
            throw new IllegalArgumentException("request_id が必要です。");
        }
        String normalizedBody = MarkdownCodec.normalizeBody(body);
        String bodyHash = MarkdownCodec.sha256Utf8(normalizedBody);

        synchronized (lockFor(sessionId)) {
            RequestMemo prev = lastRequests.get(sessionId);
            if (prev != null && prev.requestId().equals(requestId)) {
                if (prev.bodyHash().equals(bodyHash)) {
                    return prev.result();
                }
                throw new ConflictException("REQUEST_ID_MISMATCH", "同じ要求IDで異なる本文が送信されました。");
            }

            if (findCompletedFile(sessionId) != null) {
                throw new ConflictException("ALREADY_COMPLETED", "この記録はすでに完了しています。");
            }

            Path draft = draftPath(sessionId);
            String startedAt;
            int nextRevision;
            double keptProgress = Math.max(0.0, Math.min(1.0, presentationProgress));
            if (Files.isRegularFile(draft)) {
                String currentRaw = Files.readString(draft, StandardCharsets.UTF_8);
                String currentHash = MarkdownCodec.sha256Utf8(currentRaw);
                String known = knownFileHashes.get(sessionId);
                if (known != null && !known.equals(currentHash)) {
                    throw new ConflictException("EXTERNAL_MODIFICATION", "外部から下書きファイルが変更されています。上書きを中止しました。");
                }
                JournalRecord existing = MarkdownCodec.parse(currentRaw);
                if (existing.revision() != expectedRevision) {
                    throw new ConflictException(
                            "REVISION_CONFLICT",
                            "版が一致しません（期待=" + expectedRevision + ", 現在=" + existing.revision() + "）。"
                    );
                }
                startedAt = existing.startedAt();
                nextRevision = existing.revision() + 1;
                keptProgress = Math.max(keptProgress, existing.presentationProgress());
            } else {
                if (expectedRevision != 0) {
                    throw new ConflictException("REVISION_CONFLICT", "新規下書きの期待版は 0 である必要があります。");
                }
                startedAt = nowIso();
                nextRevision = 1;
            }

            JournalRecord next = new JournalRecord(
                    MarkdownCodec.CURRENT_SCHEMA_VERSION,
                    sessionId,
                    nextRevision,
                    "original",
                    "user",
                    "draft",
                    startedAt,
                    nowIso(),
                    null,
                    keptProgress,
                    normalizedBody
            );
            String serialized = MarkdownCodec.serialize(next);
            String newHash = writeAtomicallyVerified(draft, serialized);
            knownFileHashes.put(sessionId, newHash);
            SaveResult result = new SaveResult(next, draft.getFileName().toString(), newHash);
            lastRequests.put(sessionId, new RequestMemo(requestId, bodyHash, result));
            return result;
        }
    }

    public SaveResult completeSession(String sessionId, int expectedRevision, String requestId, String body) throws IOException {
        return completeSession(sessionId, expectedRevision, requestId, body, 0.0);
    }

    public SaveResult completeSession(String sessionId, int expectedRevision, String requestId, String body, double presentationProgress) throws IOException {
        return completeSession(sessionId, expectedRevision, requestId, body, presentationProgress, null);
    }

    public SaveResult completeSession(String sessionId, int expectedRevision, String requestId, String body, double presentationProgress, String affectLabel) throws IOException {
        return completeSession(sessionId, expectedRevision, requestId, body, presentationProgress, affectLabel, null);
    }

    public SaveResult completeSession(String sessionId, int expectedRevision, String requestId, String body, double presentationProgress, String affectLabel, String cognitiveMetrics) throws IOException {
        validateSessionId(sessionId);
        if (requestId == null || requestId.isBlank()) {
            throw new IllegalArgumentException("request_id が必要です。");
        }
        String normalizedBody = MarkdownCodec.normalizeBody(body);
        if (normalizedBody.trim().isEmpty()) {
            throw new IllegalArgumentException("空の本文では完了できません。");
        }
        String bodyHash = MarkdownCodec.sha256Utf8(normalizedBody);

        synchronized (lockFor(sessionId)) {
            Path existingCompleted = findCompletedFile(sessionId);
            if (existingCompleted != null) {
                String raw = Files.readString(existingCompleted, StandardCharsets.UTF_8);
                JournalRecord existing = MarkdownCodec.parse(raw);
                if (MarkdownCodec.sha256Utf8(existing.body()).equals(bodyHash)) {
                    cleanupDraftIfPresent(sessionId);
                    return new SaveResult(existing, existingCompleted.getFileName().toString(), MarkdownCodec.sha256Utf8(raw));
                }
                throw new ConflictException("ALREADY_COMPLETED_DIFFERENT", "異なる本文で既に完了済みの記録が存在します。");
            }

            Path draft = draftPath(sessionId);
            String startedAt;
            int nextRevision;
            double keptProgress = Math.max(0.0, Math.min(1.0, presentationProgress));
            if (Files.isRegularFile(draft)) {
                String currentRaw = Files.readString(draft, StandardCharsets.UTF_8);
                String currentHash = MarkdownCodec.sha256Utf8(currentRaw);
                String known = knownFileHashes.get(sessionId);
                if (known != null && !known.equals(currentHash)) {
                    throw new ConflictException("EXTERNAL_MODIFICATION", "外部から下書きファイルが変更されているため完了を中止しました。");
                }
                JournalRecord existing = MarkdownCodec.parse(currentRaw);
                if (existing.revision() != expectedRevision) {
                    throw new ConflictException(
                            "REVISION_CONFLICT",
                            "版が一致しません（期待=" + expectedRevision + ", 現在=" + existing.revision() + "）。"
                    );
                }
                startedAt = existing.startedAt();
                nextRevision = existing.revision() + 1;
                keptProgress = Math.max(keptProgress, existing.presentationProgress());
            } else {
                if (expectedRevision != 0) {
                    throw new ConflictException("REVISION_CONFLICT", "新規完了の期待版は 0 である必要があります。");
                }
                startedAt = nowIso();
                nextRevision = 1;
            }

            String now = nowIso();
            String cleanAffect = (affectLabel != null && !affectLabel.isBlank()) ? affectLabel.trim() : null;
            String cleanMetrics = (cognitiveMetrics != null && !cognitiveMetrics.isBlank()) ? cognitiveMetrics.trim() : null;
            JournalRecord completed = new JournalRecord(
                    MarkdownCodec.CURRENT_SCHEMA_VERSION,
                    sessionId,
                    nextRevision,
                    "original",
                    "user",
                    "completed",
                    startedAt,
                    now,
                    now,
                    keptProgress,
                    cleanAffect,
                    null,
                    cleanMetrics,
                    normalizedBody
            );
            String fileName = buildCompletedFileName(startedAt, sessionId);
            Path completedPath = dataDir.resolve(fileName).normalize();
            if (!completedPath.startsWith(dataDir)) {
                throw new IllegalArgumentException("許可されない出力パスです。");
            }

            String serialized = MarkdownCodec.serialize(completed);
            String hash = writeAtomicallyVerified(completedPath, serialized);
            cleanupDraftIfPresent(sessionId);
            knownFileHashes.remove(sessionId);
            lastRequests.remove(sessionId);
            return new SaveResult(completed, fileName, hash);
        }
    }

    /** 完了記録の本文を1文字も変えず、感情ラベルや1行 If-Then プランだけをメタデータへ封印する。 */
    public SaveResult saveClosureMeta(String sessionId, String affectLabel, String ifThenPlan) throws IOException {
        validateSessionId(sessionId);
        synchronized (lockFor(sessionId)) {
            Path completedPath = findCompletedFile(sessionId);
            if (completedPath == null) {
                throw new NotFoundException("完了済みの記録が見つかりません: " + sessionId);
            }
            String raw = Files.readString(completedPath, StandardCharsets.UTF_8);
            JournalRecord cur = MarkdownCodec.parse(raw);
            String nextAffect = (affectLabel != null && !affectLabel.isBlank()) ? affectLabel.trim() : cur.affectLabel();
            String nextIfThen = (ifThenPlan != null && !ifThenPlan.isBlank()) ? ifThenPlan.trim() : cur.ifThenPlan();
            JournalRecord updated = new JournalRecord(
                    cur.schemaVersion(), cur.sessionId(), cur.revision(), cur.recordType(), cur.authorType(),
                    cur.state(), cur.startedAt(), cur.savedAt(), cur.completedAt(), cur.presentationProgress(),
                    nextAffect, nextIfThen, cur.cognitiveMetrics(), cur.body()
            );
            String serialized = MarkdownCodec.serialize(updated);
            String hash = writeAtomicallyVerified(completedPath, serialized);
            return new SaveResult(updated, completedPath.getFileName().toString(), hash);
        }
    }

    /** 直近の完了記録の「最後の一文」を返す（前回の結びから続けるシード用・API不要）。 */
    public String findLastCompletedClosingSentence() {
        try {
            Path latest = null;
            String latestName = "";
            try (DirectoryStream<Path> stream = Files.newDirectoryStream(dataDir, "*.md")) {
                for (Path p : stream) {
                    if (!Files.isRegularFile(p)) continue;
                    String name = p.getFileName().toString();
                    if (name.compareTo(latestName) > 0) {
                        latestName = name;
                        latest = p;
                    }
                }
            }
            if (latest == null) return "";
            JournalRecord rec = MarkdownCodec.parse(Files.readString(latest, StandardCharsets.UTF_8));
            String body = rec.body().trim();
            if (body.isEmpty()) return "";
            String[] lines = body.split("\n");
            for (int i = lines.length - 1; i >= 0; i--) {
                String line = lines[i].trim();
                if (!line.isEmpty()) {
                    if (line.codePointCount(0, line.length()) <= 44) return line;
                    int start = line.offsetByCodePoints(line.length(), -44);
                    return "…" + line.substring(start);
                }
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    public String exportMarkdown(String sessionId) throws IOException {
        SaveResult loaded = loadSession(sessionId);
        return MarkdownCodec.serialize(loaded.record());
    }

    public synchronized Map<String, Object> loadSettings() throws IOException {
        Map<String, Object> defaults = defaultSettings();
        if (!Files.isRegularFile(settingsPath)) {
            return defaults;
        }
        String raw = Files.readString(settingsPath, StandardCharsets.UTF_8);
        Map<String, Object> saved = JsonUtil.parseObject(raw);
        Map<String, Object> merged = new LinkedHashMap<>(defaults);
        mergeValidatedSettings(merged, saved);
        return merged;
    }

    public synchronized Map<String, Object> saveSettings(Map<String, Object> patch) throws IOException {
        Map<String, Object> current = loadSettings();
        mergeValidatedSettings(current, patch);
        writeAtomicallyVerified(settingsPath, JsonUtil.stringify(current) + "\n");
        return current;
    }

    private static Map<String, Object> defaultSettings() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("paragraphRestriction", true);
        m.put("fadeEnabled", true);
        m.put("fontFamily", "serif");
        m.put("fontSizePx", 20);
        m.put("textWidthPct", 44);
        m.put("soundEnabled", true);
        m.put("soundPlayMode", "melody");
        m.put("soundVolume", 0.55);
        m.put("soundPattern", "dawn_piano");
        m.put("musicMood", "morning_hymn");
        m.put("birdEnabled", true);
        m.put("ambientEnabled", false);
        m.put("autoHideUi", true);
        m.put("hideCharCount", false);
        m.put("circadianLight", true);
        m.put("adaptivePrompt", true);
        m.put("habitAnchor", "");
        m.put("brightness", 1.0);
        m.put("reducedMotion", false);
        return m;
    }

    private static void mergeValidatedSettings(Map<String, Object> target, Map<String, Object> patch) {
        if (patch.get("paragraphRestriction") instanceof Boolean b) target.put("paragraphRestriction", b);
        if (patch.get("fadeEnabled") instanceof Boolean b) target.put("fadeEnabled", b);
        if (patch.get("soundEnabled") instanceof Boolean b) target.put("soundEnabled", b);
        if (patch.get("birdEnabled") instanceof Boolean b) target.put("birdEnabled", b);
        if (patch.get("ambientEnabled") instanceof Boolean b) target.put("ambientEnabled", b);
        if (patch.get("autoHideUi") instanceof Boolean b) target.put("autoHideUi", b);
        if (patch.get("hideCharCount") instanceof Boolean b) target.put("hideCharCount", b);
        if (patch.get("circadianLight") instanceof Boolean b) target.put("circadianLight", b);
        if (patch.get("adaptivePrompt") instanceof Boolean b) target.put("adaptivePrompt", b);
        if (patch.get("habitAnchor") instanceof String ha) {
            String trimmed = ha.trim();
            target.put("habitAnchor", trimmed.length() > 60 ? trimmed.substring(0, 60) : trimmed);
        }
        if (patch.get("reducedMotion") instanceof Boolean b) target.put("reducedMotion", b);
        if (patch.get("fontFamily") instanceof String f
                && (f.equals("serif") || f.equals("sans") || f.equals("handwriting") || f.equals("rounded"))) {
            target.put("fontFamily", f);
        }
        if (patch.get("soundPattern") instanceof String sp
                && (sp.equals("dawn_piano") || sp.equals("harp_arpeggio") || sp.equals("music_box") || sp.equals("ambient_marimba"))) {
            target.put("soundPattern", sp);
        }
        if (patch.get("musicMood") instanceof String mm
                && (mm.equals("morning_hymn") || mm.equals("misty_nocturne") || mm.equals("japanese_dawn") || mm.equals("minimal_flow"))) {
            target.put("musicMood", mm);
        }
        if (patch.get("soundPlayMode") instanceof String pm
                && (pm.equals("melody") || pm.equals("keyboard_scale"))) {
            target.put("soundPlayMode", pm);
        }
        if (patch.get("fontSizePx") instanceof Number n) {
            int sz = Math.max(16, Math.min(28, n.intValue()));
            target.put("fontSizePx", sz);
        }
        if (patch.get("textWidthPct") instanceof Number n) {
            int w = Math.max(36, Math.min(68, n.intValue()));
            target.put("textWidthPct", w);
        }
        if (patch.get("soundVolume") instanceof Number n) {
            double vol = Math.max(0.0, Math.min(1.0, n.doubleValue()));
            target.put("soundVolume", Math.round(vol * 100.0) / 100.0);
        }
        if (patch.get("brightness") instanceof Number n) {
            double br = Math.max(0.70, Math.min(1.15, n.doubleValue()));
            target.put("brightness", Math.round(br * 100.0) / 100.0);
        }
    }

    private Path findCompletedFile(String sessionId) throws IOException {
        String suffix = "_" + sessionId + ".md";
        try (DirectoryStream<Path> stream = Files.newDirectoryStream(dataDir, "*.md")) {
            for (Path p : stream) {
                if (Files.isRegularFile(p) && p.getFileName().toString().endsWith(suffix)) {
                    return p;
                }
            }
        }
        return null;
    }

    private void cleanupDraftIfPresent(String sessionId) throws IOException {
        Path draft = draftPath(sessionId);
        Files.deleteIfExists(draft);
    }

    private static String buildCompletedFileName(String startedAtIso, String sessionId) {
        ZonedDateTime zdt = OffsetDateTime.parse(startedAtIso).atZoneSameInstant(TOKYO);
        return FILE_TS.format(zdt) + "_" + sessionId + ".md";
    }

    private static String nowIso() {
        return ZonedDateTime.now(TOKYO).withNano(0).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
    }

    private String writeAtomicallyVerified(Path dest, String content) throws IOException {
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
        String expectedHash = MarkdownCodec.sha256Utf8(content);
        Path tmp = dest.getParent().resolve(dest.getFileName() + ".tmp-" + System.nanoTime());
        try {
            Files.write(tmp, bytes);
            String verifyRaw = Files.readString(tmp, StandardCharsets.UTF_8);
            if (!expectedHash.equals(MarkdownCodec.sha256Utf8(verifyRaw))) {
                throw new IOException("一時ファイルの整合性検証に失敗しました。");
            }
            try {
                Files.move(tmp, dest, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(tmp, dest, StandardCopyOption.REPLACE_EXISTING);
            }
            return expectedHash;
        } finally {
            Files.deleteIfExists(tmp);
        }
    }
}
