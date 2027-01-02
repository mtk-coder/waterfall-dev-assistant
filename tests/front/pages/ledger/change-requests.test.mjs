import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frontPage, root } from '../../../helpers/front.mjs';

const at = '2027-01-02T03:04:05.000Z';
const spec = (id, more) => ({
  ...{ id, title: id + 'の名前', state: 'now', target: true, edits: [], base: null },
  ...{ untracked: false, links: { designs: 2, changes: 1, tests: 3 } },
  ...more,
});
const row = (number, more) => ({
  ...{ id: 'CR-id' + number, number, title: '題名' + number, content: '<img>依頼' },
  ...{ reason: '', impact: '', at, name: '田中', updated: null, status: 'open', damaged: false },
  ...{ specIds: [], specs: [], history: [], revision: 'r' + number, shown: 's' + number },
  ...more,
});
const past = (decision, reason = '', more) => ({
  ...{ index: 0, decision, reason, at, name: null, request: null, erased: null },
  ...more,
});
const view = (requests = [], more) => ({
  ...{ projectId: 'P', signer: '田中', unreadable: 0, unsound: 0, requests },
  limits: { title: 100, content: 10000, reason: 2000, impact: 4000, decision: 1000 },
  specs: [
    { id: 'SPEC-1', title: '貸出' },
    { id: 'SPEC-2', title: '返却' },
  ],
  ...more,
});
const failure = (status, text = 'だめな理由。') => Object.assign(new Error(text), { status });

