import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { setup } from '../../helpers/review.mjs';
import { textVersion } from '../../../app/core/version.mjs';
import { handle } from '../../../app/server/baselines.mjs';
import { handle as design } from '../../../app/server/design.mjs';
import { handle as nonfunctional } from '../../../app/server/nonfunctional.mjs';
import { handle as decisions } from '../../../app/server/phase-decisions.mjs';
import { handle as requirements } from '../../../app/server/requirements.mjs';
import { editDiagram } from '../../../app/services/design/uml.mjs';
import { change } from '../../../app/services/projects/registry.mjs';
import {
  backupRegistry,
  openRegistry,
  readProjects,
  updateProjects,
} from '../../../app/storage/projects.mjs';
import { transaction } from '../../../app/storage/sqlite.mjs';
import { inspectVersions, listVersions } from '../../../app/storage/versions.mjs';

function prepare(t) {
  const { repo, aux } = setup(t);
  const home = realpathSync(aux);
  const c = openRegistry(null, home);
  updateProjects(c, (db) => change(db, { action: 'create', directory: repo, name: '合成案件' }));
  const projectId = readProjects(c).activeProjectId;
  const url = (query) => new URL('http://x/api/baselines?' + new URLSearchParams(query));
  const get = (query = {}) => handle({ c, method: 'GET', url: url({ projectId, ...query }) });
  const post = (body) => handle({ c, method: 'POST', url: url({}), body: { projectId, ...body } });
  const save = (body) =>
    design({
      c,
      method: 'POST',
      url: new URL('http://x/api/design'),
      body: { projectId, sourceIds: [], ...body },
    });
  const create = (type, title, content) => save({ action: 'create', type, title, content });
  const update = (id, content) => save({ action: 'update', id, content, sourceIds: undefined });
  const fix = (title, pick = () => true) => {
    const { materials } = get();
    const ids = materials.rows.map((row) => row.id).filter(pick);
    return post({ action: 'create', title, revision: materials.revision, ids });
  };
  const sql = (fn) => transaction(c, (db) => fn(db), true);
  const list = (id) => transaction(c, (db) => listVersions(db, projectId, id));
  return { c, home, projectId, get, post, create, update, save, fix, sql, list };
}

test('固定した本文は、編集・版の整理・資料の削除・解除・再起動の後も変わらず読める', (t) => {
  const { c, home, projectId, get, post, create, update, save, fix, sql, list } = prepare(t);
  const a = create('DESIGN', '画面', '固定した本文\n二行目');
  const b = create('DESIGN', '帳票', '消す資料');
  const { done, baselines } = fix('基本設計');
  assert.equal(done, baselines[0].id);
  const read = (item) => get({ id: done, item });
  assert.deepEqual([read(a.id).state, read(a.id).body], ['same', '固定した本文\n二行目']);

  // 上限の200版を超えるまで編集し、自動の整理を起こす。
  sql((db) => {
    const add = db.prepare(
      "INSERT INTO versions(project,item,no,title,digest,saved,body) VALUES (?,?,?,'画面',?,'2099-01-01T00:00:00.000Z',?)",
    );
    const past = (no) => (no === 204 ? '固定した本文\n二行目' : '途中' + no);
    for (let no = 2; no <= 204; no++) add.run(projectId, a.id, no, textVersion(past(no)), past(no));
  });
  update(a.id, '固定した本文\n変えた行');
  const erased = list(a.id).filter((row) => row.erased);
  assert.ok(erased.length > 3 && !erased.some((row) => row.no === 1));
  save({ action: 'delete', id: b.id });
  openRegistry(null, home);

  const shown = read(a.id);
  assert.deepEqual([shown.state, shown.no, shown.body], ['changed', 1, '固定した本文\n二行目']);
  assert.deepEqual(
    shown.changes.map(({ side, line, text }) => side + line + text),
    ['旧2二行目', '新2変えた行'],
  );
  assert.deepEqual([read(b.id).state, read(b.id).body], ['deleted', '消す資料']);
  const [row] = get().baselines;
  assert.deepEqual(
    row.items.map(({ state, no, kept }) => [state, no, kept]),
    [
      ['changed', 1, true],
      ['deleted', 1, true],
    ],
  );
  assert.equal(row.items[0].nowNo, list(a.id).at(-1).no);

  post({ action: 'release', id: done, reason: '作り直す' });
  openRegistry(null, home);
  assert.equal(read(a.id).body, '固定した本文\n二行目');
  assert.equal(read(a.id).changes, undefined, '解除した後は比べない');
  assert.equal(read(b.id).body, '消す資料');
  const folder = join(home, '控え');
  mkdirSync(folder);
  backupRegistry(c, folder);
});

