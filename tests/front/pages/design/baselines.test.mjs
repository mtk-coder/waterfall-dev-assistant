import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frontPage, root } from '../../../helpers/front.mjs';

const at = '2027-01-02T03:04:05.000Z';
const item = (id, state, extra = {}) => ({
  ...{ id, type: id.split('-')[0], title: id + 'の名前', state, no: 1, kept: true, nowNo: 1 },
  ...extra,
});
const base = (id, extra = {}) => ({
  ...{ id, title: id + 'の合意', at, name: '田中', damaged: false, released: null },
  items: [item('SPEC-1', 'same')],
  nonfunctional: { state: 'same', no: 1, kept: true },
  ...{ added: [], others: [], current: false },
  ...extra,
});
const view = (baselines = [], extra = {}) => ({
  ...{
    projectId: 'A',
    signer: '田中',
    titleLimit: 100,
    reasonLimit: 1000,
    unreadable: 0,
    unsound: 0,
  },
  materials: {
    revision: 'r1',
    rows: [
      { id: 'SPEC-1', type: 'SPEC', title: '<img>', readable: true },
      { id: 'UML-1', type: 'UML', kind: 'class', title: '', readable: true },
      { id: 'FLOW-1', type: 'FLOW', title: '流れ', readable: false },
    ],
  },
  baselines,
  required: {
    ...{ titleLimit: 100, countLimit: 100, unreadable: 0, rows: [] },
    phases: [{ key: 'design', name: '設計' }],
  },
  ...extra,
});
const failure = (status, message) => Object.assign(new Error(message), { status });
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

async function open(t, data, options = {}) {
  const dom = frontPage(t, '<main><section id="baselines"></section></main>', options.url);
  const { mountBaselines } = await import(new URL('pages/design/baselines.js', root));
  const { document } = dom.window;
  const box = document.getElementById('baselines');
  const state = { data, sent: [], paths: [], detail: {}, verified: true, post: () => data };
  Object.assign(state, options);
  await mountBaselines(
    box,
    'A',
    async (path, { method, body } = {}) => {
      if (method) state.sent.push(JSON.parse(body));
      else state.paths.push(path);
      const found = method ? state.post() : path.includes('&id=') ? state.detail : state.data;
      if (found instanceof Error) throw found;
      return found;
    },
    async () => state.verified,
  );
  const button = (label) =>
    [...box.querySelectorAll('button')].find(
      (b) => (b.getAttribute('aria-label') ?? b.textContent) === label,
    );
  const press = async (label) => {
    const found = button(label);
    assert.ok(found, label + ' / ' + [...box.querySelectorAll('button')].map((b) => b.textContent));
    found.click();
    await settle();
  };
  const submit = async () => {
    box.querySelector('form').requestSubmit();
    await settle();
  };
  return { dom, document, box, state, button, press, submit };
}
const make = '＋ 今の資料で基準の版を作る';

test('2回の操作で、全部の資料を今の名前のまま固定し、作った版の中に結果を示す', async (t) => {
  const { document, box, state, press, submit } = await open(t, view());
  assert.match(box.textContent, /まだありません/);
  assert.match(box.textContent, /固定した後も、資料はそのまま直せます/);
  await press(make);
  const title = box.querySelector('input:not([type=checkbox])');
  assert.equal(document.activeElement, title);
  assert.match(title.value, /^基準の版 \d{4}-\d\d-\d\d$/);
  assert.match(box.textContent, /「田中」の名前で記録します（自己申告/);
  const checks = [...box.querySelectorAll('input[type=checkbox]')];
  assert.deepEqual(
    checks.map((c) => [c.value, c.checked, c.disabled]),
    [
      ['SPEC-1', true, false],
      ['UML-1', true, false],
      ['FLOW-1', false, true],
    ],
  );
  assert.match(box.textContent, /仕様書「<img>」/);
  assert.match(box.textContent, /クラス図（UML）「名前なし」/);
  assert.equal(box.querySelector('img'), null);
  state.post = () => view([base('BASE-1', { current: true })], { done: 'BASE-1' });
  await submit();
  assert.deepEqual(state.sent, [
    {
      ...{ projectId: 'A', action: 'create', title: title.value, revision: 'r1' },
      ids: ['SPEC-1', 'UML-1'],
    },
  ]);
  assert.equal(box.querySelector('form'), null);
  assert.match(document.activeElement.textContent, /固定しました/);
  assert.ok(document.activeElement.closest('details').open);
});

