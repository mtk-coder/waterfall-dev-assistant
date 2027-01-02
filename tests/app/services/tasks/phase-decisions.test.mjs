import { test } from 'node:test';
import assert from 'node:assert/strict';
import { digest } from '../../../../app/core/patch.mjs';
import { textVersion } from '../../../../app/core/version.mjs';
import { saveLink } from '../../../../app/services/design/requirement-links.mjs';
import {
  editRequirements,
  overview as listRequirements,
} from '../../../../app/services/design/requirements.mjs';
import { specVersion } from '../../../../app/services/design/spec-checks.mjs';
import { editNonfunctional } from '../../../../app/services/design/nonfunctional.mjs';
import { applyInspection } from '../../../../app/services/inspection/checklists.mjs';
import { noteMaterials } from '../../../../app/services/inspection/materials.mjs';
import { checkSignoffs } from '../../../../app/services/projects/signoffs.mjs';
import {
  conditions,
  fingerprint,
  selectionConditions,
} from '../../../../app/services/testing/current.mjs';
import { sourceVersion } from '../../../../app/services/testing/proposals.mjs';
import { confirmation } from '../../../../app/services/security/standing.mjs';
import { gateSummary, gateTool } from '../../../../app/services/tasks/phase-gate.mjs';
import {
  decide,
  overview,
  pastEvidence,
  reasonLimit,
} from '../../../../app/services/tasks/phase-decisions.mjs';
import * as trace from '../../../../app/core/trace.mjs';
import { evidenceRecord } from '../../../helpers/phase-evidence.mjs';

// 4つの工程の根拠がそろった合成の案件。
function sample() {
  const specIds = ['SPEC-a'];
  const documents = [
    { id: 'SPEC-a', type: 'SPEC', title: '貸出の仕様', content: '貸し出す' },
    { id: 'DESIGN-a', type: 'DESIGN', title: '貸出の設計', specIds, content: '設計本文' },
    { id: 'FLOW-a', type: 'FLOW', title: '貸出の流れ', specIds, content: '流れ' },
  ];
  const steps = [{ id: 'STEP-a', title: '作る', dependsOn: [] }];
  const plans = [{ id: 'PLAN-a', title: '計画', specIds, sourceIds: ['DESIGN-a'], steps }];
  const tasks = [
    {
      id: 'TASK-a',
      title: '貸出を作る',
      stepId: 'STEP-a',
      planId: 'PLAN-a',
      status: 'done',
      dependsOn: [],
    },
  ];
  const patch = 'synthetic';
  const change = {
    id: 'CHANGE-a',
    title: '貸出の変更',
    taskId: 'TASK-a',
    specIds,
    status: 'applied',
    patch,
    digest: digest(patch),
    resultId: 'AI-a',
    targetVersion: 'v1',
    approvals: [{ changeId: 'CHANGE-a', digest: digest(patch) }],
  };
  const item = { id: 'ITEM-a', text: '入力' };
  const project = {
    id: 'P',
    toolSettings: { disabled: [], runner: { image: 'synthetic' } },
    documents,
    plans,
    tasks,
    records: [
      change,
      ...documents.map(({ id, title }) => ({ id, title, specIds })),
      ...tasks,
      ...plans,
    ],
    links: [],
    umlDiagrams: [{ id: 'UML-a', title: '全体図', content: 'graph' }],
    checklists: [
      { id: 'CHECKLIST-a', title: 'レビュー', items: [item], purpose: 'review' },
      { id: 'CHECKLIST-sec', title: '安全', items: [item], purpose: 'security' },
    ],
    inspections: [],
    designChecks: {
      'DESIGN-a': { projectId: 'P', specs: { 'SPEC-a': { version: specVersion(documents[0]) } } },
    },
    security: {
      tables: [{ id: 'TABLE-a', items: ['secretLog'] }],
      results: [],
    },
  };
  inspect(project, 'review');
  inspect(project, 'security');
  scan(project);
  const row = {
    id: 'TEST-a',
    title: '貸せる',
    changeId: change.id,
    designId: 'DESIGN-a',
    specIds,
    input: '備品1',
    expected: '貸出中',
    runs: [{ id: 'RUN-a', caseId: 'TEST-a', changeId: change.id, status: 'passed' }],
    status: 'passed',
  };
  project.testCases = [
    {
      ...row,
      sourceHash: fingerprint(project, change, 'DESIGN-a'),
      conditionsHash: conditions(row),
    },
  ];
  project.checklists[0].items[0].text = '入力';
  const items = Object.fromEntries(
    ['availability', 'performance', 'operation', 'migration', 'security', 'environment'].map(
      (key) => [key, { decision: 'unneeded', target: '', reason: '試作' }],
    ),
  );
  editNonfunctional(project, { revision: null, items });
  return project;
}
function inspect(project, purpose, status = 'pass') {
  const checklistId = purpose === 'review' ? 'CHECKLIST-a' : 'CHECKLIST-sec';
  const run = {
    id: 'INSPECTION-' + purpose + project.inspections.length,
    targetId: 'CHANGE-a',
    checklistId,
    purpose,
    targetHash: digest(JSON.stringify(project.records[0])),
    items: project.checklists
      .find((table) => table.id === checklistId)
      .items.map((item, i) => ({ ...item, status: Array.isArray(status) ? status[i] : status })),
  };
  project.inspections.push(run);
  return run;
}
function scan(project, findings = []) {
  project.security.results.push({
    id: 'SEC-' + project.security.results.length,
    changeId: 'CHANGE-a',
    changeDigest: project.records[0].digest,
    specIds: ['SPEC-a'],
    table: structuredClone(project.security.tables[0]),
    findings,
    scanned: [{ path: 'a.js', startLine: 1, endLine: 2 }],
  });
}

function desk(project = sample(), db = { displayName: '田中' }) {
  const bodies = new Map();
  const kept = [];
  const read = (id) => bodies.get(id);
  const look = () => overview(db, project, read).phases;
  const phase = (key) => look().find((row) => row.key === key);
  const judge = (key, input = {}) =>
    decide(
      db,
      project,
      { phase: key, result: 'done', reason: '', shown: phase(key).shown, ...input },
      ({ id, body }) => bodies.set(id, body),
      (...args) => kept.push(args),
    );
  const all = () => ['requirements', 'design', 'build', 'test'].map((key) => judge(key));
  // 工程ごとに、変わったと示す対象だけを返す。
  const changed = () =>
    Object.fromEntries(
      look()
        .filter((row) => row.changes.length)
        .map((row) => [row.key, row.changes.map((item) => item.label + item.text)]),
    );
  return { project, db, bodies, kept, read, look, phase, judge, all, changed };
}

