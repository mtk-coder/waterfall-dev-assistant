import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frontPage, root } from '../../../helpers/front.mjs';

const at = '2027-01-02T03:04:05.000Z';
const names = { requirements: '要件定義', design: '設計', build: '製造', test: 'テスト' };
const phase = (key, more) => ({
  key,
  name: names[key],
  gate: [
    {
      phase: names[key],
      counts: ['不足 1件'],
      href: '/design',
      action: '確認',
      evidence: [{ state: '不足', reason: '<b>なし', ids: ['ID-1', 'NEED-1'] }],
    },
  ],
  shown: 'shown-' + key,
  reasonRequired: true,
  undecided: [],
  baselineTitle: names[key] + ' 2027-01-02',
  decisions: [],
  changes: [],
  notes: [],
  ...more,
});
const reply = (rows = {}, more) => ({
  projectId: 'P',
  signer: '田中',
  reasonLimit: 1000,
  titleLimit: 100,
  baseline: { revision: 'r1', count: 3, unreadable: 0 },
  results: [
    { value: 'done', label: '完了' },
    { value: 'conditional', label: '条件付き完了' },
    { value: 'rejected', label: '差し戻し' },
  ],
  unreadable: 0,
  unsound: 0,
  phases: Object.keys(names).map((key) => phase(key, rows[key])),
  ...more,
});
const decision = (id, label, more) => ({
  id,
  result: 'done',
  label,
  reason: '',
  at,
  name: '田中',
  counts: ['設計　不足 1件'],
  baseline: null,
  ...more,
});

