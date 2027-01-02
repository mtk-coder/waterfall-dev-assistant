import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { soundRequest, usedDigest } from '../../../../app/core/change-requests.mjs';
import { textVersion } from '../../../../app/core/version.mjs';
import {
  adoptedRequests,
  checkLink,
  createRequest,
  decideRequest,
  decisionReasonLimit,
  eraseReason,
  impactBase,
  linkEdit,
  overview,
  reopenRequest,
  requestLimits,
  updateRequest,
} from '../../../../app/services/projects/ledger.mjs';

function sample(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T00:00:00.000Z') });
  const spec = (id, title, content) => ({ id, type: 'SPEC', title, content });
  const project = {
    ...{ id: 'P', name: '合成案件', records: [], links: [] },
    documents: [spec('SPEC-1', '貸出', '7日'), spec('SPEC-2', '返却', '窓口')],
  };
  const db = { displayName: '田中', projects: [project] };
  const find = (id, version) => (version ? { no: 1, kept: true } : undefined);
  const view = () => overview(db, project, find);
  const run = (action, input) => {
    t.mock.timers.tick(1000);
    return action(db, project, input);
  };
  const create = (more) =>
    run(createRequest, {
      ...{ key: randomUUID(), title: '期限', content: '14日にする', specIds: ['SPEC-1'] },
      ...more,
    });
  const row = (id) => view().requests.find((item) => item.id === id);
  const decide = (id, decision, reason = '') =>
    run(decideRequest, { id, shown: row(id).shown, decision, reason });
  const reopen = (id, reason) => run(reopenRequest, { id, revision: row(id).revision, reason });
  const edit = (id, more) => {
    const { revision, title, content, reason, impact, specIds } = row(id);
    return run(updateRequest, { id, revision, title, content, reason, impact, specIds, ...more });
  };
  const save = (id, content, specId = 'SPEC-1') => {
    const doc = project.documents.find((item) => item.id === specId);
    const link = checkLink(project, { id, seen: textVersion(doc.content) }, specId);
    doc.content = content;
    t.mock.timers.tick(1000);
    return linkEdit(db, project, link);
  };
  return { db, project, view, run, create, row, decide, reopen, edit, save };
}

test('題名と依頼内容だけで登録でき、番号を使い回さず、長さと必須項目を確かめる', (t) => {
  const { db, project, view, create } = sample(t);
  assert.deepEqual([view().requests, view().unreadable, view().unsound], [[], 0, 0]);
  const made = create({ title: ' 期限 ', content: '一\r\n二\n', specIds: undefined });
  assert.match(made.id, /^CR-[0-9a-f-]{36}$/);
  assert.deepEqual(
    [made.number, made.title, made.content, made.specs, made.name],
    [1, '期限', '一\n二', [], '田中'],
  );
  for (const bad of [
    { title: ' ' },
    { title: '一\n二' },
    { title: 'x'.repeat(requestLimits.title + 1) },
    { content: '' },
    { content: 'x'.repeat(requestLimits.content + 1) },
    { reason: 1 },
    { impact: '\ud800' },
    { specIds: ['SPEC-x'] },
    { specIds: ['SPEC-1', 'SPEC-1'] },
    { specIds: 'SPEC-1' },
    { key: 'x' },
  ])
    assert.throws(() => create(bad), undefined, JSON.stringify(bad).slice(0, 80));
  assert.equal(project.changeRequests.length, 1);
  delete db.displayName;
  project.changeRequests.push({ id: 'CR-x', number: 7 });
  const next = create();
  assert.deepEqual([next.number, next.name], [8, null]);
  assert.deepEqual([view().requests.length, view().unreadable, view().unsound], [2, 1, 1]);
});

test('応答が届かずに同じ登録を送り直しても1件のままで、内容が違えば上書きしない', (t) => {
  const { project, create, decide } = sample(t);
  const key = randomUUID();
  const made = create({ key });
  decide(made.id, 'held');
  assert.equal(create({ key }).id, made.id);
  assert.throws(() => create({ key, title: '別' }), /すでに登録されています/);
  assert.equal(project.changeRequests.length, 1);
  assert.equal(project.changeRequests[0].history.length, 1);
});

test('採否は3つから選び、不採用には理由を求め、決めた後は取り消すまで変えられない', (t) => {
  const { project, create, row, decide, reopen, edit, run } = sample(t);
  const { id } = create();
  assert.equal(row(id).status, 'open');
  assert.throws(() => decide(id, 'reopened'), /選んでください/);
  assert.throws(() => decide(id, 'rejected', ' \n'), /不採用の理由/);
  assert.throws(() => decide(id, 'held', 'x'.repeat(decisionReasonLimit + 1)), /文字以内/);
  assert.throws(() => reopen(id, '間違い'), /まだ決まっていないか/);
  decide(id, 'held');
  assert.equal(row(id).status, 'held');
  const old = row(id).shown;
  decide(id, 'adopted', '必要');
  assert.throws(
    () => run(decideRequest, { id, shown: old, decision: 'adopted', reason: '必要' }),
    /表示した後に/,
  );
  assert.throws(() => decide(id, 'rejected', '不要'), /先に採否を取り消して/);
  assert.throws(() => edit(id, { title: '別' }), /先に採否を取り消して/);
  assert.throws(() => reopen(id, ''), /取り消す理由/);
  reopen(id, '押し間違い');
  assert.equal(row(id).status, 'open');
  decide(id, 'rejected', '不要');
  const { history } = row(id);
  assert.deepEqual(
    history.map(({ decision, reason, name }) => [decision, reason, name]),
    [
      ['rejected', '不要', '田中'],
      ['reopened', '押し間違い', '田中'],
      ['adopted', '必要', '田中'],
      ['held', '', '田中'],
    ],
  );
  assert.ok(soundRequest(project.changeRequests[0]));
});

