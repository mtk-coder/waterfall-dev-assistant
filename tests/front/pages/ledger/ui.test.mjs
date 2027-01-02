import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as settle } from 'node:timers/promises';
import { frontPage, root } from '../../../helpers/front.mjs';

const html = readFileSync(new URL('pages/ledger/ledger.html', root), 'utf8');
const empty = {
  ...{ projectId: 'a', signer: null, limits: {}, specs: [], requests: [] },
  ...{ unreadable: 0, unsound: 0, decisions: [], materials: [], changes: [] },
  values: { purpose: '', scope: '', excluded: '' },
};
async function open(t, state, activeProjectId = '', reply = {}) {
  const dom = frontPage(t, html, 'http://localhost/ledger#sample');
  const { document } = dom.window;
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    sent.push(url);
    return Response.json({ ...empty, ...reply });
  });
  const publish = async (projectState, id = '') => {
    Object.assign(document.getElementById('app-nav').dataset, {
      projectState,
      activeProjectId: id,
    });
    document.dispatchEvent(new dom.window.Event('ach:project-state'));
    for (let i = 0; i < 5; i++) await settle();
  };
  Object.assign(document.getElementById('app-nav').dataset, {
    projectState: state,
    activeProjectId,
  });
  await import(new URL('pages/ledger/ui.js?' + encodeURIComponent(t.name), root));
  for (let i = 0; i < 5; i++) await settle();
  const leaving = () => {
    const event = new dom.window.Event('beforeunload', { cancelable: true });
    dom.window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  // 共通ナビがタブを切り替えたときと同じ知らせ。
  const show = async (view) => {
    document.body.dataset.view = view;
    document.dispatchEvent(new dom.window.CustomEvent('ach:screen', { detail: view }));
    for (let i = 0; i < 5; i++) await settle();
  };
  return { dom, get: (id) => document.getElementById(id), sent, publish, leaving, show };
}

test('案件を確認してから記録を読み、確認し直しても読み直さず書きかけを残す', async (t) => {
  const { get, sent, publish } = await open(t, 'loading');
  assert.deepEqual([sent, get('workspace').hidden], [[], true]);
  await publish('ready', 'a');
  assert.deepEqual(sent, ['/api/ledger?projectId=a']);
  assert.equal(get('workspace').hidden, false);
  const title = get('change-requests').querySelector('[name=title]');
  title.value = '書きかけ';
  await publish('loading', 'a');
  assert.ok(!get('workspace').inert);
  await publish('ready', 'a');
  assert.equal(sent.length, 1);
  assert.equal(get('change-requests').querySelector('[name=title]').value, '書きかけ');
  await publish('switching');
  assert.equal(get('workspace').inert, true);
  await publish('ready', 'b');
  assert.equal(get('workspace').hidden, true);
  assert.match(get('status').textContent, /プロジェクトが変わりました/);
});

test('案件を選んでいなければ案件管理へ案内し、確認できなければ読み込み直せる', async (t) => {
  const { get, sent } = await open(t, 'ready');
  assert.match(get('status').textContent, /プロジェクトを選択してください/);
  assert.deepEqual([get('projects').hidden, get('projects').hash], [false, '#sample']);
  assert.deepEqual(sent, []);
});

test('案件を確認できなければ、理由と再読み込みを示す', async (t) => {
  const { get, sent } = await open(t, 'error');
  assert.match(get('status').textContent, /確認できません/);
  assert.deepEqual([get('reload').hidden, sent], [false, []]);
});

test('書きかけがあるときだけ、再読み込みの前に確かめる', async (t) => {
  const { get, leaving } = await open(t, 'ready', 'a');
  const title = get('change-requests').querySelector('[name=title]');
  assert.equal(leaving(), false);
  for (const [value, kept] of [
    ['書きかけ', true],
    ['', false],
  ]) {
    title.value = value;
    title.oninput();
    assert.equal(leaving(), kept);
  }
});

test('タブは初めて見たときに読み、戻ると書きかけを残して読み直す', async (t) => {
  const { get, sent, leaving, show } = await open(t, 'ready', 'a');
  assert.equal(get('decisions').childElementCount, 0);
  await show('decisions');
  const field = () => get('decisions').querySelector('[name=content]');
  field().value = '書きかけ';
  field().oninput();
  await show('outline');
  assert.ok(get('outline').querySelector('[name=purpose]'));
  await show('requests');
  assert.equal(leaving(), true, '見えていないタブの書きかけも確かめる');
  await show('decisions');
  assert.equal(field().value, '書きかけ');
  const url = '/api/ledger?projectId=a';
  const [decisions, outline] = [url + '&view=decisions', url + '&view=outline'];
  assert.deepEqual(sent, [url, decisions, outline, url, decisions]);
});

test('決定のリンクから、同じ画面のまま、その変更要求へ移る', async (t) => {
  const row = {
    ...{ id: 'CR-1', number: 1, title: '期限', content: '依頼', reason: '', impact: '' },
    ...{ status: 'rejected', specs: [], specIds: [], history: [] },
  };
  const link = { ...row, type: 'CR', state: 'now' };
  const decision = {
    ...{ id: 'DECISION-1', number: 1, date: '2027-01-01', content: '決定', reason: '' },
    ...{ options: '', links: [link], linkIds: [link.id], replaces: null, replacedBy: null },
  };
  const reply = { requests: [row], decisions: [decision] };
  const { dom, get, show } = await open(t, 'ready', 'a', reply);
  const { document, location } = dom.window;
  document.addEventListener('ach:workflow', ({ detail }) => show(detail));
  await show('decisions');
  get('decisions').querySelector('li a').click();
  for (let i = 0; i < 20; i++) await settle();
  assert.equal(document.activeElement.closest('details').dataset.request, 'CR-1');
  assert.equal(new URLSearchParams(location.search).get('request'), 'CR-1');
});
