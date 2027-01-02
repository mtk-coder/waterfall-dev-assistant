import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { frontPage, root } from '../../../helpers/front.mjs';

const at = '2027-01-02T03:04:05.000Z';
const html = readFileSync(new URL('pages/traceability/traceability.html', root), 'utf8');
const unit = (key, text, lines = [1], more) => ({
  key,
  text,
  code: null,
  lines,
  unclear: false,
  duplicate: false,
  ...more,
});
const row = (id, number, text, more) => ({
  id,
  number,
  code: null,
  text,
  lines: [3],
  present: true,
  state: 'same',
  history: [{ action: 'confirm', at, name: '田中' }],
  ...more,
});
function reply(more = {}) {
  const data = {
    projectId: 'P',
    signer: '田中',
    unreadable: 0,
    specId: 'SPEC-a',
    readable: true,
    shown: 'shown-1',
    candidates: [],
    rest: 0,
    confirmed: [],
    excluded: [],
    withdrawn: [],
    ...more,
  };
  const review = data.confirmed.filter((r) =>
    ['changed', 'missing', 'renumbered'].includes(r.state),
  ).length;
  data.specs ??= [
    {
      id: 'SPEC-a',
      title: '貸出の仕様',
      deleted: false,
      confirmed: data.confirmed.length,
      candidates: data.candidates.length + data.rest,
      review,
    },
    { id: 'SPEC-b', title: '<b>別', deleted: false, confirmed: 0, candidates: 1, review: 0 },
  ];
  return data;
}

