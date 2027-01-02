import test from 'node:test';
import assert from 'node:assert/strict';
import { frontPage, root } from '../../../helpers/front.mjs';

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const row = (n, extra = {}) => ({
  id: 'REQ-' + n,
  number: 'R-' + n,
  specId: 'SPEC-1',
  text: '要件' + n,
  chosen: false,
  kind: null,
  lines: [],
  ...extra,
});
const view = (rows, extra = {}) => ({
  designId: 'DESIGN-1',
  version: 'v1',
  shown: 's1',
  signer: '田中',
  unreadable: 0,
  specs: [{ id: 'SPEC-1', title: '受付' }],
  started: true,
  elsewhere: [],
  rows,
  ...extra,
});
const failure = (status, message = '変わりました。') => Object.assign(new Error(message), { status });

// 選びかけの内容は画面を離れるまで残るため、試験ごとに別の設計書にする。
let count = 0;
async function open(t, first) {
  const dom = frontPage(t, '<main><div id="box"></div></main>');
  const module = await import(new URL('pages/design/requirement-links.js', root));
  const { document } = dom.window;
  const box = document.getElementById('box');
  const id = 'DESIGN-' + ++count;
  const state = { next: first, post: null, sent: [], allowed: true, seen: 'v1', refresh: 0, reads: 0 };
  const mount = async (item = { id, type: 'DESIGN' }) => {
    module.mountRequirementLinks(box, item, {
      projectId: 'A',
      api: async (path, { method, body }) => {
        if (method) state.sent.push(JSON.parse(body));
        else state.reads++;
        const data = method ? state.post() : state.next;
        if (data instanceof Error) throw data;
        return data;
      },
      current: () => true,
      seen: () => state.seen,
      exclusive: async (run) => (state.allowed ? run() : undefined),
      refresh: async () => {
        state.refresh++;
        state.seen = 'v2';
        mount(item);
        return '最新の資料を読み込みました。';
      },
    });
    await settle();
  };
  await mount();
  const item = (n) => box.querySelector('[data-requirement="REQ-' + n + '"]');
  const set = (n, value) => {
    const field = item(n).querySelector('input, select');
    if (field.type === 'checkbox') field.checked = value;
    else field.value = value;
    field.onchange();
  };
  const press = async (text) => {
    const found = [...box.querySelectorAll('button')].find((b) => b.textContent === text);
    assert.ok(found, text);
    found.click();
    await settle();
  };
  const result = () => box.querySelector('.requirement-result').textContent;
  const note = () => box.querySelector('.fold-note').textContent;
  return { ...module, document, box, state, mount, item, set, press, result, note, id };
}
const saveText = '要件の選択を保存';