async function setup(t) {
  const dom = frontPage(t, '<div id="results"></div>', 'http://localhost/tasks#sample');
  const { phaseDecisions } = await import(new URL('pages/tasks/phase-decisions.js', root));
  const state = { next: reply(), posts: [], gets: [], focus: [], confirms: 0, answer: true };
  dom.window.confirm = () => {
    state.confirms++;
    return state.answer;
  };
  const api = async (path, options) => {
    if (options.method !== 'POST') state.gets.push(path);
    else state.posts.push(JSON.parse(options.body));
    if (state.error) throw state.error;
    return state.next;
  };
  const get = (id) => dom.window.document.getElementById(id);
  const run = async (operation) => {
    const id = await operation(async () => !state.switched, 'P');
    if (!id) return;
    assert.ok(get(id), id);
    get(id).focus();
    state.focus.push(id);
  };
  const results = get('results');
  const phases = phaseDecisions(results, api, run);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const submit = async (key) => {
    get('phase-form-' + key).dispatchEvent(
      new dom.window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await settle();
  };
  const write = (key, text) => {
    const area = get('phase-form-' + key + '-reason');
    area.value = text;
    area.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  };
  await phases.check();
  return { state, phases, results, get, submit, write, settle };
}

test('4つの工程に根拠と判定を示し、値をHTMLとして扱わない', async (t) => {
  const { state, phases, results, get } = await setup(t);
  assert.deepEqual(
    [...results.querySelectorAll('h3')].map((node) => node.textContent),
    Object.values(names),
  );
  assert.equal(results.querySelector('b'), null);
  assert.match(results.textContent, /<b>なし\u3000ID-1/);
  assert.doesNotMatch(results.textContent, /NEED-/);
  assert.match(get('phase-design').textContent, /未判定/);
  const changes = Array.from({ length: 12 }, (_, i) => ({
    id: 'SPEC-' + i,
    label: '仕様書「' + i + '」',
    text: '内容が変わりました',
    href: '/design?view=documents&document=' + i,
    action: '資料を見る',
  }));
  state.next = reply(
    {
      design: {
        decisions: [
          decision('GATE-2', '差し戻し', { reason: '<i>不足' }),
          decision('GATE-1', '完了'),
        ],
        changes,
        notes: ['比べ方の説明'],
      },
    },
    { unreadable: 2, unsound: 3 },
  );
  await phases.check();
  const text = get('phase-design').textContent;
  assert.match(text, /差し戻し.*名前 田中.*理由：<i>不足.*判定後に変更あり 12件.*比べ方の説明/s);
  assert.match(text, /ほかの変更 2件.*これまでの判定 2件/s);
  assert.match(results.textContent, /読めない判定の記録が2件/);
  assert.match(results.textContent, /3件は、.*古い版を自動で消していません/);
  assert.equal(
    get('phase-design').querySelector('.phase-changes a').getAttribute('href'),
    '/design?view=documents&document=0#sample',
  );
  assert.equal(get('phase-decide-design').textContent, '判定し直す');
});

test('理由を求め、記録した工程のところに結果を示し、キーボードの位置を保つ', async (t) => {
  const { state, get, submit, write, results } = await setup(t);
  get('phase-decide-design').click();
  assert.equal(get('phase-decide-design').getAttribute('aria-expanded'), 'true');
  assert.equal(globalThis.document.activeElement.type, 'radio');
  const form = get('phase-form-design');
  assert.match(form.textContent, /「田中」の名前で記録します/);
  await submit('design');
  assert.match(form.textContent, /理由を書いてください。/);
  assert.deepEqual(state.posts, []);
  form.querySelectorAll('input')[1].click();
  write('design', '後で直す');
  state.next = reply({ design: { decisions: [decision('GATE-1', '条件付き完了')] } });
  await submit('design');
  assert.deepEqual(state.posts, [
    {
      projectId: 'P',
      phase: 'design',
      result: 'conditional',
      reason: '後で直す',
      shown: 'shown-design',
    },
  ]);
  assert.equal(get('phase-form-design'), null);
  assert.match(get('phase-design').querySelector('.phase-status').textContent, /記録しました/);
  assert.equal(results.querySelectorAll('.phase-status:not(:empty)').length, 1);
  assert.deepEqual(state.focus, ['phase-decide-design']);
});

test('根拠が変わって断られても入力を残し、確認し直して続けられる', async (t) => {
  const { state, phases, results, get, submit, write, settle } = await setup(t);
  get('phase-decide-build').click();
  write('build', '書いた理由');
  state.error = Object.assign(new Error('表示した後に変わりました。'), { status: 409 });
  await submit('build');
  const problem = () => get('phase-form-build').querySelector('[role=alert]').textContent;
  assert.match(problem(), /記録していません。表示した後に/);
  // 確認し直しにも失敗した場合は、入力と今の表示を残す。
  get('phase-retry-build').click();
  await settle();
  assert.match(problem(), /確認できませんでした/);
  state.error = null;
  get('phase-retry-build').click();
  await settle();
  assert.equal(get('phase-form-build-reason').value, '書いた理由');
  assert.match(get('phase-build').textContent, /根拠を確認し直しました/);
  // 応答がない場合は、記録できたとも、できなかったとも言い切らない。
  state.error = new TypeError('fetch failed');
  await submit('build');
  assert.match(problem(), /記録できたか確認できません/);
  state.error = null;
  // 画面のほかの操作で一覧を閉じても、書きかけは残る。
  assert.ok(phases.dirty());
  phases.clear('P');
  assert.match(results.textContent, /書きかけの判定を残しています/);
  phases.clear('other');
  assert.equal(results.textContent, '');
  await phases.check();
  assert.equal(get('phase-form-build-reason').value, '書いた理由');
  // 取りやめるときは、書いた分を失うことを確かめる。
  state.answer = false;
  get('phase-decide-build').click();
  assert.ok(get('phase-form-build'));
  state.answer = true;
  get('phase-decide-build').click();
  assert.equal(get('phase-form-build'), null);
  assert.equal(state.confirms, 2);
  assert.equal(phases.dirty(), false);
});

test('選んだときだけ、判定と同時に基準の版を残し、断られても選び方と名前を残す', async (t) => {
  const { state, phases, get, submit, write, settle } = await setup(t);
  const field = (name) => get('phase-form-design-baseline' + name);
  const check = () => field('');
  const name = () => field('-title');
  const problem = () => get('phase-form-design').querySelector('[role=alert]').textContent;
  get('phase-decide-design').click();
  assert.deepEqual([check().checked, name().hidden, phases.dirty()], [false, true, false]);
  assert.match(field('-note').textContent, /今の資料 3件と、非機能要件、確定した要件の一覧を/);
  check().click();
  assert.deepEqual([name().hidden, name().value], [false, '設計 2027-01-02']);
  write('design', '了承');
  const rename = (value) => {
    name().value = value;
    name().dispatchEvent(new (name().ownerDocument.defaultView.Event)('input'));
  };
  rename(' ');
  await submit('design');
  assert.match(problem(), /基準の版の名前を入力してください/);
  assert.equal(globalThis.document.activeElement, name());
  assert.deepEqual(state.posts, []);
  rename('基本設計');
  state.error = Object.assign(new Error('表示した後に資料が変わりました。'), { status: 409 });
  await submit('design');
  assert.match(problem(), /^判定も基準の版も残していません。表示した後に資料/);
  state.error = new TypeError('fetch failed');
  await submit('design');
  assert.match(problem(), /確認できません.*判定が残っていれば、基準の版も残っています/);
  state.error = null;
  state.next = reply({}, { baseline: { revision: 'r2', count: 4, unreadable: 1 } });
  get('phase-retry-design').click();
  await settle();
  assert.deepEqual([check().checked, name().value], [true, '基本設計']);
  assert.match(field('-note').textContent, /4件.*本文を読めない資料 1件は入りません/);
  const baseline = { title: '<b>基本設計', released: false };
  const released = { title: '古い版', released: true };
  state.next = reply({
    design: {
      decisions: [
        decision('GATE-2', '完了', { baseline }),
        decision('GATE-1', '完了', { baseline: released }),
      ],
    },
  });
  await submit('design');
  assert.deepEqual(state.posts.at(-1).baseline, { title: '基本設計', revision: 'r2' });
  const box = get('phase-design');
  assert.match(
    box.querySelector('.phase-status').textContent,
    /^判定を記録し、基準の版「基本設計」を残しました。$/,
  );
  assert.match(box.textContent, /基準の版「<b>基本設計」も残しました。基準の版を見る/);
  assert.match(box.textContent, /基準の版「古い版」も残しました（解除済み）。/);
  assert.equal(box.querySelector('b'), null);
});

test('固定できる資料がなければ、理由を示して判定だけを残せる', async (t) => {
  const { state, get, submit, write, phases } = await setup(t);
  state.next = reply({}, { baseline: { revision: 'r1', count: 0, unreadable: 0 } });
  await phases.check();
  get('phase-decide-test').click();
  assert.equal(get('phase-form-test-baseline').disabled, true);
  assert.match(get('phase-form-test').textContent, /固定できる資料がないため/);
  write('test', '理由');
  await submit('test');
  assert.equal(Object.hasOwn(state.posts[0], 'baseline'), false);
});

test('確認し直す間は以前の根拠を消し、失敗したら理由を示す', async (t) => {
  const { state, phases, results } = await setup(t);
  state.error = new Error('接続できません。');
  const checking = phases.check();
  assert.equal(results.textContent, '確認しています…');
  await checking;
  assert.match(results.textContent, /根拠を確認できませんでした。接続できません。/);
});

test('作業対象が変わった後の応答は表示せず、オフのときは以前の判定だけを示す', async (t) => {
  const { state, phases, results, get, submit, write } = await setup(t);
  get('phase-decide-test').click();
  write('test', '理由');
  state.switched = true;
  state.next = reply({ test: { decisions: [decision('GATE-1', '完了')] } });
  await submit('test');
  assert.doesNotMatch(results.textContent, /記録しました/);
  state.switched = false;
  const off = { gate: null, shown: null };
  state.next = reply({ requirements: off, design: off, build: off, test: off });
  await phases.check();
  assert.equal(results.textContent, '工程確認はオフです。オンにすると判定できます。Tool設定');
  state.next = reply({
    requirements: off,
    design: { ...off, decisions: [decision('GATE-1', '完了')] },
    build: off,
    test: off,
  });
  await phases.check();
  assert.match(results.textContent, /オフです.*判定できます.*変更は分かりません.*設計完了/s);
  assert.equal(get('phase-decide-design'), null);
  assert.equal(get('phase-build'), null);
});

test('その時の根拠は押したときだけ読み、読めなければ理由を示す', async (t) => {
  const { state, phases, get, settle } = await setup(t);
  state.next = reply({ design: { decisions: [decision('GATE-1', '完了')] } });
  await phases.check();
  const open = () =>
    [...get('phase-design').querySelectorAll('button')].find(
      (node) => node.textContent === 'その時の根拠を見る',
    );
  state.error = new Error('この判定の根拠を読めません。');
  open().click();
  await settle();
  assert.match(get('phase-design').textContent, /この判定の根拠を読めません/);
  state.error = null;
  state.next = {
    rows: [{ phase: '設計', state: '不足', reason: '本文なし', targets: ['<u>設計書'] }],
  };
  open().click();
  await settle();
  assert.equal(state.gets.at(-1), '/api/phase-decisions?projectId=P&id=GATE-1');
  assert.match(globalThis.document.activeElement.textContent, /設計\s不足\s本文なし\s<u>設計書/);
});

test('応答が届かなくても記録されていた判定は、確認し直すと記録済みと示し、もう一度送らせない', async (t) => {
  const { state, get, submit, write, settle } = await setup(t);
  const status = () => get('phase-design').querySelector('.phase-status').textContent;
  const recheck = async (decisions, more) => {
    state.error = null;
    state.next = reply({ design: { decisions, ...more } });
    get('phase-retry-design').click();
    await settle();
  };
  const send = async () => {
    state.error = new TypeError('fetch failed');
    await submit('design');
  };
  get('phase-decide-design').click();
  get('phase-form-design-baseline').click();
  write('design', ' 了承 ');
  await send();
  // ほかの人の判定は、今送った分とみなさない。
  const other = decision('GATE-2', '完了', { reason: '別の人' });
  await recheck([other]);
  assert.match(status(), /^根拠を確認し直しました/);
  await send();
  const baseline = { title: '設計 2027-01-02', released: false };
  const made = decision('GATE-3', '完了', { reason: '了承', baseline });
  await recheck([made, other], { baselineTitle: '設計 2027-01-02（2）' });
  assert.equal(get('phase-form-design'), null);
  assert.match(status(), /記録されていました。基準の版「設計 2027-01-02」も残っています/);
  assert.equal(state.focus.at(-1), 'phase-decide-design');
  // 送った後に書き足していれば、入力を残す。
  get('phase-decide-design').click();
  write('design', '二回目');
  await send();
  write('design', '二回目に書き足す');
  await recheck([decision('GATE-4', '完了', { reason: '二回目' }), made, other]);
  assert.match(status(), /今の入力欄の内容は、まだ記録していません/);
  assert.equal(get('phase-form-design-reason').value, '二回目に書き足す');
  // 送る前からある同じ内容の判定は、今送った分とみなさない。
  write('design', '二回目');
  await send();
  await recheck([decision('GATE-4', '完了', { reason: '二回目' }), made, other]);
  assert.match(status(), /^根拠を確認し直しました/);
  assert.ok(get('phase-form-design'));
});