test('採否の後に依頼を直すと採否の時の依頼を残し、その文は後から消せる', (t) => {
  const { project, create, row, decide, edit, run } = sample(t);
  const { id } = create({ content: '秘密の値' });
  decide(id, 'held', '秘密の理由');
  const before = row(id);
  edit(id, {});
  assert.equal(row(id).revision, before.revision, '同じ内容の保存では何も変えない');
  edit(id, { content: '直した' });
  edit(id, { content: 'さらに直した', specIds: ['SPEC-2'] });
  const [entry] = row(id).history;
  assert.equal(entry.request.content, '秘密の値');
  assert.deepEqual(entry.request.specs, [{ id: 'SPEC-1', title: '貸出' }]);
  const erase = { id, revision: row(id).revision, index: entry.index };
  for (const bad of [{}, { approved: true, index: 9 }, { approved: true, revision: 'x' }])
    assert.throws(() => run(eraseReason, { ...erase, ...bad }));
  run(eraseReason, { ...erase, approved: true });
  assert.doesNotMatch(JSON.stringify(project), /秘密/);
  const [after] = row(id).history;
  assert.deepEqual([after.decision, after.reason, after.request], ['held', null, null]);
  assert.ok(after.erased);
  edit(id, { content: '最後' });
  assert.equal(row(id).history[0].request, null, '消した後に写しを作り直さない');
  assert.equal(row(id).damaged, false);
});

test('表示した後に変更要求か対象の仕様書が変わったら、採否を記録しない', (t) => {
  const { project, create, row, edit, run } = sample(t);
  const { id } = create();
  const input = { id, shown: row(id).shown, decision: 'adopted' };
  const { revision } = row(id);
  project.documents[1].content = '関係のない変更';
  assert.equal(row(id).shown, input.shown);
  project.documents[0].content = '10日';
  assert.throws(() => run(decideRequest, input), /表示した後に/);
  // 依頼の文は、仕様書が変わっただけなら直せる。
  run(updateRequest, { id, revision, title: '期限', content: '直した', specIds: [] });
  assert.throws(() => edit(id, { revision }), /表示した後に/);
  assert.equal(project.changeRequests[0].history.length, 0);
});

test('採用した変更要求だけに直す前後の版を残し、最初の直す前の版を比較元にする', (t) => {
  const { db, project, create, row, decide, reopen, save, run } = sample(t);
  const { id, number } = create();
  const link = (input) => checkLink(project, input, 'SPEC-1');
  const seen = textVersion('7日');
  assert.throws(() => link({ id, seen }), /採用した状態ではなくなりました/);
  decide(id, 'adopted');
  assert.deepEqual(adoptedRequests(project), [{ id, number, title: '期限', specIds: ['SPEC-1'] }]);
  assert.throws(
    () => link({ id, seen: textVersion('古い') }),
    /別の画面でこの仕様書が変わりました/,
  );
  assert.throws(() => link(undefined), /見つかりません/);
  assert.throws(() => checkLink(project, { id, seen }, 'SPEC-2'), /対象にしていません/);
  assert.equal(save(id, '7日  \n'), null, '空白だけの違いでは残さない');
  save(id, '14日');
  const saved = save(id, '14日まで');
  assert.deepEqual(
    saved.edits.map(({ before, after }) => [before, after]),
    [
      [seen, textVersion('14日')],
      [textVersion('14日'), textVersion('14日まで')],
    ],
  );
  assert.equal(
    impactBase(saved, 'SPEC-1', () => ({ no: 1, kept: true })),
    seen,
  );
  assert.equal(
    impactBase(saved, 'SPEC-1', () => ({ no: 1, kept: false })),
    null,
  );
  const [spec] = row(id).specs;
  assert.deepEqual([spec.edits.length, spec.base.version, spec.untracked], [2, seen, false]);
  // 変更要求に残さず直した分は、あることだけを示す。
  project.documents[0].content = '別の画面の変更';
  assert.equal(row(id).specs[0].untracked, true);
  // 採否を取り消しても、残した版は消えない。
  reopen(id, '見直す');
  assert.deepEqual([row(id).specs[0].edits.length, row(id).specs[0].untracked], [2, false]);
  assert.deepEqual(adoptedRequests(project), []);
  project.documents.shift();
  assert.equal(row(id).specs[0].state, 'deleted');
  // 削除した仕様書が対象に残っていても、依頼を直せる。
  const { revision, title, content, specIds } = row(id);
  run(updateRequest, { id, revision, title, content: content + '。', specIds });
  assert.equal(row(id).specs[0].title, '貸出');
  assert.equal(overview(db, project, () => undefined).requests[0].specs[0].base.kept, false);
});

