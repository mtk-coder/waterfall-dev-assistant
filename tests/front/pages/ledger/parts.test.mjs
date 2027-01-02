import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frontPage, root } from '../../../helpers/front.mjs';

const load = () => import(new URL('pages/ledger/parts.js', root));
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('読み直しでは触っていない欄だけを最新にし、変えた欄は食い違いを覚えて残す', async (t) => {
  frontPage(t, '');
  const { startDraft, change, follow, current, written } = await load();
  const draft = startDraft({ a: '一', b: '二', ids: ['x', 'y'] });
  change(draft, 'a', '自分');
  change(draft, 'ids', ['y', 'x']);
  assert.deepEqual(draft.edits, { a: '自分' }, '並びだけの違いは変更にしない');
  follow(draft, { a: '別の画面', b: '三', ids: [] });
  assert.deepEqual(current(draft), { a: '自分', b: '三', ids: [] });
  assert.deepEqual([...draft.conflicts], ['a']);
  follow(draft, { a: '自分', b: '三', ids: [] });
  assert.deepEqual([written(draft), draft.conflicts.size], [false, 0]);
});

test('場所がなくなった結果も見える所に示し、読み込めなければやり直せる', async (t) => {
  const dom = frontPage(t, '<section></section>');
  const { openDesk } = await load();
  const box = dom.window.document.querySelector('section');
  const replies = [new Error('だめ。'), {}, {}];
  const api = async () => {
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return reply;
  };
  let found = [];
  const desk = openDesk({
    ...{ root: box, id: 'x', title: '題', lead: '説明', projectId: 'P', view: 'x', api },
    ...{ take: () => found, writing: () => false },
    render: () => desk.body.replaceChildren('中身', desk.spot('a')),
  });
  await desk.open();
  assert.match(box.textContent, /読み込めませんでした。だめ。/);
  found = [{ id: '消えた場所', text: '保存されていました。' }];
  desk.body.querySelector('button').click();
  await settle();
  assert.match(box.textContent, /題説明保存されていました。中身/);
  found = [{ id: 'a', text: 'ここに出す。' }];
  await desk.refresh();
  assert.equal(box.querySelector('[data-notice]').textContent, 'ここに出す。');
  assert.equal(box.querySelector('[role=status]').textContent, '');
});

test('タブへ戻った後の読み直しは操作を止めず、操作が始まっていれば反映しない', async (t) => {
  const dom = frontPage(t, '<section></section>');
  const { openDesk } = await load();
  const box = dom.window.document.querySelector('section');
  const waiting = [];
  let data;
  const desk = openDesk({
    ...{ root: box, id: 'x', title: '題', lead: '説明', projectId: 'P', view: 'x' },
    ...{ api: () => new Promise((resolve) => waiting.push(resolve)), writing: () => false },
    take: (next) => {
      data = next;
      return [];
    },
    render: () => {
      desk.body.innerHTML = '<input><p></p>';
    },
  });
  const answer = async (value) => {
    waiting.shift()(value);
    await settle();
  };
  desk.open();
  await answer('一');
  desk.refresh();
  assert.ok(!desk.body.inert && desk.idle());
  desk.body.querySelector('input').focus();
  await answer('二');
  assert.equal(data, '一', '入力中の欄を作り直さない');
  dom.window.document.activeElement.blur();
  desk.refresh();
  const place = desk.body.querySelector('p');
  desk.send({}, { key: 'a', place, actions: place }, () => ({}));
  const saved = waiting.pop();
  saved({ done: 'x' });
  await settle();
  dom.window.document.activeElement.blur();
  await answer('保存より前の内容');
  assert.deepEqual(data, { done: 'x' }, '保存した後の内容を、先に読んだ内容へ戻さない');
  desk.refresh();
  await answer('三');
  assert.equal(data, '三');
});
