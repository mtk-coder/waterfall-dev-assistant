import { randomUUID } from 'node:crypto';
import { digest } from '../../core/patch.mjs';
import { materialsDigest, unsoundDecisions } from '../../core/version.mjs';
import {
  baselineOf,
  createBaseline,
  fixable,
  freeTitle,
  gather as gatherMaterials,
  titleLimit,
} from '../design/baselines.mjs';
import { readNonfunctional } from '../design/nonfunctional.mjs';
import { readRequired } from '../design/required-materials.mjs';
import { changeBasis, needsReview } from '../inspection/checklists.mjs';
import { readName } from '../projects/signoffs.mjs';
import { enabled } from '../review/tools.mjs';
import { owned } from '../security/standing.mjs';
import { conditions } from '../testing/current.mjs';
import { evidenceKinds, phaseGate } from './phase-gate.mjs';

export const reasonLimit = 1000;

// 工程完了チェックの8行を、4つの工程にまとめて判定する。
// materials は版を残す資料（必要な資料に割り当てた資料は、どの工程でも加える）、contents は状態に出ない中身の変更を比べる対象。
const phases = [
  {
    key: 'requirements',
    name: '要件定義',
    rows: ['仕様'],
    materials: (type) => type === 'SPEC',
    contents: ['nonfunctional', 'required'],
  },
  {
    key: 'design',
    name: '設計',
    rows: ['設計'],
    // 設計は仕様と図にも基づくため、どちらの変更も示す。
    materials: () => true,
    contents: ['required'],
  },
  {
    key: 'build',
    name: '製造',
    rows: ['実装計画', 'タスク', '実装', 'レビュー', 'セキュリティ'],
    materials: () => false,
    contents: ['plans', 'tasks', 'changes', 'required'],
  },
  {
    key: 'test',
    name: 'テスト',
    rows: ['テスト'],
    materials: () => false,
    contents: ['changes', 'cases', 'required'],
  },
];
// 中身の照合値の種類。計算を変えるときは、根拠の行（evidenceKinds）と同じ決まりで番号を増やす。
// 資料の本文は、版の保護にも使う textVersion で比べる。計算を変えないため、番号を持たない。
const contentKinds = {
  nonfunctional: { method: 1, name: '非機能要件の内容' },
  plans: { method: 1, name: '実装計画の内容' },
  tasks: { method: 1, name: 'タスクの作業内容' },
  changes: { method: 1, name: '変更案の内容' },
  cases: { method: 1, name: 'テストケースの条件' },
  required: { method: 1, name: '必要な資料' },
};
const results = { done: '完了', conditional: '条件付き完了', rejected: '差し戻し' };
const kinds = {
  SPEC: '仕様書',
  DESIGN: '設計書',
  FLOW: 'フロー図',
  SEQ: 'シーケンス図',
  CLASS: 'クラス図',
  UML: 'UML の図',
  PLAN: '実装計画',
  TASK: 'タスク',
  CHANGE: '変更案',
  TEST: 'テストケース',
  NEED: '必要な資料',
};
const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const mark = (value) => digest(JSON.stringify(value)).slice(0, 32);
const isText = (value) => typeof value === 'string';
const byId = (rows, value) => Object.fromEntries(rows.map((row) => [row.id, value(row)]));