test('4つの工程の判定を、理由・日時・名前・根拠・資料の版とともに残す', () => {
  const { project, bodies, phase, all, judge, changed, db, read } = desk();
  for (const key of ['requirements', 'design', 'build', 'test'])
    assert.deepEqual([phase(key).reasonRequired, phase(key).decisions], [false, []], key);
  const rows = all();
  assert.deepEqual(changed(), {});
  assert.deepEqual(
    rows.map((row) => Object.keys(row.materials)),
    [['SPEC-a'], ['SPEC-a', 'DESIGN-a', 'FLOW-a', 'UML-a'], [], []],
  );
  for (const row of rows) {
    assert.match(row.id, /^GATE-/);
    assert.match(row.at, /^\d{4}-.*Z$/);
    assert.equal(row.name, '田中');
    assert.ok(bodies.has(row.id));
  }
  assert.deepEqual(phase('design').decisions[0].counts, ['設計　確認済み 1件']);
  // やり直しは新しい判定として足し、以前の判定は1文字も変えない。
  const saved = JSON.stringify(project.phaseDecisions);
  db.displayName = '佐藤';
  judge('design', { result: 'rejected', reason: ' 図が足りない\n見直す ' });
  assert.equal(JSON.stringify(project.phaseDecisions.slice(0, 4)), saved);
  assert.deepEqual(
    phase('design').decisions.map((row) => [row.label, row.reason, row.name]),
    [
      ['差し戻し', '図が足りない\n見直す', '佐藤'],
      ['完了', '', '田中'],
    ],
  );
  const past = pastEvidence(project, rows[1].id, read);
  assert.deepEqual(past.rows, [
    { phase: '設計', state: '確認済み', reason: '本文あり', targets: ['貸出の設計'] },
  ]);
  assert.throws(() => pastEvidence(project, 'GATE-x', read), /見つかりません/);
  // 前の工程が差し戻しでも判定でき、どの工程かを示す。
  assert.deepEqual(phase('design').undecided, []);
  assert.deepEqual(phase('build').undecided, ['設計（差し戻し）']);
  judge('test');
});

test('確認済みでない根拠があるときだけ理由を求め、表示と違えば残さない', () => {
  const empty = desk({ id: 'P', documents: [], records: [], links: [], tasks: [], plans: [] }, {});
  assert.deepEqual(empty.phase('test').undecided, [
    '要件定義（未判定）',
    '設計（未判定）',
    '製造（未判定）',
  ]);
  for (const reason of ['', ' \n'])
    assert.throws(() => empty.judge('test', { reason }), /理由を書いてください/);
  assert.equal(empty.judge('test', { result: 'conditional', reason: '手で確かめた' }).name, null);

  const { project, phase, judge } = desk();
  for (const input of [
    { result: 'ok' },
    { result: 'toString' },
    { phase: 'release' },
    { reason: undefined },
    { reason: 'あ'.repeat(reasonLimit + 1) },
    { reason: '\ud800' },
  ])
    assert.throws(() => judge('build', input));
  const { shown } = phase('build');
  project.tasks[0].status = 'pending';
  assert.throws(() => judge('build', { shown, reason: '理由' }), /表示した後に/);
  project.tasks[0].status = 'done';
  judge('build', { shown });
  // 別の画面で先に判定した場合や、二重に送った場合も、見ていない判定の上には足さない。
  assert.throws(() => judge('build', { shown }), /表示した後に/);
  assert.equal(project.phaseDecisions.length, 1);
  project.toolSettings = { disabled: ['check_phase_gate'] };
  assert.throws(() => judge('build', { shown: null }), /オフ/);
  assert.equal(phase('build').gate, null);
  assert.equal(phase('build').decisions.length, 1);
});

test('中身も状態も同じなら、変更ありにしない', () => {
  const cases = {
    'テストを再実行して、また成功した': (p) =>
      p.testCases[0].runs.push({ id: 'RUN-b', caseId: 'TEST-a', status: 'passed' }),
    '同じ観点表で確認し直し、また適合した': (p) => inspect(p, 'review'),
    '人のセキュリティ確認をやり直し、また適合した': (p) => inspect(p, 'security'),
    '同じ範囲を再検査し、また指摘がなかった': (p) => scan(p),
    表示名だけが変わった: (p, db) => (db.displayName = '別人'),
    判定の日時と名前だけが変わった: (p) =>
      p.phaseDecisions.forEach((row) => Object.assign(row, { at: 'x', name: '別人' })),
    確認の記録の日時と名前だけが変わった: (p) =>
      (p.signoffs = [{ kind: 'approve', targetId: 'CHANGE-a', at: 'x', name: '別人' }]),
    仕様を確認した日時だけが変わった: (p) =>
      (p.designChecks['DESIGN-a'].specs['SPEC-a'].confirmedAt = 'x'),
    '資料・計画・タスク・ケースの名前だけが変わった': (p) => {
      for (const row of [...p.documents, ...p.umlDiagrams, ...p.plans, ...p.tasks, ...p.testCases])
        row.title += '（改）';
    },
    行末の空白と改行コードだけが変わった: (p) => (p.documents[0].content = '貸し出す  \r\n'),
    非機能要件を同じ内容で保存した: (p) =>
      editNonfunctional(p, {
        revision: p.nonfunctional.revision,
        items: p.nonfunctional.items,
      }),
    作業を中断した: (p) => (p.tasks[0].checkpoint = { checked: [], remaining: [] }),
  };
  for (const [name, edit] of Object.entries(cases)) {
    const { project, db, all, changed } = desk();
    all();
    edit(project, db);
    assert.deepEqual(changed(), {}, name);
  }
});