test('固定できなければ理由を押した場所に示し、入力を残して読み込み直せる', async (t) => {
  const { document, box, state, press, submit } = await open(t, view());
  await press(make);
  box.querySelector('input').value = '要件定義';
  box
    .querySelector('input')
    .dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
  box.querySelectorAll('input[type=checkbox]')[1].click();
  state.post = () => failure(409, '表示した後に資料が変わりました。');
  await submit();
  assert.match(document.activeElement.textContent, /保存していません。表示した後に資料/);
  assert.ok(box.querySelector('form').contains(document.activeElement));
  state.data = view();
  state.data.materials.revision = 'r2';
  state.data.materials.rows.push({ id: 'SEQ-1', type: 'SEQ', title: '足した図', readable: true });
  await press('一覧を読み込み直す');
  assert.equal(box.querySelector('input').value, '要件定義');
  state.post = () => view([base('BASE-1')], { done: 'BASE-1' });
  await submit();
  assert.deepEqual([state.sent[1].revision, state.sent[1].ids], ['r2', ['SPEC-1', 'SEQ-1']]);
});

test('通信の失敗と作業対象の変更を分けて示し、選択が0件なら送らない', async (t) => {
  const { document, box, state, press, submit } = await open(t, view());
  await press(make);
  state.post = () => new Error('切断');
  await submit();
  assert.match(document.activeElement.textContent, /結果を確認できません/);
  state.verified = false;
  await submit();
  assert.match(document.activeElement.textContent, /作業対象を確認できないため、保存していません/);
  assert.equal(state.sent.length, 1);
  state.verified = true;
  await press('選択をすべて外す');
  await submit();
  assert.match(document.activeElement.textContent, /1件以上選んでください/);
  assert.equal(state.sent.length, 1);
  await press('すべて選ぶ');
  assert.equal(box.querySelectorAll('input:checked').length, 2);
  await press('やめる');
  assert.equal(document.activeElement.textContent, make);
});

const four = () =>
  base('BASE-2', {
    current: true,
    items: [
      item('SPEC-1', 'changed', { no: 3, nowNo: 4, renamed: '改題' }),
      item('DESIGN-1', 'deleted', { kept: false, nowNo: null }),
      item('FLOW-1', 'same'),
      item('UML-1', 'unknown', { no: null }),
    ],
    nonfunctional: { state: 'changed', no: 1, kept: true },
    added: [{ id: 'SEQ-1', type: 'SEQ', title: '後の図' }],
    others: [{ id: 'CLASS-1', type: 'CLASS', title: '外した図' }],
  });

test('変更あり・削除済み・基準の後に追加を件数と一覧で示し、変更なしは分けて閉じる', async (t) => {
  const { box } = await open(t, view([four(), base('BASE-1')], { unreadable: 1, unsound: 1 }));
  const [first, second] = [...box.querySelectorAll('details.baseline')];
  assert.deepEqual([first.open, second.open], [true, false]);
  const head = first.querySelector('summary').textContent;
  assert.match(head, /BASE-2の合意.*比較の相手/);
  assert.match(head, /資料 4件/);
  assert.match(head, /変更あり 2件・削除済み 1件・確かめられない 1件・基準の後に追加 1件/);
  assert.match(second.querySelector('summary').textContent, /変更なし/);
  const text = (id) => first.querySelector('li[data-item="' + id + '"]').textContent;
  assert.match(
    text('SPEC-1'),
    /仕様書「SPEC-1の名前」 変更あり.*第3版 → 現在 第4版.*今の名前 改題/,
  );
  assert.match(text('DESIGN-1'), /削除済み.*本文なし/);
  assert.match(text('UML-1'), /確かめられない/);
  assert.match(text('SEQ-1'), /シーケンス図「後の図」 基準の後に追加/);
  assert.match(text('nonfunctional'), /非機能要件 変更あり/);
  const same = first.querySelector('li[data-item="FLOW-1"]').closest('details');
  assert.equal(same.open, false);
  assert.match(same.textContent, /^変更なし1件/);
  assert.match(first.textContent, /固定した時に選ばなかった資料.*クラス図「外した図」/);
  assert.match(box.textContent, /読めない基準の版の記録が1件/);
});

