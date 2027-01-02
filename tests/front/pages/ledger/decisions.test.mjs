import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frontPage, root } from '../../../helpers/front.mjs';

const at = '2027-01-02T03:04:05.000Z';
const row = (number, more) => ({
  ...{ id: 'DECISION-id' + number, number, date: '2027-01-02', content: '<img>決定' + number },
  ...{ reason: '', options: '', at, name: '田中', erased: null, revision: 'r' + number },
  ...{ linkIds: [], links: [], replaces: null, replacedBy: null },
  ...more,
});
const view = (decisions = [], more) => ({
  ...{ projectId: 'P', signer: '田中', unreadable: 0, decisions },
  limits: { content: 2000, reason: 2000, options: 4000 },
  materials: [{ id: 'SPEC-1', type: 'SPEC', title: '貸出' }],
  requests: [{ id: 'CR-1', number: 1, title: '期限', status: 'adopted' }],
  ...more,
});
const failure = (status, text = 'だめな理由。') => Object.assign(new Error(text), { status });

async function open(t, data) {
  const dom = frontPage(t, '<section></section>', 'http://localhost/ledger?view=decisions#sample');
  const { mountDecisions } = await import(new URL('pages/ledger/decisions.js', root));
  const { document } = dom.window;
  const box = document.querySelector('section');
  const state = { data, sent: [], replies: [], opened: [] };
  const api = async (path, options) => {
    if (options.method) state.sent.push(JSON.parse(options.body));
    else assert.equal(path, '/api/ledger?projectId=P&view=decisions');
    const reply = options.method ? state.replies.shift() : state.data;
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const openRequest = (id) => state.opened.push(id);
  const { refresh } = await mountDecisions(box, 'P', api, { openRequest });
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
  return { dom, box, state, button, press, field, set, submit, active, unsaved, refresh };
}

test('1件もなければ入力欄を開き、決めたことだけで今日の日付の決定を残せる', async (t) => {
  const { box, state, set, field, submit, active, unsaved } = await open(t, view());
  assert.match(box.textContent, /任意で、なくても作業は止まりません/);
  assert.doesNotMatch(box.textContent, /不足/);
  const { value: date } = field('date');
  assert.match(date, /^\d{4}-\d\d-\d\d$/);
  await submit();
  assert.equal(active().textContent, '決めたことを入力してください。');
  set('content', '紙をやめる');
  set('date', '');
  await submit();
  assert.equal(active().textContent, '決めた日を入力してください。');
  set('date', date);
  box.querySelector('[value="CR-1"]').click();
  assert.deepEqual([state.sent.length, unsaved()], [0, true]);
  state.replies.push({ ...view([row(1)]), done: 'DECISION-id1' });
  await submit();
  const [{ key, ...sent }] = state.sent;
  assert.match(key, /^[0-9a-f-]{36}$/);
  assert.deepEqual(sent, {
    ...{ projectId: 'P', action: 'addDecision', content: '紙をやめる', date },
    ...{ reason: '', options: '', linkIds: ['CR-1'] },
  });
  assert.equal(active().textContent, 'D-1 として記録しました。');
  assert.ok(active().closest('[data-decision]').open);
  assert.deepEqual([unsaved(), box.querySelector('img')], [false, null]);
});

test('決定を変えると前の決定が残ることを、前後に知らせ、両方から行き来できる', async (t) => {
  const old = row(1, { reason: '手間', linkIds: ['SPEC-1'] });
  const { box, state, press, set, submit, field, active, button } = await open(t, view([old]));
  await press('D-1 を変える');
  assert.match(box.querySelector('form').textContent, /D-1 の文は消えずに残ります.*文を消す/);
  assert.deepEqual([field('reason').value, active().name], ['手間', 'content']);
  assert.ok(box.querySelector('[value="SPEC-1"]').checked);
  set('content', '紙も残す');
  const next = row(2, { replaces: { id: old.id, number: 1 } });
  const replaced = { ...old, replacedBy: { id: next.id, number: 2 } };
  state.replies.push({ ...view([next, replaced]), done: next.id });
  await submit();
  const { action, replaces, revision, content, reason } = state.sent[0];
  assert.deepEqual(
    [action, replaces, revision, content, reason],
    ['addDecision', old.id, 'r1', '紙も残す', '手間'],
  );
  assert.match(active().textContent, /D-2 として記録しました。D-1 は置き換え済み.*前の文も残/);
  const states = [...box.querySelectorAll('.ledger-entry > summary .version-state')];
  assert.deepEqual(
    states.map((node) => node.textContent),
    ['今の決定', 'D-2 に置き換え'],
  );
  await press('D-1 を見る');
  const shown = active().closest('[data-decision]');
  assert.deepEqual([shown.dataset.decision, shown.open], [old.id, true]);
  assert.equal(shown.querySelector('[data-replace]'), null, '置き換え済みの決定は変えさせない');
  assert.ok(button('D-2 を見る'));
});

test('応答が届かなければ入力を残し、記録済みと分かれば書き足した分だけを次の入力に残す', async (t) => {
  const { box, state, press, set, submit, field, active } = await open(t, view());
  set('content', '紙をやめる');
  state.replies.push(new TypeError('network'));
  await submit();
  assert.match(active().textContent, /結果を確認できません。入力は残しています/);
  await press('最新の内容を読み込む');
  assert.match(active().textContent, /入力は残しています/);
  state.replies.push(new TypeError('network'));
  await submit();
  const [first, second] = state.sent;
  assert.equal(first.key, second.key);
  set('reason', '書き足した');
  const made = row(1, { id: 'DECISION-' + first.key, content: '紙をやめる', date: first.date });
  state.data = view([made]);
  await press('最新の内容を読み込む');
  assert.match(active().textContent, /D-1 として記録されていました。書き足した分は/);
  assert.equal(box.querySelectorAll('form').length, 1);
  assert.deepEqual([field('content').value, field('reason').value], ['紙をやめる', '書き足した']);
  state.replies.push({ ...view([row(2), made]), done: 'DECISION-id2' });
  await submit();
  assert.equal(state.sent[2].replaces, made.id);
  assert.notEqual(state.sent[2].key, first.key);
});

test('別の画面で置き換わるか文が消えたら、書きかけを残して記録を止めるか、触っていない欄を空にする', async (t) => {
  const old = row(1, { reason: '秘密' });
  const { box, state, press, set, submit, field, button } = await open(t, view([old]));
  await press('D-1 を変える');
  set('content', '自分の案');
  state.replies.push(failure(409));
  await submit();
  assert.match(box.textContent, /保存していません。だめな理由。/);
  state.data = view([{ ...old, content: '', reason: '', erased: at, revision: 'r9' }]);
  await press('最新の内容を読み込む');
  assert.deepEqual([field('content').value, field('reason').value], ['自分の案', '']);
  state.data = view([row(2), { ...old, replacedBy: { id: 'DECISION-id2', number: 2 } }]);
  await press('一覧を読み込み直す');
  assert.match(box.querySelector('form').textContent, /D-2 に置き換わりました/);
  assert.equal(field('content').value, '自分の案');
  assert.equal(button('新しい決定として記録'), undefined);
  await submit();
  assert.equal(state.sent.length, 1);
});

test('リンク先の種類・状態・本文の変化を示し、変更要求へは同じ画面の中で移る', async (t) => {
  const links = [
    { id: 'SPEC-1', type: 'SPEC', title: '貸出', state: 'now', changed: true },
    { id: 'SPEC-9', type: 'SPEC', title: '返却', state: 'deleted', changed: false },
    { id: 'UML-1', type: 'UML', kind: 'class', title: '構造', state: 'now', changed: false },
    {
      ...{ id: 'CR-1', type: 'CR', number: 1, title: '期限', status: 'adopted' },
      ...{ state: 'now', changed: false },
    },
  ];
  const data = view([row(1, { links, linkIds: links.map(({ id }) => id) })]);
  const { dom, box, state, press } = await open(t, data);
  const lines = [...box.querySelectorAll('li')];
  assert.match(lines[0].textContent, /仕様書「貸出」.*本文が変わりました/);
  assert.match(lines[1].textContent, /仕様書「返却」 削除済み/);
  assert.equal(lines[1].querySelector('a'), null);
  const hrefs = lines.map((line) => line.querySelector('a')?.getAttribute('href'));
  assert.deepEqual(hrefs, [
    '/design?view=documents&document=SPEC-1#sample',
    undefined,
    '/uml?view=class#sample',
    '/ledger?view=requests&request=CR-1#sample',
  ]);
  const click = (init) => {
    const event = new dom.window.MouseEvent('click', { cancelable: true, ...init });
    lines[3].querySelector('a').dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.deepEqual([click({ ctrlKey: true }), click({}), state.opened], [false, true, ['CR-1']]);
  // 削除された資料も、変えるときに外せる。
  await press('D-1 を変える');
  const lost = box.querySelector('[value="SPEC-9"]');
  assert.match(lost.parentElement.textContent, /仕様書「返却」（一覧にない）/);
  lost.click();
  state.replies.push(failure(409));
  box.querySelector('form').requestSubmit();
  assert.deepEqual(state.sent[0].linkIds, ['SPEC-1', 'UML-1', 'CR-1']);
});

test('文は、消える場所と残る場所を示し、確かめてから消す', async (t) => {
  const { box, state, press, button, active } = await open(t, view([row(1)]));
  await press('D-1 の文を消す');
  assert.match(
    active().textContent,
    /消します。番号、.*は残ります。.*元に戻せません.*漏れて困る値/,
  );
  await press('やめる');
  assert.equal(active(), button('D-1 の文を消す'));
  await press('D-1 の文を消す');
  const erased = row(1, { content: '', erased: at });
  state.replies.push({ ...view([erased]), done: erased.id });
  await press('文を消す');
  const [{ action, id, revision, approved }] = state.sent;
  assert.deepEqual([action, id, revision, approved], ['eraseDecision', erased.id, 'r1', true]);
  assert.match(active().textContent, /D-1 の文を消しました/);
  assert.match(box.querySelector('h4').textContent, /文を消しました/);
  assert.equal(button('D-1 の文を消す'), undefined);
});

test('500件でも20件ずつ示し、続きにある前の決定へ移れる。読めない記録は件数を示す', async (t) => {
  const rows = Array.from({ length: 500 }, (_, i) => row(500 - i));
  rows[0].replaces = { id: 'DECISION-id3', number: 3 };
  const { box, press, active, set, field } = await open(t, view(rows, { unreadable: 2 }));
  assert.equal(box.querySelectorAll('.ledger-entry').length, 20);
  assert.match(box.textContent, /読めない決定の記録が2件/);
  await press('D-3 を見る');
  assert.equal(active().closest('[data-decision]').dataset.decision, 'DECISION-id3');
  await press('D-3 を変える');
  set('content', '続きの書きかけ');
  await press('一覧を読み込み直す');
  assert.equal(field('content').value, '続きの書きかけ');
});

test('タブへ戻って読み直しても、書きかけと開いた場所を残す', async (t) => {
  const { box, state, press, set, field, refresh } = await open(t, view([row(1)]));
  await press('＋ 決定を記録');
  set('content', '書きかけ');
  const requests = [{ id: 'CR-2', number: 2, title: '通知', status: 'open' }];
  state.data = view([row(2), row(1)], { requests });
  box.querySelector('[data-decision]').open = true;
  field('content').blur();
  await refresh();
  const entries = [...box.querySelectorAll('[data-decision]')];
  assert.deepEqual(
    entries.map(({ dataset, open }) => [dataset.decision, open]),
    [
      ['DECISION-id2', false],
      ['DECISION-id1', true],
    ],
  );
  assert.equal(field('content').value, '書きかけ');
  assert.ok(box.querySelector('[value="CR-2"]'));
  assert.match(box.textContent, /決定の一覧2件/);
});

test('変える入力欄を開いている間は「文を消す」を出さず、やめると戻る', async (t) => {
  const rows = [row(2), row(1, { reason: '残したい理由', options: '残したい案' })];
  const { box, press, set, field, button } = await open(t, view(rows));
  await press('D-1 を変える');
  set('content', '直した');
  assert.equal(button('D-1 の文を消す'), undefined);
  const entry = box.querySelector('[data-decision="DECISION-id1"]');
  assert.match(entry.textContent, /D-1 の文を消すときは、先に記録するか「やめる」を押して/);
  assert.deepEqual([field('reason').value, field('options').value], ['残したい理由', '残したい案']);
  assert.ok(button('D-2 の文を消す'), 'ほかの決定の文は消せる');
  await press('やめる');
  assert.ok(button('D-1 の文を消す'));
});

test('ほかの決定の文を消しても、書きかけの入力は変わらない', async (t) => {
  const rows = [row(2, { reason: '残したい理由' }), row(1)];
  const { state, press, set, field } = await open(t, view(rows));
  await press('D-2 を変える');
  set('content', '直した');
  await press('D-1 の文を消す');
  const erased = row(1, { content: '', erased: at });
  state.replies.push({ ...view([rows[0], erased]), done: erased.id });
  await press('文を消す');
  assert.deepEqual([field('content').value, field('reason').value], ['直した', '残したい理由']);
});

test('別の画面で文が消されたら、空になった欄を示し、消された値を戻さない', async (t) => {
  const old = row(1, { reason: '秘密の理由', options: '秘密の案' });
  const { box, state, press, set, submit, field, active } = await open(t, view([old]));
  await press('D-1 を変える');
  assert.match(box.querySelector('form').textContent, /D-1 の文は消えずに残ります/);
  set('content', '自分の案');
  state.replies.push(failure(409));
  await submit();
  const erased = {
    ...old,
    ...{ content: '', reason: '', options: '' },
    erased: at,
    revision: 'r9',
  };
  state.data = view([erased]);
  await press('最新の内容を読み込む');
  const told = /D-1 の文が消されました。.*「理由」「ほかの案」は空になりました.*書き直して/;
  assert.match(active().textContent, told);
  assert.doesNotMatch(box.textContent, /秘密|消えずに残ります/);
  assert.deepEqual([field('content').value, field('reason').value], ['自分の案', '']);
  // 後から読み直しても、記録するまで案内を残す。
  await press('一覧を読み込み直す');
  assert.match(box.querySelector('form').textContent, told);
  const next = row(2, { replaces: { id: old.id, number: 1 } });
  state.replies.push({ ...view([next, erased]), done: next.id });
  await submit();
  assert.equal(state.sent[1].reason, '');
  assert.doesNotMatch(active().textContent, /前の文も残って/);
});

test('応答が届かなかった決定の文が別の画面で消されたら、送った値を入力欄へ戻さない', async (t) => {
  for (const more of ['', '書き足した']) {
    const { box, state, press, set, submit, field } = await open(t, view());
    set('content', '秘密');
    set('reason', '秘密の理由');
    state.replies.push(new TypeError('network'));
    await submit();
    if (more) set('options', more);
    const [{ key, date }] = state.sent;
    state.data = view([row(1, { id: 'DECISION-' + key, date, content: '', erased: at })]);
    await press('最新の内容を読み込む');
    assert.match(box.textContent, /D-1 として記録され、その後に別の画面で文が消されていました/);
    if (!more) assert.equal(box.querySelector('form'), null);
    else
      assert.deepEqual(
        ['content', 'reason', 'options'].map((name) => field(name).value),
        ['', '', more],
      );
  }
});

test('取りやめ方と、今の決定を消す前に書き直せることを画面で知らせる', async (t) => {
  const old = row(1, { replacedBy: { id: 'DECISION-id2', number: 2 } });
  const { box, press, active } = await open(t, view([row(2), old]));
  assert.match(box.textContent, /決定は削除できません。取りやめるときも/);
  await press('D-2 を変える');
  assert.match(box.querySelector('form').textContent, /取りやめるときは.*取りやめることを書/);
  await press('やめる');
  await press('D-2 の文を消す');
  assert.match(active().textContent, /残したい内容があれば、先に「D-2 を変える」で値を除いて記録/);
  await press('やめる');
  await press('D-1 の文を消す');
  assert.doesNotMatch(active().textContent, /先に「/);
});

test('名前を消した古い決定があっても、リンク先の名前を入力欄に示す', async (t) => {
  const link = { id: 'SPEC-9', type: 'SPEC', state: 'deleted', changed: false };
  const linked = (number, title, more) =>
    row(number, { linkIds: ['SPEC-9'], links: [{ ...link, title }], ...more });
  const old = linked(1, '', { erased: at, replacedBy: { id: 'DECISION-id2', number: 2 } });
  const { box, press } = await open(t, view([linked(2, '返却'), old]));
  await press('D-2 を変える');
  const input = box.querySelector('[value="SPEC-9"]');
  assert.match(input.parentElement.textContent, /仕様書「返却」（一覧にない）/);
});

test('続きを表示した後に読み直しても、見ていた件数を保つ', async (t) => {
  const rows = Array.from({ length: 70 }, (_, i) => row(70 - i));
  const { box, press } = await open(t, view(rows));
  await press('続きを表示（残り 50件）');
  await press('一覧を読み込み直す');
  assert.equal(box.querySelectorAll('.ledger-entry').length, 40);
});