let count = 0;
async function setup(t, next, url = 'http://localhost/traceability?view=requirements#sample') {
  const dom = frontPage(t, html, url);
  const { document, Event } = dom.window;
  const module = new URL('pages/traceability/requirements.js?' + ++count, root);
  const { mountRequirements } = await import(module);
  const state = { next, posts: [], gets: [] };
  const request = async (path, options) => {
    if (options.method === 'POST') state.posts.push(JSON.parse(options.body));
    else state.gets.push(new URL(path, 'http://localhost').searchParams.get('specId'));
    const value = typeof state.next === 'function' ? await state.next(path, options) : state.next;
    if (value instanceof Error) throw value;
    return value;
  };
  const section = document.getElementById('requirements');
  const view = mountRequirements(section, 'P', request);
  await view.ready;
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const group = (key) => section.querySelector('[data-group=' + key + ']');
  const click = async (text, within = section) => {
    const found = [...within.querySelectorAll('button')].find((b) => b.textContent === text);
    assert.ok(found, text);
    found.click();
    await settle();
  };
  const submit = async () => {
    section
      .querySelector('form')
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
  };
  const set = (input, value) => {
    if (typeof value === 'boolean') input.checked = value;
    else input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  return { dom, document, section, state, view, group, click, submit, set, settle };
}
const failure = (status, text = '断りました。') => Object.assign(new Error(text), { status });

test('外した行は対象外として送り、結果を候補の場所に示す', async (t) => {
  const { section, state, group, submit, set, document } = await setup(
    t,
    reply({
      candidates: [
        unit('k1', '<img>貸し出せる', [1, 4]),
        unit('k2', '以下は参考', [2], { unclear: true }),
        unit('k3', 'REQ-1 返せる', [3], { duplicate: true }),
      ],
    }),
  );
  assert.equal(section.querySelector('img'), null);
  const boxes = [...section.querySelectorAll('input[type=checkbox]')];
  assert.deepEqual(
    boxes.map((box) => box.checked),
    [true, true, true],
  );
  const save = section.querySelector('form .primary');
  assert.equal(save.textContent, '選んだ3件を確定');
  assert.match(group('candidates').textContent, /1、4行/);
  assert.match(group('candidates').textContent, /同じ番号の行/);
  assert.match(group('candidates').textContent, /未定や要確認/);
  assert.match(section.textContent, /「田中」の名前で記録します/);
  set(boxes[1], false);
  assert.equal(save.textContent, '選んだ2件を確定（外した1件は対象外）');
  assert.ok(section.hasAttribute('data-unsaved'));
  state.next = reply({ confirmed: [row('REQ-1', 'R-1', '貸し出せる')] });
  await submit();
  assert.deepEqual(state.posts, [
    {
      projectId: 'P',
      specId: 'SPEC-a',
      shown: 'shown-1',
      action: 'confirm',
      confirm: ['k1', 'k3'],
      exclude: ['k2'],
    },
  ]);
  const notice = group('candidates').querySelector('[data-notice]');
  assert.equal(notice.textContent, '2件を確定しました。1件を対象外にしました。');
  assert.equal(document.activeElement, notice);
  assert.ok(!section.hasAttribute('data-unsaved'));
});

test('保存に失敗しても、読み込み直しても、別の仕様書を見ても、選択を残す', async (t) => {
  const first = reply({
    candidates: [unit('k1', '貸し出せる'), unit('k2', '参考')],
    confirmed: [row('REQ-1', 'R-1', '返せる', { state: 'missing', lines: [], near: ['k1'] })],
  });
  const { section, state, click, submit, set, settle, document } = await setup(t, first);
  const box = () => section.querySelector('input[value=k2]');
  const target = () => section.querySelector('[data-id="REQ-1"] select');
  set(box(), false);
  set(target(), 'k2');
  const check = () => {
    assert.equal(box().checked, false);
    assert.equal(target().value, 'k2');
    assert.ok(section.hasAttribute('data-unsaved'));
  };
  state.next = failure(409, '表示した後に変わりました。');
  await submit();
  const result = document.activeElement;
  assert.match(result.textContent, /^保存していません。表示した後に/);
  assert.ok(section.querySelector('form').contains(result));
  check();
  state.next = first;
  await click('一覧を読み込み直す', section.querySelector('form'));
  check();
  assert.match(section.querySelector(':scope > [role=status]').textContent, /残しています/);
  state.next = failure(undefined, '切断');
  await submit();
  assert.match(document.activeElement.textContent, /結果を確認できません/);
  const picker = document.getElementById('requirement-spec');
  state.next = reply({ specId: 'SPEC-b', candidates: [unit('k9', '別')] });
  set(picker, 'SPEC-b');
  await settle();
  assert.equal(section.querySelector('input[type=checkbox]').value, 'k9');
  assert.ok(section.hasAttribute('data-unsaved'), '別の仕様書に残る選択も知らせる');
  state.next = first;
  set(picker, 'SPEC-a');
  await settle();
  check();
  // 読み込めなければ、元の仕様書の表示と選択を保つ。
  state.next = failure(409, '読めません。');
  set(picker, 'SPEC-b');
  await settle();
  assert.equal(picker.value, 'SPEC-a');
  check();
  // 別の要件を操作しても、ほかの選択は残る。
  state.next = { ...first, confirmed: [...first.confirmed, row('REQ-2', 'R-2', '探せる')] };
  await click('一覧を読み込み直す');
  state.next = first;
  await click('取り下げ', section.querySelector('[data-group=confirmed] [data-id="REQ-2"]'));
  check();
});

test('対応する文がない要件は、引き継ぎ先を人が選ぶまで送らない', async (t) => {
  const { section, state, click, set, group, document } = await setup(
    t,
    reply({
      candidates: [unit('k1', '延滞は通知する', [1]), unit('k2', '期限は7日とする', [8])],
      confirmed: [
        row('REQ-1', 'R-4', '期限は14日とする', { state: 'missing', lines: [], near: ['k2'] }),
      ],
    }),
  );
  const item = group('review').querySelector('[data-id="REQ-1"]');
  const select = item.querySelector('select');
  assert.equal(select.value, '', '似た文があっても選ばない');
  assert.deepEqual(
    [...select.querySelectorAll('optgroup')].map((g) => [g.label, g.textContent]),
    [
      ['近い位置の候補', '期限は7日とする（8行）'],
      ['ほかの候補（行の順）', '延滞は通知する（1行）'],
    ],
  );
  assert.match(group('candidates').textContent, /引き継ぎ先を決めていない要件が1件/);
  await click('引き継ぐ', item);
  assert.equal(state.posts.length, 0);
  assert.equal(document.activeElement, select);
  assert.match(item.textContent, /引き継ぎ先の文を選んでください/);
  set(select, 'k2');
  state.next = reply({ confirmed: [row('REQ-1', 'R-4', '期限は7日とする')] });
  await click('引き継ぐ', item);
  const [{ action, id, key }] = state.posts;
  assert.deepEqual([action, id, key], ['carry', 'REQ-1', 'k2']);
  const notice = group('review').querySelector('[data-notice]');
  assert.match(notice.textContent, /^R-4を、選んだ文で確定しました/);
  assert.equal(document.activeElement, notice);
  assert.ok(!section.hasAttribute('data-unsaved'));
});

test('番号が同じ行の文が変わった要件は、今の文を示して確定し直せる', async (t) => {
  const { state, click, group } = await setup(
    t,
    reply({
      confirmed: [
        row('REQ-1', 'REQ-01', 'REQ-01 貸し出せる', {
          code: 'REQ-01',
          state: 'changed',
          now: unit('k5', 'REQ-01 延滞がなければ貸し出せる', [7]),
        }),
      ],
    }),
  );
  const item = group('review').querySelector('li');
  assert.match(item.textContent, /今の文（7行）.REQ-01 延滞がなければ/);
  state.next = reply();
  await click('選んだ文で確定し直す', item);
  assert.equal(state.posts[0].key, 'k5');
});

test('取り下げ・対象外を戻し、文を消す前に確かめる。結果は操作した行の場所に出す', async (t) => {
  const many = Array.from({ length: 60 }, (_, i) => row('REQ-' + i, 'R-' + i, '要件' + i));
  const first = reply({
    confirmed: many,
    excluded: [row('REQ-x', null, '参考', { present: false, lines: [] })],
    withdrawn: [
      row('REQ-w', 'R-90', '秘密', {
        history: [
          { action: 'withdraw', at, name: null },
          { action: 'confirm', at, name: '田中' },
        ],
      }),
      row('REQ-v', 'R-91', null),
    ],
  });
  const { state, click, group, document } = await setup(t, first);
  assert.equal(group('confirmed').querySelectorAll('li').length, 50);
  await click('続きを表示（残り10件）', group('confirmed'));
  assert.equal(group('confirmed').querySelectorAll('li').length, 60);
  assert.equal(document.activeElement.textContent, 'R-50');
  state.next = { ...first, confirmed: many.filter((r) => r.id !== 'REQ-55') };
  await click('取り下げ', group('confirmed').querySelector('[data-id="REQ-55"]'));
  const lines = [...group('confirmed').querySelectorAll('.requirement-list > li')];
  assert.match(lines[55].textContent, /^R-55を取り下げました/);
  assert.equal(lines[56].dataset.id, 'REQ-56', '開いた続きを閉じない');

  const gone = group('withdrawn').querySelector('[data-id="REQ-v"]');
  assert.match(gone.textContent, /文は消しました/);
  assert.deepEqual(
    [...gone.querySelectorAll('button')].map((b) => b.textContent),
    ['仕様書の文で確定に戻す'],
  );
  const item = group('withdrawn').querySelector('[data-id="REQ-w"]');
  assert.match(item.textContent, /取り下げた日時.*名前なし/);
  assert.match(item.textContent, /これまでの操作 2件/);
  await click('文を消す', item);
  assert.equal(state.posts.length, 1, '確かめるまで送らない');
  assert.match(item.textContent, /元に戻せません.*照合用の値.*残ります/);
  assert.match(item.textContent, /候補には出ません。もう一度要件にするときは/);
  await click('やめる', item);
  assert.equal(document.activeElement.textContent, '文を消す');
  await click('文を消す', item);
  await click('文を消す', item.querySelector('.version-question'));
  assert.equal(state.posts.at(-1).action, 'erase');
  await click('候補に戻す', group('excluded'));
  assert.deepEqual([state.posts.at(-1).action, state.posts.at(-1).id], ['restore', 'REQ-x']);
  assert.match(group('excluded').querySelector('[data-notice]').textContent, /記録を消しました/);
});

test('表示していない候補は確定の対象に含めず、件数を示す', async (t) => {
  const candidates = Array.from({ length: 150 }, (_, i) => unit('k' + i, '要件' + i, [i + 1]));
  const { section, state, click, submit } = await setup(t, reply({ candidates, rest: 7 }));
  const save = () => section.querySelector('form .primary').textContent;
  assert.equal(save(), '選んだ100件を確定');
  assert.match(section.textContent, /表示していない57件は変わらず、候補に残ります/);
  await click('続きを表示（残り50件）');
  assert.equal(save(), '選んだ150件を確定');
  assert.match(section.textContent, /表示していない7件/);
  await click('表示中の選択をすべて外す');
  assert.equal(save(), '外した150件を対象外にする');
  await click('表示中をすべて選ぶ');
  state.next = reply();
  await submit();
  assert.equal(state.posts[0].confirm.length, 150);
});

test('表示していない候補は、選んだときだけ一度に確定し、件数を必ず示す', async (t) => {
  const candidates = Array.from({ length: 250 }, (_, i) =>
    unit('k' + i, '要件' + i, [i + 1], i === 240 && { hint: '画像' }),
  );
  const { section, state, submit, set, group } = await setup(t, reply({ candidates, rest: 30 }));
  const save = () => section.querySelector('form .primary').textContent;
  const all = section.querySelector('.requirement-all input');
  assert.equal(all.checked, false);
  assert.match(
    section.querySelector('.requirement-all').textContent,
    /表示していない150件も、まとめて処理する（うち1件は対象外）/,
  );
  set(all, true);
  assert.equal(save(), '選んだ249件を確定（外した1件は対象外）。うち150件は表示していません');
  assert.match(section.textContent, /一度に処理できる件数を超えた30件は変わらず/);
  state.next = reply({ candidates: candidates.slice(0, 30) });
  await submit();
  assert.equal(state.posts[0].confirm.length, 249);
  assert.deepEqual(state.posts[0].exclude, ['k240']);
  assert.equal(
    group('candidates').querySelector('[data-notice]').textContent,
    '249件を確定しました。1件を対象外にしました。候補がまだ30件残っています。',
  );
});

test('要件でなさそうな行は理由を示して初めから外し、選べば要件にできる', async (t) => {
  const first = reply({
    candidates: [
      unit('k1', '貸し出せる', [1], { marks: ['101'] }),
      unit('k2', '用語 / 説明', [2], { hint: '表の見出し' }),
    ],
    unclosed: 9,
    skipped: [
      { reason: 'コメントの中', count: 1, rows: [{ line: 4, text: '<b>隠す' }] },
      { reason: '表の見出し', count: 120, rows: [{ line: 6, text: 'ID / 一意に採番する' }] },
    ],
  });
  const { section, state, click, submit, set } = await setup(t, first);
  const box = () => section.querySelector('input[value=k2]');
  assert.equal(box().checked, false);
  assert.ok(!section.hasAttribute('data-unsaved'));
  assert.match(section.textContent, /行の番号 101/);
  assert.match(section.textContent, /表の見出しのようです/);
  assert.match(section.textContent, /9行で始まるコードの囲みが閉じていません/);
  const skipped = [...section.querySelectorAll('details')].find((node) =>
    node.querySelector('summary').textContent.startsWith('候補に含めていない行 121件'),
  );
  assert.match(skipped.textContent, /コメントの中 1件4行\s<b>隠す表の見出し 120件6行\sID/);
  assert.match(skipped.textContent, /ほか119件/);
  set(box(), true);
  assert.ok(section.hasAttribute('data-unsaved'));
  state.next = first;
  await click('一覧を読み込み直す');
  assert.equal(box().checked, true);
  state.next = reply();
  await submit();
  assert.deepEqual(state.posts[0].confirm, ['k1', 'k2']);
});

test('ほかの画面が先に処理して選択がなくなれば、残したと伝えない', async (t) => {
  const { section, state, click, set } = await setup(
    t,
    reply({ candidates: [unit('k1', '貸し出せる'), unit('k2', '参考')] }),
  );
  const told = () => section.querySelector(':scope > [role=status]').textContent;
  set(section.querySelector('input[value=k2]'), false);
  state.next = reply({ candidates: [unit('k1', '貸し出せる')] });
  await click('一覧を読み込み直す');
  assert.match(told(), /選んでいた内容のうち1件は.*外しました/);
  await click('一覧を読み込み直す');
  assert.equal(told(), '一覧を最新の内容にしました。');
});

test('番号の振り直しでは、番号が同じ行を初めから選ばず、ほかの要件の行も選べる', async (t) => {
  const third = unit('k3', 'REQ-03 登録できる', [3]);
  const second = unit('k2', 'REQ-02 ログインできる', [2]);
  const { state, click, group, set, document } = await setup(
    t,
    reply({
      held: [
        { ...second, number: 'REQ-02', status: 'confirmed' },
        { ...third, number: 'REQ-03', status: 'confirmed' },
      ],
      confirmed: [
        row('REQ-b', 'REQ-02', 'REQ-02 登録できる', {
          state: 'changed',
          now: second,
          twins: [third],
          owner: null,
          doubt: true,
        }),
        row('REQ-c', 'REQ-03', 'REQ-03 削除できる', {
          state: 'changed',
          now: third,
          twins: [],
          owner: 'REQ-02',
          doubt: true,
        }),
      ],
    }),
  );
  const [b, c] = ['REQ-b', 'REQ-c'].map((id) => group('review').querySelector(`[data-id=${id}]`));
  assert.match(b.textContent, /番号だけが変わったときは、その行を選んでください/);
  assert.match(c.textContent, /番号が同じ行の今の文は、REQ-02の文と/);
  const options = (item) =>
    [...item.querySelectorAll('option')].map(({ value, parentNode }) => [
      value,
      parentNode.label ?? '',
    ]);
  assert.deepEqual(options(b), [
    ['', ''],
    ['k3', '番号を除くと同じ文の行'],
    ['k2', ''],
  ]);
  assert.deepEqual(options(c), [
    ['', ''],
    ['k3', ''],
    ['k2', 'ほかの要件と番号が同じ行'],
  ]);
  for (const item of [b, c]) assert.equal(item.querySelector('select').value, '');
  await click('選んだ文で確定し直す', b);
  assert.equal(state.posts.length, 0);
  assert.equal(document.activeElement, b.querySelector('select'));
  set(b.querySelector('select'), 'k3');
  state.next = reply();
  await click('選んだ文で確定し直す', b);
  assert.deepEqual([state.posts[0].action, state.posts[0].key], ['carry', 'k3']);
});

test('番号だけの変更を示し、1件ずつでもまとめてでも確定し直せる', async (t) => {
  const numbered = (id, from, to) =>
    row(id, id, '要件' + id, { state: 'renumbered', marks: [from], nowMarks: [to] });
  const first = reply({
    confirmed: [
      numbered('a', '101', '201'),
      numbered('b', '102', '101'),
      row('c', 'c', '要件c', { marks: ['1'], nowMarks: ['2'] }),
    ],
  });
  const { section, state, click, group } = await setup(t, first);
  assert.match(group('review').textContent, /文は同じですが、行の番号が変わりました/);
  assert.match(group('review').textContent, /101 → 201/);
  assert.match(section.textContent, /行の番号がずれた要件が1件あります/);
  const still = group('confirmed').querySelector('[data-id=c]');
  assert.match(still.textContent, /行の番号 1 → 2（行の追加や移動による連番のずれ/);
  state.next = first;
  await click('今の番号で確定し直す', group('review').querySelector('[data-id=b]'));
  await click('番号だけが変わった2件を、まとめて確定し直す');
  assert.deepEqual(
    state.posts.map(({ action, ids }) => [action, ids]),
    [
      ['renumber', ['b']],
      ['renumber', ['a', 'b']],
    ],
  );
});

test('全部の操作で、日時と前の文を正しい言葉で示す', async (t) => {
  const words = {
    confirm: '確定した',
    exclude: '対象外にした',
    carry: '選んだ文で確定し直した',
    renumber: '今の番号で確定し直した',
    withdraw: '取り下げた',
    restore: '確定に戻した',
    erase: '文を消した',
    unknown: '操作した',
  };
  const actions = Object.keys(words);
  for (const latest of actions) {
    const { group } = await setup(
      t,
      reply({
        confirmed: actions.map((other) =>
          row('REQ-' + other, 'R-' + other, '文', {
            history: [
              { action: latest, at, name: '田中', before: '前の<b>文' },
              { action: other, at, name: null, before: null },
            ],
          }),
        ),
      }),
    );
    for (const other of actions) {
      const text = group('confirmed').querySelector(`[data-id=REQ-${other}]`).textContent;
      assert.ok(text.includes(words[latest] + '日時　'), text);
      assert.ok(text.includes(words[other] + '　'), text);
      assert.ok(text.includes('前の文：前の<b>文') && text.includes('前の文：消しました'));
      assert.doesNotMatch(text, /したした|外した日時/);
    }
  }
});

test('仕様書がない・削除済み・本文を読めない・読めない記録がある場合を示す', async (t) => {
  const { section, state, click, group } = await setup(t, reply({ specId: null, specs: [] }));
  assert.match(section.textContent, /仕様書がまだありません/);
  assert.equal(section.querySelector('a').getAttribute('href'), '/design?view=documents#sample');
  const spec = { id: 'SPEC-a', title: '', confirmed: 1, candidates: 0, review: 1 };
  state.next = reply({
    specs: [{ ...spec, deleted: true }],
    unreadable: 2,
    confirmed: [row('REQ-1', 'R-1', '残る', { state: 'missing', lines: [], near: [] })],
  });
  await click('一覧を読み込み直す');
  assert.match(section.textContent, /名前なし（削除済み）/);
  assert.match(section.textContent, /記録だけが残っています/);
  assert.match(section.textContent, /読めない要件の記録が2件/);
  assert.match(group('review').textContent, /引き継げる候補がありません/);
  assert.equal(group('review').querySelectorAll('select').length, 0);
  state.next = reply({
    readable: false,
    confirmed: [row('REQ-1', 'R-1', '残る', { state: 'unknown', lines: [] })],
  });
  await click('一覧を読み込み直す');
  assert.match(section.textContent, /本文を読めないため/);
  assert.equal(group('confirmed').querySelectorAll('button:not([hidden])').length, 0);
});

test('リンクの仕様書を開き、なければ理由を残して一覧を出す', async (t) => {
  const url = 'http://localhost/traceability?view=requirements&specId=SPEC-b#sample';
  const { section, state, dom } = await setup(
    t,
    (path) => (path.includes('SPEC-b') ? failure(409, '仕様書が見つかりません。') : reply()),
    url,
  );
  assert.deepEqual(state.gets, ['SPEC-b', null]);
  assert.match(section.querySelector(':scope > [role=status]').textContent, /見つかりません/);
  assert.equal(new URL(dom.window.location.href).searchParams.get('specId'), 'SPEC-a');
});

test('タブを選んだときだけ読み込み、画面へ戻っただけでは作り直さない', async (t) => {
  const dom = frontPage(t, html, 'http://localhost/traceability?view=matrix#sample');
  const { document, Event } = dom.window;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (path) => {
    calls.push(path);
    return Response.json(reply({ candidates: [unit('k1', '貸し出せる')] }));
  });
  const nav = document.getElementById('app-nav');
  document.body.dataset.view = 'matrix';
  Object.assign(nav.dataset, { activeProjectId: 'P', projectState: 'ready' });
  await import(new URL('pages/traceability/requirements.js?' + ++count, root));
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  document.dispatchEvent(new Event('ach:project-state'));
  await settle();
  assert.equal(calls.length, 0);
  document.body.dataset.view = 'requirements';
  document.dispatchEvent(new Event('ach:screen'));
  await settle();
  await settle();
  const box = document.querySelector('#requirements input[type=checkbox]');
  box.checked = false;
  box.dispatchEvent(new Event('change'));
  document.dispatchEvent(new Event('ach:project-state'));
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(document.querySelector('#requirements input[type=checkbox]'), box);
  const leave = new Event('beforeunload', { cancelable: true });
  dom.window.dispatchEvent(leave);
  assert.ok(leave.defaultPrevented, '再読み込みの前に確かめる');
});

