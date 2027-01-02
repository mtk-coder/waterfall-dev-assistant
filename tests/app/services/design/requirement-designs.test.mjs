import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matrix, traceSummary } from '../../../../app/services/review/traceability.mjs';
import { gateSummary, gateTool, phaseGate } from '../../../../app/services/tasks/phase-gate.mjs';
import { confirmSpecs, checkOverview } from '../../../../app/services/design/spec-checks.mjs';
import { saveLink } from '../../../../app/services/design/requirement-links.mjs';
import {
  designState,
  readMentions,
  requirementDesigns,
  requirementEvidence,
  requirementList,
} from '../../../../app/services/design/requirement-designs.mjs';
import { fiveRows, requirementCase } from '../../../helpers/requirement-trace.mjs';

const reasonsIn = (text) =>
  Object.fromEntries([...readMentions(text)].map(([code, { reason }]) => [code, reason]));
// 要件ごとの、設計の状態と理由。
function look(app, specId) {
  const found = requirementDesigns(app.project);
  return Object.fromEntries(
    app.project.requirements
      .filter((row) => row.status === 'confirmed' && (!specId || row.specId === specId))
      .map((row) => {
        // 1つの仕様書の中で見分けられるよう、文の先頭で表す。
        const relations = found.of(found.specs.flatMap(({ rows }) => rows).find((r) => r.id === row.id));
        const reasons = [...relations.values()].flatMap(({ reason }) => reason ?? []);
        return [row.text, [designState(relations), ...reasons].join(' ')];
      }),
  );
}
const codes = (...rows) => rows.map(([code, text]) => '- ' + code + ' ' + text + '\n').join('');
const review = (app, doc) => {
  const { version } = checkOverview(app.project).designs[doc.id];
  confirmSpecs(app.project, { id: doc.id, version, specs: checkOverview(app.project).specs }, app.db);
};

test('5要件のうち1件だけの設計で「設計なし 4件」と出し、R-1 と R-12 を区別する', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  assert.deepEqual(requirementEvidence(app.project), []);
  app.confirm(spec);
  const doc = app.design([spec], '画面は R-1 を満たす。');
  const [row, ...rest] = requirementEvidence(app.project);
  assert.deepEqual(rest, []);
  assert.deepEqual(
    [row.kind, row.state, row.reason, row.id],
    ['requirementDesign', '不足', '要件 5件中、設計なし 4件', spec.id],
  );
  doc.content = '画面は R-12 を満たす。';
  assert.match(requirementEvidence(app.project)[0].reason, /設計なし 5件/);
  doc.content = 'Ｒ－１、R-2、(R-3)、R-4の画面、r-5。';
  assert.deepEqual(
    [row.state, requirementEvidence(app.project)[0].state, requirementEvidence(app.project)[0].reason],
    ['不足', '確認済み', '要件 5件すべてに設計あり'],
  );

  const many = requirementCase();
  const long = many.write(Array.from({ length: 12 }, (_, i) => '- 機能' + (i + 1) + 'の説明\n').join(''));
  many.confirm(long);
  many.design([long], 'R-12 を扱う。');
  const states = Object.values(look(many));
  assert.deepEqual([states[0], states[11], states.filter((s) => s === 'なし').length], ['なし', 'あり', 11]);
});

test('言葉の近くにある番号や、コードとコメントの中だけの番号は、確かとしない', () => {
  const text = [
    '# 設計',
    'R-1 の画面を示す。R-2 は対象外とする。',
    '- R-3は別途決める',
    '## 対象外',
    '- R-4',
    '### 補足',
    'R-5 の説明',
    '## R-6 の詳細',
    '次の要件は扱わない：',
    '- R-7',
    '## 画面',
    '| 要件 | 画面 |',
    '|---|---|',
    '| R-8 | 一覧 |',
    '```',
    'R-9',
    '```',
    '<!-- R-10 -->',
    'R-2 の一覧も示す。',
  ].join('\n');
  const found = reasonsIn(text);
  for (const code of ['R-1', 'R-2', 'R-6', 'R-8']) assert.equal(found[code], null, code);
  for (const code of ['R-3', 'R-4', 'R-5', 'R-7']) assert.match(found[code], /対象外/, code);
  for (const code of ['R-9', 'R-10']) assert.match(found[code], /コード/, code);
  assert.deepEqual(readMentions(text).get('R-2').lines, [2, 19]);
});

