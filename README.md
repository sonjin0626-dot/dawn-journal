# Dawn（夜明けのジャーナルアプリ）

**Dawn（ドーン）** は、強い刺激や管理の煩わしさから離れ、落ち着いた景色と音の中でそのまま思考を書き出せる **ローカル完結型ジャーナリングアプリ** です。

演出や言い回しは「夜明け」をモチーフにしていますが、朝専用ではなく、昼でも夜でも好きなタイミングで使えるシンプルなジャーナリングツールとして設計しています（1 日複数回の記録・時間帯に合わせた明るさや色味の調整に対応）。

---

## 画面イメージ

### 執筆画面（段落固定フェード・朝焼け進行）
![Dawn 執筆画面](docs/graduation/screenshots/dawn-writing.png)

### 書き始めのきっかけ・感情ラベリング
![Dawn きっかけ・気分ドロワー](docs/graduation/screenshots/dawn-prompts.png)

### 完了画面（内省ミラー・3 択ミニマル構成）
![Dawn 完了画面](docs/graduation/screenshots/dawn-completed.png)

---

## 主な特徴

1. **書き直しを防いで前に進めやすくする UI**
   - 確定した過去段落を上部へ固定してフェードさせる「段落固定モード（既定）」と「全文編集モード」を切替可能。
   - 11 カテゴリ・105 種類の書き始めヒント、12 語の感情ラベリング、前回の結び引用、過度なバックスペース時の推敲ブレーキを、本文を汚さない形で搭載。
2. **強い刺激ではなく「心地よい満足感」で続けられる演出と音**
   - 連続日数バッジ（ストリーク）や通知を意図的に排除し、注意回復理論と報酬系における静かな充足感（オピオイド的な満足感）を参考に設計。
   - 文字数に応じて 4 段階（夜明け前 → 朝焼け → 黄金の朝 → 晴れ渡る朝）へ漸近変化する油彩背景、湖面の波紋・小鳥（36 コマ）・マス（3 コマ）のアニメーション、外部依存ゼロの Web Audio 加算合成打鍵音、Public Domain 実録自然音が連動。
3. **ローカル主権と壊れないデータ保全**
   - Java 21 標準機能のみで動作するローカル HTTP サーバー（`127.0.0.1` 限定・起動ごとのランダムトークン検証）を構築。
   - 一時ファイル出力＋SHA-256 整合性検証＋アトミック置換、楽観ロック・要求冪等性・外部編集検知・破損下書きの自動隔離を実装。
   - 完了記録は日時・感情ラベル等のメタデータ付き **UTF-8 Markdown（YAML frontmatter）** としてローカルへ保存され、Obsidian や外部ツール・AI へ自分の判断で連携可能。

---

## 動作環境・起動方法

### 動作要件
- Windows 10 / 11
- **Java 21**（外部 JAR・npm パッケージ・インターネット接続は不要）
- モダン Web ブラウザ（Edge / Chrome 等）

> **Java 21 の自動検出について**
> 起動・テスト用スクリプト（`scripts/*.ps1`）は、`DAWN_JDK_HOME` → `JAVA_HOME` → `PATH` → 標準 JDK フォルダの順で Java 21 を自動検出します（通常は環境変数の設定なしでそのまま実行できます）。任意の JDK 21 を明示指定したい場合のみ `$env:DAWN_JDK_HOME = "C:\Path\To\jdk-21"` を設定してください。

### ワンクリック起動（推奨）
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\launch-dawn.ps1 -DataDir "$env:USERPROFILE\Documents\Dawn"
```
- `-DataDir` を省略した場合は `%LOCALAPPDATA%\DawnDevData` が既定保存先になります。
- すでに Dawn が起動中の場合は既存サーバー（ポート `8080`〜`8099`）を再利用してブラウザを開きます。

### 開発試用モード（一時フォルダへ保存）
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-dev.ps1
```

### 自動テストの実行（全 8 ケース）
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\run-tests.ps1
```

> **GitHub Pages について**
> 本アプリは Java 21 のローカル HTTP サーバーと通信してファイルの安全な保存・復元を行う構成のため、静的ホスティング専用の GitHub Pages では動作しません。ソースコード・設計ドキュメント一式およびローカル起動手順をもって提出成果物としています。

---

## 制作ドキュメント一覧（開発工程順）

本リポジトリの `docs/graduation/` に、企画から設計までの全 7 文書を時系列で格納しています。

| # | ドキュメント | 内容 |
|---|---|---|
| 01 | [企画提案書](docs/graduation/01_企画提案書.md) | 企画背景・課題・心理学/認知科学/報酬系の根拠・機能概要・技術方針 |
| 02 | [マーケットリサーチ](docs/graduation/02_マーケットリサーチ.md) | 既存日記・PKM ツールとの 6 軸比較・ポジショニングマップ・差別化戦略 |
| 03 | [ペルソナシート](docs/graduation/03_ペルソナシート.md) | 想定ユーザー 2 名の行動パターン・課題・ニーズと優先要件 |
| 04 | [要件定義書](docs/graduation/04_要件定義書.md) | 機能要件（FR-01〜18）・非機能要件（NFR-01〜08）・スコープ外定義 |
| 05 | [仕様書](docs/graduation/05_仕様書.md) | 起動仕様・画面遷移図（サイトマップ代替）・REST API・データ契約・設定 19 項目 |
| 06 | [デザインガイドライン](docs/graduation/06_デザインガイドライン.md) | 4 段階朝焼けカラーパレット・タイポグラフィ 4 書体・余白・UI 原則・動き軽減・音響指針 |
| 07 | [設計書](docs/graduation/07_設計書.md) | 全体アーキテクチャ・Java 21 バックエンド／フロントエンド詳細設計・セキュリティ・自動テスト・トレーサビリティ表 |

---

## 主なディレクトリ構成

```text
.
├── README.md
├── docs/
│   └── graduation/              # 提出用ドキュメント一式（01〜07）
├── scripts/
│   ├── launch-dawn.ps1          # ローカル起動ランチャー
│   ├── start-dev.ps1            # 開発試用起動スクリプト
│   └── run-tests.ps1            # 自動テスト実行スクリプト
└── src/
    ├── main/
    │   ├── java/dawn/           # Java 21 バックエンド（5 クラス・外部依存ゼロ）
    │   └── resources/web/       # HTML / CSS / JS・油彩/スプライト画像・自然音 WAV
    └── test/
        └── java/dawn/           # 単体・結合自動テスト（DawnSelfTest.java）
```

## 音源ライセンス
同梱している自然音 WAV ファイル（`src/main/resources/web/assets/audio/`）はすべて Wikimedia Commons の Public Domain（PD / CC0）音源を使用しています。出典の詳細は `src/main/resources/web/assets/audio/LICENSE.txt` を参照してください。
