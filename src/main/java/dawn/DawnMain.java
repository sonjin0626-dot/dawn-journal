package dawn;

import java.nio.file.Path;

/** Dawn ローカルサーバーのエントリポイント（Java 21 必須）。 */
public final class DawnMain {
    public static void main(String[] args) throws Exception {
        int feature = Runtime.version().feature();
        if (feature != 21) {
            System.err.println("ERROR: Dawn は Java 21 が必要です（現在: Java " + feature + "）。");
            System.exit(1);
        }

        int port = 8080;
        String dataDirArg = System.getenv("DAWN_DATA_DIR");
        String webRootArg = System.getenv("DAWN_WEB_ROOT");

        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--port" -> {
                    if (i + 1 < args.length) port = Integer.parseInt(args[++i]);
                }
                case "--data-dir" -> {
                    if (i + 1 < args.length) dataDirArg = args[++i];
                }
                case "--web-root" -> {
                    if (i + 1 < args.length) webRootArg = args[++i];
                }
                default -> {
                    System.err.println("不明な引数: " + args[i]);
                    System.exit(2);
                }
            }
        }

        if (dataDirArg == null || dataDirArg.isBlank()) {
            System.err.println("ERROR: DAWN_DATA_DIR 環境変数または --data-dir 引数で保存先を指定してください。");
            System.exit(2);
        }

        Path webRoot = (webRootArg != null && !webRootArg.isBlank())
                ? Path.of(webRootArg)
                : Path.of("src", "main", "resources", "web");

        JournalStore store = new JournalStore(Path.of(dataDirArg));
        DawnHttpServer server = new DawnHttpServer(store, webRoot, port);
        server.start();
        System.out.println("Dawn started on http://127.0.0.1:" + server.port() + "/ (Java " + feature + ")");
    }
}
