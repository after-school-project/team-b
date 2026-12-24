# team-b

After School Project のローカル開発環境です。

## 起動

Docker Desktop を起動して、リポジトリのルートで実行します。Node.js 24 と PostgreSQL 17 は Compose が起動します。

```sh
docker compose up --build --watch
```

[http://localhost:3000](http://localhost:3000) で `web/` の Next.js アプリを開けます。
PostgreSQL の準備ができると、アプリコンテナが Drizzle マイグレーションと seed を実行してから起動します。
`web/src` の変更は Compose Watch で同期されます。依存関係、マイグレーション、初期化スクリプトの変更時は再ビルドされます。
ポートを変更する場合は、`.env.example` を `.env` にコピーして `APP_PORT` を変更してください。

## 開発用データ

マイグレーションは[DB・ER設計書](./docs/After_School_Project_PoC_DB・ER設計書_v0.1.md)のテーブルを作成します。既存の開発DBにも次回の起動時に追加分が適用されます。
seed は架空アカウント10件、Q&Aカテゴリ4件に加え、プロフィール、Q&Aの質問とスレッド、お知らせとイベントの公開版・申請、通報・証拠、通知、監査などのサンプルを投入します。
認証セッションや認証の回数制限などのテーブルには、開発中の操作に応じてデータが入ります。

| ログインID | 状態 |
|---|---|
| `poc_s001` / `poc_s002` | 在校生 / 卒業予定の在校生 |
| `poc_a001` / `poc_staff` | 卒業生 / 学校職員 |
| `poc_school` | 学校管理者 |
| `poc_s_mgr` / `poc_a_mgr` / `poc_staff_mgr` | 在校生・卒業生・学校職員のアプリ管理者 |
| `poc_hidden` / `poc_suspended` | プロフィール再公開審査待ち / アカウント停止中 |

開発用パスワードは初回に個別生成されます。アカウントとパスワードの一覧は、起動後に自分のローカル環境で確認できます。

```sh
docker compose exec app cat .seed/accounts.json
```

PostgreSQL のデータと開発用パスワードは名前付きボリュームに保存されます。通常の再起動では既存アカウント・権限・パスワードが維持されます。
[http://localhost:3000/login](http://localhost:3000/login) から上記のアカウントでログインできます。新しいアカウントは、`poc_school` の「ユーザー管理」→「アカウントを発行」から追加できます。
パスワードは、画面共有・チャット・Issue・PRなどに載せないでください。

## デモ

ロールごとに主要機能を通しで操作する手順、テスト結果の参照先、PoCで実装していないものの一覧は[デモ手順](./docs/development/demo.md)を参照してください。

## 停止と確認

```sh
docker compose logs app
docker compose exec app npm run lint
docker compose exec app npm run typecheck
docker compose down
```

通常の停止・再起動ではデータと開発用パスワードを保持します。ローカルDBを明示的に初期状態へ戻す場合は、起動中の環境で次を実行します。手動追加データを消去し、マイグレーション・権限設定・主要サンプルデータを再作成します。開発用パスワードは保持します。

```sh
docker compose exec app npm run db:reset
```

リセットは開発Composeの `team_b_dev` 専用です。PoC・本番相当の接続先では実行できません。通常の停止で `--volumes` は付けません。共通DBクライアント、管理用接続、Neonの専用ロール設定、テストとリセットの詳細は [DB接続・権限・ローカル初期化](./docs/development/database.md) を参照してください。

## 開発ガイド・設計資料

PR・mainの品質チェック、既存Vercel・Neon環境、公開時の接続検証と設定手順は[品質チェックとPoC公開環境](./docs/development/quality-and-poc.md)を参照してください。

Issue・PRの作成、ブランチ、コミット、レビュー・マージのルールは[開発・コントリビューションガイド](./CONTRIBUTING.md)を参照してください。

設計資料と詳細ガイドは[ドキュメント案内](./docs/readme.md)にまとまっています。
