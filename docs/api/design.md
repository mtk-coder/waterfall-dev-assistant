# 設計資料と実装計画

[基本機能の第1章](../requirements/基本機能.md) に対応する。共通の認証、ルート登録、プロジェクト登録簿は #7 で提供する。各操作で projectId を明示する。

## 画面での操作（/design）

共通ナビの「設計」から開く。未選択の場合はプロジェクト管理で作業対象を選ぶ。画面やプロジェクトを切り替える前に編集中の内容を保存する。

表示開始時に共通ナビで確認済みの対象を固定する。表示時、タブ復帰時、送信前、応答反映前にはキャッシュを使わずに選択中のプロジェクトを照合する。切替中、確認失敗、対象不一致のときは操作を止め、古い応答を反映しない。切替に失敗したときは再読み込みで現在の状態を確認する。

1. 「＋ 資料を作成」で種類とタイトル、本文または図のソースを入力する。設計書は仕様書を、各図は仕様書または仕様に関連付けた設計書を出典として選ぶ。関連仕様は選択内容から確認できる。
2. 仕様書の登録で[要件別の未着手タスク](tasks.md)が同時に作成される。自動計画は出典の仕様書を参照する。一覧から資料を選んで編集・削除する。参照中の資料は本文とタイトルのみ変更できる。
3. 「実装計画」で出典を選び、「＋ 工程を追加」で工程を分ける。各工程で先に完了すべき工程にチェックする。「上へ」「下へ」で順序を調整する。依存順が逆転する移動や依存先の削除には、先に該当するチェックを外す。
4. 「計画を登録」で確定し、一覧で工程順・依存先・出典・関連仕様を確認する。登録済みの計画は参照専用。保存結果が不明な場合は再読み込みし、登録状況を確認する。

## GET /api/design

- `?projectId=p` でプロジェクトの `{documents, plans, designChecks}` を返す。`designChecks.specs` は仕様書の ID ごとの本文の版、`designChecks.designs` は設計書の ID ごとの `{version, state, specs}`。state は ok、stale（要再確認）、unrecorded（版の記録なし）、none（対応する仕様書なし）。specs の各行は `{id, title, state, version, checkedAt, changed, missed}` で、changed は差分で示せる直前の版があること、missed は差分に出ない変更があることを示す。
  - 設計書ごとの `history` は、これまでの確認の `{at, name, specs}` を新しい順に返す。specs の各行の `checkedBy` は前回の確認の[名前](../features/signoffs.md)で、記録がなければ付けない。`signer` は今の表示名。
  - 要再確認の行には `confirmed`（`{digest, no, kept}`）を付ける。確認した版の照合値と番号、その本文が[過去の版](../features/versions.md)に残っているかを示す。
- `?projectId=p&id=資料ID&versions=1` で過去の版の `{rows, odd, recorded}` を返す。UML の図の ID も指定できる。rows は古い順の `{no, title, digest, saved, name, erased, reason, state, uses}` で、本文は含まない。state は kept、erased（本文なし）、broken（読めない）。uses は版を使う記録の `{name, sure}` で、sure が false なら確かめられない。previous は仕様変更の影響の直前の版。odd は番号を読めない版の数、recorded は今の本文が最新の版に残っているか。
- `?projectId=p&id=資料ID&version=番号` で1つの版の `{no, title, body, same, changes, partial}` を返す。changes はその版から現在の保存内容までの全部の差。本文を消した版は body が null。壊れた版は HTTP 409。
- `?projectId=p&id=対象ID` で資料または計画を1件返す。別プロジェクトの資料は指定できない。

## POST /api/design

JSON に projectId と action を指定する。登録と更新は保存後の対象、削除は削除した id を含むオブジェクトを返す。

画面からの書き込みでは全操作で `POST /api/design?expectedProjectId=表示中のプロジェクトID` を使う。保存ロック内でクエリの値、本文の projectId、登録簿の activeProjectId を照合する。不一致、空の値、重複指定は HTTP 409 とし、どのプロジェクトも変更しない。クエリは本文のバイト数に含めない。既存クライアントがこのクエリを省略した場合は、選択状態にかかわらず従来どおり本文の projectId が書き込み先となる。