test('先に別の要件として確定した行は、その要件と、取り下げた後の選び方を示す', async (t) => {
  const old = (more) =>
    row('REQ-b', 'REQ-2', 'REQ-2 登録', {
      state: 'changed',
      now: unit('k2', 'REQ-2 新規', [2]),
      twins: [],
      doubt: true,
      ...more,
    });
  const { state, click, group, set } = await setup(
    t,
    reply({
      candidates: [unit('k2b', 'REQ-4 登録', [4], { twinOf: 'REQ-2' })],
      confirmed: [old({ rival: 'REQ-3' })],
    }),
  );
  const item = () => group('review').querySelector('[data-id=REQ-b]');
  assert.match(item().textContent, /REQ-3として確定済みです。同じ要件なら、REQ-3を取り下げると/);
  assert.equal(item().querySelector('select').value, '');
  assert.match(group('candidates').textContent, /引き継ぎ先を決めていない要件が1件/);
  assert.match(group('candidates').textContent, /REQ-2の文と、行頭の番号を除いて同じです/);
  state.next = reply({
    confirmed: [old({})],
    held: [
      { ...unit('k3', 'REQ-3 登録', [3]), number: 'REQ-3', status: 'withdrawn' },
      { ...unit('k5', '参考', [5]), number: null, status: 'excluded' },
    ],
  });
  await click('一覧を読み込み直す');
  assert.match(item().textContent, /番号を振り直した可能性があるため/);
  assert.deepEqual(
    [...item().querySelectorAll('optgroup')].map((g) => [g.label, g.textContent]),
    [
      ['取り下げた要件の行', 'REQ-3 登録（3行）'],
      ['対象外にした行', '参考（5行）'],
    ],
  );
  set(item().querySelector('select'), 'k3');
  await click('選んだ文で確定し直す', item());
  assert.deepEqual(
    [state.posts[0].action, state.posts[0].id, state.posts[0].key],
    ['carry', 'REQ-b', 'k3'],
  );
});

