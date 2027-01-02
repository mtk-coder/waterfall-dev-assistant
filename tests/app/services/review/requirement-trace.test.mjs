import test from 'node:test';
import assert from 'node:assert/strict';
import { digest } from '../../../../app/core/patch.mjs';
import { createPlan } from '../../../../app/services/design/catalog.mjs';
import { editRequirementLink } from '../../../../app/services/review/requirement-trace.mjs';
import { matrix, traceSummary } from '../../../../app/services/review/traceability.mjs';
import { phaseGate } from '../../../../app/services/tasks/phase-gate.mjs';
import { fiveRows, requirementCase } from '../../../helpers/requirement-trace.mjs';

// 仕様書が変わると、変更案のレビューは対応表と同じ決まりで「要再確認」になる。
const kept = ['確認済み', '反映済み', '要再確認', '合格'];
const none = ['不足', '未実施', '未実施', '未実施'];
const unsure = ['要再確認', '要再確認', '要再確認', '要再確認'];
// 1つの要件だけを、承認・試験・レビューまで終える。
function finish(app, spec, text, doc = app.design([spec])) {
  const task = app.taskOf(text);
  task.status = 'done';
  const change = app.change(task);
  app.test(change, doc);
  app.review(change.id);
  return { task, change, doc };
}
const reasonOf = (app, text) =>
  app.detail(app.requirement(text)).linkedTasks.map(({ kind, reason }) => [kind, reason]);

test('5要件のうち1件だけを実装すると、残り4件は未実施と出る', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  assert.deepEqual(app.view().specs, [], '未確定の案件には何も足さない');
  app.confirm(spec);
  finish(app, spec, '検索');
  const [found] = app.view().specs;
  assert.equal(found.rows.length, 5);
  assert.deepEqual(app.states('検索'), ['確認済み', '反映済み', '合格', '合格']);
  for (const text of ['登録', '14日', '貸し出さない', '翌日'])
    assert.deepEqual(app.states(text), none, text);
  assert.equal(found.unbound, 0);
});

test('5要件のうち1件だけを扱う設計書では、残り4件が設計なしと出る', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const doc = app.design([spec], 'R-2 の検索画面を示す。');
  const rows = () => app.view().specs[0].rows;
  assert.deepEqual(
    rows().map(({ cells }) => [cells.design.state, cells.design.missing]),
    [
      ['なし', true],
      ['あり', false],
      ['なし', true],
      ['なし', true],
      ['なし', true],
    ],
  );
  // 設計書の対応は、タスクから先の状態を変えない。
  assert.deepEqual(app.states('検索'), none);
  const { designs } = app.detail(app.requirement('検索'));
  assert.deepEqual(designs, [
    { id: doc.id, title: '貸出の設計', kind: 'automatic', lines: [1], history: [] },
  ]);
  // 確かめる設計書がある要件は、タスクの状態を変えずに「要再確認」で絞り込める。
  doc.content = 'R-2 は対象外とする。';
  const [, row] = rows();
  assert.deepEqual([row.cells.design.state, row.doubt, row.waitingDesigns], ['要再確認', true, 1]);
  assert.deepEqual(app.states('検索'), none);
});

test('結び付けは、対応表・工程確認・check_traceability の結果と、ほかの記録を変えない', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  const { task } = finish(app, spec, '検索');
  const results = () =>
    JSON.stringify([
      matrix(app.project),
      phaseGate(app.project),
      traceSummary(app.project, task.id),
    ]);
  const before = results();
  app.confirm(spec);
  const { tasks } = app.handmade([spec], ['画面を作る']);
  const middle = results();
  const { requirementLinks: none, ...rest } = structuredClone(app.project);
  assert.equal(none, undefined);
  app.link(app.requirement('登録'), tasks[0]);
  const { requirementLinks, ...after } = app.project;
  assert.equal(requirementLinks.length, 1);
  assert.deepEqual(after, rest);
  assert.equal(results(), middle);
  assert.notEqual(before, middle, '手で作ったタスクは今までどおり対応表に出る');
});

