import test from 'node:test';
import assert from 'node:assert/strict';
import {
  contentOf,
  linkedRequirements,
  readLinks,
  saveLink,
} from '../../../../app/services/design/requirement-links.mjs';

const requirement = { id: 'REQ-1', digest: 'a'.repeat(64) };
const task = { id: 'TASK-1', title: '画面', status: 'pending' };

test('同じ組は1件にまとめ、操作ごとに日時・名前・照合値を履歴に残す', () => {
  const project = { requirementLinks: [{ broken: true }] };
  const save = (status, db = { displayName: '田中' }, more = {}) =>
    saveLink(db, project, { requirement, targetId: task.id, task, status, ...more });
  save('linked');
  // 後のアプリが足した欄を失わない。
  project.requirementLinks[1].later = 1;
  save('cleared', {});
  save('cleared', {}, { task: undefined });
  assert.equal(project.requirementLinks.length, 2);
  const row = readLinks(project).of('REQ-1').get(task.id);
  assert.equal(row.later, 1);
  assert.deepEqual(
    row.history.map(({ action, name }) => [action, name]),
    [
      ['linked', '田中'],
      ['cleared', null],
      ['cleared', null],
    ],
  );
  assert.equal(row.content, contentOf(task), '削除したタスクでも、前の照合値を残す');
  assert.doesNotMatch(JSON.stringify(row), /画面/, 'タスクの題名は写さない');
  assert.equal(readLinks(project).unreadable, 1);
});

test('取り消していない結び付けがある要件だけを返す', () => {
  const project = {};
  assert.deepEqual([...linkedRequirements(project)], []);
  const save = (id, status) =>
    saveLink({}, project, { requirement: { ...requirement, id }, targetId: 'TASK-1', task, status });
  save('REQ-1', 'linked');
  save('REQ-2', 'excluded');
  save('REQ-3', 'linked');
  save('REQ-3', 'cleared');
  assert.deepEqual([...linkedRequirements(project)], ['REQ-1', 'REQ-2']);
});

test('進み具合を除き、題名と作業内容が変わると照合値が変わる', () => {
  assert.equal(contentOf(task), contentOf({ ...task, status: 'done', description: '' }));
  assert.notEqual(contentOf(task), contentOf({ ...task, title: '帳票' }));
  assert.notEqual(contentOf(task), contentOf({ ...task, description: '補足' }));
});

test('タスクと設計書の結び付けを混ぜず、読めない記録は消さずに数える', () => {
  const project = { requirementLinks: [{ broken: true }] };
  saveLink({}, project, { requirement, targetId: task.id, task, status: 'linked' });
  saveLink({}, project, {
    ...{ requirement, targetId: 'DESIGN-1', column: 'design', content: 'b', status: 'excluded' },
  });
  assert.deepEqual([...readLinks(project).of('REQ-1').keys()], [task.id]);
  const designs = readLinks(project, 'design');
  assert.deepEqual([...designs.of('REQ-1').keys()], ['DESIGN-1']);
  assert.equal(designs.of('REQ-1').get('DESIGN-1').content, 'b');
  assert.deepEqual([designs.unreadable, project.requirementLinks.length], [1, 3]);
  assert.deepEqual([...linkedRequirements(project)], ['REQ-1']);
});