// 資料名・計画名・タスク名・ケース名と日時は、中身に含めない。
function gather(project) {
  const changes = owned(project, project.records).filter(
    (row) => row.id.startsWith('CHANGE-') && row.status !== 'superseded',
  );
  const diagrams = list(project.umlDiagrams).filter((row) => typeof row?.id === 'string');
  const documents = [
    ...owned(project, project.documents),
    ...diagrams.map((row) => ({ ...row, type: 'UML' })),
  ];
  const plans = owned(project, project.plans);
  const tasks = owned(project, project.tasks);
  const cases = owned(project, project.testCases);
  // 同じ観点表での再確認・再検査と、テストの再実行は、記録の ID が変わっても同じ根拠とみなす。
  const runs = {};
  for (const run of owned(project, project.inspections))
    runs[run.id] = String(run.checklistId ?? '');
  for (const row of owned(project, project.security?.results))
    runs[row.id] = String(row.table?.id ?? '');
  for (const test of cases) for (const run of list(test.runs)) runs[run.id] = null;
  const { items } = readNonfunctional(project);
  const materials = gatherMaterials(project);
  const required = readRequired(project, materials).rows;
  return {
    gate: phaseGate(project),
    documents,
    materials,
    required,
    runs,
    titles: byId(
      [...documents, ...plans, ...tasks, ...changes, ...cases, ...required].filter((row) =>
        isText(row.title),
      ),
      (row) => row.title,
    ),
    contents: {
      nonfunctional: Object.fromEntries(
        items.map(({ key, decision, target, reason }) => [key, mark([decision, target, reason])]),
      ),
      plans: byId(plans, ({ sourceIds, steps }) => mark([sourceIds, steps])),
      tasks: byId(tasks, ({ description, dependsOn }) => mark([description ?? '', dependsOn])),
      changes: byId(changes, (row) => changeBasis(project, row)),
      cases: byId(cases, conditions),
      // 一覧に書いた名前が、必要とする資料そのものを表す。割り当てと状態は根拠の行で比べる。
      required: byId(required, ({ title }) => mark(title)),
    },
  };
}

function evidenceOf(all, phase) {
  const rows = all.gate
    .filter((row) => phase.rows.includes(row.phase))
    .flatMap((row) =>
      row.evidence.map(({ kind, state, reason, ids, basis }) => ({
        phase: row.phase,
        kind,
        state,
        reason,
        ids: ids.map(String),
        basis,
      })),
    );
  const used = new Set(rows.flatMap((row) => row.ids));
  const contents = Object.fromEntries(phase.contents.map((key) => [key, all.contents[key]]));
  // 新しいケースに置き換わった以前のケースと、ほかの工程の必要な資料は、根拠に出ないため比べない。
  for (const key of ['cases', 'required'])
    if (contents[key])
      contents[key] = Object.fromEntries(
        Object.entries(contents[key]).filter(([id]) => used.has(id)),
      );
  // 根拠に示した必要な資料も、本文の変更を比べ、使った版を残す。
  const assigned = new Set(
    all.required.filter((row) => row.phase === phase.key).map((row) => row.documentId),
  );
  const documents = all.documents.filter(
    (doc) => phase.materials(doc.type) || assigned.has(doc.id),
  );
  const materials = byId(
    documents.filter((doc) => all.materials.rows.get(doc.id).version !== null),
    (doc) => all.materials.rows.get(doc.id).version,
  );
  const pick = (source, ids) =>
    Object.fromEntries(
      [...ids].filter((id) => Object.hasOwn(source, id)).map((id) => [id, source[id]]),
    );
  const named = [
    ...used,
    ...documents.map((doc) => doc.id),
    ...Object.values(contents).flatMap((group) => Object.keys(group)),
  ];
  const methods = (kinds) =>
    Object.fromEntries(Object.entries(kinds).map(([key, { method }]) => [key, method]));
  return {
    methods: {
      rows: methods(
        Object.fromEntries(
          Object.entries(evidenceKinds).filter(([, kind]) => phase.rows.includes(kind.phase)),
        ),
      ),
      contents: methods(Object.fromEntries(phase.contents.map((key) => [key, contentKinds[key]]))),
    },
    rows,
    contents,
    materials,
    runs: pick(all.runs, used),
    titles: pick(all.titles, new Set(named)),
  };
}

// 根拠の行を、対象ごとの状態にまとめる。文言と、やり直すたびに変わる記録の ID は比べない。
function states({ rows, runs }) {
  const targets = new Map();
  const failedTrials = new Set();
  for (const { phase, state, ids, kind, basis } of rows) {
    const id = kind === 'test' ? (ids[1] ?? ids[0]) : ids[0];
    // 対象のない行は、対象ができれば別の行になる。非機能要件は中身で比べる。
    if (!id) continue;
    if (kind === 'trial') {
      if (state === '失敗') failedTrials.add(id);
      continue;
    }
    const related = ids
      .filter((other) => other !== id)
      .flatMap((other) => (Object.hasOwn(runs, other) ? (runs[other] ?? []) : other))
      .sort()
      .join();
    // 承認の前後は同じとみなす。承認記録が合わない場合の「未確認」は区別する。
    const same = kind === 'approval' && ['不足', '確認済み'].includes(state);
    if (!targets.has(id)) targets.set(id, new Map());
    const group = targets.get(id);
    if (!group.has(phase)) group.set(phase, []);
    const key = JSON.stringify([kind, same ? 'approval' : state, related]);
    group.get(phase).push({ key, kind, state, related, basis });
  }
  return { targets, failedTrials };
}
const sorted = (entries, value) => JSON.stringify(entries.map(value).sort());

