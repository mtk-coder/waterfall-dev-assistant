import test from 'node:test';
import * as trace from '../../../../app/core/trace.mjs';
import { handle } from '../../../../app/server/design.mjs';
import assert from 'node:assert/strict';
import { launch, setup } from '../../../helpers/review.mjs';
import { context } from '../../../../app/integrations/git.mjs';
import { readProjects, updateProjects } from '../../../../app/storage/projects.mjs';
import { instructionVersion } from '../../../../app/core/ai-results.mjs';
import { readUnits } from '../../../../app/services/design/requirement-rows.mjs';
import { collectChatEvidence } from '../../../../app/services/consistency/chat-evidence.mjs';

async function fixture(t) {
  const { repo, aux } = setup(t);
  const c = context(repo);
  const { url, request } = await launch(t, repo);
  async function post(path, data, id, status = 200) {
    const response = await request('/api/' + path, {
      method: 'POST',
      headers: {
        Origin: url.origin,
        'Content-Type': 'application/json',
        ...(id ? { 'X-Registration-Id': id } : {}),
      },
      body: JSON.stringify(data),
    });
    const result = await response.json();
    assert.equal(response.status, status, result.error);
    return result;
  }
  const { activeProjectId: projectId } = await post('projects', {
    action: 'create',
    directory: repo,
    name: '合成',
  });
  const send = (path, data, ...args) => post(path, { projectId, ...data }, ...args);
  const design = (data, ...args) => send('design?expectedProjectId=' + projectId, data, ...args);
  const get = async (path) => (await request('/api/' + path)).json();
  return { c, aux, projectId, send, design, get, read: () => readProjects(c).projects[0] };
}
const spec = {
  action: 'create',
  type: 'SPEC',
  title: '受付',
  content: '# 機能\n- REQ-1 入力する\n- REQ-2 保存する\n- REQ-3 未定',
};
const rule = { action: 'create', kind: 'RULE', title: '規約', text: '記録する' };
const table = {
  action: 'create',
  purpose: 'implementation',
  title: '入力検証',
  items: [{ text: '必須' }],
};

test('同一操作の並行送信・応答喪失後の再送、別操作、別案件、旧形式を区別する', async (t) => {
  const { read, design, get, send, aux, projectId } = await fixture(t);
  for (const [path, body, id] of [
    ['design?expectedProjectId=' + projectId, spec, 'one'],
    ['inspection', table, 'two'],
    ['ai-rules', rule, 'three'],
  ]) {
    const create = () => send(path, body, id);
    const results = await Promise.all([create(), create()]);
    const saved = read();
    const retry = await create();
    assert.equal(results[0].id, results[1].id);
    assert.equal(retry.id, results[0].id);
    assert.equal(retry.taskGeneration.count, 0);
    assert.equal(
      results.reduce((n, r) => n + r.taskGeneration.count, 0),
      body === spec ? 3 : 0,
    );
    assert.deepEqual(retry.taskGeneration.planIds, [saved.plans[0].id]);
    await send(path, { ...body, title: '異なる入力' }, id, 409);
    assert.deepEqual(read(), saved);
  }
  const p = read();
  assert.deepEqual(
    [
      p.documents.length,
      p.plans.length,
      p.tasks.length,
      p.aiRules.rules.length,
      p.checklists.length,
    ],
    [1, 1, 3, 1, 1],
  );
  const second = await design(spec, 'other');
  assert.notEqual(second.id, p.documents[0].id);
  const catalog = await get('design?projectId=' + projectId);
  assert.equal(catalog.documents.length, 2);
  assert.equal(catalog.plans.length, 2);
  assert.equal(new Set(read().tasks.map((t) => t.id)).size, 6);
  assert.deepEqual(read().tasks.slice(0, 3), p.tasks);
  const legacy = await design(spec);
  assert.equal((await design(spec)).id, legacy.id);
  const saved = read();
  await send('projects', { action: 'create', directory: aux, name: '別' });
  await design(spec, 'one', 409);
  assert.deepEqual(read(), saved);
});

