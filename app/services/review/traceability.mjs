import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { trackedFiles } from '../../core/ai-results.mjs';
import { judgements, tableChange, targetChanged } from '../inspection/checklists.mjs';
import { materialChange } from '../inspection/materials.mjs';
import { reviewCase, replacementKey, selectionConditions } from '../testing/current.mjs';
import { digest } from '../../core/patch.mjs';
import { absent } from '../../core/new-file.mjs';
import { designChecks } from '../design/spec-checks.mjs';

export const columns = {
  basic: '基本設計',
  detail: '詳細設計',
  implementation: '実装',
  test: 'テスト',
  review: 'レビュー',
};
// 版の記録がない古い設計書は、資料はあるため不足に数えず、記録がないことだけを示す。
const unrecorded = '版の記録なし';
export const complete = new Set(['資料あり', unrecorded, '反映済み', '合格']);
const checkStates = { stale: '要再確認', unrecorded };
function summarize(items, missing) {
  if (!items.length) return '未紐付け';
  for (const state of ['失敗', '古い結果', '要再確認'])
    if (items.some((i) => i.state === state)) return state;
  if (items.some((i) => i.state === unrecorded))
    items = items.map((i) => (i.state === '資料あり' ? { ...i, state: unrecorded } : i));
  if (missing || items.some((i) => i.state !== items[0].state)) return '部分';
  return items[0].state;
}
// 照合時に保存された本文の版と反映先の版を照合する。外部の検査環境は起動しない。
function outdated(project, r, docs) {
  if (r.chatCandidate) {
    const review = project.aiResults?.find(
      (a) =>
        a.resultId === r.chatCandidate.comparisonId &&
        a.projectId === project.id &&
        a.taskId === r.taskId,
    );
    if (!review?.snapshot?.evidence || review.selectedResultId !== r.resultId) return true;
    for (const e of review.snapshot.evidence) {
      if (!['spec', 'design'].includes(e.kind)) continue;
      const doc = docs.get(e.sourceId);
      if (!doc || digest(JSON.stringify([doc.title, doc.version, doc.content])) !== e.version)
        return true;
    }
  }
  if (r.expectedTargets) {
    try {
      if (!r.targetPaths?.length || r.expectedTargets.length !== r.targetPaths.length) return true;
      // 部分承認で保留中の新規ファイルは、まだ存在しないことが正しい版になる。
      const applied = r.targetPaths.filter((_, i) => r.expectedTargets[i] !== absent);
      const expected = r.expectedTargets.filter((value) => value !== absent);
      return (
        applied.length > 0 &&
        // Git が改行を変換する案件では、読み取る本文は LF、承認した版と実際のファイルは CRLF になる。
        trackedFiles(project, applied).some(
          ({ path, text }, i) =>
            digest(text) !== expected[i] &&
            digest(readFileSync(join(project.directory, path))) !== expected[i],
        )
      );
    } catch {
      return true;
    }
  }
  return false;
}
function selection(project, change, last) {
  if (
    !last.conditions ||
    !last.patchDigest ||
    !last.targets?.length ||
    !change.targetVersion ||
    !change.resultId ||
    !change.taskId ||
    typeof change.patch !== 'string'
  )
    return '未実施';
  if (
    digest(change.patch) !== change.digest ||
    last.conditions !== selectionConditions(project, change, last)
  )
    return '古い結果';
  return last.status === 'failed' && last.basis && project.toolSettings?.runner ? '失敗' : '未実施';
}
function receipt(project, r, state, lastTest) {
  if (state === '古い結果') return state;
  if (lastTest) return selection(project, r, lastTest);
  const last = r.approvals.at(-1).testReceipt;
  if (!last || !r.expectedTargets?.length) return '部分';
  if (
    last.conditions !==
      digest(JSON.stringify([project.id, r.taskId, r.resultId, project.toolSettings])) ||
    JSON.stringify(last.targets) !== JSON.stringify(r.expectedTargets)
  )
    return '古い結果';
  if (last.status !== 'passed') return last.status === 'failed' ? '失敗' : '未実施';
  return state === '反映済み' &&
    !last.basis &&
    r.approvals.every((a) => a.testReceipt?.status === 'passed')
    ? '合格'
    : '部分';
}
function implementation(change) {
  if (change.status === 'superseded') return '古い結果';
  if (!change.approvals?.length) return '未実施';
  if (
    change.approvals.some(
      (a) =>
        a.changeId !== change.id ||
        a.stepId !== change.stepId ||
        a.checklistId !== change.checklistId ||
        !a.blocks?.length ||
        !a.digest,
    ) ||
    !change.patch ||
    digest(change.patch) !== change.digest
  )
    return '古い結果';
  if (change.status === 'proposed') return '部分';
  const last = change.approvals.at(-1);
  return change.status === 'applied' &&
    last.digest === change.digest &&
    JSON.stringify(last.blocks) === JSON.stringify(change.blocks) &&
    JSON.stringify(last.files) === JSON.stringify(change.files)
    ? '反映済み'
    : '古い結果';
}
function review(project, run) {
  if (targetChanged(project, run)) return '古い結果';
  if (run.checklistId) {
    const table = project.checklists?.find(
      (t) => t.id === run.checklistId && t.purpose === 'review',
    );
    if (
      project.retiredChecklistIds?.includes(run.checklistId) ||
      !table?.items?.length ||
      table.items.length !== run.items.length ||
      run.items.some((i) => !table.items.some((t) => t.id === i.id && t.text === i.text))
    )
      return '古い結果';
  }
  if (materialChange(project, run)) return '要再確認';
  if (run.items.some((i) => i.status === 'fail')) return '失敗';
  if (!run.checklistId) return '未実施';
  const passed = run.items.filter((i) => i.status === 'pass' && i.reason && i.location).length;
  return !passed ? '未実施' : passed === run.items.length ? '合格' : '部分';
}
function test(row, last) {
  if (!last?.id || (last.status !== row.status && last.status !== 'failed')) return '未実施';
  return last.status === 'passed' ? '合格' : last.status === 'failed' ? '失敗' : '未実施';
}
function evidenceForChange(r) {
  const { taskId, status, blocks, approvals, files, patch, instructionId } = r;
  return [
    'タスク　' + (taskId ?? 'なし'),
    '反映履歴　' + (approvals?.length ?? 0) + '件',
    patch,
    '変更理由・対象範囲',
    describe({ taskId, instructionId, status, files, blocks, approvals }),
  ]
    .filter(Boolean)
    .join('\n');
}
const list = (rows) => new Map(rows.map((r) => [r.id, r]));
const describe = (value) => JSON.stringify(value, null, 2);

