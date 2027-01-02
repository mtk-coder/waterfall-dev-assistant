import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { setImmediate as settle } from 'node:timers/promises';
import { JSDOM } from 'jsdom';

const root = new URL('../../../../front/', import.meta.url);
const spec = {
  id: 'SPEC-1',
  type: 'SPEC',
  title: '<img>',
  content: '条件',
  sourceIds: [],
  specIds: ['SPEC-1'],
};

async function page(t, options = {}) {
  const { documents = [], active = 'a', post, navState = 'ready', catalog } = options;
  const { requirement } = options;
  const { designChecks, search = '', past = { rows: [], odd: 0, recorded: true } } = options;
  const dom = new JSDOM(readFileSync(new URL('pages/design/design.html', root), 'utf8'), {
    url: 'http://localhost/design' + search + '#sample',
  });
  globalThis.document = dom.window.document;
  globalThis.location = dom.window.location;
  const hooks = registerHooks({
    resolve(spec, context, next) {
      if (spec === '/shared/attachments.js')
        return next(new URL('shared/attachments.js', root).href, context);
      if (spec.startsWith('/static/')) return next(new URL(spec.slice(8), root).href, context);
      return next(spec, context);
    },
  });
  t.after(async () => {
    // 過去の版の読み込みは画面の操作を待たせないため、試験の後に届くことがある。
    for (let i = 0; i < 3; i++) await settle();
    hooks.deregister();
    dom.window.close();
    delete globalThis.document;
    delete globalThis.location;
  });
  const state = { active, requests: [], versions: [], choices: [], posts: [], resync: 0 };
  const { document } = dom.window;
  const publish = (projectState, activeProjectId = '') => {
    Object.assign(document.getElementById('app-nav').dataset, { projectState, activeProjectId });
    document.dispatchEvent(new dom.window.Event('ach:project-state'));
  };
  publish(navState, active ?? '');
  document.addEventListener('ach:project-resync', () => {
    state.resync++;
    publish('loading');
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith('/api/attachments?')) return Response.json([]);
    if (url.includes('&versions=1')) {
      state.versions.push(url);
      return Response.json(past);
    }
    if (url.startsWith('/api/requirements/designs')) {
      const body = options.body && JSON.parse(options.body);
      state.choices.push(body ?? url);
      return requirement?.(body) ?? Response.json({ started: false, rows: [] });
    }
    state.requests.push(url);
    assert.equal(options.headers.Authorization, 'Bearer sample');
    if (url === '/api/projects') {
      assert.equal(options.cache, 'no-store');
      return Response.json({
        activeProjectId: state.active,
        projects: [
          { id: 'a', name: 'A' },
          { id: 'b', name: 'B' },
        ],
      });
    }
    if (url === '/api/design?projectId=a')
      return (typeof catalog === 'function' ? catalog() : catalog) ?? Response.json({ documents, plans: [], designChecks });
    assert.equal(url, '/api/design?expectedProjectId=a');
    const data = JSON.parse(options.body);
    state.posts.push(data);
    return post(data);
  });
  await import(new URL('pages/design/ui.js?' + encodeURIComponent(t.name), root));
  await settle();
  return {
    get: (id) => dom.window.document.getElementById(id),
    state,
    publish,
    window: dom.window,
  };
}

test('未選択なら資料を読まずプロジェクト管理へ案内する', async (t) => {
  const { get, state } = await page(t, { active: null });
  assert.deepEqual(state.requests, ['/api/projects']);
  assert.equal(get('projects').hash, '#sample');
  assert.equal(get('workspace').hidden, true);
});

test('切替後は編集中の資料を送らず、古い一覧を隠す', async (t) => {
  const { get, state } = await page(t, { documents: [spec] });
  assert.equal(get('workspace').querySelector('img'), null);
  assert.equal(get('title').value, '<img>');
  state.active = 'b';
  get('content').value = '別の内容';
  get('save').click();
  await settle();
  assert.equal(get('workspace').hidden, true);
  assert.equal(state.posts.length, 0);
  assert.match(get('status').textContent, /変わりました/);
  assert.equal(state.resync, 1);
});