test('要件が1件の仕様書では、対応表と同じ状態になる', () => {
  const steps = [
    (app, task) => app.change(task, { applied: false }),
    (app, task) => {
      const row = app.project.records.find((r) => r.taskId === task.id);
      const { id: changeId, blocks, files } = row;
      row.approvals.push({ changeId, blocks, files, digest: row.digest });
    },
    (app, task) => Object.assign(app.project.records.find((r) => r.taskId === task.id), { status: 'superseded' }),
    (app, task) => app.change(task, { id: 'CHANGE-second' }),
    (app) => app.review('CHANGE-second', null),
    (app) => app.review('CHANGE-second', 'fail'),
    (app, task, doc) => app.test(app.project.records.find((r) => r.id === 'CHANGE-second'), doc, 0),
    (app) => app.review('CHANGE-second'),
    (app, task) => app.review(task.planId, 'fail'),
    (app, task) => app.review(task.stepId, 'fail'),
    (app, task) => app.review(task.planId),
    (app, task) => app.review(task.stepId),
    (app, task, doc) => app.review(doc.id, 'fail'),
    (app, task, doc) => app.review(doc.id),
    (app, task, doc) => app.test(app.project.records.find((r) => r.id === 'CHANGE-second'), doc),
    (app, task) => (task.status = 'done'),
    (app) => (app.project.records.find((r) => r.id === 'CHANGE-second').patch += ' '),
  ];
  const app = requirementCase();
  const spec = app.write('- 備品を検索できる\n');
  app.confirm(spec);
  const doc = app.design([spec]);
  const [task] = app.project.tasks;
  const seen = new Set();
  for (const [i, step] of [() => {}, ...steps].entries()) {
    step(app, task, doc);
    const { cells } = matrix(app.project).rows[0];
    const [judged, ...states] = app.states('検索');
    const expected = ['implementation', 'review', 'test'].map((key) =>
      cells[key].state === '未紐付け' ? '未実施' : cells[key].state,
    );
    assert.deepEqual(states, expected, i + '番目');
    for (const state of states) seen.add(state);
    const gate = phaseGate(app.project).flatMap(({ evidence }) => evidence);
    assert.equal(judged, gate.find((e) => e.kind === 'task').state);
  }
  for (const state of ['未実施', '部分', '反映済み', '失敗', '合格', '古い結果'])
    assert.ok(seen.has(state), state);
});

test('古い変更案は数えず、有効な変更案がなければ未実施にする', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const { task, change } = finish(app, spec, '検索');
  change.status = 'superseded';
  app.trace.upsertRecord(app.project, change);
  assert.equal(app.states('検索')[1], '未実施');
  const next = app.change(task, { id: 'CHANGE-next' });
  // 前の変更案の合格を、新しい変更案の合格にしない。
  const [, implementation, review, tested] = app.states('検索');
  assert.equal(implementation, '反映済み');
  assert.notEqual(review, '合格');
  assert.notEqual(tested, '合格');
  app.review(next.id, 'fail');
  assert.equal(app.states('検索')[2], '失敗');
  assert.deepEqual(app.states('登録'), none);
});

test('計画や資料の確認に残る不適合は示し、適合だけでは要件の合格にしない', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const { task, doc } = finish(app, spec, '検索');
  app.review(task.planId);
  app.review(doc.id);
  assert.equal(app.states('検索')[2], '合格');
  assert.equal(app.states('登録')[2], '未実施');
  assert.equal(app.detail(app.requirement('登録')).shared.length, 2);
  app.review(doc.id, 'fail');
  for (const text of ['検索', '登録']) assert.equal(app.states(text)[2], '失敗', text);
});

test('1つのタスクを複数の要件に結び付け、関係しない要件の状態は変えない', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  // 計画に足した、行に由来しないタスク。
  const { tasks } = app.handmade([spec], ['貸出画面']);
  assert.equal(app.view().specs[0].unbound, 1);
  assert.match(app.view().specs[0].unboundTasks[0].reason, /手で作った/);
  const change = app.change(tasks[0]);
  app.review(change.id);
  for (const text of ['登録', '検索']) app.link(app.requirement(text), tasks[0]);
  // 自動のタスクは未実施のままなので、片方だけの反映を完了としない。
  for (const text of ['登録', '検索']) assert.equal(app.states(text)[1], '部分', text);
  assert.deepEqual(app.states('14日'), none);
  assert.equal(app.view().specs[0].unbound, 0);
  const { choices } = app.detail(app.requirement('14日'));
  assert.deepEqual(choices.find(({ id }) => id === tasks[0].id).numbers, ['R-1', 'R-2']);
  const [link] = app.project.requirementLinks;
  assert.deepEqual([link.status, link.history[0].name], ['linked', '田中']);
  assert.ok(Date.parse(link.history[0].at));
  app.link(app.requirement('登録'), tasks[0], 'clear');
  assert.deepEqual(app.states('登録'), none);
  assert.equal(app.states('検索')[1], '部分');
  assert.deepEqual(
    app.project.requirementLinks[0].history.map(({ action }) => action),
    ['linked', 'cleared'],
  );
});

