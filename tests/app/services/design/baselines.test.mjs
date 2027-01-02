import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixedDigest, soundBaseline } from '../../../../app/core/baselines.mjs';
import { textVersion } from '../../../../app/core/version.mjs';
import { findSecrets } from '../../../../app/services/projects/backup.mjs';
import { editRequirements, overview as listRequirements } from '../../../../app/services/design/requirements.mjs';
import { editNonfunctional } from '../../../../app/services/design/nonfunctional.mjs';
import {
  compareFixed,
  createBaseline,
  fixedItem,
  nonfunctionalText,
  overview,
  reasonLimit,
  releaseBaseline,
  titleLimit,
} from '../../../../app/services/design/baselines.mjs';

const doc = (id, title, content) => ({ id, type: id.split('-')[0], title, content });
function sample() {
  const project = {
    id: 'P',
    name: '合成案件',
    records: [],
    links: [],
    documents: [doc('SPEC-1', '受付', 'A'), doc('DESIGN-1', '画面', 'B')],
    umlDiagrams: [
      { id: 'UML-1', kind: 'class', title: '', content: 'classDiagram' },
      { id: 'UML-2', kind: 'class', title: '空の図', content: ' \n' },
    ],
  };
  const db = { displayName: ' 田中 ', projects: [project] };
  const kept = [];
  const find = () => undefined;
  const view = () => overview(db, project, find);
  const create = (title, input = {}) => {
    const { materials } = view();
    const ids = materials.rows.filter((row) => row.readable).map((row) => row.id);
    return createBaseline(
      db,
      project,
      { title, revision: materials.revision, ids, ...input },
      (...args) => kept.push(args),
    );
  };
  return { project, db, kept, view, create };
}
const states = (row) => Object.fromEntries(row.items.map((item) => [item.id, item.state]));

test('資料と非機能要件に名前を付けて固定し、4種類の差を示す', () => {
  const { project, kept, view, create } = sample();
  // 本文のない図は「未登録」の扱いなので、対象に出さない。
  assert.deepEqual(
    view().materials.rows.map((row) => row.id),
    ['SPEC-1', 'DESIGN-1', 'UML-1'],
  );
  assert.deepEqual([view().baselines, view().signer, view().unreadable], [[], '田中', 0]);
  const made = create(' 要件定義 ');
  assert.match(made.id, /^BASE-[0-9a-f-]{36}$/);
  assert.deepEqual([made.title, made.name, made.otherIds], ['要件定義', '田中', []]);
  assert.ok(Date.parse(made.at));
  assert.deepEqual(made.items[0], { id: 'SPEC-1', title: '受付', version: textVersion('A') });
  assert.equal(soundBaseline(made), true);
  assert.deepEqual(kept[0][0], ['SPEC-1', 'DESIGN-1', 'UML-1']);
  assert.equal(kept[0][1][0].content, nonfunctionalText(project));
  assert.equal(JSON.stringify(project.baselines).includes('classDiagram'), false);

  const [first] = view().baselines;
  assert.deepEqual(states(first), { 'SPEC-1': 'same', 'DESIGN-1': 'same', 'UML-1': 'same' });
  assert.deepEqual([first.added, first.current], [[], true]);
  assert.equal(first.nonfunctional.state, 'same');

  project.documents[0] = doc('SPEC-1', '受付の改訂', 'A2');
  project.documents[1] = doc('FLOW-1', '流れ', 'C');
  project.umlDiagrams[1].content = 'classDiagram\n class A';
  const [next] = view().baselines;
  assert.deepEqual(states(next), { 'SPEC-1': 'changed', 'DESIGN-1': 'deleted', 'UML-1': 'same' });
  assert.deepEqual([next.items[0].title, next.items[0].renamed], ['受付', '受付の改訂']);
  assert.deepEqual(
    next.added.map((row) => row.id),
    ['FLOW-1', 'UML-2'],
  );
});

