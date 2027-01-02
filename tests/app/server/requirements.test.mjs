import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup } from '../../helpers/review.mjs';
import { stopServer } from '../../helpers/stop-server.mjs';
import * as trace from '../../../app/core/trace.mjs';
import { saveDocument } from '../../../app/server/design.mjs';
import { handle } from '../../../app/server/requirements.mjs';
import { server } from '../../../app/server/web.mjs';
import { findSecrets } from '../../../app/services/projects/backup.mjs';
import { change } from '../../../app/services/projects/registry.mjs';
import { openRegistry, readProjects, updateProjects } from '../../../app/storage/projects.mjs';

const path = '/api/requirements';
const content = '- 備品を登録できる\n- 備品を検索できる\n- 以下は参考\n';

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
  const save = (body, target = c) =>
    updateProjects(target, (db) =>
      saveDocument(
        db.projects.find((p) => p.id === projectId),
        body,
        trace,
        db,
      ),
    );
  const spec = save({ action: 'create', type: 'SPEC', title: '貸出', content });
  const get = (target = c) =>
    handle({
      c: target,
      method: 'GET',
      url: new URL('http://localhost' + path + '?' + new URLSearchParams({ projectId })),
    });
  const post = (body, target = c) =>
    handle({
      c: target,
      method: 'POST',
      url: new URL('http://localhost' + path),
      body: { projectId, specId: spec.id, ...body },
    });
  const first = (view, count = view.candidates.length) => ({
    action: 'confirm',
    shown: view.shown,
    confirm: view.candidates.slice(0, count).map((row) => row.key),
    exclude: view.candidates.slice(count).map((row) => row.key),
  });
  return { c, home, projectId, project, save, spec, get, post, first };
}

test('HTTPで確定し、古い案件・別案件・認証なし・大きすぎる入力を分けて扱う', async (t) => {
  const { c, projectId, project, spec, first } = prepare(t);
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
      ...(body
        ? { method: 'POST', body: JSON.stringify({ projectId, specId: spec.id, ...body }) }
        : {}),
      ...options,
    });
    assert.equal(response.status, status);
    return response.json();
  };
  const script = await fetch(new URL('/static/pages/traceability/requirements.js', base));
  assert.equal(script.status, 200);
  const before = await call();
  assert.equal(before.candidates.length, 3);
  assert.equal(before.signer, null);
  assert.equal(project().requirements, undefined, '開くだけでは保存しない');
  await call(null, 403, { headers: {} });
  await call({ ...first(before), note: 'x'.repeat(1024 * 1024) }, 413);
  const other = readProjects(c).projects[0].id;
  assert.match((await call({ ...first(before), projectId: other }, 409)).error, /変わりました/);
  const saved = await call(first(before, 2));
  assert.equal(saved.confirmed.length, 2);
  assert.equal(saved.excluded.length, 1);
  assert.match((await call(first(before, 2), 409)).error, /表示した後に/);
  assert.equal(project().requirements.length, 3);
});

test('別の画面や別のサーバーと同時に保存しても、どちらの記録も失わない', (t) => {
  const { c, home, project, get, post, first, save, spec } = prepare(t);
  const second = openRegistry(null, home);
  const [mine, theirs] = [get(), get(second)];
  post(first(mine, 1));
  assert.throws(() => post(first(theirs), second), /表示した後に/);
  const again = get(second);
  assert.equal(again.confirmed.length, 1);
  // 仕様書の保存と重なっても、要件と本文の両方が残る。
  save({ action: 'update', id: spec.id, content: content + '- 予約できる\n' }, second);
  assert.throws(() => post({ action: 'withdraw', id: again.confirmed[0].id, shown: again.shown }));
  post(first(get()), c);
  assert.equal(project().requirements.length, 4);
  assert.match(project().documents[0].content, /予約できる/);
});

test('確定しても、レビュー・テスト・承認・設計の確認の元になる記録を変えない', (t) => {
  const { project, get, post, first } = prepare(t);
  const before = project();
  post(first(get()));
  const { requirements, ...rest } = project();
  assert.equal(requirements.length, 3);
  assert.deepEqual(rest, before);
});

test('要件の文に書いた認証情報らしい値は、控えの検査で「要件」に数える', (t) => {
  const { c, project, get, post, first, save, spec } = prepare(t);
  // 検出の形だけを満たす合成値。
  const value = 'gl' + 'pat-' + 'synthetic0';
  save({ action: 'update', id: spec.id, content: '- 合言葉は ' + value + '\n' });
  post(first(get()));
  const areas = () => findSecrets(readProjects(c), []).rows.map((row) => row.area);
  assert.ok(areas().includes('要件'));
  save({ action: 'update', id: spec.id, content: '- 合言葉は別に渡す\n' });
  const { shown, confirmed, candidates } = get();
  post({ action: 'carry', shown, id: confirmed[0].id, key: candidates[0].key });
  // 引き継ぐ前の文も残るため、消すまでは見つける。
  assert.ok(areas().includes('要件'));
  for (const action of ['withdraw', 'erase'])
    post({ action, shown: get().shown, id: confirmed[0].id });
  assert.ok(!JSON.stringify(project().requirements).includes(value));
  assert.ok(!areas().includes('要件'));
});