test('共通の仕様書を使う別の計画のタスクと混ぜない', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  const other = app.write('- 通知を送る\n', '通知の仕様');
  app.confirm(spec);
  app.confirm(other);
  const { task } = finish(app, spec, '検索');
  const { plan, tasks } = app.handmade([spec, other], ['共通の画面'], '別の計画');
  app.change(tasks[0]);
  assert.deepEqual(app.states('検索', task.planId), ['確認済み', '反映済み', '合格', '合格']);
  assert.deepEqual(app.states('検索', plan.id), ['未紐付け', '未紐付け', '未紐付け', '未紐付け']);
  app.link(app.requirement('通知を送る'), tasks[0], 'link', plan.id);
  assert.equal(app.states('通知を送る', plan.id)[1], '反映済み');
  assert.equal(app.states('検索', plan.id)[1], '未紐付け');
  assert.equal(app.view(task.planId).specs.length, 1);
  // 別の計画で結び付けたタスクを、削除されたとは示さない。
  assert.deepEqual(app.detail(app.requirement('検索'), task.planId).missingTasks, []);
});

test('取り下げた要件は行に出さず、戻すと元の結び付けで示す', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  finish(app, spec, '検索');
  const { tasks } = app.handmade([spec], ['検索の画面']);
  app.change(tasks[0]);
  const row = app.requirement('検索');
  app.link(row, tasks[0]);
  const before = app.states('検索');
  app.edit(spec, { action: 'withdraw', id: row.id });
  const [found] = app.view().specs;
  assert.deepEqual([found.rows.length, found.withdrawn, found.unbound], [4, 1, 2]);
  assert.match(found.unboundTasks[0].reason, /取り下げた/);
  assert.throws(() => app.detail(row), /なくなりました/);
  app.edit(spec, { action: 'restore', id: row.id });
  assert.deepEqual(app.states('検索'), before);
  // 文を消しても、結び付けの記録に文は残らない。
  app.edit(spec, { action: 'withdraw', id: row.id });
  app.edit(spec, { action: 'erase', id: row.id });
  assert.doesNotMatch(JSON.stringify(app.project.requirementLinks), /検索/);
});

test('行が動いただけ、連番がずれただけなら結び付けを保つ', () => {
  const table = (rows) =>
    '| No | 内容 |\n|---|---|\n' + rows.map((text, i) => `| ${i + 1} | ${text} |\n`).join('');
  // 表の番号がずれると、今までどおり同じ文の新しいタスクもできるため、全部は終わっていない。
  const added = ['不足', '部分', '要再確認', '合格'];
  for (const [name, before, after, expected = kept] of [
    ['移動', fiveRows, '# 先頭\n\n- 足した行\n\n' + fiveRows],
    ['番号の列', table(['登録', '検索']), table(['足した行', '登録', '検索']), added],
    ['一覧の番号', '1. 登録\n2. 検索\n', '1. 足した行\n2. 登録\n3. 検索\n'],
    ['記号', '- 登録\n- 検索\n', '1. 登録\n2. 検索\n'],
    ['空白', '- 登録\n- 検索\n', '* 登録  \n* 検索\n'],
  ]) {
    const app = requirementCase();
    const spec = app.write(before);
    app.confirm(spec);
    finish(app, spec, '検索');
    app.rewrite(spec, after);
    assert.deepEqual(app.states('検索'), expected, name);
    assert.ok(reasonOf(app, '検索').every(([kind]) => kind === 'automatic'), name);
    assert.equal(app.view().specs[0].changed, true, name);
  }
});

test('要件の文が変わったら、引き継いだ後も人が確かめるまで合格と示さない', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const { task } = finish(app, spec, '14日');
  const row = () => app.requirement('日とする');
  app.rewrite(spec, fiveRows.replace('14日', '7日'));
  assert.deepEqual(app.states('日とする'), unsure);
  assert.match(app.detail(row()).reason, /今の仕様書にありません/);
  // 文が定まる前に、結び付けだけを済ませられない。
  assert.throws(() => app.link(row(), task), /要件の一覧/);

  const { key } = app.list(spec).candidates.find(({ text }) => text.includes('7日'));
  app.edit(spec, { action: 'carry', id: row().id, key });
  assert.deepEqual(
    reasonOf(app, '7日').map(([kind]) => kind).sort(),
    ['automatic', 'unsure'],
  );
  const old = app.detail(row()).linkedTasks.find(({ id }) => id === task.id);
  assert.match(old.reason, /前の文/);
  // 新しい文のタスクは未着手。前の文の合格は数えない。
  assert.deepEqual(app.states('7日'), none);
  app.link(row(), task, 'exclude');
  assert.equal(app.view().specs[0].rows[2].waiting, 0);
  assert.deepEqual(app.states('7日'), none);
  app.link(row(), task, 'clear');
  app.link(row(), task);
  assert.equal(app.states('7日')[1], '部分');
  // もう一度文が変わると、人が確かめた分もまた確認を求める。
  app.rewrite(spec, fiveRows.replace('14日', '5日'));
  const next = app.list(spec).candidates.find(({ text }) => text.includes('5日'));
  app.edit(spec, { action: 'carry', id: row().id, key: next.key });
  assert.ok(reasonOf(app, '5日').every(([kind, reason]) => kind === 'automatic' || reason));
  assert.equal(app.states('5日')[1], '未実施');
});

