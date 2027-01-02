import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generated, propose, start } from '../helpers/implementation-context.mjs';
import { git, setup } from '../helpers/review.mjs';
import { isolated, serve } from '../helpers/sqlite.mjs';
import { textVersion } from '../../app/core/version.mjs';
import { catalog } from '../../app/services/review/tools.mjs';
import { gateSummary, gateTool } from '../../app/services/tasks/phase-gate.mjs';
import { addDecision } from '../../app/services/projects/decisions.mjs';
import { createRequest, decideRequest, overview } from '../../app/services/projects/ledger.mjs';
import { outlineView, saveOutline } from '../../app/services/projects/outline.mjs';
import { openRegistry, readProjects, updateProjects } from '../../app/storage/projects.mjs';

const paths = ['traceability', 'ai-rules', 'inspection', 'security', 'phase-decisions'];
const locked = /操作中|使用中|EPERM|EBUSY/;

test('2つの実サーバーから同時に登録・採否・保存しても、二重にも失いもせず、ほかの結果と AI 用の情報に出さない', async (t) => {
  const { repo, aux } = isolated(t, setup);
  const home = join(realpathSync(aux), 'ホーム');
  mkdirSync(home);
  const servers = [await serve(t, home), await serve(t, home)];
  const [a, b] = servers;
  // 保存の順番待ちの間だけ送り直し、成否はそのまま返す。
  const send = async (server, path, body) => {
    for (let i = 0; i < 400; i++) {
      const response = await server.request('/api/' + path, body);
      const data = await response.json();
      if (response.ok || !locked.test(data.error)) return { status: response.status, data };
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.fail('保存の順番が来ませんでした。');
  };
  const call = async (...args) => {
    const { status, data } = await send(...args);
    assert.equal(status, 200, data.error);
    return data;
  };
  const { activeProjectId: projectId } = await call(a, 'projects', {
    action: 'create',
    directory: realpathSync(repo),
    name: '合成案件',
  });
  const spec = await call(a, 'design', {
    ...{ projectId, action: 'create', type: 'SPEC', title: '貸出' },
    content: '期限は7日',
  });
  const query = '?projectId=' + projectId;
  // 仕様書の行から確定した要件は、変更要求の登録・採否・保存で変わらない。
  const wanted = 'requirements' + query + '&specId=' + spec.id;
  const { shown: listed, candidates } = await call(a, wanted);
  await call(a, 'requirements', {
    ...{ projectId, specId: spec.id, shown: listed, action: 'confirm', exclude: [] },
    confirm: candidates.map((row) => row.key),
  });
  const project = () => readProjects(openRegistry(null, home)).projects[0];
  const results = async () => {
    const all = {};
    const { changeRequests, ...design } = await call(a, 'design' + query);
    const [task] = project().tasks;
    for (const path of [
      'report',
      wanted,
      'tasks' + query + '&planId=' + task.planId,
      'conflicts' + query + '&taskId=' + task.id,
      ...paths.map((path) => path + query),
    ]) {
      const response = await a.request('/api/' + path);
      all[path] = await response.text();
      assert.equal(response.status, 200, path + all[path]);
    }
    return [{ ...all, design: JSON.stringify(design) }, changeRequests];
  };
  const [before] = await results();
  const { requirements } = project();
  assert.deepEqual(
    requirements.map((row) => [row.specId, row.text, row.status]),
    [[spec.id, '期限は7日', 'confirmed']],
  );

  // 応答が届かず両方のサーバーへ送り直した登録は1件、別々の登録はすべて残す。
  const create = (server, key, title) =>
    call(server, 'ledger', {
      ...{ projectId, action: 'createRequest', key, title, content: '目印の依頼' },
      ...{ reason: '目印の事情', impact: '目印の影響', specIds: [spec.id] },
    });
  const key = randomUUID();
  const made = await Promise.all(
    servers.flatMap((server, n) => [
      create(server, key, '目印の同じ登録'),
      ...[1, 2].map((i) => create(server, randomUUID(), '目印の登録' + n + i)),
    ]),
  );
  const ids = new Set(made.map((row) => row.done));
  assert.equal(ids.size, 5);
  const rows = project().changeRequests;
  assert.deepEqual(rows.map((row) => row.id).sort(), [...ids].sort());
  assert.deepEqual(
    rows.map((row) => row.number),
    [1, 2, 3, 4, 5],
  );

  // 同じ表示から同時に決めた採否は、先の1件だけを残す。
  const id = 'CR-' + key;
  const { shown } = (await call(a, 'ledger' + query)).requests.find((row) => row.id === id);
  const decided = await Promise.all(
    servers.map((server, n) =>
      send(server, 'ledger', {
        ...{ projectId, action: 'decideRequest', id, shown },
        ...{ decision: 'adopted', reason: '目印の採否' + n },
      }),
    ),
  );
  assert.deepEqual(decided.map((row) => row.status).sort(), [200, 409]);
  const saved = () => project().changeRequests.find((row) => row.id === id);
  const winner = decided.findIndex((row) => row.status === 200);
  assert.deepEqual(
    saved().history.map((row) => row.reason),
    ['目印の採否' + winner],
  );

  // 登録と採否では、ほかの画面の結果と AI に渡す材料が1文字も変わらない。
  const [after, adopted] = await results();
  assert.deepEqual(after, before);
  assert.deepEqual(
    adopted.map((row) => row.id),
    [id],
  );

  // 同じ版から同時に直した保存は、先の1件の本文と版だけを残す。
  const edits = await Promise.all(
    servers.map((server, n) =>
      send(server, 'design', {
        ...{ projectId, action: 'update', id: spec.id, content: '期限は14日' + n },
        changeRequest: { id, seen: textVersion('期限は7日') },
      }),
    ),
  );
  assert.deepEqual(edits.map((row) => row.status).sort(), [200, 409]);
  const content = '期限は14日' + edits.findIndex((row) => row.status === 200);
  assert.equal(project().documents.find((doc) => doc.id === spec.id).content, content);
  assert.deepEqual(
    saved().edits.map((edit) => [edit.before, edit.after]),
    [[textVersion('期限は7日'), textVersion(content)]],
  );

  // 変更要求を選ばない保存と、別の変更要求の変更は、同時でもどちらも残る。
  const other = (await call(a, 'ledger' + query)).requests.find((row) => row.id !== id);
  await Promise.all([
    call(a, 'design', { projectId, action: 'update', id: spec.id, content: '期限は21日' }),
    call(b, 'ledger', {
      ...{ projectId, action: 'updateRequest', id: other.id, revision: other.revision },
      ...{ title: other.title, content: '目印の直した依頼', reason: '', impact: '' },
      specIds: [spec.id],
    }),
  ]);
  assert.equal(project().documents.find((doc) => doc.id === spec.id).content, '期限は21日');
  assert.equal(
    project().changeRequests.find((row) => row.id === other.id).content,
    '目印の直した依頼',
  );
  assert.equal(saved().edits.length, 1);

  // 結び付けた保存で文が変わると、要件の一覧で確認を求め、確定した記録は残る。
  assert.deepEqual(project().requirements, requirements);
  const { confirmed } = await call(a, wanted);
  assert.deepEqual(
    confirmed.map((row) => [row.id, row.state]),
    [[requirements[0].id, 'missing']],
  );

  // 送り直した決定は1件、同じ決定の同時の置き換えは先の1件だけを残す。目的・範囲も同じ。
  const both = (body) =>
    Promise.all(servers.map((server, n) => send(server, 'ledger', { projectId, ...body(n) })));
  const decide = { action: 'addDecision', date: '2027-01-01', linkIds: [spec.id, id] };
  const twice = { ...decide, key: randomUUID(), content: '目印の決定' };
  assert.deepEqual(
    (await both(() => twice)).map((row) => row.status),
    [200, 200],
  );
  const view = async (name) => call(b, 'ledger' + query + '&view=' + name);
  const [old] = (await view('decisions')).decisions;
  const next = await both((n) => ({
    ...{ ...decide, key: randomUUID(), content: '目印の次の決定' + n },
    ...{ replaces: old.id, revision: old.revision },
  }));
  assert.deepEqual(next.map((row) => row.status).sort(), [200, 409]);
  // 前を指さない決定は、同時でもどちらも残る。
  await both((n) => ({ ...decide, key: randomUUID(), content: '目印の別の決定' + n }));
  const { decisions } = project();
  assert.deepEqual(
    decisions.map((row) => [row.number, row.replaces]),
    [
      [1, null],
      [2, old.id],
      [3, null],
      [4, null],
    ],
  );
  const { revision } = await view('outline');
  const wrote = await both((n) => ({ action: 'saveOutline', revision, purpose: '目印の目的' + n }));
  assert.deepEqual(wrote.map((row) => row.status).sort(), [200, 409]);
  const { outline } = project();
  assert.equal(outline.purpose, '目印の目的' + wrote.findIndex((row) => row.status === 200));
  assert.equal(outline.changes.length, 1);

  const [last] = await results();
  for (const [path, text] of Object.entries(last)) assert.equal(/目印|CR-/.test(text), false, path);
  const rest = { ...project(), changeRequests: [], decisions: [], outline: {} };
  assert.equal(/目印|CR-/.test(JSON.stringify(rest)), false);
});

test('案件の記録は、AI へ送る内容・Tool の結果・要約に入れず、Tool から採否もできない', async (t) => {
  const file = 'long.txt';
  const app = await start(t, (root) => {
    writeFileSync(join(root, file), 'one\ntwo\n');
    git(root, 'add', '--', file);
  });
  const { projectId } = app.ids;
  await app.impact({ targets: [{ file }] });
  const sources = { targetPaths: [file], sourceIds: ['TASK-a', 'SPEC-a'] };
  const proposals = propose(file);
  for (const row of proposals.candidates) row.evidenceIds = ['E1', 'E2', 'E3'];
  const { comparisonId } = await app.send({ ...sources, request: '照合' }, proposals);
  const patch =
    `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n` +
    '@@ -1,2 +1,2 @@\n-one\n+new\n two\n';
  const { resultId } = await app.send(
    { ...sources, request: '照合', comparisonId, candidateId: 'C1' },
    generated([file, patch]),
  );
  assert.ok(resultId);
  const outputs = async () => {
    const tools = [];
    for (const { name } of catalog)
      tools.push(
        await app.call('/api/implementation/tools/call', {
          name,
          arguments: { ...app.ids, resultId },
        }),
      );
    assert.ok(tools.filter((row) => row.status === 200).length >= 5);
    const [, shown] = await app.review({ ...sources, request: '送信内容の確認' });
    const { rows } = await app.ok('/api/traceability?projectId=' + projectId);
    const project = app.project();
    return JSON.stringify([
      ...[tools, rows, gateSummary(project), gateTool(project)],
      ...[shown.payload, app.sent],
    ]);
  };
  const before = await outputs();
  await app.ok('/api/display-name', { displayName: '目印の名前' });
  // この起動の形では画面用の API を使えないため、画面が呼ぶのと同じ処理で残す。
  const [row] = updateProjects(app.c, (db) => {
    const [project] = db.projects;
    const find = () => undefined;
    createRequest(db, project, {
      ...{ key: randomUUID(), title: '目印の題名', content: '目印の依頼' },
      ...{ reason: '目印の事情', impact: '目印の影響', specIds: ['SPEC-a'] },
    });
    const [{ id, shown }] = overview(db, project, find).requests;
    decideRequest(db, project, { id, shown, decision: 'adopted', reason: '目印の採否' });
    addDecision(db, project, {
      ...{ key: randomUUID(), date: '2027-01-01', content: '目印の決定', reason: '目印の根拠' },
      ...{ options: '目印の案', linkIds: ['SPEC-a', id] },
    });
    const { revision } = outlineView(db, project);
    saveOutline(db, project, { revision, purpose: '目印の目的', excluded: '目印の範囲外' });
    return overview(db, project, find).requests;
  });
  assert.deepEqual([row.status, row.name], ['adopted', '目印の名前']);
  assert.equal(await outputs(), before, '登録と採否、決定、目的・範囲の前後で同じ');
  assert.doesNotMatch(before, /目印/);

  for (const tool of catalog)
    assert.doesNotMatch(tool.name, /ledger|change_request|decide|decision|outline/i);
  const records = ({ changeRequests, decisions, outline }) => [changeRequests, decisions, outline];
  const saved = records(app.project());
  for (const name of ['decideRequest', 'createRequest', 'addDecision', 'saveOutline']) {
    const { status } = await app.call('/api/implementation/tools/call', {
      name,
      arguments: { ...app.ids, id: row.id, decision: 'rejected', reason: '不要' },
    });
    assert.notEqual(status, 200, name);
  }
  assert.deepEqual(records(app.project()), saved);
});