test('確定済みと取り下げた要件を別の行に結び直せ、選びかけは読み込み直しても残る', async (t) => {
  const first = reply({
    candidates: [unit('k1', '新しい文', [7])],
    confirmed: [row('REQ-a', 'R-1', '誤った文', { key: 'k0' })],
    withdrawn: [row('REQ-w', 'R-2', '戻したい文', { takenBy: 'R-1', present: false, lines: [] })],
  });
  const { section, state, click, group, set, document } = await setup(t, first);
  const item = () => group('confirmed').querySelector('[data-id=REQ-a]');
  await click('別の行に結び直す', item());
  assert.equal(document.activeElement, item().querySelector('select'));
  await click('選んだ行に結び直す', item());
  assert.equal(state.posts.length, 0);
  set(item().querySelector('select'), 'k1');
  assert.ok(section.hasAttribute('data-unsaved'));
  state.next = first;
  await click('一覧を読み込み直す');
  assert.equal(item().querySelector('select').value, 'k1');
  await click('やめる', item());
  assert.ok(!section.hasAttribute('data-unsaved'));
  assert.equal(item().querySelector('select'), null);
  const gone = group('withdrawn').querySelector('[data-id=REQ-w]');
  assert.match(gone.textContent, /今はR-1の要件の文です/);
  assert.ok(![...gone.querySelectorAll('button')].some((b) => b.textContent === '確定に戻す'));
  await click('別の行に結び直す', gone);
  set(gone.querySelector('select'), 'k1');
  await click('選んだ行に結び直す', gone);
  assert.deepEqual([state.posts[0].action, state.posts[0].id], ['carry', 'REQ-w']);
});