test('過去の版で本文を消すときに基準の版と示し、消した後も一覧と差の画面が止まらない', (t) => {
  const { c, get, create, update, save, fix, list } = prepare(t);
  const a = create('DESIGN', '画面', '秘密の値');
  const { done } = fix('基本設計');
  update(a.id, '直した本文');
  const [row] = transaction(c, (sql, db) => inspectVersions(sql, db, db.projects[0], a.id)).rows;
  assert.deepEqual(row.uses, [{ name: '基準の版', sure: true }]);
  save({
    action: 'eraseVersion',
    approved: true,
    id: a.id,
    no: 1,
    digest: row.digest,
    uses: row.uses,
  });
  assert.equal(list(a.id)[0].bytes, 0);
  const { items } = get().baselines[0];
  assert.deepEqual([items[0].state, items[0].no, items[0].kept], ['changed', 1, false]);
  const shown = get({ id: done, item: a.id });
  assert.deepEqual([shown.body, shown.reason, shown.changes], [null, 'user', undefined]);
  assert.ok(Date.parse(shown.erased));
  // 同じ内容に戻して固定し直せば、また読める。
  update(a.id, '秘密の値');
  assert.equal(get({ id: done, item: a.id }).body, '秘密の値');
});

test('削除した資料と非機能要件の控えは、使い道を確かめた上で本文を消せる', (t) => {
  const { c, projectId, get, post, create, save, fix } = prepare(t);
  const a = create('DESIGN', '画面', '残す');
  const b = create('DESIGN', '帳票', '消す資料');
  const { done } = fix('一');
  fix('二');
  save({ action: 'delete', id: b.id });
  assert.equal(get({ id: done, item: a.id }).erase, undefined, '今ある資料は過去の版から消す');
  const shown = get({ id: done, item: b.id });
  assert.deepEqual(shown.erase.baselines, ['一', '二']);
  const erase = { action: 'erase', id: done, item: b.id, approved: true };
  const { confirmation } = shown.erase;
  for (const change of [{ approved: false }, { confirmation: 'x' }, { item: a.id }, { item: 'x' }])
    assert.throws(() => post({ ...erase, confirmation, ...change }));
  assert.equal(get({ id: done, item: b.id }).body, '消す資料');
  post({ ...erase, confirmation });
  for (const { id } of get().baselines) assert.equal(get({ id, item: b.id }).body, null);

  const text = get({ id: done, item: 'nonfunctional' });
  assert.match(text.body, /可用性\s未入力/);
  post({ ...erase, item: 'nonfunctional', confirmation: text.erase.confirmation });
  assert.equal(get({ id: done, item: 'nonfunctional' }).body, null);
  // 消した後に同じ内容で固定しても、本文を読めるようにする。
  const again = fix('三').done;
  assert.match(get({ id: again, item: 'nonfunctional' }).body, /可用性\s未入力/);
  nonfunctional({
    c,
    method: 'POST',
    url: new URL('http://x/api/nonfunctional'),
    body: {
      projectId,
      revision: null,
      items: { security: { decision: 'needed', target: '管理者だけ' } },
    },
  });
  const changed = get({ id: again, item: 'nonfunctional' });
  assert.equal(changed.state, 'changed');
  assert.ok(changed.changes.some((line) => line.side === '新' && line.text === '管理者だけ'));
});

