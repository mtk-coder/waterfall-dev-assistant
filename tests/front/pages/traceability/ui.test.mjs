import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { setImmediate as settle } from 'node:timers/promises';

test('案件切替後に旧応答を描画しない。要件タイトルはテキストで描画する', async (t) => {
  const root = new URL('../../../../front/', import.meta.url);
  const dom = new JSDOM(
    readFileSync(new URL('pages/traceability/traceability.html', root), 'utf8'),
    { url: 'http://localhost/traceability#synthetic' },
  );
  const { document, location } = dom.window;
  Object.assign(globalThis, { document, location });
  const hooks = registerHooks({
    resolve(spec, ctx, next) {
      return next(spec.startsWith('/static/') ? new URL(spec.slice(8), root).href : spec, ctx);
    },
  });
  t.after(() => {
    dom.window.close();
    hooks.deregister();
    delete globalThis.document;
    delete globalThis.location;
  });
  const pending = Promise.withResolvers();
  const result = (projectId) =>
    Response.json({
      projectId,
      planId: '',
      plans: [],
      columns: {},
      targets: [],
      rows: [{ id: 'SPEC-' + projectId, title: '<img>' + projectId, cells: {} }],
    });
  t.mock.method(globalThis, 'fetch', async (path) =>
    path.endsWith('planId=') && path.includes('projectId=first') ? pending.promise : result('next'),
  );
  await import(new URL('pages/traceability/ui.js', root));
  const nav = document.getElementById('app-nav');
  for (const id of ['first', 'next']) {
    Object.assign(nav.dataset, { activeProjectId: id, projectState: 'ready' });
    document.dispatchEvent(new dom.window.Event('ach:project-state'));
  }
  await settle();
  pending.resolve(result('first'));
  await settle();
  assert.match(document.getElementById('rows').textContent, /<img>next/);
  assert.equal(document.querySelector('#rows img'), null);
});

test('レビューの要再確認は、資料が変わった場合と、控えを読めず確かめられない場合を分けて示す', async (t) => {
  const root = new URL('../../../../front/', import.meta.url);
  const dom = new JSDOM(
    readFileSync(new URL('pages/traceability/traceability.html', root), 'utf8'),
    { url: 'http://localhost/traceability#synthetic' },
  );
  const { document, location } = dom.window;
  Object.assign(globalThis, { document, location });
  const hooks = registerHooks({
    resolve(spec, ctx, next) {
      return next(spec.startsWith('/static/') ? new URL(spec.slice(8), root).href : spec, ctx);
    },
  });
  t.after(() => {
    dom.window.close();
    hooks.deregister();
    delete globalThis.document;
    delete globalThis.location;
  });
  const target = (id, extra) => ({
    column: 'review', id, title: id, planId: '', specIds: ['SPEC-a'], state: '要再確認', evidence: '', ...extra,
  });
  const item = (id) => ({ id, state: '要再確認', automatic: true });
  const items = ['INSPECTION-a', 'INSPECTION-b'].map(item);
  const review = { items, state: '要再確認', gaps: [], missing: true };
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      projectId: 'p',
      planId: '',
      plans: [],
      columns: { review: 'レビュー' },
      targets: [target('INSPECTION-a'), target('INSPECTION-b', { unreadable: true })],
      rows: [{ id: 'SPEC-a', title: '仕様', cells: { review } }],
    }),
  );
  await import(new URL('pages/traceability/ui.js', root).href + '?recheck');
  const nav = document.getElementById('app-nav');
  Object.assign(nav.dataset, { activeProjectId: 'p', projectState: 'ready' });
  document.dispatchEvent(new dom.window.Event('ach:project-state'));
  await settle();
  await settle();
  document.querySelector('dialog').showModal = () => {};
  document.querySelector('#rows button[data-state]').click();
  await settle();
  await settle();
  const texts = [...document.querySelectorAll('#proof details details')].map((d) => d.textContent);
  const shown = (id) => texts.find((text) => text.includes(id));
  assert.match(shown('INSPECTION-a'), /関係する設計資料の本文が変わりました/);
  assert.match(shown('INSPECTION-b'), /読めないため、本文が変わったか確かめられません/);
  assert.doesNotMatch(shown('INSPECTION-b'), /本文が変わりました/);
});

