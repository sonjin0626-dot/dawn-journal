package dawn;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;

/** UTF-8 Markdown + YAML frontmatter の厳密なシリアライザー / パーサー。 */
public final class MarkdownCodec {
    public static final int CURRENT_SCHEMA_VERSION = 1;

    private MarkdownCodec() {}

    public record JournalRecord(
            int schemaVersion,
            String sessionId,
            int revision,
            String recordType,
            String authorType,
            String state,
            String startedAt,
            String savedAt,
            String completedAt,
            double presentationProgress,
            String affectLabel,
            String ifThenPlan,
            String cognitiveMetrics,
            String body
    ) {
        public JournalRecord(
                int schemaVersion,
                String sessionId,
                int revision,
                String recordType,
                String authorType,
                String state,
                String startedAt,
                String savedAt,
                String completedAt,
                double presentationProgress,
                String affectLabel,
                String ifThenPlan,
                String body
        ) {
            this(schemaVersion, sessionId, revision, recordType, authorType, state, startedAt, savedAt, completedAt, presentationProgress, affectLabel, ifThenPlan, null, body);
        }

        public JournalRecord(
                int schemaVersion,
                String sessionId,
                int revision,
                String recordType,
                String authorType,
                String state,
                String startedAt,
                String savedAt,
                String completedAt,
                double presentationProgress,
                String body
        ) {
            this(schemaVersion, sessionId, revision, recordType, authorType, state, startedAt, savedAt, completedAt, presentationProgress, null, null, null, body);
        }

        public JournalRecord(
                int schemaVersion,
                String sessionId,
                int revision,
                String recordType,
                String authorType,
                String state,
                String startedAt,
                String savedAt,
                String completedAt,
                String body
        ) {
            this(schemaVersion, sessionId, revision, recordType, authorType, state, startedAt, savedAt, completedAt, 0.0, null, null, null, body);
        }
    }

    public static final class UnsupportedSchemaException extends RuntimeException {
        public UnsupportedSchemaException(String message) {
            super(message);
        }
    }

    /** 本文は改行コードのLF統一のみ行い、前後空白・空行・絵文字・Markdown記号をそのまま保持する。 */
    public static String normalizeBody(String body) {
        if (body == null) return "";
        return body.replace("\r\n", "\n").replace("\r", "\n");
    }

    public static String sha256Utf8(String text) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public static String serialize(JournalRecord rec) {
        StringBuilder sb = new StringBuilder(256 + rec.body().length());
        sb.append("---\n");
        sb.append("schema_version: ").append(rec.schemaVersion()).append('\n');
        sb.append("session_id: ").append(quoteYaml(rec.sessionId())).append('\n');
        sb.append("revision: ").append(rec.revision()).append('\n');
        sb.append("record_type: ").append(quoteYaml(rec.recordType())).append('\n');
        sb.append("author_type: ").append(quoteYaml(rec.authorType())).append('\n');
        sb.append("state: ").append(quoteYaml(rec.state())).append('\n');
        sb.append("started_at: ").append(quoteYaml(rec.startedAt())).append('\n');
        sb.append("saved_at: ").append(quoteYaml(rec.savedAt())).append('\n');
        if (rec.completedAt() != null && !rec.completedAt().isBlank()) {
            sb.append("completed_at: ").append(quoteYaml(rec.completedAt())).append('\n');
        }
        double prog = Math.max(0.0, Math.min(1.0, rec.presentationProgress()));
        if (prog > 0.0) {
            sb.append("presentation_progress: ").append(String.format(java.util.Locale.ROOT, "%.4f", prog)).append('\n');
        }
        if (rec.affectLabel() != null && !rec.affectLabel().isBlank()) {
            sb.append("affect_label: ").append(quoteYaml(rec.affectLabel())).append('\n');
        }
        if (rec.ifThenPlan() != null && !rec.ifThenPlan().isBlank()) {
            sb.append("if_then_plan: ").append(quoteYaml(rec.ifThenPlan())).append('\n');
        }
        if (rec.cognitiveMetrics() != null && !rec.cognitiveMetrics().isBlank()) {
            sb.append("cognitive_metrics: ").append(quoteYaml(rec.cognitiveMetrics())).append('\n');
        }
        sb.append("---\n\n");
        sb.append(normalizeBody(rec.body()));
        return sb.toString();
    }