test('中身・対象・状態のどれか1つが変われば、その工程だけに何が変わったかを示す', () => {
  const extra = { id: 'DESIGN-b', type: 'DESIGN', title: '別', content: '別', specIds: ['SPEC-a'] };
  const cases = [
    [
      '仕様書の本文',
      (p) => (p.documents[0].content = '返す'),
      {
        requirements: ['仕様書「貸出の仕様」内容が変わりました'],
        design: [
          '仕様書「貸出の仕様」内容が変わりました',
          '設計書「貸出の設計」設計：確認済み 1件 → 要再確認 1件',
        ],
      },
    ],
    [
      '非機能要件の目標',
      (p) => (p.nonfunctional.items.security.reason = '社内だけ'),
      { requirements: ['非機能要件「セキュリティ」内容が変わりました'] },
    ],
    [
      '設計書の本文',
      (p) => (p.documents[1].content = '別'),
      /^{"design":.*設計書「貸出の設計」内容/,
    ],
    [
      '図の本文',
      (p) => (p.documents[2].content = '別'),
      { design: ['フロー図「貸出の流れ」内容が変わりました'] },
    ],
    [
      'UML の図',
      (p) => (p.umlDiagrams[0].content = '別'),
      { design: ['UML の図「全体図」内容が変わりました'] },
    ],
    ['図の削除', (p) => (p.umlDiagrams = []), { design: ['UML の図「全体図」削除されました'] }],
    [
      '設計書の追加',
      (p) => {
        p.documents.push(extra);
        p.records.push({ id: extra.id, title: extra.title, specIds: extra.specIds });
      },
      { design: ['設計書「別」対象に加わりました'] },
    ],
    [
      '計画の工程',
      (p) => (p.plans[0].steps[0].title = '作り直す'),
      { build: ['実装計画「計画」内容が変わりました'] },
    ],
    [
      'タスクの作業内容',
      (p) => (p.tasks[0].description = '別の作業'),
      { build: ['タスク「貸出を作る」内容が変わりました'] },
    ],
    [
      'タスクの状態',
      (p) => (p.tasks[0].status = 'in_progress'),
      { build: ['タスク「貸出を作る」タスク：確認済み 1件 → 不足 1件'] },
    ],
    [
      'レビューの不適合',
      (p) => inspect(p, 'review', 'fail'),
      { build: ['変更案「貸出の変更」レビュー：確認済み 1件 → 失敗 1件'] },
    ],
    [
      '観点表の項目',
      (p) => (p.checklists[0].items = [{ id: 'ITEM-a', text: '別の観点' }]),
      { build: ['変更案「貸出の変更」レビュー：確認済み 1件 → 古い結果 1件'] },
    ],
    [
      '検査の指摘',
      (p) => scan(p, [{ path: 'a.js', line: 1, item: 'secretLog' }]),
      { build: ['変更案「貸出の変更」セキュリティ：確認済み 2件 → 失敗 1件、確認済み 1件'] },
    ],
    [
      'テストの失敗',
      (p) => {
        p.testCases[0].runs.push({ id: 'RUN-b', caseId: 'TEST-a', status: 'failed' });
        p.testCases[0].status = 'failed';
      },
      { test: ['テストケース「貸せる」テスト：確認済み 1件 → 失敗 1件'] },
    ],
    [
      'テストの条件',
      (p) => (p.testCases[0].expected = '貸出不可'),
      { test: ['テストケース「貸せる」内容が変わりました、テスト：確認済み 1件 → 古い結果 1件'] },
    ],
    [
      '変更案の差分',
      (p) => Object.assign(p.records[0], { patch: 'other', digest: digest('other') }),
      /"build":\["変更案「貸出の変更」内容が変わりました.*"test":\["変更案「貸出の変更」内容が/,
    ],
    [
      '反映前の試験の失敗',
      (p) => {
        const [row] = p.records;
        const receipt = { status: 'failed', basis: 'b', patchDigest: 'd', targets: ['t'] };
        row.lastTest = { ...receipt, conditions: selectionConditions(p, row, receipt) };
      },
      { build: ['変更案「貸出の変更」実装：直近の選択範囲の試験が失敗しました'] },
    ],
  ];
  for (const [name, edit, expected] of cases) {
    const { project, all, changed } = desk();
    all();
    edit(project);
    if (expected instanceof RegExp) assert.match(JSON.stringify(changed()), expected, name);
    else assert.deepEqual(changed(), expected, name);
  }
  // 元に戻れば、変更ありも消える。判定し直しても消える。
  const { project, all, changed, judge } = desk();
  all();
  project.documents[0].content = '返す';
  project.documents[0].content = '貸し出す';
  assert.deepEqual(changed(), {});
  project.umlDiagrams[0].content = '別';
  assert.deepEqual(Object.keys(changed()), ['design']);
  judge('design');
  assert.deepEqual(changed(), {});
});

test('根拠の文言が変わっても、変更ありにしない', () => {
  const { bodies, all, changed } = desk();
  all();
  for (const [id, body] of bodies) {
    const saved = JSON.parse(body);
    for (const row of saved.rows) row.reason = '以前の文言';
    bodies.set(id, JSON.stringify(saved));
  }
  assert.deepEqual(changed(), {}, '文言だけ');
});

test('壊れた判定があっても表示と記録を続け、読めないことを示して消さない', () => {
  for (const broken of [
    'こわれた値',
    { a: 1 },
    1,
    null,
    [null, { id: 'GATE-x', phase: 'design' }],
  ]) {
    const { project, db, read, phase, judge } = desk();
    project.phaseDecisions = broken;
    assert.ok(overview(db, project, read).unreadable > 0);
    assert.equal(phase('design').decisions.length, 0);
    judge('design');
    assert.equal(phase('design').decisions.length, 1);
    const kept = Array.isArray(broken) ? broken : [broken];
    assert.deepEqual(project.phaseDecisions.slice(0, kept.length), kept);
  }
  for (const body of [undefined, '', '{', 'null', '{}', '{"rows":1}']) {
    const { project, bodies, phase, judge, changed, read } = desk();
    const row = judge('design');
    bodies.set(row.id, body);
    assert.match(phase('design').notes[0], /一部を読めない/);
    assert.deepEqual(changed(), {});
    project.documents[0].content = '返す';
    assert.deepEqual(Object.keys(changed()), ['design']);
    assert.throws(() => pastEvidence(project, row.id, read), /根拠を読めません/);
    row.materials = null;
    assert.match(phase('design').notes[0], /確認できません/);
    assert.equal(phase('design').decisions.length, 1);
  }
});

test('判定を残しても、工程確認の集計と Tool の結果、ほかの記録は変わらない', () => {
  const { project, all, judge } = desk();
  const rest = () => JSON.stringify({ ...project, phaseDecisions: undefined });
  const before = [gateSummary(project), JSON.stringify(gateTool(project)), rest()];
  all();
  judge('test', { result: 'rejected', reason: '秘密の理由' });
  assert.deepEqual([gateSummary(project), JSON.stringify(gateTool(project)), rest()], before);
  // 判定の後も、確認の記録をそのまま続けられる。
  const run = applyInspection(
    project,
    {
      action: 'record',
      inspectionId: project.inspections[0].id,
      itemId: 'ITEM-a',
      status: 'pass',
      location: 'a.js',
      reason: '確認した',
    },
    trace,
  );
  assert.equal(run.items[0].status, 'pass');
});

// 工程確認の根拠の決め方を、ひととおり通す変化。名前は下の控えの見出しにも使う。
const only = (p, id) => p.documents.splice(0, Infinity, ...p.documents.filter((d) => d.id === id));
const index = (p, id) =>
  p.records.splice(
    p.records.findIndex((row) => row.id === id),
    1,
  );
const trial = (p, patchDigest = 'd') => {
  const [row] = p.records;
  const receipt = { status: 'failed', basis: 'b', patchDigest, targets: ['t'] };
  row.lastTest = { ...receipt, conditions: selectionConditions(p, row, receipt) };
};
const supersede = (p) => {
  const [old] = p.records;
  inspect(p, 'security', 'fail');
  scan(p, [finding(1)]);
  p.records.unshift({ ...structuredClone(old), status: 'superseded' });
  p.records[1].id = 'CHANGE-b';
  p.records[1].approvals[0].changeId = 'CHANGE-b';
};
const need = (id, phase, documentId) => ({ id, phase, title: '資料' + id.slice(5), documentId });
const confirmed = (p, more) => ({
  ...{ id: 'REQ-1', specId: 'SPEC-a', status: 'confirmed', number: 'R-1', code: null, marks: [] },
  ...{ text: p.documents[0].content, digest: textVersion(p.documents[0].content), history: [] },
  ...more,
});
const variants = {
  そのまま: () => {},
  要件に設計なし: (p) => (p.requirements = [confirmed(p)]),
  要件に設計あり: (p) => {
    p.requirements = [confirmed(p)];
    const { digest: version } = p.requirements[0];
    p.requirementLinks = [
      {
        ...{ requirementId: 'REQ-1', column: 'design', targetId: 'DESIGN-a', status: 'linked' },
        ...{ digest: version, content: 'x', history: [] },
      },
    ];
  },
  要件の文の変更: (p) => {
    variants.要件に設計あり(p);
    Object.assign(p.requirements[0], { text: '前の文', digest: textVersion('前の文') });
  },
  '必要な資料の不足・割り当て済み': (p) =>
    (p.requiredMaterials = ['requirements', 'design', 'build', 'test'].flatMap((key, i) => [
      need('NEED-' + i, key, null),
      need('NEED-x' + i, key, 'SPEC-a'),
    ])),
  割り当てた資料の削除: (p) => (p.requiredMaterials = [need('NEED-1', 'design', 'DESIGN-gone')]),
  必要な資料の本文が空: (p) => {
    p.documents[1].content = ' ';
    p.requiredMaterials = [need('NEED-1', 'test', 'DESIGN-a')];
  },
  必要な資料の本文を読めない: (p) => {
    p.documents[1].content = null;
    p.requiredMaterials = [need('NEED-1', 'test', 'DESIGN-a')];
  },
  必要な資料の記録を読めない: (p) => (p.requiredMaterials = [null]),
  資料の索引なし: (p) => ['SPEC-a', 'DESIGN-a'].forEach((id) => index(p, id)),
  資料の本文が空: (p) => p.documents.forEach((doc) => (doc.content = ' ')),
  資料の本文が文字でない: (p) => p.documents.forEach((doc) => (doc.content = null)),
  承認待ちのタスク: (p) => (p.tasks[0].status = 'awaiting_approval'),
  部分承認: (p) =>
    Object.assign(p.records[0], {
      status: 'proposed',
      approvals: [{ changeId: 'CHANGE-a', digest: 'x', blocks: [], files: [] }],
    }),
  人が確認済みにした検査: (p) => {
    scan(p, [finding(1)]);
    p.security.results.at(-1).confirmation = confirmation(p.records[0], p.security.tables[0]);
  },
  条件が足りないテストの候補: (p) => {
    const [row] = p.testCases;
    row.runs = [];
    row.proposal = { incomplete: true, specVersion: sourceVersion(p, row.specIds) };
    row.conditionsHash = conditions(row);
  },
  仕様書だけ: (p) => only(p, 'SPEC-a') && (p.plans = []),
  設計書だけ: (p) => only(p, 'DESIGN-a'),
  仕様の変更: (p) => (p.documents[0].content = '返す'),
  仕様の版の記録なし: (p) => (p.designChecks = {}),
  設計レビューの不適合: (p) => {
    const run = inspect(p, 'review', 'fail');
    const design = p.records.find((row) => row.id === 'DESIGN-a');
    run.targetId = design.id;
    run.targetHash = digest(JSON.stringify([design, p.documents[1]]));
  },
  計画の索引なし: (p) => index(p, 'PLAN-a'),
  計画の工程なし: (p) => (p.plans[0].steps = []),
  計画の出典の変更: (p) => (p.plans[0].material = { review: true }),
  計画の出典なし: (p) => (p.plans[0].sourceIds = []),
  タスクなし: (p) => (p.tasks = []),
  先行タスクが未完了: (p) => (p.tasks[0].dependsOn = ['TASK-b']),
  タスクの計画なし: (p) => (p.tasks[0].planId = 'PLAN-x'),
  タスクが途中: (p) => (p.tasks[0].status = 'pending'),
  タスクの状態が不明: (p) => (p.tasks[0].status = 'x'),
  変更案なし: (p) => index(p, 'CHANGE-a'),
  未承認: (p) => Object.assign(p.records[0], { status: 'proposed', approvals: [] }),
  承認の記録が合わない: (p) => (p.records[0].approvals[0].digest = 'x'),
  試験の失敗: (p) => trial(p),
  試験の条件の変更: (p) => trial(p) ?? (p.records[0].lastTest.conditions = 'x'),
  差分の変更: (p) => Object.assign(p.records[0], { patch: 'other', digest: digest('other') }),
  確認の記録なし: (p) =>
    Object.assign(p, { inspections: [], security: { tables: [], results: [] } }),
  レビューの不適合: (p) => inspect(p, 'review', 'fail'),
  レビューの途中: (p) => inspect(p, 'review', 'pending'),
  観点表の変更: (p) => p.checklists.forEach((table) => (table.items[0].text = '別')),
  人の確認の不適合: (p) => inspect(p, 'security', 'fail'),
  人の確認のやり直しが途中: (p) =>
    inspect(p, 'security', 'fail') && inspect(p, 'security', 'pending'),
  検査の指摘: (p) => scan(p, [finding(1)]),
  検査の根拠なし: (p) => delete p.security.results[0].changeDigest,
  検査表の変更: (p) => (p.security.tables[0].items = ['permission']),
  再提案: supersede,
  ケースなし: (p) => (p.testCases = []),
  ケースの根拠なし: (p) => delete p.testCases[0].sourceHash,
  ケースの条件の変更: (p) => (p.testCases[0].expected = '別'),
  ケースが未実行: (p) => (p.testCases[0].runs = []),
  テストの失敗: (p) => {
    p.testCases[0].runs.push({ id: 'RUN-b', caseId: 'TEST-a', status: 'failed' });
    p.testCases[0].status = 'failed';
  },
};
// 不適合・指摘・不足が混ざった案件。
function mixed() {
  const project = sample();
  for (const name of ['設計レビューの不適合', '試験の失敗', 'レビューの不適合', '検査の指摘'])
    variants[name](project);
  return project;
}

const twoItems = (p) => {
  for (const table of p.checklists) table.items.push({ id: 'ITEM-b', text: '出力' });
};
const finding = (line, path = 'a.js', item = 'secretLog') => ({ path, line, item });
const label = '変更案「貸出の変更」';

test('失敗や確認済みのまま中身が変われば、件数が同じでも示す', () => {
  const security = (text) => ({ build: [label + 'セキュリティ：' + text] });
  const review = (text) => ({ build: [label + 'レビュー：' + text] });
  const last = (p) => p.inspections.at(-1).items;
  const cases = [
    [
      '同じ記録の2項目目も不適合',
      (p) => inspect(p, 'review', ['fail', 'pass']),
      (p) => (last(p)[1].status = 'fail'),
      review('不適合の項目が変わりました（1件 → 2件）'),
    ],
    [
      '確認し直して不適合が減った',
      (p) => inspect(p, 'review', 'fail'),
      (p) => inspect(p, 'review', ['pass', 'fail']),
      review('不適合の項目が変わりました（2件 → 1件）'),
    ],
    [
      '別の項目の不適合に入れ替わった',
      (p) => inspect(p, 'review', ['fail', 'pass']),
      (p) => inspect(p, 'review', ['pass', 'fail']),
      review('不適合の項目が変わりました'),
    ],
    [
      '人のセキュリティ確認の不適合が増えた',
      (p) => inspect(p, 'security', ['fail', 'pass']),
      (p) => inspect(p, 'security', 'fail'),
      security('不適合の項目が変わりました（1件 → 2件）'),
    ],
    [
      '設計レビューの不適合が増えた',
      (p) => {
        const run = inspect(p, 'review', ['fail', 'pass']);
        const design = p.records.find((row) => row.id === 'DESIGN-a');
        run.targetId = design.id;
        run.targetHash = digest(JSON.stringify([design, p.documents[1]]));
      },
      (p) => (last(p)[1].status = 'fail'),
      { design: ['設計書「貸出の設計」設計：不適合の項目が変わりました（1件 → 2件）'] },
    ],
    [
      '指摘が増えた',
      (p) => scan(p, [finding(1)]),
      (p) => scan(p, [finding(1), finding(1), finding(2)]),
      security('指摘候補が変わりました（1件 → 3件）'),
    ],
    [
      '指摘が減った',
      (p) => scan(p, [finding(1), finding(2)]),
      (p) => scan(p, [finding(2)]),
      security('指摘候補が変わりました（2件 → 1件）'),
    ],
    [
      '別の種類の指摘に入れ替わった',
      (p) => scan(p, [finding(1)]),
      (p) => scan(p, [finding(1, 'a.js', 'permission')]),
      security('指摘候補が変わりました'),
    ],
    [
      '別のファイルの指摘に入れ替わった',
      (p) => scan(p, [finding(1)]),
      (p) => (p.security.results.at(-1).findings = [finding(1, 'b.js')]),
      security('指摘候補が変わりました'),
    ],
    [
      '観点の文を変えて確認し直し、適合した',
      () => {},
      (p) => {
        p.checklists[0].items[0] = { id: 'ITEM-a', text: '別の観点' };
        inspect(p, 'review');
      },
      review('観点表の項目が変わりました'),
    ],
    [
      '観点を減らして確認し直し、適合した',
      () => {},
      (p) => {
        p.checklists[1].items.pop();
        inspect(p, 'security');
      },
      security('観点表の項目が変わりました'),
    ],
    [
      '検査の項目を変えて検査し直し、指摘がなかった',
      () => {},
      (p) => {
        p.security.tables[0].items = ['permission'];
        scan(p);
      },
      security('検査表の項目が変わりました'),
    ],
  ];
  for (const [name, prepare, edit, expected] of cases) {
    const project = sample();
    twoItems(project);
    inspect(project, 'review');
    inspect(project, 'security');
    prepare(project);
    const { all, changed } = failing(project);
    all();
    assert.deepEqual(changed(), {}, name);
    edit(project);
    assert.deepEqual(changed(), expected, name);
  }
});

// 確認済みでない根拠があっても、理由を付けて4工程とも判定する。
function failing(project) {
  const made = desk(project);
  const all = () =>
    ['requirements', 'design', 'build', 'test'].map((key) => made.judge(key, { reason: '了承' }));
  return { ...made, all };
}

test('失敗のままでも、やり直して同じ結果なら変更ありにしない', () => {
  const same = {
    '行番号・理由・並び順だけが変わった': (p) => {
      scan(p, [finding(2), { ...finding(2), reason: '別' }, finding(1, 'a.js', 'permission')]);
      const run = inspect(p, 'review', ['fail', 'pass']);
      run.items[0].reason = '別の理由';
      run.items.reverse();
    },
    人のセキュリティ確認を始め直しただけ: (p) => inspect(p, 'security', 'pending'),
    表の名前と並び順だけが変わった: (p) => {
      for (const table of p.checklists) {
        table.title += '（改）';
        table.items.reverse();
      }
      p.security.tables[0].name = '別名';
    },
  };
  for (const [name, edit] of Object.entries(same)) {
    const project = sample();
    twoItems(project);
    inspect(project, 'review', ['fail', 'pass']);
    inspect(project, 'security', ['fail', 'pass']);
    project.security.tables[0].items.push('permission');
    scan(project, [finding(1, 'a.js', 'permission'), finding(1), finding(2)]);
    const { all, changed } = failing(project);
    all();
    edit(project);
    assert.deepEqual(changed(), {}, name);
  }
});

test('承認の記録が合わなくなった変化も、工程確認と同じ言葉で示す', () => {
  const { project, all, changed } = desk();
  all();
  project.records[0].approvals[0].digest = 'x';
  assert.match(changed().build.join(), /、実装：確認済み 1件 → 未確認 1件、/);
  // 比べるためだけの名前を、どの変化でも画面に出さない。
  const words = ['失敗', '古い結果', '要再確認', '不足', '未確認', '確認済み'];
  const projects = Object.values(variants).map((edit) => {
    const made = failing(sample());
    edit(made.project);
    return made;
  });
  for (const { all: judgeAll, project: judged, bodies } of projects) {
    judgeAll();
    for (const { project: after, db } of projects) {
      const next = { ...after, phaseDecisions: judged.phaseDecisions };
      const { phases } = overview(db, next, (id) => bodies.get(id));
      for (const text of phases.flatMap((row) => row.changes.map((c) => c.label + c.text))) {
        for (const [, word] of text.matchAll(/(?:：|→ |、)([^：→、（]+) \d+件/g))
          assert.ok(words.includes(word), text);
        assert.doesNotMatch(text, /undefined|null|object|[A-Z]{3,}-/, text);
      }
    }
  }
});

test('根拠の種類ごとの番号が違えば、その種類だけを比べず、ほかの変更は示す', () => {
  const edits = (p) => {
    scan(p, [finding(1)]);
    inspect(p, 'review', 'fail');
    p.tasks[0].status = 'pending';
    p.tasks[0].description = '別の作業';
    p.plans[0].steps[0].title = '作り直す';
  };
  const expected = [
    '実装計画「計画」内容が変わりました',
    'タスク「貸出を作る」内容が変わりました、タスク：確認済み 1件 → 不足 1件',
    label +
      'レビュー：確認済み 1件 → 失敗 1件、セキュリティ：確認済み 2件 → 失敗 1件、確認済み 1件',
  ];
  const look = (change) => {
    const { project, bodies, all, phase } = desk();
    const row = all()[2];
    const body = JSON.parse(bodies.get(row.id));
    change(body);
    bodies.set(row.id, JSON.stringify(body));
    assert.deepEqual(phase('build').changes, [], '更新しただけ');
    edits(project);
    const { changes, notes } = phase('build');
    return [changes.map((item) => item.label + item.text), notes];
  };
  assert.deepEqual(
    look(() => {}),
    [expected, []],
  );
  const scanOnly = [...expected.slice(0, 2), label + 'レビュー：確認済み 1件 → 失敗 1件'];
  const unscanned = (body) => (body.rows = body.rows.filter((row) => row.kind !== 'scan'));
  for (const change of [
    // 決め方が変わった種類、後から足した種類、後からなくした種類。
    (body) => (body.methods.rows.scan = 0),
    (body) => unscanned(body) && delete body.methods.rows.scan,
    (body) => unscanned(body) && (body.methods.rows.scan = 0),
  ]) {
    const [changes, notes] = look(change);
    assert.deepEqual(changes, scanOnly);
    assert.equal(notes.length, 1);
    assert.match(notes[0], /比べていません：自動検査。判定し直すと/);
  }
  const [changes, notes] = look((body) => {
    body.methods.rows.gone = 1;
    body.rows.push({
      phase: 'レビュー',
      kind: 'gone',
      state: '失敗',
      reason: '',
      ids: ['CHANGE-a'],
    });
    body.methods.contents.tasks = 0;
  });
  assert.deepEqual(changes, [
    expected[0],
    expected[1].replace('内容が変わりました、', ''),
    expected[2],
  ]);
  assert.match(notes[0], /タスクの作業内容/);
});

test('根拠の全文が想定外の形でも、4工程とも表示と判定を続ける', () => {
  const made = failing(mixed());
  const { project, bodies, all, look, judge, read } = made;
  const rows = all();
  let tried = 0;
  for (const { id, phase } of rows) {
    const body = bodies.get(id);
    const paths = [];
    const walk = (value, path) => {
      if (path.length) paths.push(path);
      if (value && typeof value === 'object')
        for (const key of Object.keys(value)) walk(value[key], [...path, key]);
    };
    walk(JSON.parse(body), []);
    for (const path of paths)
      for (const value of [null, 1, 'x', {}, [], [null], undefined]) {
        const broken = JSON.parse(body);
        path.slice(0, -1).reduce((at, key) => at[key], broken)[path.at(-1)] = value;
        bodies.set(id, JSON.stringify(broken));
        const name = phase + ' ' + path.join('.') + ' ' + JSON.stringify(value);
        assert.doesNotThrow(look, name);
        try {
          pastEvidence(project, id, read);
        } catch (error) {
          assert.match(error.message, /根拠を読めません/, name);
        }
        tried++;
      }
    bodies.set(id, JSON.stringify({ ...JSON.parse(body), rows: [null] }));
  }
  assert.ok(tried > 500, String(tried));
  for (const row of look()) assert.match(row.notes[0], /一部を読めない/);
  assert.equal(rows.length, 4);
  judge('test', { reason: '続ける' });
});

test('資料の版の一覧を読めない判定を、最新でなくても数えて知らせる', () => {
  const { project, db, read, all, judge } = desk();
  const count = () => overview(db, project, read).unsound;
  assert.equal(count(), 0);
  const [, design] = all();
  judge('design');
  assert.equal(count(), 0);
  design.materials = {};
  assert.equal(count(), 1);
  assert.deepEqual(
    overview(db, project, read).phases.flatMap((row) => row.notes),
    [],
  );
  project.toolSettings = { disabled: ['check_phase_gate'] };
  assert.equal(count(), 1, 'オフでも知らせる');
  project.phaseDecisions = design;
  assert.equal(count(), 1);
});

test('必要な資料の一覧を使い始めても以前の判定を変更ありにせず、使った後の変化は示す', () => {
  const { project, bodies, all, look, judge, changed, phase, read } = desk();
  // 必要な資料を調べる前のアプリが残した判定。
  for (const { id } of all()) {
    const body = JSON.parse(bodies.get(id));
    for (const key of Object.keys(body.methods.rows))
      if (key.startsWith('required')) delete body.methods.rows[key];
    delete body.methods.contents.required;
    delete body.contents.required;
    bodies.set(id, JSON.stringify(body));
  }
  assert.deepEqual(
    look().flatMap((row) => [...row.changes, ...row.notes]),
    [],
    '一覧が空なら何も出さない',
  );
  project.requiredMaterials = [
    need('NEED-1', 'design', null),
    need('NEED-2', 'test', 'DESIGN-a'),
    need('NEED-3', 'test', 'SPEC-a'),
  ];
  project.tasks[0].status = 'pending';
  assert.deepEqual(Object.keys(changed()), ['build'], 'ほかの種類の変更は隠さない');
  for (const key of ['design', 'test'])
    assert.match(phase(key).notes.join(), /比べていません：必要な資料。判定し直すと/);
  project.tasks[0].status = 'done';
  for (const key of ['requirements', 'design', 'build', 'test']) judge(key, { reason: '了承' });
  assert.deepEqual(changed(), {});
  assert.deepEqual(pastEvidence(project, project.phaseDecisions.at(-1).id, read).rows.at(-1), {
    phase: 'テスト',
    state: '確認済み',
    reason: '必要な資料「資料3」：登録済み',
    targets: ['貸出の仕様'],
  });
  const rows = project.requiredMaterials;
  const edit = (i, more) =>
    (project.requiredMaterials = rows.map((row, n) => (n === i ? { ...row, ...more } : row)));
  const cases = [
    [() => edit(0, { documentId: 'FLOW-a' }), { design: ['設計：不足 1件 → 確認済み 1件'] }],
    [() => edit(0, { title: '別の資料' }), { design: ['内容が変わりました'] }, '別の資料'],
    [
      () => edit(0, { phase: 'build' }),
      { design: ['対象から外れました'], build: ['対象に加わりました'] },
    ],
    [
      () => (project.requiredMaterials = [rows[0], rows[2]]),
      { test: ['対象から外れました'] },
      '資料2',
    ],
    [
      () => edit(1, { documentId: 'SPEC-a' }),
      { test: ['テスト：関係する対象が変わりました'] },
      '資料2',
    ],
    [
      () => edit(1, { documentId: 'DESIGN-gone' }),
      { test: ['テスト：確認済み 1件 → 不足 1件'] },
      '資料2',
    ],
  ];
  for (const [change, expected, title = '資料1'] of cases) {
    change();
    assert.deepEqual(
      changed(),
      Object.fromEntries(
        Object.entries(expected).map(([key, [text]]) => [
          key,
          ['必要な資料「' + title + '」' + text],
        ]),
      ),
    );
    project.requiredMaterials = rows;
    assert.deepEqual(changed(), {});
  }
  edit(0, { documentId: 'FLOW-a' });
  assert.equal(phase('design').changes[0].href, '/design?view=baselines&required=NEED-1');
});

test('要件に対応する設計書は、確定する前の判定を変更ありにせず、判定した後の変化を示す', () => {
  const { project, db, bodies, all, look, judge, changed, phase } = desk();
  const edit = (input) => {
    const { shown, candidates } = listRequirements(db, project, 'SPEC-a');
    const confirm = candidates.map(({ key }) => key);
    editRequirements(db, project, {
      ...{ specId: 'SPEC-a', shown, action: 'confirm', confirm, exclude: [] },
      ...input,
    });
  };
  const [spec, design] = project.documents;
  // 要件を調べる前のアプリが残した判定。
  for (const { id } of all()) {
    const body = JSON.parse(bodies.get(id));
    delete body.methods.rows.requirementDesign;
    bodies.set(id, JSON.stringify(body));
  }
  const silent = () => assert.deepEqual(look().flatMap((row) => [...row.changes, ...row.notes]), []);
  silent();
  edit();
  project.tasks[0].status = 'pending';
  assert.deepEqual(Object.keys(changed()), ['build'], 'ほかの種類の変更は隠さない');
  assert.match(phase('design').notes.join(), /比べていません：要件に対応する設計書。/);
  project.tasks[0].status = 'done';
  judge('design', { reason: '了承' });
  silent();
  const [row] = project.requirements;
  const link = (status) =>
    saveLink(db, project, {
      ...{ requirement: row, targetId: design.id, column: 'design', content: 'x', status },
    });
  link('linked');
  assert.deepEqual(changed(), { design: ['仕様書「' + spec.title + '」設計：不足 1件 → 確認済み 1件'] });
  link('cleared');
  assert.deepEqual(changed(), {});
  // 状態が「不足」のままでも、設計のない要件が入れ替わったことを示す。
  const other = { ...structuredClone(row), id: 'REQ-2', number: 'R-9', digest: 'f'.repeat(64) };
  project.requirements.push(other);
  assert.match(
    changed().design[0],
    /設計のない要件か、確かめる要件が変わりました（1件 → 2件）、確定した要件が変わりました/,
  );
  project.requirements.pop();
  assert.deepEqual(changed(), {});
});

test('割り当てた資料の本文が変われば4工程とも示し、空白・改行と改名では示さず、1つの資料を1行にまとめる', () => {
  const flow = (text) => 'フロー図「貸出の流れ」' + text;
  for (const key of ['requirements', 'design', 'build', 'test']) {
    const { project, judge, changed, phase } = desk();
    project.requiredMaterials = [need('NEED-1', key, 'FLOW-a'), need('NEED-2', key, 'FLOW-a')];
    const row = judge(key, { reason: '了承' });
    const doc = project.documents[2];
    assert.ok(row.materials['FLOW-a'], '使った版を残す');
    doc.content = '流れ  \r\n\r\n';
    doc.title = '流れの図';
    assert.deepEqual(changed(), {}, key);
    doc.title = '貸出の流れ';
    doc.content = '別の流れ';
    assert.deepEqual(changed(), { [key]: [flow('内容が変わりました')] });
    assert.match(phase(key).changes[0].href, /document=FLOW-a/);
    const lost = (text) => ({
      [key]: [
        flow(
          text +
            ['1', '2']
              .map((n) => '、必要な資料「資料' + n + '」は確認済み 1件 → 不足 1件')
              .join(''),
        ),
      ],
    });
    doc.content = ' ';
    assert.deepEqual(changed(), lost('内容が変わりました'));
    project.documents.splice(2, 1);
    assert.deepEqual(changed(), lost('削除されました'));
    assert.equal(phase(key).changes[0].href, '/design?view=baselines&required=NEED-1');
    project.documents.push({ ...doc, content: '流れ' });
    assert.deepEqual(changed(), {});
    // 割り当てを替えたときは、必要な資料の行だけに示す。
    project.requiredMaterials = [need('NEED-1', key, 'DESIGN-a'), need('NEED-2', key, 'DESIGN-a')];
    assert.equal(changed()[key].length, 2);
    for (const text of changed()[key])
      assert.match(text, /^必要な資料「資料\d」.*関係する対象が変わりました$/);
  }
});

test('判定と同時に今の資料を基準の版として残し、どちらかが残せなければ判定もしない', () => {
  const { project, db, kept, read, phase, judge } = desk();
  const shown = () => overview(db, project, read).baseline;
  assert.deepEqual(
    { ...shown(), revision: undefined },
    { revision: undefined, count: 4, unreadable: 0 },
  );
  const title = phase('design').baselineTitle;
  assert.match(title, /^設計 \d{4}-\d\d-\d\d$/);
  const baseline = () => ({ title, revision: shown().revision });
  // 設計以外の工程でも、資料が変わっていれば固定しない。
  const old = baseline();
  project.documents[2].content = '別の流れ';
  assert.throws(() => judge('test', { baseline: old }), /基準の版に残す資料、非機能要件、要件の一覧のどれかが変わり/);
  project.documents[2].content = '流れ';
  for (const bad of [{ ...old, title: ' ' }, { ...old, title: 'a\nb' }, { title }, 'x', true])
    assert.throws(() => judge('design', { baseline: bad }));
  assert.deepEqual([project.phaseDecisions, project.baselines, kept], [undefined, undefined, []]);

  const row = judge('design', { baseline: old });
  const [made] = project.baselines;
  assert.deepEqual([row.baselineId, made.title, made.name], [made.id, title, '田中']);
  assert.deepEqual(
    made.items.map(({ id, version }) => [id, version]),
    Object.entries(row.materials),
    '判定と基準の版が、同じ版を指す',
  );
  assert.equal(kept.length, 1);
  assert.deepEqual(phase('design').changes, []);
  assert.deepEqual(phase('design').decisions[0].baseline, { title, released: false });
  assert.equal(phase('design').baselineTitle, title + '（2）');
  made.released = { reason: '作り直す' };
  assert.equal(phase('design').decisions[0].baseline.released, true);
  project.baselines = [null];
  assert.equal(phase('design').decisions[0].baseline, null);
  // 選ばなければ、判定だけを残す。
  assert.equal(Object.hasOwn(judge('design'), 'baselineId'), false);
  assert.deepEqual(project.baselines, [null]);
});

test('根拠の決め方を変えたら、番号を上げ忘れていないかを確かめる', () => {
  const now = {};
  const base = {};
  for (const [name, edit] of Object.entries(variants)) {
    const project = sample();
    edit(project);
    const { phases } = overview({}, project, () => null);
    const lines = {};
    const methods = {};
    const bodies = [];
    for (const { key, shown } of phases)
      decide({}, project, { phase: key, result: 'done', reason: 'x', shown }, ({ body }) =>
        bodies.push(JSON.parse(body)),
      );
    for (const body of bodies) {
      Object.assign(methods, body.methods.rows);
      for (const key of Object.keys(body.methods.rows)) lines[key] ??= [];
      for (const { kind, state, ids, basis } of body.rows) {
        if (!kind) assert.deepEqual(ids, [], '対象のある根拠には種類が要る');
        else
          lines[kind].push(
            [
              state,
              ...ids,
              ...(basis ? [basis.count, basis.items.slice(0, 4), basis.found.slice(0, 4)] : []),
            ].join(' '),
          );
      }
      for (const [key, group] of Object.entries(body.contents)) {
        methods['内容 ' + key] = body.methods.contents[key];
        lines['内容 ' + key] = [digest(JSON.stringify(group)).slice(0, 8)];
      }
    }
    for (const [key, rows] of Object.entries(lines)) {
      const text = rows.join('、') || 'なし';
      now[key] ??= { 番号: methods[key] };
      base[key] ??= text;
      if (name === 'そのまま' || text !== base[key]) now[key][name] = text;
    }
  }
  const help =
    'の決め方が控えと違います。番号（evidenceKinds・contentKinds の method）を1つ増やしてから控えを直してください。' +
    '状態の判定の誤りを直して、隠れていた問題が見えるようになる場合だけは、番号を増やさずに控えを直します。今の値：';
  for (const key of new Set([...Object.keys(evidenceRecord), ...Object.keys(now)]))
    assert.deepEqual(now[key], evidenceRecord[key], key + help + JSON.stringify(now[key]));
});

test('適合の後に付けた不適合は、判定の前からあった分も後から付けた分も「判定後に変更あり」に出す', () => {
  for (const [purpose, name] of [
    ['review', 'レビュー'],
    ['security', 'セキュリティ'],
  ]) {
    const { project, judge, changed, phase } = desk();
    const [item] = project.checklists[0].items;
    const sign = (run) => checkSignoffs.record({}, project, run, item.id);
    const first = project.inspections.find((run) => run.purpose === purpose);
    const second = inspect(project, purpose);
    sign(first);
    sign(second);
    judge('build');
    assert.deepEqual(changed(), {});
    first.items[0].status = 'fail';
    sign(first);
    const shown = { build: [new RegExp('変更案「貸出の変更」' + name + '：.*失敗 1件')] };
    const verify = () => {
      assert.deepEqual(Object.keys(changed()), ['build']);
      assert.match(changed().build.join(), shown.build[0]);
    };
    verify();
    // 直す前の版は、不適合を見落としたまま「確認済み」を根拠に残した。前後が分からない状態で再現する。
    const { signoffs } = project;
    delete project.signoffs;
    assert.equal(phase('build').reasonRequired, false);
    judge('build');
    assert.deepEqual(changed(), {});
    project.signoffs = signoffs;
    verify();
    // 不適合を含めて判定し直せば消え、適合に直ればその変化を出す。
    judge('build', { result: 'conditional', reason: '既知の問題' });
    assert.deepEqual(changed(), {});
    second.items[0].status = 'pass';
    sign(second);
    assert.match(changed().build.join(), new RegExp(name + '：.*失敗 1件 → '));
  }
});

test('関係する資料が変わった確認を、製造の判定の後の変更として示す', () => {
  const { project, judge, changed } = desk();
  const change = project.records[0];
  const spec = project.documents[0];
  judge('build');
  for (const run of project.inspections) Object.assign(run, noteMaterials(project, change));
  assert.deepEqual(changed(), {}, '控えを足しただけでは出さない');
  const before = spec.content;
  spec.content += '  \n';
  assert.deepEqual(changed(), {});
  spec.content = '変わった仕様';
  assert.match(changed().build.join(), /レビュー：確認済み 1件 → 要再確認 1件/);
  assert.match(changed().build.join(), /セキュリティ：.*要再確認 1件/);
  spec.content = before;
  assert.deepEqual(changed(), {});
});