| action | 入力 | 動作 |
| --- | --- | --- |
| create | type, title, content, sourceIds | 資料のIDを発行する。本文は図のソースなどの文字列をそのまま保存する |
| update | id と変更する項目 | ID・種別を維持し、変更した出典との関連を更新する |
| delete | id | 資料と関連を削除し、IDを廃止する |
| confirmSpecs | id, version, specs | 設計書を、表示中の仕様書の版で確認済みにする。version は設計書の版、specs は対応する全仕様書の ID と版。保存済みの内容と違えば HTTP 409 で何も保存しない。応答は更新後の `{designChecks}` |
| eraseVersion | id, no, digest, uses, approved | 過去の版の本文だけを消す。一覧で受け取った値をそのまま渡し、approved は true。最新の版、表示後に変わった版は HTTP 409 で何も消さない。壊れた最新の版は今の本文で直す。応答は result（erased または restored）と、更新後の一覧・`designChecks` |
| plan | title, sourceIds, steps | 1件以上の資料から工程順に計画を登録する |

設計書の create と、出典を変える update では、`designChecks.specs` の値を specVersions に指定できる。新しく出典にした仕様書の版が一致するときだけ、その版で確認したものとして記録する。省略した場合は記録しない（[仕様書との確認](../features/design-check.md)）。

仕様書 SPEC に出典はなく、設計書 DESIGN は任意で仕様書を指定できる。フロー図 FLOW、シーケンス図 SEQ、クラス図 CLASS は仕様書か設計書を1件以上指定する。sourceIds は出典のID配列で、specIds は出典をたどって自動で付ける。仕様書自身には自己のIDが入る。参照中の資料は削除と出典変更を拒否する。計画の編集・削除は対象外のため、計画の出典は登録後も保持される。

計画を作成する前に、出典に使う各資料を1件以上の仕様と関連付ける。仕様未関連の設計書も単独で保存できるが、図に使う前に仕様を関連付けておく。出典のいずれかに仕様IDがない場合は HTTP 409 を返し、計画・工程・関連を保存しない。

## 基準の版

[基準の版](../features/baselines.md)は `/api/baselines` で扱う。projectId が作業中の案件と違えば HTTP 409。JSON は 128 KiB まで。通常起動だけで使える。

