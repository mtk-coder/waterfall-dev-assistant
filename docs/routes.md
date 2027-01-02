# 画面ルート一覧

[基本機能](requirements/基本機能.md)の流れに沿って、左メニュー（狭幅ではドロワー）とフッターから移動できます。起動時の URL の末尾には認証用フラグメントがあります。以下にはパスと公開可能な引数だけを示します。起動 URL は共有しないでください。

## ページと作業欄

| ページ | 用途・直接開く URL |
| --- | --- |
| `/` | ダッシュボード。ローカルビルド時は選択案件のタスク完了率・件数、検索と状態絞り込み、承認待ちを表示します。各タスクの編集、対象の部分承認、工程承認、Git 状態などを開けます。 |
| `/projects` | `/projects?view=manage` 案件登録・切替・Git ルート、`/projects?view=materials` 資料の初期設定、`/projects?view=trace` 仕様から検証結果までの関連情報。 |
| `/design` | `/design?view=documents` 仕様書・設計書・図（`document=資料ID` を加えるとその資料を開き、なければ理由を表示。`changeRequest=変更要求のID` で本文の変更を残す変更要求を選び、`base=版の照合値` でその版からの影響を分析）、`/design?view=nonfunctional` [非機能要件](features/nonfunctional.md)（引数を省略した画面には出しません）、`/design?view=baselines` [必要な資料・基準の版](features/baselines.md)（同じ。`required=必要な資料のID` を加えるとその行へ移る）、`/design?view=plans` 実装計画・依存関係、`/design?view=originals` 削除済み対象の原本管理。 |
| `/uml` | [UML](features/uml.md)。`/uml?view=usecase` ユースケース図、`/uml?view=class` クラス図、`/uml?view=object` オブジェクト図、`/uml?view=sequence` シーケンス図、`/uml?view=activity` アクティビティ図、`/uml?view=state` ステートマシン図、`/uml?view=component` コンポーネント図、`/uml?view=deployment` 配置図。省略時はユースケース図を開きます。登録は任意です。 |
| `/inspection` | `/inspection?view=tables` 観点表の編集・割当、`/inspection?view=check` 確認開始、`/inspection?view=history` 確認履歴と判定。 |
| `/ai-rules.html` | `/ai-rules.html?view=rules` 規約・雛形、`/ai-rules.html?view=compose` 指示の作成・プレビュー・送信確認、`/ai-rules.html?view=history` タスク別の指示履歴。 |
| `/traceability` | `/traceability?view=matrix` [要件対応表](features/traceability.md)、`/traceability?view=requirements` [要件の一覧](features/requirements.md)（引数を省略した画面には出しません。`specId=仕様書ID` を加えるとその仕様書を開き、なければ理由を表示）。対応表は `projectId` と `planId` で作業案件と計画を指定できます。省略時は作業案件の全計画です。切替時に `planId` を更新し、全計画では削除します。 |
| `/ledger` | [案件の記録](features/ledger.md)。`/ledger?view=requests` 変更要求の登録と採否（`request=変更要求のID` を加えるとその変更要求へ移り、なければ理由を表示）、`/ledger?view=decisions` 決定事項、`/ledger?view=outline` 目的・範囲。引数を省略した画面には変更要求だけを出します。 |
| `/consistency` | 文書整合性。比較位置と照合結果は同じ入力に依存するため一連の操作として扱います。 |
| `/tasks` | `/tasks?view=list` タスクの進捗・編集・観点と[工程の判定](features/phase-decisions.md)、`/tasks?view=pause` 中断記録と再開、`/tasks?view=branches` Branch Tree（ブランチツリーと仮ブランチの計画）。画面表示は GitHub 認証不要です。履歴取得の可否は導入済みの機能と接続状態に依存します。計画がない場合も案件を照合して履歴欄を開きます。 |
| `/implementation-chat` | `/implementation-chat?step=impact` 影響分析。実装の入口は `/implementation-chat` の一つです。指示と仕様照合・候補選択・差分確認と承認を同じ会話で進めます。旧 `/implementation-chat?step=request`、`/implementation-chat?step=choose`、`/implementation-chat?step=approve` も同じタスクの依頼・履歴・承認を開きます。再読込後に生成可能な候補がなければ依頼から再照合します。 |
| `/review` | `/review?view=impact` タスクの影響分析と[矛盾の詳細](features/conflicts.md)（既定）、`/review?view=proposal` 観点設定と AI 結果・差分ファイルの登録、`/review?view=blocks` ブロック単位の承認、`/review?view=cli` CLI 計画・工程承認・サマリー、`/review?view=git` Git 状態と差分。 |
| `/security` | `/security?view=tables` 専用観点表、`/security?view=scan` 変更案の検査、`/security?view=history` 検査履歴。 |
| `/testing` | `/testing?step=test` ケース生成、`/testing?step=record` 手動実行・実測値の記録、`/testing?step=results` 判定・履歴と修正案。 |
| `/settings` | `/settings?view=menu` 接続・案件・ナレッジへの入口、`/settings?view=profile` [確認・承認の記録に残す表示名](features/signoffs.md)、`/settings?view=tools` Tool設定、`/settings?view=storage` データ保存先の変更と[案件の控え](database/README.md#案件の控えを取る)。 |
| `/knowledge` | `/knowledge?view=search` 事例の検索と再発防止、`/knowledge?view=create` 事例登録。 |
| `/github` | `/github?view=connect` 接続と設定方法、`/github?view=repositories` リポジトリ検索と詳細。 |
| `/ai-settings` | `/ai-settings?view=codex` Codex の接続、`/ai-settings?view=claude` Claude の設定確認。 |

## 遷移図

```mermaid
flowchart TD
  H[ダッシュボード] --> A
  subgraph 設計
    A[1 資料・規約の登録] --> B[2 タスク確認] --> C[3 影響分析]
    A --> D[設計資料・実装計画] --> B
    B --> BR[Branch Tree]
    A -.->|任意| U[UML]
  end
  subgraph 実装
    C --> E[4 実装チャット]
  end
  subgraph テスト
    E --> T[5 テスト設計] --> R[6 手動実行・結果記録] --> S[7 結果確認・修正]
  end
  S --> E
  H --> I[実装支援] --> P[変更案登録] --> K[部分承認] --> T
  H --> L[CLI 工程承認] --> J[Git 状態]
  H --> M[設定] --> N[接続・案件・ナレッジ・保存先]
```

## レビューの概要とオフライン配信

`npm run build` で生成する `/dashboard.js` と `/dashboard.css` は同一オリジンから配信します。両方が揃っていない場合も、通常の作業リンクとレビューを利用できます。レビュー内のショートカットは表示を切り替えて対象見出しへフォーカスを移し、工程フローと CLI の差分は `/review?view=cli`、タスクの差分は `/review?view=blocks` で確認します。概要の表示や画面移動では承認しません。

## 引数・履歴・互換性

- `view` または `step` は一覧の値を一つ指定します。既存の引数なしの画面も開けます。従来の複合画面は引数省略時にまとめて表示でき、作業リンクから個別表示に切り替えられます。移動だけで進捗・承認・外部送信は発生しません。
- 例として `/tasks?view=list&projectId=PROJECT-a&planId=PLAN-b&taskId=TASK-c` は案件・計画・タスクの所属を照合します。タスク確認で taskId を指定する場合は他の二つも必要です。チャット・変更レビュー・テスト・観点表・AI指示・規約の間の移動でも選択情報を渡します。タスクを選ばない画面では、画面自身の引数と区別するため `workProjectId`・`workPlanId`・`workTaskId` で持ち運び、次にタスクを選ぶ画面で上の名前に戻して照合します。画面の分類と、タスクを選ばない理由は `tests/e2e/navigation-matrix.e2e.mjs` の表で管理します。案件切替時にこれらをすべて解除します。URL による案件の自動切替は行いません。
- 旧 `/?taskId=TASK-…` は発行済み形式（小文字 UUID v4）の単独指定で実装支援を開きます。`/` がほかに受け取るのは、持ち運び用の3つの引数（この順序、`workTaskId` は必須）だけで、ダッシュボードを開きます。`/inspection?taskId=TASK-a&purpose=implementation` の purpose は implementation、review、security、test です。`targetId` で確認対象、`inspectionId` で開く確認記録を指定できます。旧リンクに案件指定がない場合は現在の案件内で解決します。`/ai-rules.html` も projectId・planId・taskId を受け取り、所属が一致しなければ先頭のタスクを選ばず理由を示します。
- 本文リンクも共通ナビと同様に未保存入力の破棄を確認します。取消時は表示、選択、入力、URL を保持します。テスト画面は案件・計画・タスクの存在と所属を確認し、不一致なら作業欄を閉じ、通常の移動では次の画面に ID を渡しません。同じ画面のタブを押しても指定と理由を残します。新しいタブで開いた場合だけ、開いた先で照合して理由を示すために指定を渡します。同一文書の切替は History API と popstate で表示を復元し、入力欄を保持します。文書を離れる場合や再読込では未保存入力が失われるため、保存してから移動してください。認証値はフラグメントと同一オリジンの API 認証ヘッダーだけで扱い、クエリ、ログ、保存領域に書きません。
- 未登録パスや許可外のルート直下クエリは HTML を返しません（認証なしは 403、認証済みの未登録経路は 404）。未知・重複・別ページ用の view / step は画面でエラーを表示し、作業を停止します。

## ルートの追加

1. 新規ページの場合は HTML と静的ファイルを `app/server/web.mjs` の固定表に登録します。API や任意のファイルを画面として配信しません。`GET /api/pages` で導入済みページを確認します。
2. `front/layouts/routes.js` の screens にキーと表示名を登録し、HTML の対象欄に `data-panel` でキーを空白区切りで指定します。複数の工程で使う対象選択欄は共有します。動的な要素には画面側の表示条件も追加してください。
3. `front/layouts/nav.js` の工程・共通操作・設定・ダッシュボードのうち必要な入口を追加し、選択情報と未保存入力の扱いを確認します。`tests/e2e/navigation-matrix.e2e.mjs` の表に、タスクを選ぶ画面か、選ばない理由を登録します。選ばない画面は、`nav.js` の工程・共通操作・設定に加えると作業中のタスクを持ち運びます。
4. この表と [画面の使い方](screens/README.md) を更新し、`npm run ci` と `npm run test:e2e` で HTTP、直接アクセス、再読込、リンク、履歴、PC・狭幅の表示を確認します。