test('名前や行末の空白だけの違いは変更とせず、選ばなかった資料を後からの追加と示さない', () => {
  const { project, view, create } = sample();
  create('一部', { ids: ['SPEC-1'] });
  project.documents[0] = doc('SPEC-1', '改題', 'A  \r\n\n');
  const [row] = view().baselines;
  assert.deepEqual([row.items[0].state, row.items[0].renamed], ['same', '改題']);
  assert.deepEqual(row.added, []);
  assert.deepEqual(
    row.others.map((item) => item.id),
    ['DESIGN-1', 'UML-1'],
  );
});

test('非機能要件は画面に出る内容だけで比べる', () => {
  const { project, view, create } = sample();
  const save = (item) =>
    editNonfunctional(project, {
      revision: project.nonfunctional?.revision ?? null,
      items: { security: item },
    });
  save({ decision: 'needed', target: '管理者だけ' });
  create('要件定義');
  assert.match(nonfunctionalText(project), /セキュリティ\s必要\n目標値\n管理者だけ/);
  assert.match(nonfunctionalText(project), /可用性\s未入力/);
  const state = () => view().baselines[0].nonfunctional.state;
  save({ decision: 'needed', target: '管理者だけ \n', reason: '隠れた下書き' });
  assert.equal(state(), 'same');
  save({ decision: 'needed', target: '全員' });
  assert.equal(state(), 'changed');
});

test('表示した後に資料・名前・非機能要件が変わっていれば固定しない', () => {
  const changes = [
    (p) => (p.documents[0].content = 'A2'),
    (p) => (p.documents[1].title = '別名'),
    (p) => p.documents.push(doc('SEQ-1', '順序', 'S')),
    (p) => p.documents.pop(),
    (p) => (p.nonfunctional = { revision: 'r', items: { security: { decision: 'undecided' } } }),
  ];
  for (const change of changes) {
    const { project, kept, view, create } = sample();
    const { revision } = view().materials;
    change(project);
    assert.throws(() => create('要件定義', { revision }), /表示した後に資料.*変わりました/);
    assert.equal(project.baselines, undefined);
    assert.equal(kept.length, 0);
  }
  // 空白だけの違いは、同じ内容として固定できる。
  const { project, view, create } = sample();
  const { revision } = view().materials;
  project.documents[0].content = 'A \n';
  create('要件定義', { revision });
});

test('名前と資料の選び方を確かめ、読めない資料は選ばせない', () => {
  const { project, view, create } = sample();
  for (const title of [undefined, 3, '', '  ', 'x'.repeat(titleLimit + 1), 'a\nb', '\ud800'])
    assert.throws(() => create(title), /名前は100文字以内の1行/);
  for (const ids of [undefined, 'SPEC-1', [], ['SPEC-9'], ['SPEC-1', 'SPEC-1'], ['UML-2'], [null]])
    assert.throws(() => create('要件定義', { ids }), /固定する資料/);
  delete project.documents[1].content;
  assert.equal(view().materials.rows[1].readable, false);
  assert.throws(() => create('要件定義', { ids: ['DESIGN-1'] }), /固定する資料/);
  // 固定しなかった理由が読めないことでも、後からの追加とは示さない。
  create('要件定義');
  assert.deepEqual(view().baselines[0].added, []);
});