test('版が残っていないか壊れていても、固定する時に本文を残す', (t) => {
  const { get, create, fix, sql } = prepare(t);
  const a = create('DESIGN', '画面', '本文');
  for (const spoil of [
    "UPDATE versions SET body='壊れた'",
    'DELETE FROM versions',
    'DROP TABLE versions',
  ]) {
    sql((db) => db.exec(spoil));
    const { done } = fix('基本設計');
    assert.equal(get({ id: done, item: a.id }).body, '本文', spoil);
  }
});

test('表示後の変更、別の案件、不明な操作では何も保存しない', (t) => {
  const { c, get, post, create, update } = prepare(t);
  const a = create('DESIGN', '画面', '本文');
  const { revision } = get().materials;
  const input = { action: 'create', title: '基本設計', revision, ids: [a.id] };
  const before = () => JSON.stringify(readProjects(c));
  const saved = before();
  assert.throws(() => post({ ...input, projectId: 'x' }), /作業中のプロジェクトが変わりました/);
  assert.throws(() => get({ projectId: 'x' }), /作業中のプロジェクトが変わりました/);
  assert.throws(() => post({ ...input, action: 'x' }), /不明な操作/);
  assert.throws(() => get({ id: 'BASE-x', item: a.id }), /見つかりません/);
  assert.equal(before(), saved);
  update(a.id, '別の本文');
  assert.throws(() => post(input), /表示した後に資料/);
  assert.equal(readProjects(c).projects[0].baselines, undefined);
  assert.equal(handle({ c, method: 'GET', url: new URL('http://x/api/baselines/x') }), undefined);
  assert.throws(
    () => handle({ c: {}, method: 'GET', url: new URL('http://x/api/baselines') }),
    /通常起動でのみ/,
  );
});

test('固定した図の本文を空にしても、消えた行を差に示す', (t) => {
  const { c, get, fix } = prepare(t);
  const edit = (input) => updateProjects(c, (db) => editDiagram(db.projects[0], input));
  const row = edit({ action: 'create', kind: 'class', content: 'classDiagram' });
  const { done } = fix('基本設計');
  edit({ action: 'update', id: row.id, revision: row.revision, content: '' });
  const shown = get({ id: done, item: row.id });
  assert.equal(shown.state, 'changed');
  assert.ok(shown.changes?.some((line) => line.side === '旧' && line.text === 'classDiagram'));
});

test('必要な資料の一覧を別のサーバーと直しても失わず、資料の版と確認の結果を変えない', (t) => {
  const { c, home, projectId, get, post, create, save, list } = prepare(t);
  const a = create('DESIGN', '画面', '本文');
  const project = () => readProjects(c).projects[0];
  const before = project();
  const revision = get().materials.revision;
  const need = (title, more) =>
    post({ action: 'require', phase: 'design', title, documentId: null, ...more });
  const { done, required } = need('画面設計書', { documentId: a.id });
  assert.deepEqual(
    required.rows.map((row) => [row.id, row.title, row.state]),
    [[done, '画面設計書', '確認済み']],
  );
  const second = openRegistry(null, home);
  const other = (body) =>
    handle({
      c: second,
      method: 'POST',
      url: new URL('http://x/api/baselines'),
      body: { projectId, phase: 'design', documentId: null, ...body },
    });
  other({ action: 'require', title: '帳票設計書' });
  const [shown] = get().required.rows;
  other({ action: 'require', id: done, revision: shown.revision, title: '画面の設計書' });
  assert.throws(
    () => post({ action: 'unrequire', id: done, revision: shown.revision }),
    /別の画面でこの資料が変わりました/,
  );
  assert.deepEqual(
    get().required.rows.map((row) => row.title),
    ['画面の設計書', '帳票設計書'],
  );
  const { requiredMaterials, ...rest } = project();
  assert.equal(requiredMaterials.length, 2);
  assert.deepEqual(rest, before, 'ほかの記録には触れない');
  assert.equal(get().materials.revision, revision, '固定しようとしている画面を断らない');
  // 割り当てただけの資料は、版を残す理由にしない。
  const [now] = get().required.rows;
  post({ action: 'require', ...now, documentId: a.id });
  save({ action: 'delete', id: a.id });
  assert.deepEqual(list(a.id), []);
  assert.equal(get().required.rows[0].reason, '割り当てた資料が削除済み');
  const body = { action: 'require', phase: 'test', title: 'x', documentId: null };
  assert.throws(
    () => handle({ c, method: 'POST', url: new URL('http://x/api/baselines'), body }),
    /変わりました/,
  );
});