test('編集・中断・依存・手動指定・完了・削除を原本改訂後も維持し旧指示を拒否', async (t) => {
  const { design, send, read, get, projectId, c } = await fixture(t);
  const r = await send('ai-rules', rule);
  const checklist = await send('inspection', table);
  const template = await send('ai-rules', { ...rule, kind: 'TEMPLATE' });
  assert.equal(read().tasks?.length ?? 0, 0);
  const doc = await design(spec, 'save');
  const planId = doc.taskGeneration.planIds[0];
  const tasks = (action, fields = {}) => send('tasks', { action, planId, ...fields });
  const [a, b, d] = read().tasks;
  assert.ok(read().tasks.every((t) => t.status === 'pending' && !Object.hasOwn(t, 'ruleIds')));
  assert.match(d.title, /要確認/);
  const taskId = a.id;
  const ruleIds = [r.id];
  const input = {
    taskId,
    ruleIds,
    templateId: template.id,
    ai: 'Claude',
    request: '入力条件を確認',
    policy: { allowedPaths: ['src/'], deniedPaths: [], maxFiles: 1, maxLines: 3 },
  };
  const instruct = (action = 'preview', fields = {}, status) =>
    send('ai-rules/instructions', { ...input, action, ...fields }, undefined, status);
  await tasks('update', { taskId: b.id, status: 'done' });
  await tasks('update', { taskId, title: '確認', dependsOn: [b.id], status: 'in_progress' });
  await tasks('pause', { taskId, checked: ['前半'], remaining: ['後半'] });
  await tasks('delete', { taskId: d.id });
  await tasks('create', { title: '手動', description: '追記' });
  await send('ai-rules', { action: 'setTaskRules', taskId, ruleIds });
  await send('inspection', {
    action: 'assign',
    taskId,
    checklistId: checklist.id,
    purpose: table.purpose,
  });
  const evidence = () =>
    collectChatEvidence(readProjects(c), { projectId, taskId, ruleIds }).version;
  const old = evidence();
  const version = instructionVersion(read(), input);
  const preview = await instruct();
  await tasks('update', { taskId, description: '修正後の内容' });
  assert.notEqual(evidence(), old);
  assert.notEqual(instructionVersion(read(), input), version);
  await instruct('record', { previewId: preview.previewId }, 409);
  assert.match((await instruct()).instruction, /確認\n\n作業内容\n修正後の内容/);
  const before = read().tasks;
  assert.deepEqual(before[0].checkpoint, { checked: ['前半'], remaining: ['後半'] });
  assert.deepEqual(before[0].ruleIds, ruleIds);
  assert.equal(before[0].checklistIds.implementation, checklist.id);
  const revision = {
    action: 'update',
    id: doc.id,
    title: '変更',
    content: spec.content.replace('入力する', '入力を訂正') + '\n- REQ-4 通知する',
  };
  assert.equal((await design(revision)).taskGeneration.count, 1);
  assert.equal((await design(revision)).taskGeneration.count, 0);
  await tasks('generate');
  assert.deepEqual(read().tasks.slice(0, 3), before);
  assert.equal(read().tasks.length, 4);
  assert.equal(read().tasks[3].status, 'pending');
  assert.equal(
    read().tasks.some((t) => t.id === d.id),
    false,
  );
  assert.equal(
    (await get('inspection')).taskChecklists.find(
      (x) => x.taskId === taskId && x.purpose === table.purpose,
    ).source,
    'manual',
  );
  await design({ action: 'delete', id: doc.id }, undefined, 409);
});

test('旧案件の閲覧・規約と表の追加・再保存で過去資料の一括生成なし。TSVの新しい行のみ追加', async (t) => {
  const { c, send, design, read, get, projectId } = await fixture(t);
  updateProjects(c, (db) => {
    const p = db.projects[0];
    p.documents = ['SPEC-a', 'SPEC-b'].map((id) => ({
      id,
      type: 'SPEC',
      title: '以前',
      content: 'ID\t要件\nREQ-1\t既存',
      sourceIds: [],
      specIds: [id],
    }));
    p.records.push(...p.documents.map(({ id, title, specIds }) => ({ id, title, specIds })));
  });
  await get('design?projectId=' + projectId);
  await send('ai-rules', rule);
  await send('inspection', table);
  const old = read().documents[0];
  await design({ action: 'update', id: old.id, title: '旧資料' });
  assert.equal(read().plans?.length ?? 0, 0);
  await design({ action: 'update', id: old.id, content: old.content + '\nREQ-2\t追加' });
  assert.equal(read().tasks.length, 1);
  assert.equal(read().tasks[0].description, 'REQ-2 / 追加');
  assert.deepEqual(read().tasks[0].specIds, [old.id]);
});

test('タスク索引の失敗は仕様・計画・操作記録と一緒に取り消し、同じ操作で再試行できる', async (t) => {
  const { read, c, projectId, design } = await fixture(t);
  const before = read();
  const url = new URL('http://localhost/api/design?expectedProjectId=' + projectId);
  assert.throws(
    () =>
      handle(
        { c, method: 'POST', url, body: { projectId, ...spec }, registrationId: 'retry' },
        {
          trace: {
            ...trace,
            linkRecords(p, link) {
              if (link.relation === 'hasTask') throw new Error('模擬失敗');
              return trace.linkRecords(p, link);
            },
          },
        },
      ),
    /模擬失敗/,
  );
  assert.deepEqual(read(), before);
  assert.equal((await design(spec, 'retry')).taskGeneration.count, 3);
});