// 要件ごとの状態を返すサーバーの代わり。
async function open(t, name, respond) {
  const root = new URL('../../../../front/', import.meta.url);
  const dom = new JSDOM(
    readFileSync(new URL('pages/traceability/traceability.html', root), 'utf8'),
    { url: 'http://localhost/traceability?view=matrix#synthetic' },
  );
  const { document, location } = dom.window;
  Object.assign(globalThis, { document, location });
  const hooks = registerHooks({
    resolve(spec, ctx, next) {
      return next(spec.startsWith('/static/') ? new URL(spec.slice(8), root).href : spec, ctx);
    },
  });
  t.after(() => {
    dom.window.close();
    hooks.deregister();
    delete globalThis.document;
    delete globalThis.location;
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (path, options = {}) => {
    const url = new URL(path, 'http://localhost');
    const body = options.body && JSON.parse(options.body);
    if (url.pathname === '/api/traceability')
      return Response.json({
        projectId: 'p',
        planId: '',
        plans: [],
        columns: { implementation: '実装' },
        targets: [],
        rows: ['SPEC-a', 'SPEC-b'].map((id) => ({
          id,
          title: '仕様 ' + id,
          cells: { implementation: { items: [], state: '未実施', gaps: [], missing: true } },
        })),
      });
    calls.push({ query: url.searchParams, body });
    return respond(url.searchParams, body);
  });
  await import(new URL('pages/traceability/ui.js', root).href + '?' + name);
  const nav = document.getElementById('app-nav');
  Object.assign(nav.dataset, { activeProjectId: 'p', projectState: 'ready' });
  document.dispatchEvent(new dom.window.Event('ach:project-state'));
  const wait = async () => {
    for (let i = 0; i < 12; i++) await settle();
  };
  await wait();
  const find = (text) =>
    [...document.querySelectorAll('button')].find((node) => node.textContent.startsWith(text));
  return { dom, document, calls, wait, find };
}
const columns = { task: 'タスク', implementation: '実装', review: 'レビュー', test: 'テスト' };
const cellsOf = (state, missing = true) =>
  Object.fromEntries(Object.keys(columns).map((key) => [key, { state, missing }]));
const requirement = (n, more) => ({
  id: 'REQ-' + n,
  number: 'R-' + n,
  text: '<img>文' + n,
  lines: [n],
  tasks: 1,
  waiting: 0,
  state: 'same',
  doubt: false,
  cells: cellsOf('未実施'),
  ...more,
});
const overview = (rows, more) => ({
  projectId: 'p',
  planId: '',
  columns,
  unreadable: 0,
  deleted: 0,
  specs: rows.length
    ? [{ id: 'SPEC-a', candidates: 0, review: 0, changed: false, withdrawn: 0, loose: 0, unbound: 0, unboundTasks: [], rows, ...more }]
    : [],
});

test('確定した要件がなければ、対応表に何も足さない', async (t) => {
  const { document, calls } = await open(t, 'empty', () => Response.json(overview([])));
  assert.equal(calls.length, 1);
  assert.equal(document.querySelectorAll('#rows tr').length, 2);
  assert.equal(document.querySelector('.requirement-open, .requirement-row'), null);
});

test('要件を行ごとに示して絞り込み、読み込めなくても対応表は残す', async (t) => {
  let fail = true;
  const rows = Array.from({ length: 120 }, (_, i) => requirement(i + 1));
  rows[1] = requirement(2, { cells: cellsOf('合格', false) });
  rows[2] = requirement(3, { doubt: true, state: 'missing', cells: cellsOf('要再確認') });
  const { document, wait, find, dom } = await open(t, 'rows', () =>
    fail
      ? Response.json({ error: '読めません。' }, { status: 409 })
      : Response.json(overview(rows, { candidates: 2, changed: true })),
  );
  assert.equal(document.querySelectorAll('#rows tr').length, 2);
  assert.match(document.body.textContent, /要件ごとの状態を読み込めませんでした。読めません。/);
  fail = false;
  find('要件ごとの状態を読み込み直す').click();
  await wait();
  const toggle = document.querySelector('.requirement-open');
  assert.match(toggle.textContent, /要件 120件不足 119件 ・ 要再確認 1件/);
  toggle.click();
  const items = () => [...document.querySelectorAll('.requirement-item')];
  assert.equal(items().length, 50);
  assert.equal(document.querySelector('.requirement-panel img'), null);
  assert.match(document.querySelector('.requirement-panel').textContent, /確定した後に仕様書が変わりました。確定していない候補 2件/);
  find('続きを表示（残り70件）').click();
  assert.equal(items().length, 100);
  const [filter] = document.querySelectorAll('.requirement-panel select');
  filter.value = 'doubt';
  filter.onchange();
  assert.deepEqual(items().map((node) => node.dataset.requirement), ['REQ-3']);
  filter.value = '';
  filter.onchange();
  const search = document.querySelector('.requirement-panel input');
  search.value = 'r-120';
  search.dispatchEvent(new dom.window.Event('input'));
  assert.equal(items().length, 1);
  // 表の絞り込みで行を作り直しても、開いた状態と検索を保つ。
  document.getElementById('search').value = 'SPEC-a';
  document.getElementById('search').oninput();
  assert.equal(document.querySelector('.requirement-panel input').value, 'r-120');
  // 「要件の一覧」から戻ったときは、要件ごとの状態だけを読み直す。
  rows.length = 1;
  document.dispatchEvent(new dom.window.CustomEvent('ach:screen', { detail: 'matrix' }));
  await wait();
  assert.match(document.querySelector('.requirement-open').textContent, /要件 1件/);
});

test('結び付けが保存できなければ入力を残し、結果が分からないときは読み込み直しを促す', async (t) => {
  const row = requirement(1);
  const choice = (revision) => ({
    id: 'TASK-x', title: '画面', planId: 'PLAN-x', plan: '計画', numbers: [], reason: '手で作ったタスクです。', revision, history: [],
  });
  const detail = (more) => ({
    ...row, specId: 'SPEC-a', reason: null, linkedTasks: [], designs: [],
  lostDesigns: [],
  missingTasks: [], shared: [], choices: [choice('old')], ...more,
  });
  const linked = {
    id: 'TASK-x', title: '画面', planId: 'PLAN-x', plan: '計画', kind: 'manual', state: '不足', stateReason: '未完了',
    changes: [], reviews: [], tests: [], revision: 'next', clearable: true,
    history: [{ action: 'linked', at: '2027-01-03T00:00:00.000Z', name: '田中' }],
  };
  let now = detail();
  let reply = () => Response.json({ error: '表示した後に変わりました。' }, { status: 409 });
  const { document, calls, wait, find, dom } = await open(t, 'save', (query, body) =>
    body
      ? reply()
      : Response.json(
          query.has('requirementId') ? { projectId: 'p', signer: '田中', detail: now } : overview([row]),
        ),
  );
  document.querySelector('.requirement-open').click();
  const item = () => document.querySelector('.requirement-item');
  item().open = true;
  item().ontoggle();
  await wait();
  const search = () => document.querySelector('.requirement-choices input');
  search().value = '画';
  search().dispatchEvent(new dom.window.Event('input'));
  find('結び付ける').click();
  find('結び付ける').click();
  await wait();
  const posts = () => calls.filter(({ body }) => body);
  assert.equal(posts().length, 1, '保存中に続けて押しても、1回だけ送る');
  assert.deepEqual(posts()[0].body, {
    projectId: 'p', planId: '', requirementId: 'REQ-1', taskId: 'TASK-x', action: 'link', revision: 'old',
  });
  assert.match(document.activeElement.textContent, /^保存していません。表示した後に/);
  assert.equal(search().value, '画');
  reply = () => Promise.reject(new TypeError('Failed to fetch'));
  find('結び付ける').click();
  await wait();
  assert.match(document.activeElement.textContent, /^結果を確認できません/);
  now = detail({ linkedTasks: [linked], choices: [] });
  find('要件の状態を読み込み直す').click();
  await wait();
  assert.match(document.activeElement.textContent, /^最新の内容にしました/);
  assert.match(item().textContent, /人が結び付け/);
  assert.match(item().textContent, /名前 田中\s結び付けた/);
  reply = () =>
    Response.json({ projectId: 'p', signer: '田中', detail: detail(), overview: overview([row]) });
  find('人の判断を取り消す').click();
  await wait();
  assert.equal(posts().at(-1).body.action, 'clear');
  assert.match(document.activeElement.textContent, /人の判断を取り消しました/);
  assert.equal(search().value, '画');
});

test('仕様書の数と要件の数を言葉で分け、共通の確認が原因の失敗と、対象の分からない確認を示す', async (t) => {
  const review = (more) => ({ ...cellsOf('未実施'), review: { state: '失敗', missing: true, ...more } });
  const rows = [
    requirement(1, { cells: review({ shared: ['仕様書', '計画'] }) }),
    requirement(2, { cells: review() }),
  ];
  const { document, dom } = await open(t, 'words', () => Response.json(overview(rows, { lost: 1 })));
  assert.match(document.getElementById('notice').textContent, /^仕様書 2 \/ 2件/);
  assert.equal(document.querySelector('#head th').textContent, '仕様書');
  assert.equal(document.querySelector('#filter option').textContent, 'すべての仕様書');
  document.querySelector('.requirement-open').click();
  const [shared, own] = document.querySelectorAll('.requirement-item');
  assert.match(shared.textContent, /失敗仕様書・計画の確認による/);
  assert.doesNotMatch(own.textContent, /確認による/);
  assert.match(document.querySelector('.requirement-panel').textContent, /工程の確認が1件/);
  document.getElementById('search').value = 'ない語';
  document.getElementById('search').dispatchEvent(new dom.window.Event('input'));
  assert.match(document.getElementById('notice').textContent, /該当する仕様書はありません/);
});

test('見ている間に取り下げられた要件は、読み込み直すと一覧から外し、続けて使える', async (t) => {
  let rows = [requirement(1), requirement(2)];
  const gone = { error: 'この要件は、確定した要件の一覧からなくなりました。' };
  const respond = (query) => {
    if (!query.has('requirementId')) return Response.json(overview(rows));
    const row = rows.find(({ id }) => id === query.get('requirementId'));
    return row
      ? Response.json({
          projectId: 'p',
          signer: '田中',
          detail: { ...row, specId: 'SPEC-a', linkedTasks: [], designs: [],
  lostDesigns: [],
  missingTasks: [], shared: [], choices: [] },
        })
      : Response.json(gone, { status: 409 });
  };
  const { document, wait, find } = await open(t, 'gone', respond);
  document.querySelector('.requirement-open').click();
  rows = [rows[1]];
  const first = document.querySelector('.requirement-item');
  first.open = true;
  first.ontoggle();
  await wait();
  assert.match(first.textContent, /なくなりました/);
  find('要件の状態を読み込み直す').click();
  await wait();
  assert.match(document.querySelector('.requirement-open').textContent, /要件 1件/);
  assert.equal(document.querySelectorAll('.requirement-item').length, 1);
  assert.match(document.activeElement.textContent, /R-1は、確定した要件の一覧からなくなりました/);
  const left = document.querySelector('.requirement-item');
  left.open = true;
  left.ontoggle();
  await wait();
  assert.match(left.textContent, /この要件のタスク/);
});

test('最後の要件が取り下げられたら、対応表の上で知らせる', async (t) => {
  let rows = [requirement(1)];
  const { document, wait, find } = await open(t, 'last', (query) =>
    query.has('requirementId')
      ? Response.json({ error: 'なくなりました。' }, { status: 409 })
      : Response.json(overview(rows)),
  );
  document.querySelector('.requirement-open').click();
  const item = document.querySelector('.requirement-item');
  item.open = true;
  item.ontoggle();
  await wait();
  rows = [];
  find('要件の状態を読み込み直す').click();
  await wait();
  assert.equal(document.querySelector('.requirement-open'), null);
  assert.match(document.activeElement.textContent, /R-1は、確定した要件の一覧からなくなりました/);
});

test('要件の設計書を、対応の理由と開く先と一緒に示し、合格の数え方と混ぜない', async (t) => {
  const { document, wait } = await open(t, 'designs', (query) => {
    const row = requirement(1, { waitingDesigns: 1, doubt: true });
    if (!query.get('requirementId')) return Response.json(overview([row]));
    const design = (id, kind, more) => ({ id, title: '<img>' + id, kind, lines: [], history: [], ...more });
    return Response.json({
      signer: null,
      detail: {
        ...{ ...row, specId: 'SPEC-a', reason: null, linkedTasks: [], missingTasks: [], choices: [], shared: [] },
        designs: [
          design('DESIGN-1', 'automatic', { lines: [3] }),
          design('DESIGN-2', 'unsure', { reason: '「別途」があります。' }),
          design('DESIGN-3', 'excluded'),
        ],
        lostDesigns: [
          { id: 'DESIGN-4', title: '移した設計' },
          { id: 'DESIGN-5', title: null },
        ],
      },
    });
  });
  document.querySelector('.requirement-open').click();
  const item = document.querySelector('.requirement-item');
  assert.match(item.querySelector('summary').textContent, /確かめる設計書 1件/);
  item.open = true;
  item.ontoggle?.();
  await wait();
  const body = item.querySelector('.requirement-body');
  const rows = [...body.querySelector('ul').children].map((li) => li.textContent);
  assert.match(rows[0], /本文の番号から自動で対応.*本文の3行/);
  assert.match(rows[1], /確認が必要「別途」があります。確かめるまで「設計あり」と示しません/);
  assert.match(rows[2], /扱わない/);
  assert.match(rows[3], /今はこの仕様書を出典にしていません.*移した設計/);
  assert.match(rows[4], /削除されています。DESIGN-5/);
  assert.equal(body.querySelector('img'), null);
  const url = new URL(body.querySelector('a').href);
  assert.equal(url.pathname + url.search + url.hash, '/design?view=documents&document=DESIGN-1#synthetic');
});
