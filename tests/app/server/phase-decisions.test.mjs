import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { setup } from '../../helpers/review.mjs';
import { stopServer } from '../../helpers/stop-server.mjs';
import * as trace from '../../../app/core/trace.mjs';
import { saveDocument } from '../../../app/server/design.mjs';
import { handle as baselines } from '../../../app/server/baselines.mjs';
import { handle } from '../../../app/server/phase-decisions.mjs';
import { server } from '../../../app/server/web.mjs';
import { findSecrets } from '../../../app/services/projects/backup.mjs';
import { change } from '../../../app/services/projects/registry.mjs';
import { openRegistry, readProjects, updateProjects } from '../../../app/storage/projects.mjs';
import { transaction } from '../../../app/storage/sqlite.mjs';
import { listVersions, versionBatch } from '../../../app/storage/versions.mjs';

const path = '/api/phase-decisions';

function prepare(t) {
  const { repo, aux } = setup(t);
  const home = realpathSync(aux);
  const other = join(home, '別案件');
  mkdirSync(other);
  const c = openRegistry(null, home);
  updateProjects(c, (db) => {
    change(db, { action: 'create', directory: other, name: '別案件' });
    change(db, { action: 'create', directory: repo, name: '合成案件' });
    db.activeProjectId = db.projects[1].id;
  });
  const projectId = readProjects(c).activeProjectId;
  const project = () => readProjects(c).projects.find((p) => p.id === projectId);
  const save = (body) =>
    updateProjects(c, (db) =>
      saveDocument(
        db.projects.find((p) => p.id === projectId),
        body,
        trace,
      ),
    );
  const get = (query = {}) =>
    handle({
      c,
      method: 'GET',
      url: new URL('http://localhost' + path + '?' + new URLSearchParams({ projectId, ...query })),
    });
  const post = (body) =>
    handle({
      c,
      method: 'POST',
      url: new URL('http://localhost' + path),
      body: { projectId, result: 'done', reason: '理由', ...body },
    });
  const phase = (key, view = get()) => view.phases.find((row) => row.key === key);
  const judge = (key, body) => post({ phase: key, shown: phase(key).shown, ...body });
  const versions = (item) => transaction(c, (sql) => listVersions(sql, projectId, item));
  return { c, home, projectId, project, save, get, post, phase, judge, versions };
}

test('HTTPで判定を残し、古い案件・別案件・認証なし・大きすぎる理由を分けて扱う', async (t) => {
  const { c, projectId, project, versions } = prepare(t);
  let base;
  t.mock.method(console, 'log', (line) => {
    if (String(line).startsWith('Dashboard: ')) base = new URL(line.slice('Dashboard: '.length));
  });
  const srv = server(c, 0);
  t.after(() => stopServer(srv));
  await once(srv, 'listening');
  const headers = {
    Authorization: 'Bearer ' + base.hash.slice(1),
    Origin: base.origin,
    'Content-Type': 'application/json',
  };
  const call = async (body, status = 200, options = {}) => {
    const response = await fetch(new URL(path + (body ? '' : '?projectId=' + projectId), base), {
      headers,
      ...(body ? { method: 'POST', body: JSON.stringify({ projectId, ...body }) } : {}),
      ...options,
    });
    assert.equal(response.status, status);
    return response.json();
  };
  const script = await fetch(new URL('/static/pages/tasks/phase-decisions.js', base));
  assert.equal(script.status, 200);
  const before = await call();
  assert.equal(before.signer, null);
  assert.deepEqual(
    before.phases.map((row) => [row.name, row.gate.length, row.decisions.length]),
    [
      ['要件定義', 1, 0],
      ['設計', 1, 0],
      ['製造', 5, 0],
      ['テスト', 1, 0],
    ],
  );
  assert.equal(project().phaseDecisions, undefined, '開くだけでは保存しない');
  await call(null, 403, { headers: {} });
  const input = { phase: 'design', result: 'conditional', shown: before.phases[1].shown };
  assert.match((await call({ ...input, reason: '' }, 409)).error, /理由を書いて/);
  await call({ ...input, reason: 'x'.repeat(200 * 1024) }, 413);
  const other = readProjects(c).projects[0].id;
  assert.match(
    (await call({ ...input, projectId: other, reason: 'a' }, 409)).error,
    /変わりました/,
  );
  const reason = '目'.repeat(1000);
  const saved = await call({ ...input, reason });
  const [row] = project().phaseDecisions;
  assert.equal(saved.recorded, row.id);
  assert.deepEqual([row.reason, row.name, saved.phases[1].changes], [reason, null, []]);
  assert.equal(versions(row.id).length, 1);
  // 応答を受け取れずに同じ内容を送り直しても、二重に残さない。
  assert.match((await call({ ...input, reason }, 409)).error, /表示した後に/);
  assert.equal(project().phaseDecisions.length, 1);
});

