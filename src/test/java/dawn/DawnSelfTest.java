package dawn;

import dawn.JournalStore.ConflictException;
import dawn.JournalStore.SaveResult;
import dawn.MarkdownCodec.JournalRecord;
import dawn.MarkdownCodec.UnsupportedSchemaException;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

/** Dawn D1 の単体・結合自動テスト（外部依存ゼロ・Java 21 実行）。 */
public final class DawnSelfTest {
    private static int ran = 0;
    private static int failures = 0;

    @FunctionalInterface
    private interface TestCase {
        void run() throws Exception;
    }

    private static void runTest(String name, TestCase tc) {
        ran++;
        try {
            tc.run();
            System.out.println("[PASS] " + name);
        } catch (Throwable t) {
            failures++;
            System.err.println("[FAIL] " + name + ": " + t);
            t.printStackTrace(System.err);
        }
    }

    private static void assertTrue(boolean cond, String msg) {
        if (!cond) throw new AssertionError(msg);
    }

    private static void assertEquals(Object expected, Object actual, String msg) {
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError(msg + " (expected=" + expected + ", actual=" + actual + ")");
        }
    }

    public static void main(String[] args) throws Exception {
        runTest("java21_runtime", () -> {
            assertEquals(21, Runtime.version().feature(), "Java 21 が必要です");
        });

        runTest("markdown_utf8_roundtrip_with_special_chars", () -> {
            String trickyBody = "  先頭空白あり\n\n---\nkey: \"value\"\n<script>alert(1)</script>\n朝の絵文字🌅✨と改行\n末尾空白  ";
            JournalRecord rec = new JournalRecord(
                    1, "sess-utf8-01", 3, "original", "user", "draft",
                    "2026-11-25T06:00:00+09:00", "2026-11-25T06:05:00+09:00", null,
                    trickyBody
            );
            String md = MarkdownCodec.serialize(rec);
            JournalRecord parsed = MarkdownCodec.parse(md);
            assertEquals(trickyBody, parsed.body(), "本文が1文字も変わらず往復すること");
            assertEquals(3, parsed.revision(), "revision一致");
            assertEquals("sess-utf8-01", parsed.sessionId(), "sessionId一致");
        });

        runTest("unsupported_schema_version_rejected", () -> {
            String bad = "---\nschema_version: 99\nsession_id: \"s1\"\nrevision: 1\nstate: \"draft\"\nstarted_at: \"2026-11-25T06:00:00+09:00\"\nsaved_at: \"2026-11-25T06:00:00+09:00\"\n---\n\n本文";
            boolean threw = false;
            try {
                MarkdownCodec.parse(bad);
            } catch (UnsupportedSchemaException e) {
                threw = true;
            }
            assertTrue(threw, "未対応 schema_version は拒否されるべき");
        });

        runTest("draft_save_restart_resume_idempotency_and_conflicts", () -> {
            Path tmp = Files.createTempDirectory("dawn_store_test_");
            try {
                JournalStore store1 = new JournalStore(tmp);
                SaveResult r1 = store1.saveDraft("sess-resume-01", 0, "req-1", "1段落目\n2段落目🌅");
                assertEquals(1, r1.record().revision(), "初回版は1");

                // 同一 requestId + 同一本文は冪等
                SaveResult r1Dup = store1.saveDraft("sess-resume-01", 0, "req-1", "1段落目\n2段落目🌅");
                assertEquals(1, r1Dup.record().revision(), "同一要求ID・同一本文は冪等");

                // 同一 requestId + 異なる本文は競合
                boolean reqMismatch = false;
                try {
                    store1.saveDraft("sess-resume-01", 0, "req-1", "改変本文");
                } catch (ConflictException e) {
                    reqMismatch = "REQUEST_ID_MISMATCH".equals(e.code());
                }
                assertTrue(reqMismatch, "同一要求IDの別本文は競合エラー");

                // 古い期待版は競合
                boolean revConflict = false;
                try {
                    store1.saveDraft("sess-resume-01", 0, "req-2", "続き");
                } catch (ConflictException e) {
                    revConflict = "REVISION_CONFLICT".equals(e.code());
                }
                assertTrue(revConflict, "古い期待版は競合エラー");

                // 外部エディタ変更を検知して黙って上書きしない
                Path draftFile = tmp.resolve("_dawn").resolve("drafts").resolve("sess-resume-01.md");
                Files.writeString(draftFile, Files.readString(draftFile, StandardCharsets.UTF_8) + "\n外部追記", StandardCharsets.UTF_8);
                boolean extConflict = false;
                try {
                    store1.saveDraft("sess-resume-01", 1, "req-3", "アプリ側の続き");
                } catch (ConflictException e) {
                    extConflict = "EXTERNAL_MODIFICATION".equals(e.code());
                }
                assertTrue(extConflict, "外部変更は競合として保護されるべき");

                // 再起動模擬（新規インスタンスで復元）
                JournalStore store2 = new JournalStore(tmp);
                assertEquals(1, store2.listDrafts().size(), "再起動後も下書き一覧に見える");
                assertTrue(store2.listDrafts().get(0).preview().contains("1段落目"), "下書きプレビューが含まれる");

                // 破損ファイルが紛れ込んでも listDrafts が落ちずに安全隔離すること
                Files.writeString(tmp.resolve("_dawn").resolve("drafts").resolve("corrupted.md"), "not-yaml-frontmatter", StandardCharsets.UTF_8);
                assertEquals(1, store2.listDrafts().size(), "破損下書きは隔離され正常な下書きのみ返る");

                SaveResult loaded = store2.loadSession("sess-resume-01");
                assertTrue(loaded.record().body().contains("外部追記"), "復元された内容が保持される");

                // 安全退避（archiveDraft）で下書き一覧から外れ recovery へ残る
                store2.archiveDraft("sess-resume-01");
                assertEquals(0, store2.listDrafts().size(), "退避後は下書き一覧から外れる");
            } finally {
                deleteTree(tmp);
            }
        });

        runTest("complete_publishes_to_root_cleans_draft_and_allows_multiple_same_day", () -> {
            Path tmp = Files.createTempDirectory("dawn_complete_test_");
            try {
                JournalStore store = new JournalStore(tmp);

                // 空本文は完了不可
                boolean emptyRejected = false;
                try {
                    store.completeSession("sess-empty-01", 0, "req-e", "   \n  ");
                } catch (IllegalArgumentException e) {
                    emptyRejected = true;
                }
                assertTrue(emptyRejected, "空白のみでは完了不可");

                store.saveDraft("sess-day-01", 0, "req-1", "朝の1回目");
                SaveResult c1 = store.completeSession("sess-day-01", 1, "req-2", "朝の1回目\n完了！");
                assertEquals("completed", c1.record().state(), "状態はcompleted");
                assertTrue(Files.isRegularFile(tmp.resolve(c1.filePath())), "ルート直下に完了ファイル公開");
                assertTrue(!Files.exists(tmp.resolve("_dawn").resolve("drafts").resolve("sess-day-01.md")), "下書きは整理済み");

                // 二重完了送信は冪等で重複ファイルを作らない
                SaveResult c1Again = store.completeSession("sess-day-01", 1, "req-3", "朝の1回目\n完了！");
                assertEquals(c1.filePath(), c1Again.filePath(), "二重送信で重複しない");

                // 同日の2回目も別ファイルとして保存
                SaveResult c2 = store.completeSession("sess-day-02", 0, "req-4", "同日の2回目", 0.5, "静かな期待", "pauses=2,bs_rate=0.04,mattr=0.82,sec=180");
                assertTrue(!c1.filePath().equals(c2.filePath()), "同日複数回で別ファイルになる");
                assertTrue(Files.isRegularFile(tmp.resolve(c2.filePath())), "2回目もルート直下に存在");
                assertEquals("静かな期待", c2.record().affectLabel(), "感情ラベルが保存される");
                assertEquals("pauses=2,bs_rate=0.04,mattr=0.82,sec=180", c2.record().cognitiveMetrics(), "認知メトリクスが保存される");

                // If-Then プランを本文無改変でメタデータ封印できること
                SaveResult sealed = store.saveClosureMeta("sess-day-02", "穏やかな余韻", "午前が落ち着いたら返信する");
                assertEquals("同日の2回目", sealed.record().body(), "封印時も本文は1文字も変わらない");
                assertEquals("穏やかな余韻", sealed.record().affectLabel(), "感情ラベル更新");
                assertEquals("午前が落ち着いたら返信する", sealed.record().ifThenPlan(), "If-Thenプラン保存");
                assertTrue(store.findLastCompletedClosingSentence().contains("同日の2回目"), "前回の結びが取得できる");
            } finally {
                deleteTree(tmp);
            }
        });

        runTest("settings_persistence_and_validation", () -> {
            Path tmp = Files.createTempDirectory("dawn_settings_test_");
            try {
                JournalStore store = new JournalStore(tmp);
                Map<String, Object> def = store.loadSettings();
                assertEquals(true, def.get("paragraphRestriction"), "推敲制限は初期ON");
                assertEquals(true, def.get("soundEnabled"), "音は初回ON");
                assertEquals(false, def.get("hideCharCount"), "文字数非表示は初期OFF");
                assertEquals(44, ((Number) def.get("textWidthPct")).intValue(), "文章横幅は初期44%");
                assertEquals("melody", def.get("soundPlayMode"), "音の鳴らし方は初期melody");

                store.saveSettings(Map.ofEntries(
                        Map.entry("paragraphRestriction", false),
                        Map.entry("fontFamily", "handwriting"),
                        Map.entry("fontSizePx", 99),
                        Map.entry("textWidthPct", 80),
                        Map.entry("brightness", 2.0),
                        Map.entry("soundEnabled", false),
                        Map.entry("soundPlayMode", "keyboard_scale"),
                        Map.entry("soundVolume", 0.5),
                        Map.entry("soundPattern", "harp_arpeggio"),
                        Map.entry("musicMood", "japanese_dawn"),
                        Map.entry("birdEnabled", false),
                        Map.entry("ambientEnabled", true),
                        Map.entry("autoHideUi", false),
                        Map.entry("hideCharCount", true),
                        Map.entry("reducedMotion", true)
                ));
                JournalStore store2 = new JournalStore(tmp);
                Map<String, Object> reloaded = store2.loadSettings();
                assertEquals(false, reloaded.get("paragraphRestriction"), "変更が永続化される");
                assertEquals("handwriting", reloaded.get("fontFamily"), "手書き風字体が永続化される");
                assertEquals(28, ((Number) reloaded.get("fontSizePx")).intValue(), "上限28pxにクランプ");
                assertEquals(68, ((Number) reloaded.get("textWidthPct")).intValue(), "文章横幅は上限68%にクランプ");
                assertEquals(1.15, ((Number) reloaded.get("brightness")).doubleValue(), "明るさ上限1.15にクランプ");
                assertEquals(false, reloaded.get("soundEnabled"), "消音設定が永続化される");
                assertEquals("keyboard_scale", reloaded.get("soundPlayMode"), "鍵盤タッチモードが永続化される");
                assertEquals("harp_arpeggio", reloaded.get("soundPattern"), "音楽パターンが永続化される");
                assertEquals("japanese_dawn", reloaded.get("musicMood"), "曲調が永続化される");
                assertEquals(false, reloaded.get("birdEnabled"), "朝鳥設定が永続化される");
                assertEquals(true, reloaded.get("ambientEnabled"), "湖畔のさざ波設定が永続化される");
                assertEquals(false, reloaded.get("autoHideUi"), "UI自動非表示が永続化される");
                assertEquals(true, reloaded.get("hideCharCount"), "文字数非表示が永続化される");
                assertEquals(true, reloaded.get("reducedMotion"), "動き軽減が永続化される");
            } finally {
                deleteTree(tmp);
            }
        });

        runTest("presentation_progress_monotonic_and_persisted", () -> {
            Path tmp = Files.createTempDirectory("dawn_prog_test_");
            try {
                JournalStore store1 = new JournalStore(tmp);
                SaveResult r1 = store1.saveDraft("sess-prog-01", 0, "p-req-1", "朝の光", 0.62);
                assertTrue(r1.record().presentationProgress() >= 0.62, "進行度が保存される");
                // 小さな修正で進行度が下がっても最大値を維持する
                SaveResult r2 = store1.saveDraft("sess-prog-01", 1, "p-req-2", "朝", 0.20);
                assertTrue(r2.record().presentationProgress() >= 0.62, "最大進行度が下がらない");

                JournalStore store2 = new JournalStore(tmp);
                SaveResult loaded = store2.loadSession("sess-prog-01");
                assertTrue(loaded.record().presentationProgress() >= 0.62, "再起動後も進行度を引き継ぐ");
            } finally {
                deleteTree(tmp);
            }
        });

        runTest("http_server_security_and_end_to_end_api", () -> {
            Path tmp = Files.createTempDirectory("dawn_http_test_");
            Path webRoot = Path.of("src", "main", "resources", "web").toAbsolutePath();
            JournalStore store = new JournalStore(tmp);
            DawnHttpServer srv = new DawnHttpServer(store, webRoot, 0);
            srv.start();
            try {
                String base = "http://127.0.0.1:" + srv.port();
                HttpClient client = HttpClient.newHttpClient();

                // 静的HTML配信
                HttpResponse<String> htmlRes = client.send(
                        HttpRequest.newBuilder(URI.create(base + "/")).GET().build(),
                        HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8)
                );
                assertEquals(200, htmlRes.statusCode(), "GET / は 200");
                assertTrue(htmlRes.body().contains("Dawn"), "index.htmlが返る");

                // bootstrap でトークン取得
                HttpResponse<String> bootRes = client.send(
                        HttpRequest.newBuilder(URI.create(base + "/api/bootstrap")).GET().build(),
                        HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8)
                );
                assertEquals(200, bootRes.statusCode(), "bootstrap は 200");
                Map<String, Object> boot = JsonUtil.parseObject(bootRes.body());
                String token = String.valueOf(boot.get("token"));

                // トークン無し PUT は 403
                HttpResponse<String> noTokRes = client.send(
                        HttpRequest.newBuilder(URI.create(base + "/api/sessions/sess-http-01/draft"))
                                .header("Content-Type", "application/json")
                                .PUT(HttpRequest.BodyPublishers.ofString("{\"expectedRevision\":0,\"requestId\":\"r1\",\"body\":\"x\"}"))
                                .build(),
                        HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8)
                );
                assertEquals(403, noTokRes.statusCode(), "トークン無しは403拒否");

                // 正常な下書き保存 → 完了 → エクスポート
                String payload = JsonUtil.stringify(Map.of(
                        "expectedRevision", 0,
                        "requestId", "http-req-1",
                        "body", "HTTP結合テスト\n2段落目✨"
                ));
                HttpResponse<String> saveRes = client.send(
                        HttpRequest.newBuilder(URI.create(base + "/api/sessions/sess-http-01/draft"))
                                .header("Content-Type", "application/json")
                                .header("X-Dawn-Token", token)
                                .PUT(HttpRequest.BodyPublishers.ofString(payload, StandardCharsets.UTF_8))
                                .build(),
                        HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8)
                );
                assertEquals(200, saveRes.statusCode(), "draft保存は200");

                String completePayload = JsonUtil.stringify(Map.of(
                        "expectedRevision", 1,
                        "requestId", "http-req-2",
                        "body", "HTTP結合テスト\n2段落目✨"
                ));
                HttpResponse<String> compRes = client.send(
                        HttpRequest.newBuilder(URI.create(base + "/api/sessions/sess-http-01/complete"))
                                .header("Content-Type", "application/json")
                                .header("X-Dawn-Token", token)
                                .POST(HttpRequest.BodyPublishers.ofString(completePayload, StandardCharsets.UTF_8))
                                .build(),
                        HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8)
                );
                assertEquals(200, compRes.statusCode(), "completeは200");

                HttpResponse<String> expRes = client.send(
                        HttpRequest.newBuilder(URI.create(base + "/api/sessions/sess-http-01/export")).GET().build(),
                        HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8)
                );
                assertEquals(200, expRes.statusCode(), "exportは200");
                assertTrue(expRes.body().contains("2段落目✨"), "エクスポート本文一致");
            } finally {
                srv.stop();
                deleteTree(tmp);
            }
        });

        System.out.println("Tests run: " + ran + ", Failures: " + failures + ", Errors: 0");
        if (failures > 0) {
            System.out.println("BUILD FAILURE");
            System.exit(1);
        }
        System.out.println("BUILD SUCCESS");
    }

    private static void deleteTree(Path root) throws Exception {
        if (!Files.exists(root)) return;
        try (var stream = Files.walk(root)) {
            List<Path> paths = stream.sorted((a, b) -> b.compareTo(a)).toList();
            for (Path p : paths) {
                Files.deleteIfExists(p);
            }
        }
    }
}