test('差と固定した本文を開き、消された本文では理由を示す', async (t) => {
  const { document, box, state, press } = await open(t, view([four()]));
  state.detail = {
    ...{ state: 'changed', no: 3, body: '<b>旧', partial: false },
    changes: [{ side: '旧', line: 1, text: '<b>旧' }],
  };
  const look = '仕様書「SPEC-1の名前」の差を見る';
  await press(look);
  assert.match(state.paths.at(-1), /projectId=A&id=BASE-2&item=SPEC-1$/);
  const li = box.querySelector('li[data-item="SPEC-1"]');
  assert.match(li.textContent, /固定した第3版から現在までの差.*旧 1行\s<b>旧/);
  assert.equal(li.querySelector('pre').textContent, '<b>旧');
  assert.equal(li.querySelector('b'), null);
  assert.ok(li.contains(document.activeElement));
  await press(look);
  assert.equal(li.querySelector('pre'), null);
  state.detail = { state: 'deleted', no: 1, body: null, erased: at, reason: 'user' };
  await press('設計書「DESIGN-1の名前」の固定した本文を見る');
  const gone = box.querySelector('li[data-item="DESIGN-1"]');
  assert.match(gone.textContent, /利用者が本文を消しました/);
  state.detail = { state: 'same', no: 1, body: null, erased: null, reason: null };
  await press('フロー図「FLOW-1の名前」の固定した本文を見る');
  assert.match(box.querySelector('li[data-item="FLOW-1"]').textContent, /本文を読めません/);
  // 開いている間に資料が変わっていれば、今の状態に直す。
  state.detail = { state: 'same', no: 1, body: '同じ' };
  await press('非機能要件の差を見る');
  const nonfunctional = box.querySelector('li[data-item=nonfunctional]');
  assert.match(nonfunctional.querySelector('.version-state').textContent, /変更なし/);
  assert.match(nonfunctional.textContent, /現在の内容と同じです/);
  state.detail = failure(409, '見つかりません。');
  await press('非機能要件の差を見る');
  await press('非機能要件の差を見る');
  assert.match(document.activeElement.textContent, /見つかりません/);
});

test('理由を書いて解除し、解除した版は比べずに記録を残す', async (t) => {
  const { document, box, state, press, submit } = await open(t, view([base('BASE-1')]));
  await press('「BASE-1の合意」を解除');
  const reason = box.querySelector('textarea');
  assert.equal(document.activeElement, reason);
  await submit();
  assert.match(document.activeElement.textContent, /理由を入力してください/);
  assert.equal(state.sent.length, 0);
  reason.value = '作り直す';
  state.post = () => failure(409, 'すでに解除されています。');
  await submit();
  assert.match(document.activeElement.textContent, /すでに解除/);
  assert.equal(box.querySelector('textarea').value, '作り直す');
  const released = { at, name: null, reason: '<i>作り直す' };
  state.post = () =>
    view(
      [
        base('BASE-1', {
          released,
          items: [item('SPEC-1', null)],
          nonfunctional: { state: null, no: 1, kept: true },
        }),
      ],
      { done: 'BASE-1' },
    );
  await submit();
  assert.deepEqual(state.sent.at(-1), {
    ...{ projectId: 'A', action: 'release', id: 'BASE-1', reason: '作り直す' },
  });
  const entry = box.querySelector('details.baseline');
  assert.match(document.activeElement.textContent, /解除しました/);
  assert.ok(entry.open && entry.contains(document.activeElement));
  assert.match(entry.textContent, /解除済み/);
  assert.match(entry.textContent, /名前なし.*<i>作り直す/);
  assert.equal(entry.querySelector('i'), null);
  assert.equal(box.querySelector('[aria-label="「BASE-1の合意」を解除"]'), null);
  state.detail = { state: null, no: 1, body: '固定した内容' };
  await press('仕様書「SPEC-1の名前」の固定した本文を見る');
  assert.match(entry.textContent, /固定した内容/);
});