test('判定した後の変更を工程ごとに示し、過去の根拠と資料の版を読める', (t) => {
  const { projectId, save, get, phase, judge, versions, project } = prepare(t);
  const spec = save({ action: 'create', type: 'SPEC', title: '受付', content: '- 受け付ける\n' });
  judge('requirements');
  judge('design');
  assert.deepEqual(
    get().phases.flatMap((row) => row.changes),
    [],
  );
  save({ action: 'update', id: spec.id, content: '- 断る\n' });
  const [row] = phase('requirements').changes;
  assert.deepEqual(
    [row.label, row.text, row.href],
    ['仕様書「受付」', '内容が変わりました', '/design?view=documents&document=' + spec.id],
  );
  assert.equal(phase('design').changes.length, 1);
  const [first] = project().phaseDecisions;
  assert.equal(first.materials[spec.id], versions(spec.id)[0].digest);
  assert.deepEqual(get({ id: first.id }).rows[0].targets, ['受付']);
  assert.throws(() => get({ id: 'GATE-x' }), /見つかりません/);
  assert.throws(() => get({ projectId: 'PROJECT-x' }), /変わりました/);
  judge('requirements', { result: 'rejected', reason: '書き直す' });
  assert.deepEqual(
    phase('requirements').decisions.map((d) => d.label),
    ['差し戻し', '完了'],
  );
  assert.deepEqual(phase('requirements').changes, []);
  assert.equal(projectId, get().projectId);
});

test('別のサーバーと同時に判定しても、見た内容の判定だけを残し、どちらも失わない', (t) => {
  const { c, home, projectId, phase, judge, project } = prepare(t);
  const second = openRegistry(null, home);
  const send = (key, shown) =>
    handle({
      c: second,
      method: 'POST',
      url: new URL('http://localhost' + path),
      body: { projectId, phase: key, result: 'done', reason: '別の画面', shown },
    });
  const [design, build] = ['design', 'build'].map((key) => phase(key).shown);
  judge('design');
  assert.throws(() => send('design', design), /表示した後に/);
  // 別の工程の判定は妨げない。
  send('build', build);
  assert.deepEqual(
    project().phaseDecisions.map((row) => row.phase),
    ['design', 'build'],
  );
  send('design', phase('design').shown);
  assert.equal(project().phaseDecisions.length, 3);
  assert.equal(c.sqlite, second.sqlite);
});

test('登録簿の保存に失敗したら、根拠だけを残さない', (t) => {
  const { c, projectId, judge, project, save } = prepare(t);
  save({ action: 'create', type: 'SPEC', title: '受付', content: '- 受け付ける\n' });
  const count = () => transaction(c, (sql) => versionBatch(sql, 0).length);
  const before = count();
  transaction(
    c,
    (sql) =>
      sql.exec(
        "CREATE TRIGGER stop BEFORE INSERT ON registry BEGIN SELECT RAISE(ABORT,'停止'); END",
      ),
    true,
  );
  assert.throws(() => judge('design'), /停止/);
  transaction(c, (sql) => sql.exec('DROP TRIGGER stop'), true);
  assert.deepEqual([count(), project().phaseDecisions], [before, undefined]);
  judge('design');
  assert.equal(count(), before + 1);
  assert.equal(project().id, projectId);
});