test('解除は理由を残し、比較の相手を解除していない最新のものにする', () => {
  const { project, db, view, create } = sample();
  const [a, b] = ['一', '二'].map((title) => create(title));
  const current = () =>
    view()
      .baselines.filter((row) => row.current)
      .map((row) => row.title);
  assert.deepEqual(
    view().baselines.map((row) => row.title),
    ['二', '一'],
  );
  assert.deepEqual(current(), ['二']);
  const release = (id, reason) => releaseBaseline(db, project, { id, reason });
  for (const reason of [undefined, '', ' \n', 'x'.repeat(reasonLimit + 1), '\ud800'])
    assert.throws(() => release(b.id, reason), /解除する理由/);
  assert.throws(() => release('BASE-x', '理由'), /見つかりません/);
  delete db.displayName;
  release(b.id, ' 作り直す ');
  const [row] = view().baselines;
  assert.deepEqual([row.released.reason, row.released.name], ['作り直す', null]);
  assert.ok(Date.parse(row.released.at));
  assert.equal(row.name, '田中', '固定した人の名前は変えない');
  // 解除した基準の版は比べないが、固定した一覧は残す。
  assert.deepEqual(states(row), { 'SPEC-1': null, 'DESIGN-1': null, 'UML-1': null });
  assert.deepEqual([row.added, row.nonfunctional.state], [[], null]);
  assert.equal(soundBaseline(project.baselines[1]), true);
  assert.deepEqual(current(), ['一']);
  assert.throws(() => release(b.id, '再度'), /すでに解除/);
  release(a.id, '不要');
  assert.deepEqual(current(), []);
});

test('壊れた記録でも一覧を止めず、残したまま新しく固定できる', () => {
  for (const broken of [null, 'x', {}, [null], ['x'], [{ title: 3 }]]) {
    const { project, view, create } = sample();
    project.baselines = broken;
    assert.equal(view().baselines.length, 0);
    assert.equal(view().unreadable, 1);
    create('要件定義');
    assert.equal(view().baselines.length, 1);
    assert.equal(view().unreadable, 1, '読めない記録を捨てない');
  }
  const { project, view, create } = sample();
  create('要件定義');
  project.baselines[0].items[0].version = 'zz';
  project.baselines[0].items.push(null);
  const [row] = view().baselines;
  assert.equal(row.damaged, true);
  assert.deepEqual(states(row), { 'SPEC-1': 'unknown', 'DESIGN-1': 'same', 'UML-1': 'same' });
  Object.assign(project.baselines[0], { texts: null, otherIds: 3, at: 4, name: 5 });
  assert.equal(view().baselines[0].nonfunctional.state, 'unknown');
  project.umlDiagrams = 'x';
  assert.equal(view().baselines[0].items[2].state, 'unknown', '欄が読めない図を削除と示さない');
  assert.deepEqual(states(view().baselines[0])['DESIGN-1'], 'same');
});

test('控えの検査で、アプリが付けた ID と照合値を認証情報と数えない', () => {
  const { db, create } = sample();
  create('要件定義', { ids: ['SPEC-1'] });
  assert.deepEqual(findSecrets(db, []).rows, []);
});

test('版を読めない記録の件数を、読めない記録と一部だけ読めない記録の両方で数える', () => {
  const { project, view, create } = sample();
  assert.equal(view().unsound, 0);
  create('一');
  create('二');
  assert.equal(view().unsound, 0);
  project.baselines[0].fixed = 'x';
  project.baselines.push(null);
  assert.deepEqual([view().unreadable, view().unsound], [1, 2]);
});

test('本文を消す前に、今の入力と同じかと、使い道を確かめられない基準の版の件数を示す', () => {
  const { project, view, create } = sample();
  const first = create('一');
  const erase = (item) => compareFixed(fixedItem(project, first.id, item), { body: 'x' }, []).erase;
  assert.deepEqual([erase('nonfunctional').same, erase('nonfunctional').unclear], [true, 0]);
  const { confirmation } = erase('nonfunctional');
  create('二');
  Object.assign(project.baselines[1], { items: [], texts: null });
  project.baselines.push('読めない');
  assert.equal(erase('nonfunctional').unclear, 2);
  assert.notEqual(erase('nonfunctional').confirmation, confirmation);
  editNonfunctional(project, {
    revision: null,
    items: { security: { decision: 'needed', target: '管理者だけ' } },
  });
  assert.equal(erase('nonfunctional').same, false);
  // 名前を示せる基準の版は、一部が壊れていても数えない。
  project.baselines = [{ ...first, fixed: 'x' }];
  assert.deepEqual([erase('nonfunctional').baselines, erase('nonfunctional').unclear], [['一'], 0]);
  // 解除した後も、今の入力と同じなら示す。
  project.nonfunctional = undefined;
  assert.equal(erase('nonfunctional').same, true);
  releaseBaseline({}, project, { id: first.id, reason: '不要' });
  assert.equal(erase('nonfunctional').same, true);
  assert.equal(view().baselines.length, 1);
  project.documents.shift();
  assert.equal(erase('SPEC-1').same, false);
});