test('一部を読めない変更要求は、書き直して使う版の記録を失わないよう変えさせない', (t) => {
  const { project, view, create, row, decide, edit } = sample(t);
  const { id } = create();
  decide(id, 'adopted');
  const [saved] = project.changeRequests;
  saved.history[0].specs = [];
  assert.deepEqual([row(id).damaged, view().unsound], [true, 1]);
  const before = JSON.stringify(project.changeRequests);
  assert.throws(() => edit(id, {}), /一部を読めない/);
  assert.throws(() => decide(id, 'held'), /一部を読めない/);
  assert.deepEqual(adoptedRequests(project), []);
  assert.equal(JSON.stringify(project.changeRequests), before);
  for (const value of [null, 'x', { id: 'CR-1' }]) {
    project.changeRequests = value;
    assert.deepEqual([view().requests, view().unreadable, view().unsound], [[], 1, 1]);
  }
});

test('依頼を直したら、その前の採否すべてに当時の依頼が分かり、同じ依頼の写しは1つだけ持つ', (t) => {
  const { project, create, row, decide, reopen, edit, run } = sample(t);
  const { id } = create({ content: '依頼A' });
  decide(id, 'held');
  decide(id, 'adopted');
  reopen(id, '間違い');
  const shown = () =>
    row(id)
      .history.toReversed()
      .map(({ request, requestAt, requestErased }) =>
        request ? request.content : requestErased ? '消した' : requestAt,
      );
  assert.deepEqual(shown(), [null, null, undefined], '直す前は、今の依頼に対する採否');
  edit(id, { content: '依頼B' });
  assert.deepEqual(shown(), [1, '依頼A', undefined]);
  edit(id, { content: '依頼C' });
  assert.deepEqual(shown(), [1, '依頼A', undefined], '採否がなかった依頼の写しは作らない');
  decide(id, 'held');
  assert.deepEqual(shown(), [1, '依頼A', undefined, null]);
  edit(id, { content: '依頼D' });
  assert.deepEqual(shown(), [1, '依頼A', undefined, '依頼C']);
  const count = (text) => JSON.stringify(project.changeRequests).split(text).length - 1;
  assert.deepEqual(['依頼A', '依頼B', '依頼C', '依頼D'].map(count), [1, 0, 1, 1]);

  // 写しを消すと、同じ依頼に対する採否にも消したことを示し、後の依頼と取り違えない。
  run(eraseReason, { id, revision: row(id).revision, index: 1, approved: true });
  assert.deepEqual(shown(), ['消した', undefined, undefined, '依頼C']);
  assert.equal(count('依頼A'), 0);
  edit(id, { content: '依頼E' });
  assert.deepEqual(shown(), ['消した', undefined, undefined, '依頼C']);
  assert.equal(row(id).damaged, false);
});

test('先に理由の文を消した採否があっても、残りの採否の当時の依頼を示す', (t) => {
  const { create, row, decide, edit, run } = sample(t);
  const { id } = create({ content: '依頼A' });
  decide(id, 'held', '一');
  decide(id, 'held', '二');
  run(eraseReason, { id, revision: row(id).revision, index: 1, approved: true });
  edit(id, { content: '依頼B' });
  const [last, first] = row(id).history;
  assert.equal(first.request.content, '依頼A');
  assert.deepEqual([last.request, last.requestAt], [null, undefined], '文を消した記録には戻さない');
});

test('ほかの変更要求を読めないときは、残していない変更があるとは言い切らない', (t) => {
  const { project, create, row, decide, save } = sample(t);
  const [one, two] = [create().id, create().id];
  decide(one, 'adopted');
  decide(two, 'adopted');
  save(two, '14日');
  const shown = () => [row(one).specs[0].untracked, row(one).specs[0].unclear];
  assert.deepEqual(shown(), [false, false]);
  project.changeRequests[1].used = '';
  assert.deepEqual(shown(), [false, true]);
  project.documents[0].content = '7日';
  assert.deepEqual(shown(), [false, false], '変わっていなければ何も示さない');
});

test('変更要求が増えても、一覧1回の記録の検査は1件につき1度だけにする', (t) => {
  const { db, project, create, decide } = sample(t);
  for (let i = 0; i < 30; i++) decide(create({ specIds: ['SPEC-1', 'SPEC-2'] }).id, 'adopted');
  let reads = 0;
  for (const item of project.changeRequests) {
    const used = usedDigest(item);
    Object.defineProperty(item, 'used', { enumerable: false, get: () => (reads++, used) });
  }
  const { requests, unsound } = overview(db, project, () => undefined);
  assert.deepEqual([requests.length, unsound, reads], [30, 0, 30]);
});