test('番号を振り直した後は、前の番号か今の番号かを推測せず、確かめてもらう', () => {
  const app = requirementCase();
  const spec = app.write(codes(['REQ-01', '登録できる'], ['REQ-02', '検索できる']));
  app.confirm(spec);
  const doc = app.design([spec], 'REQ-01 と REQ-02 の画面。');
  assert.deepEqual(Object.values(look(app)), ['あり', 'あり']);
  // 先頭に1行を足して番号を振り直し、番号だけが変わった要件を引き継ぐ。
  app.rewrite(spec, codes(['REQ-01', '予約できる'], ['REQ-02', '登録できる'], ['REQ-03', '検索できる']));
  assert.ok(Object.values(look(app)).every((text) => text.startsWith('要再確認')));
  const ids = app.list(spec).confirmed.map(({ id }) => id);
  app.edit(spec, { action: 'carryAll', ids });
  app.confirm(spec);
  const now = look(app);
  for (const text of ['REQ-01 予約できる', 'REQ-02 登録できる', 'REQ-03 検索できる'])
    assert.match(now[text], /^要再確認 同じ番号を/, text);
  // 設計書を見直しても、同じ番号を2つの要件が持つ間は決めない。
  review(app, doc);
  assert.match(look(app)['REQ-02 登録できる'], /^要再確認 同じ番号を/);
});

test('番号が重なる行と、取り下げた要件の番号は、確かとしない', () => {
  const app = requirementCase();
  const spec = app.write(codes(['REQ-1', '登録できる'], ['REQ-1', '検索できる'], ['F-01-02', '予約']));
  app.confirm(spec);
  app.design([spec], 'REQ-1、F-01-02、F-01 の画面。');
  const now = look(app);
  assert.match(now['REQ-1 登録できる'], /同じ番号/);
  assert.match(now['REQ-1 検索できる'], /同じ番号/);
  assert.equal(now['F-01-02 予約'], 'あり');

  const other = requirementCase();
  const doc = other.write(codes(['REQ-1', '登録できる']));
  other.confirm(doc);
  other.design([doc], 'REQ-1 の画面。');
  other.edit(doc, { action: 'withdraw', id: other.requirement('登録').id });
  other.rewrite(doc, codes(['REQ-1', '予約できる']));
  other.confirm(doc);
  assert.match(look(other)['REQ-1 予約できる'], /^要再確認 同じ番号/);
});

test('出典にした仕様書の番号だけで決め、別の仕様書の同じ番号と混ぜない', () => {
  const app = requirementCase();
  const first = app.write(codes(['REQ-1', '登録できる']), '貸出');
  const second = app.write(codes(['REQ-1', '通知する']), '通知');
  app.confirm(first);
  app.confirm(second);
  app.design([second], 'REQ-1 の画面。');
  assert.deepEqual(look(app), { 'REQ-1 登録できる': 'なし', 'REQ-1 通知する': 'あり' });
  app.design([first, second], 'REQ-1 の画面。');
  const now = look(app);
  assert.match(now['REQ-1 登録できる'], /^要再確認/);
  assert.match(now['REQ-1 通知する'], /^あり/);
});

test('要件の文が変わったら要再確認とし、引き継いだ後は設計書を見直すまで戻さない', () => {
  const app = requirementCase();
  const spec = app.write(codes(['REQ-1', '期限は14日'], ['REQ-2', '検索できる']));
  app.confirm(spec);
  const doc = app.design([spec], 'REQ-1 と REQ-2 の画面。');
  app.rewrite(spec, codes(['REQ-1', '期限は7日'], ['REQ-2', '検索できる']));
  assert.match(look(app)['REQ-1 期限は14日'], /^要再確認 要件の文が変わったか/);
  assert.equal(look(app)['REQ-2 検索できる'], 'あり', '文が変わらない要件には広げない');
  const { id, now } = app.list(spec).confirmed.find(({ state }) => state === 'changed');
  app.edit(spec, { action: 'carry', id, key: now.key });
  assert.match(look(app)['REQ-1 期限は7日'], /^要再確認 .*見直した記録がありません/);
  assert.equal(look(app)['REQ-2 検索できる'], 'あり');
  review(app, doc);
  assert.equal(look(app)['REQ-1 期限は7日'], 'あり');
  // 見直した後に、ほかの行だけが変わっても、もう一度は求めない。
  app.rewrite(spec, codes(['REQ-1', '期限は7日'], ['REQ-2', '検索できる'], ['REQ-3', '予約']));
  assert.equal(look(app)['REQ-1 期限は7日'], 'あり');
  // 記録がなければ、見直したとはみなさない。
  delete app.project.designChecks;
  assert.match(look(app)['REQ-1 期限は7日'], /^要再確認/);
});

test('人が選んだ分は、要件の文が変わると確かめ直しを求め、設計書の本文の変更では求めない', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const doc = app.design([spec]);
  const row = app.requirement('14日');
  const save = (status) =>
    saveLink(app.db, app.project, {
      ...{ requirement: row, targetId: doc.id, column: 'design', content: 'x', status },
    });
  save('linked');
  assert.equal(look(app)[row.text], 'あり');
  doc.content = '書き直した設計';
  assert.equal(look(app)[row.text], 'あり');
  doc.content = ' ';
  assert.match(look(app)[row.text], /^要再確認 設計書の本文がありません/);
  doc.content = '設計の本文';
  save('excluded');
  doc.content = 'R-3 の画面';
  assert.equal(look(app)[row.text], 'なし', '扱わないと決めた番号は、自動で戻さない');
  save('cleared');
  assert.equal(look(app)[row.text], 'あり');
  doc.content = '設計の本文';
  save('linked');
  app.rewrite(spec, fiveRows.replace('14日', '7日'));
  const [{ key }] = app.list(spec).candidates;
  app.edit(spec, { action: 'carry', id: row.id, key });
  assert.match(look(app)['返却期限は7日とする'], /^要再確認 設計書を選んだ後に、要件の文が変わりました/);
  // 出典から外すと数えず、戻すと選んだ分も戻る。
  app.project.documents.find(({ id }) => id === doc.id).specIds = [];
  assert.equal(look(app)['返却期限は7日とする'], 'なし');
});

