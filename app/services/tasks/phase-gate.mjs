import { judgements, retiredRuns, tableChange, targetChanged } from '../inspection/checklists.mjs';
import { materialChange } from '../inspection/materials.mjs';
import { owned, standings } from '../security/standing.mjs';
import { current, replacementKey, selectionConditions } from '../testing/current.mjs';
import { digest } from '../../core/patch.mjs';
import { nonfunctionalEvidence } from '../design/nonfunctional.mjs';
import { requiredEvidence } from '../design/required-materials.mjs';
import { requirementEvidence } from '../design/requirement-designs.mjs';
import { designChecks } from '../design/spec-checks.mjs';

const labels = ['失敗', '古い結果', '要再確認', '不足', '未確認', '確認済み'];
const [failed, stale, recheck, missing, unknown, ok] = labels;
const routes = {
  仕様: ['/design?view=documents', '仕様を確認'],
  設計: ['/design?view=documents', '設計を確認'],
  実装計画: ['/design?view=plans', '計画を確認'],
  タスク: ['/tasks?view=list', 'タスクを確認'],
  実装: ['/review?view=blocks', '差分を確認'],
  レビュー: ['/inspection?view=check', '観点を確認'],
  セキュリティ: ['/security?view=scan', '再検査'],
  テスト: ['/testing?step=results', '結果を確認'],
};

function selectionState(project, change) {
  const receipt = change.lastTest;
  if (
    !receipt.conditions ||
    !receipt.patchDigest ||
    !receipt.targets?.length ||
    !change.targetVersion ||
    !change.resultId ||
    !change.taskId ||
    typeof change.patch !== 'string'
  )
    return unknown;
  if (
    digest(change.patch) !== change.digest ||
    receipt.conditions !== selectionConditions(project, change, receipt)
  )
    return stale;
  return receipt.status === 'failed' && receipt.basis && project.toolSettings?.runner
    ? failed
    : unknown;
}

// 同一の設計・シナリオ・試験条件で後から再生成した現行ケースだけが旧版を置換する。
// 同じ条件でも現行の失敗を他のケースで消さず、保存済みの実行履歴は変更しない。
function activeCases(project, tests) {
  const replacements = new Set();
  const active = [];
  for (const test of tests.toReversed()) {
    const key = replacementKey(test);
    const state =
      !test.sourceHash || !Array.isArray(test.specIds)
        ? unknown
        : current(project, test)
          ? ok
          : stale;
    if (state === stale && replacements.has(key)) continue;
    if (state === ok) replacements.add(key);
    active.push({ test, state });
  }
  return active.reverse();
}

const unreadable = '確認した資料の控えを読めません。再確認';
// 対象・観点表・関係する設計資料が今も確認した時点と同じかを照合し、項目の判定を状態と理由にする。
function judge(project, run) {
  const items = run.items ?? [];
  if (!run.targetHash || !items.length) return [unknown, '照合根拠なし'];
  if (targetChanged(project, run) || tableChange(project, run))
    return [stale, '対象・観点表を再確認'];
  const change = materialChange(project, run);
  if (change?.unreadable) return [recheck, unreadable];
  if (change) return [recheck, '確認後に関係する資料が変更。再確認'];
  if (items.some((i) => i.status === 'fail')) return [failed, '不合格項目あり'];
  if (items.every((i) => i.status === 'pass')) return [ok, '全項目合格'];
  return [unknown, '未判定項目あり'];
}

const rejected = (run) => !!run.items?.some((i) => i.status === 'fail');
const decided = (run) =>
  rejected(run) || (!!run.items?.length && run.items.every((i) => i.status === 'pass'));

// 記録が多くても探さずに済むよう、確認履歴で該当する1件を開く。
const historyOf = (run) =>
  '/inspection?view=history&purpose=' + run.purpose + '&inspectionId=' + encodeURIComponent(run.id);

// 記録 run の適合より後に、同じ変更案・観点表の別の記録へ付けた不適合。前後が分からなければ示さない。
const overruling = (rows, run, { overrules }) =>
  rows.findLast(
    (old) => old !== run && old.targetId === run.targetId && rejected(old) && overrules(old, run),
  );