// 状態が同じ根拠でも比べる中身（basis の found と items）の呼び名。
const basisNames = {
  scan: ['指摘候補', '検査表の項目'],
  requirementDesign: ['設計のない要件か、確かめる要件', '確定した要件'],
};
const namesOf = ([{ kind }]) => basisNames[kind] ?? ['不適合の項目', '観点表の項目'];
// 状態が同じ根拠の、不適合・指摘と、観点表・検査表の項目の違い。
function basisChanges(a, b) {
  const texts = new Set();
  const both = (value) => {
    const [old, next] = [a, b].map((rows) =>
      Map.groupBy(
        rows.filter((row) => row.basis),
        value,
      ),
    );
    return [...old].flatMap(([key, rows]) => (next.has(key) ? [[rows, next.get(key)]] : []));
  };
  for (const [old, next] of both((row) => row.key)) {
    if (sorted(old, (row) => row.basis.found) === sorted(next, (row) => row.basis.found)) continue;
    const [from, to] = [old, next].map((rows) => rows.reduce((sum, r) => sum + r.basis.count, 0));
    texts.add(
      namesOf(next)[0] +
        'が変わりました' +
        (from === to ? '' : '（' + from + '件 → ' + to + '件）'),
    );
  }
  // 確認し直すと状態も変わることがあるため、項目は同じ表どうしで比べる。
  for (const [old, next] of both((row) => JSON.stringify([row.kind, row.related]))) {
    const known = new Set(old.map((row) => row.basis.items));
    if (next.some((row) => !known.has(row.basis.items)))
      texts.add(namesOf(next)[1] + 'が変わりました');
  }
  return [...texts];
}
function count(entries) {
  const totals = new Map();
  for (const { state } of entries) totals.set(state, (totals.get(state) ?? 0) + 1);
  return [...totals].map(([state, n]) => state + ' ' + n + '件').join('、') || '記録なし';
}