test('ナビ確認前は取得せず、切替後の遅延一覧を表示しない', async (t) => {
  const catalog = Promise.withResolvers();
  const { get, state, publish } = await page(t, { navState: 'loading', catalog: catalog.promise });
  assert.equal(state.requests.length, 0);
  publish('ready', 'a');
  await settle();
  assert.equal(state.requests.at(-1), '/api/design?projectId=a');
  publish('switching');
  publish('error');
  publish('ready', 'a');
  catalog.resolve(Response.json({ documents: [spec], plans: [] }));
  await settle();
  assert.equal(get('workspace').hidden, true);
  assert.equal(get('list').childElementCount, 0);
});

test('ナビが同じ対象を再確認したら編集中の入力を復元する', async (t) => {
  const { get, publish, state } = await page(t, { documents: [spec] });
  get('title').value = '下書き';
  publish('loading');
  get('editor').requestSubmit();
  assert.equal(get('workspace').hidden, true);
  publish('ready', 'a');
  await settle();
  assert.equal(get('workspace').hidden, false);
  assert.equal(get('title').value, '下書き');
  assert.equal(state.posts.length, 0);
});

test('保存中の切替で操作を停止し、遅れて届いた成功を反映しない', async (t) => {
  const response = Promise.withResolvers();
  const { get, state, publish } = await page(t, {
    documents: [spec],
    post: () => response.promise,
  });
  get('save').click();
  await settle();
  assert.equal(state.posts.length, 1);
  publish('switching');
  assert.equal(get('workspace').hidden, true);
  response.resolve(Response.json({ ...spec, title: '遅延' }));
  await settle();
  assert.doesNotMatch(get('list').textContent, /遅延/);
  assert.doesNotMatch(get('status').textContent, /保存しました/);
});

test('ナビ通知より先に切替を検出したら保存応答を反映しない', async (t) => {
  const response = Promise.withResolvers();
  const { get, state } = await page(t, { documents: [spec], post: () => response.promise });
  get('save').click();
  await settle();
  state.active = 'b';
  response.resolve(Response.json({ ...spec, title: '別の対象' }));
  await settle();
  assert.equal(get('workspace').hidden, true);
  assert.equal(state.resync, 1);
  assert.doesNotMatch(get('list').textContent, /別の対象/);
});

test('復帰時に作業対象の不一致を検出して再同期を一度だけ求める', async (t) => {
  const { get, state, window } = await page(t, { documents: [spec] });
  state.active = 'b';
  window.dispatchEvent(new window.Event('focus'));
  await settle();
  assert.equal(get('workspace').hidden, true);
  assert.equal(state.resync, 1);
});

test('確認後の切替で保存が拒否されたら古い画面を閉じる', async (t) => {
  const { get, state } = await page(t, {
    documents: [spec],
    post: () =>
      Response.json(
        { error: '作業中のプロジェクトが変わりました。再読み込みしてください。' },
        { status: 409 },
      ),
  });
  get('content').value = '変更';
  get('save').click();
  await settle();
  assert.equal(state.posts.length, 1);
  assert.equal(get('workspace').hidden, true);
  assert.equal(get('reload').hidden, false);
});

test('更新は差分のみ。連打とバイト超過を防ぎ、拒否時は入力を維持する', async (t) => {
  const { get, state } = await page(t, {
    documents: [spec],
    post: () => Response.json({ error: '参照中です' }, { status: 409 }),
  });
  get('content').value = '文'.repeat(5600000);
  get('save').click();
  assert.match(get('error').textContent, /16777230/);
  get('content').value = '更新';
  get('save').click();
  get('save').click();
  await settle();
  assert.deepEqual(state.posts, [
    { action: 'update', projectId: 'a', id: spec.id, content: '更新' },
  ]);
  assert.equal(get('content').value, '更新');
  assert.equal(get('error').textContent, '参照中です');
});