const confirmAll = (db, project) => {
  const { candidates, shown } = listRequirements(db, project, 'SPEC-1');
  const confirm = candidates.map(({ key }) => key);
  editRequirements(db, project, { action: 'confirm', specId: 'SPEC-1', shown, confirm, exclude: [] });
};
test('固定した時の要件の一覧を残し、後の変更と比べる', () => {
  const { project, db, kept, view, create } = sample();
  project.documents[0].content = '- 登録\n- 検索\n';
  // 確定していない案件では、行を出さない。
  create('確定前');
  assert.deepEqual([view().baselines[0].withoutRequirements, view().baselines[0].requirements.state], [true, 'same']);
  const old = view().materials.revision;
  confirmAll(db, project);
  assert.throws(() => create('表示後の変更', { revision: old }), /要件の一覧のどれかが変わりました/);
  const row = (title) => view().baselines.find((item) => item.title === title);
  assert.deepEqual([row('確定前').withoutRequirements, row('確定前').requirements.state], [false, 'changed']);
  const made = create('合意');
  const text = kept.at(-1)[1].find(({ item }) => item === 'REQUIREMENTS').content;
  assert.match(text, /^仕様書「受付」（SPEC-1）\n\nR-1\u3000確定\n {2}登録\n {2}ID\u3000REQ-[^\n]+\n {2}設計書\u3000なし/);
  assert.equal(made.texts.requirements.version, textVersion(text));
  assert.doesNotMatch(JSON.stringify(project.baselines), /登録/, '要件の文は案件の記録に写さない');
  assert.deepEqual([row('合意').requirements.state, row('合意').withoutRequirements], ['same', false]);
  const { shown, confirmed } = listRequirements(db, project, 'SPEC-1');
  editRequirements(db, project, { action: 'withdraw', specId: 'SPEC-1', shown, id: confirmed[0].id });
  assert.equal(row('合意').requirements.state, 'changed');
  const fixed = fixedItem(project, made.id, 'requirements');
  assert.deepEqual([fixed.item, fixed.state, fixed.same], ['REQUIREMENTS', 'changed', false]);
  const compared = compareFixed(fixed, { no: 1, body: text }, []);
  assert.ok(compared.changes.some((line) => /取り下げ/.test(line.text)));
  assert.deepEqual(compared.erase.baselines, ['合意']);
});

test('要件の一覧を残す前に固定した基準の版は、そのまま開け、変更と示さない', () => {
  const { project, db, view, create } = sample();
  const made = create('以前の版');
  // 要件の一覧を残す前のアプリの記録。
  delete made.texts.requirements;
  made.fixed = fixedDigest(made);
  assert.equal(soundBaseline(made), true);
  const row = () => view().baselines[0];
  assert.deepEqual([row().requirements, row().withoutRequirements, row().damaged], [null, true, false]);
  confirmAll(db, project);
  assert.deepEqual([row().requirements, row().withoutRequirements], [null, false]);
  assert.equal(row().nonfunctional.state, 'same');
  assert.throws(() => fixedItem(project, made.id, 'requirements'), /残っていません/);
  releaseBaseline(db, project, { id: made.id, reason: '作り直す' });
  assert.equal(row().requirements, null);
});
