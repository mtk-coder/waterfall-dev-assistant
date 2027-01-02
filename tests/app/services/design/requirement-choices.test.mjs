import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  designRequirements,
  saveDesignRequirements,
} from '../../../../app/services/design/requirement-choices.mjs';
import { fiveRows, requirementCase } from '../../../helpers/requirement-trace.mjs';

function sample(content = '設計の本文') {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const doc = app.design([spec], content);
  const view = () => designRequirements(app.db, app.project, doc.id);
  const find = (number) => view().rows.find((row) => row.number === number);
  // 画面に出ていた内容 from を添えて、番号ごとの選択を保存する。
  const save = (choices, from = view()) =>
    saveDesignRequirements(app.db, app.project, {
      ...{ designId: doc.id, seen: from.version, shown: from.shown },
      choices: Object.fromEntries(
        Object.entries(choices).map(([number, use]) => [
          from.rows.find((row) => row.number === number)?.id ?? number,
          use,
        ]),
      ),
    });
  const chosen = () => view().rows.map((row) => row.chosen);
  return { ...app, app, spec, doc, view, find, save, chosen };
}

test('初めは何も選ばず、変えた要件だけを日時と名前を付けて残す', () => {
  const { project, save, chosen, find, doc } = sample();
  assert.deepEqual(chosen(), [false, false, false, false, false]);
  save({ 'R-1': true, 'R-2': true });
  assert.deepEqual(chosen(), [true, true, false, false, false]);
  assert.deepEqual([find('R-1').kind, find('R-1').signed.name], ['manual', '田中']);
  const [link] = project.requirementLinks;
  assert.deepEqual([link.column, link.targetId, link.status], ['design', doc.id, 'linked']);
  assert.doesNotMatch(JSON.stringify(project.requirementLinks), /備品/, '要件の文は写さない');
  save({ 'R-1': false, 'R-2': true });
  assert.deepEqual(chosen(), [false, true, false, false, false]);
  assert.deepEqual(
    project.requirementLinks.map(({ status, history }) => [status, history.length]),
    [
      ['cleared', 2],
      ['linked', 1],
    ],
    '同じ選択を送っても、履歴を増やさない',
  );
});

test('本文の番号は自動で選び、外すと扱わないと残し、確かでない番号は人に決めてもらう', () => {
  const { project, save, chosen, find, doc } = sample('R-1 の画面。R-2 は対象外。');
  assert.deepEqual(chosen(), [true, null, false, false, false]);
  assert.match(find('R-2').reason, /対象外/);
  assert.deepEqual([find('R-1').kind, find('R-1').lines], ['automatic', [1]]);
  save({ 'R-1': false, 'R-2': false });
  assert.deepEqual(chosen(), [false, false, false, false, false]);
  assert.deepEqual(
    project.requirementLinks.map(({ status }) => status),
    ['excluded', 'excluded'],
  );
  doc.content = 'R-1 と R-2 の画面。';
  assert.deepEqual(chosen(), [false, false, false, false, false]);
  save({ 'R-1': true });
  assert.equal(find('R-1').kind, 'manual');
});

test('別の画面で本文・要件・対応が変わっていれば保存せず、ほかの記録を変えない', () => {
  const changes = {
    設計書の本文: ({ doc }) => (doc.content = '別の本文'),
    要件の文: ({ app, spec }) => app.rewrite(spec, fiveRows.replace('登録', '追加')),
    要件の取り下げ: ({ app, spec }) =>
      app.edit(spec, { action: 'withdraw', id: app.requirement('検索').id }),
    対応: ({ save }) => save({ 'R-3': true }),
  };
  for (const [name, change] of Object.entries(changes)) {
    const it = sample();
    const old = it.view();
    change(it);
    const before = JSON.stringify(it.project);
    assert.throws(() => it.save({ 'R-5': true }, old), /上書きしないよう、保存していません/, name);
    assert.equal(JSON.stringify(it.project), before, name);
  }
  // 仕様書の行が動いただけなら、そのまま保存できる。
  const it = sample();
  const old = it.view();
  it.app.rewrite(it.spec, '\n' + fiveRows);
  it.save({ 'R-5': true }, old);
  assert.equal(it.find('R-5').chosen, true);
});

test('文が定まっていない要件と、一覧にない要件や値は受け付けない', () => {
  const { app, spec, save, find, view, project } = sample();
  app.rewrite(spec, fiveRows.replace('備品を検索', '備品と本を検索'));
  assert.equal(find('R-2').blocked, true);
  assert.throws(() => save({ 'R-2': true }), /R-2の今の文を確かめて/);
  for (const choices of [{}, { 'REQ-x': true }, { 'R-1': 1 }, { 'R-1': null }])
    assert.throws(() => save(choices), /選び直して/);
  assert.equal(project.requirementLinks, undefined);
  assert.throws(() => designRequirements({}, project, spec.id), /設計書が見つかりません/);
  assert.equal(view().rows.length, 5);
});

test('確定していない案件、出典のない設計書、出典にない仕様書の番号を見分ける', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  const other = app.write('- 知らせる\n', '通知');
  const doc = app.design([other], 'R-1 と R-6 の画面。');
  const view = () => designRequirements(app.db, app.project, doc.id);
  assert.deepEqual([view().started, view().rows, view().specs], [false, [], []]);
  app.confirm(spec);
  assert.deepEqual([view().started, view().rows, view().elsewhere], [true, [], ['R-1']]);
  assert.deepEqual(view().specs, [{ id: other.id, title: '通知' }]);
  app.confirm(other);
  assert.deepEqual(
    view().rows.map(({ number, chosen }) => [number, chosen]),
    [['R-6', true]],
  );
});