// 最後に判定を終えた記録から見て、まだ残っている不適合の記録を返す。
function unresolved(rows, order) {
  const last = rows.findLast(decided);
  return last && (rejected(last) ? last : overruling(rows, last, order));
}
// 同じ観点表の記録から、最新の記録の状態を返す。適合の後に以前の有効な記録へ付けた不適合は、そちらを示す。
// 以前の記録だけが控えた資料が後で変わっても、不適合が解消したとは言えないため残す。
function latestCheck(project, rows, order) {
  const run = rows.at(-1);
  const [state, reason] = judge(project, run);
  const late =
    state === ok &&
    overruling(
      rows.filter((old) => rejected(old) && [failed, recheck].includes(judge(project, old)[0])),
      run,
      order,
    );
  return late
    ? { run: late, state: failed, reason: '適合の後に以前の記録へ不適合' }
    : { run, state, reason };
}

// 観点表ごとに、いま有効な人の確認を返す。不適合は、対象を直しただけや確認を始めただけでは消さない。
// rows には、再提案前の変更案の記録も古い順に含める。
function humanChecks(project, rows, targetId, order) {
  const groups = Map.groupBy(rows, (run) => run.checklistId);
  const results = [...groups.values()].flatMap((runs) => {
    const run = runs.at(-1);
    if (run.targetId !== targetId) {
      const left = unresolved(runs, order);
      const reason = '再提案前の変更案に不適合の記録。現在の変更案で確認';
      return left ? { run: left, state: failed, reason } : [];
    }
    const now = latestCheck(project, runs, order);
    if (now.state === stale && rejected(run))
      return { ...now, reason: '不適合の記録後に対象・観点表が変更。再確認' };
    if (now.state === recheck && rejected(run))
      return {
        ...now,
        reason:
          now.reason === unreadable
            ? '不適合の記録あり。' + unreadable
            : '不適合の記録後に関係する資料が変更。再確認',
      };
    const failures = now.state === unknown && unresolved(runs.slice(0, -1), order);
    if (failures) return { ...now, state: failed, reason: '不適合の再確認が途中', failures };
    return now;
  });
  const retired = retiredRuns(project, rows);
  return results.filter(({ run }) => !retired.has(run));
}

// 根拠の行の種類。工程の判定（phase-decisions.mjs）が番号 method を残し、後で今の根拠と比べられるかを
// 種類ごとに見分ける。番号が違う種類だけを比べないため、ほかの種類の変更は隠れない。
// - 新しい根拠の行を足すときは、ここに種類を足す。今ある種類に混ぜない。
// - 状態、対象 ID、basis の決め方を変えるときは、その種類の番号だけを1つ増やす。文言だけなら増やさない。
// - 状態の判定の誤りを直して、隠れていた問題が見えるようになる場合は、増やさない。増やすと、
//   以前の判定でその問題が「判定後に変更あり」と出なくなる。
export const evidenceKinds = {
  spec: { phase: '仕様', method: 1, name: '仕様書' },
  nonfunctional: { phase: '仕様', method: 1, name: '非機能要件の入力' },
  design: { phase: '設計', method: 1, name: '設計書' },
  specCheck: { phase: '設計', method: 1, name: '設計書で確認した仕様の版' },
  designReview: { phase: '設計', method: 1, name: '設計レビュー' },
  designLink: { phase: '設計', method: 1, name: '仕様に対応する設計' },
  requirementDesign: { phase: '設計', method: 1, name: '要件に対応する設計書' },
  plan: { phase: '実装計画', method: 1, name: '実装計画' },
  planLink: { phase: '実装計画', method: 1, name: '仕様に対応する計画' },
  task: { phase: 'タスク', method: 1, name: 'タスクの状態' },
  taskLink: { phase: 'タスク', method: 1, name: '工程に対応するタスク' },
  approval: { phase: '実装', method: 1, name: '変更案の承認' },
  changeLink: { phase: '実装', method: 1, name: 'タスクに対応する変更案' },
  trial: { phase: '実装', method: 1, name: '選択範囲の試験' },
  review: { phase: 'レビュー', method: 1, name: '変更案のレビュー' },
  scan: { phase: 'セキュリティ', method: 1, name: '自動検査' },
  securityReview: { phase: 'セキュリティ', method: 1, name: '人のセキュリティ確認' },
  test: { phase: 'テスト', method: 1, name: 'テストの結果' },
  // 1つの種類は1つの行に示すため、判定する工程ごとに分ける。
  requiredSpec: { phase: '仕様', method: 1, name: '必要な資料' },
  requiredDesign: { phase: '設計', method: 1, name: '必要な資料' },
  requiredPlan: { phase: '実装計画', method: 1, name: '必要な資料' },
  requiredTest: { phase: 'テスト', method: 1, name: '必要な資料' },
};