test('削除した資料の本文は、使い道と残り得る場所を示して確かめてから消す', async (t) => {
  const row = base('BASE-1', { items: [item('DESIGN-1', 'deleted')] });
  const { document, box, state, press } = await open(t, view([row]));
  const uses = [{ name: '工程の判定', sure: true }];
  const erase = { baselines: ['甲', '乙'], uses, same: false, unclear: 2, confirmation: 'c1' };
  state.detail = { state: 'deleted', no: 1, body: '値', erase };
  await press('設計書「DESIGN-1の名前」の固定した本文を見る');
  await press('設計書「DESIGN-1の名前」の固定した本文を消す');
  const li = () => box.querySelector('li[data-item="DESIGN-1"]');
  assert.match(li().textContent, /「甲」、「乙」で固定した本文です.*工程の判定に使った版です/);
  assert.match(li().textContent, /発行元で無効に/);
  assert.match(li().textContent, /読めない基準の版の記録が、ほかに2件/);
  assert.doesNotMatch(li().textContent, /先に.*入力を直して/);
  assert.equal(state.sent.length, 0);
  state.post = () => view([row], { done: 'BASE-1' });
  await press('本文を消す');
  assert.deepEqual(state.sent[0], {
    ...{ projectId: 'A', action: 'erase', id: 'BASE-1', item: 'DESIGN-1' },
    ...{ confirmation: 'c1', approved: true },
  });
  assert.ok(li().contains(document.activeElement));
  assert.match(document.activeElement.textContent, /本文を消しました/);
  assert.match(li().querySelector('strong').parentNode.textContent, /本文なし/);
});

test('読み込みに失敗したら理由と、やり直すボタンを示す', async (t) => {
  const { box, state, press } = await open(t, failure(409, '使用中です。'));
  assert.match(box.textContent, /使用中です/);
  state.data = view([base('BASE-1')]);
  await press('一覧を読み込み直す');
  assert.equal(box.querySelectorAll('details.baseline').length, 1);
});

test('資料がなければ作る操作を止め、件数が多ければ分けて示す', async (t) => {
  const empty = view();
  empty.materials.rows = [];
  const { button, box, state, press } = await open(t, empty);
  assert.equal(button(make).disabled, true);
  assert.match(box.textContent, /資料がまだありません/);
  state.data = view(Array.from({ length: 25 }, (_, i) => base('BASE-' + i)));
  await press('一覧を読み込み直す');
  assert.equal(box.querySelectorAll('details.baseline').length, 20);
  await press('続きを表示（残り 5件）');
  assert.equal(box.querySelectorAll('details.baseline').length, 25);
});

function write(document, node, value) {
  node.value = value;
  node.dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
}

test('書きかけの解除の理由と作る入力は、読み込み直しと別の操作の後も残す', async (t) => {
  const rows = [base('BASE-2', { current: true }), base('BASE-1')];
  const { document, box, state, press, button } = await open(t, view(rows));
  const reasons = () => [...box.querySelectorAll('textarea')].map((node) => node.value);
  await press('「BASE-2の合意」を解除');
  write(document, box.querySelector('textarea'), '理由の二');
  await press('「BASE-1の合意」を解除');
  write(document, box.querySelectorAll('textarea')[1], '理由の一');
  state.post = () => failure(409, '表示した後に変わりました。');
  box.querySelector('textarea').closest('form').requestSubmit();
  await settle();
  box.querySelector('[data-reload]').click();
  await settle();
  assert.deepEqual(reasons(), ['理由の二', '理由の一']);
  await press(make);
  assert.deepEqual(reasons(), ['理由の二', '理由の一']);
  // 名前を空にしたことも、書きかけとして残す。
  write(document, box.querySelector('input'), '');
  box.querySelector('input[value="UML-1"]').click();
  state.post = () =>
    view([{ ...rows[0], released: { at, name: null, reason: '理由の二' } }, rows[1]], {
      done: 'BASE-2',
    });
  box.querySelector('textarea').closest('form').requestSubmit();
  await settle();
  assert.match(document.activeElement.textContent, /解除しました/);
  assert.deepEqual(reasons(), ['理由の一']);
  assert.equal(box.querySelector('input').value, '');
  assert.equal(box.querySelector('input[value="UML-1"]').checked, false);
  // やめたときだけ、書きかけを捨てる。
  box.querySelector('textarea').closest('form').querySelector('button[type=button]').click();
  assert.equal(document.activeElement, button('「BASE-1の合意」を解除'));
  await press('やめる');
  await press('「BASE-1の合意」を解除');
  assert.deepEqual(reasons(), ['']);
});