// 対応表の元になる対応と、その一部だけから状態を決める cellsOf を返す。要件ごとの表も同じ決まりを使う。
// 共通の仕様や観点表を経由して別計画へは広げない。
export function traceParts(project, planId = '') {
  const valid = (r) =>
    r &&
    !r.deleted &&
    !r.deletedAt &&
    (!Object.hasOwn(r, 'projectId') || r.projectId === project.id) &&
    !project.retiredIds?.includes(r.id);
  const records = list(project.records.filter(valid));
  const local = (rows) => (rows ?? []).filter((r) => valid(r) && records.has(r.id));
  const plans = local(project.plans);
  const plan = plans.find((p) => p.id === planId);
  if (planId && !plan) throw Error('計画を再選択してください。');
  const inPlan = (id) => (plan ? id === planId : !id || plans.some((p) => p.id === id));
  const tasks = list(
    local(project.tasks).filter(
      (t) =>
        inPlan(t.planId) && (!records.get(t.id).planId || records.get(t.id).planId === t.planId),
    ),
  );
  const docs = list(local(project.documents).filter((d) => d.id.startsWith(d.type + '-')));
  const specs = [...records.values()].filter(
    (r) => r.id.startsWith('SPEC-') && (!plan || plan.specIds?.includes(r.id)),
  );
  const targets = [];
  function add(column, r, state, evidence, scope = '', extra = {}) {
    targets.push({
      column,
      id: r.id,
      title: r.title,
      planId: scope ?? '',
      specIds: r.specIds ?? [],
      state,
      evidence,
      ...extra,
    });
  }
  const { check } = designChecks(project);
  for (const doc of docs.values()) {
    // 1つの設計書が複数の仕様に対応するため、確認の状態は仕様ごとに分ける。
    const specStates =
      doc.type === 'DESIGN' && doc.content?.trim()
        ? Object.fromEntries(
            check(doc).specs.flatMap((s) =>
              checkStates[s.state] ? [[s.id, checkStates[s.state]]] : [],
            ),
          )
        : undefined;
    if (doc.type === 'DESIGN')
      add('basic', doc, doc.content?.trim() ? '資料あり' : '未実施', doc.content, '', {
        specStates,
      });
    if (['DESIGN', 'FLOW', 'SEQ', 'CLASS'].includes(doc.type))
      add('detail', doc, doc.content?.trim() ? '資料あり' : '未実施', doc.content, '', {
        manualOnly: doc.type === 'DESIGN',
        specStates,
      });
  }
  const changes = new Map(),
    stale = new Set();
  for (const r of records.values()) {
    if (!r.id.startsWith('CHANGE-')) continue;
    const task = tasks.get(r.taskId);
    if (r.taskId && (!task || (r.planId && task.planId !== r.planId))) continue;
    const scope = task?.planId ?? r.planId ?? '';
    if (!inPlan(scope)) continue;
    changes.set(r.id, scope);
    const { taskId, approvals } = r;
    const state = outdated(project, r, docs) ? '古い結果' : implementation(r);
    if (state === '古い結果') stale.add(r.id);
    const lastTest = valid(r.lastTest) ? r.lastTest : undefined;
    if (lastTest || approvals?.some((a) => a.testReceipt)) {
      add(
        'test',
        r,
        receipt(project, r, state, lastTest),
        describe({
          changeId: r.id,
          receipts: approvals?.map((a) => a.testReceipt),
          lastTest,
        }),
        scope,
        { targetId: r.id },
      );
    }
    add('implementation', r, state, evidenceForChange(r), scope, { taskId });
  }
  for (const t of tasks.values())
    add(
      'implementation',
      t,
      '未実施',
      [t.status, t.description].filter(Boolean).join('\n'),
      t.planId,
      { task: true },
    );
  const basis = {
    ...project,
    records: [...records.values()],
    documents: [...docs.values()],
    links: project.links.filter(valid),
    checklists: project.checklists?.filter(valid),
  };
  // 旧版だけを集計から外す。履歴の順序と、同条件で現行のまま残る失敗は維持する。
  const cases = local(project.testCases)
    .filter((r) => changes.has(r.changeId) && docs.has(r.designId))
    .map((r) => {
      const runs = (r.runs ?? []).filter(
        (run) =>
          valid(run) &&
          (!Object.hasOwn(run, 'caseId') || run.caseId === r.id) &&
          (!Object.hasOwn(run, 'changeId') || run.changeId === r.changeId),
      );
      const row = { ...r, runs };
      return r.sourceHash && Array.isArray(r.specIds) ? reviewCase(basis, row) : row;
    });
  const replaced = new Set();
  const replacements = new Set();
  const states = new Map();
  for (const r of cases.toReversed()) {
    if (!r.sourceHash || !Array.isArray(r.specIds)) {
      states.set(r, '未実施');
      continue;
    }
    const key = replacementKey(r);
    if (!r.needsReview) replacements.add(key);
    else {
      states.set(r, '古い結果');
      if (replacements.has(key)) replaced.add(r.id);
    }
  }
  for (const r of cases) {
    const { changeId, designId, point, input, expected, runs, steps, precondition, proposal } = r;
    add(
      'test',
      r,
      stale.has(changeId) ? '古い結果' : (states.get(r) ?? test(r, runs.at(-1))),
      [
        '変更案　' + changeId,
        '設計　' + designId,
        '観点　' + (point ?? r.title),
        ...(proposal
          ? [
              'テスト候補から登録　' + proposal.category,
              ...proposal.sources.map(
                (s) => '出典　' + s.title + '（' + s.id + '・' + s.line + '行目） ' + s.text,
              ),
              ...(proposal.incomplete
                ? ['未確認　' + (proposal.reason ?? '条件が不足しています。')]
                : []),
            ]
          : []),
        '期待値　' + describe(expected),
        '実行履歴　' + runs.length + '件',
        describe({ precondition, steps, input, runs }),
      ].join('\n'),
      changes.get(changeId),
      {
        targetId: changeId,
        specIds: (r.specIds ?? []).filter(
          (id) =>
            records.get(changeId).specIds?.includes(id) &&
            records.get(designId).specIds?.includes(id),
        ),
      },
    );
  }
  // 工程の所属は計画の正本で解決する。共通仕様やタスク数で履歴を複製しない。
  const owners = new Map();
  for (const p of plans) {
    owners.set(p.id, p.id);
    for (const step of local(p.steps)) {
      if (!step.id.startsWith('STEP-')) continue;
      // 別計画にも存在する曖昧な工程は、計画の絞り込み前に除外する。
      if (owners.has(step.id) && owners.get(step.id) !== p.id) owners.set(step.id, null);
      else owners.set(step.id, p.id);
    }
  }
  const reviewKeys = new Map();
  const runs = new Map();
  const deletedTables = new Set();
  const { resolves, overrules } = judgements(project);
  for (const r of list(local(project.inspections)).values()) {
    if (r.purpose !== 'review') continue;
    const target = records.get(r.targetId);
    if (!target) continue;
    const scope =
      owners.get(target.id) ??
      changes.get(target.id) ??
      tasks.get(target.id)?.planId ??
      (docs.has(target.id) ? '' : undefined);
    if (
      scope === undefined ||
      (scope && !inPlan(scope)) ||
      (target.planId && target.planId !== scope) ||
      (plan && !scope && !target.specIds?.some((s) => plan.specIds.includes(s)))
    )
      continue;
    const state = stale.has(r.targetId) ? '古い結果' : review(basis, r);
    const change = materialChange(basis, r);
    if (tableChange(basis, r) === 'deleted') deletedTables.add(r.id);
    runs.set(r.id, r);
    if (r.checklistId) reviewKeys.set(r.id, JSON.stringify([r.targetId, r.checklistId]));
    add(
      'review',
      r,
      state,
      [
        '確認対象　' + r.targetTitle + ' ・ ' + r.targetId,
        ...(change?.unreadable ? ['確認した資料の控えを読めません'] : []),
        ...(change?.materials ?? []).map((m) => '確認後に変わった資料　' + m.label),
        ...r.items.map((i) =>
          [
            i.text,
            { pass: '適合', fail: '不適合', pending: '未確認' }[i.status],
            i.location,
            i.reason,
          ]
            .filter(Boolean)
            .join(' ／ '),
        ),
      ].join('\n'),
      scope,
      {
        targetId: r.targetId,
        specIds: (r.specIds ?? []).filter((id) => target.specIds?.includes(id)),
        ...(change?.unreadable && { unreadable: true }),
      },
    );
  }
  const planSpecs = new Map(plans.map((p) => [p.id, new Set(p.specIds ?? [])]));
  const bySpec = new Map(specs.map(({ id }) => [id, []]));
  const sources = new Map();
  for (const { fromId, toId, relation } of project.links) {
    if (relation !== 'design-source') continue;
    if (!sources.has(toId)) sources.set(toId, []);
    sources.get(toId).push(fromId);
  }
  const manualLinks = new Map();
  for (const { specId, column, targetId, planId } of project.traceLinks ?? []) {
    const key = JSON.stringify([column, targetId, planId]);
    if (!manualLinks.has(key)) manualLinks.set(key, new Set());
    manualLinks.get(key).add(specId);
  }
  for (const t of targets) {
    const manualIds = manualLinks.get(JSON.stringify([t.column, t.id, t.planId])) ?? new Set();
    const automaticIds = new Set(t.manualOnly ? [] : t.specIds);
    if (!t.manualOnly && ['basic', 'detail'].includes(t.column))
      for (const id of sources.get(t.id) ?? []) automaticIds.add(id);
    for (const id of new Set([...manualIds, ...automaticIds])) {
      if (t.planId && !planSpecs.get(t.planId)?.has(id)) continue;
      bySpec.get(id)?.push({ t, manual: manualIds.has(id), automatic: automaticIds.has(id) });
    }
  }
  // entries は bySpec の全部か一部。keep は、残ったレビューのうち状態に数えるものを選ぶ。
  function cellsOf(id, entries, keep) {
    const cells = {};
    let active = [];
    for (const column of Object.keys(columns)) {
      const items = [];
      for (const { t, manual, automatic } of entries) {
        if (t.column !== column) continue;
        let state = t.state;
        // 手動参照で他仕様の合格・反映済みを移さない。
        if (!automatic && state !== '資料あり') state = '未実施';
        state = t.specStates?.[id] ?? state;
        items.push({
          id: t.id,
          state,
          manual,
          automatic,
          taskId: t.taskId,
          targetId: t.targetId,
          task: t.task,
        });
      }
      let counted =
        column === 'test' ? items.filter((i) => !i.automatic || !replaced.has(i.id)) : items;
      if (column === 'review') {
        // 同じ要件・対象・観点表を再確認した場合だけ、旧版と以前の判定を履歴に戻す。
        // 始めただけや途中の確認では、以前の不適合を外さない。適合より後に付いたか、前後が分からない
        // 不適合も残す。
        // 削除した観点表の記録は、以後に別の表の最新の記録が合格した場合も戻す（工程完了チェックと同じ条件）。
        const checked = new Set();
        const decided = new Map();
        const seen = new Set();
        const passed = new Set();
        counted = items.toReversed().filter((i) => {
          const key = reviewKeys.get(i.id);
          if (!i.automatic) return true;
          if (deletedTables.has(i.id) && passed.has(i.targetId)) return false;
          if (!key) return true;
          if (i.state === '合格' && !seen.has(key)) passed.add(i.targetId);
          seen.add(key);
          const later = decided.get(key) ?? [];
          // 適合の後に付けた不適合は、その記録だけが控えた資料が変わっても解消したとはしない。
          const beats = (compare) => later.some((id) => compare(runs.get(id), runs.get(i.id)));
          if (i.state === '要再確認' && !beats(resolves) && beats((run, old) => overrules(old, run)))
            i.state = '失敗';
          if (i.state === '失敗' ? beats(resolves) : later.length)
            return false;
          if (['古い結果', '要再確認'].includes(i.state)) return !checked.has(key);
          checked.add(key);
          if (['合格', '失敗'].includes(i.state)) decided.set(key, [...later, i.id]);
          return true;
        });
        if (keep) counted = counted.filter(keep);
      }
      if (column === 'implementation') {
        active = items.filter((i) => !i.task && records.get(i.id).status !== 'superseded');
        counted = items.filter((i) =>
          i.task ? !active.some((c) => c.taskId === i.id) : active.includes(i),
        );
        if (!counted.length) counted = items;
      }
      const gaps = ['test', 'review'].includes(column)
        ? active.filter((c) => !items.some((i) => i.targetId === c.id)).map((c) => c.id)
        : [];
      const state = summarize(counted, gaps.length);
      cells[column] = { items, state, gaps, missing: !complete.has(state) };
    }
    return cells;
  }
  return { plans, specs, docs, tasks, records, targets, bySpec, cellsOf };
}

