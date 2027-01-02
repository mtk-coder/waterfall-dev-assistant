import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  eraseOutline,
  outlineLimit,
  outlineView,
  saveOutline,
} from '../../../../app/services/projects/outline.mjs';

function sample(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T00:00:00.000Z') });
  const project = { id: 'P', name: '合成案件' };
  const db = { displayName: '田中', projects: [project] };
  const view = () => outlineView(db, project);
  const run = (action, input) => {
    t.mock.timers.tick(1000);
    return action(db, project, { revision: view().revision, ...input });
  };
  const save = (more) => run(saveOutline, { ...view().values, ...more });
  const erase = (index, more) => run(eraseOutline, { index, approved: true, ...more });
  return { db, project, view, save, erase };
}

test('空のままの案件には何も作らず、どの欄も任意で、変えた欄の前の値と日時・名前を残す', (t) => {
  const { db, project, view, save } = sample(t);
  const values = { purpose: '', scope: '', excluded: '' };
  assert.deepEqual([view().values, view().changes, view().unreadable], [values, [], 0]);
  save({ purpose: ' \n' });
  assert.equal(project.outline, undefined);
  save({ purpose: '手間を\r\n減らす\n' });
  delete db.displayName;
  save({ scope: '貸出' });
  save({ purpose: '早くする', scope: '貸出' });
  assert.deepEqual(view().values, { purpose: '早くする', scope: '貸出', excluded: '' });
  assert.deepEqual(
    view().changes.map(({ index, at, name, before }) => [index, at.slice(17, 19), name, before]),
    [
      [2, '04', null, { purpose: '手間を\n減らす' }],
      [1, '03', null, { scope: '' }],
      [0, '02', '田中', { purpose: '' }],
    ],
  );
  const before = JSON.stringify(project);
  save({});
  assert.equal(JSON.stringify(project), before, '同じ内容の保存では何も変えない');
  for (const bad of [{ scope: 1 }, { scope: '\ud800' }, { scope: 'x'.repeat(outlineLimit + 1) }])
    assert.throws(() => save(bad), /範囲は4000文字以内/);
  assert.equal(JSON.stringify(project), before);
});

test('表示した後に別の画面で変わったら保存せず、同じ内容の送り直しは拒まない', (t) => {
  const { view, save } = sample(t);
  const { revision } = view();
  save({ purpose: '別の画面' });
  assert.throws(
    () => save({ revision, purpose: '自分' }),
    /表示した後に.*「最新の内容を読み込む」/,
  );
  assert.equal(view().values.purpose, '別の画面');
  save({ revision, purpose: '別の画面' });
  assert.equal(view().changes.length, 1);
});

test('誤って書いた値は1か所にだけ残り、これまでの変更から消せる', (t) => {
  const { project, view, save, erase } = sample(t);
  save({ purpose: '秘密の値', scope: '一' });
  save({ scope: '二' });
  save({ scope: '三' });
  save({ purpose: '直した' });
  const count = () => JSON.stringify(project).split('秘密の値').length - 1;
  assert.equal(count(), 1, 'ほかの欄を直しても写しを増やさない');
  const { revision } = view();
  for (const [index, more] of [
    [3, { approved: undefined }],
    [9, {}],
    [-1, {}],
    ['3', {}],
    [0, {}],
  ])
    assert.throws(() => erase(index, more), /確かめてください/);
  erase(3);
  assert.equal(count(), 0);
  const [entry] = view().changes;
  assert.deepEqual([entry.before, entry.name], [{ purpose: null }, '田中']);
  assert.ok(entry.erased);
  assert.throws(() => erase(3), /確かめてください/);
  assert.throws(() => erase(2, { revision }), /表示した後に/);
  assert.deepEqual(view().values, { purpose: '直した', scope: '三', excluded: '' });
});

test('読めない記録は捨てずに残し、新しく書けるようにする', (t) => {
  const { project, view, save } = sample(t);
  for (const value of [null, 'x', { purpose: 1 }, { purpose: '', scope: '', excluded: '' }]) {
    project.outline = value;
    assert.deepEqual([view().values.purpose, view().unreadable], ['', 1]);
    save({ purpose: '新しい目的' });
    assert.deepEqual([view().values.purpose, view().unreadable], ['新しい目的', 1]);
    assert.deepEqual(project.outline.broken, [value]);
  }
  project.outline.changes.push(null, { at: 1 });
  const { changes, unreadable } = view();
  assert.deepEqual([changes.length, unreadable], [1, 3]);
  save({ purpose: '次' });
  assert.deepEqual(
    view().changes.map((item) => item.index),
    [3, 0],
  );
});