    public static JournalRecord parse(String markdown) {
        String normalized = normalizeBody(markdown);
        if (!normalized.startsWith("---\n")) {
            throw new UnsupportedSchemaException("YAML frontmatter の開始行(---)が見つかりません。");
        }
        int endIdx = normalized.indexOf("\n---\n", 4);
        int bodyStart;
        if (endIdx < 0) {
            if (normalized.endsWith("\n---")) {
                endIdx = normalized.length() - 4;
                bodyStart = normalized.length();
            } else {
                throw new UnsupportedSchemaException("YAML frontmatter の終端行(---)が見つかりません。");
            }
        } else {
            bodyStart = endIdx + 5; // "\n---\n"
            if (bodyStart < normalized.length() && normalized.charAt(bodyStart) == '\n') {
                bodyStart++; // 区切りの空行1行のみを飛ばす（本文先頭の空行は保持）
            }
        }

        String header = normalized.substring(4, endIdx);
        Map<String, String> fields = new LinkedHashMap<>();
        for (String line : header.split("\n", -1)) {
            if (line.isBlank() || line.startsWith("#")) continue;
            int colon = line.indexOf(':');
            if (colon <= 0) {
                throw new UnsupportedSchemaException("不正なYAML行: " + line);
            }
            String key = line.substring(0, colon).trim();
            String val = unquoteYaml(line.substring(colon + 1).trim());
            fields.put(key, val);
        }

        int schemaVersion = parseRequiredInt(fields, "schema_version");
        if (schemaVersion != CURRENT_SCHEMA_VERSION) {
            throw new UnsupportedSchemaException("未対応の schema_version です: " + schemaVersion);
        }
        String sessionId = requireField(fields, "session_id");
        int revision = parseRequiredInt(fields, "revision");
        String recordType = fields.getOrDefault("record_type", "original");
        String authorType = fields.getOrDefault("author_type", "user");
        String state = requireField(fields, "state");
        String startedAt = requireField(fields, "started_at");
        String savedAt = requireField(fields, "saved_at");
        String completedAt = fields.get("completed_at");
        double presentationProgress = parseOptionalDouble(fields, "presentation_progress", 0.0);
        String affectLabel = fields.get("affect_label");
        String ifThenPlan = fields.get("if_then_plan");
        String cognitiveMetrics = fields.get("cognitive_metrics");
        String body = normalized.substring(bodyStart);

        return new JournalRecord(
                schemaVersion, sessionId, revision, recordType, authorType,
                state, startedAt, savedAt, completedAt, presentationProgress, affectLabel, ifThenPlan, cognitiveMetrics, body
        );
    }

    private static double parseOptionalDouble(Map<String, String> fields, String key, double fallback) {
        String raw = fields.get(key);
        if (raw == null || raw.isBlank()) return fallback;
        try {
            double v = Double.parseDouble(raw);
            return Math.max(0.0, Math.min(1.0, v));
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private static String requireField(Map<String, String> fields, String key) {
        String val = fields.get(key);
        if (val == null || val.isBlank()) {
            throw new UnsupportedSchemaException("必須メタデータが不足しています: " + key);
        }
        return val;
    }

    private static int parseRequiredInt(Map<String, String> fields, String key) {
        String raw = requireField(fields, key);
        try {
            return Integer.parseInt(raw);
        } catch (NumberFormatException e) {
            throw new UnsupportedSchemaException("整数項目が不正です: " + key + "=" + raw);
        }
    }

    private static String quoteYaml(String value) {
        String escaped = value
                .replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\n", "\\n")
                .replace("\r", "\\r");
        return "\"" + escaped + "\"";
    }

    private static String unquoteYaml(String raw) {
        if (raw.length() >= 2 && raw.startsWith("\"") && raw.endsWith("\"")) {
            String inner = raw.substring(1, raw.length() - 1);
            StringBuilder sb = new StringBuilder(inner.length());
            for (int i = 0; i < inner.length(); i++) {
                char c = inner.charAt(i);
                if (c == '\\' && i + 1 < inner.length()) {
                    char next = inner.charAt(++i);
                    switch (next) {
                        case 'n' -> sb.append('\n');
                        case 'r' -> sb.append('\r');
                        case '"', '\\' -> sb.append(next);
                        default -> sb.append('\\').append(next);
                    }
                } else {
                    sb.append(c);
                }
            }
            return sb.toString();
        }
        if (raw.length() >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
            return raw.substring(1, raw.length() - 1).replace("''", "'");
        }
        return raw;
    }
}