export function matrix(project, planId = '') {
  const { plans, specs, docs, targets, bySpec, cellsOf } = traceParts(project, planId);
  return {
    planId,
    plans: plans.map(({ id, title, specIds }) => ({ id, title, specIds })),
    rows: specs.map(({ id, title }) => ({
      id,
      title,
      content: docs.get(id)?.content ?? '',
      cells: cellsOf(id, bySpec.get(id)),
    })),
    targets,
  };
}

// 外部へ渡せる値は当該タスクの計画・仕様に限定した状態別の件数だけ。
export function traceSummary(project, taskId) {
  const task = project.tasks?.find((t) => t.id === taskId);
  if (!task?.planId) throw Error('タスクの計画を確認してください。');
  const data = matrix(project, task.planId);
  const rows = data.rows.filter((r) => task.specIds?.includes(r.id));
  if (!data.targets.some((t) => t.task && t.id === taskId))
    throw Error('対象を再確認してください。');
  return {
    name: 'check_traceability',
    status: !rows.length
      ? 'skipped'
      : rows.some((r) => Object.values(r.cells).some((c) => c.missing))
        ? 'failed'
        : rows.some((r) => Object.values(r.cells).some((c) => c.state === unrecorded))
          ? 'skipped'
          : 'passed',
    details: [
      '要件 ' + rows.length + '件',
      ...Object.entries(columns).map(([key, label]) => {
        const counts = new Map();
        for (const row of rows) {
          const { state } = row.cells[key];
          counts.set(state, (counts.get(state) ?? 0) + 1);
        }
        return label + '　' + [...counts].map(([k, v]) => k + v + '件').join('、');
      }),
    ],
  };
}
