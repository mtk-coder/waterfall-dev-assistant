// 先頭が共通メニューからの入口。工程名は既存の step を維持する。
export const screens = new Map([
  ['/projects', { manage: '案件管理', materials: '資料の初期設定', trace: '関連情報' }],
  ['/tasks', { list: 'タスク一覧・編集', branches: 'Branch Tree', pause: '中断・再開' }],
  [
    '/design',
    {
      documents: '設計資料',
      nonfunctional: '非機能要件',
      baselines: '必要な資料・基準の版',
      plans: '実装計画',
      originals: '原本管理',
    },
  ],
  [
    '/uml',
    {
      usecase: 'ユースケース図',
      class: 'クラス図',
      object: 'オブジェクト図',
      sequence: 'シーケンス図',
      activity: 'アクティビティ図',
      state: 'ステートマシン図',
      component: 'コンポーネント図',
      deployment: '配置図',
    },
  ],
  ['/traceability', { matrix: '対応表', requirements: '要件の一覧' }],
  ['/ledger', { requests: '変更要求', decisions: '決定事項', outline: '目的・範囲' }],
  ['/inspection', { tables: '観点表・割当', check: '確認開始', history: '確認履歴' }],
  ['/ai-rules.html', { rules: '規約・雛形', compose: '指示作成・送信', history: '指示履歴' }],
  ['/implementation-chat', { chat: '実装チャット', impact: '影響分析' }],
  [
    '/review',
    {
      impact: '実装支援',
      proposal: '変更案の登録',
      blocks: '差分確認・承認',
      cli: '工程承認',
      git: 'Git 状態',
    },
  ],
  ['/security', { tables: '専用観点表', scan: '検査対象', history: '検査履歴' }],
  ['/testing', { test: 'テスト設計', record: '手動実行・結果記録', results: '結果確認・修正' }],
  ['/settings', { menu: '設定一覧', profile: '表示名', tools: 'Tool設定', storage: 'データ保存先と控え' }],
  ['/knowledge', { search: '事例検索', create: '事例登録' }],
  ['/github', { connect: '接続', repositories: 'リポジトリ検索' }],
  ['/ai-settings', { codex: 'Codex', claude: 'Claude' }],
]);

export const parameter = (path) =>
  ['/implementation-chat', '/testing'].includes(path) ? 'step' : 'view';
export function route(path, key = Object.keys(screens.get(path) ?? {})[0]) {
  if (path === '/implementation-chat' && key === 'chat') return path;
  return key ? path + '?' + parameter(path) + '=' + key : path;
}

export function resolveScreen(path, query) {
  const screensForPage = screens.get(path);
  const key = parameter(path);
  const requested = query.getAll(key);
  if (query.has(key === 'step' ? 'view' : 'step')) return null;
  if (path === '/implementation-chat') {
    if (!requested.length) return 'chat';
    if (requested.length !== 1) return null;
    if (['request', 'choose', 'approve'].includes(requested[0])) return 'chat';
    return requested[0] === 'impact' ? 'impact' : null;
  }
  if (!requested.length) return path === '/review' ? 'impact' : '';
  return requested.length === 1 && Object.hasOwn(screensForPage ?? {}, requested[0])
    ? requested[0]
    : null;
}

// hidden は各画面の読込・権限判定が管理するため、経路による表示制御と分ける。
export function showScreen(path, key) {
  const main = document.querySelector('main');
  if (!main) return;
  if (key === null) {
    main.inert = true;
    main.hidden = true;
    const alert = document.createElement('p');
    alert.setAttribute('role', 'alert');
    alert.textContent = '指定された画面はありません。メニューから選び直してください。';
    main.before(alert);
    return;
  }
  document.body.dataset.view = key;
  for (const panel of main.querySelectorAll('[data-panel]')) {
    panel.classList.toggle('outside-route', !!key && !panel.dataset.panel.split(' ').includes(key));
  }
  const details = { test: 'builder', create: 'create', originals: 'recovery', connect: 'setup' };
  const open = document.getElementById(details[key]);
  if (open) open.open = true;
  if (key) document.title = screens.get(path)[key] + ' | Waterfall Dev Assistant';
  document.dispatchEvent(new document.defaultView.CustomEvent('ach:screen', { detail: key }));
}