async function open(t, data, search = '') {
  const dom = frontPage(t, '<section></section>', 'http://localhost/ledger' + search + '#sample');
  const { mountChangeRequests } = await import(new URL('pages/ledger/change-requests.js', root));
  const { document } = dom.window;
  const box = document.querySelector('section');
  const state = { data, sent: [], replies: [] };
  const api = async (path, options) => {
    if (options.method) state.sent.push(JSON.parse(options.body));
    else assert.equal(path, '/api/ledger?projectId=P');
    const reply = options.method ? state.replies.shift() : state.data;
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const { refresh } = await mountChangeRequests(box, 'P', api);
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
  const submit = async (index = 0) => {
    box.querySelectorAll('form')[index].requestSubmit();
    await settle();
  };
  const active = () => document.activeElement;
  const unsaved = () => box.hasAttribute('data-unsaved');
  return { document, box, state, button, press, field, set, submit, active, unsaved, refresh };
}

test('1件もなければ登録の欄を開き、登録と採用を合わせて3回の操作で終える', async (t) => {
  const { box, state, press, set, field, submit, active, unsaved } = await open(t, view());
  assert.match(box.textContent, /登録しなくても、仕様書はいつでも直せます/);
  await submit();
  assert.equal(active().textContent, '題名を入力してください。');
  set('title', '期限');
  await submit();
  assert.equal(active().textContent, '依頼内容を入力してください。');
  assert.deepEqual([state.sent.length, unsaved()], [0, true]);
  set('content', '14日にする');
  field('spec').click();
  const made = row(1, { specIds: ['SPEC-1'], specs: [spec('SPEC-1')] });
  state.replies.push({ ...view([made]), done: made.id });
  await submit();
  const [{ key, ...sent }] = state.sent;
  assert.match(key, /^[0-9a-f-]{36}$/);
  assert.deepEqual(sent, {
    ...{ projectId: 'P', action: 'createRequest', title: '期限', content: '14日にする' },
    ...{ reason: '', impact: '', specIds: ['SPEC-1'] },
  });
  assert.equal(active().textContent, 'CR-1 として登録しました。採否を選べます。');
  assert.equal(box.querySelector('img'), null);
  assert.match(box.querySelector('li').textContent, /設計 2件・変更案 1件・テスト 3件/);
  await press('採用');
  assert.equal(active().name, 'decision-reason');
  const adopted = { ...made, status: 'adopted', history: [past('adopted')] };
  state.replies.push({ ...view([adopted]), done: made.id });
  await submit();
  assert.deepEqual(state.sent[1], {
    ...{ projectId: 'P', action: 'decideRequest', id: made.id, shown: 's1' },
    ...{ decision: 'adopted', reason: '' },
  });
  assert.equal(active().textContent, 'CR-1 を採用として記録しました。');
  assert.equal(unsaved(), false);
  const link = box.querySelector('li a');
  assert.equal(link.textContent, '仕様書を開いて直す');
  const url = new URL(link.href);
  assert.deepEqual(
    [url.pathname, url.searchParams.get('document'), url.searchParams.get('changeRequest')],
    ['/design', 'SPEC-1', made.id],
  );
  assert.equal(url.hash, '#sample');
});

test('登録の応答が届かなければ入力を残し、読み込み直して登録済みと分かれば二重に登録させない', async (t) => {
  const { box, state, press, set, submit, field, active } = await open(t, view());
  set('title', '期限');
  set('content', '14日にする');
  state.replies.push(new TypeError('network'));
  await submit();
  assert.match(active().textContent, /結果を確認できません。入力は残しています/);
  assert.equal(field('title').value, '期限');
  // 届いていなければ、同じ番号のまま送り直す。
  await press('一覧を読み込み直す');
  assert.match(active().textContent, /最新の内容にしました。入力は残しています/);
  state.replies.push(new TypeError('network'));
  await submit();
  const [first, second] = state.sent;
  assert.equal(first.key, second.key);
  const saved = (more) => row(1, { id: 'CR-' + first.key, title: '期限', ...more });
  state.data = view([saved({ content: '14日にする' })]);
  await press('一覧を読み込み直す');
  assert.equal(active().textContent, 'CR-1 として登録されていました。');
  assert.equal(box.querySelector('form'), null);
});

test('登録済みと分かるまでに書き足した分は、その変更要求の書きかけとして残す', async (t) => {
  const { box, state, press, set, submit, field } = await open(t, view());
  set('title', '期限');
  set('content', '14日にする');
  state.replies.push(new TypeError('network'));
  await submit();
  set('reason', '書き足した');
  const { key } = state.sent[0];
  state.data = view([row(1, { id: 'CR-' + key, title: '期限', content: '14日にする' })]);
  await press('一覧を読み込み直す');
  assert.equal(box.querySelectorAll('form').length, 1);
  assert.equal(field('reason').value, '書き足した');
  state.replies.push({ ...state.data, done: 'CR-' + key });
  await submit();
  assert.deepEqual([state.sent[1].action, state.sent[1].id], ['updateRequest', 'CR-' + key]);
});

test('別の画面で変わったら、触っていない欄だけを最新にし、変えた欄は今の値を示して残す', async (t) => {
  const { box, state, press, set, submit, field, active } = await open(t, view([row(1)]));
  await press('直す');
  set('content', '自分の依頼');
  state.replies.push(failure(409));
  await submit();
  assert.equal(active().textContent, '保存していません。だめな理由。');
  const other = { title: '別の題名', content: '別の依頼', revision: 'r9', specIds: ['SPEC-2'] };
  state.data = view([row(1, other)]);
  box.querySelector('[data-reload]').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(active().textContent, /食い違う欄の今の値を、入力欄の下に示しています/);
  assert.ok(box.querySelector('form').contains(active()));
  assert.deepEqual([field('title').value, field('content').value], ['別の題名', '自分の依頼']);
  assert.deepEqual(
    [...box.querySelectorAll('[name=spec]')].map((input) => input.checked),
    [false, true],
  );
  assert.match(box.querySelector('.ledger-conflict').textContent, /今の依頼内容別の依頼/);
  state.replies.push({ ...view([row(1, other)]), done: 'CR-id1' });
  await submit();
  const { title, content, revision, specIds } = state.sent[1];
  assert.deepEqual(
    [title, content, revision, specIds],
    ['別の題名', '自分の依頼', 'r9', ['SPEC-2']],
  );
});

test('採否の応答が届かなければ、読み込み直して記録済みかを見分け、二重に記録させない', async (t) => {
  const held = row(1, { status: 'held', history: [past('held', '待つ')] });
  const { box, state, press, set, submit, field, active } = await open(t, view([held]));
  await press('保留');
  set('decision-reason', '待つ');
  state.replies.push(new TypeError('network'));
  await submit();
  // 前から同じ内容の記録があるだけなら、まだ届いていない。
  await press('一覧を読み込み直す');
  assert.equal(field('decision-reason').value, '待つ');
  const twice = { ...held, history: [past('held', '待つ', { index: 1 }), ...held.history] };
  state.data = view([twice]);
  state.replies.push(new TypeError('network'));
  await submit();
  await press('一覧を読み込み直す');
  assert.equal(active().textContent, '保留として記録されていました。');
  assert.equal(box.querySelector('form'), null);
});

test('別の画面で採否が決まっていれば、書きかけを残して記録だけを止める', async (t) => {
  const { box, state, press, set, submit, field, button } = await open(t, view([row(1)]));
  await press('直す');
  set('content', '書きかけの依頼');
  await press('不採用');
  await submit(1);
  assert.deepEqual(state.sent, [], '不採用には理由を求める');
  set('decision-reason', '書きかけの理由');
  state.data = view([row(1, { status: 'adopted', history: [past('adopted', '別の人')] })]);
  await press('一覧を読み込み直す');
  assert.match(box.querySelector('[data-notice]').textContent, /入力は残しています/);
  assert.equal(field('content').value, '書きかけの依頼');
  assert.equal(field('decision-reason').value, '書きかけの理由');
  assert.deepEqual([button('保存'), button('不採用として記録')], [undefined, undefined]);
  await submit();
  await submit(1);
  assert.deepEqual(state.sent, []);
});

test('採否を理由付きで取り消し、前の採否と直した版を残して示す', async (t) => {
  const edit = { before: { no: 3, kept: true }, after: { no: 4, kept: true }, at, name: '田中' };
  const done = row(2, {
    ...{ status: 'adopted', history: [past('adopted', '必要')], specIds: ['SPEC-1'] },
    specs: [
      spec('SPEC-1', {
        edits: [edit],
        base: { version: 'abc', no: 3, kept: true },
        untracked: true,
      }),
      spec('SPEC-9', {
        ...{ state: 'deleted', target: false, base: { version: 'x', no: null, kept: false } },
        edits: [{ ...edit, before: { no: null, kept: false }, after: { no: 1, kept: false } }],
      }),
    ],
  });
  const { box, state, press, set, submit, active } = await open(t, view([done]));
  const [now, gone] = box.querySelectorAll('li');
  assert.match(now.textContent, /直す前 第3版 → 直した後 第4版/);
  assert.match(now.textContent, /変更要求に残さずに変わった分があります/);
  const links = [...now.querySelectorAll('a')];
  assert.deepEqual(
    links.map((link) => link.textContent),
    ['仕様書を続けて直す', '直す前の版からの影響を見る'],
  );
  const query = links.map((link) => new URL(link.href).searchParams);
  assert.equal(query[1].get('base'), 'abc');
  assert.deepEqual(
    query.map((params) => params.get('changeRequest')),
    [done.id, null],
    '影響を見るだけでは、保存先の変更要求を選ばない',
  );
  assert.match(
    gone.textContent,
    /削除済み・今は対象外.*版が残っていません → 直した後 第1版（本文なし）/,
  );
  assert.equal(gone.querySelector('a'), null);
  await press('採否を取り消す');
  await submit();
  assert.match(active().textContent, /理由を入力してください/);
  set('reopen-reason', '押し間違い');
  const history = [past('reopened', '押し間違い', { index: 1 }), ...done.history];
  state.replies.push({ ...view([{ ...done, status: 'open', history }]), done: done.id });
  await submit();
  assert.deepEqual(state.sent, [
    {
      ...{ projectId: 'P', action: 'reopenRequest', id: done.id, revision: 'r2' },
      reason: '押し間違い',
    },
  ]);
  assert.match(active().textContent, /未決に戻しました/);
  assert.match(box.textContent, /これまでの採否2件採否の取り消し.*押し間違い.*採用.*必要/);
});

test('これまでの採否の文は、残り得る場所を示して確かめてから消す', async (t) => {
  const request = { title: '前の題名', content: '前の依頼', reason: '', impact: '', specs: [] };
  const held = row(1, { status: 'held', history: [past('held', '秘密', { request })] });
  const { box, state, press, button, active } = await open(t, view([held]));
  assert.match(box.textContent, /採否を決めた時の依頼題名前の題名依頼内容前の依頼/);
  await press('この記録の文を消す');
  assert.match(active().textContent, /元に戻せません.*漏れて困る値/);
  await press('やめる');
  assert.equal(active(), button('この記録の文を消す'));
  await press('この記録の文を消す');
  const history = [past('held', null, { erased: at })];
  state.replies.push({ ...view([{ ...held, history }]), done: held.id });
  await press('文を消す');
  const [sent] = state.sent;
  assert.deepEqual(
    [sent.action, sent.index, sent.approved, sent.revision],
    ['eraseReason', 0, true, 'r1'],
  );
  assert.match(active().textContent, /記録の文を消しました/);
  assert.equal(button('この記録の文を消す'), undefined);
});

test('読めない記録の件数と、変えられない理由を示し、残りは続けて使える', async (t) => {
  const rows = [row(2, { damaged: true, status: 'adopted', history: [past('adopted')] }), row(1)];
  const { box, button } = await open(t, view(rows, { unreadable: 2, unsound: 3 }));
  assert.match(box.textContent, /読めない変更要求の記録が2件/);
  assert.match(box.textContent, /3件は、どの版を使ったかを読めません/);
  const [broken, sound] = box.querySelectorAll('.ledger-entry');
  assert.match(broken.textContent, /一部を読めない.*新しく登録してください/);
  assert.equal(broken.querySelector('button'), null);
  assert.ok(sound.querySelector('button'));
  assert.ok(button('＋ 変更要求を登録'));
});

test('リンクで指定された変更要求は続きにあっても開き、なければ理由を示す', async (t) => {
  const rows = Array.from({ length: 45 }, (_, i) => row(45 - i, { status: 'rejected' }));
  const { box, active } = await open(t, view(rows), '?view=requests&request=CR-id3');
  assert.equal(active().closest('details').dataset.request, 'CR-id3');
  assert.ok(active().closest('details').open);
  assert.match(box.textContent, /変更要求の一覧45件/);
});

test('指定された変更要求がないときと、読み込めないときは、理由と次の操作を示す', async (t) => {
  const { box, state, press } = await open(t, failure(409), '?request=CR-x');
  assert.match(box.textContent, /読み込めませんでした。だめな理由。/);
  state.data = view([row(1)]);
  await press('一覧を読み込み直す');
  assert.match(box.textContent, /指定された変更要求が見つかりません/);
});

test('直すと前の依頼が残ることを、保存の前後に知らせ、消し方を示す', async (t) => {
  const request = { title: '題名1', content: '前の依頼', reason: '', impact: '', specs: [] };
  const held = row(1, { status: 'held', history: [past('held', '', { requestAt: null })] });
  const { box, state, press, set, submit, active } = await open(t, view([held]));
  assert.doesNotMatch(box.textContent, /今の依頼と同じです/, '直していなければ示さない');
  await press('直す');
  assert.match(box.querySelector('form').textContent, /直す前の依頼の文が「これまでの採否」に残/);
  assert.match(box.querySelector('form').textContent, /「この記録の文を消す」/);
  set('content', '直した依頼');
  const saved = { ...held, updated: { at, name: null }, history: [past('held', '', { request })] };
  state.replies.push({ ...view([saved]), done: held.id });
  await submit();
  assert.match(active().textContent, /保存しました。直す前の依頼の文を.*残しました。.*消す/);
  // もう一度直しても写しは増えないため、知らせない。
  await press('直す');
  assert.doesNotMatch(box.querySelector('form').textContent, /残ります/);
  set('content', 'さらに直した依頼');
  state.replies.push({ ...view([saved]), done: held.id });
  await submit();
  assert.match(active().textContent, /を保存しました。$/);
});

test('採否ごとに、何に対する採否だったかを示す', async (t) => {
  const request = { title: '前', content: '前の依頼', reason: '', impact: '', specs: [] };
  const history = [
    past('held', '五', { index: 4, requestAt: null }),
    past('held', '', { index: 3, erased: at }),
    past('held', '三', { index: 2, requestAt: 3, requestErased: true }),
    past('adopted', '', { index: 1, request }),
    past('held', '一', { index: 0, requestAt: 1, requestErased: false }),
  ];
  const { box } = await open(t, view([row(1, { updated: { at, name: null }, history })]));
  const lines = [...box.querySelectorAll('li')].map((line) => line.textContent);
  assert.match(lines[0], /今の依頼と同じです/);
  assert.doesNotMatch(lines[1], /決めた時の依頼/);
  assert.match(lines[2], /決めた時の依頼の文は消しました/);
  assert.match(lines[3], /前の依頼/);
  assert.match(lines[4], /後の記録と同じです。「採用」/);
});

test('ほかの記録を読めないときは、残していない変更があるとは言い切らない', async (t) => {
  const specs = [spec('SPEC-1', { unclear: true })];
  const { box } = await open(t, view([row(1, { status: 'adopted', specs })], { unsound: 1 }));
  assert.match(box.textContent, /残さずに変わった分があるかを確かめられません/);
  assert.match(box.textContent, /1件は、どの版を使ったかを読めません.*自動で消していません/);
});

test('書きかけの間に採否の記録の文を消しても、依頼と理由の入力を残す', async (t) => {
  const held = row(1, { status: 'held', impact: '影響', history: [past('held', '秘密')] });
  const { state, press, set, field } = await open(t, view([held]));
  await press('直す');
  set('content', '直した依頼');
  await press('保留');
  set('decision-reason', '書きかけの理由');
  await press('この記録の文を消す');
  const history = [past('held', null, { erased: at })];
  state.replies.push({ ...view([{ ...held, revision: 'r9', history }]), done: held.id });
  await press('文を消す');
  assert.deepEqual(
    ['content', 'impact', 'decision-reason'].map((name) => field(name).value),
    ['直した依頼', '影響', '書きかけの理由'],
  );
});

test('タブへ戻ると別の画面の登録に追いつき、書きかけ・開いた場所・見ていた件数を残す', async (t) => {
  const rows = Array.from({ length: 50 }, (_, i) => row(50 - i, { status: 'rejected' }));
  const { box, state, press, set, field, refresh } = await open(t, view(rows));
  await press('続きを表示（残り 30件）');
  await press('＋ 変更要求を登録');
  set('title', '書きかけ');
  box.querySelector('[data-request="CR-id50"]').open = true;
  state.data = view([row(51, { status: 'rejected' }), ...rows]);
  const before = field('title');
  before.focus();
  await refresh();
  assert.equal(field('title'), before, '入力中の欄を作り直さない');
  before.blur();
  await refresh();
  assert.ok(box.querySelector('[data-request="CR-id51"]'));
  assert.equal(field('title').value, '書きかけ');
  assert.ok(box.querySelector('[data-request="CR-id50"]').open);
  assert.equal(box.querySelectorAll('.ledger-entry').length, 40);
  state.data = failure(500);
  await refresh();
  assert.equal(box.querySelectorAll('.ledger-entry').length, 40, '読めなければ今の表示を残す');
});