// 状態だけでは分からない中身。items は観点表・検査表の項目、found は不適合の項目か指摘の照合値。
// 要件に対応する設計書では、items が確定した要件、found が設計のない要件と確かめる要件。
// 並び順、名前、理由と、承認でずれる指摘の行番号は含めない。同じ項目とパスの指摘は件数も含める。
const basisOf = (items, found) => {
  const mark = (rows) =>
    digest(JSON.stringify(rows.map((row) => JSON.stringify(row)).sort())).slice(0, 32);
  return { items: mark(items), found: mark(found), count: found.length };
};
const reviewBasisOf = (run, failures = run) =>
  basisOf(
    (run.items ?? []).map(({ id, text }) => [id, text]),
    (failures.items ?? []).filter((i) => i.status === 'fail').map((i) => i.id),
  );
const scanBasisOf = ({ table, findings }) =>
  basisOf(
    table?.items ?? [],
    (findings ?? []).map(({ item, path }) => [item, path]),
  );

// タスクの状態を決める関数を作る。要件で見る対応表でも同じ結果にするため、ここだけで決める。
// 3つ目は、終わっていない先行タスクの ID。
export function taskJudge({ records, tasks, plans }) {
  const indexed = new Set(records.map((r) => r.id));
  const planned = new Set(plans.map((p) => p.id));
  const done = new Set(tasks.filter((t) => t.status === 'done').map((t) => t.id));
  return (task) => {
    const blocked = task.dependsOn?.filter((id) => !done.has(id));
    if (blocked?.length) return [missing, '先行タスク未完了', blocked];
    if (!indexed.has(task.id) || !planned.has(task.planId) || !blocked)
      return [unknown, '所属・依存関係を確認', []];
    if (task.status === 'done') return [ok, '完了登録あり', []];
    return ['pending', 'in_progress', 'awaiting_approval'].includes(task.status)
      ? [missing, task.status === 'awaiting_approval' ? '承認待ち' : '未完了', []]
      : [unknown, '状態不明', []];
  };
}
export const taskJudgeOf = (project) =>
  taskJudge({
    records: owned(project, project.records),
    tasks: owned(project, project.tasks),
    plans: owned(project, project.plans),
  });
// 問題の大きい順に並べた、根拠の状態。
export const evidenceStates = labels;