test('本文の番号、人の選択、確かめる要件を見分け、件数を閉じた見出しにも示す', async (t) => {
  const signed = { at: '2027-01-02T03:04:05.000Z', name: '田中' };
  const { box, item, note } = await open(
    t,
    view(
      [
        row(1, { chosen: true, kind: 'automatic', lines: [3, 8] }),
        row(2, { chosen: true, kind: 'manual', signed }),
        row(3, { kind: 'excluded', lines: [4], signed }),
        row(4, { chosen: null, kind: 'unsure', lines: [5], reason: '「別途」があります。' }),
        row(5, { text: '<img>' }),
        row(6, { blocked: true }),
      ],
      { elsewhere: ['F-1'], unreadable: 1 },
    ),
  );
  assert.equal(box.querySelector('details').open, false);
  assert.equal(box.querySelector('.fold-count').textContent, '2 / 6件');
  assert.equal(note(), '確かめる要件 1件');
  assert.match(item(1).textContent, /本文の3、8行に番号があるため、自動で選びました/);
  assert.match(item(2).textContent, /人が扱うと決めました（.*田中）/);
  assert.match(item(3).textContent, /人が扱わないと決めました.*本文の4行に番号があります/);
  assert.match(item(4).textContent, /本文の5行：「別途」があります/);
  assert.equal(item(4).querySelector('select').value, '');
  assert.equal(item(5).querySelector('img'), null);
  assert.equal(item(6).querySelector('input, select'), null);
  assert.match(item(6).querySelector('a').href, /view=requirements&specId=SPEC-1#sample/);
  assert.match(box.textContent, /F-1 は、出典にしていない仕様書/);
  assert.match(box.textContent, /読めない対応の記録が1件/);
});

test('要件を確定していない案件と、設計書ではない資料では何も足さない', async (t) => {
  const { box, mount, state } = await open(t, view([], { started: false }));
  assert.equal(box.childElementCount, 0);
  await mount({ id: 'SPEC-1', type: 'SPEC' });
  await mount(null);
  assert.equal(box.childElementCount, 0);
  assert.equal(state.reads, 1);
});

test('変えた選択だけを、表示していた版と一緒に保存し、結果をボタンの後に示す', async (t) => {
  const { box, set, press, result, note, state, document } = await open(
    t,
    view([row(1), row(2, { chosen: null, kind: 'unsure', reason: '?' }), row(3, { chosen: true, kind: 'manual' })]),
  );
  await press(saveText);
  assert.match(result(), /変えた選択がありません/);
  assert.equal(state.sent.length, 0);
  set(1, true);
  set(2, 'no');
  set(3, false);
  set(3, true);
  assert.match(note(), /^保存していない選択 2件$/);
  assert.equal(box.hasAttribute('data-unsaved'), true);
  state.post = () => view([row(1, { chosen: true, kind: 'manual' }), row(2), row(3, { chosen: true })], { shown: 's2' });
  await press(saveText);
  assert.deepEqual(
    state.sent.map(({ projectId, seen, shown, choices }) => [projectId, seen, shown, choices]),
    [['A', 'v1', 's1', { 'REQ-1': true, 'REQ-2': false }]],
  );
  assert.match(result(), /保存しました。この設計書で扱う要件は2件/);
  assert.equal(document.activeElement, box.querySelector('.requirement-result'));
  assert.equal(box.querySelector('details').lastElementChild.className, 'requirement-result');
  assert.equal(box.hasAttribute('data-unsaved'), false);
});

test('別の画面の変更では保存せず、選択を残して最新を読み込める', async (t) => {
  const { set, press, result, state, item, note, mount } = await open(t, view([row(1), row(2)]));
  set(1, true);
  set(2, true);
  // 資料を保存して欄を作り直しても、選びかけの内容は残る。
  await mount();
  assert.equal(item(1).querySelector('input').checked, true);
  state.post = () => failure(409);
  await press(saveText);
  assert.match(result(), /変わりました。選択は残しています/);
  state.next = view([row(1), row(2, { blocked: true })], { shown: 's2' });
  await press('選択を残して最新を読み込む');
  assert.equal(state.refresh, 1);
  assert.match(result(), /最新の資料を読み込みました。選べなくなった要件の選択 1件を外しました/);
  assert.match(note(), /保存していない選択 1件/);
  state.post = () => view([row(1, { chosen: true, kind: 'manual' }), row(2, { blocked: true })]);
  await press(saveText);
  const { seen, shown, choices } = state.sent.at(-1);
  assert.deepEqual([seen, shown, choices], ['v2', 's2', { 'REQ-1': true }]);
});

test('応答が届かなければ送り直さず、保存されたかを確かめてから続ける', async (t) => {
  const { set, press, result, state, note, waitingChoices } = await open(t, view([row(1), row(2)]));
  set(1, true);
  state.post = () => new TypeError('切断');
  await press(saveText);
  assert.match(result(), /保存できたかを確認できません。選択は残しています/);
  assert.equal(waitingChoices(), true);
  // 確かめる操作も失敗したら、もう一度確かめられる。
  state.next = new TypeError('切断');
  await press(saveText);
  assert.equal(state.sent.length, 1, '結果を確かめるまで送り直さない');
  assert.match(result(), /保存できたかを確認できません/);
  state.next = view([row(1), row(2)]);
  await press('保存されたかを確かめる');
  assert.match(result(), /保存されていませんでした。選択は残しています/);
  assert.equal(waitingChoices(), false);
  assert.match(note(), /保存していない選択 1件/);
  // 応答だけが失われ、保存はできていた場合。待つ間に変えた別の選択は残す。
  await press(saveText);
  set(2, true);
  state.next = view([row(1, { chosen: true, kind: 'manual' }), row(2)]);
  await press('保存されたかを確かめる');
  assert.match(result(), /選択は保存されていました/);
  assert.match(note(), /保存していない選択 1件/);
  assert.equal(state.sent.length, 2);
});

test('作業対象を確かめられなければ送らず、読み込めなければやり直せる', async (t) => {
  const { box, set, press, result, state, waitingChoices, item } = await open(t, failure(500, '停止中。'));
  assert.match(box.textContent, /要件を読み込めませんでした。停止中/);
  state.next = view([row(1)]);
  await press('要件を読み込み直す');
  set(1, true);
  state.allowed = false;
  await press(saveText);
  assert.match(result(), /保存していません。作業対象の確認と重なりました/);
  assert.equal(state.sent.length, 0);
  assert.equal(waitingChoices(), false);
  assert.equal(item(1).querySelector('input').checked, true);
  set(1, false);
});

test('要件が多ければ50件ずつ示し、検索と絞り込みで選択を失わない', async (t) => {
  const rows = Array.from({ length: 120 }, (_, i) => row(i + 1));
  const { box, set, press, item, document } = await open(t, view(rows));
  assert.equal(box.querySelectorAll('li').length, 50);
  await press('続きを表示（残り 70件）');
  assert.equal(box.querySelectorAll('li').length, 100);
  assert.equal(document.activeElement, item(51).querySelector('input'));
  set(60, true);
  const search = box.querySelector('[type=search]');
  search.value = '要件12';
  search.oninput();
  assert.equal(box.querySelectorAll('li').length, 2);
  assert.equal(search.value, search.defaultValue);
  search.value = '';
  search.oninput();
  const filter = box.querySelector('.actions select');
  filter.value = 'changed';
  filter.onchange();
  assert.deepEqual([...box.querySelectorAll('li')].map((li) => li.dataset.requirement), ['REQ-60']);
  assert.equal(item(60).querySelector('input').checked, true);
  set(60, false);
});

test('選べる要件がなければ、次にすることを示す', async (t) => {
  const { box, mount, state } = await open(t, view([], { specs: [] }));
  assert.match(box.textContent, /出典に仕様書がありません/);
  state.next = view([]);
  await mount();
  assert.match(box.textContent, /確定した要件がありません。要件の一覧で確定する/);
});