test('番号が同じ行の文が変わり、新しいタスクができない場合も確認を求める', () => {
  const app = requirementCase();
  const spec = app.write('- REQ-01 期限は14日\n- REQ-02 検索\n');
  finish(app, spec, 'REQ-01');
  // 確定する前に文が変わると、前の文の記録がない。番号だけを手がかりにする。
  app.rewrite(spec, '- REQ-01 期限は7日\n- REQ-02 検索\n');
  app.confirm(spec);
  assert.deepEqual(app.states('REQ-01'), unsure);
  assert.match(reasonOf(app, 'REQ-01')[0][1], /番号は同じですが/);
  assert.deepEqual(app.states('REQ-02'), none);
  app.link(app.requirement('REQ-01'), app.taskOf('REQ-01'));
  assert.deepEqual(app.states('REQ-01'), kept);
});

test('行頭の読み方がタスクと違う行、長い行、番号の列がある表も、元の行で結ぶ', () => {
  const long = '長い要件' + 'あ'.repeat(1300);
  const app = requirementCase();
  const spec = app.write(
    [
      '1.5秒以内に表示する',
      '',
      '| No | 項目 | 条件 |',
      '|---|---|---|',
      '| 1 | 検索 | 部分一致 |',
      '| 2 | 一覧 | 100件 |',
      '',
      '- ' + long,
      '',
    ].join('\n'),
  );
  app.confirm(spec);
  const task = app.taskOf('1.5秒');
  assert.doesNotMatch(task.description, /1\.5秒/, 'タスクの文は、要件の文と違う');
  for (const text of ['1.5秒', '検索', '一覧']) assert.deepEqual(app.states(text), none, text);
  // 1,200文字から先が同じかは、タスクからは分からない。
  assert.equal(app.states('長い要件')[1], '要再確認');
  assert.match(reasonOf(app, '長い要件')[0][1], /全文が同じか/);
  app.link(app.requirement('長い要件'), app.taskOf('長い要件'));
  assert.deepEqual(app.states('長い要件'), none);
  // 同じタスクにまとめられた別の行へ、状態を移さない。
  const both = requirementCase();
  const pair = both.write('1.5秒以内\n5秒以内\n');
  both.confirm(pair);
  assert.equal(both.project.tasks.length, 1);
  finish(both, pair, '1.5秒');
  const rows = both.view().specs[0].rows;
  assert.deepEqual(
    rows.map(({ cells }) => cells.implementation.state),
    ['反映済み', '未紐付け'],
  );
});

test('確かでない結び付けは理由を示し、合格を要再確認にする', () => {
  const check = (before, after, pattern, states, edit = () => {}) => {
    const app = requirementCase();
    const spec = app.write(before);
    finish(app, spec, '検索');
    app.rewrite(spec, after);
    edit(app);
    app.confirm(spec);
    assert.deepEqual(app.states('検索'), states, String(pattern));
    assert.match(reasonOf(app, '検索')[0][1], pattern);
    app.link(app.requirement('検索'), app.taskOf('検索'));
    assert.notEqual(app.states('検索')[1], states[1]);
    assert.ok(reasonOf(app, '検索').every(([kind]) => kind !== 'unsure'));
  };
  const table = (first) =>
    `| No | 内容 |\n|---|---|\n| ${first} | 登録 |\n| ${first + 1} | 検索 |\n`;
  check(table(101), table(201), /行の番号が違います/, none);
  check('- 検索\n', '- 検索\n', /書き換えられています/, unsure, (app) => {
    app.taskOf('検索').description = '別の作業';
  });
  // 作業内容に書き足しただけなら、確認は求めない。
  const app = requirementCase();
  const spec = app.write('- 検索\n');
  app.confirm(spec);
  finish(app, spec, '検索');
  app.taskOf('検索').description += '\n補足';
  assert.equal(app.states('検索')[1], '反映済み');
});

