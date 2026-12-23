# After School Project PoC DB・ER設計書 v0.1

作成日 2026-11-11

更新日 2026-11-20。API設計時の企画者回答と、通知のevent_key形式（2026-11-20のチーム決定）を反映。

更新日 2026-12-18。[#130](https://github.com/after-school-project/team-b/issues/130)の決定により、チャンネル（4.1節）と、通報対象・通知の種類の追加を反映。

更新日 2026-12-23。[#167](https://github.com/after-school-project/team-b/issues/167)の決定により、「パスワード変更が必要」の列、セッションのログイン方法、パスキーの表と、監査ログの操作種別を追加。いずれも未適用で、#169〜#171の追加マイグレーションで反映する。

更新日 2026-12-24。設定用リンクの表（password_setup_links）を追加し、credential_batch_idの追加を取りやめ（TECH-11。#170の追加マイグレーションで反映）。password_change_requiredは#169で適用済み。

## 1. 設計の前提

[技術決定書](./After_School_Project_PoC_技術構成・認証方式決定書_v0.1.md)に従い、Neon PostgreSQL・Drizzle ORM・pgを使用する。本書は論理テーブルと主要な列・制約・トランザクションの設計。認証テーブルは基盤構築で採用版から生成し、実際のマイグレーションで列名・型・既定値を照合する。[画面遷移](./After_School_Project_PoC_画面遷移・状態遷移設計書_v0.1.md)と[共通認可](./After_School_Project_PoC_共通認可条件表_v0.1.md)を取得・更新の契約とする。

基本所属はstudent／alumni／staff、管理権限は学校管理者・アプリ管理者の別属性。卒業予定は在校生の状態。学校管理者に関する制限を先に判定し、追加のアプリ管理権限で解除しない。

## 2. ID・時刻・更新番号

- Better Authの利用者IDは生成されるstringをそのままtextで参照する。アプリの利用者行も同じIDを主キーとする。
- その他のアプリレコードはUUIDを主キーとする。照合用にタイトルや表示名を識別子として使用しない。
- 瞬間を表す日時はtimestamptzで保存する。開催日の入力・表示・当日判定・翌日00:00の算出はAsia/Tokyoに統一する。
- 更新競合のある利用者・プロフィール・申請・案件・投稿本体に整数のversionを持たせる。画面が表示したversionを更新時に照合する。
- 本書の列名はsnake_case。外部キーの参照先IDの型を一致させ、必要なNOT NULL・CHECK・UNIQUE・外部キーをマイグレーションへ反映する。

## 3. 認証・所属・プロフィール

```mermaid
erDiagram
  AUTH_USER ||--o{ AUTH_SESSION : authenticates
  AUTH_USER ||--o{ AUTH_ACCOUNT : owns
  AUTH_USER ||--o{ AUTH_PASSKEY : registers
  AUTH_USER ||--o| COMMUNITY_USER : provisions
  COMMUNITY_USER ||--o| IDENTITY_RECORD : identifies
  COMMUNITY_USER ||--o| PASSWORD_SETUP_LINK : sets_password
  COMMUNITY_USER ||--o| PROFILE : has
  PROFILE ||--|{ PROFILE_REVISION : versions
  PROFILE ||--o{ PROFILE_REVIEW : requests
  PROFILE_REVISION ||--o{ PROFILE_REVIEW : reviews
  COMMUNITY_USER ||--o{ ACCOUNT_RESTRICTION : records
  COMMUNITY_USER ||--o{ MANAGER_ROLE_CHANGE : changes
  COMMUNITY_USER ||--o{ GRADUATION_CHANGE : graduates
```

| 論理テーブル | 主な列 | 制約・扱い |
|---|---|---|
| auth_user | id、name、email、email_verified、username等 | Better AuthのUserモデル。usernameの正規化・一意性を保証。PoCのemailは架空アドレス、email_verifiedはfalse。学校確認済みとは別管理 |
| auth_session | id、user_id、token、expires_at等 | Better AuthのSessionモデル。DB照会・8時間固定期限・Cookieキャッシュ無効。#171でlogin_method（password／passkey、nullable）を追加し、現在のパスワードを省略できるかの判定に使う。NULLはpasswordとして扱い、クライアントから指定できないようにする。ログインからの経過時間はcreated_atで判定する |
| auth_account | id、user_id、provider_id、account_id、password等 | Better AuthのAccountモデル。credentialパスワードはライブラリによるハッシュのみ。画面から発行・再発行した利用者には、本人が決めるまで、だれも知らない乱数のハッシュを設定する |
| auth_verification | id、identifier、value、expires_at等 | 採用版が要求するVerificationモデルを生成する。PoCでメール確認経路を公開しない。パスキーのチャレンジ（1回だけ・5分間有効）の保存にも使う |
| auth_passkey（#171で追加） | id、user_id FK、name、credential_id、public_key、counter、device_type、backed_up、transports、aaguid、created_at | passkeyプラグインのモデルを生成する。1人10件まで。credential_idは一意。公開鍵・認証器の識別情報を画面・APIへ返さない。画面・一括・コマンドの再発行で、対象者の行をすべて削除する |
| auth_rate_limit | id、key、count、last_request等 | DB保存する認証回数制限の生成モデル。期限処理を認証ライブラリの仕様に合わせる。ログインIDごとの失敗回数（15分に10回。TECH-08）も同じ表に、送信元IPと区別できるキーで保存する。キーにはログインIDをサーバーの秘密値で変換した値を使い、入力された文字列を残さない |
| community_users | user_id PK/FK、base_role、is_graduating、school_manager、app_manager、account_status、profile_state、eligibility_status、provisioning_status、password_change_required、version | account_statusはactive／suspended、profile_stateはpublic／hidden。発行完了かつ学校確認済みで利用可。password_change_required（#169で追加。boolean、NOT NULL、既定false）がtrueの間は、パスワード変更・利用状態の確認・ログアウトだけを許可する。trueにするのはコマンドによる発行・再発行だけで、既存の利用者と画面から発行した利用者はfalseとする。is_graduating=trueはstudentのみ。学校管理者はstaff。認可に関わる状態を同じ利用者行でロックする |
| password_setup_links（#170で追加） | user_id PK/FK、token_hash、batch_id nullable、expires_at、used_at nullable、created_at | 本人がパスワードを決めるための設定用リンク。1人1行とし、発行し直すと同じ行を上書きするため、前のリンクは使えなくなる。token_hashはトークンをサーバーの秘密値で変換した値で、トークンは保存しない。batch_idは画面からの発行・一括再発行のbatchIdで、利用者ごとの再発行ではNULL。expires_atは発行から7日後。使用した行は、再送と一括再発行の判定に使うため残す。コマンドの再発行では行を削除する |
| identity_records | user_id PK/FK、private_real_name、school_reference、verification_note | 本人確認用の非公開情報。学校管理者専用。メールはauth_userの値を参照し、架空アドレスを確認済み連絡先と表示しない |
| profiles | user_id PK/FK、current_revision_id、search_opt_in、version | 最新の保存済みプロフィール版を参照する。公開可否はcommunity_users.profile_stateで判定。検索掲載希望の初期値はfalse。本人フォームのversionで保存競合を検出 |
| profile_revisions | id、user_id FK、revision_no、display_name、department、entry_year、graduation_year、optional_values JSONB、field_visibility JSONB、created_at | UNIQUE(user_id, revision_no)。保存ごとに不変の版を作る。任意項目のキーと公開範囲を許可リストで検証。表示名の実名方針はOP-05に従い、PoCは架空表示名 |
| profile_reviews | id、user_id FK、revision_id FK、status、version、submitted_at、reviewer_id、decision_reason、decided_at | pending／approved／rejected。1人につきpendingは最大1件。非表示本人の再保存でpendingの審査対象版とversionを更新。過去の確定済み審査は保持 |
| account_restrictions | id、user_id FK、actor_id FK、action、public_reason、internal_reason、created_at | 停止・解除の理由を別保存し両方必須。本人にはpublic_reasonのみ。内部記録には操作権限を適用 |
| manager_role_changes | id、user_id FK、actor_id FK、before_app_manager、after_app_manager、created_at | 学校管理者がアプリ管理権限を付与・解除した履歴。学校管理者の追加・退任を扱うUIは設けない |
| graduation_changes | id、batch_id、user_id FK、actor_id FK、change_kind、before_role、after_role、before_graduating、after_graduating、created_at | change_kindはgraduation／correction。学校管理者による卒業一括変更と、在校生／卒業生・卒業予定状態の指定修正の履歴。対象の利用者ID・投稿・プロフィール版を作り直さない |

`profiles.current_revision_id`と`profile_reviews.revision_id`は、同じuser_idの版だけを指す複合外部キーで保証する。プロフィールの公開版は、profile_state=publicのときのcurrent_revision。hiddenのときも本人は最新の保存内容を取得できる。

認証コアとプラグインのモデルは公式のスキーマ生成に従う。表のauth接頭辞は論理名であり、物理名はアダプター設定と生成結果で対応付ける。[Better Authのデータモデル](https://better-auth.com/docs/concepts/database)

### プロフィールの項目別公開

企画者回答により、任意項目は項目ごとにmembers（承認済みの全利用者）／self（本人のみ）を選択する。任意項目の初期候補は `bio`（自己紹介）、`occupation`（職種）、`interests`（関心分野）。各値は文字列で、公開範囲の未設定はselfとして扱う。非公開項目を他人向け検索や再公開審査の取得データへ含めない。

本人のフォームから更新できるのはdisplay_nameと任意項目・公開範囲・掲載希望。所属・学科・年度・本人確認情報は学校側の投入データまたは学校専用処理で管理する。公開プロフィールの表示にはprofilesの現在版を使用し、認証ライブラリの汎用ユーザー名更新でプロフィール審査を迂回できないようにする。

検索条件は、掲載希望あり・profile_state=public・学校確認済み・発行完了・卒業生または卒業予定の在校生。閲覧者の停止判定と、掲載対象の公開条件を分けて扱う。

## 4. Q&Aと公開版・申請版

```mermaid
erDiagram
  COMMUNITY_USER ||--o{ QA_QUESTION : authors
  QA_CATEGORY ||--o{ QA_QUESTION : categorizes
  QA_QUESTION ||--o{ QA_RESPONSE : contains
  COMMUNITY_USER ||--o{ QA_RESPONSE : responds
  QA_RESPONSE o|--o{ QA_RESPONSE : replies
  COMMUNITY_USER ||--o{ NOTICE : authors
  NOTICE ||--|{ NOTICE_REVISION : versions
  NOTICE ||--o{ NOTICE_REQUEST : requests
  NOTICE_REVISION ||--o{ NOTICE_REQUEST : reviews
  COMMUNITY_USER ||--o{ EVENT : hosts
  EVENT ||--|{ EVENT_REVISION : versions
  EVENT ||--o{ EVENT_REQUEST : requests
  EVENT_REVISION ||--o{ EVENT_REQUEST : reviews
```

| 論理テーブル | 主な列 | 制約・扱い |
|---|---|---|
| qa_categories | id、code UNIQUE、name | 就職・キャリア、技術・学習、制作・プロジェクト、雑談の4件を初期投入 |
| qa_questions | id、author_id FK、category_id FK、title、body_markdown、resolution、forced_hidden_at、deleted_at、author_label、version、created_at、updated_at | resolutionはopen／resolved。本人削除後はタイトル・本文を公開取得しない。子を残すため本体IDを維持し、削除前に必要な証拠を別保全 |
| qa_responses | id、question_id FK、author_id FK、kind、parent_response_id FK nullable、body_markdown、forced_hidden_at、deleted_at、author_label、version、created_at、updated_at | kindはanswer／comment／reply。親レスポンスは同じquestion_id内。answerは親なし、replyは親必須。親の変更を許可せず循環を防ぐ |
| notices | id、author_id FK、origin_kind、public_revision_id nullable、first_published_at、forced_hidden_at、deleted_at、version、created_at、updated_at | origin_kindはschool／alumniを作成時に記録。削除は論理削除、復元不可。公開版への参照と公開・削除状態を分ける |
| notice_revisions | id、notice_id FK、revision_no、title、body、category_code、created_at | 不変の内容版。UNIQUE(notice_id, revision_no)。カテゴリー名称はOP-08、PoCの仮値を使用 |
| notice_requests | id、notice_id FK、revision_id FK、request_kind、status、submitted_at、reviewer_id FK nullable、decision_reason、decided_at、withdrawal_reason、version | request_kindはnew／edit、statusはpending／approved／rejected／withdrawn。お知らせのpending版は編集不可。再申請は新レコード |
| events | id、author_id FK、origin_kind、public_revision_id nullable、first_published_at、cancelled_at、cancellation_reason、forced_hidden_at、version、created_at、updated_at | origin_kindはstaff／student／alumniを作成時に記録。開催と強制非表示を別判定。主催者による削除なし |
| event_revisions | id、event_id FK、revision_no、title、description、starts_at、ends_at nullable、format、venue、participation_info、external_url nullable、created_at | formatはin_person／online／hybrid。終了指定時は開始より後。形式ごとの場所・参加方法はサーバーで必須検証 |
| event_requests | id、event_id FK、revision_id FK、request_kind、status、submitted_at、reviewer_id FK nullable、decision_reason、decided_at、withdrawal_reason、version | 同じ申請中の修正は新しい不変版へ差し替え、submitted_atを維持してversionを増やす。却下理由必須 |

各本体のpublic_revision_idと各申請のrevision_idは、その本体に属する版だけを指す複合外部キーで制約する。本体を未公開・公開版参照なしで作成し、版の作成後に参照を設定する順序で同じトランザクションに収める。

qa_responsesは `(parent_response_id, question_id)` を `(id, question_id)` に参照させる。本人削除では子を連鎖削除しない。削除済み本文は一般・本人・通常管理の取得から除外し、証拠取得の学校専用経路を使用する。公開状態の異なる親子はそれぞれの状態を確認し、非表示の親本文を残存スレッドに混入させない。

お知らせ・イベントの公開版は承認時にpublic_revision_idを切り替える。申請が却下・取り下げになっても旧公開版参照を変更しない。公開後編集の承認と強制非表示の解除を別操作とする。

### 開催状態の算出

保存する中止状態はcancelled_at。中止があれば開催中止、それ以外で有効な終了時刻以上なら開催終了、それ以外は開催予定。一般公開では公開版の日時を使い、編集申請だけで開催状態を変更しない。終了時刻は、ends_atまたは開始日の翌日00:00 JST。

公開本体の有効終了時刻に達したらpending編集申請を自動取り下げし、未承認の将来日時で開催を延長しない。新規未公開申請は申請版の日付を用いて要開催日修正を判定する。企画者回答により中止後の本文・日時を含む通常編集を拒否する。強制非表示・復元でcancelled_atとcancellation_reasonを変更しない。

## 4.1 チャンネル（2026-12-18追加）

```mermaid
erDiagram
  COMMUNITY_USER ||--o{ CHANNEL : creates
  CHANNEL ||--o{ CHANNEL_COMMENT : contains
  COMMUNITY_USER ||--o{ CHANNEL_COMMENT : writes
  CHANNEL ||--o{ CHANNEL_ALIAS : assigns
  COMMUNITY_USER ||--o{ CHANNEL_ALIAS : uses
```

| 論理テーブル | 主な列 | 制約・扱い |
|---|---|---|
| channels | id、builtin_code UNIQUE nullable、creator_id FK nullable、creator_anonymous、name、name_key、description nullable、last_commented_at nullable、forced_hidden_at、deleted_at、version、created_at、updated_at | builtin_codeは既定の4チャンネル（chat／articles／certifications／job_hunting）だけに設定し、creator_idはnull・creator_anonymous=false。それ以外はcreator_id必須。nameは前後空白を除いて1〜20文字・改行なし、descriptionは100文字以内。既定のチャンネルは非表示・削除しない（CHECKとサーバー判定） |
| channel_comments | id、channel_id FK、author_id FK、anonymous、body、forced_hidden_at、deleted_at、version、created_at | bodyは空白のみ不可・500文字以内のプレーンテキスト。編集・返信がないためupdated_atと親参照を持たない。本人削除・非表示は本文を残したまま状態で制御し、取得時に本文を返さない |
| channel_aliases | channel_id FK、user_id FK、alias、created_at | PRIMARY KEY(channel_id, user_id)、UNIQUE(channel_id, alias)、UNIQUE(user_id, alias)。aliasは英小文字の16進4桁。利用者がそのチャンネルで初めて匿名の記号を必要としたとき（匿名での作成、匿名のスイッチをオンにしたときの記号の確保、匿名の書き込み）に、暗号論的な乱数で生成する。同じチャンネルの他の人の記号、または同じ人の別のチャンネルの記号と重複したら生成し直す |

既定の4チャンネル（雑談・記事共有・資格関連・就活情報）は、Q&Aカテゴリーと同じくマイグレーションで投入する。名前の重複は、`name_key`（NFKC正規化・前後空白除去・英字の小文字化をした名前）について `deleted_at IS NULL` の部分UNIQUEで判定する設計判断とする。削除済みのチャンネルの名前は再利用でき、非表示中のチャンネルの名前は再利用できない。

匿名の記号は利用者IDや時刻から計算せず、乱数で作って保存する。利用者IDは公開プロフィールのURLなどで他の利用者にも見えるため、計算で作ると書き手を割り出せるからである。aliasesの行は匿名の書き込みがすべて削除されても残し、同じチャンネルで同じ人に同じ記号を使い続ける。行があることは匿名で書いたことを意味しない（送信前の確保だけの場合がある）。学校管理者による匿名の書き手の確認では、匿名で作成したチャンネル（creator_anonymous）か匿名のコメント（anonymous）が実際にある記号だけを対象にする。匿名の書き込み・チャンネルの実際の書き手は author_id・creator_id に保存し、一般利用者向けの取得では返さない。

一覧の並びは `COALESCE(last_commented_at, created_at)` の降順・ID降順。last_commented_atは書き込みと同じトランザクションで更新し、コメントの削除・非表示では戻さない。30日の区分は保存せず、取得時にDBの現在時刻で算出する。

チャンネルの本人削除は論理削除（deleted_at）とし、配下のコメントの状態は変えない。削除済みチャンネルのコメントは、親の状態によって一般・本人・通常管理のいずれの取得からも除外する。通報の対象になっている場合は、削除前に証拠を保全する（5節）。

コメントが削除済みかどうかは、コメント自身のdeleted_atか、親チャンネルのdeleted_atのどちらかが設定されているかで判定する。この判定を、一般・本人の取得だけでなく、通報案件の証拠のsourceDeleted、アプリ管理者向けの通報明細・対応メモの伏せ字、削除済み証拠を学校管理者だけに返す判定、削除に伴う引継ぎにも同じように使う。親チャンネルの削除後に、アプリ管理者がコメントの証拠や通報詳細を閲覧できないようにするためである。

コメントの書き込みでは、親チャンネルのversionも増やす。作成者がチャンネルを削除するときは、確認画面で表示したversionと照合し、確認の後に書き込みがあれば409として、件数を示し直してから削除させる。

## 5. 通報・証拠・通知・監査

```mermaid
erDiagram
  COMMUNITY_USER ||--o{ REPORT : reports
  REPORT_TARGET ||--o{ REPORT_CASE : groups
  REPORT_CASE ||--|{ REPORT : receives
  REPORT_CASE ||--o{ REPORT_ACTION : records
  REPORT_TARGET ||--o{ EVIDENCE_SNAPSHOT : preserves
  REPORT_CASE ||--o{ REPORT_CASE_EVIDENCE : links
  EVIDENCE_SNAPSHOT ||--o{ REPORT_CASE_EVIDENCE : attaches
  COMMUNITY_USER ||--o{ NOTIFICATION : receives
  COMMUNITY_USER ||--o{ AUDIT_LOG : performs
  COMMUNITY_USER ||--o{ OPERATION_RECEIPT : retries
```

| 論理テーブル | 主な列 | 制約・扱い |
|---|---|---|
| report_targets | id、kind、subject_user_id nullable FK、question_id nullable FK、response_id nullable FK、channel_id nullable FK、channel_comment_id nullable FK | kindはaccount／profile／question／response／channel／channel_comment（チャンネルの2種は2026-12-18追加）。種別に対応した参照を1つだけ設定。プロフィールとアカウントはkindとuser_idの組で識別。お知らせ・イベントを表す種別なし。既定のチャンネル本体は通報対象にしない（サーバー判定） |
| report_cases | id、target_id FK、status、priority、assignee_id nullable FK、handoff_pending、school_only、version、created_at、updated_at、closed_at nullable | statusはunhandled／in_progress／closed、priorityはunset／normal／high。原則担当1人。引継ぎ待ちのときだけ担当NULL。対象ごとの未終了案件は最大1件 |
| reports | id、case_id FK、reporter_id FK、reason_code、detail nullable、created_at | 6理由をCHECK、detailは500文字以内。otherは空白以外の詳細必須。送信後の本人編集・削除なし |
| report_actions | id、case_id FK、actor_id FK、action_type、before_state、after_state、note、created_at | 状態・優先度・担当・引継ぎ・措置の追記履歴。自動引継ぎにも契機を記録 |
| evidence_snapshots | id、target_id FK、source_revision、snapshot JSONB、captured_at | 通報対象の必要な表示内容を別保全。通報受領時と証拠に関係する更新・削除前に保存。本人確認情報を公開内容のスナップショットへ混ぜない。チャンネルは名前・説明・作成者の表示、コメントは本文・書き手の表示・チャンネルIDを保存し、匿名の場合は記号と実際の書き手の利用者IDを分けて保存する |
| report_case_evidence | case_id FK、evidence_id FK、PRIMARY KEY(case_id, evidence_id) | 同じ証拠と複数案件の関係を保持。関連する最後の案件の終了時刻から保存期限を算出 |
| notifications | id、recipient_id FK、kind、qa_question_id／qa_response_id／notice_request_id／event_request_id／profile_review_id／profile_user_id／channel_id／channel_comment_idの各nullable FK（チャンネルの2列は2026-12-18追加）、event_key、public_message、read_at nullable、created_at | kindに対応する対象参照を1つだけ設定。event_keyは `<kind>:<対象ID>:<契機ID>`（`<kind>` はこの表のkindの値、契機IDは回答・審査など通知のきっかけになったレコードのID）とし、同じ対象への再通知を区別する。この形式は#47の通知記録の共通処理から適用し、既存の開発用seedの2要素のキーも#47で共通処理に合わせて更新する。UNIQUE(recipient_id, event_key)。送信者ではなく受信者が既読更新。未読件数も最新の認可を適用 |
| audit_logs | id、actor_id nullable FK、system_action、action_type、target_type、target_id、before_state、after_state、public_reason、created_at | 操作と対象を記録。対象削除後も対象IDを保持するため、target_idは削除連鎖の対象にしない。秘密値・投稿本文・非公開本人確認情報をコピーしない。アカウントの操作は、発行 `account.issued`、再発行 `account.password_reset`、設定用リンクによる設定 `account.password_setup`、本人の変更 `account.password_changed`、パスキーの登録 `passkey.registered`・削除 `passkey.deleted` とし、対象は利用者とする。画面からの発行・再発行は操作者を記録し、API-US-07・09の操作は共通のbatchIdをafter_stateに付けて対象者ごとに1件とする。コマンドによる操作はシステム操作として記録する |
| operation_receipts | id、actor_id FK、request_key、request_hash、result_type、result_id、created_at | UNIQUE(actor_id, request_key)。同一キー・同一内容の再送は重複処理せず、結果参照を現在の権限で返す。異なる内容の同一キーは409相当。パスワードを含む入力は、request_hashをサーバーの秘密値を使うHMACで計算し、この表だけからパスワードを推測できないようにする。発行した設定用リンクは保存しない |

report_targetsは外部キーと種別・NULL条件を組み合わせて存在を保証する。利用者ID・質問ID・回答IDを根拠なく共通のtarget_id欄へ入れる実装は避ける。audit_logsの履歴上の対象IDと、通常取得で解決する外部キーを使い分ける。

証拠の保存期限は、同じtarget_idに関連する全案件の状態を含めて評価する。report_case_evidenceは案件画面からの証拠参照にも使用し、新規案件や削除前の保全時に必要な関連付けを追加する。

### 受領・担当・引継ぎ

通報受領と同時に、同一対象の未終了案件へ統合するか新規案件を作る。初期担当は発行済みの学校管理者を指定する設計判断。初期担当を得られない場合は、学校専用の引継ぎ待ちにして一時未割当とする。どちらの場合も通報自体を失わず、本人には受付完了だけを表示する。

アプリ管理者の管理機能喪失、削除済み証拠への移行、対象者のアプリ管理者化で必要な制限が発生したら、未対応・対応中の担当案件を同じトランザクションで引継ぎ待ちへ移す。案件の対応状態・過去履歴を維持する。school_onlyは一度trueになれば維持し、読取時にも現在の対象者権限を確認する。

対応済み案件は管理者の更新・再開を行わない。同じ対象への後続通報は未終了案件に統合し、なければ新しい案件を作る。引継ぎ待ちを学校管理者が完了させる場合は、実行者をassignee_idに設定し、handoff_pending=false・status=closed・closed_at・version・履歴・監査を同時に確定する。通常の担当再設定だけでは対応状態を変更しない。[API設計書の決定記録](./After_School_Project_PoC_API設計書_v0.1.md)に従う。

### 通知の生成

- Q&Aの新しい回答は質問者、コメント・返信は直接の親投稿者へ通知する。自己通知は送らない設計判断。
- お知らせ・イベントの審査依頼は審査可能な管理者へ、承認・却下は申請者へ通知する。自己審査依頼、取り下げ・終了・中止の追加一斉通知は生成しない。
- プロフィール再公開の結果は本人へ通知し、却下時は理由を含める。Q&A等の非表示理由通知は原要件に従う。
- チャンネル・コメントの管理者による非表示は、作成者・書き手へ理由を通知する（kindはchannel_hidden、channel_idまたはchannel_comment_idのどちらかを設定）。匿名の書き込みでも実際の書き手へ送る。チャンネルへの書き込み・作成・削除と、復元の通知は生成しない。
- 登録審査通知、お知らせ公開一斉通知、通報対応結果の本人通知、お知らせ・イベント強制非表示／復元の個別通知は生成しない。
- 通知には現在の権限で取得できない対象のタイトルや本文を残さず、表示時に必要な情報を再取得する。既読の保存と対象閲覧の権限を別々に確認する。

## 6. 主な制約・索引

| 対象 | 制約・索引 |
|---|---|
| パスキー | auth_passkeyのcredential_idのUNIQUE、user_idの索引。生成モデルにUNIQUEがなければ、追加マイグレーションで補う。1人10件の上限は、利用者行をロックして判定する |
| 発行・利用者 | username正規化後のUNIQUE。base_role・状態のCHECK、is_graduatingならstudent。auth_userとの一対一外部キー |
| 設定用リンク | password_setup_linksのuser_idが主キー、token_hashのUNIQUE。期限切れは行を消さず、取得時にexpires_atとDBの現在時刻で判定する |
| プロフィール版 | UNIQUE(user_id, revision_no)、UNIQUE(user_id, id)。profilesと審査は複合外部キーで本人の版だけ参照 |
| 再公開審査 | user_idについてstatus=pendingの部分UNIQUE |
| 新規・編集申請 | 本体IDごとにstatus=pendingの部分UNIQUE。申請の提出日時とIDによる審査順索引。未承認版を一般検索対象にしない |
| Q&Aの親子 | UNIQUE(id, question_id)、同一質問内の複合外部キー。自分自身を親にできないCHECK、親の変更をアプリで拒否 |
| 公開本体・版 | UNIQUE(本体ID, id)を版に設け、公開版参照と申請版参照に複合外部キーを設定 |
| イベント | ends_at IS NULLまたはends_at > starts_at。開始日が当日以降という実行時条件はサーバー判定 |
| 通報対象 | kindと対応する1本の外部キーの整合をCHECK。種別別の対象参照をUNIQUE |
| 通報案件 | target_idについてstatusが未対応／対応中の部分UNIQUE。handoff_pendingと担当NULLの組合せをCHECK |
| 一覧 | Q&Aのcategory_id・created_at・id、各公開一覧の日時・id、本人一覧のauthor_id・日時・id |
| 通知 | recipient_id・created_at・id、未読に絞ったrecipient_idの索引、recipient_id・event_keyのUNIQUE |
| チャンネル | builtin_codeのUNIQUE、`deleted_at IS NULL` のname_keyの部分UNIQUE、builtin_codeとcreator_id・creator_anonymousの組合せのCHECK、`COALESCE(last_commented_at, created_at)`・idの一覧索引 |
| チャンネルのコメント | channel_id・created_at・idの索引、author_idの索引。匿名の記号はUNIQUE(channel_id, alias)、UNIQUE(user_id, alias)とPRIMARY KEY(channel_id, user_id) |
| 外部キー | 所有者・受信者・申請者・担当者・親・本体参照に、取得条件に合う索引を設ける。複合索引は先頭列を確認して重複を避ける |

現在時刻や別行の状態に依存する条件をCHECKや部分索引へ埋め込まない。外部キー・一意制約で保証する条件と、トランザクション内で判定する条件を分ける。[PostgreSQLの制約](https://www.postgresql.org/docs/current/ddl-constraints.html)、[部分索引](https://www.postgresql.org/docs/current/indexes-partial.html)

## 7. トランザクションと期限

| 処理 | 同じトランザクションで確定する内容 |
|---|---|
| アカウントの発行 | 操作した学校管理者の資格とログインIDの重複の確認、認証アカウント・利用者・本人確認情報・プロフィール（初版）・設定用リンクの作成、対象者ごとの監査、再送キー。1回100人までを原子的に確定 |
| 画面からの再発行 | 操作者と対象者の利用者行のロック、資格・対象・versionの照合（一括ではversionの代わりに、リンクが未使用であることとbatch_idの一致）、だれも知らない乱数のハッシュへの更新、設定用リンクの上書き、password_change_requiredの解除、versionの更新、対象者の全セッションとパスキーの削除、監査、再送キー |
| 設定用リンクによるパスワードの設定 | 対象者の利用者行のロック、リンクが一致・未使用・期限内であることの確認、ハッシュの更新、used_atの設定、password_change_requiredの解除、全セッションの削除、監査、再送キー |
| 本人のパスワード変更 | 本人の利用者行のロック、照合したハッシュから変わっていないことの確認、ハッシュの更新、password_change_requiredの解除、操作中のもの以外のセッションの削除、監査、再送キー |
| パスキーの登録・削除 | 本人の利用者行のロック、資格と件数の確認、行の追加または削除、監査。登録をプラグインの処理と同じトランザクションにできるかは、#171の最初に確かめる |
| プロフィール保存 | 利用者・最新versionの照合、不変版作成、最新参照更新、非表示中ならpending審査の作成／対象版更新 |
| 再公開承認・却下 | 審査権限と表示したversion照合、申請確定、承認時のprofile_state更新、結果通知・監査 |
| 新規申請・再申請 | 本体・版・申請と受付順、通知、再送キー。通常の再申請で古い申請状態を上書きしない |
| 審査 | 所有者・状態・versionの照合、申請確定、必要な公開版参照切替、通知・監査。編集承認で強制非表示を変更しない |
| 本人削除・中止 | 確認・権限・期限の照合、論理削除／中止、pending編集の自動取り下げ、必要な証拠保全・引継ぎ、履歴 |
| アプリ管理機能喪失 | 管理権限・停止・プロフィール状態の変更、対象となる担当案件の引継ぎ、履歴・監査 |
| 通報受付 | 対象と通報資格の確認、案件の作成または統合、担当、通報本文、証拠と関連付け、再送キー |
| 案件完了 | 未終了・表示版・権限の確認、closed_at設定、引継ぎ待ちなら実行した学校管理者を担当に設定、引継ぎ待ち解除、版更新・履歴・監査 |
| 卒業区分変更 | 変更対象と変更前versionの照合、所属・卒業予定状態の更新、変更履歴・監査。PoCの一括操作は全対象を原子的に確定 |
| チャンネル作成 | 作成者の利用者行の確認、名前の重複判定、チャンネル作成、匿名なら記号の取得または生成、再送キー |
| 匿名の記号の確保 | 利用者行とチャンネル行のロック、書き込みの資格とチャンネルの公開状態の確認、記号の取得または生成、再送キー |
| チャンネルへの書き込み | 書き手の利用者行とチャンネル行のロック、チャンネルの公開状態の確認、匿名なら記号の取得または生成、コメント作成、last_commented_atとチャンネルのversionの更新、再送キー |
| チャンネル・コメントの本人削除 | 所有者・状態・versionの照合（チャンネルは削除確認で表示したversion）、deleted_atの設定、通報対象なら証拠保全と担当アプリ管理者の案件の引継ぎ（チャンネルの削除では配下のコメントの案件も含む）、履歴 |
| チャンネル・コメントの非表示・復元 | 管理者・書き手の利用者行のロック、権限とversionの照合、forced_hidden_atの更新、非表示なら理由通知、監査、案件からの措置なら対応履歴。削除ではないため、案件の引継ぎはしない（Q&Aの非表示と同じ） |

ロック順序・再送キー・競合時の扱いは共通認可条件表5節に従う。発行・再発行・パスワードの設定・変更では、ハッシュ計算をロックの前に済ませる。認証情報に関わる行は、利用者 → 設定用リンク → 認証情報の順にロックし、セッションの削除は認証情報の行をロックした後に行う。認証ライブラリのユーザー作成とアプリ側の発行準備が分かれる場合、community_users.provisioning_statusがreadyになるまでログイン後の利用を拒否する。

イベントの読み書き時に行う期限同期は、既存DBの日時に基づくシステム処理とする。利用者のGETに任意の更新内容を受け付ける機能を設けず、必要なロックを取得した後のDBの現在時刻で終了・自動取り下げを確定する。履歴にはシステム実行と終了を契機としたことを記録する。ロック待ちの前に取得した時刻だけで更新を許可しない。

| 保存対象 | 期限とPoCでの処理 |
|---|---|
| 削除済みお知らせ本体・版 | deleted_atから180日。期限到来後は本人・学校管理者・申請履歴経由を含め本文取得を拒否し、本人一覧から除外 |
| 通報案件・対応履歴 | closed_atから1年。対応済み案件は再開せず、終了日時を保持する |
| 削除対象の別保全証拠 | 関連案件がすべて終了してから、最後の終了時刻を基準に180日。未終了案件があれば消去期限を確定しない |
| 操作ログ | 操作から1年 |

通報案件・証拠・操作ログも、期限到来後は通常の取得から除外するPoC設計とする。定期消去は後続で実装し、その間の物理保存と閲覧期限を分ける。削除済みお知らせの本体期限で、別保全証拠・監査ログを連鎖消去しない。

アプリ用DBロールは必要なテーブルの読取・更新を許可し、履歴・証拠・監査を扱う共通サーバー処理で利用者別の認可を適用する。操作ログのUPDATE・DELETE権限はアプリ用ロールに与えない。auth_passkeyは、登録・ログイン時のカウンター更新・削除に使うため、SELECT・INSERT・UPDATE・DELETEを与える。チャンネルの3テーブルは論理削除のため、アプリ用ロールにはSELECT・INSERT・UPDATEを与え、DELETEを与えない設計とする。学校管理者による匿名の書き手の確認は、2026-12-12の決定により監査ログに記録しない（MVP要件OP-11）。マイグレーション・将来の期限消去は別の管理用ロールで行う。RLSを追加する場合も既存の共通認可を維持し、ポリシーと接続ロールをDB実装時に確認する。

## 8. 最初の実装と後続の詳細化

最初のマイグレーションは認証生成モデル、community_users、identity_records、profiles、profile_revisions、profile_reviewsを中心とする。Q&A・お知らせ・イベント・通報のテーブルは関係を本書で予約し、対応機能の着手前に列・索引・削除規則を補完する。既存モデルへ別の利用者IDを追加しない。

本書にあるER図はMermaid形式。実DBでの制約・ロック・マイグレーション・索引の成立と性能は基盤構築および各機能の実装で検証する。
