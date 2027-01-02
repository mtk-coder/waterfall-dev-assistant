import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../../helpers/review.mjs';
import { isolated, serve } from '../../helpers/sqlite.mjs';
import { seed, traceApi, reviewWriter, reviewSequence } from '../../helpers/traceability.mjs';
import { openRegistry, readProjects, updateProjects } from '../../../app/storage/projects.mjs';
import { findSecrets } from '../../../app/services/projects/backup.mjs';
import { fiveRows, requirementCase } from '../../helpers/requirement-trace.mjs';

test('認証・案件と計画・版の照合、手動対応の複数保存と解除、再起動', async (t) => {
  const { repo, aux } = isolated(t, setup);
  const { projectId, other, plan, spec, project, extra, second, c } = seed(repo, aux);
  const foreign = setup(t);
  updateProjects(c, (db) => {
    const doc = {
      id: 'DESIGN-foreign',
      type: 'DESIGN',
      title: '別案件の資料',
      content: '案件外',
      specIds: [],
    };
    db.projects.push({
      id: 'PROJECT-x',
      name: '別案件',
      directory: foreign.repo,
      records: [doc],
      documents: [doc],
      links: [],
    });
  });
  let server = await serve(t, aux);
  const path = '/api/traceability';
  const get = (query = {}) =>
    server.request(path + '?' + new URLSearchParams({ projectId, ...query }));
  const post = (body) => server.request(path, body);
  assert.equal((await fetch(server.url.origin + path)).status, 403);
  assert.equal((await get({ projectId: 'PROJECT-x' })).status, 409);
  assert.equal((await get({ planId: 'PLAN-x' })).status, 409);
  const scoped = await (await get({ planId: plan.id })).json();
  assert.deepEqual(
    scoped.rows.map((r) => r.id),
    [spec.id],
  );
  assert.ok(!JSON.stringify(scoped).includes(project.tasks[1].id));
  const bind = ({ version, selectionRevision, planId }) => ({
    projectId,
    version,
    selectionRevision,
    planId,
    action: 'add',
    specId: other.id,
    targetId: extra.id,
    column: 'basic',
  });
  assert.equal(
    (
      await post({
        ...bind(scoped),
        specId: spec.id,
        column: 'implementation',
        targetId: project.tasks[1].id,
      })
    ).status,
    409,
  );
  const data = await (await get()).json();
  assert.equal(data.rows.length, 2);
  assert.doesNotMatch(JSON.stringify(data), /別案件の資料|案件外/);
  const first = bind(data);
  for (const invalid of [
    { targetId: 'DESIGN-foreign' },
    { column: 'review' },
    { specId: 'SPEC-foreign' },
    { projectId: 'PROJECT-x' },
    { action: 'overwrite' },
  ])
    assert.equal((await post({ ...first, ...invalid })).status, 409);
  const one = await (await post(first)).json();
  assert.equal((await post(first)).status, 409);
  assert.equal((await post({ ...bind(one), targetId: second.id })).status, 200);
  await server.stop();
  server = await serve(t, aux);
  const two = await (await get()).json();
  assert.equal(two.rows[1].cells.basic.items.length, 2);
  const remove = { ...bind(two), action: 'remove' };
  const result = await (await post(remove)).json();
  assert.deepEqual(
    result.rows[1].cells.basic.items.map((i) => i.id),
    [second.id],
  );
  const stored = readProjects(c).projects[0];
  assert.deepEqual(stored.records, project.records);
  assert.deepEqual(stored.links, project.links);
  updateProjects(c, (db) => {
    db.activeProjectId = 'PROJECT-x';
  });
  assert.equal((await get()).status, 409);
  updateProjects(c, (db) => {
    db.activeProjectId = projectId;
  });
  assert.equal((await get({ selectionRevision: result.selectionRevision })).status, 409);
  assert.equal((await post(bind(result))).status, 409);
  const fresh = await (await get()).json();
  updateProjects(c, (db) => {
    db.projects[0].documents.find((d) => d.id === extra.id).content += '追記';
  });
  assert.equal((await post(bind(fresh))).status, 409);
});

test('計画・工程・タスクの確認記録を実 HTTP で集計し、版・別計画と重複を区別する', async (t) => {
  const { repo, aux } = isolated(t, setup);
  const { projectId, project, plan, another, c } = seed(repo, aux);
  const api = traceApi(await serve(t, aux));
  const write = await reviewWriter(api, projectId);
  const read = async (planId = '') => {
    const data = await api('traceability?' + new URLSearchParams({ projectId, planId }));
    return data.rows[0].cells.review;
  };
  await reviewSequence(write, plan, project.tasks[0].id, async (state, count, failed) => {
    for (const scope of ['', plan.id]) {
      const cell = await read(scope);
      assert.equal(cell.state, state);
      assert.equal(cell.items.length, count);
      assert.deepEqual(
        cell.items.filter((i) => i.state === '失敗').map((i) => i.targetId),
        failed,
      );
    }
    assert.equal((await read(another.id)).state, '未紐付け');
  });
  // 同じ仕様でも計画が違えば混ぜない。工程だけの確認もタスクを経由せず数える。
  const step = another.steps[0].id;
  await write(step, 'fail');
  assert.equal((await read(another.id)).state, '失敗');
  assert.equal((await read(another.id)).items.length, 1);
  await write(another.id, 'fail');
  assert.equal((await read()).state, '失敗');
  assert.equal((await read()).items.length, 5);
  assert.equal((await read(plan.id)).state, '合格');
  await write(another.id, 'pass');
  updateProjects(c, (db) => {
    const p = db.projects[0];
    p.records.find((r) => r.id === step).title += '改訂';
    p.plans.find((r) => r.id === another.id).steps[0].title += '改訂';
  });
  assert.equal((await read(another.id)).state, '古い結果');
  assert.equal((await read(plan.id)).state, '合格');
});

