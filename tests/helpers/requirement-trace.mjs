import * as trace from '../../app/core/trace.mjs';
import { digest } from '../../app/core/patch.mjs';
import { saveDocument } from '../../app/server/design.mjs';
import { handle as testing } from '../../app/server/testing.mjs';
import { createPlan } from '../../app/services/design/catalog.mjs';
import { editRequirements, overview } from '../../app/services/design/requirements.mjs';
import { applyInspection, changeBasis } from '../../app/services/inspection/checklists.mjs';
import { changeTasks, indexTask } from '../../app/services/tasks/plan.mjs';
import {
  editRequirementLink,
  requirementDetail,
  requirementOverview,
} from '../../app/services/review/requirement-trace.mjs';

export const fiveRows = [
  '# 貸出',
  '',
  '- 備品を登録できる',
  '- 備品を検索できる',
  '- 返却期限は14日とする',
  '- 延滞した利用者には貸し出さない',
  '- 延滞は翌日に通知する',
  '',
].join('\n');

// 合成の案件に、要件の確定から変更案・テスト・レビューまでを、画面と同じ処理で記録する。
// old は、元の行の読み方をタスクに残していなかった、以前のアプリの記録にする。
export function requirementCase(
  project = { id: 'PROJECT-r', name: '合成案件', records: [], links: [] },
  { old = false } = {},
) {
  const db = { projects: [project], activeProjectId: project.id, displayName: '田中' };
  const save = (body) => {
    const row = saveDocument(project, body, trace, db);
    if (old) for (const { origin } of project.tasks ?? []) delete origin?.digest;
    return row;
  };
  const write = (content, title = '備品貸出の仕様') =>
    save({ action: 'create', type: 'SPEC', title, content });
  const rewrite = (spec, content) => save({ action: 'update', id: spec.id, content });
  const list = (spec) => overview(db, project, spec.id);
  const edit = (spec, body) =>
    editRequirements(db, project, { specId: spec.id, shown: list(spec).shown, ...body });
  const confirm = (spec, pick = () => true) => {
    const rows = list(spec).candidates;
    edit(spec, {
      action: 'confirm',
      confirm: rows.filter(pick).map(({ key }) => key),
      exclude: rows.filter((row) => !pick(row)).map(({ key }) => key),
    });
  };
  // 文が text で始まる要件と、その行から作ったタスク。
  const requirement = (text) =>
    project.requirements.find((row) => row.status === 'confirmed' && row.text?.includes(text));
  const taskOf = (text) => project.tasks.find((task) => task.origin?.excerpt.includes(text));
  function change(task, { id = 'CHANGE-' + task.id, applied = true, patch = 'diff ' + id } = {}) {
    const blocks = [{ file: 'a.js' }];
    const files = [{ path: 'a.js', added: 1, removed: 0 }];
    const row = trace.upsertRecord(project, {
      id,
      title: '変更 ' + task.title,
      taskId: task.id,
      planId: task.planId,
      specIds: [...task.specIds],
      patch,
      digest: digest(patch),
      status: applied ? 'applied' : 'proposed',
      approvals: applied ? [{ changeId: id, blocks, files, digest: digest(patch) }] : [],
      blocks,
      files,
    });
    return row;
  }
  function table(purpose) {
    const id = 'CHECKLIST-' + purpose;
    const old = project.checklists?.find((row) => row.id === id);
    if (old) return old;
    const row = { id, title: purpose, purpose, items: [{ id: 'ITEM-' + purpose, text: '照合' }] };
    (project.checklists ??= []).push(row);
    trace.upsertRecord(project, row);
    return row;
  }
  function review(targetId, status = 'pass') {
    const list = table('review');
    const target = project.records.find((row) => row.id === targetId);
    const run = applyInspection(
      project,
      {
        action: 'select',
        purpose: 'review',
        checklistId: list.id,
        targetId,
        targetHash: changeBasis(project, target).targetHash,
      },
      trace,
    );
    if (status)
      applyInspection(
        project,
        {
          action: 'record',
          inspectionId: run.id,
          itemId: list.items[0].id,
          status,
          location: 'a.js',
          reason: '照合',
        },
        trace,
      );
    return run;
  }
  const design = (specs, content = '設計の本文') =>
    save({
      action: 'create',
      type: 'DESIGN',
      title: '貸出の設計',
      content,
      sourceIds: specs.map(({ id }) => id),
    });
  function test(row, doc, actual = 2) {
    const list = table('test');
    const call = (path, body) =>
      testing(
        {
          method: 'POST',
          url: new URL('http://localhost/api/testing/' + path),
          body: { projectId: project.id, ...body },
        },
        { ...trace, updateProjects: (_, fn) => fn(db) },
      );
    const { cases } = call('generate', {
      changeId: row.id,
      designId: doc.id,
      selectedItems: [{ checklistId: list.id, itemId: list.items[0].id }],
      scenarios: [
        {
          itemId: list.items[0].id,
          title: '確認',
          precondition: 'なし',
          steps: ['操作'],
          input: 1,
          expected: 2,
          kinds: ['unit'],
        },
      ],
    });
    if (actual !== undefined) call('record', { caseId: cases[0].id, actual });
    return cases[0];
  }
  // 人が作る計画と、工程からのタスク。
  function handmade(specs, titles, title = '手で作った計画') {
    const plan = createPlan(
      project,
      { title, sourceIds: specs.map(({ id }) => id), steps: titles.map((name) => ({ title: name })) },
      trace,
    );
    const tasks = changeTasks(plan, [], { action: 'generate' }, trace.createId);
    for (const task of tasks) indexTask(project, task, trace, true);
    (project.tasks ??= []).push(...tasks);
    return { plan, tasks };
  }
  const view = (planId) => requirementOverview(project, planId);
  const detail = (row, planId = '') => requirementDetail(project, planId, row.id);
  const designOf = (text) => {
    const { id } = requirement(text);
    return view().specs.flatMap(({ rows }) => rows).find((one) => one.id === id).cells.design.state;
  };
  // 設計を除く、タスクから先の状態。
  const states = (text, planId) => {
    const { id } = requirement(text);
    const row = view(planId)
      .specs.flatMap(({ rows }) => rows)
      .find((one) => one.id === id);
    return Object.entries(row.cells).flatMap(([key, { state }]) => (key === 'design' ? [] : [state]));
  };
  function link(row, task, action = 'link', planId = '') {
    const { linkedTasks, missingTasks, choices } = detail(row, planId);
    const { revision } = [...linkedTasks, ...missingTasks, ...choices].find(
      ({ id }) => id === task.id,
    );
    const input = { requirementId: row.id, taskId: task.id, action, revision };
    editRequirementLink(db, project, planId, input);
    return input;
  }
  return {
    ...{ db, project, save, write, rewrite, list, edit, confirm, requirement, taskOf, change },
    ...{ review, design, test, handmade, view, detail, states, designOf, link, trace },
  };
}