test('続きにある基準の版の書きかけも、読み込み直した後に見える', async (t) => {
  const rows = Array.from({ length: 25 }, (_, i) => base('BASE-' + i));
  const { document, box, press } = await open(t, view(rows));
  await press('続きを表示（残り 5件）');
  await press('「BASE-24の合意」を解除');
  write(document, box.querySelector('textarea'), '奥の理由');
  await press(make);
  assert.equal(box.querySelector('textarea')?.value, '奥の理由');
  assert.ok(box.querySelector('textarea').closest('details').open);
});

test('非機能要件の本文を消す前に、今の入力とほかの基準の版に残ることを案内する', async (t) => {
  const row = base('BASE-1', { nonfunctional: { state: 'changed', no: 1, kept: true } });
  const { document, box, state, press } = await open(t, view([row]));
  const erase = { baselines: ['甲'], uses: [], same: true, unclear: 0, confirmation: 'c1' };
  const li = () => box.querySelector('li[data-item=nonfunctional]');
  state.detail = { state: 'changed', no: 1, body: '値', erase };
  await press('非機能要件の差を見る');
  await press('非機能要件の固定した本文を消す');
  assert.match(li().textContent, /今の非機能要件の入力と、ほかの基準の版で固定した非機能要件/);
  assert.match(li().textContent, /先に非機能要件の入力を直して/);
  assert.match(li().textContent, /今の入力は、この本文と同じです/);
  assert.equal(li().querySelector('a').getAttribute('href'), '/design?view=nonfunctional#sample');
  assert.doesNotMatch(li().textContent, /ほかに\d+件/);
  await press('やめる');
  await press('非機能要件の差を見る');
  state.detail.erase = { ...erase, same: false };
  await press('非機能要件の差を見る');
  await press('非機能要件の固定した本文を消す');
  assert.doesNotMatch(li().textContent, /今の入力は、この本文と同じです/);
  state.post = () => view([row], { done: 'BASE-1' });
  await press('本文を消す');
  assert.match(
    document.activeElement.textContent,
    /固定した本文を消しました.*今の非機能要件の入力と、ほかの基準の版/,
  );
});

test('一部を読めない記録は、開かなくても件数と、版を自動で消していないことを示す', async (t) => {
  const row = base('BASE-1', {
    damaged: true,
    added: [{ id: 'SEQ-1', type: 'SEQ', title: '図' }],
  });
  const { box } = await open(t, view([row], { unsound: 1 }));
  const notice = box.querySelector('p.attention');
  assert.equal(notice.closest('details'), null);
  assert.match(
    notice.textContent,
    /^基準の版の記録のうち1件は、どの資料の版を使ったかを読めません。必要な版を失わないよう、この案件の古い版を自動で消していません。$/,
  );
  const summary = box.querySelector('details.baseline > summary').textContent;
  assert.match(summary, /一部を読めない/);
  // 固定した資料の行が欠けたのかもしれないため、後からの追加と言い切らない。
  assert.match(summary, /固定したか分からない 1件/);
  assert.doesNotMatch(box.textContent, /基準の後に追加/);
  assert.equal(box.querySelector('li[data-item="SEQ-1"] button'), null);
});

test('工程確認から移ると、閉じた記録があっても必要な資料を開き、対象の行へ移る', async (t) => {
  const row = (id) => ({
    ...{ id, phase: 'design', title: id + 'の名前', documentId: null, revision: 'r' },
    ...{ state: '確認済み', reason: '登録済み' },
  });
  const data = view();
  data.required.rows = [row('NEED-1'), row('NEED-2')];
  for (const [id, label] of [
    ['NEED-2', '「NEED-2の名前」を直す'],
    ['NEED-gone', null],
    ['', null],
  ]) {
    const url = 'http://localhost/design?view=baselines&required=' + id;
    const { saveFold } = await import(new URL('shared/fold.js', root));
    saveFold('design-required-materials', false);
    const { document, box } = await open(t, data, { url });
    assert.ok(box.querySelector('#required-materials').open, id);
    const active = document.activeElement;
    if (label) assert.equal(active.getAttribute('aria-label'), label);
    else assert.equal(active.localName, 'summary');
  }
  const { box } = await open(t, data);
  assert.equal(box.querySelector('#required-materials').open, false);
});