test('設計書との対応は、対応表・Tool・AI 用の集計を変えず、確定していない案件の工程確認も変えない', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.design([spec], 'R-1 の画面。');
  const [task] = app.project.tasks;
  const shared = () =>
    JSON.stringify([
      matrix(app.project),
      traceSummary(app.project, task.id),
      gateTool(app.project),
      gateSummary(app.project),
      phaseGate(app.project, { shared: true }),
    ]);
  const before = shared();
  const gate = phaseGate(app.project);
  assert.ok(!JSON.stringify(gate).includes('requirementDesign'));
  app.confirm(spec);
  assert.equal(shared(), before);
  const now = phaseGate(app.project);
  const design = now.find(({ phase }) => phase === '設計');
  const added = design.evidence.pop();
  assert.deepEqual(
    [added.reason, added.ids, added.href],
    ['要件 5件中、設計なし 4件', [spec.id], '/traceability?view=matrix'],
  );
  assert.ok(!JSON.stringify(added).includes('備品'), '根拠に要件の文を残さない');
  design.counts = gate.find(({ phase }) => phase === '設計').counts;
  assert.deepEqual(now, gate, '設計のほかの行と、ほかの工程は同じ');
});

test('要件の一覧の文章に、ID・番号・文・状態・設計書を残し、中身が同じなら照合値を変えない', () => {
  const app = requirementCase();
  const empty = requirementList(app.project);
  assert.equal(empty.text, '確定した要件はありません。');
  const spec = app.write(fiveRows + '- ' + '長い文'.repeat(1500) + '\n');
  app.confirm(spec, ({ text }) => !text.startsWith('延滞は'));
  const doc = app.design([spec], 'R-1 の画面。R-2 は対象外。');
  app.edit(spec, { action: 'withdraw', id: app.requirement('14日').id });
  const list = requirementList(app.project);
  const { id } = app.requirement('登録');
  assert.ok(
    list.text.includes(
      'R-1　確定\n  備品を登録できる\n  ID　' + id + '\n  設計書　「貸出の設計」（' + doc.id + '）\n',
    ),
    list.text.slice(0, 600),
  );
  assert.match(list.text, /R-2\u3000確定[^]*設計書\u3000「貸出の設計」（DESIGN-[^）]+）\u3000要再確認/);
  assert.match(list.text, /R-3\u3000取り下げ\n {2}返却期限は14日とする/);
  assert.ok(list.text.includes('長い文'.repeat(1500)), '記録で省いた長い文も、全文を残す');
  assert.ok(!list.text.includes('延滞は翌日'), '対象外にした行は要件ではない');
  const value = () => requirementList(app.project).value;
  doc.title = '別の名前';
  app.rewrite(spec, '\n' + app.project.documents[0].content);
  assert.equal(value(), list.value, '行の移動と名前の変更だけでは変わらない');
  doc.content = 'R-1 と R-4 の画面。R-2 は対象外。';
  assert.notEqual(value(), list.value);
  doc.content = 'R-1 の画面。R-2 は対象外。';
  assert.equal(value(), list.value);
  app.edit(spec, { action: 'erase', id: app.project.requirements.find((r) => r.status === 'withdrawn').id });
  assert.notEqual(value(), list.value);
  assert.match(requirementList(app.project).text, /R-3\u3000取り下げ\n {2}（文は消去済み）/);
  app.project.requirements.push(null);
  assert.match(requirementList(app.project).text, /読めない要件の記録\u30001件/);
});

test('壊れた記録や削除した仕様書があっても、対応と工程確認を止めない', () => {
  const app = requirementCase();
  const spec = app.write(fiveRows);
  app.confirm(spec);
  const doc = app.design([spec], 'R-1 の画面。');
  Object.assign(app.project.requirements[0], { history: [null, { before: 1 }], marks: null });
  app.project.requirementLinks = [null, { column: 'design' }];
  app.project.designChecks = { [doc.id]: 1 };
  assert.equal(Object.values(look(app))[0], 'あり');
  assert.equal(requirementDesigns(app.project).unreadable, 2);
  doc.content = null;
  assert.equal(Object.values(look(app))[0], 'なし');
  app.project.documents = app.project.documents.filter(({ id }) => id !== spec.id);
  assert.deepEqual(requirementEvidence(app.project), []);
  assert.match(requirementList(app.project).text, /削除済み/);
});