test('手動で対応付けた設計書は、付けた時点の仕様の版を記録し、既存の記録を上書きしない', async (t) => {
  const { repo, aux } = isolated(t, setup);
  const { projectId, other, spec, extra, design } = seed(repo, aux);
  const api = traceApi(await serve(t, aux));
  const edit = async (action, specId, targetId, column) => {
    const { version, selectionRevision } = await api(
      'traceability?' + new URLSearchParams({ projectId, planId: '' }),
    );
    const shown = { projectId, planId: '', version, selectionRevision };
    return api('traceability', { ...shown, action, specId, targetId, column });
  };
  const state = async (id) =>
    (await api('design?projectId=' + projectId)).designChecks.designs[id].state;
  await edit('add', other.id, extra.id, 'basic');
  assert.equal(await state(extra.id), 'ok');
  await api('design', { projectId, action: 'update', id: other.id, content: '改訂' });
  assert.equal(await state(extra.id), 'stale');
  await edit('remove', other.id, extra.id, 'basic');
  assert.equal(await state(extra.id), 'none');
  await edit('add', other.id, extra.id, 'basic');
  assert.equal(await state(extra.id), 'stale');
  // 出典で対応済みの古い設計書は、対応の追加だけで確認済みにしない。
  assert.equal(await state(design.id), 'unrecorded');
  await edit('add', spec.id, design.id, 'detail');
  assert.equal(await state(design.id), 'unrecorded');
});

test('2つのサーバーからの同時の結び付けで、片方だけを残し、別の要件の分は両方残す', async (t) => {
  const { repo, aux } = isolated(t, setup);
  const c = openRegistry(null, aux);
  const project = { id: 'PROJECT-a', name: '合成案件', directory: repo, records: [], links: [] };
  const app = requirementCase(project);
  app.confirm(app.write(fiveRows));
  const { tasks } = app.handmade([project.documents[0]], ['画面', '帳票']);
  updateProjects(c, (db) => {
    Object.assign(db, { activeProjectId: project.id, displayName: '田中' });
    db.projects.push(project);
  });
  const servers = [await serve(t, aux), await serve(t, aux)];
  const path = '/api/traceability/requirements';
  const base = { projectId: project.id, planId: '' };
  assert.equal((await fetch(servers[0].url.origin + path)).status, 403);
  const get = async (requirementId, server = servers[0]) =>
    (
      await server.request(
        path + '?' + new URLSearchParams({ ...base, ...(requirementId && { requirementId }) }),
      )
    ).json();
  const view = await get();
  assert.equal(view.specs[0].rows.length, 5);
  assert.equal(readProjects(c).projects[0].requirementLinks, undefined, '開くだけでは保存しない');
  const [first, second] = view.specs[0].rows;
  const body = async (row, task, action = 'link') => {
    const { detail } = await get(row.id);
    const all = [...detail.linkedTasks, ...detail.choices];
    const { revision } = all.find(({ id }) => id === task.id);
    return { ...base, requirementId: row.id, taskId: task.id, action, revision };
  };
  const same = await body(first, tasks[0]);
  const results = await Promise.all(servers.map((server) => server.request(path, same)));
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
  const saved = () => readProjects(c).projects[0].requirementLinks;
  assert.deepEqual([saved().length, saved()[0].history.length], [1, 1]);
  const pair = [await body(second, tasks[0]), await body(first, tasks[1])];
  // 書き込みの順番待ちで断られた分は、同じ内容を送り直せる。
  const both = await Promise.all(
    servers.map(async (server, i) => {
      for (let n = 0; n < 50; n++) {
        const response = await server.request(path, pair[i]);
        const result = await response.json();
        if (response.status === 200) return result;
        assert.match(result.error, /別の操作中/);
      }
    }),
  );
  assert.equal(saved().length, 3);
  const { detail, overview, signer } = both[0];
  assert.equal(signer, '田中');
  assert.deepEqual(detail.linkedTasks.map(({ kind }) => kind).sort(), ['automatic', 'manual']);
  assert.equal(overview.specs.length, 1);
  // 見ている間に要件の文やタスクが変わった場合は保存しない。
  const late = await body(second, tasks[1]);
  updateProjects(c, (db) => {
    db.projects[0].tasks.find(({ id }) => id === tasks[1].id).description = '変えた内容';
  });
  assert.equal((await servers[1].request(path, late)).status, 409);
  for (const more of [{ projectId: 'PROJECT-x' }, { planId: 'PLAN-x' }, { requirementId: 'REQ-x' }, { taskId: 3 }])
    assert.equal((await servers[0].request(path, { ...late, ...more })).status, 409);
  // 表示名に書いた値も、控えの検査で「要件の対応」に数える。検出の形だけを満たす合成値。
  const db = readProjects(c);
  db.projects[0].requirementLinks[0].history[0].name = 'gl' + 'pat-' + 'synthetic0';
  assert.ok(findSecrets(db, []).rows.some(({ area }) => area === '要件の対応'));
});