test('人が結び付けた後にタスクの内容が変わったら、確かめ直しを求める', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const { tasks } = app.handmade([spec], ['貸出画面']);
  app.change(tasks[0]);
  const row = app.requirement('登録');
  app.link(row, tasks[0]);
  // 進み具合だけの変更では求めない。
  tasks[0].status = 'done';
  assert.equal(app.view().specs[0].rows[0].waiting, 0);
  tasks[0].title = '返却画面';
  assert.match(app.detail(row).linkedTasks.at(-1).reason, /タスクの内容が変わりました/);
  app.link(row, tasks[0]);
  assert.equal(app.view().specs[0].rows[0].waiting, 0);
  assert.equal(app.project.requirementLinks.length, 1);
  app.project.tasks.splice(app.project.tasks.indexOf(tasks[0]), 1);
  const { missingTasks } = app.detail(row);
  assert.deepEqual(missingTasks.map(({ id }) => id), [tasks[0].id]);
  app.link(row, tasks[0], 'clear');
  assert.deepEqual(app.detail(row).missingTasks, []);
});

test('古い表示からの操作と、許さない操作を断る', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const { tasks } = app.handmade([spec], ['貸出画面']);
  const row = app.requirement('登録');
  const input = app.link(row, tasks[0]);
  const send = (more) =>
    editRequirementLink(app.db, app.project, '', { ...input, ...more });
  // 応答が届かずに同じ内容を送り直しても、二重に残さない。
  assert.throws(() => send(), /表示した後に/);
  assert.equal(app.project.requirementLinks[0].history.length, 1);
  // まだ選べるタスクでも、見ていた内容と違えば断る。
  const other = app.detail(row).choices.find(({ id }) => id === app.taskOf('検索').id);
  app.taskOf('検索').title = '別の題名';
  assert.throws(
    () => send({ taskId: other.id, revision: other.revision, action: 'link' }),
    /表示した後に/,
  );
  const automatic = app.detail(row).linkedTasks.find(({ kind }) => kind === 'automatic');
  for (const action of ['exclude', 'link', 'clear'])
    assert.throws(() => send({ taskId: automatic.id, revision: automatic.revision, action }));
  const { revision } = app.detail(row).choices[0];
  const taskId = app.detail(row).choices[0].id;
  for (const action of ['exclude', 'clear', '__proto__', undefined])
    assert.throws(() => send({ taskId, revision, action }));
  assert.throws(() => send({ requirementId: 'REQ-x' }), /なくなりました/);
});

test('結び付けた要件は、直前のまとめた確定の取り消しに巻き込まない', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const { last, shown } = app.list(spec);
  assert.equal(last.confirmed, 5);
  const { tasks } = app.handmade([spec], ['貸出画面']);
  app.link(app.requirement('登録'), tasks[0]);
  // 確かめた件数と違えば、取り消さない。
  assert.throws(() => app.edit(spec, { action: 'undo', batch: last.id, count: 5, shown }));
  assert.deepEqual(
    [app.list(spec).last.confirmed, app.list(spec).last.kept],
    [4, 1],
  );
  app.edit(spec, { action: 'undo', batch: last.id, count: 4 });
  assert.equal(app.view().specs[0].rows.length, 1);
  assert.equal(app.states('登録')[1], '未実施');
  // 取り消した後に確定し直すと、別の要件として自動のタスクに結び付く。
  app.confirm(spec);
  assert.deepEqual(app.states('検索'), none);
});

test('先に別の要件として確定した行を引き継ぎ直しても、タスクは今の文の要件に付く', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  finish(app, spec, '検索');
  app.rewrite(spec, fiveRows.replace('14日', '7日'));
  app.confirm(spec);
  const [old, wrong] = ['14日', '7日'].map((text) => app.requirement(text));
  app.edit(spec, { action: 'withdraw', id: wrong.id });
  app.edit(spec, { action: 'carry', id: old.id, key: wrong.digest });
  assert.equal(app.requirement('7日').id, old.id);
  assert.deepEqual(
    app.detail(app.requirement('7日')).linkedTasks.map(({ title, kind }) => [
      title.includes('7日'),
      kind,
    ]).sort(),
    [
      [false, 'unsure'],
      [true, 'automatic'],
    ],
  );
  assert.deepEqual(app.states('検索'), kept);
});

