import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as settle } from 'node:timers/promises';
import { frontPage, root } from '../../../helpers/front.mjs';

const html = readFileSync(new URL('pages/ledger/ledger.html', root), 'utf8');
const empty = {
  ...{ projectId: 'a', signer: null, limits: {}, specs: [], requests: [] },
  ...{ unreadable: 0, unsound: 0 },
};
async function open(t, state, activeProjectId = '') {
  const dom = frontPage(t, html, 'http://localhost/ledger#sample');
  const { document } = dom.window;
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    sent.push(url);
    return Response.json(empty);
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
  return { get: (id) => document.getElementById(id), sent, publish, leaving };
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