- `GET ?projectId=p` は `{materials, baselines, signer, unreadable, unsound, titleLimit, reasonLimit}` を返す。本文は含まない。materials は固定できる資料の `rows` と、表示した内容の照合値 `revision`。baselines は新しい順で、items と nonfunctional の各行に state（same、changed、deleted、unknown。解除済みは null）、no、kept（本文が残っているか）を付ける。added は基準の後に追加した資料（damaged なら、固定したか分からない資料）、others は選ばなかった資料、current は比較の相手、damaged は記録の一部を読めないこと、unreadable は一覧に出せない記録の件数、unsound は使う版を読めない記録の件数（unreadable も含む）。
- `GET ?projectId=p&id=基準の版のID&item=資料ID` は固定した1件の `{state, no, body, changes, partial}` を返す。非機能要件の item は `nonfunctional`。changes は変更ありのときだけ付く。本文がなければ body は null で、erased と reason を付ける。削除した資料と非機能要件には、消すときに渡す `erase`（`{baselines, uses, same, unclear, confirmation}`）を付ける。same は今の非機能要件の入力と同じこと、unclear は同じ本文を使うか分からない、ほかの記録の件数。
- 一覧の応答の `required` は[必要な資料](../features/baselines.md#必要な資料の一覧)の `{phases, rows, unreadable, titleLimit, countLimit}`。rows の各行は id、phase、title、documentId、state、reason（直し方の案内があれば advice も）と、表示した内容の照合値 revision を持つ。

| POST の action | 入力 | 動作 |
| --- | --- | --- |
| create | title, revision, ids | 表示した内容のまま固定する。revision が今と違えば HTTP 409 で何も保存しない |
| release | id, reason | 理由を残して解除する。解除済みなら HTTP 409 |
| erase | id, item, confirmation, approved | 削除した資料か非機能要件の、固定した本文だけを消す。approved は true。表示後に使い道が変わっていれば HTTP 409 |
| require | phase, title, documentId, id, revision | 必要な資料を足す。id と、表示した行の revision を付ければ直す。documentId は割り当てなければ null。revision が今の行と違えば HTTP 409 |
| unrequire | id, revision | 必要な資料を一覧から外す。資料は消さない。revision が今の行と違えば HTTP 409 |

応答は `done`（対象の ID）と、更新後の一覧。

## 案件の記録

[案件の記録](../features/ledger.md)は `/api/ledger` で扱う。projectId が作業中の案件と違えば HTTP 409。JSON は 1 MiB まで。通常起動だけで使える。GET の `view` で記録の種類（`requests`、`decisions`、`outline`）を選び、省略時は requests。POST の応答は `done`（対象の ID。目的・範囲は `outline`）と、操作した種類の更新後の内容。

### 変更要求

`GET ?projectId=p` は `{requests, specs, signer, limits, unreadable, unsound}` を返す。requests は新しい順で、各行に status（open、adopted、rejected、held）、specs（対象と、直した仕様書ごとの edits・比較元 base・採用後に残していない変更があるか untracked、記録を読めず確かめられないか unclear）、history（新しい順。写しがない採否には、同じ依頼の写しを持つ記録の位置 requestAt と、その文を消したか requestErased を付ける。requestAt が null なら今の依頼に対する採否）、damaged（一部を読めない）、照合値 revision と shown を付ける。shown は対象の仕様書の本文の版も含む。未決と保留の行の specs には、要件対応表から数えた links（`{designs, changes, tests}`。読めなければ null）を付ける。

| POST の action | 入力 | 動作 |
| --- | --- | --- |
| createRequest | key, title, content, reason, impact, specIds | 登録する。key は画面が登録ごとに作る UUID。同じ key と内容の再送では増やさず、内容が違えば HTTP 409 |
| updateRequest | id, revision と上の項目 | 未決か保留の内容を直す |
| decideRequest | id, shown, decision, reason | 採用・不採用・保留を足す。rejected は reason が必須 |
| reopenRequest | id, revision, reason | 採用か不採用を取り消し、未決に戻す |
| eraseReason | id, revision, index, approved | これまでの採否の1件から、理由と採否を決めた時の依頼の文を消す。approved は true |

revision か shown が今と違うとき、今の採否では行えない操作、一部を読めない変更要求への操作は、HTTP 409 で何も保存しない。

update に `seen`（表示していた本文の版。仕様書は `designChecks.specs`、ほかの資料は `GET /api/design?projectId=p` の `versions` の値）を付けると、今の本文が違うときは HTTP 409 で保存しない。送った本文と今の本文が同じなら拒まない。seen がなければ照合しない。

仕様書の本文の変更を変更要求に残すときは、`POST /api/design` の update に `changeRequest: {id, seen}` を付ける。seen は表示していた仕様書の版（`designChecks.specs` の値）。採用した状態でない、対象でない、版が違うときは HTTP 409 で、本文も保存しない。応答の `changeRequest` は `{id, number, base}` で、base は比較元にする版（本文が残っていなければ null）。本文の版が変わらなければ null。採用した変更要求があれば、`GET /api/design?projectId=p` に `changeRequests`（id、number、title、specIds）を付ける。

### 決定事項

`GET ?projectId=p&view=decisions` は `{decisions, materials, requests, signer, limits, unreadable}` を返す。decisions は新しい順で、各行に照合値 revision、置き換えた決定 replaces と置き換えられた決定 replacedBy（`{id, number}` か null）、links（今の名前、状態 state は now・deleted・unknown、記録後に本文が変わったか changed、変更要求は number と status）を付ける。materials と requests はリンク先に選べる資料と変更要求。

| POST の action | 入力 | 動作 |
| --- | --- | --- |
| addDecision | key, date, content, reason, options, linkIds, replaces, revision | 記録する。key は画面が記録ごとに作る UUID で、同じ key と内容の再送では増やさない。replaces と、その決定の revision を付けると、前の決定を置き換える |
| eraseDecision | id, revision, approved | 決めたこと・理由・ほかの案と、リンク先の名前の写しを消す。approved は true |

すでに置き換わった決定への addDecision と、revision が今と違う操作は、HTTP 409 で何も保存しない。

### 目的・範囲

`GET ?projectId=p&view=outline` は `{values, changes, revision, signer, limit, unreadable}` を返す。values は purpose、scope、excluded。changes は新しい順の `{index, at, name, before, erased}` で、before は変えた欄の前の文。

| POST の action | 入力 | 動作 |
| --- | --- | --- |
| saveOutline | revision, purpose, scope, excluded | 保存し、変えた欄の前の文を残す。今と同じ内容なら何も変えない |
| eraseOutline | revision, index, approved | 前の文を1件分消す。approved は true |

revision が今と違えば HTTP 409 で何も保存しない。

### リクエストの大きさ

JSON 本文全体の UTF-8 バイト数で判定する。キー、引用符、エスケープ、空白も含み、HTTP ヘッダーは含まない。上限ちょうどまで受け付け、超過時は HTTP 413 を返して保存しない。

設計・観点表・プロジェクト・タスク・ナレッジ・整合性照合・テスト生成と記録の各 JSON は 16 MiB まで。更新では変更した項目だけを送る。原本と JSON は別々に判定するため、原本を添付できても、エスケープやほかの入力を含めた下書きは保存上限を超えることがある。超過時は入力を残し、原本を変更しない。

規約の /api/ai-rules は直下の action が create または update、kind が RULE または TEMPLATE の組み合わせに限り 1 MiB。/api/ai-rules/instructions は直下の action が preview、record、providerPreview、send のいずれかで request が空白だけでない文字列のとき、比較・候補 ID も含めて 1 MiB。AI 側の送信内容の制約や承認は別に適用する。check・タスクへの割当・工程承認などは従来の 4096 バイト。実装の分析・提案・適用は 2 MiB、セキュリティ検査は 5 MiB。

更新では同じバイト数の本文を保存できるよう、同一対象で照合できた発行済み ID 欄のバイト数（JSON.stringify({[key]:id}).length - 1）を加算する。案件の id は52、規約は49、テンプレートは53、タスクの taskId は53。仕様書の id は49、作成時に省略できる空の sourceIds を type の代わりに送る場合のみさらに1バイトを加算する。

観点表は checklistId に63、changes と items のキー差に2、送信した既存項目の id に1件49バイトを加算する。重複・別表の ID は増分対象外。共通サーバーは入力を最大32 MiB で打ち切る。表全体を編集できるかの判定は観点表側で行う。

### 原本を添付する

新規仕様書では案件共通の添付、保存済みの仕様書を開くとその資料の添付を扱う。「原本を添付」は即時保存で、資料の保存とは独立する。「プレビュー」で内容を確認し、Excel はシートを選ぶ。「下書きに取り込む」で確認すると本文が置き換わる。保存や AI 送信は行わない。「原本を取得」で元のバイト列を取得できる。「削除」は確認後に原本とメタデータを削除する。原本には外部リンクや式が残るので、再取得後に別アプリで開く際は注意する。

Markdown は UTF-8。見出し・箇条書き・強調・コードなどの基本書式に対応し、HTML、リンク、画像を文字として表示する。10万文字超は全文をプレーンテキストで表示する。Excel は共有文字列とインライン文字列のふりがなを除き、リッチテキストの文字と空白を保持する。保存値を使用し、数式は [数式] に置換する。書式、日付変換、結合セルの補完、外部参照の取得は行わない。先頭100行・30列まで表で表示し、取り込みは選択シート全体の TSV。タブ・改行・引用符を含むセルは二重引用符で囲む。

### 添付 API と共通部品

/shared/attachments.js が renderMarkdown(container, text) と mountAttachments(container, { projectId, kind, ownerId, onImport }) を公開する。後者が返す関数を画面切替時に呼ぶと進行中の通信と表示を破棄する。確認と再照合の後だけ onImport({ text, attachment }) を呼ぶ。

GET /api/attachments は一覧。クエリに projectId、kind（spec、inspection、rule）、任意の ownerId（同一案件の保存済み仕様書・観点表・規約の ID）を指定する。省略時は案件・種別単位。個別取得は id と action（preview または download）を追加する。プレビューは {text} または {sheets: [{name, rows}]}。全操作に Bearer 認証、POST には同一 Origin と application/octet-stream が必要。追加は action=upload と name にファイル名を指定し本文に原本を送る。削除は action=delete と id を指定し空の本文を送る。

作業中の案件と添付対象をロック内で確認する。[SQLite 登録簿](../database/README.md) の originals に案件 ID とランダム ID をキーとして原本、SHA-256 と {id, projectId, kind, ownerId, name, size} の JSON を保存する。元のファイル名は保存先に使わない。添付は 1件16 MiB、案件ごとに100件・合計256 MiB まで。Excel は同時に1件、展開64 MiB、1024部品、64シート、行番号50000・列番号1024まで、空白を含む行とセルの合計20万件、出力文字列は合計16 Mi文字まで。上限を超える場合は原本登録を拒否する。

### 対象や案件を削除するとき

原本が残る仕様書・観点表・規約を削除したり、原本を含む案件の登録を解除したりする操作は、登録簿の保存直前に HTTP 409 で拒否する。必要な原本は先に取得し、添付欄から1件ずつ明示的に削除する。案件共通の添付は新規作成画面から管理する。

以前の版で対象だけが削除された場合は、設計画面の「削除済みの対象に残る原本を管理」で種類を選ぶ。添付 API の orphan=1 は作業中の案件・指定種別で対象が現存しないものに限定し、一覧・原本取得・明示削除のみ許可する。対象が復元された場合は通常の添付欄から扱う。

### 計画の登録例

次の例では p と DESIGN-… を登録済みのIDに置き換える。

```json
{
  "projectId": "p",
  "action": "plan",
  "title": "設定保存",
  "sourceIds": ["DESIGN-…"],
  "steps": [
    {"title": "入力検証"},
    {"title": "保存", "dependsOn": [1]}
  ]
}
```

作成時の dependsOn には先行工程の番号を1から指定する。省略時は空配列となる。保存先の project.plans と応答は共通で、計画は `{id,title,sourceIds,specIds,steps}`、工程は `{id,title,dependsOn}`。配列順を維持し、依存先を STEP で始まる完全な工程IDに変換する。実装とタスク管理はこの保存済みの配列を利用する。

## 下書きの反映記録

[下書きチェック](../features/draft-check.md)の直前の一括反映を保存する場合だけ、SPEC・DESIGN の作成・更新に draftUndo（start、before、length の配列、最大20件）と undoConflict を含めます。start は改行を LF に揃えた反映後の本文における UTF-16 の位置です。length は反映後の UTF-16 長です。本文から復元できない競合や従来形式では length の代わりに after を送ります。通常保存のロック内で対象 ID に関連付け、本文の範囲と照合します。既存記録の更新は undoRevision に取得済みの revision を指定し、明示取消には undoCleared が true であることも必要です。記録を省略した改題は記録を保持して照合値を更新します。既存記録の未取得状態での本文変更や版不一致は 409、記録を含めた上限超過は 413 で全体を拒否します。通常の一覧や資料取得に反映記録は含めません。

`GET /api/design?projectId=...&id=...&undo=1` は作業中の案件について document、selectionRevision、記録がある場合は record を返します。案件・資料 ID と正本の照合値が一致しない記録は返しません。取消操作で保存 API は呼びません。
