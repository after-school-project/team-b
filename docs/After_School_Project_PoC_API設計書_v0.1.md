# After School Project PoC API設計書 v0.1

作成日 2026-11-12

更新日 2026-12-18。[#130](https://github.com/after-school-project/team-b/issues/130)の決定により、チャンネルのAPI（19節）と、通報対象・通知の種類・画面対応の追加を反映。

更新日 2026-12-23。[#167](https://github.com/after-school-project/team-b/issues/167)の決定により、アカウント発行・再発行、パスワード変更、パスキーのAPI（20節）と、利用状態「パスワード変更が必要」を追加。いずれも未実装で、#169〜#171で実装する。

更新日 2026-12-24。画面からの発行・再発行で返すものを、仮パスワードから設定用リンクへ変更し、リンクの確認とパスワードの設定のAPI（API-SET-01・02）を追加（TECH-11。#170で実装）。学科・年度の入力条件を、2つの学科と年度の選択肢に変更。API-COM-03とMeStateは#169で実装済み。

## 1. 適用範囲・決定記録

本書はPoCの画面・操作を支えるHTTP APIの設計。根拠は[画面一覧](./After_School_Project_PoC_画面一覧設計書_v0.2.md)、[画面遷移・状態遷移](./After_School_Project_PoC_画面遷移・状態遷移設計書_v0.1.md)、[共通認可条件](./After_School_Project_PoC_共通認可条件表_v0.1.md)、[DB・ER設計](./After_School_Project_PoC_DB・ER設計書_v0.1.md)、[技術決定書](./After_School_Project_PoC_技術構成・認証方式決定書_v0.1.md)。機能要件IDは[MVP機能要件定義書](./After_School_Project_MVP機能要件定義書_v1.1.md)を参照する。

| 決定ID | 方針 | 根拠 |
|---|---|---|
| API-DEC-01 | 同じNext.jsアプリのRoute HandlersでJSON形式の業務APIを提供する。認証APIはBetter Auth SDKから利用する | 企画者からの適性・安全性の質問に対する推奨設計 |
| API-DEC-02 | タイトル100文字、質問・回答・お知らせ・イベント本文10,000文字、コメント・返信2,000文字を上限とする | 企画者回答 |
| API-DEC-03 | 対応済み通報案件は管理者による更新・再開を行わない。新たな通報は未終了案件へ統合し、なければ新しい案件を作る | 企画者回答 |
| API-DEC-04 | 卒業区分の誤変更は学校管理者が在校生／卒業生と卒業予定状態を指定して修正する | 企画者回答 |
| API-DEC-05 | 引継ぎ待ち案件の完了時は、完了操作をした学校管理者を担当者へ設定し、引継ぎ待ち解除と完了を同時に確定する | 企画者回答 |
| API-DEC-06 | URL、共通JSON形式、カーソルページング、版番号、再送キー、本文サイズと補助項目の上限を本書で定める | 実装契約を具体化する設計判断 |
| API-DEC-07 | チャンネルのAPIを19節に追加する。チャンネル名20文字・説明100文字・コメント500文字を上限とし、API-DEC-02の上限とは別に定める | #130の決定（2026-12-12・12-13・12-18） |
| API-DEC-08 | アカウント発行・再発行、パスワード変更、パスキーのAPIを20節に追加する。発行・再発行は学校管理者専用の業務APIとし、設定用リンクは最初の成功応答だけで返す。未ログインで使う業務APIは、設定用リンクの確認とパスワードの設定（API-SET-01・02）だけとする | #167の決定（2026-12-23。設定用リンクは2026-12-24）。上限などの数値は[#168](https://github.com/after-school-project/team-b/issues/168)の設計判断 |

HTTP APIを選ぶ理由は、URL・入力・返却値・認可条件を明示し、画面を介さずに受入確認できること。Server Actionsにもサーバー側での認証・認可が必要で、両方式の保護は実装と検証で成立させる。HTTP APIではCookie・Origin・入力検証・共通認可を各入口へ適用する。[Next.jsの認証・認可](https://nextjs.org/docs/app/guides/authentication)、[データセキュリティ](https://nextjs.org/docs/app/guides/data-security)

Server Componentからは同じ認可付きサーバーサービスを直接呼び出せる。ブラウザー向けAPIと内部呼び出しで、許可条件・入力検証・返却項目の制限を共有する。URLやDTOの定義は本書を実装契約とする。AD-14関連のAPIは、簡易監査ログ画面の補完設計案を実装する場合の契約。

## 2. 共通HTTP契約

| 項目 | 契約 |
|---|---|
| 業務APIの接頭辞 | `/api/v1`。本書の業務API一覧のパスにはこの接頭辞を付ける |
| 認証API | `/api/auth`配下。Better AuthのNext.jsハンドラーへ接続する |
| 接続・認証 | 同一Origin、HTTPS、Better AuthのHttpOnly・Secure・SameSite=Lax Cookie、DBセッション。8時間固定期限・Cookieキャッシュ無効 |
| リクエスト・レスポンス | JSONはUTF-8、`Content-Type: application/json`。プロパティ名はcamelCase。DBのsnake_caseとの変換はサーバー側で行う |
| キャッシュ | 個人・コミュニティの応答は `Cache-Control: private, no-store`。共有キャッシュへ認可結果を保存しない |
| 更新の保護 | POST・PATCHに許可したOriginとの完全一致確認とCSRF保護を適用する。JSON Content-Typeを確認し、不明・不一致のOriginを拒否。Originのワイルドカード許可を行わない |
| メソッド | GETは取得。本文更新はPATCH、作成・審査・削除確認等の業務操作はPOST。Next.jsのRoute Handlerが扱うGET・HEAD・OPTIONS・POST・PUT・DELETE・PATCHのうち、対象ルートで未定義のメソッドは405とAllowヘッダーで拒否 |
| 削除 | 本人の削除は `POST .../deletion` とし、版番号と最終確認フラグをJSON本文で受け付ける |
| 本文サイズ | 業務APIのJSON本文はUTF-8で128 KiBまで。API-US-07だけは256 KiBまで（20節）。超過は413 |
| ID | userIdはBetter Authの不透明な文字列（1〜128文字）。その他のアプリIDはUUID。パス値はURLエンコードし、NUL・制御文字・余分な階層を拒否 |
| 日時 | 入力はタイムゾーンオフセット付きISO 8601、返却はUTCの `Z` 付き文字列。日付だけ・タイムゾーンなしの開催日時は422。開催日の判定と翌日00:00算出はAsia/Tokyo |
| 未知の入力 | 未定義の本文フィールドは422、未定義のクエリーや値は400。クライアントからactorId・管理権限・所有者IDを指定して操作主体を変更できない |

更新のOrigin・Content-Type確認とCookieの設定を組み合わせ、サーバーで最新の認可と入力を確認する。Server Actionsの保護をRoute Handlersへ自動適用されるものとして扱わない。[Next.jsのRoute Handlers](https://nextjs.org/docs/app/getting-started/route-handlers)

PoCの業務更新では、許可Originとの完全一致・JSON限定・Cookie属性をCSRF対策の契約とし、別のCSRFトークン発行APIは設けない。許可Originは環境別の固定設定から取得し、要求のHost値だけで動的に信頼しない。クロスOrigin向けのCORS許可を公開せず、認証API自身の保護はBetter Auth側でも有効にする。ローカル開発のHTTP例外はローカル設定に限定する。

`TRACE` など上記7種以外のメソッドはHTTP入口側の扱いに従う。`HEAD` の405には `Allow` ヘッダーを付け、HTTPの仕様に従って本文は送信しない。[Next.jsの対応メソッド](https://nextjs.org/docs/app/api-reference/file-conventions/route#http-methods)、[RFC 9110のHEAD](https://www.rfc-editor.org/rfc/rfc9110.html#name-head)

### 成功形式

単一の取得は `data` にDTO、一覧は `data.items` にDTO配列を返す。業務APIのJSON応答にサーバー生成のrequestIdとserverTimeを付ける。

```json
{
  "data": { "items": [] },
  "meta": {
    "requestId": "7b19476f-4c67-4b49-84dc-fc0be40da952",
    "serverTime": "2026-11-12T03:00:00.000Z",
    "page": { "limit": 20, "hasMore": false, "nextCursor": null, "totalCount": 0 }
  }
}
```

更新は `MutationResult` を返し、画面は必要な詳細を再取得する。一覧に201と記載した新規作成・再申請・卒業変更は201、その他の業務更新は200。取り下げ・削除・既読更新でも200とJSONを返す。

| MutationResultのフィールド | 型・意味 |
|---|---|
| operationId | UUID。確定した操作の再送記録ID |
| resource | `{type, id}`。対象の種類とID。通報受付だけは4節・10節の受付専用応答を使用 |
| version | 確定後の対象の整数版番号。版を持たない既読操作・卒業変更バッチはnull |
| state | 確定した操作結果の状態コード。各領域の状態値を使用 |
| committedAt | 最初に確定したUTC日時 |
| affectedCount | 一括変更の確定人数。通常操作では省略 |

### エラー形式・HTTP状態

```json
{
  "error": {
    "code": "VERSION_CONFLICT",
    "message": "内容が更新されています。再読込して確認してください。",
    "fields": []
  },
  "meta": {
    "requestId": "7b19476f-4c67-4b49-84dc-fc0be40da952",
    "serverTime": "2026-11-12T03:00:00.000Z"
  }
}
```

| HTTP | codeの例 | 扱い |
|---|---|---|
| 400 | BAD_REQUEST、INVALID_CURSOR | JSON・クエリー・ID形式の不正。cursorの改ざん・条件不一致も含む |
| 401 | AUTH_REQUIRED | 未認証・失効セッション。画面はAU-01へ |
| 403 | FORBIDDEN、ACCOUNT_NOT_READY、ACCOUNT_SUSPENDED、PASSWORD_CHANGE_REQUIRED、PROFILE_WRITE_RESTRICTED、ORIGIN_NOT_ALLOWED | 共通・管理エリアの資格不足、停止、仮パスワードの変更待ち、非表示中の変更制限、Origin不正 |
| 404 | NOT_FOUND | 対象なし、他人の本人用データ、閲覧できない対象、使えない設定用リンク。本文・実在の有無を明かさない |
| 409 | VERSION_CONFLICT、STATE_CONFLICT、IDEMPOTENCY_KEY_REUSED、CASE_CLOSED、ASSIGNEE_INELIGIBLE、USERNAME_TAKEN | 並行更新、処理済み申請、対応済み案件への更新、再送キーの別内容利用、担当不能、発行済みのログインID等。USERNAME_TAKENはfieldsで該当する行を示す |
| 413 | PAYLOAD_TOO_LARGE | 業務本文の上限（128 KiB。API-US-07は256 KiB）の超過 |
| 415 | UNSUPPORTED_MEDIA_TYPE | JSON以外の更新本文 |
| 422 | VALIDATION_FAILED | 入力値・文字数・日時・必須条件違反。fieldsは `{path, code, message}` の配列 |
| 429 | RATE_LIMITED | 回数制限。再試行の秒数をRetry-Afterへ設定。ログインとパスワード変更では、送信元IPごとの制限とログインIDごとの制限を区別しない。設定用リンクのAPIでは、送信元IPごとに制限する |
| 500 | INTERNAL_ERROR | 想定外の失敗。DB・内部理由・秘密値を応答へ含めない |
| 503 | TEMPORARILY_UNAVAILABLE | DB停止、ロック待ち・再試行の上限到達。確定していない操作は同じ再送キーで再試行可 |

認可を満たさない対象に、その対象固有の版番号不一致や状態を返さない。認証 → 入口資格 → 対象の閲覧・操作権限を確認してから409等を判定する。ログイン失敗はIDの存在を区別しない画面表示に変換する。HTTP状態の意味はHTTP Semanticsに従い、業務上の版番号比較は409として定義する。[RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html)

## 3. 一覧・入力・競合・再送

### 一覧のクエリー

`List<T>` は2節の一覧成功形式。limitは既定20・最大50、cursorは次ページ用の不透明な値。totalCountは同じ検索条件・現在の認可で取得できる件数。権限外データを先に数えてから削除しない。

cursorは利用者・対象一覧・正規化した検索条件・並び順・最後の並び値とIDにひも付けて署名する。条件変更時はcursorを破棄する。毎ページで現在の認可を再判定する。並行更新で一覧の位置が変わる場合があるため、画面はIDで重複を除き、更新後に先頭から取得する。

| 一覧 | クエリーと既定値 |
|---|---|
| 卒業生検索 | q、department、entryYear、graduationYear。display_name昇順・userId昇順 |
| Q&A | q、category、resolution=all/open/resolved（既定all）。createdAt降順・ID降順 |
| Q&A回答・コメント | createdAt昇順・ID昇順。questionId内でページング |
| 本人Q&A | kind=all/question/answer/comment/reply（既定all）。createdAt降順・ID降順 |
| 一般お知らせ | q。初回公開日時降順・ID降順に固定 |
| 本人お知らせ | state=all/pending/public/rejected/withdrawn/deleted、sort=created_desc/updated_desc（既定created_desc）。qなし |
| 一般イベント | q、state=all/scheduled/ended/cancelled、sort=created_desc/starts_asc（既定created_desc） |
| 本人イベント | state=all/pending/rejected/withdrawn/scheduled/ended/cancelled（既定all）、sort=created_desc/starts_asc（既定created_desc）。qなし |
| お知らせ・イベント審査 | status=pending/approved/rejected/all（既定pending）、kind=all/new/edit（既定all）。pendingは元のsubmittedAt昇順・ID昇順、それ以外はsubmittedAt降順。qなし |
| プロフィール再公開審査 | status=pending/approved/rejected/all（既定pending）。pendingはsubmittedAt昇順、それ以外は降順 |
| 本人の申請履歴 | submittedAt降順・ID降順。本人の新規／編集申請を取り下げも含めて返す |
| 公開管理 | publicationState=all/public/hidden（お知らせはdeletedも可）。学校専用の取得を同じフィルターに適用。createdAt降順 |
| 通報案件 | status=unhandled/in_progress/closed/all（既定unhandled）、priority=unset/normal/high、assigneeId。updatedAt降順・ID降順 |
| 引継ぎ待ち | 学校専用。未終了かつhandoffPending=trueのみ、createdAt昇順・ID昇順 |
| 通知 | state=all/unread（既定all）。createdAt降順・ID降順 |
| 管理ユーザー | q、baseRole=student/alumni/staff、accountStatus=active/suspended、managerRole=school/app/none。省略した属性は絞らず、複数属性はAND。公開表示名・ユーザーIDで検索し、学校管理者が検索したときだけログインIDも対象に加える。本人確認情報を検索候補へ混ぜない。displayName昇順・userId昇順 |
| 案件履歴・通報明細・証拠 | createdAtまたはcapturedAt昇順・ID昇順 |
| 卒業変更履歴・操作ログ | createdAt降順・ID降順。卒業履歴はuserId・batchIdで絞り込み可 |

イベント審査のstatus=allには取り下げ済み履歴も含める。お知らせの取り下げ済みはstatus=allでも管理者一覧・履歴から除外する。審査以外で同値の並びがある一覧にもIDの順序を付ける。卒業候補はdisplayName昇順・userId昇順、modeの既定はgraduateとする。

一般イベントのstateは既定all、本人お知らせのstateも既定all、公開管理のpublicationStateは既定all。通報案件のpriority・assigneeIdは省略時に絞り込まない。managerRole=noneは両管理権限なし。割当候補にはlimit・cursorだけを受け付け、公開名昇順・userId昇順とする。

qは前後空白を除いた1〜100文字。学科は100文字以内、年度は4桁整数。検索値はパラメーターとして扱う。qは対象の公開版・公開項目に対する部分一致で、私有項目や申請版に一致したかを結果・件数へ反映しない。各sortの同時刻・同値はIDで順序を確定する。

### 入力の共通型

| 型名 | 値・検証 |
|---|---|
| Title | 前後空白除去後1〜100文字。改行なしのプレーンテキスト |
| LongText | 空白のみを拒否、最大10,000文字。質問・回答は制限Markdown、お知らせ・イベントはプレーンテキスト |
| ShortText | 空白のみを拒否、最大2,000文字。Q&Aコメント・返信の制限Markdown |
| Reason | 最大1,000文字。必須とする操作では空白のみを拒否。任意の場合は省略・nullを可とし、未入力はnullへ正規化 |
| ExpectedVersion | 1以上の整数。更新対象のGETが返したversionをexpectedVersionとして送る |
| Confirmed | 最終確認が必要な操作ではJSONの `true` を必須とする。権限・対象状態はフラグとは別に検証 |
| OptionalProfileField | valueは文字列、visibilityはmembers/self。PATCHでは省略したプロパティを保持する。bio最大1000、occupation最大100、interests最大200文字 |

文字数はUnicodeコードポイントで数え（パスワードだけは20節のとおりUTF-16単位）、本文の改行はLFへ正規化する。本文の前後空白を保存時に勝手に除去せず、空白だけかの検証を別に行う。URLはHTTP／HTTPSだけを受け付ける。Markdownの許可構文は画面遷移設計書の初期入力契約に従う。

`Title`・`LongText`・`ShortText` ではNUL（U+0000）と単独のUTF-16サロゲートを422で拒否する。

displayNameは前後空白除去後1〜50文字、改行なし。booleanを文字列から変換しない。クエリーのlimit・年度は10進整数表現だけを受け付け、limitは1〜50。プロフィール年度・学科の未設定はnull。任意プロフィール項目の値は空文字列を許可する。

### 版番号

更新APIは表に示すexpectedVersionを必須とする。プロフィールはprofiles.version、利用者管理・卒業変更はcommunity_users.version、質問・回答・公開管理は各本体version、審査・申請修正は各申請version、案件はreport_cases.versionを使う。通知の既読には版番号を要求せず、readAtがnullの場合だけ更新する。

イベント編集申請の修正は、申請ID・受付日時を維持して不変の新しい内容版へ差し替え、申請versionを増やす。審査は管理者が表示したversionと一致する場合だけ確定する。ロック順序・DB時刻・通知と監査の同時確定は共通認可条件表5節に従う。

### 再送キー

すべての業務POST・PATCHに `Idempotency-Key` を必須とする。8〜128文字の英数字・ハイフン・アンダースコアを受け付け、画面は操作ごとにUUIDを生成する。Better Authの認証APIはSDKの契約を使用する。

1. 認証と現在の入口資格を確認する。
2. actorIdとキーの組で、HTTPメソッド・正規化したパス・検証後本文のハッシュを照合する。同じキーの別内容・別操作は409。
3. 未処理なら、版番号・対象状態を再確認し、業務変更・履歴・通知・監査・operation_receiptsを同じトランザクションで確定する。
4. 同じ内容の確定済み操作なら、現在の対象閲覧権限を確認して同じMutationResultを返す。申請確定済み・削除済みといった、その操作自体が確定させた状態を再実行しない。meta.replayed=trueを付け、HTTP状態も最初と同じにする。
5. 管理権限喪失や保存期限到来で結果を取得できない場合は403または404とし、古い成功応答を無条件に再表示しない。確定済み操作の結果だけを返し、追加の通知・監査を発生させない。

パスワードを含む入力（API-COM-03、API-SET-02）は、2のハッシュにそのまま使わない。照合にはサーバーの秘密値を使うHMACを用い、再送記録だけからパスワードを推測できないようにする。設定用リンクを返す操作（API-US-07〜09）の再送では、リンクを返さない（20節）。API-SET-01は何も変更しないため、`Idempotency-Key` の形式だけを確認し、再送記録を作らない。API-SET-02のactorIdには、リンクの対象の利用者を使う。

再送記録はPoC環境の利用期間中保持する。応答を失った画面はキーと本文を保持して再試行し、入力を変えた場合は新しいキーを使用する。

## 4. 認証・利用状態

認証の7経路は `/api/auth` 配下、業務APIは `/api/v1` 配下。認証はNext.jsのcatch-allハンドラーに接続し、SDKのCookie処理と戻り値を使用する。[Better AuthのNext.js連携](https://better-auth.com/docs/integrations/next)、[username](https://better-auth.com/docs/plugins/username)

| API ID | メソッド・絶対パス | 入力・戻り値 | 認可・画面 |
|---|---|---|---|
| API-AUTH-01 | POST `/api/auth/sign-in/username` | `{username,password}`。成功時は認証Cookieと `{redirect:false,user:{id}}` | AU-01。未発行・パスワード不一致は同じ401と同じ本文。ログインIDごとの失敗回数の制限（15分に10回）を超えると、IDの有無にかかわらず同じ429 |
| API-AUTH-02 | GET `/api/auth/get-session` | `{session:{expiresAt},user:{id}}` または `null`。業務APIの成功・エラー形式へ変換しない | AU-01。アプリの利用資格は続けてAPI-COM-01で確認 |
| API-AUTH-03 | POST `/api/auth/sign-out` | `{}`。成功時は `{success:true}` とCookie失効 | 停止中も呼出可能 |
| API-AUTH-04 | GET `/api/auth/passkey/generate-register-options` | パスキー登録用のチャレンジと設定 | 利用中の本人・ログインから10分以内。GE-07。20節 |
| API-AUTH-05 | POST `/api/auth/passkey/verify-registration` | `{response,name}`。成功時は `{id}` | 同上 |
| API-AUTH-06 | GET `/api/auth/passkey/generate-authenticate-options` | パスキーでのログイン用のチャレンジと設定 | 未ログイン。AU-01。20節 |
| API-AUTH-07 | POST `/api/auth/passkey/verify-authentication` | `{response}`。成功時は認証Cookieと `{user:{id}}` | 同上。失敗は原因を区別しない同じ401 |
| API-COM-01 | GET `/me` | `MeState` | 認証済み本人。停止案内と、パスワード変更の案内に必要な最小情報を取得 |
| API-COM-02 | GET `/home` | `Home` | 非停止の利用資格確認済み利用者。GE-01 |
| API-COM-03 | POST `/me/password` | PasswordChange → MutationResult、state=changed | 停止中でない本人。「パスワード変更が必要」の利用者も可。AU-01・GE-07。20節 |
| API-COM-04 | GET `/me/passkeys` | `PasskeySettings` | 利用中の本人。GE-07。20節 |
| API-COM-05 | POST `/me/passkeys/{passkeyId}/deletion` | `{confirmed:true}` → MutationResult、state=deleted | 利用中の本人。他人のパスキーは404。GE-07。20節 |
| API-SET-01 | POST `/password-setup/check` | `{token}` → `{username}` | 未ログインで可。有効な設定用リンクを持つ人。AU-06。20節 |
| API-SET-02 | POST `/password-setup` | PasswordSetup → MutationResult、state=set | 同上 |

認証APIの応答は、HTTP入口で上表の項目だけに絞る。SDKが返すセッショントークン（`token`・`session.token`）は応答に含めず、Cookieの設定だけを維持する。エラーは `{code}` だけを返し、401は `INVALID_USERNAME_OR_PASSWORD`（パスキーの4経路は20節のコード）、429は `RATE_LIMITED` と `Retry-After`（固定版SDKの `X-Retry-After` の値を移す）、許可したOrigin以外からのPOSTは403 `ORIGIN_NOT_ALLOWED`、上表以外の経路は404 `NOT_FOUND`、その他の失敗は `AUTH_REQUEST_FAILED` とする。応答は `Cache-Control: no-store` とする。実装は `web/src/auth/http.ts`。

`MeState`は次のいずれか。発行未完了・学校確認未完了は403 ACCOUNT_NOT_READY、セッションなしは401。

| variant | dataのフィールド |
|---|---|
| active | access="active"、userId、username（本人のログインID。#169で追加）、baseRole、isGraduating、profileState、userVersion、roles={schoolManager, appManager}、capabilities={canEnterAdmin, canWriteContent}、sessionExpiresAt |
| suspended | access="suspended"、publicReasonのみ。内部理由・プロフィール・管理メニューを返さない |
| password_change_required | access="password_change_required"、username（本人のログインID）、sessionExpiresAtのみ。所属・権限・プロフィールを返さない |

判定は、発行未完了・学校確認未完了 → 停止中 → パスワード変更が必要 → 利用中の順に行い、先に当てはまったものを返す。
停止中に200で取得できる業務APIはこの本人向け状態案内だけ。その他の業務APIは403 ACCOUNT_SUSPENDED。「パスワード変更が必要」の利用者が使える業務APIは、この状態案内とAPI-COM-03だけで、その他は403 PASSWORD_CHANGE_REQUIRED。認証SDKの内部メール欄・nameをそのまま公開プロフィールへ転用しない。登録・メールログイン・ユーザー更新・退会・メール確認・回復・MFA・汎用管理プラグインと、上表の4つ以外のパスキー（一覧・名前の変更・削除など）の公開経路はPoCの許可ルートに含めない。採用版でSDKが使用する経路を照合し、未許可経路を直接呼んでも学校発行や審査を迂回できないことを確認する。

## 5. 共通DTO

以下のDTOはdataに入る値。表にあるフィールドを返却の許可リストとし、DBレコード全体を返さない。nullableのフィールドはnull、それ以外の非公開・対象外フィールドは省略する。

| DTO | フィールド・投影条件 |
|---|---|
| PublicAuthor | userId、displayName。投稿上の公開著者名だけを返し、非表示プロフィールの任意項目を補完しない |
| CapabilitySet | 操作に応じたcanEdit、canDelete、canRespond、canResolve、canWithdraw、canResubmit、canCancel、canReview、canHide、canRestore。各項目はboolean、対象外はfalse。実行時は再認可 |
| Category | code、name。コードはサーバーの初期投入値から選択 |
| ProfileFields | displayName、department、entryYear、graduationYear、optionalFields={bio,occupation,interests}。各任意値は `{value,visibility}`、本人には全値、他人にはmembersだけを返す |
| MyProfile | userId、version、profileState、baseRole、isGraduating、searchOptIn、fields:ProfileFields、review:ProfileReviewSummary/null。本人確認情報と管理権限の編集フィールドなし |
| PublicProfile | userId、state="public"、baseRole、isGraduating、fields:ProfileFields、capabilities={canReport}。本人のみの任意項目はキーごと省略 |
| HiddenProfile | userId、state="hidden"。氏名・所属・任意項目等のプロフィール情報を返さない |
| QuestionListItem | id、title、category:Category、author:PublicAuthor、resolution、responseCount、createdAt、updatedAt。一般一覧は未削除・公開中のみ |
| QuestionView | id、publicationState、content={title,bodyMarkdown,category}/null、author:PublicAuthor/null、resolution/null、version/null、createdAt/null、updatedAt/null、capabilities:CapabilitySet |
| ResponseView | id、questionId、parentResponseId/null、kind=answer/comment/reply、publicationState、content={bodyMarkdown}/null、author:PublicAuthor/null、version/null、createdAt/null、updatedAt/null、capabilities:CapabilitySet |
| MyQaItem | id、kind、questionId、questionTitle/null、questionState、excerpt/null、createdAt、targetPath。親質問削除時は質問本文を復元せず、残存する本人投稿の導線を返す |
| NoticeContent | title、body、categoryCode。bodyはプレーンテキスト |
| EventContent | title、description、startsAt、endsAt/null、format、venue/null、participationInfo/null、externalUrl/null |
| NoticeListItem | id、title、category:Category、originKind、author:PublicAuthor、firstPublishedAt、updatedAt。本文を含めない |
| EventListItem | id、title、startsAt、effectiveEndsAt、format、holdingState、originKind、createdAt。本文・参加方法の詳細は含めない |
| PublicNotice | id、content:NoticeContent、category:Category、originKind、author:PublicAuthor、firstPublishedAt、updatedAt。updatedAtは公開内容の更新時刻 |
| PublicEvent | id、content:EventContent、author:PublicAuthor、originKind、createdAt、updatedAt、effectiveEndsAt、holdingState、cancellationReason/null。開催状態は公開版から判定 |
| RequestSummary | id、resourceId、kind=new/edit、status、submittedAt、decidedAt/null、version、needsDateCorrection。本文・本人確認情報を含めない |
| ReviewRequest | RequestSummaryの全フィールド、content:NoticeContent/EventContent、applicant:PublicAuthor、decisionReason/null、withdrawalReason/null、capabilities:CapabilitySet。お知らせ編集審査には変更後本文のみ |
| ManagedContent | id、version、originKind、author:PublicAuthor、publicationState、publicContent:null/NoticeContent/EventContent、pendingRequest:RequestSummary/null、deletedContent:null/NoticeContent、deletedAt/null、retentionExpiresAt/null、holdingState/null、capabilities:CapabilitySet |
| ManagedNoticeListItem | id、version、title、categoryCode、originKind、publicationState、pendingRequest:RequestSummary/null、latestRequestStatus/null、deletedAt/null、retentionExpiresAt/null、createdAt、updatedAt、capabilities |
| ManagedEventListItem | id、version、title、startsAt、effectiveEndsAt、originKind、publicationState、holdingState/null、pendingRequest:RequestSummary/null、latestRequestStatus/null、createdAt、updatedAt、capabilities |
| ProfileReviewSummary | id、status=pending/approved/rejected、submittedAt、decidedAt/null、decisionReason/null、version |
| ProfileReview | ProfileReviewSummaryの全フィールド、userId、profileRevisionId、profileFields、capabilities。profileFieldsは公開予定の基本・members項目のみ。selfの任意項目を返さない |
| NotificationView | id、kind、message、createdAt、readAt/null、targetState。現在の対象権限がなければ汎用の状態案内だけを返す |
| NavigationTarget | state=available/withdrawn/deleted/hidden/expired/not_available、path:string/null。availableだけにサーバーで組み立てた同一アプリの相対パスを設定 |
| Home | questions:QuestionListItem[]、notices:NoticeListItem[]、events:EventListItem[]、notifications:NotificationView[]、unreadNotificationCount、navigation={canEnterAdmin}。各配列は最大5件、順序は画面遷移設計書に従う |

publicationStateは質問・回答でpublic/hidden/deleted、お知らせでunpublished/public/hidden/deleted、イベントでunpublished/public/hidden。holdingStateはscheduled/ended/cancelled。非公開の申請版をPublicNotice・PublicEventへ混入させない。

originKindはお知らせでschool/alumni、イベントでstaff/student/alumniとし、作成時に記録した区分を使う。RequestSummary.statusはpending/approved/rejected/withdrawn、needsDateCorrectionは新規イベントの要開催日修正だけtrue。その他はfalse。publicationStateとholdingState、申請statusは別属性であり、強制非表示の解除で申請・開催状態を変更しない。

削除済みQ&Aのcontent・author・version・日時・resolutionはnullとし、残存する子は各子の権限で取得する。強制非表示Q&Aのcontentは本人または当該対象を管理できる管理者だけに返し、それ以外はnull。親が削除・非表示でも、子を取得した応答へ親の本文をコピーしない。

非表示・削除のQ&Aは、存在するスレッドへの状態案内としてQuestionView／ResponseViewの本文なしの形で返せる。本人限定・学校専用の対象を取得する権限がない場合の404とは、許可される投影が異なる。Q&Aの一覧では非表示・削除した本体を列挙しない。

本人のManagedContentは自分の投稿だけ。管理者のManagedContentは対象区分別の管理権限を確認する。削除済みお知らせのdeletedContentは本人または学校管理者が180日未満だけ取得できる。期限後は本人・管理者の詳細と履歴取得を404とし、一般一覧に戻さない。

## 6. プロフィール・卒業生検索

以下のパスはすべて `/api/v1` 配下。

| API ID | メソッド・パス | 入力 | 成功data | 認可・関連画面 |
|---|---|---|---|---|
| API-PRO-01 | GET `/me/profile` | なし | MyProfile | 非停止の本人。非表示中も可。GE-02 |
| API-PRO-02 | PATCH `/me/profile` | ProfilePatch | MutationResult、state=public/hidden | 非停止の本人。非表示中の保存は再公開申請の作成／更新。GE-02 |
| API-PRO-03 | GET `/users/{userId}/profile` | userId | PublicProfileまたはHiddenProfile | 非停止の承認済み閲覧者。GE-03 |
| API-PRO-04 | GET `/alumni` | 一覧条件 | `List<PublicProfile>` | 掲載希望・公開中の卒業生／卒業予定者のみ。GE-04 |

ProfilePatchはexpectedVersion必須。displayName、searchOptIn、optionalFieldsのうち1つ以上を指定する。optionalFieldsはbio／occupation／interestsだけを受け付け、各項目でvalue・visibilityの指定したプロパティだけを置き換える。空文字列は値の消去、nullは422。省略項目は現在値を保持する。未設定の公開範囲はself。所属・学科・年度・本人確認情報は受け付けない。

```json
{
  "expectedVersion": 3,
  "displayName": "PoC卒業生A",
  "optionalFields": {
    "bio": { "value": "Web開発の相談に回答できます。", "visibility": "members" },
    "occupation": { "visibility": "self" }
  },
  "searchOptIn": true
}
```

保存ではprofiles.versionを比較し、不変版の作成・currentRevisionの更新・必要な再公開申請の更新を同時に確定する。審査中の再保存も新しい内容版を作り、review.versionを増やす。審査結果はMyProfile.reviewと本人通知から確認する。

## 7. Q&A

| API ID | メソッド・パス | 入力 | 成功data | 認可・関連画面 |
|---|---|---|---|---|
| API-QA-01 | GET `/question-categories` | なし | `{items:Category[]}`（4件、ページングなし） | 非停止の承認済み利用者。QA-01／QA-03 |
| API-QA-02 | GET `/questions` | 一覧条件 | `List<QuestionListItem>` | 公開中・未削除だけ検索。QA-01 |
| API-QA-03 | POST `/questions` | `{title,bodyMarkdown,categoryCode}` | 201 MutationResult、state=public | 全所属、プロフィール公開中。QA-03 |
| API-QA-04 | GET `/questions/{questionId}` | questionId | QuestionView | 削除済み親は本文なしの状態表示とし、残存回答への参照を維持。QA-02 |
| API-QA-05 | PATCH `/questions/{questionId}` | `{expectedVersion,title?,bodyMarkdown?,categoryCode?}` | MutationResult | 本人・プロフィール公開中・未削除。本文等を1つ以上指定。QA-03 |
| API-QA-06 | POST `/questions/{questionId}/deletion` | `{expectedVersion,confirmed:true}` | MutationResult、state=deleted | 本人。プロフィール非表示中も可。QA-02 |
| API-QA-07 | GET `/questions/{questionId}/responses` | 一覧条件 | `List<ResponseView>` | 同じ質問内の取得可能な回答・コメント・返信。QA-02 |
| API-QA-08 | POST `/questions/{questionId}/responses` | `{kind,parentResponseId?,bodyMarkdown}` | 201 MutationResult、state=public | 全所属、プロフィール公開中。QA-02 |
| API-QA-09 | GET `/responses/{responseId}` | responseId | ResponseView | 通知・本人一覧から選択した投稿や返信先を表示。QA-02 |
| API-QA-10 | PATCH `/responses/{responseId}` | `{expectedVersion,bodyMarkdown}` | MutationResult | 本人・プロフィール公開中・未削除。親・kindを変更しない。QA-02 |
| API-QA-11 | POST `/responses/{responseId}/deletion` | `{expectedVersion,confirmed:true}` | MutationResult、state=deleted | 本人。プロフィール非表示中も可。QA-02 |
| API-QA-12 | PATCH `/questions/{questionId}/resolution` | `{expectedVersion,resolution:"open"または"resolved"}` | MutationResult | 質問者本人・プロフィール公開中・未削除。QA-02 |
| API-QA-13 | GET `/me/qa-posts` | 一覧条件 | `List<MyQaItem>` | 本人投稿だけ。GE-05 |

categoryCodeはcareer（就職・キャリア）、learning（技術・学習）、projects（制作・プロジェクト）、chat（雑談）。API-QA-01の値と初期データを一致させる。

回答のkindはanswer、コメントはcomment、返信はreply。answerはparentResponseIdなし、replyは親レスポンス必須。commentの親は質問または同じ質問内のレスポンス。サーバーで親の所属質問と現在の取得・返信条件を確認する。answer本文はLongText、comment／replyはShortText。

回答一覧はフラットな配列としてparentResponseIdを返す。画面は親子関係を組み立て、未取得の返信先はAPI-QA-09で取得できる。通知の深い返信先も同APIから選択表示できる。解決状態を設定する操作はトグル値を送らず、設定する状態を送る。

削除は対象だけを論理削除し、子の回答・コメントを連鎖削除しない。削除済み質問への新しい回答・直接コメント、削除済みレスポンスへの直接返信は拒否する。残存レスポンスへの返信と本人編集・削除は各対象の条件で判定する。管理者非表示の親を表示する場合も制限された本文を返さず、残存する子は個別に判定する。

## 8. お知らせ

| API ID | メソッド・パス | 入力 | 成功data | 認可・関連画面 |
|---|---|---|---|---|
| API-NO-01 | GET `/notice-categories` | なし | `{items:Category[]}`、ページングなし | PoCの仮カテゴリーを返す。NO-03 |
| API-NO-02 | GET `/notices` | 一覧条件 | `List<NoticeListItem>` | 公開版だけ。NO-01 |
| API-NO-03 | POST `/notices` | NoticeContent | 201 MutationResult、state=public/pending | 職員は即時公開、卒業生は新規申請。在校生不可。NO-03 |
| API-NO-04 | GET `/notices/{noticeId}` | noticeId | PublicNotice | 非表示・削除・未公開は404。NO-02 |
| API-NO-05 | POST `/notices/{noticeId}/revisions` | `{expectedVersion,content:NoticeContent}` | MutationResult、state=public/hidden/pending | 本人・プロフィール公開中・公開済み・未削除・pendingなし。職員即時、卒業生再承認。NO-03 |
| API-NO-06 | GET `/me/notices` | 一覧条件 | `List<ManagedNoticeListItem>` | 本人だけ。削除済みは180日未満。NO-04 |
| API-NO-07 | GET `/me/notices/{noticeId}` | noticeId | ManagedContent | 本人だけ。強制非表示・期間内の削除済みも可。NO-04 |
| API-NO-08 | GET `/me/notices/{noticeId}/requests` | 一覧条件 | `List<RequestSummary>` | 本人の申請履歴。NO-05 |
| API-NO-09 | GET `/me/notice-requests/{requestId}` | requestId | ReviewRequest | 本人の申請本文・結果・理由。NO-05 |
| API-NO-10 | POST `/me/notice-requests/{requestId}/withdrawal` | `{expectedVersion}` | MutationResult、state=withdrawn | 本人・プロフィール公開中・pendingのみ。NO-05 |
| API-NO-11 | POST `/me/notice-requests/{requestId}/resubmission` | `{expectedVersion,content:NoticeContent}` | 201 MutationResult、state=pending | 本人・プロフィール公開中・rejected・未削除・別pendingなし。新申請を作る。NO-05／NO-03 |
| API-NO-12 | POST `/notices/{noticeId}/deletion` | `{expectedVersion,confirmed:true}` | MutationResult、state=deleted | 公開済みの本人。非表示プロフィール・強制非表示中も可。NO-04 |

NoticeContent.titleはTitle、bodyはLongText。categoryCodeはAPI-NO-01の値。OP-08は学校協議・運用上の名称が未確定のため、PoCでは `general`／「お知らせ（仮）」を初期値とする設計判断。カテゴリー編集APIは設けない。

本人一覧のstateは、公開・申請・削除の別属性から該当する条件を作る。公開済みで編集申請がpendingの場合はpublicとpendingの双方に該当し、state=allでは本体1件として返す。rejected／withdrawnは最新の申請状態で判定し、過去履歴だけの一致で本体を列挙しない。unpublishedな新規申請も申請状態から探せる。削除済みはdeletedだけに該当する。強制非表示はpublicationState=hiddenとして一覧・詳細に示す。

一覧はManagedNoticeListItemを返す。詳細で取得可能な内容だけからタイトルを投影し、期限切れの削除済みタイトルを残さない。本人の未公開本体では最新申請版、公開済みでは公開版、削除済みでは保存期間内の削除本体を表示元とし、pendingRequestは別に示す。

取り下げは本人履歴で閲覧専用。却下後再申請の新しい受付日時を採用し、旧却下履歴を保持する。取り下げ済みからの再開・コピーは提供しない。公開後の再申請では現在の公開版を維持する。削除確定時は一般非表示化とpending編集の自動取り下げを同時に行う。

## 9. イベント

| API ID | メソッド・パス | 入力 | 成功data | 認可・関連画面 |
|---|---|---|---|---|
| API-EV-01 | GET `/events` | 一覧条件 | `List<EventListItem>` | 公開版・非強制非表示。EV-01 |
| API-EV-02 | POST `/events` | EventContent | 201 MutationResult、state=public/pending | 全所属・プロフィール公開中。職員即時、在校生・卒業生は申請。EV-03 |
| API-EV-03 | GET `/events/{eventId}` | eventId | PublicEvent | 公開中の予定・終了・中止。未公開・強制非表示は404。EV-02 |
| API-EV-04 | POST `/events/{eventId}/revisions` | `{expectedVersion,content:EventContent}` | MutationResult、state=public/hidden/pending | 本人・プロフィール公開中・公開済み・未終了・未中止・別pendingなし。EV-03 |
| API-EV-05 | GET `/me/events` | 一覧条件 | `List<ManagedEventListItem>` | 本人だけ。EV-04 |
| API-EV-06 | GET `/me/events/{eventId}` | eventId | ManagedContent | 本人だけ、強制非表示中も可。EV-04 |
| API-EV-07 | GET `/me/events/{eventId}/requests` | 一覧条件 | `List<RequestSummary>` | 本人の申請履歴。EV-05 |
| API-EV-08 | GET `/me/event-requests/{requestId}` | requestId | ReviewRequest | 本人の申請本文・結果。EV-05 |
| API-EV-09 | PATCH `/me/event-requests/{requestId}` | `{expectedVersion,content:EventContent}` | MutationResult、state=pending | 本人・プロフィール公開中・pending。版を差し替え、元受付日時を維持。EV-03／EV-05 |
| API-EV-10 | POST `/me/event-requests/{requestId}/withdrawal` | `{expectedVersion}` | MutationResult、state=withdrawn | 本人・プロフィール公開中・pending。EV-05 |
| API-EV-11 | POST `/me/event-requests/{requestId}/resubmission` | `{expectedVersion,content:EventContent}` | 201 MutationResult、state=pending | 本人・プロフィール公開中・rejected・別pendingなし。公開本体があれば未終了・未中止。EV-03／EV-05 |
| API-EV-12 | POST `/events/{eventId}/cancellation` | `{expectedVersion,confirmed:true,reason?}` | MutationResult、state=cancelled | 本人・プロフィール公開中・公開済み・未終了・未中止。EV-04 |

EventContent.titleはTitle、descriptionはLongText。formatはin_person／online／hybrid。対面はvenue、オンラインはparticipationInfo、ハイブリッドは両方必須。venue・participationInfoは最大2,000文字。externalUrlは任意のHTTP／HTTPS URL、最大2,048文字。endsAtとexternalUrlの省略は新規・新しい内容版ではnullとして保存する。各contentは全フィールドを表す入力で、任意フィールドの省略を旧版からの引継ぎとは解釈しない。

終了日時指定時はstartsAtより後。新規申請の開始日は当日以降とし、当日の開始時刻が過ぎていても許可する。過去の開始日の新規申請を修正する場合は、当日以降へ修正する。公開済みイベントの本文編集では開始日が既に過去でも、公開版の有効終了時刻より前であることと日時の整合を確認する。

編集申請の中身を未来の日付へ変えても、公開本体の終了を延長しない。中止・終了後は公開版編集、申請中修正・再申請・審査を拒否し、pending編集申請を自動取り下げる。中止状態・中止理由は変更しない。終了・中止後も登録済みの外部URLを警告付きで表示する。

本人イベント一覧はManagedEventListItemを返す。未公開本体の日時は最新申請版、公開済み本体は公開版を表示元とする。申請フィルターは最新の状態、開催フィルターは公開本体の状態で判定し、複数の条件に該当してもstate=allでは本体を重複させない。

## 10. 通知・通報送信

| API ID | メソッド・パス | 入力 | 成功data | 認可・関連画面 |
|---|---|---|---|---|
| API-NT-01 | GET `/notifications` | 一覧条件 | `List<NotificationView>` | 受信者本人・非停止。GE-06 |
| API-NT-02 | GET `/notifications/unread-count` | なし | `{count:非負整数}` | 同上、現在の表示条件で未読を集計。GE-01／GE-06 |
| API-NT-03 | POST `/notifications/{notificationId}/read` | `{}` | MutationResult、state=read、version=null | 受信者本人・非停止。初回だけreadAt設定。GE-06 |
| API-NT-04 | GET `/notifications/{notificationId}/target` | notificationId | NavigationTarget | 受信者本人・非停止。現在の対象権限を再評価。GE-06 |
| API-MD-01 | POST `/reports` | ReportInput | 201 `{received:true,receivedAt}` | 承認済み・非停止。MD-01 |

通知のGETは既読を更新しない。取り下げ済みお知らせの管理者向け通知はwithdrawnという状態案内だけを返す。管理権限解除等で現在の対象を見る資格がない場合はnot_availableとpath=nullを返し、対象の本文や具体的な状態を返さない。対象画面での再認可も行う。

通知kindはqa_answer_created、qa_comment_created、qa_reply_created、notice_review_requested、notice_review_decided、event_review_requested、event_review_decided、profile_review_decided、qa_hidden、profile_hidden、channel_hidden（2026-12-18追加）を使用する。各kindの宛先と発生条件はDB・ER設計書の通知生成規則に従う。public_messageには対象本文を保存せず、汎用メッセージと本人向け理由を用途に応じて設定する。

ReportInputは次の形。プロフィール・アカウントのidはuserId、質問・レスポンス・チャンネル・チャンネルのコメントはUUID。reasonはharassment／personal_information／spam／suspicious_url／inappropriate_recruitment／other。detailは省略・null可、最大500文字、otherだけ空白以外の詳細必須。confirmed=true必須。

```json
{
  "target": { "type": "question", "id": "9d362ee0-2c02-4bcb-907d-ddb7a8402c05" },
  "reason": "spam",
  "detail": "同じ宣伝が繰り返し投稿されています。",
  "confirmed": true
}
```

target.typeはquestion／response／channel／channel_comment／profile／account（チャンネルの2種は2026-12-18追加）。学校管理者、既定のチャンネル本体、お知らせ・イベント、取得できない削除済み対象への新規通報は受け付けない。プロフィール非表示中の本人による通報は共通認可条件に従って許可する。一般利用者へ返すのは受付完了だけで、caseId・担当者・優先度・対応状態・対応結果・通報履歴URLを返さない。

同じ対象の未終了案件があれば統合し、対応済み案件へ追加通報を統合しない。再送キーが同じなら同じ受付日時を返し、通報本文と通知を重複作成しない。

## 11. 管理者の投稿審査・公開管理

以下は有効な管理権限を持つ利用者用。自己申請の一覧表示と自己審査禁止を分け、表示した申請のversionで確定する。管理者本人が申請した場合も一覧に残し、canReview=falseを返す。

| API ID | メソッド・パス | 入力 | 成功data | 認可・関連画面 |
|---|---|---|---|---|
| API-AN-01 | GET `/admin/notice-requests` | 審査一覧条件 | `List<RequestSummary>` | 有効な両管理者。取り下げを除外。AD-04 |
| API-AN-02 | GET `/admin/notice-requests/{requestId}` | requestId | ReviewRequest | 有効な両管理者。取り下げは404。AD-05 |
| API-AN-03 | POST `/admin/notice-requests/{requestId}/decision` | ReviewDecision | MutationResult、state=approved/rejected | pending・自己審査不可。却下理由は任意。AD-05 |
| API-AN-04 | GET `/admin/notices` | 公開管理一覧条件 | `List<ManagedNoticeListItem>` | 取得できる本体だけ列挙。削除済み管理一覧は学校管理者のみ。AD-04 |
| API-AN-05 | GET `/admin/notices/{noticeId}` | noticeId | ManagedContent | 学校公式の非表示本文・削除済み本文は学校管理者のみ。AD-05 |
| API-AN-06 | POST `/admin/notices/{noticeId}/visibility` | VisibilityChange | MutationResult、state=hidden/public | 学校公式は学校のみ、卒業生投稿は両管理者。削除済み不可。AD-05 |
| API-AE-01 | GET `/admin/event-requests` | 審査一覧条件 | `List<RequestSummary>` | 有効な両管理者。取り下げを承認待ちから除外。AD-06 |
| API-AE-02 | GET `/admin/event-requests/{requestId}` | requestId | ReviewRequest | 有効な両管理者。履歴は現在の対象権限で取得。AD-07 |
| API-AE-03 | POST `/admin/event-requests/{requestId}/decision` | ReviewDecision | MutationResult、state=approved/rejected | pending・自己審査不可。却下理由必須。AD-07 |
| API-AE-04 | GET `/admin/events` | 公開管理一覧条件 | `List<ManagedEventListItem>` | 取得できる本体だけ列挙。AD-06 |
| API-AE-05 | GET `/admin/events/{eventId}` | eventId | ManagedContent | 職員主催の強制非表示本文は学校管理者のみ。AD-07 |
| API-AE-06 | POST `/admin/events/{eventId}/visibility` | VisibilityChange | MutationResult、state=hidden/public | 職員主催は学校のみ、在校生・卒業生主催は両管理者。終了・中止後も権限内で可。AD-07 |
| API-AQ-01 | POST `/admin/questions/{questionId}/visibility` | VisibilityChange | MutationResult、state=hidden/public | Q&Aの投稿者がアプリ管理者なら学校管理者のみ。未削除。QA-02 |
| API-AQ-02 | POST `/admin/responses/{responseId}/visibility` | VisibilityChange | MutationResult、state=hidden/public | 同上。QA-02 |

ReviewDecisionは `{expectedVersion,decision,reason?}`。decisionはapprove／reject。お知らせのreasonは任意、イベント・プロフィールのrejectは空白以外のReason必須。承認で公開版を切り替えても強制非表示を解除しない。イベントの過去日付の新規申請にはneedsDateCorrection=trueを返し、日付修正前のapprove・rejectを409 STATE_CONFLICTとする。

VisibilityChangeは `{expectedVersion,visibility,reason?,sourceCaseId?}`。visibilityはhidden／public。お知らせ・イベントの理由は任意、Q&Aのhiddenは本人向け通知の理由を必須とする。Q&Aのpublicへの復元理由は任意。お知らせ・イベントにsourceCaseIdは受け付けない。

管理者によるQ&Aの非表示は理由通知、投稿の強制非表示・復元は監査記録を確定する。お知らせ・イベントの強制非表示・復元では投稿者へ個別通知しない。卒業生兼アプリ管理者の自分のお知らせと、在校生・卒業生兼アプリ管理者の自分のイベントは強制非表示・復元を許可する。自己審査は禁止する。

sourceCaseIdを受け付ける措置では、案件の閲覧権限・未終了を確認する。Q&A措置は案件対象そのものの質問・レスポンスに限り、停止・プロフィール非表示は案件対象の本人に限る。案件の対応履歴も同時記録する。対応済み案件をsourceCaseIdに指定した操作は409 CASE_CLOSED。案件と別の対象に対する管理操作を、他の案件の履歴へ記録しない。

## 12. ユーザー管理・再公開審査

| API ID | メソッド・パス | 入力 | 成功data | 認可・関連画面 |
|---|---|---|---|---|
| API-US-01 | GET `/admin/users` | 管理ユーザー一覧条件 | `List<AdminUserSummary>` | 有効な両管理者。AD-10 |
| API-US-02 | GET `/admin/users/{userId}` | userId | AdminUser | 有効な両管理者、対象者別の返却条件を適用。AD-11 |
| API-US-03 | GET `/admin/users/{userId}/identity` | userId | IdentityRecord | 学校管理者のみ。AD-11 |
| API-US-04 | POST `/admin/users/{userId}/suspension` | SuspensionChange | MutationResult、state=suspended/active | 一般対象は両管理者、アプリ管理者対象は学校のみ。学校管理者対象不可。AD-11 |
| API-US-05 | POST `/admin/users/{userId}/profile-hiding` | ProfileHiding | MutationResult、state=hidden | 一般対象は両管理者、アプリ管理者対象は学校のみ。学校管理者対象不可。AD-11 |
| API-US-06 | POST `/admin/users/{userId}/app-manager-role` | `{expectedVersion,assigned:boolean}` | MutationResult、state=assigned/revoked | 学校管理者のみ。学校管理者ロールを変更しない。AD-11 |
| API-US-07 | POST `/admin/accounts` | AccountIssue | 201 SetupLinkResult、state=issued | 学校管理者のみ。AD-12。20節 |
| API-US-08 | POST `/admin/users/{userId}/password-reset` | `{expectedVersion,confirmed:true}` | SetupLinkResult、state=reset | 学校管理者のみ。学校管理者対象不可。AD-11。20節 |
| API-US-09 | POST `/admin/accounts/password-resets` | `{batchId,usernames,confirmed:true}` | SetupLinkResult、state=reset | 学校管理者のみ。batchIdの操作で発行した設定用リンクが、まだ使われていない利用者だけを再発行する。AD-12。20節 |
| API-PR-01 | GET `/admin/profile-reviews` | 審査一覧条件 | `List<ProfileReviewSummary>` | 有効な両管理者。対象がアプリ管理者なら学校のみ。AD-15 |
| API-PR-02 | GET `/admin/profile-reviews/{reviewId}` | reviewId | ProfileReview | 同上。公開予定項目だけ。AD-15 |
| API-PR-03 | POST `/admin/profile-reviews/{reviewId}/decision` | ReviewDecision | MutationResult、state=approved/rejected | 対象者別権限・pending・表示版の一致。却下理由必須。AD-15 |

SuspensionChangeは `{expectedVersion,suspended,publicReason,internalReason,sourceCaseId?}`。publicReason・internalReasonは空白以外のReason必須。解除も両方保存し、本人にはpublicReasonだけを返す。現在と同じ停止状態への新しい操作は409 STATE_CONFLICTとし、理由だけを書き換える操作にしない。

ProfileHidingは `{expectedVersion,reason,sourceCaseId?}`。reasonは本人向けの空白以外のReason必須。publicからhiddenへ変更し、必要な管理案件の引継ぎを同時に行う。公開への復帰は本人修正保存後の再公開審査で行う。プロフィールの審査中再編集を許可し、古いreview.versionでの決定を拒否する。

assignedの変更は、利用資格確認済み・発行完了の利用者を対象とする。アプリ管理者の権限解除ではログインと基本所属を維持し、管理機能を失った担当者の未終了案件を引き継ぐ。対象者への付与で案件が学校専用になる場合も、現在の対象区分に合わせてアクセスと担当を調整する。

| DTO | フィールド・返却条件 |
|---|---|
| AdminUserSummary | userId、displayName、baseRole、isGraduating、accountStatus、profileState、roles={schoolManager,appManager}、version |
| AdminUser | AdminUserSummaryの全フィールド、username（ログインID。学校管理者だけに返し、アプリ管理者にはキーごと省略）、capabilities={canSuspend,canResume,canHideProfile,canChangeAppManager,canViewIdentity,canResetPassword}、suspensionReason/null。理由は対象への停止管理権限がある場合だけ `{publicReason,internalReason}` として返す |
| IdentityRecord | userId、privateRealName/null、schoolReference/null、email、emailVerified、verificationNote/null。学校専用。認証ハッシュ・セッション秘密値は返さない |

停止中の対象への操作は、操作する管理者自身が有効であることを確認して行う。プロフィール再公開承認や停止解除は、他の停止・権限解除等の制限を自動解除しない。

## 13. 通報案件・引継ぎ・証拠

| API ID | メソッド・パス | 入力 | 成功data | 認可・関連画面 |
|---|---|---|---|---|
| API-RP-01 | GET `/admin/report-cases` | 案件一覧条件 | `List<ReportCaseSummary>` | 有効な管理者の取得可能な案件のみ。AD-08 |
| API-RP-02 | GET `/admin/report-cases/{caseId}` | caseId | ReportCase | 対象者区分・schoolOnly・引継ぎ・保存期限を適用。AD-09 |
| API-RP-03 | PATCH `/admin/report-cases/{caseId}` | CasePatch | MutationResult | 未終了案件の状態・優先度。対応済みは409。AD-09 |
| API-RP-04 | POST `/admin/report-cases/{caseId}/assignment` | `{expectedVersion,assigneeId}` | MutationResult | 最新状態で対応可能な担当1人を設定。引継ぎ待ちは学校のみ。AD-09／AD-16 |
| API-RP-05 | POST `/admin/report-cases/{caseId}/notes` | `{expectedVersion,note}` | MutationResult | 未終了・権限内案件へReason型の対応メモを追記。AD-09 |
| API-RP-06 | GET `/admin/report-cases/{caseId}/actions` | 一覧条件 | `List<ReportAction>` | 親案件と同じ取得権限。AD-09 |
| API-RP-07 | GET `/admin/report-cases/{caseId}/reports` | 一覧条件 | `List<ReportSubmission>` | 通報者情報と削除済み対象の制限を適用。AD-09 |
| API-RP-08 | GET `/admin/report-cases/{caseId}/evidence` | 一覧条件 | `List<EvidenceSummary>` | 削除済み対象の証拠は学校のみ。AD-09／AD-17 |
| API-RP-09 | GET `/admin/report-cases/{caseId}/evidence/{evidenceId}` | caseId、evidenceId | EvidenceSnapshot | 案件と証拠の関連・現在の削除状態・期限を確認。AD-17 |
| API-RP-10 | GET `/admin/report-cases/handoffs` | 一覧条件 | `List<ReportCaseSummary>` | 学校管理者のみ。未終了の引継ぎ待ち。AD-16 |
| API-RP-11 | GET `/admin/report-cases/{caseId}/assignment-candidates` | 一覧条件 | `List<AssigneeCandidate>` | 同案件の割当権限があり、未終了であること。AD-09／AD-16 |

CasePatchは `{expectedVersion,status?,priority?}` で、status・priorityの少なくとも1つを指定する。statusはunhandled／in_progress／closed、priorityはunset／normal／high。未終了案件の間で状態を変更でき、closedへ遷移すると以後の状態・優先度・担当・メモ・案件に結び付ける措置の変更を拒否する。別の未終了案件や独立した対象管理操作には、その対象の権限を適用する。

引継ぎ待ちを学校管理者がclosedへ変更する場合は、assigneeIdを実行者に設定し、handoffPending=false・closedAtの設定・対応履歴・監査を同時確定する。事前に別の担当設定APIを呼ぶことを完了の必須条件にしない。

assigneeId=nullは利用者の入力として許可しない。担当者の停止・プロフィール非表示・権限解除や、対象の削除・学校専用化で担当不能になった場合の未割当はシステムの引継ぎ処理だけで作る。割当候補APIが返した後も、割当時に資格を再確認する。closedAtは閉じた時刻を保持し、案件の保存期限をその時刻から1年とする。閲覧専用でも、現在の対象権限・学校専用制限・証拠の削除状態は取得時に適用する。

| DTO | フィールド・返却条件 |
|---|---|
| ReportCaseSummary | id、target={type,id,subjectUserId,label/null,sourceState}、status、priority、assignee:PublicAuthor/null、handoffPending、schoolOnly、reportCount、version、createdAt、updatedAt、closedAt/null。labelは現在取得できる公開名・タイトルのみ |
| ReportCase | ReportCaseSummaryの全フィールド、anonymousWriter={alias,author:PublicAuthor}/null、capabilities={canUpdate,canAssign,canAddNote,canViewEvidence,canViewIdentity}。anonymousWriterは対象が匿名のチャンネル・コメントの場合だけ設定し、案件を閲覧できる管理者に記号と実際の書き手を示す。通報本文・証拠本文は専用APIから取得 |
| ReportAction | id、actor:PublicAuthor/null、systemAction、actionType、beforeState、afterState、note/null、noteRedacted:boolean、createdAt。beforeState／afterStateは状態・優先度・担当等の許可した変更項目のみ |
| ReportSubmission | id、reason、detail/null、detailRedacted:boolean、reporter:PublicAuthor、createdAt。学校管理者の本人確認情報はAPI-US-03で別取得 |
| AssigneeCandidate | userId、displayName、roles、userVersion。案件を現在対応可能な有効管理者だけ |
| EvidenceSummary | id、targetType、capturedAt、sourceDeleted:boolean、retentionExpiresAt/null。本文なし |
| EvidenceSnapshot | EvidenceSummaryの全フィールド、content。questionはtitle・bodyMarkdown・authorLabel、responseはbodyMarkdown・authorLabel・kind・questionId・parentResponseId、profileは取得可能な公開プロフィール項目、accountは公開名・利用者ID・基本所属の情報だけ。channelはname・description・writerLabel、channel_commentはbody・writerLabel・channelId（writerLabelは匿名なら記号、それ以外は公開名） |

アプリ管理者は閲覧可能な通常案件の通報者公開名・IDまで。本人確認情報を結合して返さない。対象が削除済みの場合は、アプリ管理者向けReportSubmission.detailとReportAction.noteをnullにし、それぞれのRedactedフラグをtrueとする。引用された削除済み本文から証拠閲覧を迂回させない。削除済み証拠の取得は担当者本人でも学校管理者だけ。

証拠はcaseIdとの関連付けを確認して返す。他の案件のevidenceIdを指定しても取得できない。対象の親投稿が削除済みの場合に、残存回答の証拠へ削除済み親本文を追加しない。証拠の保存期限は同じtargetIdの関連全案件に基づき、未終了案件があれば期限を確定しない。案件1年・削除済み証拠180日・操作ログ1年の期限は独立して判定する。

## 14. 卒業区分変更・監査・管理ホーム

| API ID | メソッド・パス | 入力 | 成功data | 認可・関連画面 |
|---|---|---|---|---|
| API-GR-01 | GET `/admin/graduation/candidates` | 一覧条件、mode=graduate/correction、q、department、graduationYear | `List<GraduationCandidate>` | 学校のみ。graduateは卒業予定の在校生、correctionは在校生・卒業生。AD-13 |
| API-GR-02 | POST `/admin/graduation/changes` | GraduationBatch | 201 MutationResult、state=applied、affectedCount | 学校のみ、全対象を原子的に変更。AD-13 |
| API-GR-03 | POST `/admin/graduation/corrections` | GraduationCorrection | 201 MutationResult、state=corrected、affectedCount=1 | 学校のみ、在校生／卒業生内の指定修正。AD-13 |
| API-GR-04 | GET `/admin/graduation/changes` | 一覧条件、userId、batchId | `List<GraduationChange>` | 学校のみ。AD-13 |
| API-AD-01 | GET `/admin/dashboard` | なし | AdminDashboard | 有効な管理者、対応可能な対象だけ。AD-01 |
| API-LOG-01 | GET `/admin/audit-logs` | 一覧条件 | `List<AuditLog>` | 学校のみ。AD-14（補完設計案） |
| API-LOG-02 | GET `/admin/audit-logs/{logId}` | logId | AuditLog | 学校のみ、操作から1年未満。AD-14（補完設計案） |

GraduationBatchは `{targets:[{userId,expectedVersion}],confirmed:true}`。1〜100人、IDの重複不可。全対象が現在もstudentかつisGraduating=trueであることを確認し、baseRole=alumni・isGraduating=falseへ変更する。1人でも版・資格が違えば全体を409として確定しない。上限を超える人数は別操作として対象を選び直す。

GraduationCorrectionは `{userId,expectedVersion,baseRole,isGraduating,confirmed:true}`。baseRoleはstudent／alumni。alumniでisGraduating=trueは422。現在の対象もstudent／alumniに限定し、staff・管理権限・利用者IDを変更しない。指定した新状態と変更前の状態を履歴へ残す。

| DTO | フィールド・返却条件 |
|---|---|
| GraduationCandidate | userId、displayName/null、baseRole、isGraduating、department、entryYear、graduationYear、version。プロフィール非表示中は公開版がないためdisplayNameをnullとし、審査前の表示名を返さず、検索・並び順にも使わない。nullの候補は最後にuserId昇順で並べる |
| GraduationChange | id、batchId、userId、actor:PublicAuthor、changeKind=graduation/correction、before={baseRole,isGraduating}、after={baseRole,isGraduating}、createdAt |
| AdminDashboard | counts={noticeRequests,eventRequests,unhandledReports}、navigation={canViewNotices,canViewEvents,canViewReports,canViewUsers,canViewGraduation,canViewAuditLogs,canViewProfileReviews,canViewHandoffs} |
| AuditLog | id、actor:PublicAuthor/null、systemAction、actionType、target={type,id}、beforeState、afterState、publicReason/null、createdAt。beforeState／afterStateは操作ごとの状態・所属・権限フラグ等の許可した差分だけ |

管理カードは自己審査できない自己申請と、閲覧・対応できない通報案件を集計から除外する。学校管理者の未対応件数には、学校専用・引継ぎ待ちの未対応案件も含める。登録申請カード、直近案件詳細、リアルタイム自動更新はPoC対象外。

監査ログのAPIは取得だけを定義し、編集・削除を公開しない。秘密値・ハッシュ・セッショントークン・投稿本文・本人確認情報をログのbeforeState／afterStateへコピーしない。

## 15. 画面とAPIの対応

41管理単位の対応を示す。すべての認証後画面でAPI-COM-01による利用状態確認を共有し、ログアウトはAPI-AUTH-03を利用する。表のIDは本書のAPI ID。

| 画面ID | 主なAPI |
|---|---|
| AU-01 | API-AUTH-01〜03、API-AUTH-06〜07、API-COM-01、API-COM-03 |
| AU-06 | API-SET-01〜02、API-AUTH-03 |
| GE-01 | API-COM-02、API-NT-02 |
| GE-02 | API-PRO-01〜02 |
| GE-03 | API-PRO-03、API-MD-01 |
| GE-04 | API-PRO-04 |
| GE-05 | API-QA-13、API-QA-04、API-QA-09 |
| GE-06 | API-NT-01〜04 |
| GE-07 | API-COM-01、API-COM-03〜05、API-AUTH-04〜05 |
| QA-01 | API-QA-01〜02 |
| QA-02 | API-QA-04、API-QA-06〜12、API-MD-01、API-AQ-01〜02 |
| QA-03 | API-QA-01、API-QA-03〜05 |
| CH-01 | API-CH-01 |
| CH-02 | API-CH-03〜09、API-MD-01、API-ACH-01〜03 |
| CH-03 | API-CH-02 |
| NO-01 | API-NO-02 |
| NO-02 | API-NO-04 |
| NO-03 | API-NO-01、API-NO-03、API-NO-05、API-NO-07、API-NO-09、API-NO-11 |
| NO-04 | API-NO-06〜08、API-NO-12 |
| NO-05 | API-NO-08〜11 |
| EV-01 | API-EV-01 |
| EV-02 | API-EV-03 |
| EV-03 | API-EV-02、API-EV-04、API-EV-06、API-EV-08〜09、API-EV-11 |
| EV-04 | API-EV-05〜07、API-EV-12 |
| EV-05 | API-EV-07〜11 |
| MD-01 | API-MD-01 |
| AD-01 | API-AD-01 |
| AD-04 | API-AN-01、API-AN-04 |
| AD-05 | API-AN-02〜03、API-AN-05〜06 |
| AD-06 | API-AE-01、API-AE-04 |
| AD-07 | API-AE-02〜03、API-AE-05〜06 |
| AD-08 | API-RP-01 |
| AD-09 | API-RP-02〜09、API-RP-11、API-AQ-01〜02、API-ACH-01〜02、API-US-04〜05 |
| AD-10 | API-US-01 |
| AD-11 | API-US-02〜06、API-US-08 |
| AD-12 | API-US-07、API-US-09 |
| AD-13 | API-GR-01〜04 |
| AD-14 | API-LOG-01〜02。補完設計案を実装する場合 |
| AD-15 | API-PR-01〜03 |
| AD-16 | API-RP-10〜11、API-RP-04、API-RP-03 |
| AD-17 | API-RP-08〜09、本人確認情報が必要な場合のみAPI-US-03 |

AU-02〜05、AD-02、AD-03は予約ID。PoCの画面・APIを追加しない。AD-12は2026-12-23の決定（#167）でアカウント発行に使う。アカウントの発行・再発行のHTTP APIは、学校管理者専用のAPI-US-07〜09だけとする。未ログインで使える発行・登録・再発行の申請のAPIは作らず、パスワードの設定は、学校管理者が発行した設定用リンクを持つ人だけができるようにする（API-SET-01・02、画面AU-06）。学校管理者を対象とする発行・再発行は、開発担当のコマンドだけで行う。

## 16. 呼出例と更新結果

### 卒業生のお知らせ新規申請

`POST /api/v1/notices`。認証Cookie、Content-Type、許可したOrigin、`Idempotency-Key: 0f68488a-6c9b-4d3c-a799-8821f96998c1`を付ける。

```json
{
  "title": "進路相談会のお知らせ",
  "body": "卒業生による進路相談会を開催します。",
  "categoryCode": "general"
}
```

201の応答例。

```json
{
  "data": {
    "operationId": "a6fb6940-c297-4371-b548-af877bc4df9c",
    "resource": { "type": "notice_request", "id": "7181d057-91ca-484b-8146-c39b15d49e6a" },
    "version": 1,
    "state": "pending",
    "committedAt": "2026-11-12T03:00:00.000Z"
  },
  "meta": {
    "requestId": "7b19476f-4c67-4b49-84dc-fc0be40da952",
    "serverTime": "2026-11-12T03:00:00.000Z"
  }
}
```

画面はAPI-NO-09で申請を取得し、resourceIdを使ってNO-04内の申請詳細を開く。同じキー・本文の再送には同じoperationId・resource・version・state・committedAtを返す。meta.requestId・serverTimeは現在の応答値、meta.replayed=trueとする。

### 更新結果の対象

MutationResult.versionはresourceが示す対象の版とする。複数の対象を同時に変更した場合も、画面が次に取得する主対象を1つ指定し、他の対象の最新値は再取得する。

| 操作 | resource.typeとid | version・state |
|---|---|---|
| 本人プロフィール保存 | profile、本人userId | profiles.version、public/hidden。再公開審査はMyProfile.reviewで取得 |
| Q&A作成・編集・削除・管理非表示 | questionまたはresponse、投稿ID | 本体version、publicationState。解決状態変更だけopen/resolved |
| 職員のお知らせ・イベント作成／内容更新 | noticeまたはevent、本体ID | 本体version、public。強制非表示中の内容更新はhidden |
| 審査が必要な新規・編集・再申請、申請中修正・取り下げ・決定 | notice_requestまたはevent_request、申請ID | 申請version、pending/withdrawn/approved/rejected |
| お知らせ削除、イベント中止、公開管理の非表示・復元 | noticeまたはevent、本体ID | 本体version、deleted/cancelled/hidden/public |
| 利用者停止・プロフィール非表示・管理権限変更 | user、対象userId | community_users.version、各APIの結果状態。プロフィール非表示は関連profiles.versionも更新し再取得 |
| プロフィール再公開決定 | profile_review、審査ID | 審査version、approved/rejected |
| 案件の状態・担当・メモ更新 | report_case、案件ID | 案件version、更新後の案件status |
| 通知既読 | notification、通知ID | null、read |
| 卒業一括変更・指定修正 | graduation_batch、batchId | null、applied/corrected。履歴APIでbatchIdを指定して取得 |
| アカウントの発行・一括再発行 | account_batch、batchId | null、issued/reset。affectedCountに発行・再発行した人数 |
| 利用者ごとの再発行 | user、対象userId | community_users.version、reset |
| 本人のパスワード変更 | user、本人userId | community_users.version（変更しない）、changed |
| 設定用リンクによるパスワードの設定 | user、対象userId | community_users.version（変更しない）、set |
| パスキーの削除 | passkey、パスキーID | null、deleted |

### 引継ぎ待ち案件の完了

`PATCH /api/v1/admin/report-cases/{caseId}` に新しい再送キーと次の本文を送る。

```json
{ "expectedVersion": 7, "status": "closed" }
```

学校管理者が実行した場合、同じトランザクションで担当を実行者へ設定し、引継ぎ待ち解除・closedAt設定・版更新・履歴・監査・再送記録を確定する。途中で失敗すればすべて確定しない。以後、新しいキーでメモ・担当・優先度・状態を変更する要求は409 CASE_CLOSED。同じ完了操作の正しい再送だけは、現在の取得資格を確認して最初の結果を返す。

### 卒業区分の指定修正

`POST /api/v1/admin/graduation/corrections` の例。卒業生から卒業予定の在校生へ修正する場合。

```json
{
  "userId": "poc-student-01",
  "expectedVersion": 4,
  "baseRole": "student",
  "isGraduating": true,
  "confirmed": true
}
```

利用者ID・過去投稿・プロフィール版・管理権限は維持し、変更前後とchangeKind=correctionを履歴へ保存する。履歴1件の単純な取り消しを条件とせず、学校管理者が指定した区分へ修正する。

## 17. 実装時の受入確認

以下は実装後にAPI・DBを含めて確認する項目。本書の作成時点ではAPIの実装・実行試験は行っていない。

| 確認対象 | 期待結果 |
|---|---|
| 認証入口 | 未認証401（未ログインで使うAPI-AUTH-01・06・07、API-SET-01・02を除く）、発行／学校確認未完了403。停止中は本人状態案内・ログアウトだけ許可。パスワード変更が必要な利用者は、本人状態案内・パスワード変更・ログアウトだけ許可。内部メール・ハッシュを業務DTOへ漏らさない |
| 認証の許可経路 | SDKの必要経路だけ利用可能。登録・回復・メールログイン等の直接呼出しで学校発行を迂回できない |
| Cookie・更新保護 | HTTPS Cookieと固定8時間期限を確認。不正／欠落Origin、JSON以外、未知フィールド、過大本文を拒否 |
| 入力・HTTPメソッド（Issue #2のAC-03） | タイトル・本文にエスケープしたNULや単独のサロゲートがあればフィールド付きの422を返す。2節に列挙したNext.jsの対応メソッドのうち、対象ルートで未定義のメソッドに405と `Allow` を返す。`HEAD` は本文なしで確認する |
| 対象の認可 | 本人用ID、他案件の証拠ID、学校専用対象を差し替えても取得・変更できない。403／404の前に固有の状態・版番号を漏らさない |
| 詳細公開設定 | self項目を一般プロフィール・検索・件数・審査・証拠へ混ぜない。表示名や本文を安全に表示し、Markdownの生HTMLを実行しない |
| プロフィール非表示 | 検索除外、新規・編集・アプリ管理操作の拒否。本人修正・既存投稿削除・通常閲覧・通報・通知既読は許可。学校管理者は非表示操作対象外 |
| 審査競合 | 同じ版を2人が審査しても一方だけ確定。イベント／プロフィールの申請修正後、旧版の審査は409。自己審査を拒否 |
| 公開版と申請版 | 編集申請のpending・rejected・withdrawnで旧公開版を維持。一般API・検索へ申請本文を返さず、承認で強制非表示を解除しない |
| 取り下げ通知・履歴 | お知らせ管理者には本文を返さず状態案内だけ。本人は履歴を閲覧でき、取り下げからの再開・コピーはできない |
| Q&A削除 | 親本文を隠し、残存する子を個別認可。削除済み親への直接投稿を拒否し、子を連鎖削除しない。アプリ管理者投稿の管理措置は学校のみ |
| イベント時刻 | JSTの当日／翌日境界、終了指定なし、ロック待ち中の終了を確認。終了・中止時にpending編集を取り下げ、内容編集・中止理由変更を拒否 |
| 通報統合・完了 | 同一対象への同時通報でも未終了案件は最大1件。対応済み案件は閲覧専用。後続通報は新案件。引継ぎ待ち完了で実行者を担当設定 |
| 即時の権限変更 | 停止・非表示・管理権限解除後の旧タブや再送でも拒否。担当不能な未終了案件を引継ぎ、一般利用資格と管理権限を混同しない |
| 期限 | 削除お知らせ180日、案件1年、削除済み証拠180日、ログ1年の境界で一覧・詳細・履歴・通知経由を検査。削除証拠は担当者でも学校のみ |
| 再送・障害 | 通信切断後の再送で二重投稿・二重履歴・二重通知なし。同じキーの別本文は409。途中失敗は業務変更と記録をまとめてロールバック |
| 一覧 | 権限外対象を件数・カーソルへ含めない。条件変更したカーソルを拒否。同値の並び、同時更新、ページ間の権限変更を確認 |
| 卒業変更 | 全対象の版・資格を確認し、1人の競合で全体を未確定にする。指定修正の前後・操作者・区分を保存し、職員・管理権限を変更しない |

## 18. 実装順と残る確認

| ロードマップ段階 | 本書から実装する契約 |
|---|---|
| 03 開発基盤 | Route Handlers、共通JSON・エラー、入力スキーマ、Origin保護、認可サービス、DBトランザクション・再送記録の共通処理 |
| 04 ログイン・権限・プロフィール | AUTH・COM-01・PRO・GR、関連するUS・PR。SDK経路と生成認証モデルの照合、架空アカウントの発行・再発行コマンド |
| 05 Q&A | QA、MD・AQの必要部分、通知生成。最初の通報受領と管理非表示を接続 |
| 06 お知らせ | NO・AN。新規・編集審査、旧版維持、削除の期限 |
| 07 イベント | EV・AE。審査中修正、開催時刻、中止・終了の同期 |
| 08 安全管理・監査 | RP・US・PR・AQの全条件と引継ぎ、学校専用取得、採用する場合はLOG |
| 09 通知・ホーム | COM-02・NTを含め全導線を接続 |
| 10 総合検証・実演 | 17節の条件を架空データとAPI・DBで検証し、実演手順を確認 |
| アカウント発行・パスワード・パスキー（#167、2026-12-23追加） | #169（API-COM-03、MeState、ログインIDごとの制限）→ #170（API-US-07〜09、API-SET-01〜02）→ #171（API-AUTH-04〜07、API-COM-04〜05）の順。20節の受入確認を含む |
| チャンネル（#130、2026-12-18追加） | CH・ACH、MD-01・RP・NTのチャンネル対象。19節の受入確認を含む |

Next.js・Better Auth等の正確な採用バージョンと生成モデルは基盤構築時に固定する。SDKの経路・戻り値・Cookie設定は固定版の公式仕様と照合する。差異があれば認証の接続部分を更新し、本書の業務認可を維持する。

認証回数制限の閾値は技術決定書5節のとおり送信元IPごとに60秒あたり300回とし、最初の試行を起点とする固定の時間窓で数える。ログインIDごとの失敗回数の制限（15分に10回）を併用する。どちらも複数実行環境で同じ制限になるようDB保存を使用し、制限超過時の429・Retry-Afterとログイン失敗表示を確認する。

OP-05等の学校協議事項とOP-08の正式カテゴリー名は原資料で管理する。PoCの架空データと仮カテゴリーで実装できる契約を本書に定義済み。実データを使う段階では学校側の決定を反映する。将来の外部クライアント、ファイル添付、公開登録、MFA等を必要とする場合は、PoCとは別にAPI契約を追加する。

## 19. チャンネル（2026-12-18追加）

[#130](https://github.com/after-school-project/team-b/issues/130)の決定によるチャンネル（画面ID CH-01〜03、要件ID CH-01〜13）のAPI。停止中の利用者は、本人削除を含めてすべてのチャンネルのAPIを利用できない（403 ACCOUNT_SUSPENDED）。以下のパスはすべて `/api/v1` 配下。認可は[共通認可条件表](./After_School_Project_PoC_共通認可条件表_v0.1.md)3.1節、保存は[DB・ER設計書](./After_School_Project_PoC_DB・ER設計書_v0.1.md)4.1節に従う。

| API ID | メソッド・パス | 入力 | 成功data | 認可・関連画面 |
|---|---|---|---|---|
| API-CH-01 | GET `/channels` | activity=active/inactive（既定active）、limit、cursor | `List<ChannelListItem>` | 非停止の承認済み利用者。公開中のチャンネルだけ。CH-01 |
| API-CH-02 | POST `/channels` | `{name,description?,anonymous}` | 201 MutationResult、state=public | 全所属・プロフィール公開中。CH-03 |
| API-CH-03 | GET `/channels/{channelId}` | channelId | ChannelView | 公開中は全員。非表示は作成者・管理できる管理者だけ中身を返し、それ以外と削除済みは状態案内。CH-02 |
| API-CH-04 | POST `/channels/{channelId}/deletion` | `{expectedVersion,confirmed:true}` | MutationResult、state=deleted | 作成者本人・既定以外・未削除。プロフィール非表示中も可。CH-02 |
| API-CH-05 | GET `/channels/{channelId}/comments` | limit、cursor、anchorCommentId? | `List<ChannelCommentView>` | 親のチャンネルの中身を取得できること。CH-02 |
| API-CH-06 | POST `/channels/{channelId}/comments` | `{body,anonymous}` | 201 MutationResult、state=public | 全所属・プロフィール公開中、チャンネルが公開中。CH-02 |
| API-CH-07 | POST `/channel-comments/{commentId}/deletion` | `{expectedVersion,confirmed:true}` | MutationResult、state=deleted | 書き手本人・未削除。プロフィール非表示中も可。親チャンネルの中身を取得できること（親が非表示の間、作成者以外は404）。CH-02 |
| API-CH-08 | GET `/channel-comments/{commentId}` | commentId | ChannelCommentView | 通知・通報案件から示すコメント。親のチャンネルの中身を取得できること。CH-02 |
| API-CH-09 | POST `/channels/{channelId}/anonymous-alias` | `{}` | MutationResult、state=reserved（初回・確保済みとも200） | 全所属・プロフィール公開中、チャンネルが公開中。学校管理者は不可。匿名のスイッチをオンにしたときに、送信前に本人の記号を表示するために使う。CH-02 |
| API-ACH-01 | POST `/admin/channels/{channelId}/visibility` | VisibilityChange | MutationResult、state=hidden/public | 有効な両管理者。作成者がアプリ管理者なら学校のみ。既定・削除済みは不可。CH-02／AD-09 |
| API-ACH-02 | POST `/admin/channel-comments/{commentId}/visibility` | VisibilityChange | MutationResult、state=hidden/public | 有効な両管理者。書き手がアプリ管理者なら学校のみ。削除済みは不可。CH-02／AD-09 |
| API-ACH-03 | GET `/admin/channels/{channelId}/anonymous-writers/{alias}` | channelId、alias | AnonymousWriter | 学校管理者のみ。匿名で作成・書き込みに使われた記号だけ（確保しただけの記号は404）。監査ログに記録しない（OP-11）。CH-02 |

### 入力

- name：前後空白を除いて1〜20文字、改行なし。削除済みでない他のチャンネルと、NFKC正規化・英字の小文字化をした名前が一致すれば422（fieldsのcodeは `duplicate`）。
- description：省略・null・空文字列可、最大100文字、改行なし。空文字列はnullへ正規化する。
- body：空白のみを拒否、最大500文字のプレーンテキスト。改行はLFへ正規化する。HTTP／HTTPSのURLは表示時にリンクにし、外部サイトの情報の取得はしない。
- anonymous：boolean必須。文字列から変換しない。学校管理者がtrueを送った場合は403 FORBIDDENとし、作成・書き込みを確定しない（API-CH-09も同じ）。画面は学校管理者に匿名のスイッチ・チェックボックスを出さない。
- VisibilityChangeは11節と同じ。チャンネル・コメントのhiddenは本人向け通知の理由を必須とし、publicへの復元理由は任意。sourceCaseIdは案件の対象そのもののチャンネル・コメントに限る。
- 文字数の数え方・NULと単独のサロゲートの拒否は3節の共通型と同じ。

### 一覧と並び

- API-CH-01は `COALESCE(最後の書き込み日時, 作成日時)` の降順・ID降順。activity=activeはその日時がDBの現在時刻から30日以内、inactiveは30日を過ぎたもの。totalCountは同じ区分の公開中のチャンネル数。
- API-CH-05は新しい順（createdAt降順・ID降順）にページングし、画面は古い順に並べ替えて表示する。anchorCommentIdを指定した場合は、そのコメントを含むページを返す（通報案件・通知から開いたとき）。削除・非表示のコメントも跡として同じ並びに含める。

### DTO

| DTO | フィールド・返却条件 |
|---|---|
| ChannelWriter | `{anonymous:false,author:PublicAuthor,isSelf}` または `{anonymous:true,alias,isSelf}`。匿名では利用者ID・表示名・所属を返さない。isSelfは閲覧者本人の書き込みならtrue |
| ChannelListItem | id、name、builtin、lastActivityAt。説明・作成者・件数を含めない |
| ChannelView | id、publicationState=public/hidden/deleted、builtin、name/null、description/null、creator:ChannelWriter/null、createdAt/null、lastActivityAt/null、version/null、myAlias/null、deletionImpact={otherWritersCommentCount}/null、capabilities={canComment,canDelete,canReport,canHide,canRestore,canRevealWriter}。中身を返さない状態案内では、id・publicationState・builtin以外をnullにする。既定のチャンネルのcreatorはnull。myAliasは閲覧者本人がこのチャンネルで確保済みの記号で、未確保ならnull（GETでは記号を作らない）。deletionImpactはcanDelete=trueのときだけ返し、同じ応答のversionの時点の件数とする |
| ChannelCommentView | id、channelId、publicationState=public/hidden/deleted、writer:ChannelWriter/null、body/null、createdAt、version/null、capabilities={canDelete,canReport,canHide,canRestore,canRevealWriter}。削除済みと、本文を見られない非表示はwriter・body・versionをnullにする |
| AnonymousWriter | channelId、alias、userId、displayName/null、baseRole。表示名はプロフィール非表示中ならnull。本人確認情報を含めない |

匿名の書き込みでも、canDelete・canHide等の判定はDB上の実際の書き手で行う。一般利用者向けのDTOに書き手の利用者IDを含めず、本人の判定結果だけをisSelfとcapabilitiesで返す。

### 状態と副作用

- 匿名の記号は、作成・書き込みで匿名を選んだとき、またはAPI-CH-09を呼んだときに、そのチャンネルで初めてなら生成し、以後は同じ記号を使う。同じ人の別のチャンネルの記号とは重ならない。画面は、匿名のスイッチをオンにしたときにChannelView.myAliasがnullならAPI-CH-09を呼び、成功したらAPI-CH-03を取得し直してmyAliasを入力欄の下に表示する。記号の確保だけでは書き込み・通知・last_commented_atの更新は起きない。作成・書き込みのMutationResult.resourceはchannelまたはchannel_comment。
- API-CH-09は他の業務POSTと同じくIdempotency-Keyを必須とし、MutationResultを返す。resourceは `{type:"channel_alias",id:channelId}`、versionはnull、stateはreserved。記号の値は応答に含めず、ChannelView.myAliasから取得する。初回の確保も確保済みの再呼出しも200とし、確保済みなら記号を作り直さない。記号の保存後に応答が失われた場合、同じキーの再送は最初のMutationResultと200をmeta.replayed=trueで返し、新しいキーで呼び直しても確保済みとして200を返す。どちらの場合も記号は1つのまま。
- 匿名の書き手の確認（API-ACH-03）の対象は、そのチャンネルで実際に匿名で使われた記号に限る。具体的には、匿名で作成したチャンネルの作成者の記号か、匿名のコメントが1件以上ある記号（本人削除・非表示のコメントを含む）。API-CH-09で確保しただけで匿名の作成・書き込みがない記号は404 NOT_FOUNDとし、記号が確保されていることも返さない。
- コメントの書き込みは親チャンネルのversionも増やす。API-CH-04のexpectedVersionが現在のversionと違えば409 VERSION_CONFLICTとし、画面はチャンネルを取得し直して、最新のdeletionImpactで確認を示し直す。確認していない書き込みを含めて削除しない。
- チャンネルの本人削除では配下のコメントの状態を変えず、親の削除によって取得できなくする。配下のコメントは、親チャンネルが削除済みなら削除済みとして扱い、証拠のsourceDeleted、アプリ管理者向けのReportSubmission.detail・ReportAction.noteの伏せ字、削除済み証拠を学校管理者だけに返す判定に含める（13節）。
- 本人削除の対象（チャンネルの削除では配下のコメントを含む）が通報されていれば、同じトランザクションで証拠を保全し、担当アプリ管理者の未終了案件を引継ぎ待ちへ移す（10節・13節）。管理者の非表示は削除ではないため、Q&Aの非表示と同じく案件の引継ぎをしない。
- 非表示では作成者・書き手へchannel_hiddenの通知を作る。復元と、作成・書き込み・本人削除では通知を作らない。非表示・復元は監査ログに記録する。
- API-ACH-03は取得だけで、監査ログ・通知・履歴を作らない。2026-12-12の決定による例外で、学校の個人情報の扱いとの整合はMVP要件OP-11で確認する。
- 停止中は他の業務APIと同じく403 ACCOUNT_SUSPENDED。プロフィール非表示中の作成・書き込みは403 PROFILE_WRITE_RESTRICTED。非表示・削除済みのチャンネルへの書き込みは409 STATE_CONFLICT。

### 受入確認

| 確認対象 | 期待結果 |
|---|---|
| 匿名 | 一般利用者向けの一覧・詳細・コメント・通知・エラーに、匿名の書き手の利用者ID・表示名・所属が含まれない。同じチャンネルで同じ記号、別チャンネルで別記号（同じ人の記号が重ならない） |
| 記号の確保 | API-CH-09で送信前に記号を確保でき、その後の匿名の書き込みが同じ記号になる。GETでは記号が作られない。同じキー・新しいキーのどちらで再送しても200で記号は1つのまま。確保しただけの記号は匿名の書き手の確認で404になる |
| 学校管理者の匿名 | 学校管理者の匿名での作成・書き込み・記号の確保が403になる。匿名の書き込み・チャンネルのcanReportは、書き手によって変わらない |
| 削除の確認 | 確認の後に他の人が書き込んだら、チャンネルの削除が409になり、件数を示し直す |
| 親の削除と通報 | 親チャンネルの削除後、配下のコメントの案件で、アプリ管理者に証拠・通報詳細・対応メモの本文が返らない |
| 非表示の親とコメントの削除 | 親チャンネルが非表示の間、作成者以外の書き手のコメントの本人削除は404になり、復元後は削除できる |
| 非表示と引継ぎ | アプリ管理者が担当案件のコメントを非表示にしても、案件は引継ぎ待ちにならず対応を続けられる |
| 匿名の書き手の確認 | 学校管理者だけが取得でき、アプリ管理者・一般利用者は403。監査ログが増えない |
| 既定のチャンネル | 削除・非表示・通報を拒否し、配下のコメントは通報・非表示できる |
| 一覧 | 非表示・削除済みを一覧・件数・区分に含めない。30日の境界で区分が変わり、書き込みで通常の一覧へ戻る |
| 削除・非表示 | 削除済みチャンネルの名前・コメントを返さない。非表示の本文は本人と管理できる管理者だけ。アプリ管理者本人の書き込みはアプリ管理者が非表示にできない |
| 名前の重複 | 削除済みでない名前との重複を422。並行作成でも重複が確定しない |
| 再送 | 書き込み・作成の再送で二重に作成しない |

## 20. アカウント発行・パスワード・パスキー（2026-12-23追加）

[#167](https://github.com/after-school-project/team-b/issues/167)の決定（ロードマップCR-15、技術決定書TECH-05〜11）によるAPI。認可は[共通認可条件表](./After_School_Project_PoC_共通認可条件表_v0.1.md)2節・4節、保存は[DB・ER設計書](./After_School_Project_PoC_DB・ER設計書_v0.1.md)3節・7節に従う。在校生・卒業生も学校管理者が発行できるのはPoC限定で、MVPの要件（AUTH-03、要件ID AC-12）は変えない。

### 入力

| 型名 | フィールド・検証 |
|---|---|
| AccountIssue | `{accounts:[AccountEntry],schoolVerified:true,confirmed:true}`。1〜100人。1人ずつの発行でも同じ形を使う。schoolVerifiedは、全員の利用資格を学校で確認済みであることの確認 |
| AccountEntry | username、displayName、baseRole、isGraduating、privateRealName、schoolReference、department/null、entryYear/null、graduationYear/null。schoolManager・appManagerなど、これ以外のフィールドは422 |
| PasswordChange | `{currentPassword?,newPassword}`。currentPasswordを省略できるのは、パスキーでログインしてから10分以内のときだけ |
| PasswordSetup | `{token,newPassword}`。tokenは、設定用リンクの `#` より後ろの文字列 |

- username：小文字英数字とアンダースコアの3〜30文字。大文字を小文字へ自動で直さず、422とする。同じ要求の中の重複は422（fieldsのcodeは `duplicate`）。
- displayName：3節と同じ1〜50文字。privateRealName・schoolReference：前後空白除去後1〜100文字。いずれも改行・NUL・単独のサロゲートを拒否する。
- department：「高度専門士情報科」「情報技術科」のどちらか。未設定はnull。それ以外は422（fieldsのcodeは `invalid`）。
- baseRole：student／alumni／staff。isGraduating=trueはstudentだけ。
- entryYear・graduationYear：入学年度・卒業年度を4桁の整数で受け取る。未設定はnull。入学年度は2023から来年度まで、卒業年度は2024から4年度先まで。両方あるときは、入学年度が卒業年度以前であること。年度は日本時間の4月始まりで、受け取った時点の日付から計算する（2026年12月なら、入学は2023〜2027、卒業は2024〜2030）。
- 学科名と年度の範囲は1か所に定義し、画面の選択肢・CSVの確認・サーバーの検証で共通に使う。DBの列の型と、開発担当のコマンドの入力条件は変えない。
- newPassword：12〜128文字。文字数は、他の入力と違いUTF-16単位（JavaScriptの `String#length`）で数える。ログイン画面と認証ライブラリの数え方にそろえ、設定できたのにログインできないパスワードを作らないため。API-AUTH-01の入力検証も、#169で同じ数え方へ変更する（技術決定書4節）。拒否する条件は技術決定書4節のとおり。前後の空白を除かず、入力されたまま扱う。
- API-US-07の本文上限は256 KiBとする。各項目を上限まで入力した100人分は、UTF-8で4バイトの文字だけなら約120 KiBで共通の128 KiBに近く、JSONで `\u0001` のように6バイトで表す制御文字だけなら約169 KiBになり、受け付ける条件の入力でも413になるため。他の業務APIの上限は変えない。

### 出力

| DTO | フィールド・返却条件 |
|---|---|
| SetupLinkResult | operation:MutationResult、links:[{userId,username,displayName/null,baseRole,privateRealName,setupUrl}]/null、expiresAt/null、skipped:[{username,reason}]/null。linksとexpiresAtは最初の成功応答だけで返し、再送ではnull。expiresAtは、その操作で発行した全員に共通の期限。skippedはAPI-US-09だけで使い、他と再送ではnull。username・displayName・baseRole・privateRealNameは、リンクを発行したトランザクションでDBから読んだ値とする。displayNameはプロフィール非表示中ならnullとし、審査前の表示名を返さない。渡す相手の確認には、登録済みの実名とログインIDを使う |
| PasskeySettings | passkeys:[{id,name,createdAt}]、canRegister、currentPasswordRequired、recentLoginExpiresAt/null。canRegisterは、ログインから10分以内で10件未満のときtrue。currentPasswordRequiredは、API-COM-03でcurrentPasswordが必要ならtrue。recentLoginExpiresAtは、ログインから10分の期限で、過ぎていればnull。公開鍵・認証器の識別情報を返さない |

setupUrlは、アプリの正規URLに `/setup#<トークン>` を付けたもの。この応答のほかのどこからも取得できない。サーバーのログ・エラー・監査ログ・再送記録に、リンクとトークンを含めない。

画面は、結果の一覧と配布用CSVの実名・ログインIDなどに、必ずこの応答の値を使い、読み込んだCSVの値を使わない。一括再発行で選んだCSVの行がずれていても、リンクを別の人の名前と組み合わせて渡さないため。

### 発行（API-US-07）

- 全員分を1つのトランザクションで確定する。1人でも条件に合わなければ、誰も発行しない。
- 入力の誤りは422、発行済みのログインIDは409 USERNAME_TAKENとし、fieldsの `path` に `accounts.3.username` の形で該当箇所を示す（先頭は0）。誤りは最初の1件で止めず、まとめて返す。同じログインIDの発行が並行しても、一方だけが成功する。
- 作成する利用者は、学校確認済み・発行完了の状態とし、学校管理者・アプリ管理者の権限を付けない。パスワードには、だれも知らない乱数のハッシュを設定し（技術決定書4節）、本人が設定用リンクで決めるまでログインできないようにする。「パスワード変更が必要」の状態にはしない。アプリ管理者にするときは、発行後にAPI-US-06を使う。
- 同じ学校の照会情報を持つ利用者がいても拒否しない。画面は、同じCSVの中で照会情報が重複していれば注意を示す。
- 監査ログ（`account.issued`）を対象者ごとに1件、操作者とbatchIdを付けて記録する。通知は作らない。

### 再発行（API-US-08・09）

- 今のパスワードの無効化（だれも知らない乱数のハッシュへの更新）、新しい設定用リンクの保存、「パスワード変更が必要」の解除、対象者の全セッションとパスキーの削除、監査ログ（`account.password_reset`）を、1つのトランザクションで確定する。前の設定用リンクは、同時に使えなくなる。パスキーの削除は、パスキーの導入（#171）と同時に加える。
- 停止中の利用者にも再発行できる。再発行で停止は解除しない。プロフィール・所属・権限・投稿も変えない。
- API-US-08：expectedVersionは community_users.version とし、再発行で1つ増やす。2人が同時に再発行しても一方は409 VERSION_CONFLICTになり、渡したリンクが気付かないうちに無効になることを防ぐ。対象が学校管理者なら403 FORBIDDEN、発行未完了なら409 STATE_CONFLICT、存在しなければ404。
- API-US-09：一括発行の結果を受け取れなかったときと、期限までに設定しなかった人へまとめて発行し直すときに使う。usernamesは1〜100件、重複は422。batchIdは、発行し直したいリンクを作った発行または一括再発行のもの。
  - 利用者ごとに、今の設定用リンクを発行した操作の番号（password_setup_links.batch_id）を保存する。API-US-07・09はその操作のbatchIdを、API-US-08はNULLを設定する。コマンドの再発行は、リンクの行を削除する。
  - 利用者の行をロックした後に、リンクが未使用で、この番号が入力のbatchIdと一致する利用者だけを再発行し、新しいbatchIdを設定してcommunity_users.versionを1つ増やす。期限切れのリンクも未使用として扱う。別の管理者が後から発行し直して渡したリンクを、無効にしないため。
  - 入力はbatchId、usernames、confirmed:trueだけとし、画面が読み込んだCSVの実名などは送らない。実名は、登録済みの本人確認情報から応答で返す。
  - 画面は、同じ再送キーで送り直した応答のoperation.resource.idからbatchIdを得る。画面を閉じた後は、監査ログ（AD-14）の `account.issued`・`account.password_reset` に記録した一括処理ID（afterStateのbatchId）を使う。監査ログは操作ごとに許可した項目だけを保存・返却するため、この2つの操作にbatchIdを許可する。利用者ごとの再発行とコマンドによる操作では記録しない。
- API-US-09は、対象外のログインIDがあっても全体を失敗にせず、skippedで理由を返す。複数に当てはまるときは、次の順で先に当てはまったものを返す。
  - `not_found`：発行されていない
  - `not_allowed`：学校管理者、または発行未完了
  - `already_set`：本人が設定用リンクでパスワードを決めている。パスワードは変えない
  - `batch_mismatch`：今の設定用リンクがbatchIdの操作で発行したものではない、またはリンクがない（その後に再発行された、別の操作で発行された、コマンドで発行・再発行された）。パスワードもリンクも変えない
- API-US-09で再発行できる利用者が1人もいなければ、200でaffectedCount=0、linksは空配列、expiresAtはnullとする。

### 設定用リンク（API-SET-01・02）

- どちらも未ログインで使える。別のアカウントでログイン中でも、判定にはリンクだけを使い、セッションの利用者を使わない。Originの確認と本文の形式は、ほかの業務APIと同じにする。
- tokenはJSON本文だけで受け取る。URLに含めず、ログにも出さない。
- 有効なリンクは、保存した値と一致し、未使用で、期限（発行から7日）を過ぎていないものとする。期限はDBの現在時刻で判定する。それ以外は、形式の不正も含めて同じ404 NOT_FOUNDとし、理由と対象のログインIDを返さない。
- API-SET-01は、リンクが有効ならログインIDを返す。リンクを使用済みにせず、開いた記録も残さない。
- API-SET-02の確認の順は次のとおりとする。成功した操作の再送を、使用済みのリンクとして拒否しないため、リンクが使用済みか・期限内かを確かめる前に、再送かどうかを判定する。
  1. 送信元IPごとの制限。超えていれば429。
  2. トークンに対応するリンクの行。なければ404。発行し直されたリンクも、前のトークンの値が残らないため、ここで404になる。
  3. 同じ利用者・同じ再送キーの記録。あれば4と5とハッシュ計算を行わず、内容が同じなら最初の結果と200（meta.replayed=true）、違えば409 IDEMPOTENCY_KEY_REUSED とする。
  4. リンクが未使用で期限内であること。満たさなければ404。
  5. 新しいパスワードの条件。合わなければ422。
  - リンクの行を再送記録より先に読む。2〜4は、利用者の行をロックした後にも同じ順で確認する。
  - 再送では何も変更しない。監査ログの追加、セッションの削除、失敗回数の数え直しも行わない。
  - ハッシュ計算は、リンクが有効で条件も満たすときだけ行う。無効なリンクを大量に送られても、時間のかかる計算をしないため。
- 新しいパスワードの条件と422のcodeは、`same_as_current` を除いてAPI-COM-03と同じにする。422ではリンクを使用済みにしない。
- パスワードの更新、リンクの使用済みへの変更、「パスワード変更が必要」の解除、全セッションの削除、監査ログ（`account.password_setup`）を1つのトランザクションで確定する。community_users.versionは変えない。
- 監査ログの操作者は、リンクの対象の利用者とする。リンクを持つ人が本人であることまでは確認できない。
- 成功してもセッションを作らない。そのログインIDの失敗回数は数え直す。
- 停止中の利用者も設定できる。停止中であることは返さない。発行未完了の利用者のリンクは404とする。
- 送信元IPごとの制限は、2つのAPIを別々に数え、それぞれ60秒に300回とする（ログインと同じ値）。

### パスワード変更（API-COM-03）

- 確認の順は、利用状態 → 回数制限 → 新しいパスワードの条件 → 現在のパスワードとする。現在のパスワードの誤りは422（fieldsのpathは `currentPassword`、codeは `incorrect`）で、ログインIDごとの失敗回数に数える。上限を超えたら429。
- 条件に合わない新しいパスワードは422（fieldsのcodeは `too_short`・`too_long`・`contains_username`・`too_common`・`same_as_current`）。`same_as_current` だけは、現在のパスワードの確認が済んだ後に判定する。先に判定すると、回数制限を受けずに現在のパスワードを当てる手がかりになるため。
- currentPasswordを省略したが、パスキーでログインしてから10分以内でない場合は422（pathは `currentPassword`、codeは `required`）。
- パスワードの更新、「パスワード変更が必要」の解除、操作中のもの以外のセッションの削除、監査ログ（`account.password_changed`）を1つのトランザクションで確定する。登録済みのパスキーは残す。
- 照合の後に、再発行など別の処理でパスワードが変わっていた場合は409 STATE_CONFLICTとし、上書きしない。
- expectedVersionを受け取らず、community_users.versionも変えない。管理者が開いている画面の操作と競合させないため。

### パスキー（API-AUTH-04〜07、API-COM-04・05）

- 登録（04・05）は、利用中の本人で、ログインから10分以内、登録済みが10件未満のときだけ受け付ける。04と05の両方で確認する。登録と同時にセッションを作る指定など、`response` と `name` 以外の入力は受け付けない。
- nameは前後空白除去後1〜50文字、改行なし。端末に表示される利用者名はログインIDとし、内部管理用のメールを返さない。
- ログイン（06・07）の成功後は、パスワードと同じく8時間固定期限のセッションを作り、ログイン方法がパスキーであることを記録する。停止中・発行未完了の利用者の扱いも、パスワードでのログインと同じくAPI-COM-01で案内する。
- 07にはログインIDごとの失敗回数の制限を適用しない。送信元IPごとの制限（60秒に300回）は、07にもAPI-AUTH-01と同じ値で適用する。
- チャレンジは1回だけ使え、発行から5分で無効になる。端末での本人確認がない応答、別のオリジンからの応答を拒否する。
- 登録と削除を監査ログ（`passkey.registered`・`passkey.deleted`）に記録する。
- 削除（API-COM-05）の後も、操作中のセッションは続く。最後の1件も削除できる（パスワードが残るため）。

認証経路のエラーは4節と同じく `{code}` だけを返す。

| 状況 | HTTP・code |
|---|---|
| 04・05：未ログイン | 401 AUTH_REQUIRED |
| 04・05：発行未完了、停止中、パスワード変更が必要 | 403 ACCOUNT_NOT_READY、ACCOUNT_SUSPENDED、PASSWORD_CHANGE_REQUIRED |
| 04・05：ログインから10分を過ぎた | 403 RECENT_LOGIN_REQUIRED。有効なセッションのまま `/login` を開いても戻り先へ移るだけなので、画面は、ログアウト（API-AUTH-03）してからログインし直すよう案内する |
| 04・05：10件に達している | 409 PASSKEY_LIMIT_REACHED |
| 05：応答の検証に失敗、チャレンジの期限切れ・使用済み、入力の不正 | 400 PASSKEY_REGISTRATION_FAILED |
| 07：未登録・削除済みのパスキー、応答の検証に失敗、チャレンジの期限切れ・使用済み | 401 PASSKEY_AUTHENTICATION_FAILED。原因を区別しない |

### 許可・拒否・競合・再送のまとめ

| API ID | 許可するロールと状態 | 拒否 | 競合 | 再送 |
|---|---|---|---|---|
| API-US-07 | 利用中の学校管理者 | 403 FORBIDDEN | 発行済みのログインIDは409 USERNAME_TAKEN | 同じキーなら最初のoperationと201。links=null、meta.replayed=true。二重に発行しない |
| API-US-08 | 利用中の学校管理者。対象は学校管理者以外 | 403 FORBIDDEN、404 | 版の不一致は409 VERSION_CONFLICT | 同じキーなら最初のoperationと200。links=null。リンクを再び発行しない |
| API-US-09 | 利用中の学校管理者 | 403 FORBIDDEN。対象外の利用者はskipped | 本人の設定が先に確定していればskipped（already_set）、別の再発行が先に確定していればskipped（batch_mismatch） | 同上。skipped=null |
| API-COM-03 | 停止中でない本人。パスワード変更が必要な利用者も可 | 422、429 | 照合後にパスワードが変わっていれば409 STATE_CONFLICT | 同じキー・同じ内容なら最初の結果と200。違うパスワードなら409 IDEMPOTENCY_KEY_REUSED |
| API-COM-04 | 利用中の本人 | 403 | なし（取得だけ） | なし |
| API-COM-05 | 利用中の本人、本人のパスキー | 他人・存在しないIDは404 | 別のキーで先に削除されていれば404 | 同じキーなら最初の結果と200 |
| API-SET-01 | 未ログインで可。有効なリンクを持つ人 | 404、429 | なし（取得だけ） | なし |
| API-SET-02 | 同上 | 404、422、429 | 同じリンクを別のキーで並行して使っても一方だけが成功し、他方は404。再発行が先に確定していれば404 | 同じキー・同じ内容なら最初の結果と200、meta.replayed=true。リンクが使用済みでも、期限を過ぎていても同じ。違うパスワードなら409 IDEMPOTENCY_KEY_REUSED。別のキーなら404。その後に再発行されていれば404 |
| API-AUTH-04・05 | 利用中の本人、ログインから10分以内、10件未満 | 上表のとおり | 並行した登録でも10件を超えない | 再送キーを使わない。応答を失ったら、一覧を取得し直して登録の有無を確かめる |
| API-AUTH-06・07 | 未ログイン | 上表のとおり | チャレンジは1回だけ使える | 再送キーを使わない。もう一度チャレンジから始める |

表のほか、全APIで未ログインは401 AUTH_REQUIRED（API-AUTH-06・07とAPI-SET-01・02を除く）、発行未完了・停止中は403、「パスワード変更が必要」の利用者はAPI-COM-03を除いて403 PASSWORD_CHANGE_REQUIRED。

設定用リンクを受け取れなかった場合は、再送では取得できない。1人ならAPI-US-08、一括ならAPI-US-09で発行し直す。

### 処理の順序

パスワードのハッシュ計算は時間がかかるため、利用者の行をロックする前に済ませる。発行・再発行では、だれも知らない乱数のハッシュを1回だけ計算する。操作者の資格（API-SET-02ではリンクの有効性）は計算の前に確認し、ロックの後にもう一度確認する。100人分の書き込みは1人ずつ送らずにまとめ、ロックする時間を短くする。通報の受付は、担当になる学校管理者の行のロックを最大2秒だけ待つため、発行の間ずっとロックすると、その間の通報が失敗する。

### 受入確認

| 確認対象 | 期待結果 |
|---|---|
| 発行・再発行の権限 | 学校管理者だけが成功する。アプリ管理者・学校職員・在校生・卒業生・停止中・未ログインはすべて拒否され、DBが変わらない |
| 権限の付与 | schoolManager・appManagerを入力に加えると422。学校管理者を対象とする再発行は403 |
| 一括発行 | 1人の誤りで全員が未発行のまま。101人は422。並行した同じログインIDは一方だけ成功 |
| 設定用リンクの表示 | 最初の成功応答だけに含まれる。再送・再送記録・監査ログ・通常ログ・DBのどこからも、リンクとトークンを取り出せない |
| 設定用リンクの利用 | 有効なリンクで設定でき、そのパスワードでログインできる。確認だけでは使用済みにならない。期限切れ・使用済み・発行し直し済み・存在しないリンクは、応答が同じ404で、DBが変わらない。別のキーで並行した設定は一方だけが成功する |
| 設定の再送 | 同じキー・同じ内容は200でmeta.replayed=true、同じキー・違うパスワードは409、使用済みのリンク・違うキーは404、再発行後の前のリンクによる再送は404。再送で、監査ログ・セッション・失敗回数・パスワードが変わらない |
| 設定と再発行の並行 | 個別の再発行と設定を同時に行うと、確定した順に従う。再発行が後に確定すれば、設定したパスワードは使えず、新しいリンクだけが有効になる。前のリンクが再び使えるようになることはない |
| 別のアカウントでログイン中の設定 | リンクの対象者だけが更新され、ログイン中の利用者のパスワード・セッションは変わらない |
| 渡す相手の取り違え | 実名とログインIDの組を入れ替えたCSVで一括再発行しても、応答・結果の一覧・配布用CSVの実名は、登録済みの本人のものになる |
| 非表示中の表示名 | プロフィール非表示中の利用者を個別・一括で再発行すると、displayNameはnullになり、審査前の表示名は応答に含まれない。実名とログインIDは返る |
| 一括処理ID | 発行・一括再発行の監査ログに保存され、AD-14で表示される。画面を閉じた後に、その値で一括再発行できる |
| 設定前のログイン | 設定が済むまでログインできない。応答と所要時間の両方で、発行していないログインIDと区別できない |
| 再発行の効果 | 旧パスワード・全セッション・全パスキー・前の設定用リンクが使えない。パスワードを設定した利用者は、一括再発行で変わらない |
| 一括再発行の対象 | 一括発行の後に個別または一括で再発行した利用者は、元のbatchIdでの一括再発行で変わらず、後から渡したリンクで設定できる。同じbatchIdの一括再発行が並行しても、1人につき一方だけが成功する。コマンドで再発行した後は、以前のリンクが404になる。全員が対象外なら200でaffectedCount=0 |
| 本文サイズ | 各項目を上限まで4バイトの文字で入力した100人分を発行できる。256 KiBの超過は413。他の業務APIは128 KiBの超過で413のまま |
| 学科・年度 | 2つの学科名とnull以外は422。年度は範囲の両端を受け付け、その外は422。日本時間の3月31日と4月1日で、選べる上限が変わる |
| パスワードの文字数 | サロゲートペアを含む入力で、下限と上限の両方を確認する。UTF-16単位で12（コードポイントで11）と128は設定でき、そのパスワードでログインできる。11は `too_short`、129（コードポイントで128）は `too_long`。API-AUTH-01も、UTF-16単位で12〜128の範囲外を、照合の前に400で拒否する |
| ログインし直しての登録 | ログインから10分を過ぎた利用者が、GE-07の導線でログアウト・再ログインすると、GE-07へ戻りパスキーを登録できる |
| 変更が必要な状態 | API-COM-01・03、API-SET-01・02とログアウト以外の全APIが403 PASSWORD_CHANGE_REQUIRED。変更後は同じセッションで利用できる |
| パスワード変更 | 他のセッションだけが失効する。途中の失敗で、パスワード・セッション・状態のどれも変わらない |
| ログインIDごとの制限 | 送信元IPを変えても引き継がれ、15分で解ける。未発行のIDも応答が同じ |
| ログインIDの表示 | 学校管理者権限を持たないアプリ管理者には、ユーザー管理の一覧・詳細・検索で、対象者のログインIDと本人確認情報を返さない。ログインIDは検索の結果と件数にも影響しない。本人のログインID（API-COM-01）は対象外 |
| パスキー | 許可した4経路以外は404。応答にセッショントークン・内部用メール・公開鍵を含まない。10分の期限、10件の上限、チャレンジの使い捨てを確認 |
| 通報との並行 | 100人の一括発行中に、その学校管理者が担当になる通報を送信しても失敗しない |
