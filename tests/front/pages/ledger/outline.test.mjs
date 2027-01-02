import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frontPage, root } from '../../../helpers/front.mjs';

const at = '2027-01-02T03:04:05.000Z';
const view = (values, changes = [], more) => ({
  ...{ projectId: 'P', signer: '田中', limit: 4000, revision: 'r' + changes.length, changes },
  ...{ values: { purpose: '', scope: '', excluded: '', ...values }, unreadable: 0 },
  ...more,
});
const past = (index, before, more) => ({ index, at, name: '田中', before, erased: null, ...more });
const failure = (status) => Object.assign(new Error('だめな理由。'), { status });

async function open(t, data) {
  const dom = frontPage(t, '<section></section>', 'http://localhost/ledger?view=outline#sample');
  const { mountOutline } = await import(new URL('pages/ledger/outline.js', root));
  const { document } = dom.window;
  const box = document.querySelector('section');
  const state = { data, sent: [], replies: [] };
  const api = async (path, options) => {
    if (options.method) state.sent.push(JSON.parse(options.body));
    else assert.equal(path, '/api/ledger?projectId=P&view=outline');
    const reply = options.method ? state.replies.shift() : state.data;
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const { refresh } = await mountOutline(box, 'P', api);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const button = (text) => [...box.querySelectorAll('button')].find((b) => b.textContent === text);
  const press = async (text) => {
    assert.ok(button(text), text);
    button(text).click();
    await settle();
  };
  const field = (name) => box.querySelector('[name="' + name + '"]');
  const set = (name, value) => {
    field(name).value = value;
    field(name).dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  };
  const submit = async () => {
    box.querySelector('form').requestSubmit();
    await settle();
  };
  const active = () => document.activeElement;
  const unsaved = () => box.hasAttribute('data-unsaved');
  return { box, state, button, press, field, set, submit, active, unsaved, refresh };
}

test('空でも不足と示さず、1欄だけでも保存でき、次からは前の文が残ることを知らせる', async (t) => {
  const { box, state, set, submit, press, active, unsaved, field } = await open(t, view());
  assert.match(box.textContent, /空のままでも作業は止まりません/);
  assert.doesNotMatch(box.textContent, /不足|必須|未入力|残ります/);
  await submit();
  assert.deepEqual([active().textContent, state.sent.length], ['変えた内容がありません。', 0]);
  set('purpose', '手間を減らす');
  assert.equal(unsaved(), true);
  const first = view({ purpose: '手間を減らす' }, [past(0, { purpose: '' })]);
  state.replies.push({ ...first, done: 'outline' });
  await submit();
  assert.deepEqual(state.sent[0], {
    ...{ projectId: 'P', action: 'saveOutline', revision: 'r0' },
    ...{ purpose: '手間を減らす', scope: '', excluded: '' },
  });
  assert.deepEqual([active().textContent, unsaved()], ['保存しました。', false]);
  assert.match(box.textContent, /最後に変えた日時.*名前 田中/);
  await press('直す');
  assert.equal(active(), field('purpose'));
  assert.match(
    box.querySelector('form').textContent,
    /前の文が「これまでの変更」に残ります.*消して/,
  );
  set('purpose', '早くする');
  const changes = [past(1, { purpose: '手間を減らす' }), past(0, { purpose: '' })];
  state.replies.push({ ...view({ purpose: '早くする' }, changes), done: 'outline' });
  await submit();
  assert.match(active().textContent, /前の文を「これまでの変更」に残しました.*消して/);
  assert.match(box.textContent, /これまでの変更2件目的を変更.*前の目的手間を減らす/);
});

test('別の画面で変わったら、触っていない欄だけを最新にし、変えた欄は今の値を示して残す', async (t) => {
  const { box, state, press, set, submit, field, active } = await open(
    t,
    view({ purpose: '一', scope: '貸出' }, [past(0, {})]),
  );
  await press('直す');
  set('purpose', '自分');
  state.replies.push(failure(409));
  await submit();
  assert.equal(active().textContent, '保存していません。だめな理由。');
  state.data = view({ purpose: '別の画面', scope: '返却' }, [past(1, {}), past(0, {})]);
  await press('最新の内容を読み込む');
  assert.match(active().textContent, /食い違う欄の今の値/);
  assert.ok(box.querySelector('form').contains(active()));
  assert.deepEqual([field('purpose').value, field('scope').value], ['自分', '返却']);
  assert.match(box.querySelector('.ledger-conflict').textContent, /今の目的別の画面/);
  state.replies.push({ ...state.data, done: 'outline' });
  await submit();
  assert.deepEqual([state.sent[1].revision, state.sent[1].scope], ['r2', '返却']);
});

test('応答が届かなければ入力を残し、読み込み直して保存済みかを見分ける', async (t) => {
  const { box, state, press, set, submit, field, active } = await open(t, view());
  set('purpose', '手間を減らす\n');
  state.replies.push(new TypeError('network'));
  await submit();
  assert.match(active().textContent, /結果を確認できません。入力は残しています/);
  await press('最新の内容を読み込む');
  assert.equal(field('purpose').value, '手間を減らす\n');
  state.replies.push(new TypeError('network'));
  await submit();
  state.data = view({ purpose: '手間を減らす' }, [past(0, { purpose: '' })]);
  await press('最新の内容を読み込む');
  assert.equal(active().textContent, '入力した内容は、すでに保存されています。');
  assert.equal(box.querySelector('form'), null);
});

test('前の文は、残る場所を示して確かめてから消し、続きの分も結果をその場所に示す', async (t) => {
  const changes = Array.from({ length: 30 }, (_, i) => past(29 - i, { scope: '前' + (29 - i) }));
  const { box, state, press, active } = await open(t, view({ scope: '今' }, changes));
  assert.equal(box.querySelectorAll('li').length, 20);
  await press('続きを表示（残り 10件）');
  const line = [...box.querySelectorAll('li')].at(-1);
  line.querySelector('button').click();
  assert.match(active().textContent, /日時、名前は残ります。.*元に戻せません.*漏れて困る値/);
  const erased = changes.with(-1, past(0, { scope: null }, { erased: at }));
  state.replies.push({ ...view({ scope: '今' }, erased), done: 'outline' });
  await press('文を消す');
  const [{ action, index, revision, approved }] = state.sent;
  assert.deepEqual([action, index, revision, approved], ['eraseOutline', 0, 'r30', true]);
  assert.match(active().textContent, /^前の文を消しました。/);
  const last = [...box.querySelectorAll('li')].at(-1);
  assert.ok(last.contains(active()) && last.closest('details').open);
  assert.equal(last.querySelector('button'), null);
});

test('読めない記録は件数を示し、タブへ戻っても書きかけを残す', async (t) => {
  const { box, state, set, field, refresh } = await open(t, view({}, [], { unreadable: 1 }));
  assert.match(box.textContent, /読めない目的・範囲の記録が1件/);
  set('scope', '書きかけ');
  state.data = view({ purpose: '別の画面' }, [past(0, { purpose: '' })]);
  await refresh();
  assert.deepEqual([field('purpose').value, field('scope').value], ['別の画面', '書きかけ']);
});

test('書きかけの間に前の文を消しても、入力と触っていない欄を残す', async (t) => {
  const changes = [past(0, { scope: '秘密' })];
  const values = { purpose: '一', scope: '貸出', excluded: '返却' };
  const { state, press, set, field, active } = await open(t, view(values, changes));
  await press('直す');
  set('purpose', '自分');
  await press('この記録の文を消す');
  const erased = [past(0, { scope: null }, { erased: at })];
  state.replies.push({ ...view(values, erased, { revision: 'r9' }), done: 'outline' });
  await press('文を消す');
  assert.match(active().textContent, /^前の文を消しました/);
  assert.deepEqual(
    ['purpose', 'scope', 'excluded'].map((name) => field(name).value),
    ['自分', '貸出', '返却'],
  );
});

test('これまでの変更の続きを表示した後に読み直しても、見ていた件数を保つ', async (t) => {
  const changes = Array.from({ length: 50 }, (_, i) => past(49 - i, { scope: '前' }));
  const { box, press } = await open(t, view({ scope: '今' }, changes));
  await press('続きを表示（残り 30件）');
  await press('読み込み直す');
  assert.equal(box.querySelectorAll('li').length, 40);
});