test('図は仕様に紐付く出典を必須とし、保存応答を失ったら再送を止める', async (t) => {
  const { get, state } = await page(t, {
    documents: [spec, { ...spec, id: 'DESIGN-1', type: 'DESIGN', specIds: [] }],
    post: () => {
      throw new Error('network');
    },
  });
  get('add').click();
  get('type').value = 'FLOW';
  get('type').onchange();
  get('title').value = '流れ';
  get('content').value = '開始';
  get('save').click();
  assert.match(get('error').textContent, /出典/);
  assert.equal(get('choices').childElementCount, 1);
  get('choices').querySelector('input').click();
  get('save').click();
  await settle();
  assert.deepEqual(state.posts, [
    {
      projectId: 'a',
      action: 'create',
      type: 'FLOW',
      title: '流れ',
      content: '開始',
      sourceIds: [spec.id],
    },
  ]);
  assert.equal(get('workspace').hidden, false);
  assert.match(get('error').textContent, /保存できたかを確認できません。入力は残しています/);
  get('editor').requestSubmit();
  await settle();
  assert.equal(state.posts.length, 1, '確かめるまで送り直さない');
  assert.match(get('error').textContent, /登録されていませんでした。入力は残しています/);
  assert.equal(get('content').value, '開始');
  assert.equal(get('choices').querySelector('input').checked, true);
  get('editor').requestSubmit();
  await settle();
  assert.equal(state.posts.length, 2);
});

test('並べ替えで依存先を維持し、先行工程番号で送信して保存済みIDを表示する', async (t) => {
  const { get, state } = await page(t, {
    documents: [spec],
    post: (data) =>
      Response.json({
        ...data,
        id: 'PLAN-1',
        specIds: [spec.id],
        steps: data.steps.map((s, i) => ({
          id: 'STEP-' + (i + 1),
          title: s.title,
          dependsOn: s.dependsOn.map((n) => 'STEP-' + n),
        })),
      }),
  });
  get('plans').click();
  get('title').value = '実装';
  get('choices').querySelector('input').click();
  for (const [i, name] of ['検証', '準備', '保存'].entries()) {
    if (i) get('append').click();
    const input = get('steps').children[i].querySelector('input');
    input.value = name;
    input.oninput();
  }
  const step = (i) => get('steps').children[i];
  step(2).querySelector('input[type=checkbox]').click();
  step(0).querySelectorAll('button')[1].click();
  assert.equal(step(1).querySelectorAll('button')[1].disabled, true);
  assert.equal(step(1).querySelectorAll('button')[2].disabled, true);
  get('save').click();
  await settle();
  assert.deepEqual(state.posts[0].steps, [
    { title: '準備', dependsOn: [] },
    { title: '検証', dependsOn: [] },
    { title: '保存', dependsOn: [2] },
  ]);
  assert.match(get('detail').textContent, /STEP-3依存先\s工程 2\s検証/);
});

const design = {
  id: 'DESIGN-1',
  type: 'DESIGN',
  title: '画面',
  content: '欄',
  sourceIds: [spec.id],
  specIds: [spec.id],
};
const checks = (state, row = {}) => ({
  specs: { [spec.id]: 'v2' },
  designs: {
    [design.id]: {
      version: 'd1',
      state,
      specs: [{ id: spec.id, title: spec.title, state, version: 'v2', changed: true, ...row }],
    },
  },
});

test('要再確認の設計書を一覧と編集欄に示し、表示した版で確認済みにする', async (t) => {
  const { get, state } = await page(t, {
    documents: [spec, design],
    designChecks: checks('stale'),
    search: '?view=documents&document=DESIGN-1',
    post: () =>
      Response.json({ designChecks: checks('ok', { checkedAt: '2026-01-02T03:04:05.000Z' }) }),
  });
  assert.equal(get('identity').textContent, design.id);
  assert.match(get('list').textContent, /要再確認/);
  const panel = get('design-check');
  assert.match(panel.textContent, /要再確認/);
  assert.equal(panel.querySelector('img'), null);
  const confirm = () =>
    [...panel.querySelectorAll('button')].find((b) => /確認済み/.test(b.textContent));
  // 保存していない変更を、確認した内容として記録しない。
  get('content').value = '直し';
  confirm().click();
  await settle();
  assert.equal(state.posts.length, 0);
  assert.match(panel.querySelector('[role=status]').textContent, /先に「変更を保存」/);
  get('content').value = '欄';
  confirm().click();
  await settle();
  assert.deepEqual(state.posts, [
    {
      projectId: 'a',
      action: 'confirmSpecs',
      id: design.id,
      version: 'd1',
      specs: { [spec.id]: 'v2' },
    },
  ]);
  assert.match(panel.textContent, /確認済み/);
  assert.match(panel.querySelector('[role=status]').textContent, /記録しました/);
  assert.equal(confirm(), undefined);
  assert.doesNotMatch(get('list').textContent, /要再確認/);
});