// 判定した時の根拠 before と、今の根拠 now を比べる。before にない欄は比べない。
// outside は、必要な資料に割り当てただけで、削除もされていない資料か。割り当ての変更は必要な資料の行に示す。
function differences(project, before, now, categories, outside) {
  const found = new Map();
  const note = (id, text) => found.set(id, [...(found.get(id) ?? []), text]);
  const moved = new Set();
  function contents(old, next, changed, gone = '対象から外れました', skip = () => false) {
    for (const id of new Set([...Object.keys(old), ...Object.keys(next)])) {
      const inBoth = Object.hasOwn(old, id) && Object.hasOwn(next, id);
      if (inBoth) {
        if (changed(id, old[id], next[id])) note(id, '内容が変わりました');
      } else if (skip(id)) continue;
      else if (!moved.has(id)) {
        moved.add(id);
        note(id, Object.hasOwn(old, id) ? gone : '対象に加わりました');
      }
    }
  }
  const differs = (id, a, b) => a !== b;
  if (before.materials)
    contents(before.materials, now.materials, differs, '削除されました', outside);
  for (const [group, next] of Object.entries(now.contents)) {
    const old = before.contents?.[group];
    if (!isRecord(old)) continue;
    const changed =
      group === 'changes'
        ? (id, basis) => needsReview(project, { targetId: id, purpose: 'review', ...basis })
        : differs;
    contents(old, next, changed);
  }
  if (before.rows) {
    const old = states(before);
    const next = states(now);
    for (const id of new Set([...old.targets.keys(), ...next.targets.keys()])) {
      if (moved.has(id)) continue;
      const groups = [old, next].map(({ targets }) => targets.get(id) ?? new Map());
      for (const phase of new Set(groups.flatMap((group) => [...group.keys()]))) {
        const [a, b] = groups.map((group) => group.get(phase) ?? []);
        const texts = basisChanges(a, b);
        if (sorted(a, (row) => row.key) !== sorted(b, (row) => row.key)) {
          const [from, to] = [count(a), count(b)];
          texts.unshift(from === to ? '関係する対象が変わりました' : from + ' → ' + to);
        }
        if (texts.length) note(id, phase + '：' + texts.join('、'));
      }
    }
    // 反映前の試験は承認の操作が記録し、承認が進むと消える。新しく失敗したときだけ示す。
    for (const id of next.failedTrials)
      if (!old.failedTrials.has(id) && !moved.has(id))
        note(id, '実装：直近の選択範囲の試験が失敗しました');
  }
  const titles = { ...before.titles, ...now.titles };
  // 資料の削除などで、割り当てたままの必要な資料の状態も変わったときは、資料の行にまとめる。
  const folded = new Set();
  const assignments = (rows) =>
    new Map(rows.filter(({ kind }) => kind?.startsWith('required')).map(({ ids }) => ids));
  const [old, next] = [before.rows ?? [], now.rows].map(assignments);
  for (const [need, doc] of next) {
    const texts = found.get(need);
    if (!doc || old.get(need) !== doc || !found.has(doc) || texts?.length !== 1) continue;
    const [, text] = texts[0].split('：');
    if (!text) continue;
    note(doc, '必要な資料「' + titles[need] + '」は' + text);
    found.delete(need);
    folded.add(doc);
  }
  return [...found].map(([id, texts]) => {
    const category = categories.get(id);
    const row = { id, text: texts.join('、') };
    if (category)
      return {
        ...row,
        label: '非機能要件「' + category + '」',
        href: '/design?view=nonfunctional',
        action: '非機能要件を見る',
      };
    if (id.startsWith('NEED-') || folded.has(id))
      Object.assign(row, {
        href:
          '/design?view=baselines&required=' +
          encodeURIComponent(folded.has(id) ? [...next].find(([, doc]) => doc === id)[0] : id),
        action: '必要な資料を見る',
      });
    row.label =
      (kinds[id.split('-')[0]] ?? '') + '「' + (isText(titles[id]) ? titles[id] : id) + '」';
    return Object.hasOwn(now.materials, id) && !id.startsWith('UML-')
      ? {
          ...row,
          href: '/design?view=documents&document=' + encodeURIComponent(id),
          action: '資料を見る',
        }
      : row;
  });
}

// 欄が配列でなくても、読めない記録として残す。
const savedRows = (project) =>
  project.phaseDecisions === undefined ? [] : [project.phaseDecisions].flat();
const readable = (row) =>
  isRecord(row) &&
  typeof row.id === 'string' &&
  phases.some((phase) => phase.key === row.phase) &&
  Object.hasOwn(results, row.result);

// 後のアプリが形を変えた根拠で、表示と判定を止めない。使う欄の形がすべて合うときだけ比べる。
const isTexts = (value) => Array.isArray(value) && value.every(isText);
const isBasis = (value) =>
  isRecord(value) && isText(value.items) && isText(value.found) && Number.isInteger(value.count);
const isRow = (row) =>
  isRecord(row) &&
  [row.phase, row.state, row.reason].every(isText) &&
  isTexts(row.ids) &&
  (row.kind === undefined || isText(row.kind)) &&
  (row.basis === undefined || isBasis(row.basis));
const isChange = (value) =>
  isRecord(value) &&
  isText(value.targetHash) &&
  (value.reviewBasis === undefined ||
    (isRecord(value.reviewBasis) &&
      Number.isInteger(value.reviewBasis.count) &&
      isTexts(value.reviewBasis.hunks)));

// 保存済みの根拠の全文。読めなければ null。
function savedEvidence(read, id) {
  try {
    const body = JSON.parse(read(id));
    const { methods, rows, contents, runs, titles } = body;
    return [methods, methods.rows, methods.contents, contents, runs, titles].every(isRecord) &&
      Array.isArray(rows) &&
      rows.every(isRow) &&
      Object.values(runs).every((value) => value === null || isText(value)) &&
      Object.values(contents).every(isRecord) &&
      Object.values(contents.changes ?? {}).every(isChange)
      ? body
      : null;
  } catch {
    return null;
  }
}