test('固定した後に変わった仕様書に、理由になる変更要求か、記録がないことを示す', async (t) => {
  const changed = (id, reasons) => item(id, 'changed', { nowNo: 2, reasons });
  const found = { id: 'CR-a', number: 2, title: '期限', status: 'adopted' };
  const reasons = (requests, rest, unclear = false) => ({ requests, rest, unclear });
  const items = [
    changed('SPEC-1', reasons([found, { ...found, id: 'CR-b', number: 3 }], false)),
    changed('SPEC-2', reasons([found], true)),
    changed('SPEC-3', reasons([], true)),
    changed('SPEC-4', reasons([], true, true)),
    changed('SPEC-5'),
    changed(
      'SPEC-6',
      reasons(
        ['open', 'rejected', 'held'].map((status, i) => ({ ...found, number: 7 + i, status })),
        false,
      ),
    ),
  ];
  const { box } = await open(t, view([base('BASE-1', { items, current: true })]));
  const line = (n) => box.querySelector('li[data-item="SPEC-' + n + '"]');
  assert.match(line(1).textContent, /変更要求 CR-2、CR-3/);
  assert.doesNotMatch(line(1).textContent, /理由の記録/);
  const url = new URL(line(1).querySelector('a').href);
  assert.deepEqual([url.pathname, url.searchParams.get('request')], ['/ledger', 'CR-a']);
  assert.match(line(2).textContent, /CR-2\sほかに理由の記録がない変更あり/);
  assert.match(line(3).textContent, /理由の記録なし/);
  assert.match(line(4).textContent, /読めないため、理由をすべては示せません/);
  assert.doesNotMatch(line(5).textContent, /理由|変更要求/);
  assert.match(
    line(6).textContent,
    /CR-7（今の採否は未決）、CR-8（今の採否は不採用）、CR-9（今の採否は保留）/,
  );
});

test('要件の一覧は、残した基準の版だけで比べ、以前の版では比べていないと示す', async (t) => {
  const requirements = (state) => ({ state, no: null, kept: true });
  const bases = [
    base('BASE-4', { requirements: requirements('changed'), withoutRequirements: false, current: true }),
    base('BASE-3', { requirements: null, withoutRequirements: false }),
    // 要件を使っていない案件では、何も足さない。
    base('BASE-2', { requirements: requirements('same'), withoutRequirements: true }),
    base('BASE-1', { requirements: null, withoutRequirements: true }),
  ];
  const { box, state, press } = await open(t, view(bases));
  const text = [...box.querySelectorAll('.baseline')].map((node) => node.textContent);
  assert.match(text[0], /変更あり 1件.*要件の一覧/);
  assert.match(text[1], /変更なし.*要件の一覧を残す前に作りました。要件の変更は比べていません/);
  for (const other of text.slice(2)) assert.doesNotMatch(other, /要件の/);
  state.detail = {
    ...{ state: 'same', no: null, body: 'R-1　確定', changes: null },
    erase: { baselines: ['合意'], uses: [], same: true, unclear: 0, confirmation: 'c' },
  };
  await press('要件の一覧の差を見る');
  assert.match(state.paths.at(-1), /id=BASE-4&item=requirements/);
  await press('要件の一覧の固定した本文を消す');
  const question = box.querySelector('.version-question');
  assert.match(question.textContent, /先に仕様書の本文を直し、要件の一覧でその要件を取り下げて「文を消す」/);
  assert.match(question.querySelector('a').href, /view=requirements#sample/);
  state.post = () => view(bases);
  await press('本文を消す');
  assert.equal(state.sent[0].item, 'requirements');
  assert.match(box.textContent, /固定した本文を消しました。同じ文は、仕様書、要件の一覧の記録/);
});
