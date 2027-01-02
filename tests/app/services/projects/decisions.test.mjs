import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  addDecision,
  decisionLimits,
  decisionView,
  eraseDecision,
} from '../../../../app/services/projects/decisions.mjs';

function sample(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T00:00:00.000Z') });
  const request = { id: 'CR-1', number: 1, title: '期限の変更', history: [], edits: [] };
  const project = {
    ...{ id: 'P', name: '合成案件', records: [], links: [] },
    documents: [
      { id: 'SPEC-1', type: 'SPEC', title: '貸出', content: '7日' },
      { id: 'DESIGN-1', type: 'DESIGN', title: '画面', content: '一覧' },
    ],
    umlDiagrams: [{ id: 'UML-1', kind: 'class', title: '構造', content: 'classDiagram' }],
    changeRequests: [request],
  };
  const db = { displayName: '田中', projects: [project] };
  const view = () => decisionView(db, project);
  const row = (id) => view().decisions.find((item) => item.id === id);
  const run = (action, input) => {
    t.mock.timers.tick(1000);
    return action(db, project, input);
  };
  const add = (more) =>
    run(addDecision, { key: randomUUID(), date: '2026-12-31', content: '紙をやめる', ...more });
  const replace = (id, more) => add({ replaces: id, revision: row(id).revision, ...more });
  const erase = (id, more) =>
    run(eraseDecision, { id, revision: row(id).revision, approved: true, ...more });
  return { db, project, view, row, run, add, replace, erase };
}

test('決めたことと日付だけで残せ、番号を使い回さず、長さ・日付・リンク先を確かめる', (t) => {
  const { db, project, view, add } = sample(t);
  assert.deepEqual([view().decisions, view().unreadable], [[], 0]);
  const made = add({ content: ' 一\r\n二\n' });
  assert.match(made.id, /^DECISION-[0-9a-f-]{36}$/);
  assert.deepEqual(
    [made.number, made.content, made.date, made.name, made.at, made.links, made.replaces],
    [1, '一\n二', '2026-12-31', '田中', '2027-01-01T00:00:01.000Z', [], null],
  );
  for (const bad of [
    { content: ' \n' },
    { content: 1 },
    { content: 'x'.repeat(decisionLimits.content + 1) },
    { reason: '\ud800' },
    { options: 'x'.repeat(decisionLimits.options + 1) },
    { date: '2026-02-30' },
    { date: undefined },
    { date: '12/31' },
    { linkIds: 'SPEC-1' },
    { linkIds: ['SPEC-1', 'SPEC-1'] },
    { linkIds: ['SPEC-x'] },
    { linkIds: [null] },
    { key: 'x' },
    { replaces: 'DECISION-x' },
  ])
    assert.throws(() => add(bad), undefined, JSON.stringify(bad).slice(0, 80));
  assert.equal(project.decisions.length, 1);
  delete db.displayName;
  project.decisions.push({ id: 'DECISION-x', number: 7 });
  const next = add();
  assert.deepEqual([next.number, next.name], [8, null]);
  assert.deepEqual([view().decisions.map((item) => item.number), view().unreadable], [[8, 1], 1]);
});

test('決定を変えると前の決定をそのまま残し、両方から置き換えが分かる', (t) => {
  const { project, row, add, replace } = sample(t);
  const first = add({ reason: '手間', options: '紙も残す', linkIds: ['SPEC-1'] });
  const saved = JSON.stringify(project.decisions[0]);
  assert.throws(
    () =>
      replace(first.id, {
        ...{ date: first.date, reason: '手間', options: '紙も残す', linkIds: ['SPEC-1'] },
      }),
    /変えた内容がありません/,
  );
  const second = replace(first.id, { content: '紙も残す' });
  assert.equal(JSON.stringify(project.decisions[0]), saved);
  const { number, id } = second;
  assert.deepEqual(row(first.id).replacedBy, { id, number });
  assert.deepEqual(row(id).replaces, { id: first.id, number: 1 });
  assert.equal(row(id).replacedBy, null);
  // 別の画面で先に置き換わった決定は、もう一度置き換えない。
  assert.throws(
    () => replace(first.id, { content: '別の案' }),
    /すでに D-2 に置き換わって.*「最新の内容を読み込む」/,
  );
  assert.equal(project.decisions.length, 2);
  // 置き換えた側を読めなくなっても、前の決定を今の決定に見せない。
  project.decisions[1].date = 1;
  assert.deepEqual(row(first.id).replacedBy, { id, number: 2 });
  assert.throws(() => replace(first.id, { content: '別の案' }), /置き換わって/);
});

test('応答が届かずに送り直しても1件のままで、内容が違えば上書きしない', (t) => {
  const { project, add, row, replace } = sample(t);
  const key = randomUUID();
  const first = add({ linkIds: ['DESIGN-1', 'CR-1'] });
  const input = { key, replaces: first.id, revision: row(first.id).revision, linkIds: ['SPEC-1'] };
  const made = add(input);
  replace(made.id, { content: '次' });
  project.documents.shift();
  assert.equal(add(input).id, made.id, 'リンク先の削除や、後の置き換えの後でも同じ記録を返す');
  assert.throws(() => add({ ...input, content: '別' }), /すでに記録されています/);
  assert.equal(project.decisions.length, 3);
});