// 番号が違う種類を両方の根拠から除き、除いた種類の名前を返す。
function alike(saved, now) {
  const skipped = new Set();
  const pick = (part, kinds, used) => {
    const [old, next] = [saved.methods[part], now.methods[part]];
    const keys = new Set([...Object.keys(old), ...Object.keys(next)]);
    const same = new Set([...keys].filter((key) => old[key] === next[key]));
    for (const key of keys)
      if (!same.has(key) && used(key)) skipped.add(kinds[key]?.name ?? '今はない種類の根拠');
    return same;
  };
  const both = [saved, now];
  const rows = pick('rows', evidenceKinds, (key) =>
    both.some((side) => side.rows.some((row) => row.kind === key)),
  );
  const contents = pick('contents', contentKinds, (key) =>
    both.some((side) => Object.keys(side.contents[key] ?? {}).length),
  );
  const [before, after] = both.map((side) => ({
    ...side,
    rows: side.rows.filter((row) => rows.has(row.kind)),
    contents: Object.fromEntries(
      Object.entries(side.contents).filter(([key]) => contents.has(key)),
    ),
  }));
  return { before, after, skipped: [...skipped] };
}

function compare(project, row, now, read, outside) {
  const saved = savedEvidence(read, row.id);
  const materials = unsoundDecisions([row]) ? null : row.materials;
  const notes = [];
  if (!saved && !materials)
    notes.push('判定した時の根拠を読めないため、変更の有無を確認できません。');
  else if (!saved || !materials)
    notes.push('判定した時の根拠の一部を読めないため、読める分だけを比べています。');
  const { before, after, skipped } = saved
    ? alike(saved, now)
    : { before: {}, after: now, skipped: [] };
  if (skipped.length)
    notes.push(
      'アプリの更新で調べ方が変わったため、次の根拠は比べていません：' +
        skipped.join('、') +
        '。判定し直すと、次から比べられます。',
    );
  const { items } = readNonfunctional(project);
  const categories = new Map(items.map((item) => [item.key, item.name]));
  const changes = differences(project, { ...before, materials }, after, categories, outside);
  return { changes, notes };
}

const view = (project, row) => ({
  id: row.id,
  result: row.result,
  label: results[row.result],
  reason: typeof row.reason === 'string' ? row.reason : '',
  at: row.at,
  name: row.name,
  counts: list(row.counts).filter((text) => typeof text === 'string'),
  // 判定と同時に残した基準の版。
  baseline: isText(row.baselineId) ? baselineOf(project, row.baselineId) : null,
});
// 画面に示した根拠と、その時の最新の判定。保存の直前に同じ値になるかを確かめる。
const shownOf = ({ methods, rows, contents, materials }, latest) =>
  mark([methods, rows, contents, materials, latest?.id ?? null]);
const complete = (evidence) => evidence.rows.every((row) => row.state === '確認済み');

// read は、判定の ID から根拠の全文を返す。AI へ渡す処理からは呼ばない。
export function overview(db, project, read) {
  const all = enabled(project, 'check_phase_gate') ? gather(project) : null;
  const saved = savedRows(project);
  const decisions = saved.filter(readable);
  const undecided = [];
  const fixing = all && fixable(project, all.materials);
  return {
    projectId: project.id,
    signer: readName(db),
    reasonLimit,
    titleLimit,
    // 判定と同時に固定できる資料の件数と、表示した内容の照合値。
    baseline: fixing && {
      revision: fixing.revision,
      count: fixing.ids.length,
      unreadable: fixing.unreadable,
    },
    results: Object.entries(results).map(([value, label]) => ({ value, label })),
    unreadable: saved.length - decisions.length,
    // 1件でもあれば、その案件の古い版は自動で消えない（storage/versions.mjs）。
    unsound: project.phaseDecisions === undefined ? 0 : unsoundDecisions(project.phaseDecisions),
    phases: phases.map((phase) => {
      const rows = decisions.filter((row) => row.phase === phase.key).reverse();
      const [latest] = rows;
      const evidence = all && evidenceOf(all, phase);
      const compared =
        latest && evidence
          ? compare(
              project,
              latest,
              evidence,
              read,
              (id) => !phase.materials(id.split('-')[0]) && !all.materials.gone(id),
            )
          : { changes: [], notes: [] };
      const before = [...undecided];
      if (!latest || latest.result === 'rejected')
        undecided.push(phase.name + '（' + (latest ? results.rejected : '未判定') + '）');
      return {
        key: phase.key,
        name: phase.name,
        gate: all && all.gate.filter((row) => phase.rows.includes(row.phase)),
        shown: evidence && shownOf(evidence, latest),
        reasonRequired: !!evidence && !complete(evidence),
        undecided: before,
        decisions: rows.map((row) => view(project, row)),
        baselineTitle: all && freeTitle(project, phase.name),
        ...compared,
      };
    }),
  };
}