test('番号だけが変わった要件は、前後の文を示し、外したものを除いてまとめて引き継ぐ', async (t) => {
  const moved = (n) =>
    row('m' + n, 'REQ-' + n, 'REQ-' + n + ' <i>文' + n, {
      state: 'missing',
      twins: [unit('k' + n, 'REQ-' + (n + 1) + ' <i>文' + n, [n + 1])],
      move: unit('k' + n, 'REQ-' + (n + 1) + ' <i>文' + n, [n + 1]),
    });
  const first = reply({ confirmed: [moved(1), moved(2), moved(3)] });
  const { section, state, click, group, set } = await setup(t, first);
  const box = () => group('review').querySelector('details');
  assert.match(box().textContent, /番号だけが変わったとみられる要件 3件/);
  assert.match(box().textContent, /前の文\sREQ-1 <i>文1今の文\sREQ-2 <i>文1（2行）/);
  set(box().querySelectorAll('input')[1], false);
  assert.ok(section.hasAttribute('data-unsaved'));
  state.next = first;
  await click('一覧を読み込み直す');
  assert.equal(box().querySelectorAll('input')[1].checked, false);
  state.next = reply();
  await click('選んだ2件を、まとめて引き継ぐ');
  assert.deepEqual([state.posts[0].action, state.posts[0].ids], ['carryAll', ['m1', 'm3']]);
  assert.match(group('review').querySelector('[data-notice]').textContent, /^2件を/);
});

test('直前のまとめた確定を、残す件数を示して確かめてから1回で取り消す', async (t) => {
  const last = { id: 'B', at, name: '田中', confirmed: 140, excluded: 3, kept: 2 };
  const { state, click, group, document } = await setup(t, reply({ last }));
  await click('直前の確定140件と対象外3件を取り消す');
  assert.equal(state.posts.length, 0);
  assert.match(group('candidates').textContent, /タスクを結び付けたか、仕様書の行が変わった2件は、そのまま残します/);
  await click('やめる');
  assert.match(document.activeElement.textContent, /^直前の確定140件/);
  await click('直前の確定140件と対象外3件を取り消す');
  state.next = reply();
  await click('取り消して候補に戻す');
  assert.deepEqual([state.posts[0].action, state.posts[0].batch], ['undo', 'B']);
  const notice = group('candidates').querySelector('[data-notice]');
  assert.match(notice.textContent, /候補に戻しました。2件はそのまま残しています/);
  assert.equal(document.activeElement, notice);
});