test('結び付けられないタスクと変更案は、理由と件数を示す', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows + '<!--\nメモの行\n-->\n');
  app.confirm(spec, ({ text }) => !text.includes('翌日'));
  const reasons = () => app.view().specs[0].unboundTasks.map(({ reason }) => reason).join('\n');
  assert.match(reasons(), /対象外にした行/);
  assert.match(reasons(), /候補に含めない行（コメントの中）/);
  app.rewrite(spec, fiveRows + '- 足した行\n');
  assert.match(reasons(), /まだ確定していない行/);
  assert.match(reasons(), /今の仕様書にありません/);
  app.trace.upsertRecord(app.project, {
    id: 'CHANGE-lone',
    title: 'タスクのない変更案',
    specIds: [spec.id],
    status: 'proposed',
    approvals: [],
  });
  assert.equal(app.view().specs[0].loose, 1);
  const empty = requirementCase();
  const blank = empty.write('# 見出しだけ\n');
  empty.rewrite(blank, '- 検索\n');
  empty.confirm(blank);
  assert.match(empty.view().specs[0].unboundTasks[0].reason, /特定の行ではなく/);
});

test('仕様変更の影響から作った修正タスクは、人が結び付けるまで数えない', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const { tasks } = app.handmade([spec], ['修正']);
  tasks[0].specChange = { key: 'k' };
  assert.match(app.view().specs[0].unboundTasks[0].reason, /修正タスク/);
});

test('読めない記録と削除した仕様書で止まらず、件数を示して記録を残す', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  const other = app.write('- 通知\n', '通知');
  app.confirm(spec);
  app.confirm(other);
  const broken = [null, 'x', { requirementId: 1 }, { column: 'task', history: null }];
  app.project.requirementLinks = broken;
  assert.equal(app.view().unreadable, 4);
  const { tasks } = app.handmade([spec], ['画面']);
  app.link(app.requirement('登録'), tasks[0]);
  assert.deepEqual(app.project.requirementLinks.slice(0, 4), broken);
  // 後のアプリが足す列は、読めない記録に数えない。
  app.project.requirementLinks.push({
    requirementId: 'REQ-x',
    column: 'design',
    targetId: 'DESIGN-x',
    status: 'linked',
    digest: '',
    content: '',
    history: [],
  });
  assert.equal(app.view().unreadable, 4);
  app.project.requirementLinks = { broken: true };
  assert.equal(app.view().unreadable, 1);
  for (const key of ['documents', 'records'])
    app.project[key] = app.project[key].filter(({ id }) => id !== other.id);
  assert.equal(app.view().deleted, 1);
  spec.content = 3;
  app.project.documents.find(({ id }) => id === spec.id).content = 3;
  for (const row of app.view().specs[0].rows) assert.equal(row.cells.implementation.state, '要再確認');
});

test('同じ計画に足した要件のないタスクや、複数の仕様書の計画を推測で結ばない', () => {
  const app = requirementCase();
  const spec = app.write('- 検索\n');
  app.confirm(spec);
  const plan = createPlan(
    app.project,
    { title: '検索', sourceIds: [spec.id], steps: [{ title: '検索' }] },
    app.trace,
  );
  const task = {
    id: 'TASK-same',
    title: '検索',
    description: '検索',
    planId: plan.id,
    stepId: plan.steps[0].id,
    specIds: [spec.id],
    status: 'pending',
    dependsOn: [],
  };
  app.project.tasks.push(task);
  app.trace.upsertRecord(app.project, { ...task });
  assert.equal(app.view().specs[0].unboundTasks[0].id, task.id);
  assert.equal(digest(app.detail(app.requirement('検索')).text), digest('検索'));
});

const limits = (rows, head = '上限') =>
  '| ' + head + ' | 内容 |\n|---|---|\n' + rows.map((row) => '| ' + row + ' |\n').join('') + '\n';
// 画面でタスクを削除したときと同じように、計画と記録から外す。
function remove(app, task) {
  const { project, trace } = app;
  const plan = project.plans.find(({ id }) => id === task.planId);
  project.tasks = project.tasks.filter((row) => row !== task);
  trace.removeRecord(project, task.id);
  return plan;
}

const older = () => requirementCase(undefined, { old: true });