test('版の記録がない設計書は要再確認と区別し、失敗した理由を操作の近くに示す', async (t) => {
  const { get, state } = await page(t, {
    documents: [design, spec],
    designChecks: checks('unrecorded', { changed: false }),
    post: () => Response.json({ error: '仕様書または設計書が変わりました。' }, { status: 409 }),
  });
  const panel = get('design-check');
  assert.match(panel.textContent, /どの版の仕様書で確認したか記録がありません/);
  assert.doesNotMatch(get('list').textContent, /要再確認/);
  [...panel.querySelectorAll('button')].at(-1).click();
  await settle();
  assert.equal(state.posts.length, 1);
  assert.match(panel.querySelector('[role=status]').textContent, /変わりました/);
  assert.equal(get('workspace').hidden, false);
  // 仕様書には、設計書用の確認欄を出さない。
  get('list').querySelectorAll('button')[1].click();
  assert.equal(panel.childElementCount, 0);
});

test('指定された資料がないときは、別の資料を開かずに理由を示す', async (t) => {
  const { get } = await page(t, {
    documents: [spec],
    search: '?view=documents&document=DESIGN-gone',
  });
  assert.equal(get('identity').textContent, '');
  assert.match(get('status').textContent, /指定された資料が見つかりません/);
});

test('一覧から選んだ資料をURLに残し、再読み込みで同じ資料を開けるようにする', async (t) => {
  const { get, window } = await page(t, {
    documents: [spec, design],
    designChecks: checks('stale'),
    search: '?view=documents',
  });
  const wanted = () => new URL(window.location.href).searchParams.get('document');
  // 開いただけでは指定を加えない。
  assert.equal(wanted(), null);
  get('list').querySelectorAll('button')[1].click();
  assert.equal(get('identity').textContent, design.id);
  assert.equal(wanted(), design.id);
  assert.equal(window.location.hash, '#sample');
  get('add').click();
  assert.equal(wanted(), null);
});

test('資料を開くと過去の版を読み、削除の前に過去の版が消え、要件の記録は残ることを示す', async (t) => {
  const { get, state } = await page(t, { documents: [spec], post: () => Response.json(spec) });
  assert.deepEqual(state.versions, ['/api/design?projectId=a&id=SPEC-1&versions=1']);
  assert.match(get('versions').textContent, /過去の版/);
  const asked = [];
  globalThis.confirm = (text) => (asked.push(text), false);
  t.after(() => delete globalThis.confirm);
  get('remove').click();
  assert.deepEqual(asked, ['「<img>」を削除しますか？過去の版も消え、元に戻せません。基準の版に使った版は残ります。基準の版の記録を読めないときは、過去の版をすべて残します。要件の一覧で確定した要件の記録は残ります。変更要求の記録は残りますが、直す前と直した後の版は消えます。']);
  assert.equal(state.posts.length, 0);
  get('plans').click();
  assert.equal(get('versions').childElementCount, 0);
});

const adopted = [
  { id: 'CR-a', number: 1, title: '<b>期限', specIds: ['SPEC-1'] },
  { id: 'CR-b', number: 2, title: '別の仕様', specIds: ['SPEC-2'] },
];
const checked = (version) => ({ specs: { 'SPEC-1': version }, designs: {} });
const shownSpec = (content, version) => ({
  ...{ documents: [{ ...spec, content }], plans: [], changeRequests: adopted },
  designChecks: checked(version),
});

