# piweb

[English](./README.md) | [简体中文](./README.zh-CN.md) | [繁體中文](./README.zh-TW.md) | 日本語 | [Русский](./README.ru.md)

[![npm version](https://img.shields.io/npm/v/@xintrace/piweb.svg)](https://www.npmjs.com/package/@xintrace/piweb)
[![npm downloads](https://img.shields.io/npm/dm/@xintrace/piweb.svg)](https://www.npmjs.com/package/@xintrace/piweb)
[![license](https://img.shields.io/npm/l/@xintrace/piweb.svg)](https://github.com/xintrace/piweb/blob/main/LICENSE)

[pi coding agent](https://github.com/badlogic/pi-mono) 向けの軽量・ライトテーマのローカル Web クライアントです。piweb は `~/.pi/agent/sessions` のセッション JSONL ファイルを直接読み込み、`pi --mode rpc` で pi と通信します。プロンプトの送信、ターンのステアリングや中断、モデルと思考レベルの切り替え、セッションと設定の管理に対応し、React 以外の UI フレームワーク依存はありません。

## スクリーンショット

> ここに表示されているセッション、ファイルパス、diff、provider、設定値はすべて**モックデータ**であり、説明用のものです。

![edit diff カードと Git diff パネルを含む piweb のメインワークスペース](https://xintrace.github.io/piweb/screenshots/chat-workspace.png)

左から右へ：プロジェクトごとにグループ化されたセッションサイドバー、リッチなメッセージ履歴（thinking ブロック、行単位の `edit` diff カード、`bash` ツールカード、Markdown テーブル、シンタックスハイライト付きコードブロック）、ブランチ／ブックマークナビゲーションとターンごとの編集ファイル要約、現在のセッションから fork した一時サイドチャットを並べて開けるメインウィンドウのタブバー、そしてワークスペースの Git diff・ファイル・ターミナルを備えた右側のコンテキストパネルによる3ペインレイアウトです。

## クイックスタート

Node.js >= 20.11 と、`PATH` に `pi` CLI がインストールされている必要があります。

npm からインストール（[`@xintrace/piweb`](https://www.npmjs.com/package/@xintrace/piweb)）：

```bash
npx @xintrace/piweb               # インストールせずに実行、http://127.0.0.1:30142 を開く
# または
npm install -g @xintrace/piweb
piweb
```

ローカルのチェックアウトから実行：

```bash
npm install
npm run build && npm start   # http://127.0.0.1:30142 を開く
```

開発モード（ターミナル2つ）：

```bash
npm run dev:api   # 30142 で API + RPC ブリッジ
npm run dev       # 30143 で Vite 開発サーバー、/api を 30142 にプロキシ
```

### デスクトップアプリ（macOS / Windows）

[GitHub Releases](https://github.com/xintrace/piweb/releases/latest) からダウンロード：

| プラットフォーム | ダウンロード | 要件 |
| --- | --- | --- |
| macOS (Apple silicon) | [piweb-macos-arm64.zip](https://github.com/xintrace/piweb/releases/latest/download/piweb-macos-arm64.zip) | macOS 13.5 以降 |
| macOS (Intel) | [piweb-macos-x64.zip](https://github.com/xintrace/piweb/releases/latest/download/piweb-macos-x64.zip) | macOS 13.5 以降 |
| Windows x64 | [piweb-windows-x64.zip](https://github.com/xintrace/piweb/releases/latest/download/piweb-windows-x64.zip) | Windows 10 / 11 |

デスクトップアプリは Node.js を同梱し、ネイティブウィンドウ（macOS は WKWebView、Windows は WebView2）で piweb を開きます。対象マシンに Node.js は不要で、`PATH` に `pi` CLI があれば動作します。

**macOS へのインストール**

1. アーキテクチャに合う zip をダウンロードして解凍し、`Pi Web.app` をアプリケーションフォルダへドラッグします。
2. 初回起動は Gatekeeper にブロックされます（アプリは公証されていません）。システム設定 → プライバシーとセキュリティ で「このまま開く」をクリックするか、アプリを右クリックして「開く」を選択します。
3. 以後はアプリケーションフォルダまたは Dock から起動します。サーバーログは `~/Library/Logs/PiWeb/server.log` にあります。

**Windows へのインストール**

1. `piweb-windows-x64.zip` をダウンロードし、固定フォルダに展開します（アーカイブ内から直接実行しないでください）。
2. `PiWeb.exe` をダブルクリックします。初回起動で SmartScreen が表示された場合は「詳細情報 → 実行」をクリックします。
3. Windows 10 / 11 x64、.NET Framework 4.8（Windows に同梱）、WebView2 Runtime（Windows 11 に同梱、ない場合は既定のブラウザを開くようフォールバック）、および `PATH` の `pi` CLI が必要です。

デスクトップアプリは自動更新に対応しています。新しいリリースがあるとコンポーザー下部のバージョン表示が知らせ、**Pi Web → Check for Updates…**（Windows は **Help → Check for Updates…**）で更新パネルを開けます。対応する zip をダウンロードし、SHA-256 を検証して、再起動時にアプリを置き換えます。リリースは `v*` タグを push すると生成され、`.github/workflows/release.yml` が各プラットフォームの zip と `latest.json` をビルドします。ユーザー向けのリリースノートは `CHANGELOG.md` の対応する `## vX.Y.Z` セクションから取得されます（ない場合はフィルタ済みの `feat`/`fix`/`perf` コミットにフォールバック）。

チェックアウトからローカルビルド：

```bash
npm run app:mac   # -> packaging/macos/out/piweb-macos-<arch>.zip
npm run app:win   # -> packaging/windows/out/piweb-windows-x64.zip（macOS/Linux からクロスビルド可能）
```

詳細は [`packaging/macos/README.md`](packaging/macos/README.md) と [`packaging/windows/README.md`](packaging/windows/README.md) を参照。

### CLI

グローバルインストール後は `piweb` コマンドを使用します：

```bash
piweb                    # http://127.0.0.1:30142 で起動
piweb --open             # 起動してブラウザを開く
piweb --port 30150       # 別のポートで起動
piweb status             # 実行中のサーバー一覧
piweb open               # 実行中のサーバーをブラウザで開く
piweb stop --port 30142  # 実行中のサーバーを停止（--all ですべて停止）
piweb update             # グローバルインストールを更新（--check で確認のみ）
piweb --version          # インストール済みバージョンを表示
piweb --help             # ヘルプを表示
```

| コマンド | 説明 |
| --- | --- |
| `piweb [start]` | サーバーを起動（既定） |
| `piweb status` | 実行中のサーバー一覧 |
| `piweb stop [--port N] [--all]` | 実行中のサーバーを停止 |
| `piweb open [--port N]` | 実行中のサーバーをブラウザで開く |
| `piweb update [--check]` | グローバルインストールを更新、または更新のみ確認 |
| `piweb version` | インストール済みバージョンを表示（`-v`、`--version`） |
| `piweb help` | ヘルプを表示（`-h`、`--help`） |

起動オプション：`-p, --port <port>`、`-H, --host <host>`、`--sessions <dir>`、`--open` / `--no-open`。

### 環境変数

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `PIWEB_PORT` | `30142` | HTTP リッスンポート |
| `PIWEB_HOST` | `127.0.0.1` | HTTP リッスンアドレス |
| `PIWEB_SESSIONS` | `~/.pi/agent/sessions` | セッション JSONL ファイルのルートディレクトリ |
| `PIWEB_PI_BIN` | `pi` | RPC ホスト起動に使う `pi` バイナリのパス |
| `PI_CODING_AGENT_DIR` | `~/.pi/agent` | Pi agent ディレクトリ（settings、models、MCP、agents、skills） |
| `PIWEB_TERMINAL_IDLE_MS` | `1800000`（30 分） | 最後のビューアが切断してから切り離された PTY を保つ時間 |

## 機能

### セッションとサイドバー

- **3ペインレイアウト**：左のセッションサイドバー（プロジェクトごとにグループ化、ドラッグで並び替え、グループ折りたたみ、幅は 180–560px で変更可能、`⌘B` で表示切替）/ 中央のメッセージストリーム（最大 1040px）/ 折りたたみ可能な右のコンテキストパネル。右上にリネーム、エクスポート、ファイルパネルのボタンがあります。
- **SSE によるライブ更新**：セッション一覧はリアルタイムに更新され、各セッション JSONL の現在のアクティブブランチ（`parentId` チェーンをたどる）を追従します。
- **ブランチブラウザとブックマーク**：pi の完全なセッションツリーを解析し（`label` エントリは折りたたみ）、複数ブランチがある場合はメインタブのタイトル横にブランチ切替ドロップダウンが表示されます（読み取り専用の履歴バッジ、現在のブランチへ戻る操作、リネーム項目付き）。非アクティブなブランチは読み取り専用の履歴ビューで開きますが、`fork` による**編集して再送信**は可能です。pi の `/label` ブックマークと、ローカルのセッション別ブックマーク（`localStorage`）に対応し、クリックで該当メッセージへスクロールしてハイライトします。
- **会話ナビゲーションのレールとフルアウトライン**：会話の右側に常設のシンプルな縦型レールを表示し、ユーザーメッセージ（青い点）とアシスタントのテキスト返信（灰色の点）のみをマークします（ツール呼び出しや thinking は無視）。ノードはレンダリング済みメッセージの位置に配置され（近すぎるノードはクラスタにまとめ）、スクロールに合わせて現在のノードがハイライトされます。ホバーまたはキーボードフォーカスで左側にアウトライン一覧（ロール、時刻、プレビュー）が展開します。一覧は**セッション全体のアウトライン**をカバーし（未レンダリングの古いメッセージも「未読み込み」として表示され、「以前のメッセージを読み込む」行も用意）、任意の項目をクリックすると履歴を展開／読み込んでスムーズにスクロールし、一時的にハイライトします。
- **コンテキストメニュー**：セッションを右クリックするかホバー時の `⋯` から、リネーム、HTML / Markdown / JSON エクスポート、新規セッションとして複製、アーカイブ／復元ができます。アーカイブでセッションファイルが削除されることはありません。
- **コマンドパレット**：`⌘K` / `Ctrl+K` でセッション検索やクイックアクション（新規セッション、設定を開く、サイドバー／パネル切替、コード折り返し切替）を実行できます。サイドバーの折りたたみ状態はリロード後も保持されます。
- **マルチセッションの状態と通知**：サイドバーのドットは実行中（青）、拡張機能の入力を待機中（アンバー）、完了したが未読（緑）を示し、未応答の拡張リクエストがある場合は `●` が付きます。バックグラウンド完了や未処理の拡張リクエストはアプリ内トーストとブラウザ通知をトリガーします（権限は初回送信時に要求、ページが非フォーカス時の完了も通知します）。

### メッセージングとツール

- **楽観的送信とストリーミング**：プロンプトはスレッド末尾に即座に表示されます（失敗時は自動ロールバックし、コンポーザーを復元）。アシスタントのテキスト／thinking デルタとツール実行の更新はリアルタイムにストリーミングされ、リロード時は既存メッセージを保持してちらつきを防ぎます。
- **スマートスクロール**：出力中は最下部に固定し、上へスクロールして履歴を読むと固定を解除して「最新へ戻る」ピルが表示されます。メッセージ送信時は常に最下部へスクロールします。
- **キューイングと中断**：`Enter` で送信（`Shift+Enter` で改行）、`Esc` または停止ボタンで中断、キュー方式（`steer` / `follow-up`）の切替、キュー内メッセージの確認・クリアが可能。ターン実行中はコンポーザーのプレースホルダーが現在のモードを明示します（`steer`：Enter で中断してステアリング、`follow-up`：Enter でキューに追加）。
- **モデル・思考・ディレクトリの操作**：モデルと思考レベルのメニューはコンポーザー左下から上方向にポップアップします。新規セッションのドラフトでは入力欄の上にディレクトリと Git ブランチのピッカーが表示されます（ドロップダウンフィルタ、手動パス入力は `localStorage` のお気に入りに保存、ローカルブランチまたは新規ブランチ作成——ブランチの checkout は最初のメッセージ前に実行され、競合時は安全に中止します）。
- **リッチなツールカード**：`edit` は行単位の diff（追加・削除・コンテキスト）、`write` はファイルプレビューを描画し、ヘッダに `+added −removed` の要約を表示します。実行中のツールはライブ更新され（`bash` は自動展開して出力を追従）、カードをクリックすると完全な出力を確認できます。
- **Markdown とコード**：見出し、リスト、テーブル、引用、ハイライト付きコードブロック（highlight.js のライトテーマ、必要時に読み込み）に対応し、言語ラベルとワンクリックコピーを備えます。コードブロックの自動折り返しは設定で切り替え可能。メッセージにホバーするとコピー、コンポーザーへの引用（`>` プレフィックス）、ブックマークができます。
- **pi の完全な履歴レンダリング**：アシスタントの `thinking` ブロック、`compaction` 区切り（展開可能な要約）、`branch_summary`、`context_edit` マーカー、`custom_message` 拡張メッセージ、ユーザー／ツールエントリ内のインライン画像を描画します。

### Fork・添付・コマンド

- **編集して再送信 / fork**：ユーザーメッセージにホバーすると**編集して再送信**（またはセッションメニューから複製）が表示されます。編集をクリックしても元のテキストがコンポーザーに入るだけで、現在のメッセージ表示は変わりません。送信時に `fork` で新しいブランチセッションを作成し、そのメッセージから再開します（元セッションは変更しません）。セッションの最初のユーザーメッセージを編集した場合（fork 点の前に何もない）、編集後メッセージの送信後に元セッションは自動削除され、サイドバーに重複セッションが残りません（削除に失敗した場合はアーカイブにフォールバックし、復元可能です）。
- **添付とマルチモーダル入力**：画像をコンポーザーにペースト／ドラッグ（サムネイルプレビュー、削除可能）、または紙クリップをクリック／任意のファイルをドラッグ。未送信の添付はセッションごとに保持され、セッションを切り替えても失われません。テキストファイルは `<file>` ブロックとしてインライン化され、画像は画像添付として送信され、その他のファイルは `~/.pi/agent/pi-station-uploads/` に保存されてパスが添付され、agent が読み取れます。
- **`@` ファイル参照**：`@` を入力するとプロジェクトのファイル補完が開きます（まず `git ls-files`、`.gitignore` を尊重し、非 Git リポジトリではディレクトリ走査にフォールバック）。矢印キー / Tab / Enter で選択できます。一致したテキストファイルは `<file name="...">` ブロックとして添付され（1ファイル 100 KB、合計 300 KB まで。バイナリやサイズ超過はリテラルの `@path` を保持）、送信後は展開可能なカードに折りたたまれます。
- **スラッシュコマンドと shell**：`/` メニューには `/compact`、`/clone`、`/export`、`/new`（pi RPC に対応）と、pi が返す RPC コマンドが含まれます。`!command` を入力すると pi の `bash` RPC で直接実行され（`Enter` で実行、`Esc` で中断）、出力はセッションに記録されます。
- **音声入力**：コンポーザーのマイクボタンをクリックして録音を開始します。**話すそばから認識テキストが表示**され、もう一度クリックすると停止して最終確定し、カーソル位置に挿入します。ローカルサーバーの `whisper-cli` / 常駐 `whisper-server`（whisper.cpp、オフライン認識で外部ネットワーク不要）を優先します：`brew install whisper-cpp` を実行し、`ggml-*.bin` モデルを `~/.cache/piweb/whisper/` にダウンロードしてください（`PIWEB_WHISPER_MODEL` / `PIWEB_WHISPER_CLI` / `PIWEB_WHISPER_SERVER` でパスを上書き可能）。サーバーが利用できない場合はブラウザの Web Speech API にフォールバックします。マイクの利用には HTTPS または localhost が必要です。

### コンテキストとセッションランタイム

- **コンテキストポップオーバー**：コンポーザー下の **Context XX%**（JSONL からローカルで即時計算）をクリックすると、トークンの入力／出力／キャッシュ／コスト統計を確認でき、任意のフォーカス指示付きで **Compact** を実行し、自動圧縮／自動リトライを切り替えられます。圧縮の進捗と結果は `compaction_start` / `compaction_end` でストリーミング表示されます。圧縮直後、次のアシスタント応答前（pi の RPC が `tokens: null` を返す間）は、有効なコンテキストの JSONL 推定値（圧縮要約 + `firstKeptEntryId` 以降の保持エントリ + その後のメッセージ）にフォールバックし、空やゼロは表示しません。
- **セッション別ランタイムメニュー**：**Runtime**（または設定の「現在のセッション」タブ）で、実行中のセッションのステアリング／フォローアップの配信モード、自動圧縮、自動リトライを RPC 経由で調整できます。`settings.json` には書き込まず、新しいセッションでは既定値に戻ります。自動リトライはスレッドに表示され、停止コントロールも提供します。
- **アイドルホストのリサイクル**：10 分間アイドルの RPC ホストは自動的にクリーンアップされます。

- **一時サイドチャットタブ**（メインウィンドウのタブバーの「+」、または `⌘K` の「新しいサイドチャット」）：現在のセッションから fork した読み取り専用の一時ブランチ（境界通知付きで現在の履歴を継承）。別ディレクトリに保存され、メインセッションを書き換えず、サイドバーにも表示されず、メインセッションのコンテキストにも影響しません。現在のセッションにまだ保存された履歴がない場合は空の一時セッションにフォールバックします。複数タブを同時に開け（各タブは独立した一時ブランチ、タブ切替中も実行継続）、ストリーミング応答、thinking の折りたたみ、ツールチップ、停止に対応します。タブを閉じるかメインセッションを切り替えると、対応する一時セッションがクリーンアップされます。

### コンテキストパネル（右サイドバー）

- 実際のプロジェクトディレクトリツリー、Git ステータス、Git diff を読み取り、ファイルビューアでコンテンツ／ファイル単位の diff を切り替えられ、「このターンで編集されたファイル」へのショートカットも提供します。
- セッションの作業ディレクトリで遅延起動する内蔵**ターミナル**（xterm.js + node-pty）：インタラクティブなログインシェル、リサイズ、再起動、クリアを備えます。
- **PTY の永続化と自動再接続**：ブラウザを閉じる、セッション／パネルタブを切り替える、リロードする、ネットワークやトンネルが切れる、のいずれでもシェルは**終了しません**。切り離された PTY は既定で 30 分間生存し（`PIWEB_TERMINAL_IDLE_MS`）、再接続時はターミナル ID で再アタッチし、`ready` 後に画面スナップショットを再生します（1s–15s の指数バックオフ）。ターミナル出力はそのまま復元されます。
- **明示的なライフサイクル**：`kill` でのみ PTY を破棄します。**Restart** は同じターミナルレコード上でシェルを再起動します（重複シェルを作りません）。リサイズは他の接続中ビューアにも通知され、終了したターミナルは 10 分後にクリーンアップされます。容量上限（アイドル 32 / 合計 64）で長時間稼働マシンの資源保護を行います。ターミナルは Radius トンネル経由でデバイス所有者は利用可能ですが、読み取り専用の視聴者は強制的にブロックされます。

### 設定と管理

サイドバーの**設定**ボタン、または `⌘,` / `Ctrl+,` から開きます。`/settings/<tab>` の直接 URL に対応し、スマートフォンでは全画面ページとして開きます。トップタブは **General / Models / Subagents / MCP / Skills / Plugins / Remote**（狭い画面では横スクロール）。

- **General タブ**：
  - **インターフェースグループ**：設定検索ボックス、サイドバー幅、新規セッションの既定ディレクトリ、お気に入りディレクトリ、コードブロックの自動折り返し、キーボードショートカット一覧（`localStorage`）。
  - **pi `settings.json` エディタ**：ユーザーレベルの `~/.pi/agent/settings.json` とプロジェクトレベルの `<cwd>/.pi/settings.json` スコープに対応し、`trust.json` による信頼状態の表示、ユーザー専用キーのプロジェクトスコープ制限を行います。グループはセッション、ツール、詳細設定。
  - 各フィールドは説明、ライブソース／有効値、変更インジケータドットを表示し、設定済みフィールドには継承／既定値へ戻す**クリア**があります。既定ツールは `+/-` チップの意味論を使用し、ドロップダウンは共通のフローティング `SettingSelect` を使用します。
  - **Diff 確認とバックアップ**：保存前にフィールド単位の diff（旧 → 新）をプレビューします。書き込みはアトミックで、未知キーと `$schema` を保持し、`.bak` バックアップを残し、`mtime` で外部変更を検出します。**バックアップを復元**は上書き前に差分をプレビューします。
  - **再起動プロンプト**：保存後、選択したスコープで RPC ホストを再起動するよう促します（実行中のセッションは二次確認が必要、ドラフトセッションのホストは対象外）。
- **管理パネル**は共通のツールバー + リスト + 詳細レイアウト（狭い画面では縦積み）を採用しています：
  - **Models**：provider とモデルを管理。`models.json` のカスタム provider と pi の `models-store.json` カタログキャッシュの組み込み provider（読み取り専用）をまとめて一覧し、コンテキストウィンドウ、最大出力、thinking／画像対応、料金、API キー状態を表示します。検証付き JSON 編集、`.bak`、`mtime` 競合検出に対応。モデルごとのスイッチがあり、全体および provider 単位で**すべて有効化 / すべて無効化**できます。無効化したモデルはモデルピッカーから非表示になりますが `models.json` は変更せず、状態は `pi-station-disabled-models.json` に保存されます。新規セッションのモデルと思考レベルは pi 自身の規則で決まり、コンポーザー下でいつでも切り替えられます。
  - **Subagents**：ユーザー（`~/.pi/agent/agents`）、プロジェクト（`.pi/agents`）、インストール済みパッケージの agent を集約し、ユーザー／プロジェクトの Markdown 定義を frontmatter の `name` / `description` 検証付きで作成・編集・削除できます。
  - **MCP**：ユーザーの `~/.pi/agent/mcp.json` とプロジェクトの `.pi/mcp.json` を読み書きします。追加（stdio/http）、有効化／無効化、ツール公開設定、削除、JSON 全体の編集に対応。
  - **Skills**：ユーザー（`~/.pi/agent/skills`、`~/.agents/skills`）、プロジェクト（`.pi/skills`）、パッケージのスキルを集約し、キーワードとソースでフィルタ、`SKILL.md` をプレビュー、ユーザー／プロジェクトのスキルを作成・編集・削除できます。
  - **Plugins**：`settings.json` の `packages`（npm / git / ローカルパッケージ、バージョン・インストール状態・リソース数付き、追加／削除）と `~/.pi/agent/extensions` のローカル拡張を管理します。
  - パネル下部に**更新**と**すべての RPC ホストを再起動**（ドラフトセッションはスキップ）があり、モデル / MCP / スキル / プラグインの変更を反映できます。

### リモートアクセスと Radius アカウント（任意）

![QR サインインと視聴共有がある piweb Remote 設定パネル](https://xintrace.github.io/piweb/screenshots/remote-panel.webp)

piweb は既定で**純ローカルモード**で動作します。`127.0.0.1:30142` にバインドし、クラウドに一切接続せず、ログインプロンプトも表示しません。Radius にオプトインするまで、ローカルのみのインストールと同じ動作をします。

- **アカウントフッターメニュー（サイドバー左下）**：
  - 未サインイン：**Settings** と `Not signed in` バッジを表示し、メニューに **Sign in to Radius** と通常の **Settings** があります。
  - サインイン済み：アバター、表示名、リモート状態（`Remote access enabled` / `Remote connecting…` / `Remote access off`）を表示し、メニューに **Settings (`⌘,`)**、**Remote & devices**（ライブ状態付き）、**Copy remote open link**（オンライン時に一度限りの許可リンクを生成してコピー）、**Copy my invite card**（名前と `usr_…` ID を含むテキストカードをコピーし、他者があなたを許可リストに追加できるようにします）、**Sign out of Radius**（ローカルセッションや pi 設定に影響せずローカルモードに戻る）があります。
- **Sign in to Radius**（**Settings → Remote**、`/settings/remote`）：ブラウザ OAuth（`127.0.0.1:1456` の PKCE ループバックコールバック、ポート 0 への自動フォールバック、成功ページは「Pi Web sign-in successful」）とデバイスコードサインイン（ユーザーコードと検証リンクを表示）に対応します。トークンはローカルの `<agentDir>/piweb-radius.json`（モード `0600`）に保存され、自動更新され、ブラウザには送信されません。表示名は Radius 組織メンバー記録から取得し（失敗時はプリンシパル ID にフォールバック）。
- **このマシンへのリモートアクセスを有効化**：**Remote access to this machine** をオンにすると、piweb は Radius のリレーへアウトバウンドの `wss://` ホストトンネルを開きます（`pi-server.host.v6` プロトコル、HTTP credit フロー制御、20s ハートビート / 60s 活性タイムアウト、バックオフ再接続、`replace=1` 処理）。パブリック IP やポート転送は不要です。**Online** になると、パブリックオリジン `https://<id>.rdtun.com` がコピー／開くボタン付きで表示されます。トンネルからのリクエストは `Host` / `Origin` がループバックに書き換えられ（piweb の Origin チェックは維持）、外部 Cookie は除去されます（厳格に検証された `piweb_watch` を除く）。また、プロセスごとにランダム生成されるシークレットヘッダーで認証されます。

#### デバイスの3つの入り方と権限境界

1. **自分のスマートフォン／別のコンピューター（ターミナルを含むフルコントロール）**：
   - **Settings → Remote → My device sign-in via QR code (with terminal, for your devices only)** で **Show sign-in QR code / link** をクリックします。QR には Radius の `/open` 許可 URL が入り、公式の許可 URL は約 60 秒で失効するため、**40 秒ごとに自動更新**されます。
   - スマートフォンの**標準カメラ**でスキャンします（WeChat の内蔵ブラウザは `Partitioned` Cookie の扱いが不安定なので避けてください）。許可 URL を開くと、Radius の 12 時間有効な `__Host-pi_cortex` Cookie（`HttpOnly; Secure; SameSite=None; Partitioned`）が設定されます。
   - **セキュリティ警告**：この方法でサインインしたデバイスは**オーナー本人（あなた）**となり、ターミナルを含むフルアクセスを持ちます。**必ず自分のデバイスでのみスキャン**してください。有効な Radius ログイン Cookie がない状態で裸の `https://…rdtun.com` URL を開くと、ゲートウェイで `401` になります。
2. **読み取り専用の視聴リンク — `Share with others (read-only watch)`（友人向け）**：
   - セッション、有効期限（**1h / 24h / 3d / 7d**）、URL ベース（**Radius public URL** または **Local / LAN address**）を選択し、**Generate & copy watch link** をクリックします。受け取った側は `/watch/<token>` を開き、専用のミニマルページ（メインの `App` をマウントせず、`Referrer-Policy: no-referrer`）で会話のテキスト、thinking、ツールの進捗をライブで見られますが、**プロンプト送信、ステアリング、設定変更、他セッションの閲覧、ターミナル操作はできません**。
   - **サーバー側の強力なサンドボックス**：視聴資格情報を含むリクエスト（`piweb_watch` Cookie——`Path=/api/watch` に限定され、同じオリジンのオーナーのタブに干渉しません——または `x-piweb-watch` ヘッダー、`?ticket=`）は `/api/watch/*` のみに到達できます。その他の `/api/*` はすべて `403 WATCH_ONLY` を返し、ターミナル WebSocket も拒否します。視聴 Cookie を手動で付けたリクエストでも脱出できません。セッションファイルは常にサーバー側のリンク記録から取得され、クライアントパラメータでは指定できません。
   - **トークンとチケット認証**：生のリンクトークンは `<agentDir>/piweb-watch-links.json` に SHA-256 ハッシュとしてのみ保存されます（アトミック書き込み、`0600`）。サーバー再起動後もリンクは有効です。リンクを引き換えた後、ページは明示的なセッションチケット（ヘッダー + SSE の `ticket` クエリ）で通信するため、Cookie を剥がすトンネル経由でもストリーミングが機能します。
   - **ライブ視聴者数と即時失効**：共有カードは 2 秒ごとに更新され、`● N watching`（アクティブな SSE ビューア数）を表示します。リンクを失効させると、そのセッションと接続中のビューアへ即座に反映され、ページは共有が失効したと表示します。
   - **Radius 招待リンク（既定、視聴者のアカウント不要）**：Radius にサインインしリモートアクセスがオンラインのとき、共有パネルは Radius ハンドシェイクで返された招待 URL（`https://radius.earendil.com/j/<handle>/<token>`）からリンクを生成します。受け取った側は「Sign in with Radius」でサインインするか、「Continue without an account」で**アカウントなし**にすぐ視聴できます。どちらも事前に許可リストへ追加する必要はありません。アカウントなしの視聴者は Radius の admission（guest 身份）として入り、サーバーは各 admission を視聴リンクに紐付け、`PUT /v1/servers/:id/access` で報告します。リンクの失効や期限切れで admission は削除され、接続が閉じます。非オーナーのプリンシパルは piweb 自身が読み取り専用サンドボックスに強制します。
   - **Radius パブリック直接 URL（レガシーゲートウェイのフォールバック）**：ハンドシェイクが招待 URL を返さない場合は `https://<id>.rdtun.com/watch/<token>` にフォールバックし、Radius ゲートウェイの許可リストで保護されます。カード下部の折りたたみ **People allowed through public gateway (allowlist)** で友人の Radius ユーザー ID（`usr_…`）を追加するか、**組織メンバー**から選択してください（そうしないと拒否ページでブロックされます）。許可リストは Radius に報告され、トンネルチャネルごとにもローカルで強制されます。メンバーを外すとそのアクティブチャネルは即座に閉じます。
   - **Local / LAN address**：Radius アカウントなしでも動作します。到達可能なネットワーク内のデバイスにのみ届きます。LAN に公開するには `-H 0.0.0.0`（または `PIWEB_HOST=0.0.0.0`）で起動し、`http://<your-LAN-IP>:30142/watch/...` を共有してください。
3. **他人のコンピューターを操作 — `Devices shared with me (outgoing)`**：
   - Radius アカウントに共有されたマシン一覧（`GET /v1/pi/servers?kind=pi`）を表示し、自分のデバイスと共有されたデバイスを区別します。**Connect** をクリックすると Radius に `/open` 許可 URL を要求して新しいタブで開きます（信頼できるターゲットのみ：`https:`、ループバックの `http:`、現在のオリジン、`*.rdtun.com`、`radius.earendil.com`）。セッション、ファイル、ターミナルはすべて**相手のマシン**で実行され、自分の Remote スイッチはオンにする必要はありません。

- Radius とターミナル関連の環境変数：`PIWEB_RADIUS_GATEWAY`（既定 `https://radius.pi.dev`）、`PIWEB_RADIUS_SHELL`（公式 shell エントリ URL）、`PIWEB_RADIUS_BRIDGE`（既定 `pi-host`、空文字にすると `bridge` クエリパラメータを省略）、`PIWEB_RADIUS_PRODUCT`（既定 `pi-roam`）、`PIWEB_TERMINAL_IDLE_MS`（既定 `1800000`）。Radius Roaming は alpha サービスであり、ホストプロトコルは今後変更される可能性があります。

### パフォーマンスとランタイムの堅牢化

- 設定、ターミナル、ファイルビューア、シンタックスハイライトなどの重い UI はコード分割され、必要時に読み込まれます。
- クライアントが対応していれば JSON と静的レスポンスは gzip 圧縮されます。セッション詳細レスポンスは `ETag` を持ち `304 Not Modified` に応答し、セッション画像は不変キャッシュされます。
- セッション解析キャッシュは総バイト数で上限を設け、セッション一覧は並行計算されます。
- すべての `/api/*` リクエストとターミナル WebSocket は `Origin`/`Host` を検証し（ループバックまたは同一オリジンのみ許可）、JSON エンドポイントは `application/json` を要求します。不正な URL エンコードはサーバーをクラッシュさせず `400` を返します。レンダリングエラーは ErrorBoundary で隔離されます。

### 拡張 UI ブリッジ

pi 拡張機能の fire-and-forget UI メソッドをインライン処理します：`notify` → トースト、`setStatus` → ステータスバー、`setWidget` → テキストブロック、`setTitle` → タイトル、`set_editor_text` → コンポーザーへのプリフィル。インタラクティブな `confirm` / `select` / `input` / `editor` リクエストはコンポーザー上にインライン表示され、サーバーが再生するためリロードをまたいでセッションごとに保持され、サイドバーにアンバーの待機ドットとして表示されます。

## プロジェクト構造

```text
server.mjs               純粋な Node HTTP サーバー：ルーティング、セキュリティチェック、RPC ホスト、SSE、静的配信
server/
  session-shapes.mjs     セッション JSONL → 要約 / 詳細 / コンテキストトークンの形
  terminal.mjs           PTY ハブ：作成、アタッチ/スナップショット再生、キープアライブ TTL、再起動、終了
  watch-share.mjs        読み取り専用視聴リンク（ハッシュ保存、引き換え、チケット、SSE ビューア数）
  radius-oauth.mjs       Radius OAuth PKCE + デバイスコードフローとトークン更新
  radius-remote.mjs      Radius セッション、アクセス許可リスト、HostLink ライフサイクル、/api/remote API
  relay/                 Node 向けに適合した公式 v6 リレークライアント：プロトコル、HostLink、HTTP/WS チャネル、ヘッダー
src/
  App.tsx                レイアウトとアプリ状態
  main.tsx               ルーター入口：/settings/<tab> vs 単独 /watch/<token> vs メイン App
  api.ts                 fetch / SSE フックと RPC ラッパー
  messages.ts            セッションエントリ → UI メッセージモデル
  outline.ts             セッションアウトラインとナビゲーションレールのクラスタリング
  types.ts               データ型
  i18n.ts, i18n-core.ts   ロケール状態 + 純粋な i18n コア（言語タグ、検索、サーバーエラー）
  i18n-en.ts, i18n-zh-tw.ts, i18n-ja.ts, i18n-ru.ts  翻訳辞書（zh-TW / en / ja / ru）
  styles.css             すべてのスタイル（CSS/UI フレームワーク不使用）
  hooks/
    useRemote.ts         共有 Radius リモート状態ストア（useSyncExternalStore + 単一 SSE）
  components/
    Sidebar.tsx          プロジェクトごとのセッションサイドバー
    AccountFooter.tsx    左下のアカウント / Radius メニュー
    ChatThread.tsx       メッセージストリーム、ツールカード、ブックマークバー、アウトラインレール
    SessionBranchMenu.tsx メインセッションタイトル横のブランチ切替ドロップダウン
    Composer.tsx         プロンプトエディタ、添付、@ メンション、/ と ! コマンド
    ContextMeter.tsx     コンテキスト使用量ポップオーバーと圧縮制御
    ContextPanel.tsx     右側のファイル / Diff / ターミナルパネル
    SideTabSessions.tsx  メインウィンドウのタブバー内の複数タブサイドチャット
    SideChat.tsx         単一のサイドチャットタブ（現在のセッションの一時ブランチ）
    TerminalPane.tsx      内蔵 xterm.js + node-pty ターミナル（再接続とスナップショット復元）
    FileViewer.tsx        ファイル内容と単一ファイル diff ビューア
    SettingsDialog.tsx    統合設定・管理ダイアログ
    RemoteSettings.tsx    Settings → Remote カード（アカウント、トンネル/QR、視聴共有、デバイス）
    WatchPage.tsx         単独の読み取り専用視聴ページ（/watch/<token>）
    ManagePanels.tsx      Model / Subagent / MCP / Skill / Plugin パネル
    SessionRuntimeMenu.tsx セッション別 RPC ランタイム制御
    CommandPalette.tsx    ⌘K コマンドパレット
    ErrorBoundary.tsx     レンダリングエラー隔離
  export.ts               Markdown / JSON セッションエクスポートヘルパー
test/                     Node テストランナーのテスト（メッセージ、セキュリティ/ETag、ターミナル永続化、視聴サンドボックス、リレー/OAuth）
```

## 開発

```bash
npm run dev        # Vite 開発サーバー（/api を 30142 にプロキシ）
npm run dev:api    # Node API サーバー
npm run typecheck  # tsc --noEmit
npm run lint       # Biome lint
npm run test       # Node テストランナー（TS ストリップのため Node 22.6+ が必要）
npm run build      # 本番ビルド
```

## 既知の制限

- **セッションファイルの共有**：現在別の pi プロセス（ローカル TUI や pi-web インスタンスなど）が使用中のセッションにメッセージを送らないでください。piweb の RPC ホストはそれぞれ別の `pi` プロセスであり、同じセッション JSONL ファイルに書き込みます。
- **ターミナルアクセス**：内蔵ターミナルは piweb が動作するマシン上のローカル PTY を使用し、既定で `$SHELL`（macOS では `/bin/zsh`）をログインシェルとします。ローカルではループバック（`127.0.0.1`）に制限されます。Radius パブリックトンネル経由ではオーナー本人（またはオーナーの QR コードでサインインしたデバイス）だけがターミナルを利用でき、非オーナーのトンネルプリンシパルと視聴リンクはサーバーが常に拒否します。アイドルの切り離されたシェルは `PIWEB_TERMINAL_IDLE_MS` 後に終了します。
- **複数ウィンドウでの閲覧**：同じライブセッションを別のタブやウィンドウで開き、切り戻すと、サーバーの `liveTurn` キャッシュからストリーミングテキストと thinking のスナップショットが復元されます。
- **言語**：UI 文字列は簡体字中国語をキーとし、繁体字中国語、英語、日本語、ロシア語の辞書を持ちます。インターフェースは既定でブラウザの言語に従い（zh-CN / zh-TW / en / ja / ru、それ以外は簡体字中国語にフォールバック）、設定で切り替えられ、選択はブラウザごとに保存されます。