test('値の列の行のタスクを、値がない同じ文の要件の結果にしない', () => {
  const now = requirementCase();
  const before = limits(['5 | 貸出できる冊数']) + '- 貸出できる冊数\n';
  const doc = now.write(before);
  now.confirm(doc);
  const { task: five } = finish(now, doc, '| 5');
  remove(now, now.taskOf('- 貸出できる冊数'));
  now.rewrite(doc, '- 貸出できる冊数\n');
  const [value, plain] = ['5 / 貸出できる冊数', '貸出できる冊数'].map((text) =>
    now.view().specs[0].rows.find((row) => row.text === text),
  );
  assert.equal(now.detail(value).linkedTasks[0].id, five.id);
  assert.deepEqual([value.state, value.cells.implementation.state], ['missing', '要再確認']);
  assert.deepEqual([plain.tasks, plain.doubt, plain.cells.implementation.state], [0, false, '未紐付け']);

  // 以前の記録には、先頭の数が値だったことが残っていない。
  const app = older();
  const list = '- 貸出できる冊数\n- 履歴\n';
  const spec = app.write(limits(['5 | 貸出できる冊数', '7 | 貸出できる日数']) + list);
  app.confirm(spec);
  finish(app, spec, '| 5');
  remove(app, app.taskOf('- 貸出できる冊数'));
  app.rewrite(spec, limits(['7 | 貸出できる日数']) + list);
  const row = app.project.requirements.find(({ text }) => text === '貸出できる冊数');
  const [task] = app.detail(row).linkedTasks;
  assert.equal(task.kind, 'unsure');
  assert.match(task.reason, /番号か値か/);
  const { cells } = app.view().specs[0].rows.find(({ id }) => id === row.id);
  for (const [key, { state }] of Object.entries(cells))
    assert.equal(state, key === 'design' ? 'なし' : '要再確認');
  // 値の行だった要件の側にも、確かめるタスクとして残る。
  assert.equal(app.detail(app.requirement('5 / 貸出')).linkedTasks[0].kind, 'unsure');
  app.link(row, task, 'exclude');
  assert.deepEqual(app.states('履歴'), none);
});

test('番号か値かを決められない行は、表の形を変えた後に自動で結ばない', () => {
  for (const make of [requirementCase, older]) changedShapes(make);
});
function changedShapes(make) {
  const bullets = '- 貸出できる冊数\n';
  const numbers = limits(['1 | 貸出できる冊数'], 'No');
  for (const [name, before, after, early = true] of [
    ['表から箇条書き', limits(['5 | 貸出できる冊数']), bullets],
    ['Excelの形から箇条書き', '上限\t内容\n5\t貸出できる冊数\n', bullets],
    ['値の列から番号の列', limits(['5 | 貸出できる冊数']), numbers],
    ['見出しだけの変更', limits(['1 | 貸出できる冊数']), numbers],
    ['確定していない値の行', limits(['5 | 貸出できる冊数']), bullets, false],
    ['確定していない番号の行', limits(['5 | 貸出できる冊数'], 'No'), bullets, false],
  ]) {
    const old = make === older;
    const app = make();
    const spec = app.write(before);
    if (early) app.confirm(spec);
    const { task } = finish(app, spec, '貸出できる冊数');
    app.rewrite(spec, after);
    app.confirm(spec);
    const row = app.project.requirements.find(({ text }) => text === '貸出できる冊数');
    const found = app.detail(row).linkedTasks.find(({ id }) => id === task.id);
    const { cells } = app.view().specs[0].rows.find(({ id }) => id === row.id);
    const number = name.includes('番号の行');
    // 読み方が残っていれば、値の行とは結ばず、番号の行とは確かに結ぶ。
    assert.equal(found?.kind, old ? 'unsure' : number ? 'automatic' : undefined, name);
    assert.equal(['反映済み', '部分'].includes(cells.implementation.state), !old && number, name);
  }
}

test('確定する前に表の見出しだけを変えたときは、行がないとせず、読み方が変わったと示す', () => {
  const app = requirementCase();
  const spec = app.write(limits(['5 | 貸出できる冊数']));
  const task = app.taskOf('| 5');
  app.rewrite(spec, limits(['5 | 貸出できる冊数'], 'No'));
  app.confirm(spec);
  const reason = () => app.view().specs[0].unboundTasks.find(({ id }) => id === task.id).reason;
  assert.match(reason(), /^表の見出しが変わり/);
  app.rewrite(spec, '- 別の要件\n');
  app.confirm(spec);
  assert.match(reason(), /今の仕様書にありません/);
});

test('番号の列の行は、番号がずれても、箇条書きに直しても確認を求めない', () => {
  const app = requirementCase();
  const spec = app.write(limits(['1 | 登録', '2 | 検索'], 'No'));
  app.confirm(spec);
  const { task } = finish(app, spec, '検索');
  for (const after of [limits(['1 | 足した行', '2 | 登録', '3 | 検索'], 'No'), '- 登録\n- 検索\n']) {
    app.rewrite(spec, after);
    assert.equal(
      app.detail(app.requirement('検索')).linkedTasks.find(({ id }) => id === task.id).kind,
      'automatic',
    );
  }
});