test('Markdown表・箇条書きの重複と不確定な行、見出しだけの資料、長大な資料を扱う', async (t) => {
  const { read, design } = await fixture(t);
  const create = (content) => design({ ...spec, content });
  await create(
    '# 仕様\n| ID | 要件 |\n| --- | --- |\n| REQ-1 | 入力 |\n| REQ-1 | 別の内容 |\n- [ ] 保存\n- 保存\n~~~\n見本\n~~~',
  );
  assert.equal(read().tasks.length, 2);
  assert.match(read().tasks[0].title, /要確認/);
  assert.equal(read().tasks[1].title, '保存');
  await create('ID\t要件\nREQ-5\t"一行目\n二行目"\nREQ-6\t次の要件');
  assert.equal(read().tasks.length, 4);
  assert.equal(read().tasks[2].description, 'REQ-5 / 一行目\n二行目');
  assert.equal(read().tasks[3].origin.line, 4);
  await create('# 見出し');
  assert.match(read().tasks.at(-1).title, /要確認/);
  const huge = await create(Array.from({ length: 300 }, (_, i) => '行' + i).join('\n'));
  assert.equal(huge.taskGeneration.count, 257);
  assert.match(read().tasks.at(-1).title, /要確認/);
});

test('完了済みの無記名要件を別件に差し替えたら再読込時も未着手と旧履歴を残す', async (t) => {
  const { design, read, send, get, projectId } = await fixture(t);
  const doc = await design({ ...spec, content: '請求書を印刷する' });
  const [planId] = doc.taskGeneration.planIds;
  const list = () => get('tasks?' + new URLSearchParams({ projectId, planId }));
  const taskId = read().tasks[0].id;
  const {
    tasks: [old],
  } = await send('tasks', {
    action: 'update',
    planId,
    taskId,
    title: '請求書の出力',
    description: '手動で変更済み',
    status: 'done',
  });
  assert.equal((await list()).percent, 100);
  const update = { action: 'update', id: doc.id, content: 'ユーザーを招待する' };
  const saved = await design(update);
  const current = await list();
  assert.deepEqual([saved.taskGeneration.count, current.total, current.percent], [1, 2, 50]);
  const [completed, added] = current.tasks;
  assert.deepEqual(completed, old);
  assert.notEqual(added.id, taskId);
  assert.equal(added.status, 'pending');
  assert.equal(added.title, '要確認：ユーザーを招待する');
  assert.equal(added.description, update.content);
  assert.equal(added.origin.excerpt, update.content);
  assert.equal(added.origin.line, 1);
  assert.deepEqual(added.specIds, [doc.id]);
  assert.equal((await design(update)).taskGeneration.count, 0);
  assert.deepEqual(await list(), current);
  await send('tasks', { action: 'delete', taskId: added.id, planId });
  await design({ ...update, content: '請求書を印刷する' });
  await design(update);
  await send('tasks', { action: 'generate', planId });
  assert.deepEqual((await list()).tasks, [old]);
});

test('並べ替えと明示IDの改訂を区別し、部分差替では不明な全行を確認対象にする', async (t) => {
  const { design, read } = await fixture(t);
  const doc = await design({ ...spec, content: '保存\n印刷\nREQ-1 検索' });
  const update = async (content) =>
    (await design({ action: 'update', id: doc.id, content })).taskGeneration.count;
  const original = read().tasks;
  assert.equal(await update('REQ-1 検索\n印刷\n保存'), 0);
  assert.ok(!read().plans[0].material.review);
  assert.equal(await update('REQ-1 再検索\n印刷\n保存'), 0);
  assert.ok(read().plans[0].material.review);
  assert.deepEqual(read().tasks, original);
  const revision = 'REQ-1 再検索\n招待\n保存\n申請\nREQ-2 検証';
  assert.equal(await update(revision), 3);
  const tasks = read().tasks;
  assert.deepEqual(tasks.slice(0, 3), original);
  assert.deepEqual(
    tasks.slice(3).map((task) => [task.title, task.origin.line, task.status]),
    [
      ['要確認：招待', 2, 'pending'],
      ['要確認：申請', 4, 'pending'],
      ['REQ-2 検証', 5, 'pending'],
    ],
  );
  assert.equal(await update(revision), 0);
  assert.equal(await update(revision.split('\n').reverse().join('\n')), 0);
  assert.deepEqual(read().tasks, tasks);
});

test('表の行は、見出しで決まる読み方の照合値をタスクに残す', async (t) => {
  const { design, read } = await fixture(t);
  const keyOf = (text) => readUnits(text).units[0].key;
  const digests = () =>
    read().tasks.filter(({ origin }) => origin.excerpt.includes('冊')).map(({ origin }) => origin.digest);
  const table = (head) => '| ' + head + ' | 内容 |\n|---|---|\n| 5 | 冊数 |\n';
  await design({ ...spec, content: table('No') });
  assert.deepEqual(digests(), [keyOf('- 冊数')]);
  const other = await design({ ...spec, title: '別の仕様', content: table('上限') });
  assert.deepEqual(digests()[1], keyOf('| 5 | 冊数 |'));
  // 特定の行から作っていないタスクには残さない。
  await design({ ...spec, title: '空の仕様', content: '# 見出し' });
  assert.equal(read().tasks.at(-1).origin.digest, undefined);
  assert.ok(other.id);
});