test('変更要求を選ばずに保存でき、選んで本文を変えたときだけ直す前の版を添えて送る', async (t) => {
  const post = () =>
    Response.json({ ...spec, changeRequest: { id: 'CR-a', number: 1, base: null } });
  const catalog = () => Response.json(shownSpec('条件', 'v1'));
  const { get, state, window } = await page(t, { post, catalog });
  const choices = [...get('request').options].map((option) => option.textContent);
  assert.deepEqual(choices, ['残さない', 'CR-1　<b>期限']);
  assert.equal(get('request').value, '');
  get('content').value = '一';
  get('save').click();
  await settle();
  assert.equal(state.posts[0].changeRequest, undefined);
  assert.equal(state.posts[0].seen, 'v1', '変更要求を選ばなくても、表示した版を添える');
  get('request').value = 'CR-a';
  get('request').dispatchEvent(new window.Event('change'));
  get('title').value = '改名';
  get('save').click();
  await settle();
  assert.equal(state.posts[1].changeRequest, undefined, '本文を変えなければ送らない');
  assert.equal(get('request').value, 'CR-a', '続けて直せるよう、選択を残す');
  get('content').value = '二';
  get('save').click();
  await settle();
  assert.deepEqual(state.posts[2].changeRequest, { id: 'CR-a', seen: 'v1' });
  assert.match(get('status').textContent, /変更要求 CR-1 に、直す前と直した後の版を残しました/);
  const url = new URL(get('status').querySelector('a').href);
  assert.deepEqual([url.pathname, url.searchParams.get('request')], ['/ledger', 'CR-a']);
});

test('変更要求から開いた仕様書ではその変更要求を選び、使えなければ理由を示す', async (t) => {
  const catalog = () => Response.json(shownSpec('条件', 'v1'));
  const search = '?view=documents&document=SPEC-1&changeRequest=CR-a';
  const { get } = await page(t, { catalog, search });
  assert.equal(get('request').value, 'CR-a');
  get('add').click();
  assert.equal(get('request'), null);
  get('list').querySelector('button').click();
  assert.equal(get('request').value, '', '別の資料を開いた後まで指定を引き継がない');
});

test('指定された変更要求が採用した状態でなければ、残さずに保存できることを示す', async (t) => {
  const catalog = () => Response.json(shownSpec('条件', 'v1'));
  const search = '?view=documents&document=SPEC-1&changeRequest=CR-b';
  const { get } = await page(t, { catalog, search });
  assert.equal(get('request').value, '');
  assert.match(get('change-request').textContent, /残さずに保存できます/);
});

test('別の画面で仕様書が変わり保存できなければ、変えた欄だけを残して最新を読み込む', async (t) => {
  let now = shownSpec('条件', 'v1');
  const post = ({ changeRequest }) =>
    changeRequest.seen === 'v2'
      ? Response.json({ ...spec, changeRequest: null })
      : Response.json({ error: '別の画面でこの仕様書が変わりました。' }, { status: 409 });
  const search = '?view=documents&document=SPEC-1&changeRequest=CR-a';
  const { get, state } = await page(t, { post, catalog: () => Response.json(now), search });
  get('content').value = '自分の変更';
  get('save').click();
  await settle();
  assert.match(get('error').textContent, /変わりました。 入力を残して/);
  assert.equal(get('content').value, '自分の変更');
  now = shownSpec('別の変更', 'v2');
  now.documents[0].title = '別の題名';
  get('error').querySelector('button').click();
  await settle();
  assert.deepEqual([get('title').value, get('content').value], ['別の題名', '自分の変更']);
  assert.match(get('error').textContent, /本文は別の画面でも変わりました.*過去の版/);
  assert.equal(get('request').value, 'CR-a');
  get('save').click();
  await settle();
  assert.deepEqual(state.posts[1].changeRequest, { id: 'CR-a', seen: 'v2' });
  assert.equal(state.posts[1].title, undefined, '触っていない題名は送らない');
});