test('判定と基準の版は、どの保存が失敗しても片方だけを残さず、両方残せば同じ版を読める', (t) => {
  const { c, home, get, judge, phase, project, save } = prepare(t);
  const doc = save({ action: 'create', type: 'DESIGN', title: '受付', content: '受け付ける' });
  const sql = (text) => transaction(c, (db) => db.exec(text), true);
  const count = () => transaction(c, (db) => versionBatch(db, 0).length);
  const before = count();
  const baseline = () => ({ title: '設計の合意', revision: get().baseline.revision });
  for (const [table, when] of [
    ['versions', "WHEN NEW.item='NONFUNCTIONAL'"],
    ['versions', "WHEN NEW.item='REQUIREMENTS'"],
    ['versions', "WHEN NEW.item LIKE 'GATE-%'"],
    ['registry', ''],
  ]) {
    sql(
      `CREATE TRIGGER stop BEFORE INSERT ON ${table} ${when} BEGIN SELECT RAISE(ABORT,'停止'); END`,
    );
    assert.throws(() => judge('design', { baseline: baseline() }), /停止/);
    sql('DROP TRIGGER stop');
    const { phaseDecisions, baselines } = project();
    assert.deepEqual([count(), phaseDecisions, baselines], [before, undefined, undefined], when);
  }
  assert.throws(() => judge('design', { baseline: { ...baseline(), title: '' } }), /名前/);
  assert.equal(project().phaseDecisions, undefined, '名前が使えなければ判定もしない');
  judge('design', { baseline: baseline() });
  openRegistry(null, home);
  const [row] = project().phaseDecisions;
  const [fixed] = project().baselines;
  assert.equal(row.baselineId, fixed.id);
  assert.equal(fixed.items[0].version, row.materials[doc.id]);
  assert.deepEqual(phase('design').decisions[0].baseline, {
    title: '設計の合意',
    released: false,
  });
  // 控えでも判定と基準の版がそろい、資料を削除しても固定した本文は残る。
  save({ action: 'delete', id: doc.id });
  const url = new URL('http://localhost/api/baselines');
  url.search = new URLSearchParams({ projectId: project().id, id: fixed.id, item: doc.id });
  assert.equal(baselines({ c, method: 'GET', url }).body, '受け付ける');
});

test('別のサーバーが先に資料を変えたり同じ工程を判定したりすれば、判定も基準の版も足さない', (t) => {
  const { home, projectId, get, phase, project, save } = prepare(t);
  const spec = save({ action: 'create', type: 'SPEC', title: '受付', content: '受け付ける' });
  const servers = [openRegistry(null, home), openRegistry(null, home)];
  const send = (server, body) =>
    handle({
      c: server,
      method: 'POST',
      url: new URL('http://localhost' + path),
      body: { projectId, result: 'done', reason: '理由', ...body },
    });
  const shown = () => ({
    shown: phase('test').shown,
    baseline: { title: '合意', revision: get().baseline.revision },
  });
  const counts = () => [project().phaseDecisions?.length ?? 0, project().baselines?.length ?? 0];
  const old = shown();
  save({ action: 'update', id: spec.id, content: '断る' });
  // テストの根拠には出ない仕様書の変更でも、見ていない内容を固定しない。
  assert.equal(phase('test').shown, old.shown);
  assert.throws(() => send(servers[0], { phase: 'test', ...old }), /基準の版に残す資料/);
  assert.deepEqual(counts(), [0, 0]);
  const same = shown();
  send(servers[0], { phase: 'test', ...same });
  assert.throws(() => send(servers[1], { phase: 'test', ...same }), /根拠または判定が変わりました/);
  assert.deepEqual(counts(), [1, 1]);
  // 別の工程は妨げず、どちらの記録も残す。
  send(servers[1], { phase: 'design', ...same, shown: phase('design').shown });
  assert.deepEqual(counts(), [2, 2]);
});

test('控えの認証情報の検査で、判定の理由を調べ、根拠の照合値と ID を誤って数えない', (t) => {
  const { c, judge, save } = prepare(t);
  const spec = save({ action: 'create', type: 'SPEC', title: '受付', content: '- 受け付ける\n' });
  judge('build');
  judge('design');
  save({ action: 'update', id: spec.id, content: '- 断る\n' });
  const find = () =>
    transaction(c, (sql, db) => findSecrets(db, [], { versions: versionBatch(sql, 0) })).rows;
  assert.deepEqual(find(), []);
  judge('test', { reason: 'password = "correct-horse-battery"' });
  assert.deepEqual(
    find().map((row) => row.area),
    ['工程の判定'],
  );
});

test('資料を削除すると本文の版は残らず、判定には削除されたことを示す', (t) => {
  const { save, get, phase, judge, versions, project } = prepare(t);
  const doc = save({ action: 'create', type: 'DESIGN', title: '画面', content: '目印の本文' });
  judge('design');
  save({ action: 'update', id: doc.id, content: '直した本文' });
  const before = project().phaseDecisions;
  save({ action: 'delete', id: doc.id });
  assert.deepEqual(versions(doc.id), []);
  assert.deepEqual(project().phaseDecisions, before);
  assert.ok(before[0].materials[doc.id]);
  const { changes, notes } = phase('design');
  assert.deepEqual(
    changes.map((row) => [row.label, row.text, row.href]),
    [['設計書「画面」', '削除されました', undefined]],
  );
  assert.deepEqual(notes, []);
  assert.deepEqual(get({ id: before[0].id }).rows[0].targets, ['画面']);
});
