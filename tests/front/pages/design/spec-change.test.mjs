import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountImpact } from '../../../../front/pages/design/spec-change.js';

test('分析し直す間は選択済みの旧結果を消し、失敗時は理由を表示する', async (t) => {
  const dom = new JSDOM('<div></div>');
  globalThis.document = dom.window.document;
  t.after(() => {
    dom.window.close();
    delete globalThis.document;
  });
  const root = dom.window.document.querySelector('div');
  const result = {
    changes: [{ side: '新', line: 1, text: '入力必須' }],
    missing: [],
    targets: [{ id: 'DESIGN-1', kind: '設計', certainty: '確定', title: '確認欄' }],
    plans: [{ id: 'PLAN-1', title: '計画' }],
  };
  let pending = Promise.withResolvers();
  const api = () => pending.promise;
  let current = true;
  mountImpact(root, { id: 'SPEC-a', type: 'SPEC' }, 'A', api, () => current);
  const analyze = () => root.querySelector('button').onclick();
  const first = analyze();
  pending.resolve(result);
  await first;
  const input = root.querySelector('input');
  input.checked = true;
  input.onchange();

  pending = Promise.withResolvers();
  const second = analyze();
  assert.equal(root.querySelector('input'), null);
  assert.ok(!root.textContent.includes('入力必須'));
  // 状態は、操作を止める範囲の外で読み取れる。
  const status = root.querySelector('[role=status]');
  assert.equal(status.textContent, '分析しています。');
  const inert = (el) => !!el && (!!el.inert || inert(el.parentElement));
  assert.ok(!inert(status));
  assert.ok(inert(root.querySelector('button')));
  pending.resolve(result);
  await second;
  assert.equal(root.querySelector('input').checked, false);
  assert.ok(!inert(root.querySelector('input')) && !inert(root.querySelector('button')));
  assert.ok(!root.textContent.includes('分析しています。'));

  pending = Promise.withResolvers();
  const third = analyze();
  pending.reject(new Error('作業対象を再確認してください。'));
  await third;
  assert.ok(root.textContent.includes('作業対象を再確認してください。'));
  assert.ok(!root.textContent.includes('分析しています。'));

  // 応答時に案件を確認中なら、結果を出さず、理由と次の操作を示す。
  pending = Promise.withResolvers();
  const fourth = analyze();
  current = false;
  pending.resolve(result);
  await fourth;
  assert.match(status.textContent, /結果を表示していません。もう一度「影響を分析」/);
  assert.equal(root.querySelector('input'), null);
  assert.ok(!root.textContent.includes('入力必須'));

  current = true;
  pending = Promise.withResolvers();
  const fifth = analyze();
  pending.resolve(result);
  await fifth;
  assert.equal(status.textContent, '');
  assert.ok(root.querySelector('input'));
});

test('分析を待つ間に閉じても結果と失敗を開いて示し、省略と未確認は見出しに残す', async (t) => {
  const dom = new JSDOM('<div></div>');
  globalThis.document = dom.window.document;
  t.after(() => {
    dom.window.close();
    delete globalThis.document;
  });
  const root = dom.window.document.querySelector('div');
  let pending;
  mountImpact(
    root,
    { id: 'SPEC-a', type: 'SPEC' },
    'A',
    () => pending.promise,
    () => true,
  );
  const fold = root.querySelector('details');
  async function analyze(finish) {
    pending = Promise.withResolvers();
    fold.open = true;
    const done = root.querySelector('button').onclick();
    fold.open = false;
    finish();
    await done;
    assert.equal(fold.open, true);
  }
  await analyze(() =>
    pending.resolve({ changes: [], missing: ['試験'], targets: [], plans: [], partial: true }),
  );
  assert.equal(
    fold.querySelector('summary .fold-note').textContent,
    '未確認 1件・差分は一部省略',
  );
  assert.doesNotMatch(root.textContent, /だけを調べ/);
  const limits = ['先頭200行', '先頭40語'];
  await analyze(() =>
    pending.resolve({ changes: [], missing: [], targets: [], plans: [], partial: false, limits }),
  );
  assert.equal(fold.querySelector('summary .fold-note').textContent, '対象は一部の行から検索');
  assert.match(root.textContent, /先頭200行・先頭40語だけを調べ.*漏れ/);
  await analyze(() => pending.reject(new Error('作業対象を再確認してください。')));
  assert.ok(root.textContent.includes('作業対象を再確認してください。'));
});

test('作成後と失敗後は、前の分析の件数と注意を見出しに残さない', async (t) => {
  const dom = new JSDOM('<div></div>');
  globalThis.document = dom.window.document;
  t.after(() => {
    dom.window.close();
    delete globalThis.document;
  });
  const root = dom.window.document.querySelector('div');
  const replies = {
    analyze: {
      changes: [],
      missing: ['試験'],
      targets: [{ id: 'DESIGN-1', kind: '設計', certainty: '確定', title: '確認欄' }],
      plans: [{ id: 'PLAN-1', title: '計画' }],
    },
    preview: { targets: ['確認欄'], plan: '計画', confirmation: 'abc' },
    create: { created: ['TASK-1'] },
  };
  const api = async (_, { body }) => {
    const reply = replies[JSON.parse(body).action];
    if (reply instanceof Error) throw reply;
    return reply;
  };
  mountImpact(root, { id: 'SPEC-a', type: 'SPEC' }, 'A', api, () => true);
  const click = (name) =>
    [...root.querySelectorAll('button')].find((el) => el.textContent === name).onclick();
  const heading = () =>
    ['.fold-count', '.fold-note'].map((name) => root.querySelector('summary ' + name).textContent);
  async function choose() {
    await click('影響を分析');
    assert.deepEqual(heading(), ['見直す対象 1件', '未確認 1件']);
    const input = root.querySelector('input');
    input.checked = true;
    input.onchange();
    await click('選択を確認');
  }
  await choose();
  await click('作成する');
  assert.deepEqual(heading(), ['作成済み 1件', '']);
  replies.preview = new Error('選択を確認できません。');
  await choose();
  assert.deepEqual(heading(), ['', '処理できませんでした']);
  assert.match(root.textContent, /選択を確認できません。/);
});