// 今の資料を全部、基準の版として固定する。画面に出した後に変わっていれば固定しない。
function fix(db, project, materials, { title, revision }, keep) {
  const { revision: now, ids } = fixable(project, materials);
  if (revision !== now)
    throw new Error(
      '表示した後に、基準の版に残す資料、非機能要件、要件の一覧のどれかが変わりました。根拠を確認し直してから記録してください。',
    );
  return createBaseline(db, project, { title, revision, ids }, keep).id;
}

// 判定を1件足す。以前の判定は変えない。keep は根拠の全文を、keepMaterials は基準の版が使う本文を、
// 同じ保存の中で残す。途中で失敗すれば、判定と基準の版のどちらも保存しない。
export function decide(db, project, input, keep, keepMaterials) {
  const phase = phases.find((row) => row.key === input?.phase);
  if (!phase || !Object.hasOwn(results, input.result)) throw new Error('判定を選んでください。');
  if (!enabled(project, 'check_phase_gate'))
    throw new Error('工程確認がオフのため、根拠を確かめられません。Tool設定でオンにしてください。');
  const { reason } = input;
  if (typeof reason !== 'string' || !reason.isWellFormed() || reason.length > reasonLimit)
    throw new Error('理由は' + reasonLimit + '文字以内で入力してください。');
  const all = gather(project);
  const evidence = evidenceOf(all, phase);
  const saved = savedRows(project);
  const latest = saved.findLast((row) => readable(row) && row.phase === phase.key);
  if (input.shown !== shownOf(evidence, latest))
    throw new Error(
      '表示した後に、根拠または判定が変わりました。根拠を確認し直してから記録してください。',
    );
  if (!reason.trim() && !complete(evidence))
    throw new Error('確認済みでない根拠があります。理由を書いてください。');
  const baseline = input.baseline ?? null;
  if (baseline !== null && !isRecord(baseline))
    throw new Error('基準の版の指定を確認してください。');
  const baselineId = baseline && fix(db, project, all.materials, baseline, keepMaterials);
  const { materials, ...rest } = evidence;
  const row = {
    id: 'GATE-' + randomUUID(),
    phase: phase.key,
    result: input.result,
    reason: reason.trim(),
    at: new Date().toISOString(),
    name: readName(db),
    counts: phase.rows.map(
      (name) => name + '　' + count(evidence.rows.filter((item) => item.phase === name)),
    ),
    materials,
    materialsDigest: materialsDigest(materials),
    ...(baselineId ? { baselineId } : {}),
  };
  const { id, at, name } = row;
  keep({ id, title: '工程の判定の根拠', body: JSON.stringify(rest), at, name });
  project.phaseDecisions = [...saved, row];
  return row;
}

// 過去の判定で見ていた根拠を、その時の対象名で返す。
export function pastEvidence(project, id, read) {
  if (!savedRows(project).some((row) => readable(row) && row.id === id))
    throw new Error('判定の記録が見つかりません。');
  const saved = savedEvidence(read, id);
  if (!saved) throw new Error('この判定の根拠を読めません。判定の記録は残っています。');
  return {
    id,
    rows: saved.rows.map(({ phase, state, reason, ids }) => ({
      phase,
      state,
      reason,
      // 必要な資料の名前は、理由に含まれている。
      targets: ids
        .filter((item) => !item.startsWith('NEED-'))
        .map((item) => saved.titles[item])
        .filter(isText),
    })),
  };
}