test('過去の版の本文を消した後も、表示していた本文の版で別の画面の変更を見つける', async (t) => {
  const row = (no, more) => ({
    ...{ no, title: '<img>', digest: 'd' + no, state: 'kept', uses: [], previous: false },
    ...{ saved: '2027-01-01T00:00:00.000Z', name: null, erased: null, reason: null, ...more },
  });
  const past = { rows: [row(1), row(2)], odd: 0, recorded: true };
  const post = (data) =>
    data.action === 'eraseVersion'
      ? Response.json({
          ...{ ...past, rows: [row(1, { state: 'erased' }), row(2), row(3)] },
          ...{ result: 'erased', designChecks: checked('v3') },
        })
      : Response.json({ error: '別の画面でこの仕様書が変わりました。' }, { status: 409 });
  const catalog = () => Response.json(shownSpec('条件', 'v2'));
  const search = '?view=documents&document=SPEC-1&changeRequest=CR-a';
  const { get, state } = await page(t, { post, catalog, search, past });
  await settle();
  get('content').value = '自分の変更';
  const press = async (text) => {
    const buttons = [...get('versions').querySelectorAll('button')];
    buttons.findLast((button) => button.textContent === text).click();
    await settle();
  };
  await press('本文を消す');
  await press('本文を消す');
  assert.equal(state.posts[0].action, 'eraseVersion');
  get('save').click();
  await settle();
  assert.deepEqual(state.posts[1].changeRequest, { id: 'CR-a', seen: 'v2' });
});

test('設計書を確認済みにした後も、ほかの仕様書と設計書の照合には表示していた版を使う', async (t) => {
  const after = { ...checks('ok'), specs: { [spec.id]: 'v9' } };
  const catalog = () =>
    Response.json({
      ...{ documents: [design, spec], plans: [], designChecks: checks('stale') },
      versions: { [design.id]: 'x1' },
    });
  const post = (data) =>
    data.action === 'confirmSpecs'
      ? Response.json({ designChecks: after })
      : Response.json({ error: '変わりました。' }, { status: 409 });
  const { get, state } = await page(t, { post, catalog });
  [...get('design-check').querySelectorAll('button')].at(-1).click();
  await settle();
  assert.equal(state.posts[0].action, 'confirmSpecs');
  get('content').value = '設計の変更';
  get('save').click();
  await settle();
  assert.equal(state.posts[1].seen, 'x1');
  assert.match(get('error').textContent, /入力を残して最新の資料を読み込む/);
  get('list').querySelectorAll('button')[1].click();
  await settle();
  const entry = [...get('list').querySelectorAll('button')].find((b) => b.textContent === '<img>');
  entry.click();
  get('content').value = '仕様の変更';
  get('save').click();
  await settle();
  assert.equal(state.posts[2].id, spec.id);
  assert.equal(state.posts[2].seen, 'v2');
});

// 応答が届かない保存。now を変えて、保存された場合とされなかった場合を作る。
async function lost(t, options = {}) {
  const world = { now: shownSpec('条件', 'v1'), fail: true };
  const post = (data) => {
    if (world.fail) throw new TypeError('network');
    return Response.json({ ...spec, content: data.content });
  };
  const search = '?view=documents&document=SPEC-1' + (options.search ?? '');
  const catalog = () => {
    if (world.offline) throw new TypeError('offline');
    return Response.json(world.now);
  };
  const opened = await page(t, { post, catalog, search });
  const { get } = opened;
  get('content').value = '長い入力';
  get('save').click();
  await settle();
  const check = async () => {
    [...get('error').querySelectorAll('button')]
      .find((button) => button.textContent === '保存されたかを確かめる')
      .click();
    await settle();
  };
  return { ...opened, world, check };
}