test('固定した要件の一覧は、要件と設計書の変更・再起動・控えの後も同じ文で読み、消せる', (t) => {
  const { c, home, projectId, get, post, create, update, fix } = prepare(t);
  const spec = create('SPEC', '貸出', '- 登録できる\n- 検索できる\n');
  const draw = create('DESIGN', '画面', 'R-1 の画面');
  const url = new URL('http://x/api/requirements');
  url.search = new URLSearchParams({ projectId });
  update(spec.id, '- 登録できる\n- 検索できる\n');
  design({
    ...{ c, method: 'POST', url: new URL('http://x/api/design') },
    body: { projectId, action: 'update', id: draw.id, sourceIds: [spec.id] },
  });
  const list = requirements({ c, method: 'GET', url });
  const edit = (body) =>
    requirements({
      ...{ c, method: 'POST', url },
      body: { projectId, specId: spec.id, shown: requirements({ c, method: 'GET', url }).shown, ...body },
    });
  edit({ action: 'confirm', confirm: list.candidates.map(({ key }) => key), exclude: [] });
  const { done } = fix('要件定義');
  // 工程の判定と同時に作っても、同じ内容を残す。
  const gate = (method, body) => {
    const place = new URL('http://x/api/phase-decisions');
    if (!body) place.search = new URLSearchParams({ projectId });
    return decisions({ c, method, url: place, body: body && { projectId, ...body } });
  };
  const now = gate('GET');
  gate('POST', {
    ...{ phase: 'design', result: 'done', reason: '理由' },
    shown: now.phases.find(({ key }) => key === 'design').shown,
    baseline: { title: '判定と同時', revision: now.baseline.revision },
  });
  const both = get().baselines.find(({ title }) => title === '判定と同時').id;
  const read = (id) => get({ id, item: 'requirements' });
  const before = read(done);
  assert.equal(before.state, 'same');
  assert.match(before.body, /R-1\u3000確定\n {2}登録できる[^]*「画面」[^]*R-2\u3000確定[^]*設計書\u3000なし/);
  assert.equal(read(both).body, before.body);

  edit({ action: 'withdraw', id: requirements({ c, method: 'GET', url }).confirmed[0].id });
  update(draw.id, '書き直した画面');
  update(spec.id, '- 別の仕様\n');
  openRegistry(null, home);
  const after = read(done);
  assert.deepEqual([after.state, after.body], ['changed', before.body]);
  assert.ok(after.changes.some(({ side, text }) => side === '新' && /取り下げ/.test(text)));
  const row = get().baselines.find(({ id }) => id === done);
  assert.deepEqual([row.requirements.state, row.requirements.kept], ['changed', true]);

  // 文を消しても、ほかの資料と一覧はそのまま使える。
  const { confirmation, baselines } = after.erase;
  assert.deepEqual(baselines.sort(), ['判定と同時', '要件定義']);
  post({ action: 'erase', id: done, item: 'requirements', confirmation, approved: true });
  for (const id of [done, both]) assert.equal(read(id).body, null);
  assert.equal(get({ id: done, item: draw.id }).body, 'R-1 の画面');
  assert.equal(requirements({ c, method: 'GET', url }).confirmed.length, 1, '要件の記録は消えない');
});
