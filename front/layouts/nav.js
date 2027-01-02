/* Lucide React (static markup for unbundled pages)
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
const icons = {
  Menu: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-menu" aria-hidden="true"><path d="M4 5h16"></path><path d="M4 12h16"></path><path d="M4 19h16"></path></svg>',
  House:
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-house lucide-home" aria-hidden="true"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"></path><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path></svg>',
  Parallelogram:
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-parallelogram" aria-hidden="true"><path d="M21 3a1 1 0 0 1 .95 1.314L16.9 19.627A2 2 0 0 1 15 21H3a1 1 0 0 1-.95-1.314L7.1 4.373A2 2 0 0 1 9 3z"></path></svg>',
  ChevronDown:
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-down" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>',
  Settings:
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-settings" aria-hidden="true"><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"></path><circle cx="12" cy="12" r="3"></circle></svg>',
};
import { screens, route, resolveScreen, showScreen, parameter } from '/static/layouts/routes.js';
import { api } from '/static/api/client.js';
import {
  changes,
  fetchProjects,
  snapshot,
  notifying,
  publishProjectState,
  showProjects,
} from '/static/components/project-selector.js';

const root = document.getElementById('app-nav');
if (root) {
  const node = (tag, className, text = '') =>
    Object.assign(document.createElement(tag), { className, textContent: text });
  root.setAttribute('role', 'banner');
  const nav = node('nav', 'rail');
  const icon = (name) => {
    const template = document.createElement('template');
    template.innerHTML = icons[name];
    return template.content.firstElementChild;
  };
  nav.setAttribute('aria-label', '機能一覧');
  const label = document.createElement('label');
  label.className = 'project-picker';
  const select = document.createElement('select');
  select.disabled = true;
  select.id = 'app-project';
  select.setAttribute('aria-label', '作業プロジェクト');
  label.append(select, icon('ChevronDown'));
  const status = document.createElement('span');
  status.id = 'app-project-status';
  status.setAttribute('role', 'status');
  status.textContent = '読み込み中…';
  const guide = document.createElement('div');
  guide.id = 'app-guide';
  const summary = document.createElement('button');
  summary.type = 'button';
  summary.setAttribute('aria-controls', guide.id);
  summary.textContent = '初回ガイド';
  function showGuide(open) {
    guide.hidden = !open;
    summary.setAttribute('aria-expanded', String(open));
  }
  summary.onclick = () => showGuide(guide.hidden);
  showGuide(false);
  guide.append(
    'Waterfall Dev Assistant は設計から実装・テストまでのウォーターフォール開発を支援します。まずプロジェクト管理で名前とフォルダを登録し、資料を設定します。「設計資料・実装計画」で計画を作成してください。工程は自由に移動できます。実際の進捗は「タスク確認」に表示されます。切替前に入力を保存してください。',
  );
  const skip = document.createElement('button');
  skip.type = 'button';
  skip.textContent = '作業欄へ ↓';
  skip.className = 'skip';
  skip.onclick = () => focusStep(nav.querySelector('[aria-current=page]')?.dataset.step);
  const menu = node('button', 'menu-toggle', 'メニュー');
  menu.type = 'button';
  menu.setAttribute('aria-label', 'メニュー');
  menu.replaceChildren(icon('Menu'));
  menu.setAttribute('aria-haspopup', 'dialog');
  menu.setAttribute('aria-expanded', 'false');
  const drawer = node('dialog', '');
  drawer.id = 'app-drawer';
  drawer.setAttribute('aria-labelledby', 'app-drawer-title');
  const heading = node('strong', '', '機能メニュー');
  heading.id = 'app-drawer-title';
  const close = node('button', '', '閉じる');
  close.type = 'button';
  close.autofocus = true;
  const top = node('div', 'drawer-title');
  top.append(heading, close);
  drawer.append(top);
  menu.onclick = () => {
    root.append(drawer);
    drawer.append(nav);
    drawer.showModal();
    drawer.scrollTop = 0;
    menu.setAttribute('aria-expanded', 'true');
  };
  close.onclick = () => drawer.close();
  drawer.onclose = () => {
    if (drawer.open) return;
    menu.setAttribute('aria-expanded', 'false');
    root.append(nav);
    drawer.remove();
  };
  document.defaultView.matchMedia?.('(min-width: 961px)').addEventListener('change', (e) => {
    if (e.matches && drawer.open) drawer.close();
  });
  const bar = node('div', 'app-bar');
  const crumb = node('div', 'hint');
  const brand = node('strong', 'brand', 'Waterfall Dev Assistant');
  brand.prepend(icon('Parallelogram'));
  const mobileBrand = node('strong', 'mobile-brand', brand.textContent);
  bar.append(menu, label, node('span', 'divider', '/'), crumb);
  root.replaceChildren(skip, mobileBrand, bar, status, guide, nav);
  const controls = node('nav', 'directions');
  controls.setAttribute('aria-label', '工程の前後移動');
  const footer = node('footer', '');
  footer.id = 'app-footer';
  const bottom = node('nav', '');
  bottom.setAttribute('aria-label', 'フッターメニュー');
  const back = node('button', '', 'ページ上部へ');
  back.type = 'button';
  back.onclick = () => {
    select.disabled ? skip.focus() : select.focus();
    root.scrollIntoView();
  };
  footer.append(bottom, summary, back);
  // 待機中と中止の案内。移動欄の直前に置き、本文の途中では画面の下端に留める。
  const notice = node('div', 'move-notice');
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  document.body.append(notice, controls, footer);

  // ルート直下の taskId は、実装支援を開く旧リンク。
  const path =
    location.pathname === '/' && new URLSearchParams(location.search).has('taskId')
      ? '/review'
      : location.pathname;
  const main = document.querySelector('main');
  const originalTitle = document.title;
  const local = node('nav', 'screen-links');
  local.setAttribute('aria-label', '作業の切り替え');
  // 登録状況を示すタブを持つ画面では、同じ切替を二重に置かない。
  if (screens.has(path) && !main?.querySelector('[role=tablist]')) main?.querySelector('h1')?.closest('header, .bar')?.after(local);
  const home = document.getElementById('destinations');
  const chat = '/implementation-chat';
  const stages = ['設計', '実装', 'テスト'];
  // 同じ画面内の工程は入力を残したまま移動する。閲覧で進捗は変更しない。
  const steps = [
    [
      'setup',
      '/projects',
      '資料・規約の登録',
      '案件を登録し、資料の初期設定で仕様書・観点表・規約を選びます。',
      '#setup',
      'プロジェクト管理',
    ],
    ['tasks', '/tasks', 'タスク確認', '計画を選び、対象のタスクと依存関係を確認します。', '#plan'],
    [
      'impact',
      chat,
      '影響分析',
      'タスクと対象ファイルを確認し、影響を分析して保存します。',
      '#files, #scope',
    ],
    [
      'chat',
      chat,
      '実装チャット',
      '同じ会話で依頼の照合、候補選択、差分の確認と承認を進めます。',
      '#request',
    ],
    [
      'test',
      '/testing',
      'テスト設計',
      '変更案・設計資料・観点を選び、ケースを生成します。',
      '#builder summary',
    ],
    [
      'record',
      '/testing',
      '手動実行・結果記録',
      'ケースの手順に沿って手動で実行し、実測値を記録します。',
      '#cases',
    ],
    [
      'results',
      '/testing',
      '結果確認・修正',
      '実行履歴の差分と修正案を確認し、修正が必要なら実装に戻ります。',
      '#counts',
    ],
  ];
  const stageSteps = [[0, 1, 2], [3], [4, 5, 6]];
  const tools = [
    ['/design', '設計資料・実装計画', 0],
    ['/uml', 'UML', 0],
    ['/inspection', '観点表', 0],
    ['/ai-rules.html', 'AI指示・規約', 0],
    ['/traceability', 'トレーサビリティ', 0],
    ['/ledger', '案件の記録', 0],
    ['/consistency', '文書整合性', 0],
    ['/review', '実装・変更レビュー', 3],
    ['/security', 'セキュリティ', 4],
  ];
  const settings = document.getElementById('app-settings');
  const managed = [
    ['/settings', '設定'],
    ['/knowledge', 'ナレッジ'],
    ['/github', 'GitHub'],
    ['/ai-settings', 'AI接続設定'],
  ];
  const view = document.defaultView;
  let available = ['/projects', '/', '/review'];

  const approvalLabels = {
    unknown: '承認状態を確認できていません',
    empty: '変更案なし',
    pending: '未承認',
    partial: '部分承認済み・残りは承認待ち',
    approved: '全ブロック承認済み',
  };
  function updateReview() {
    const label = controls.querySelector('.approval-state');
    if (!label) return;
    const state = root.dataset.review;
    label.textContent = '選択タスクの変更案　' + (approvalLabels[state] ?? approvalLabels.unknown);
    const test = controls.querySelector('.move[data-step=test]');
    const approved = state === 'approved';
    if (test) {
      test.textContent = approved ? 'テスト設計へ進む' : 'テスト設計を見る';
      test.classList.toggle('primary', approved);
    }
    controls.querySelector('.check-diff').classList.toggle('primary', !approved || !test);
  }
  root.addEventListener('ach:review', updateReview);

  function renderLinks(paths) {
    available = paths;
    const next = document.getElementById('next');
    next?.replaceChildren();
    const track = node('ol', 'track');
    const groups = [];
    const query = new URLSearchParams(location.search);
    const screen = resolveScreen(path, query);
    const managedPage = managed.find(([url]) => url === path);
    const tool =
      path === '/' ? ['/', 'ダッシュボード'] : (managedPage ?? tools.find(([url]) => url === path));
    const direct = steps.findIndex(([key, url]) => url === path && key === screen);
    const current = tool
      ? tool[2]
      : direct >= 0
        ? direct
        : path === chat
          ? 3
          : steps.findIndex(([, url]) => url === path);
    const entries = new Map();
    const anchor = (url, title) => {
      const link = node('a', '', title);
      link.href = url + location.hash;
      return link;
    };
    for (const [index, stage] of stages.entries()) {
      const row = node('li', 'stage');
      const toggle = node('button', 'expand');
      toggle.type = 'button';
      toggle.setAttribute('aria-label', index + 1 + ' ' + stage);
      toggle.append(node('span', 'number', String(index + 1)), stage, icon('ChevronDown'));
      toggle.onclick = () =>
        toggle.setAttribute(
          'aria-expanded',
          String(toggle.getAttribute('aria-expanded') !== 'true'),
        );
      row.append(toggle);
      groups.push(row);
      for (const i of stageSteps[index]) {
        const [key, page, name, , , screen] = steps[i];
        const url = key === 'chat' && !paths.includes(chat) ? '/review' : page;
        if (!paths.includes(url)) continue;
        const link = anchor(
          route(url, url === '/review' ? 'blocks' : parameter(url) === 'step' ? key : undefined),
          url === '/review' ? '変更レビュー' : name,
        );
        link.dataset.step = key;
        if (screen) link.textContent = screen;
        if (i === current && (!tool || (path === '/review' && !paths.includes(chat)))) {
          row.classList.add('here');
          link.setAttribute('aria-current', 'page');
        }
        entries.set(i, link);
        row.append(link);
        if (url === '/tasks') next?.append(anchor(url, 'タスク'));
      }
      if (index === 1 && paths.includes(chat))
        row.append(anchor(chat + '?step=choose', '候補選択'));
      if (index === 1 && paths.includes('/review') && paths.includes(chat)) {
        const diff = anchor(route('/review', 'blocks'), '差分承認');
        diff.className = 'diff-link';
        if (path === '/review') diff.setAttribute('aria-current', 'page');
        row.append(diff);
      }
    }
    for (const [url, title, stage] of tools) {
      if (!paths.includes(url)) continue;
      const link = anchor(route(url), title);
      if (url === path) link.setAttribute('aria-current', 'page');
      if (url !== '/review')
        groups[stageSteps.findIndex((indices) => indices.includes(stage))].append(link);
      if (['/design', '/inspection', '/ai-rules.html'].includes(url))
        next?.append(anchor(url, title));
    }
    const initial = stageSteps.findIndex((indices) => indices.includes(current));
    for (const [index, row] of groups.entries()) {
      if (row.childElementCount === 1) continue;
      const active = index === (initial < 0 ? (paths.includes(chat) ? 1 : 0) : initial);
      row.firstChild.setAttribute('aria-expanded', String(active));
      if (active) row.classList.add('here');
      track.append(row);
    }
    nav.replaceChildren(brand);
    if (paths.includes('/')) {
      const dash = anchor('/', 'ダッシュボード');
      dash.className = 'home-link';
      dash.prepend(icon('House'));
      if (path === '/') dash.setAttribute('aria-current', 'page');
      nav.append(dash);
    }
    nav.append(track);
    showCount();
    if (paths.includes('/settings')) {
      const config = anchor(route('/settings'), '設定');
      config.className = 'settings-button';
      config.prepend(icon('Settings'));
      if (managedPage)
        config.setAttribute('aria-current', path === '/settings' ? 'page' : 'location');
      nav.append(config);
    }
    const step = steps[current];
    const title =
      (screen && screens.get(path)?.[screen]) || tool?.[1] || step?.[2] || originalTitle;
    crumb.replaceChildren(node('strong', '', title));
    controls.replaceChildren();
    controls.hidden = path === '/';
    if (path === '/review') controls.append(node('span', 'approval-state'));
    const move = (i, prefix) => {
      const target = entries.get(i);
      if (!target) return;
      const link = node(
        'a',
        'move',
        prefix + (i === 3 && !paths.includes(chat) ? '変更レビュー' : steps[i][2]),
      );
      link.href = target.href;
      link.dataset.step = steps[i][0];
      controls.append(link);
    };
    const indices = [...entries.keys()];
    if (tool && entries.has(current) && (current === 0 || paths.includes(chat)))
      move(current, '← 戻る　');
    else if (current > 0)
      move(
        indices.findLast((i) => i < current),
        '← 戻る　',
      );
    if (current == null && path !== '/' && paths.includes('/')) {
      controls.append(anchor('/', '← ダッシュボードに戻る'));
    }
    if (path === '/review') {
      const check = node('button', 'check-diff', '差分を確認する');
      check.type = 'button';
      check.onclick = () => {
        changeScreen('blocks');
        document.getElementById('blocks-title')?.focus();
      };
      controls.append(check);
    }
    if (current === 6) move(3, '修正へ　');
    else
      move(
        indices.find((i) => i > (current ?? -1)),
        '次へ　',
      );
    if (settings) {
      for (const link of settings.querySelectorAll('[data-page]')) {
        link.hidden = !paths.includes(link.dataset.page);
        if (!link.hidden) link.href = route(link.dataset.page, link.dataset.view) + location.hash;
        else link.removeAttribute('href');
      }
      for (const section of settings.querySelectorAll('section'))
        section.hidden = !section.querySelector('a[href]');
    }
    if (home) {
      home.replaceChildren();
      for (const [page, key, name, description] of [
        ['/projects', 'manage', '案件管理', 'フォルダと作業対象を選択'],
        ['/projects', 'materials', '資料登録', '仕様書・規約・観点表を準備'],
        ['/design', 'plans', '実装計画', '設計資料を工程に分割'],
        ['/tasks', 'list', 'タスク確認', '進捗と依存関係を確認'],
        ['/tasks', 'branches', 'Branch Tree', '履歴と予定を確認'],
        [chat, 'chat', '実装チャット', '仕様照合から差分の承認まで'],
        ['/review', 'impact', '実装支援', '影響分析と変更案の登録'],
        ['/review', 'blocks', '部分承認', 'タスクの差分を確認'],
        ['/review', 'cli', '工程承認', 'CLI の計画を順に確認'],
        ['/review', 'git', 'Git 状態', 'ステージ済み・未ステージの差分'],
        ['/testing', 'test', 'テスト設計', 'ケースを作成して結果を記録'],
        ['/settings', 'menu', '設定', '接続・表示名・ナレッジ・保存先・控え'],
      ]) {
        if (!paths.includes(page)) continue;
        const link = anchor(route(page, key), name);
        link.append(node('span', '', description));
        home.append(link);
      }
    }
    local.replaceChildren();
    for (const [key, title] of Object.entries(screens.get(path) ?? {})) {
      const link = anchor(route(path, key), title);
      link.dataset.screen = key;
      if (screen === key) link.setAttribute('aria-current', 'page');
      local.append(link);
    }
    bottom.replaceChildren();
    for (const [url, title] of [
      ['/', 'ダッシュボード'],
      ['/projects', '案件管理'],
      ['/tasks', 'タスク一覧'],
      ['/settings', '設定'],
    ]) {
      if (!paths.includes(url)) continue;
      const link = anchor(route(url), title);
      if (url === path) link.setAttribute('aria-current', 'page');
      bottom.append(link);
    }
    if (managedPage && path !== '/settings' && paths.includes('/settings'))
      controls.append(anchor('/settings', '設定に戻る'));
    if (path === '/review') updateReview();
    else if (current === 3 && entries.has(4))
      controls.querySelector('[data-step=test]').textContent = 'テスト設計を見る';
  }

  let waiting = 0;
  function showCount() {
    const diff = nav.querySelector('.diff-link');
    if (!diff) return;
    diff.querySelector('small')?.remove();
    if (waiting) diff.append(node('small', '', String(waiting)));
  }
  root.addEventListener('ach:waiting', (event) => {
    waiting = event.detail;
    showCount();
  });
  const reviewTargets = {
    impact: 'impl-title',
    proposal: 'proposal-title',
    blocks: 'blocks-title',
    cli: 'cli-title',
    git: 'summary-label',
  };
  function focusStep(key) {
    const step = steps.find(([id]) => id === key);

    if (key === 'test' && document.getElementById('builder'))
      document.getElementById('builder').open = true;
    const target =
      (path === '/review' && reviewTargets[key]
        ? document.getElementById(reviewTargets[key])
        : null) ??
      step?.[4]
        .split(', ')
        .map((s) => document.querySelector(s))
        .find((el) => el?.getClientRects().length) ??
      document.querySelector('main h1');
    if (!target) return;
    if (target.tabIndex < 0) target.tabIndex = -1;
    target.focus();
    target.scrollIntoView({ block: 'center' });
  }

  // 変更を戻した入力や保存後に残る値は、破棄確認の対象にしない。
  const edits = new WeakSet();
  const edited = () =>
    main &&
    (Boolean(main.querySelector('[data-unsaved]')) ||
      [...main.querySelectorAll('input,textarea,select')].some(
        (field) =>
          edits.has(field) &&
          (field.type === 'file'
            ? field.files.length > 0
            : field.type === 'checkbox' || field.type === 'radio'
              ? field.checked !== field.defaultChecked
              : field.tagName === 'SELECT' || field.value !== field.defaultValue),
      ));
  // 一覧を作り直す画面は、書きかけの選択があることを data-unsaved で示す。
  // 確認が済んだ後は、ブラウザーの確認を重ねて出さない。
  const forget = () => {
    for (const area of main?.querySelectorAll('[data-unsaved]') ?? [])
      area.removeAttribute('data-unsaved');
    return true;
  };
  // 送信済みの処理や確認待ちの結果がある欄には、各画面が印を付ける。
  const unfinished = () => Boolean(main?.querySelector('[data-unfinished]'));
  document.querySelector('main')?.addEventListener('input', ({ target }) => {
    if (
      !home &&
      path !== '/traceability' &&
      target.matches('textarea, input:not([type=checkbox], [type=radio]), form select, form input')
    )
      edits.add(target);
  });
  main?.addEventListener('ach:saved', ({ target }) => {
    for (const field of target.elements) edits.delete(field);
  });
  function leavePage(detail = 'navigate') {
    if (['/projects', '/tasks'].includes(location.pathname))
      return document.dispatchEvent(
        new view.CustomEvent('ach:before-leave', { cancelable: true, detail }),
      );
    if (unfinished())
      return view.confirm(
        (edited() ? '未保存の入力と、' : '') +
          'AI が作成中の結果や確認待ちの結果は失われます。移動しますか？',
      );
    return (
      !edited() || (view.confirm('未保存の入力がある場合は失われます。移動しますか？') && forget())
    );
  }
  // 案件を取得できない間は照合できない。別のタスクを開かせず、表示中の URL の指定を移動先で照合する。
  function requested(link) {
    const query = requestedIds();
    if (!query.get('projectId') || !query.get('taskId')) return;
    if (link.pathname === '/tasks' && !query.get('planId')) return;
    return withQuery(link, query);
  }
  function withQuery(link, query) {
    const url = new URL(link.href);
    if (!query.has('taskId') || fixed(link)) return;
    if (passing.has(url.pathname)) return writeWork(url, query);
    for (const key of idKeys)
      for (const value of query.getAll(key)) url.searchParams.append(key, value);
    return url;
  }
  // 画面に表示中の選択。テスト画面だけは選択欄がなく、照合済みの ID を持つ。
  function selection(projectId) {
    if (!holding) {
      const query = requestedIds();
      return query.get('projectId') === projectId
        ? { taskId: query.get('taskId'), planId: query.get('planId') }
        : {};
    }
    const verified = document.getElementById('workspace')?.dataset;
    const picker = document.getElementById('task');
    let taskId = picker?.value;
    let planId = picker?.selectedOptions?.[0]?.dataset.planId;
    if (location.pathname === '/tasks') {
      taskId = document.querySelector('#list button[aria-current=true]')?.value;
      planId = document.getElementById('plan')?.value;
    } else if (path === '/testing' && verified?.projectId === projectId) {
      taskId = verified.taskId;
      planId = verified.planId;
    }
    return { taskId, planId };
  }
  // タスクを選ぶ画面。この画面の間では、どちらの方向にも表示中のタスクを引き継ぐ。
  const targets = [chat, '/review', '/testing', '/tasks', '/inspection', '/ai-rules.html'];
  const holding = targets.includes(path);
  // タスクを選ぶ欄がない画面。作業中のタスクを URL で持ち運び、次にタスクを選ぶ画面へ渡す。
  const passing = new Set(
    ['/', ...[...tools, ...managed].map(([url]) => url), ...steps.map(([, url]) => url)].filter(
      (url) => !targets.includes(url),
    ),
  );
  const idKeys = ['projectId', 'planId', 'taskId'];
  // 画面自身の引数（要件対応表の planId、ルート直下の taskId）と区別する名前で持つ。
  const workKey = (key) => 'work' + key[0].toUpperCase() + key.slice(1);
  function writeWork(url, query) {
    for (const key of idKeys) url.searchParams.delete(workKey(key));
    // 重複した指定は一つに選ばず、移動先の照合で使えない指定として扱う。
    for (const key of idKeys)
      if (query.has(key)) url.searchParams.append(workKey(key), query.getAll(key).join(','));
    return url;
  }
  // URL にあるタスクの指定。タスクを選ばない画面では、持ち運んでいる指定を読む。
  function requestedIds() {
    const query = new URLSearchParams(location.search);
    if (holding) return query;
    const ids = new URLSearchParams();
    for (const key of idKeys)
      for (const value of query.getAll(workKey(key))) ids.append(key, value);
    return ids;
  }
  // 別の案件のタスクは持ち運ばない。案件の指定がなければ、確認できた案件のタスクとして扱う。
  function checkWork() {
    const { projectState, activeProjectId } = root.dataset;
    const query = requestedIds();
    if (holding || projectState !== 'ready' || !query.has('taskId')) return;
    const url = new URL(location.href);
    if (!query.has('projectId') && activeProjectId) query.set('projectId', activeProjectId);
    writeWork(url, query.get('projectId') === activeProjectId ? query : new URLSearchParams());
    if (url.href !== location.href) view.history.replaceState(view.history.state, '', url);
  }
  root.addEventListener('ach:project-state', checkWork);
  // 一覧の項目など、リンク自体が対象を指定している場合は、作業中のタスクで上書きしない。
  function fixed({ href }) {
    const { pathname, searchParams: query } = new URL(href);
    if (query.has('taskId')) return true;
    return !passing.has(pathname) && (query.has('caseId') || query.has('planId'));
  }
  // 各画面で照合済みの選択を優先する。案件を越えて選択を引き継がない。
  function destination(link) {
    if (!targets.includes(link.pathname) && !passing.has(link.pathname)) return;
    // 案件を取得できない間は、最後に確認した案件の選択を移動先で照合する。
    const failed = root.dataset.projectState === 'error';
    const projectId = root.dataset.activeProjectId || (failed && snapshot?.activeProjectId);
    return compose(link, projectId) ?? (failed ? requested(link) : undefined);
  }
  // タスク確認は計画も必要とする。partial は、計画が不明でも開いた先で理由を示すために使う。
  function compose(link, projectId, partial = false) {
    const { taskId, planId } = projectId ? selection(projectId) : {};
    if (
      (!taskId && !planId) ||
      (link.pathname === '/tasks' && !planId && !partial) ||
      (!taskId && link.pathname !== '/tasks')
    )
      return;
    const url = new URL(link.href);
    if (passing.has(url.pathname))
      return writeWork(url, new URLSearchParams({ projectId, ...(planId && { planId }), taskId }));
    url.searchParams.set('projectId', projectId);
    if (planId) url.searchParams.set('planId', planId);
    else url.searchParams.delete('planId');
    if (taskId) url.searchParams.set('taskId', taskId);
    else url.searchParams.delete('taskId');
    return url;
  }

  // 文書内では照合済みの選択と下書きを共有し、古い履歴の ID に戻さない。
  function syncSelection() {
    if (path === '/inspection') return syncInspection();
    if (![chat, '/review', '/tasks', '/ai-rules.html'].includes(path)) return;
    const url = new URL(location.href);
    url.pathname = path;
    const selected = destination(url);
    if (selected && selected.href !== location.href) view.history.replaceState(null, '', selected);
  }
  // 観点表は「表のみ管理」も選べる。指定が無効な間は URL を残す。
  function syncInspection() {
    const picker = document.getElementById('task');
    const projectId = root.dataset.activeProjectId;
    if (!projectId || !picker || picker.selectedIndex < 0) return;
    const url = new URL(location.href);
    if ((url.searchParams.get('taskId') ?? '') === picker.value) return;
    for (const key of ['projectId', 'planId', 'taskId']) url.searchParams.delete(key);
    view.history.replaceState(null, '', compose(url, projectId) ?? url);
  }
  document.addEventListener('ach:selection', syncSelection);

  function changeScreen(key) {
    if (!Object.hasOwn(screens.get(path) ?? {}, key)) return;
    const url = new URL(location.href);
    url.pathname = path;
    // タスクを指定していない無効な URL だけは、指定を外して開き直す。
    if (
      path === '/testing' &&
      document.getElementById('workspace')?.dataset.invalidSelection &&
      !url.searchParams.has('taskId')
    ) {
      location.assign(route(path, key) + location.hash);
      return;
    }
    if (key === 'chat') url.searchParams.delete('step');
    else url.searchParams.set(parameter(path), key);
    const target = destination(url) ?? url;
    if (target.href !== location.href) view.history.pushState(null, '', target);
    showScreen(path, key);
    renderLinks(available);
  }

  // タスクを選ぶ画面は root.selectionReady に読込の完了を渡す。画面側の開始前は文書の読込を待つ。
  let confirmed;
  let ready;
  Object.defineProperty(root, 'selectionReady', {
    get: () => ready,
    set(value) {
      ready = value;
      Promise.resolve(value).then(() => {
        if (ready !== value) return;
        confirmed = value;
        reviewNotice();
      });
    },
  });
  if (holding && document.readyState !== 'complete')
    root.selectionReady = new Promise((resolve) =>
      document.addEventListener('DOMContentLoaded', resolve, { once: true }),
    );
  // 案件の再確認中とタスクの読込中は選択が空に見える。「選択なし」と区別する。
  function selecting() {
    if (!holding && !requestedIds().has('taskId')) return false;
    const { projectState } = root.dataset;
    if (projectState !== 'ready') return !projectState || projectState === 'loading';
    return root.selectionReady !== confirmed && !document.getElementById('task')?.value;
  }
  async function settleSelection(attempt) {
    showNotice('waiting', '案件とタスクを確認しています。終わり次第、移動します。');
    while (selecting()) {
      if (root.dataset.projectState !== 'ready') {
        await new Promise((resolve) =>
          root.addEventListener('ach:project-state', resolve, { once: true }),
        );
      } else {
        await root.selectionReady;
      }
    }
    if (navigation !== attempt || switching) return false;
    hideNotice();
    return true;
  }

  // kind は waiting（移動の待機中）、refused と planless（移動を中止）、missing（開いた時点で使えない）。
  let noticeTimer;
  function hideNotice() {
    clearTimeout(noticeTimer);
    notice.dataset.kind = '';
    notice.hidden = true;
  }
  function showNotice(kind, text, ...actions) {
    hideNotice();
    if (kind !== 'missing' && drawer.open) drawer.close();
    notice.dataset.kind = kind;
    notice.replaceChildren(node('p', '', text), ...actions);
    // 短い確認のたびに移動欄の位置をずらさず、待ち時間が続くときだけ見せる。
    if (kind === 'waiting')
      noticeTimer = setTimeout(() => {
        notice.hidden = false;
      }, 300);
    else notice.hidden = false;
  }
  const action = (text, run) =>
    Object.assign(node('button', '', text), { type: 'button', onclick: run });
  // URL で指定されたタスクを使えない状態。「表のみ管理」やタスクのない計画は正規の選択なしとして扱う。
  function broken() {
    if (!holding || !requestedIds().has('taskId')) return false;
    const workspace = document.getElementById('workspace');
    // 保存結果の確認中は作業欄を閉じるが、指定したタスクは使える。
    if (path === '/tasks') return workspace.hidden && document.getElementById('recovery').hidden;
    if (path === '/testing') return !workspace.dataset.taskId;
    return !(document.getElementById('task')?.selectedIndex >= 0);
  }
  const unusable = (link) =>
    broken() &&
    targets.includes(link.pathname) &&
    !new URL(link.href).searchParams.has('taskId') &&
    !destination(link);
  // 選択中のタスクは分かるが、タスク確認に必要な計画を決められない。
  const planless = (link) =>
    link.pathname === '/tasks' &&
    !destination(link) &&
    !!compose(link, root.dataset.activeProjectId || snapshot?.activeProjectId, true);
  const refusal = (link) =>
    fixed(link) ? '' : unusable(link) ? 'refused' : planless(link) ? 'planless' : '';
  // 読込が終わるたびに見直す。使えない指定で開いたら理由を示し、復旧したら案内を消す。
  let dismissed;
  function reviewNotice() {
    if (root.dataset.projectState !== 'ready' || notice.dataset.kind === 'waiting') return;
    if (!broken()) hideNotice();
    else if (notice.hidden && dismissed !== location.search) explain('missing');
  }
  // 指定を外して移動すると、移動先が先頭の別タスクを開く。移動せず、選び直しと再読み込みを示す。
  function explain(kind) {
    const found =
      document.getElementById('task')?.options.length ||
      document.getElementById('workspace')?.dataset.invalidSelection;
    const stopped = kind !== 'missing';
    showNotice(
      kind,
      kind === 'planless'
        ? '選択中のタスクが属する計画を確認できないため、移動していません。タスク一覧で確認してください。'
        : found
          ? (stopped
              ? '指定されたタスクが見つからないため、移動していません。'
              : '指定されたタスクが見つかりません。') + '削除されたか、別の案件・計画のタスクです。'
          : (stopped
              ? '指定されたタスクを確認できないため、移動していません。'
              : '指定されたタスクを確認できません。') +
            '画面の表示を確認し、再読み込みするか、タスクを選び直してください。',
      action('タスク一覧で選び直す', () => {
        if (leavePage()) location.assign(route('/tasks') + location.hash);
      }),
      action('再読み込み', () => {
        if (leavePage()) location.reload();
      }),
      action('閉じる', () => {
        dismissed = location.search;
        hideNotice();
      }),
    );
  }
  main?.addEventListener('change', () => {
    if (notice.dataset.kind !== 'waiting') hideNotice();
  });

  let navigation = 0;
  function cancelMove() {
    if (notice.dataset.kind === 'waiting') hideNotice();
    return ++navigation;
  }
  // 待機中に履歴で離れた場合、戻ったときに古い移動を再開しない。
  view.addEventListener('pagehide', cancelMove);

  // 新しいタブで開く操作は移動処理を通らない。押した時点の選択をリンクに入れ、どの開き方でも同じタスクを開く。
  const originals = new WeakMap();
  function restoreLink(link) {
    const saved = originals.get(link);
    if (saved && link.href === saved.full) link.setAttribute('href', saved.href);
    originals.delete(link);
  }
  function address(link) {
    const url = destination(link);
    if (url) return url;
    const shown = compose(link, root.dataset.activeProjectId || snapshot?.activeProjectId, true);
    if (shown) return shown;
    // 確定していない指定と使えない指定はそのまま渡し、開いた先で照合して理由を示す。
    if (!holding || selecting() || broken()) return withQuery(link, requestedIds());
  }
  function prepareLink(event) {
    const link = event.target.closest?.('a[href]');
    if (!link || link.origin !== location.origin) return;
    if (!targets.includes(link.pathname) && !passing.has(link.pathname)) return;
    restoreLink(link);
    if (fixed(link)) return;
    const url = address(link);
    if (!url) return;
    const href = link.getAttribute('href');
    link.href = url.href;
    originals.set(link, { href, full: link.href });
  }
  for (const type of ['pointerdown', 'contextmenu', 'keydown', 'dragstart', 'click'])
    document.addEventListener(type, prepareLink, true);

  // タスクを選ぶ画面どうしは照合済みの選択だけを渡す。選ばない画面が関わる移動は、次に選ぶ画面で照合する。
  const onward = (link) =>
    fixed(link)
      ? undefined
      : holding && targets.includes(link.pathname)
        ? destination(link)
        : address(link);
  async function navigate(event) {
    const link = event.target.closest('a[href]');
    if (
      !link ||
      link.origin !== location.origin ||
      link.hasAttribute('download') ||
      (link.target && link.target !== '_self') ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    // 切替中は作業欄が閉じ、元の承認ボタンの位置に別のリンクが移動する場合がある。
    if (switching) {
      event.preventDefault();
      return;
    }
    restoreLink(link);
    const attempt = cancelMove();
    if (link.pathname !== path || path === '/design' || main?.inert) {
      // 確認中に移動する場合も、照合済みの ID だけで移動する。
      if (selecting() && targets.includes(link.pathname) && !fixed(link)) {
        event.preventDefault();
        if (!(await settleSelection(attempt))) return;
        const reason = refusal(link);
        if (reason) explain(reason);
        else if (leavePage()) location.assign((onward(link) ?? link).href);
        return;
      }
      const reason = refusal(link);
      if (reason) {
        event.preventDefault();
        explain(reason);
        return;
      }
      if (!leavePage()) {
        event.preventDefault();
        return;
      }
      if (drawer.open) drawer.close();
      const url = onward(link);
      if (url) {
        event.preventDefault();
        location.assign(url.href);
      }
      return;
    }
    event.preventDefault();
    if (drawer.open) drawer.close();
    const key = resolveScreen(path, new URL(link.href).searchParams);
    if (key) changeScreen(key);
    if (link.search.includes('step=choose')) {
      const history = document.getElementById('history');
      if (history) {
        (document.querySelector('#comparison:not([hidden])') ?? history).focus();
        return;
      }
    }
    focusStep(path === '/review' ? key : (link.dataset.step ?? key));
  }
  // 本文の動的リンクも同じ経路で確認する。再描画でリンクが外れる前に一度だけ扱う。
  document.addEventListener('click', navigate);
  function restore() {
    checkWork();
    syncSelection();
    document.title = originalTitle;
    showScreen(path, resolveScreen(path, new URLSearchParams(location.search)));
    renderLinks(available);
  }
  view.addEventListener('popstate', () => {
    cancelMove();
    restore();
  });
  document.addEventListener('ach:workflow', ({ detail }) => changeScreen(detail));
  // 設計は同じフォームを作り替えるため、既存のボタンを確認付きのリンクに置き換える。
  if (path === '/design') {
    const actions = document.getElementById('design-tabs');
    if (actions && local.isConnected) actions.classList.add('outside-route');
  }
  showScreen(path, resolveScreen(path, new URLSearchParams(location.search)));
  renderLinks(available);
  api('/api/pages').then(renderLinks, () => {
    nav.append('機能一覧を取得できません。');
  });
  let revision = 0;
  let switching = false;

  function reloadProject() {
    // 別案件の同名タスクに引き継がない。認証用フラグメントと工程は維持する。
    const url = new URL(location.href);
    url.pathname = path;
    for (const key of ['changeRequest', 'base', 'request']) url.searchParams.delete(key);
    for (const key of [...idKeys, 'caseId', 'document', 'specId', 'inspectionId', ...idKeys.map(workKey)]) url.searchParams.delete(key);
    if (url.href !== location.href) view.history.replaceState(null, '', url);
    forget();
    location.reload();
  }
  function refresh() {
    if (!switching && !notifying) loadProjects();
  }
  if (changes) changes.onmessage = refresh;
  document.addEventListener('ach:project-resync', refresh);
  document.defaultView.addEventListener('focus', refresh);
  document.defaultView.addEventListener('pageshow', (event) => {
    if (event.persisted) refresh();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
  });
  async function loadProjects(recovering = false) {
    const current = ++revision;
    select.disabled = true;

    publishProjectState('loading');

    try {
      const data = await fetchProjects();
      if (current !== revision) return;
      // 表示中の対象と異なる場合、古い画面には ready を通知しない。
      if (snapshot && snapshot.activeProjectId !== data.activeProjectId) {
        switching = true;
        reloadProject();
        return;
      }

      if (!snapshot) showGuide(!data.activeProjectId);
      showProjects(data);
      const overview = document.getElementById('overview');
      if (overview) {
        const active = data.projects.find((item) => item.id === data.activeProjectId);
        overview.textContent = active
          ? '作業中　' + active.name + '　／　登録案件 ' + data.projects.length + ' 件'
          : '案件管理からプロジェクトを登録・選択してください。';
      }

      if (recovering) {
        status.textContent =
          '切り替えに失敗したため、作業対象を再取得しました。' + status.textContent;
        select.focus();
      }
    } catch {
      if (current !== revision) return;
      select.replaceChildren();
      status.textContent = 'プロジェクトを取得できません。起動時のURLから開き直してください。';

      publishProjectState('error');
    }
  }
  loadProjects();
  select.onchange = async () => {
    const id = select.value;
    if (!id || select.disabled) return;
    if (
      (edited() ||
        unfinished() ||
        ['/projects', '/tasks'].includes(location.pathname) ||
        (location.pathname === chat && document.getElementById('request')?.value)) &&
      !leavePage('switch')
    ) {
      select.value = snapshot.activeProjectId ?? '';
      return;
    }
    switching = true;
    ++revision;
    cancelMove();
    select.disabled = true;
    publishProjectState('switching');
    status.textContent = '切り替え中…';
    try {
      await api('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'switch', id }),
      });
      changes?.postMessage('refresh');
      reloadProject();
    } catch {
      publishProjectState('error');
      changes?.postMessage('refresh');
      switching = false;
      await loadProjects(true);
    }
  };
}