// MCP と AI の結果の反映は、画面の API とは別の入口を通る。どの入口からも確定の処理を読み込ませない。
test('要件と結び付けを変える処理を読み込むのは、画面の API だけ', () => {
  const folder = fileURLToPath(new URL('../../../app/', import.meta.url));
  const users = (pattern) =>
    readdirSync(folder, { recursive: true })
      .filter((file) => file.endsWith('.mjs') && pattern.test(readFileSync(join(folder, file), 'utf8')))
      .map((file) => file.replaceAll('\\', '/'))
      .sort();
  assert.deepEqual(users(/editRequirements/), [
    'server/requirements.mjs',
    'services/design/requirements.mjs',
  ]);
  // 対応表は、確定した要件を読むだけ。
  assert.deepEqual(users(/design\/requirements\.mjs|\.\/requirements\.mjs/), [
    'server/requirements.mjs',
    'services/design/requirement-choices.mjs',
    'services/design/requirement-designs.mjs',
    'services/review/requirement-trace.mjs',
  ]);
  // 設計書との対応も、工程完了チェックと基準の版は読むだけ。
  assert.deepEqual(users(/requirement-choices\.mjs|saveDesignRequirements/), [
    'server/requirements.mjs',
    'services/design/requirement-choices.mjs',
  ]);
  assert.deepEqual(users(/requirement-designs\.mjs/), [
    'services/design/baselines.mjs',
    'services/design/requirement-choices.mjs',
    'services/review/requirement-trace.mjs',
    'services/tasks/phase-gate.mjs',
  ]);
  assert.deepEqual(users(/requirement-trace\.mjs|editRequirementLink/), [
    'server/traceability.mjs',
    'services/review/requirement-trace.mjs',
  ]);
  assert.deepEqual(users(/saveLink/), [
    'services/design/requirement-choices.mjs',
    'services/design/requirement-links.mjs',
    'services/review/requirement-trace.mjs',
  ]);
});

test('設計書で扱う要件を、別のサーバーの変更と混ぜずに保存し、ほかの結果を古くしない', (t) => {
  const { c, home, project, projectId, save, spec, get, post, first } = prepare(t);
  post(first(get()));
  const doc = save({
    ...{ action: 'create', type: 'DESIGN', title: '画面', content: 'R-1 の画面', sourceIds: [spec.id] },
  });
  const url = (more) =>
    new URL('http://localhost' + path + '/designs?' + new URLSearchParams({ projectId, ...more }));
  const read = (target = c) => handle({ c: target, method: 'GET', url: url({ designId: doc.id }) });
  const write = (body, target = c) =>
    handle({ c: target, method: 'POST', url: url(), body: { projectId, designId: doc.id, ...body } });
  const shown = read();
  assert.deepEqual(
    shown.rows.map(({ number, chosen }) => [number, chosen]),
    [
      ['R-1', true],
      ['R-2', false],
      ['R-3', false],
    ],
  );
  const { requirementLinks: none, ...before } = project();
  assert.equal(none, undefined);
  const input = { seen: shown.version, shown: shown.shown, choices: { [shown.rows[1].id]: true } };
  const second = openRegistry(null, home);
  const saved = write(input, second);
  assert.deepEqual(saved.rows.map(({ chosen }) => chosen), [true, true, false]);
  // 応答が届かずに送り直しても、二重には残さない。
  assert.throws(() => write(input), /保存していません/);
  const { requirementLinks, ...after } = project();
  assert.equal(requirementLinks.length, 1);
  assert.deepEqual(after, before, '資料、索引、設計の確認などには触れない');
  // 仕様書か設計書を別の画面で変えたら止める。
  const now = read();
  save({ action: 'update', id: doc.id, content: 'R-1 と R-3 の画面' });
  assert.throws(
    () => write({ seen: now.version, shown: now.shown, choices: { [now.rows[1].id]: false } }),
    /上書きしないよう/,
  );
  assert.throws(() => handle({ c, method: 'GET', url: url({ projectId: 'x', designId: doc.id }) }), /作業中/);
  assert.throws(() => write({ projectId: 'x' }), /作業中/);
  assert.equal(project().requirementLinks.length, 1);
});
