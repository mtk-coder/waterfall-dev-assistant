import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createBaseline, fixable } from '../../app/services/design/baselines.mjs';
import { catalog } from '../../app/services/review/tools.mjs';
import { gateSummary, gateTool } from '../../app/services/tasks/phase-gate.mjs';
import { generated, propose, start } from '../helpers/implementation-context.mjs';
import { git } from '../helpers/review.mjs';
import { updateProjects } from '../../app/storage/projects.mjs';

const path = '/api/requirements';
const file = 'long.txt';

test('要件の記録は相談・依頼・Tool の結果・要約に入れず、対応表と工程確認の結果も変えない', async (t) => {
  const app = await start(t, (root) => {
    writeFileSync(join(root, file), 'one\ntwo\n');
    git(root, 'add', '--', file);
  });
  const { projectId } = app.ids;
  // 自動で作ったタスクに残る、元の行の読み方の照合値。
  const origin = { line: 1, excerpt: '目印の元の行', digest: '目印の照合値' };
  updateProjects(app.c, (db) => {
    const { tasks } = db.projects.find(({ id }) => id === projectId);
    tasks.find(({ id }) => id === 'TASK-a').origin = origin;
  });
  // 設計書を仕様書に対応させる。
  updateProjects(app.c, (db) => {
    const { documents, records } = db.projects.find(({ id }) => id === projectId);
    for (const row of [...documents, ...records])
      if (row.id === 'DESIGN-z') Object.assign(row, { sourceIds: ['SPEC-a'], specIds: ['SPEC-a'] });
  });
  await app.impact({ targets: [{ file }] });
  const sources = { targetPaths: [file], sourceIds: ['TASK-a', 'SPEC-a', 'DESIGN-z'] };
  // 仕様・設計・観点・規約の4件。
  const evidenceIds = ['E1', 'E2', 'E3', 'E4'];
  const proposals = propose(file);
  for (const row of proposals.candidates) row.evidenceIds = evidenceIds;
  const compared = await app.send({ ...sources, request: '照合' }, proposals);
  const patch =
    `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n` +
    '@@ -1,2 +1,2 @@\n-one\n+new\n two\n';
  const { comparisonId } = compared;
  const result = generated([file, patch]);
  for (const block of result.blocks)
    Object.assign(block, { evidenceIds, checks: evidenceIds.map(() => block.checks[0]) });
  const made = await app.send(
    { ...sources, request: '照合', comparisonId, candidateId: 'C1' },
    result,
  );
  assert.ok(made.resultId, made.status);
  const { resultId } = made;
  const project = () => app.project();
  const view = () => app.ok(path + '?' + new URLSearchParams({ projectId, specId: 'SPEC-a' }));
  const outputs = async () => {
    const { choices } = await app.ok('/api/ai-rules/instructions?tracked');
    const tools = [];
    for (const tool of catalog)
      tools.push(
        await app.call('/api/implementation/tools/call', {
          name: tool.name,
          arguments: { ...app.ids, resultId },
        }),
      );
    assert.ok(tools.filter((row) => row.status === 200).length >= 5);
    const [, shown] = await app.review({
      ...sources,
      request: '送信内容の確認',
    });
    const { rows } = await app.ok('/api/traceability?projectId=' + projectId);
    return [
      JSON.stringify([choices, tools, rows, gateSummary(project()), gateTool(project())]),
      JSON.stringify([shown.payload, app.sent]),
    ];
  };
  const before = await outputs();
  const first = await view();
  assert.ok(first.candidates.length);
  await app.ok('/api/display-name', { displayName: '目印の名前' });
  const saved = await app.ok(path, {
    projectId,
    specId: 'SPEC-a',
    shown: first.shown,
    action: 'confirm',
    confirm: first.candidates.map((row) => row.key),
    exclude: [],
  });
  // 人の結び付けも、確定した要件と同じく画面だけで使う。
  const traced = '/api/traceability/requirements';
  const requirementId = saved.confirmed[0].id;
  const { detail } = await app.ok(
    traced + '?' + new URLSearchParams({ projectId, planId: '', requirementId }),
  );
  const [task] = detail.choices;
  await app.ok(traced, {
    projectId,
    planId: '',
    requirementId,
    taskId: task.id,
    action: 'link',
    revision: task.revision,
  });
  // 設計書で扱う要件の選択と、基準の版に残した要件の一覧も同じ。
  const chosen = '/api/requirements/designs';
  const shown = await app.ok(
    chosen + '?' + new URLSearchParams({ projectId, designId: 'DESIGN-z' }),
  );
  await app.ok(chosen, {
    ...{ projectId, designId: 'DESIGN-z', seen: shown.version, shown: shown.shown },
    choices: { [requirementId]: true },
  });
  assert.equal(project().requirementLinks.length, 2);
  updateProjects(app.c, (db) => {
    const own = db.projects.find(({ id }) => id === projectId);
    createBaseline(db, own, { title: '目印の版', ...fixable(own) }, () => {});
  });
  const [base] = project().baselines;
  assert.ok(base.texts.requirements.version);
  assert.deepEqual(await outputs(), before, '結び付けの前後で同じ');
  const withdrawn = await app.ok(path, {
    projectId,
    specId: 'SPEC-a',
    shown: saved.shown,
    action: 'withdraw',
    id: saved.confirmed[0].id,
  });
  assert.equal(withdrawn.withdrawn.length, 1);
  const after = await outputs();
  assert.deepEqual(after, before, '確定の前後で同じ');
  for (const row of project().requirements)
    for (const value of [row.id, row.digest, row.history[0].at, '目印の名前'])
      assert.ok(!after.join().includes(value), value);
  const links = project().requirementLinks.flatMap((link) => [link.content, link.history[0].at]);
  for (const value of [origin.digest, ...links, ...Object.values(base.texts.requirements), '目印の版'])
    assert.ok(!after.join().includes(value), value);
});

test('MCP の道具と AI の結果の反映に、要件を確定する操作がない', async (t) => {
  const app = await start(t);
  const before = app.project().requirements;
  for (const tool of catalog) assert.doesNotMatch(tool.name, /requirement/i);
  for (const name of ['confirm_requirements', 'requirements', 'withdraw_requirement', 'link_requirement', 'save_design_requirements']) {
    const { status } = await app.call('/api/implementation/tools/call', {
      name,
      arguments: app.ids,
    });
    assert.notEqual(status, 200, name);
  }
  assert.equal(app.project().requirements, before);
});