test('分析中の仕様切替後に応答を表示しない', async (t) => {
  const dom = new JSDOM('<div></div>');
  globalThis.document = dom.window.document;
  t.after(() => {
    dom.window.close();
    delete globalThis.document;
  });
  const root = dom.window.document.querySelector('div');
  const pending = Promise.withResolvers();
  mountImpact(
    root,
    { id: 'SPEC-a', type: 'SPEC' },
    'A',
    () => pending.promise,
    () => true,
  );
  const done = root.querySelector('button').onclick();
  mountImpact(root, null);
  pending.resolve({ changes: [], missing: [], targets: [] });
  await done;
  assert.equal(root.textContent, '');
});

test('比較元に過去の版を選び、確認した版から開いたときは最初からその版と比べる', async (t) => {
  const dom = new JSDOM('<div></div>');
  globalThis.document = dom.window.document;
  t.after(() => {
    dom.window.close();
    delete globalThis.document;
  });
  const root = dom.window.document.querySelector('div');
  const sent = [];
  const api = async (path, { body }) => {
    sent.push(JSON.parse(body));
    return {
      version: 'v',
      selectionRevision: 1,
      changes: Array.from({ length: 301 }, (_, i) => ({ side: '新', line: i + 1, text: '行' })),
      missing: [],
      targets: [{ id: 'DESIGN-1', kind: '設計', certainty: '確定', title: '確認欄' }],
      plans: [{ id: 'PLAN-1', title: '計画' }],
    };
  };
  const doc = { id: 'SPEC-a', type: 'SPEC' };
  const row = (no, digest, state = 'kept') => ({ no, digest, state, saved: null, name: null });
  const rows = [row(1, 'a'), row(2, 'b', 'erased'), row(3, 'c'), row(4, 'd')];
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  const select = () => root.querySelector('select');
  const names = () => [...select().options].map((o) => o.textContent.split(' ')[0]);
  const press = (text) => [...root.querySelectorAll('button')].find((b) => b.textContent === text).click();

  const bases = mountImpact(root, doc, 'A', api, () => true);
  assert.deepEqual(names(), ['直前の版']);
  bases(rows);
  assert.deepEqual(names(), ['直前の版', '第3版', '第1版']);
  press('影響を分析');
  await settle();
  assert.equal('base' in sent.at(-1), false);
  assert.equal(root.querySelectorAll('.revision-lines > div').length, 300);
  press('続きを表示（残り 1行）');
  assert.equal(root.querySelectorAll('.revision-lines > div').length, 301);
  // 比較元を変えたら、前の比較の結果から作成へ進ませない。
  select().value = 'a';
  select().onchange();
  assert.equal(root.querySelector('input'), null);
  assert.match(root.querySelector('[role=status]').textContent, /比較元を変えました/);
  press('影響を分析');
  await settle();
  assert.equal(sent.at(-1).base, 'a');
  const input = root.querySelector('input');
  input.checked = true;
  input.onchange();
  press('選択を確認');
  await settle();
  assert.deepEqual([sent.at(-1).action, sent.at(-1).base], ['preview', 'a']);

  const from = { analyze: true, back() {}, base: { digest: 'c', no: 3 } };
  const update = mountImpact(root, doc, 'A', api, () => true, from);
  assert.equal(sent.at(-1).base, 'c');
  assert.match(select().selectedOptions[0].textContent, /第3版.*設計書を確認した版/);
  update(rows);
  assert.equal(select().value, 'c');
  // 選んだ版の本文が消えても、黙って別の版と比べない。
  update([row(3, 'c', 'erased'), row(4, 'd')]);
  assert.equal(select().value, 'c');
  assert.doesNotThrow(() => mountImpact(root, { type: 'DESIGN' }, 'A', api, () => true)([]));
});

test('変更要求から開いたときは、直す前の版を比較元にして分析し、設計書へ戻る操作を出さない', async (t) => {
  const dom = new JSDOM('<div></div>');
  globalThis.document = dom.window.document;
  t.after(() => {
    dom.window.close();
    delete globalThis.document;
  });
  const root = dom.window.document.querySelector('div');
  const sent = [];
  const api = async (path, options) => {
    sent.push(JSON.parse(options.body));
    return { changes: [], missing: [], targets: [], plans: [] };
  };
  const from = { analyze: true, base: { digest: 'abc', label: '直す前の版' } };
  const doc = { id: 'SPEC-a', type: 'SPEC' };
  const setRows = mountImpact(root, doc, 'A', api, () => true, from);
  assert.deepEqual([sent[0].action, sent[0].base], ['analyze', 'abc']);
  const select = root.querySelector('select');
  assert.equal(select.selectedOptions[0].textContent, '過去の版（直す前の版）');
  const version = (no, digest) => ({ no, digest, state: 'kept', saved: null });
  setRows([version(1, 'abc'), version(2, 'def')]);
  assert.match(select.selectedOptions[0].textContent, /^第1版.*（直す前の版）$/);
  assert.equal(root.querySelector('details').open, true);
  assert.doesNotMatch(root.textContent, /設計書に戻る/);
});