test('保存の応答が届かなければ入力を残し、保存済みと分かれば同じ保存を送り直さない', async (t) => {
  const { get, state, world, check } = await lost(t, { search: '&changeRequest=CR-a' });
  assert.equal(get('workspace').hidden, false);
  assert.equal(get('content').value, '長い入力');
  assert.match(get('error').textContent, /保存できたかを確認できません。入力は残しています/);
  world.offline = true;
  await check();
  assert.match(get('error').textContent, /読み込めませんでした。入力は残しています/);
  assert.equal(get('content').value, '長い入力');
  world.offline = false;
  world.now = shownSpec('長い入力', 'v2');
  await check();
  assert.match(get('status').textContent, /^保存されていました。.*変更要求を確かめる$/);
  assert.equal(get('error').textContent, '');
  get('save').click();
  await settle();
  assert.deepEqual([state.posts.length, state.posts[1].content], [2, undefined]);
});

test('保存されていなければ入力のまま送り直し、書き足した分と別の画面の変更を失わない', async (t) => {
  const { get, state, world, check } = await lost(t);
  await check();
  assert.match(get('error').textContent, /保存されていませんでした。入力は残しています/);
  assert.equal(get('content').value, '長い入力');
  get('save').click();
  await settle();
  assert.deepEqual([state.posts[1].content, state.posts[1].seen], ['長い入力', 'v1']);
  // 保存された後に書き足した分は、最新の版からの変更として残す。
  get('content').value += '。続き';
  world.now = shownSpec('長い入力', 'v2');
  await check();
  assert.match(get('error').textContent, /保存されていました。その後に変えた欄の入力は残して/);
  assert.equal(get('content').value, '長い入力。続き');
  get('save').click();
  await settle();
  assert.deepEqual([state.posts[2].content, state.posts[2].seen], ['長い入力。続き', 'v2']);
  world.now = shownSpec('別の画面', 'v3');
  await check();
  assert.match(get('error').textContent, /本文は別の画面でも変わりました/);
  assert.equal(get('content').value, '長い入力。続き');
});

test('新しい仕様書の登録は、同じ内容なら同じ番号で送り、登録済みと分かれば開く', async (t) => {
  const world = { documents: [spec] };
  const post = () => {
    throw new TypeError('network');
  };
  const catalog = () => Response.json({ documents: world.documents, plans: [] });
  const { get, state } = await page(t, { post, catalog });
  const ids = [];
  const { fetch } = globalThis;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (options?.method === 'POST') ids.push(options.headers['X-Registration-Id']);
    return fetch(url, options);
  });
  get('add').click();
  get('title').value = '新しい仕様';
  get('content').value = '一';
  for (let i = 0; i < 3; i++) {
    get('save').click();
    await settle();
  }
  assert.equal(state.posts.length, 2);
  assert.ok(ids[0]);
  assert.equal(ids[0], ids[1]);
  world.documents = [spec, { ...spec, id: 'SPEC-2', title: '新しい仕様', content: '一' }];
  get('save').click();
  await settle();
  assert.match(get('status').textContent, /登録されていました/);
  assert.deepEqual([get('identity').textContent, state.posts.length], ['SPEC-2', 2]);
});

test('保存中に案件の再確認が始まっても、入力を隠したままにせず結果を示す', async (t) => {
  const response = Promise.withResolvers();
  const catalog = () => Response.json(shownSpec('条件', 'v1'));
  const { get, publish, window } = await page(t, { post: () => response.promise, catalog });
  get('content').value = '長い入力';
  get('save').click();
  await settle();
  window.dispatchEvent(new window.Event('focus'));
  publish('loading');
  response.resolve(Response.json(spec));
  await settle();
  publish('ready', 'a');
  await settle();
  assert.equal(get('workspace').hidden, false);
  assert.equal(get('content').value, '長い入力');
  assert.match(get('error').textContent, /保存できたかを確認できません/);
});

test('影響を見るリンクでは保存先の変更要求を選ばず、すべての変更を含むことを示す', async (t) => {
  const catalog = () => Response.json(shownSpec('条件', 'v1'));
  const search = '?view=documents&document=SPEC-1&base=' + 'a'.repeat(64);
  const { get, window } = await page(t, { catalog, search });
  assert.equal(get('request').value, '');
  const range = [...get('spec-change').querySelectorAll('p')].find((p) =>
    /変更要求に残していない変更も含みます/.test(p.textContent),
  );
  assert.equal(range.hidden, false);
  const base = get('spec-change').querySelector('select');
  base.value = '';
  base.dispatchEvent(new window.Event('change'));
  assert.equal(range.hidden, true);
});