test('自動で作ったタスクの題名が別の内容に変わったら、確認を求める', () => {
  const app = requirementCase();
  const spec = app.write('- 登録は未定\n- 検索\n');
  app.confirm(spec);
  const task = app.taskOf('登録');
  assert.match(task.title, /^要確認：/);
  // 前置きを外しても、書き足しても、元の文が残っていれば同じ作業とみなす。
  for (const title of ['登録は未定', '【急ぎ】登録は未定（田中）']) {
    task.title = title;
    assert.deepEqual(reasonOf(app, '登録'), [['automatic', undefined]], title);
  }
  task.title = '備品を削除できる';
  assert.match(reasonOf(app, '登録')[0][1], /題名/);
  app.link(app.requirement('登録'), task);
  assert.equal(reasonOf(app, '登録')[0][0], 'manual');
});

test('共通の確認が原因の失敗を、要件自身の失敗と分けて返す', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const { task, change, doc } = finish(app, spec, '検索');
  const review = (text) => {
    const { id } = app.requirement(text);
    return app.view().specs[0].rows.find((row) => row.id === id).cells.review;
  };
  assert.equal(review('検索').shared, undefined);
  for (const [target, names] of [
    [spec.id, ['仕様書']],
    [doc.id, ['仕様書', '設計書']],
    [task.planId, ['仕様書', '設計書', '計画']],
  ]) {
    app.review(target, 'fail');
    for (const text of ['検索', '登録']) {
      assert.equal(review(text).state, '失敗');
      assert.deepEqual(review(text).shared.toSorted(), names.toSorted(), text);
    }
  }
  app.review(change.id, 'fail');
  assert.equal(review('検索').shared, undefined, '自身の失敗があれば、共通の確認だけが原因とは示さない');
  assert.ok(review('登録').shared);
  const alone = requirementCase();
  const other = alone.write(fiveRows);
  alone.confirm(other);
  alone.review(alone.taskOf('登録').stepId, 'fail');
  const { rows } = alone.view().specs[0];
  assert.deepEqual(rows[0].cells.review.shared, ['工程']);
  assert.equal(rows[1].cells.review.state, '未実施');
  assert.equal(rows[1].cells.review.shared, undefined);
});

test('壊れた1件のために、要件の一覧と詳細の全体を止めない', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const { tasks } = app.handmade([spec], ['画面']);
  const row = app.requirement('登録');
  app.link(row, tasks[0]);
  const [link] = app.project.requirementLinks;
  link.history.push(null, 'x');
  assert.equal(app.detail(row).linkedTasks.find(({ kind }) => kind === 'manual').history.length, 1);
  app.link(row, tasks[0], 'clear');
  assert.equal(app.project.requirementLinks[0].history.length, 4, '読めない履歴も消さない');
  for (const [key, value] of [['description', 5], ['description', null], ['description', {}], ['title', 5], ['title', null]]) {
    const task = app.taskOf('検索');
    const before = task[key];
    task[key] = value;
    assert.equal(app.view().specs[0].rows.length, 5);
    assert.equal(reasonOf(app, '検索')[0][0], 'unsure', key + value);
    assert.equal(app.states('登録')[1], '未実施');
    task[key] = before;
  }
});

test('結び付けたタスクがこの仕様書の計画から外れたら、理由を示して取り消せる', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  const other = app.write('- 通知\n', '通知の仕様');
  app.confirm(spec);
  const { plan, tasks } = app.handmade([spec, other], ['画面']);
  const row = app.requirement('登録');
  app.link(row, tasks[0]);
  const auto = app.taskOf('登録').planId;
  for (const item of [plan, tasks[0], ...app.project.records.filter(({ id }) => [plan.id, tasks[0].id].includes(id))])
    item.specIds = [other.id];
  const [gone] = app.detail(row).missingTasks;
  assert.deepEqual([gone.id, gone.title, gone.moved], [tasks[0].id, '画面', true]);
  assert.deepEqual(app.detail(row, auto).missingTasks, [], '計画の絞り込みでは、外れたと示さない');
  app.link(row, tasks[0], 'clear');
  assert.deepEqual(app.detail(row).missingTasks, []);
});

test('タスクを削除した工程の確認は、ほかの要件の失敗にせず、対象が分からないと示す', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const task = app.taskOf('登録');
  app.review(task.stepId, 'fail');
  assert.equal(app.states('登録')[2], '失敗');
  assert.equal(app.view().specs[0].lost, 0);
  remove(app, task);
  assert.equal(app.states('検索')[2], '未実施');
  assert.equal(app.view().specs[0].lost, 1);
  assert.equal(matrix(app.project).rows[0].cells.review.state, '失敗', '対応表の行は今までどおり');
});