test('リンク先の今の名前と状態を示し、削除されても決定と当時の名前を残す', (t) => {
  const { project, row, view, add, replace } = sample(t);
  const links = ['SPEC-1', 'UML-1', 'CR-1'];
  const { id } = add({ linkIds: links });
  assert.deepEqual(row(id).linkIds, links);
  assert.deepEqual(
    row(id).links.map(({ type, title, state, changed }) => [type, title, state, changed]),
    [
      ['SPEC', '貸出', 'now', false],
      ['UML', '構造', 'now', false],
      ['CR', '期限の変更', 'now', false],
    ],
  );
  assert.deepEqual([row(id).links[1].kind, row(id).links[2].status], ['class', 'open']);
  const [spec] = project.documents;
  spec.content = '7日 \n';
  spec.title = '備品貸出';
  assert.deepEqual([row(id).links[0].title, row(id).links[0].changed], ['備品貸出', false]);
  spec.content = '14日';
  assert.equal(row(id).links[0].changed, true);
  project.documents.shift();
  const gone = row(id).links[0];
  assert.deepEqual([gone.title, gone.state, gone.changed], ['貸出', 'deleted', false]);
  // 削除した資料へのリンクを持つ決定も変えられ、新しい決定では選べない。
  const next = replace(id, { content: '次', linkIds: links });
  assert.equal(row(next.id).links[0].title, '貸出');
  assert.throws(() => add({ linkIds: ['SPEC-1'] }), /リンク先が見つかりません/);
  // 一覧の一部を読めないときは、削除されたとは言い切らない。
  project.documents.push(null);
  project.changeRequests = [null];
  assert.deepEqual(
    row(id).links.map((link) => link.state),
    ['unknown', 'now', 'unknown'],
  );
  // 後のアプリが足した種類のリンクも、削除されたとは言い切らず、変えた後にも引き継ぐ。
  project.documents.pop();
  project.decisions.at(-1).links.push({ id: 'ISSUE-1', title: '課題', later: 1 });
  const { linkIds } = row(next.id);
  assert.equal(row(next.id).links.at(-1).state, 'unknown');
  const kept = replace(next.id, { content: 'その次', linkIds });
  assert.deepEqual(kept.links.at(-1), { id: 'ISSUE-1', title: '課題', later: 1 });
  assert.equal(row(kept.id).links[0].state, 'deleted');
  assert.deepEqual(
    [view().materials.map((item) => item.id), view().requests],
    [['DESIGN-1', 'UML-1'], []],
  );
});

test('誤って書いた文とリンク先の名前の写しを消し、番号・日付・置き換えの関係を残す', (t) => {
  const { project, row, add, replace, erase } = sample(t);
  project.documents[0].title = '秘密の名前';
  const first = add({ content: '秘密', reason: '秘密', options: '秘密', linkIds: ['SPEC-1'] });
  project.documents[0].title = '貸出';
  const second = replace(first.id, { content: '直した' });
  for (const bad of [{ approved: 1 }, { revision: 'x' }, { id: 'x' }])
    assert.throws(() => erase(first.id, bad));
  const { revision } = row(first.id);
  erase(first.id);
  assert.doesNotMatch(JSON.stringify(project), /秘密/);
  const after = row(first.id);
  assert.deepEqual([after.content, after.date, after.number], ['', '2026-12-31', 1]);
  assert.ok(after.erased);
  assert.equal(after.replacedBy.id, second.id);
  assert.equal(after.links[0].title, '貸出');
  assert.throws(() => erase(first.id, { revision }), /表示した後に/);
  assert.throws(() => erase(first.id), /すでに消して/);
});

test('文を消した後の決定も変えられるが、消す前の表示からは変えさせない', (t) => {
  const { row, add, replace, erase } = sample(t);
  const { id } = add({ content: '秘密' });
  const { revision } = row(id);
  erase(id);
  assert.throws(() => replace(id, { revision, content: '秘密ではない' }), /表示した後に/);
  const next = replace(id, { content: '直した' });
  assert.equal(row(id).replacedBy.id, next.id);
});

test('壊れた記録は消さずに件数を示し、残りと新しい記録は続けて使える', (t) => {
  const { project, view, add } = sample(t);
  for (const value of [null, 'x', { id: 'DECISION-1' }]) {
    project.decisions = value;
    assert.deepEqual([view().decisions, view().unreadable], [[], 1]);
    add();
    assert.deepEqual(project.decisions[0], value);
    assert.equal(view().decisions.length, 1);
  }
  const [, good] = project.decisions;
  for (const broken of [
    { ...good, content: null },
    { ...good, links: [{ id: 1 }] },
    { ...good, number: '1' },
    { ...good, replaces: 1 },
  ]) {
    project.decisions = [broken];
    assert.equal(view().unreadable, 1, JSON.stringify(broken));
  }
});

test('決定が500件あっても、資料の照合値は1件につき1度だけ計算する', (t) => {
  const { project, view, add, row } = sample(t);
  let last;
  for (let i = 0; i < 500; i++) {
    const old = i % 2 ? last : undefined;
    last = add({
      ...{ content: '決定' + i, linkIds: ['SPEC-1', 'CR-1'] },
      ...(old ? { replaces: old.id, revision: row(old.id).revision } : {}),
    });
  }
  let reads = 0;
  const [spec] = project.documents;
  const { content } = spec;
  Object.defineProperty(spec, 'content', { get: () => (reads++, content) });
  const { decisions } = view();
  assert.equal(decisions.length, 500);
  assert.equal(decisions.filter((item) => item.replacedBy).length, 250);
  assert.ok(reads <= 2, String(reads));
});