// 非機能要件、必要な資料、要件に対応する設計書は画面だけに示す。AI へ渡す集計（shared）には加えない。
export function phaseGate(project, { shared = false } = {}) {
  const local = (rows) => owned(project, rows);
  const records = local(project.records);
  const indexed = new Set(records.map((r) => r.id));
  const documents = local(project.documents);
  const tasks = local(project.tasks);
  const plans = local(project.plans);
  const basis = {
    ...project,
    records,
    documents,
    links: local(project.links),
    checklists: local(project.checklists),
  };
  const phases = Object.entries(routes).map(([phase, [href, action]]) => ({
    phase,
    href,
    action,
    evidence: [],
  }));
  function add(kind, state, reason, ...ids) {
    const row = { kind, state, reason, ids: ids.filter(Boolean) };
    phases.find((p) => p.phase === evidenceKinds[kind].phase).evidence.push(row);
    return row;
  }
  const specs = documents.filter((d) => d.type === 'SPEC');
  const designs = documents.filter((d) => d.type === 'DESIGN');
  const reviews = local(project.inspections).filter((r) => r.purpose === 'review');
  const order = judgements(project);
  // 変わった資料の名前と ID は画面だけに示す。AI へ渡す集計には、変わった事実だけを含める。
  const changed = (run, state) =>
    shared || state !== recheck ? [] : (materialChange(basis, run)?.materials ?? []);
  const named = (reason, rows) =>
    rows.length ? reason + '：' + rows.map((row) => row.label).join('、') : reason;
  const idsOf = (rows) => rows.map((row) => row.id);
  const { check } = designChecks(project);
  for (const doc of [...specs, ...designs]) {
    const name = doc.type === 'SPEC' ? 'spec' : 'design';
    if (!indexed.has(doc.id)) add(name, unknown, '索引を確認', doc.id);
    else if (typeof doc.content !== 'string') add(name, unknown, '本文を確認', doc.id);
    else if (!doc.content.trim()) add(name, missing, '本文なし', doc.id);
    else if (
      name === 'design' &&
      (!doc.specIds?.length || doc.specIds.some((id) => !specs.some((s) => s.id === id)))
    )
      add(name, missing, '関連仕様なし', doc.id);
    else if (name === 'spec' || ['ok', 'none'].includes(check(doc).state))
      add(name, ok, '本文あり', doc.id);
  }
  // 出典がなく手動対応だけの設計書など、ほかの不足があっても仕様の変更を隠さない。
  for (const doc of designs) {
    const { specs: rows } = check(doc);
    for (const [state, kind, reason, action] of [
      [recheck, 'stale', '確認後に仕様の本文が変更', '変更内容を見て見直す'],
      [unknown, 'unrecorded', '確認した仕様の版の記録なし', '確認した版を記録'],
    ]) {
      const ids = rows.filter((s) => s.state === kind).map((s) => s.id);
      const href = '/design?view=documents&document=' + encodeURIComponent(doc.id);
      if (ids.length)
        Object.assign(add('specCheck', state, reason, doc.id, ...ids), { href, action });
    }
  }
  // 設計レビューは任意。記録があるときだけ、仕様の版の確認とは別の根拠として示す。
  for (const doc of designs)
    for (const { run, state, reason, failures } of humanChecks(
      basis,
      reviews.filter((r) => r.targetId === doc.id),
      doc.id,
      order,
    ))
      Object.assign(add('designReview', state, '設計レビュー：' + reason, doc.id, run.id), {
        basis: reviewBasisOf(run, failures),
        href: historyOf(run),
        action: '確認履歴で再確認',
      });
  for (const spec of specs) {
    if (!designs.some((d) => d.specIds?.includes(spec.id)))
      add('designLink', missing, '仕様に対応する設計なし', spec.id);
    if (!plans.some((p) => p.specIds?.includes(spec.id)))
      add('planLink', missing, '仕様に対応する計画なし', spec.id);
  }
  for (const plan of plans) {
    if (!indexed.has(plan.id)) add('plan', unknown, '索引を確認', plan.id);
    else if (!plan.steps?.length) add('plan', missing, '工程なし', plan.id);
    else if (plan.material?.review) add('plan', stale, '出典の変更を再確認', plan.id);
    else if (
      !plan.sourceIds?.length ||
      plan.sourceIds.some((id) => !documents.some((d) => d.id === id))
    )
      add('plan', unknown, '出典を確認', plan.id);
    else add('plan', ok, plan.steps.length + '工程', plan.id);
    for (const step of plan.steps ?? [])
      if (!tasks.some((t) => t.planId === plan.id && t.stepId === step.id))
        add('taskLink', missing, '工程からタスクを生成', plan.id, step.id);
  }
  const changes = records.filter((r) => r.id.startsWith('CHANGE-') && r.status !== 'superseded');
  const judgeTask = taskJudge({ records, tasks, plans });
  for (const task of tasks) {
    const [state, reason, blocked] = judgeTask(task);
    add('task', state, reason, task.id, ...blocked);
    if (!changes.some((c) => c.taskId === task.id))
      add('changeLink', unknown, '対応する変更案を確認', task.id);
  }
  const manual = local(project.inspections).filter((r) => r.purpose === 'security');
  // 同じタスクの再提案前の変更案を、次に有効な変更案へ結び付ける。
  const replaced = records.filter((r) => r.id.startsWith('CHANGE-') && r.status === 'superseded');
  const successor = (old) =>
    changes.find(
      (c) => old.taskId && c.taskId === old.taskId && records.indexOf(c) > records.indexOf(old),
    )?.id;
  const scans = standings(project);
  const cases = local(project.testCases);
  for (const change of changes) {
    const id = change.id;
    if (change.status === 'proposed')
      add('approval', missing, change.approvals?.length ? '部分承認・残差分あり' : '未承認', id);
    else if (
      change.status === 'applied' &&
      change.digest &&
      change.approvals?.at(-1)?.changeId === id &&
      change.approvals.at(-1).digest === change.digest &&
      typeof change.patch === 'string' &&
      digest(change.patch) === change.digest
    )
      add('approval', ok, '最終承認の差分と一致', id);
    else add('approval', unknown, '承認記録を確認', id);
    if (change.lastTest && local([change.lastTest]).length)
      add('trial', selectionState(project, change), '直近の選択範囲の試験', id);
    const reviewed = reviews.filter((r) => r.targetId === id);
    const retired = retiredRuns(basis, reviewed);
    const groups = [...Map.groupBy(reviewed, (r) => r.checklistId).values()];
    if (!groups.length) add('review', missing, '変更案の確認履歴なし', id);
    // 同じ観点表の再確認だけで旧結果を置き換える。別の表の失敗は残す。
    for (const rows of groups) {
      if (retired.has(rows.at(-1))) continue;
      const { run, state, reason } = latestCheck(basis, rows, order);
      const docs = changed(run, state);
      const row = add('review', state, named(reason, docs), id, run.id, ...idsOf(docs));
      row.basis = reviewBasisOf(run);
      // 示した記録が最新でない場合と資料だけが変わった場合は、表を選ぶ画面では理由が分からない。
      if (run !== rows.at(-1) || state === recheck)
        Object.assign(row, { href: historyOf(run), action: '確認履歴で確認' });
    }
    const results = scans.filter((r) => r.change?.id === id);
    if (!results.some((r) => r.result.changeId === id))
      add('scan', missing, '自動検査の履歴なし', id);
    for (const { result, standing, latest: newest } of results) {
      const record = (state, reason) =>
        Object.assign(add('scan', state, (newest ? '' : '以前の検査：') + reason, id, result.id), {
          basis: scanBasisOf(result),
        });
      // 再検査だけでは外せない結果があるため、確認済みにできる履歴へも案内する。
      const open = (state, reason) =>
        Object.assign(record(state, reason), {
          href: '/security?view=history',
          action: '検査履歴で確認',
        });
      if (standing === 'stale' && (!result.table?.id || !result.changeDigest || !result.findings))
        open(unknown, '照合根拠なし');
      else if (standing === 'stale') open(stale, '対象・検査条件を再確認');
      else if (standing === 'found')
        open(failed, '指摘候補 ' + result.findings.length + '件を確認');
      else if (standing === 'carried')
        open(failed, '再提案前の変更案の指摘候補 ' + (result.findings?.length ?? 0) + '件を確認');
      else if (standing === 'confirmed') record(ok, '人が確認済み');
      // 指摘のない結果は、観点表ごとの最新だけを根拠に示す。
      else if (standing === 'ok' && newest) record(ok, '指摘候補なし');
    }
    // 人の確認は自動検査と別の根拠。どちらか一方の結果で、もう一方の不足や指摘を隠さない。
    const human = (state, reason, run, failures, docs = []) =>
      Object.assign(add('securityReview', state, named(reason, docs), id, run?.id, ...idsOf(docs)), {
        ...(run ? { basis: reviewBasisOf(run, failures) } : {}),
        ...(run?.targetId === id
          ? { href: historyOf(run), action: '確認履歴で確認' }
          : {
              href: '/inspection?view=check&purpose=security&targetId=' + encodeURIComponent(id),
              action: '観点表で確認',
            }),
      });
    if (!manual.some((r) => r.targetId === id)) human(unknown, '人の確認：変更案の記録なし');
    const earlier = new Set(replaced.filter((r) => successor(r) === id).map((r) => r.id));
    for (const { run, state, reason, failures } of humanChecks(
      basis,
      manual.filter((r) => r.targetId === id || earlier.has(r.targetId)),
      id,
      order,
    ))
      human(state, '人の確認：' + reason, run, failures, changed(run, state));
    const tests = cases.filter((t) => t.changeId === id);
    if (!tests.length) add('test', missing, 'ケースなし', id);
    for (const { test, state } of activeCases(basis, tests)) {
      const run = local(test.runs).findLast(
        (r) =>
          (!Object.hasOwn(r, 'caseId') || r.caseId === test.id) &&
          (!Object.hasOwn(r, 'changeId') || r.changeId === id),
      );
      const record = (state, reason) => add('test', state, reason, id, test.id, run?.id);
      if (state === unknown) record(unknown, '照合根拠なし');
      else if (state === stale) record(stale, '設計・変更案・観点から再生成');
      else if (test.proposal?.incomplete) record(unknown, '候補の条件を確認');
      else if (!run?.id || (run.status !== test.status && run.status !== 'failed'))
        record(unknown, '未実行または記録不一致');
      else if (run.status === 'failed') record(failed, '最新の実行が失敗');
      else if (run.status === 'passed') record(ok, '最新の実行が成功');
      else record(unknown, '実行状態不明');
    }
  }
  // 非機能要件の行と並んでも、何がないのかと解消先が分かるようにする。
  const [spec] = phases;
  if (!spec.evidence.length)
    Object.assign(add('spec', missing, '仕様書が未登録'), {
      href: spec.href,
      action: spec.action,
    });
  const required = shared ? [] : requiredEvidence(project);
  for (const p of phases) {
    if (!p.evidence.length)
      p.evidence.push({
        state: ['設計', '実装計画', 'タスク'].includes(p.phase) ? missing : unknown,
        reason: '対象なし',
        ids: [],
      });
    if (p.phase === '仕様' && !shared)
      for (const { state, reason } of nonfunctionalEvidence(project))
        Object.assign(add('nonfunctional', state, reason), {
          href: '/design?view=nonfunctional',
          action: '非機能要件を入力',
        });
    if (p.phase === '設計' && !shared)
      for (const { kind, state, reason, id, items, found } of requirementEvidence(project))
        Object.assign(add(kind, state, reason, id), {
          basis: basisOf(items, found),
          href: '/traceability?view=matrix',
          action: '要件ごとの設計を見る',
        });
    // 「対象なし」を消さないよう、ほかの根拠の後に足す。
    for (const { kind, state, reason, ids } of required)
      if (evidenceKinds[kind].phase === p.phase)
        Object.assign(add(kind, state, reason, ...ids), {
          href: '/design?view=baselines&required=' + encodeURIComponent(ids[0] ?? ''),
          action: '必要な資料を見る',
        });
    p.counts = labels.flatMap((state) => {
      const count = p.evidence.filter((e) => e.state === state).length;
      return count ? [state + ' ' + count + '件'] : [];
    });
  }
  return phases;
}

// 入力の状況が AI へ伝わらないよう、案件によらず同じ文にする。
const excluded =
  '対象外　非機能要件、必要な資料、要件1件ごとの対応、工程の判定はこの結果に含みません。' +
  '非機能要件、必要な資料、工程の判定は、タスク画面の工程確認で確認してください';

// 相談では自由入力・識別子を一切含めない。
export function gateSummary(project) {
  return [
    ...phaseGate(project, { shared: true }).map((p) => p.phase + '　' + p.counts.join('、')),
    excluded,
  ].join('\n');
}

export function gateTool(project) {
  const phases = phaseGate(project, { shared: true });
  const states = phases.flatMap((p) => p.evidence.map((e) => e.state));
  const status = states.includes(failed)
    ? 'failed'
    : states.every((s) => s === ok)
      ? 'passed'
      : 'skipped';
  const details = phases.flatMap((p) =>
    p.evidence.map((e) =>
      [p.phase, e.state, e.reason, ...e.ids, e.action ?? p.action, e.href ?? p.href].join(' '),
    ),
  );
  // 判定は変えず、見ていない範囲だけを伝える。
  return { name: 'check_phase_gate', status, details: [...details, excluded] };
}