// 要件の選択の欄。中の動きは requirement-links.test.mjs で確かめ、ここでは資料の保存との組を確かめる。
const requirementView = (chosen = false, shown = 's1') => ({
  ...{ designId: 'DESIGN-1', version: 'v1', shown, signer: null, unreadable: 0, started: true },
  ...{ specs: [{ id: 'SPEC-1', title: '受付' }], elsewhere: [] },
  rows: [{ id: 'REQ-1', number: 'R-1', specId: 'SPEC-1', text: '条件', chosen, kind: null, lines: [] }],
});
const screenDesign = (id, content) => ({
  ...{ id, type: 'DESIGN', title: '画面', content, sourceIds: ['SPEC-1'], specIds: ['SPEC-1'] },
});
async function choose(t, id, requirement) {
  const catalog = (content) => ({
    ...{ documents: [spec, screenDesign(id, content)], plans: [], versions: { [id]: content } },
  });
  let content = '版1';
  const opened = await page(t, {
    ...{ search: '?document=' + id, catalog: () => Response.json(catalog(content)) },
    requirement,
  });
  const box = opened.get('requirement-links');
  await settle();
  return {
    ...opened,
    box,
    change: (next) => (content = next),
    check: () => {
      box.querySelector('li input').click();
    },
    press: async (text) => {
      [...box.querySelectorAll('button')].find((b) => b.textContent === text).click();
      for (let i = 0; i < 6; i++) await settle();
    },
    result: () => box.querySelector('.requirement-result').textContent,
  };
}

test('要件の選択は表示していた本文の版と送り、止まっても本文の入力と選択を残す', async (t) => {
  let reply = () => Response.json({ error: '別の画面で変わりました。' }, { status: 409 });
  const { get, state, check, press, result, change, box } = await choose(t, 'DESIGN-X', (body) =>
    body ? reply() : Response.json(requirementView()),
  );
  get('title').value = '書きかけ';
  check();
  change('版2');
  await press('要件の選択を保存');
  const sent = () => state.choices.filter((row) => typeof row === 'object');
  assert.deepEqual(sent()[0], {
    ...{ projectId: 'a', designId: 'DESIGN-X', seen: '版1', shown: 's1', choices: { 'REQ-1': true } },
  });
  assert.match(result(), /別の画面で変わりました。選択は残しています/);
  await press('選択を残して最新を読み込む');
  assert.equal(get('content').value, '版2');
  assert.equal(get('title').value, '書きかけ');
  assert.equal(box.querySelector('li input').checked, true);
  assert.match(result(), /最新の資料を読み込みました。変えた欄の入力は残しています/);
  reply = () => Response.json(requirementView(true, 's2'));
  await press('要件の選択を保存');
  assert.equal(sent()[1].seen, '版2');
  assert.match(result(), /保存しました/);
  assert.equal(get('title').value, '書きかけ', '要件の保存は、資料の入力に触れない');
  assert.equal(state.posts.length, 0);
});

test('要件の保存の応答が届かない間は、通信の失敗で画面を閉じない', async (t) => {
  const { get, state, check, press, result, publish } = await choose(t, 'DESIGN-Y', (body) => {
    if (body) throw new TypeError('切断');
    return Response.json(requirementView());
  });
  check();
  await press('要件の選択を保存');
  assert.match(result(), /保存できたかを確認できません/);
  publish('error', 'a');
  assert.equal(get('workspace').hidden, false);
  publish('ready', 'a');
  await settle();
  await press('保存されたかを確かめる');
  assert.match(result(), /保存されていませんでした/);
  state.active = 'b';
  await press('要件の選択を保存');
  assert.equal(get('workspace').hidden, true);
  assert.equal(state.choices.filter((row) => typeof row === 'object').length, 1);
});
