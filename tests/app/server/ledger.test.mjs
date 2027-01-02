import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { setup } from '../../helpers/review.mjs';
import { textVersion } from '../../../app/core/version.mjs';
import { handle as baselines } from '../../../app/server/baselines.mjs';
import { handle as design } from '../../../app/server/design.mjs';
import { handle } from '../../../app/server/ledger.mjs';
import { handle as specChange } from '../../../app/server/spec-change.mjs';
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
  const caller = (to, path) => (body, query) =>
    to({
      c,
      method: body ? 'POST' : 'GET',
      url: new URL('http://x/api/' + path + '?' + new URLSearchParams(query)),
      body: body && { projectId, ...body },
    });
  const ledger = caller(handle, 'ledger');
  const save = caller(design, 'design');
  const get = (query) => ledger(undefined, { projectId, ...query });
  const create = (type, title, content, sourceIds = []) =>
    save({ action: 'create', type, title, content, sourceIds });
  const row = (id) => get().requests.find((item) => item.id === id);
  const request = (specIds, more) =>
    ledger({
      ...{ action: 'createRequest', key: randomUUID(), title: '期限の変更' },
      ...{ content: '14日にする', specIds, ...more },
    }).done;
  const decide = (id, decision = 'adopted', reason = '') =>
    ledger({ action: 'decideRequest', id, shown: row(id).shown, decision, reason });
  const update = (id, content, more) => save({ action: 'update', id, content, ...more });
  const linked = (id, before, content, requestId) =>
    update(id, content, { changeRequest: { id: requestId, seen: textVersion(before) } });
  const project = () => readProjects(c).projects[0];
  const list = (id) => transaction(c, (sql) => listVersions(sql, projectId, id));
  const fixed = caller(baselines, 'baselines');
  const analyze = (specId, base) =>
    caller(specChange, 'spec-change')({ action: 'analyze', specId, base });
  return {
    ...{ c, home, projectId, ledger, save, get, create, row, request, decide, update, linked },
    ...{ project, list, fixed, analyze },
  };
}

test('採用した後の保存で直す前後の版が残り、直す前の版を比較元にして影響分析が開く', (t) => {
  const { c, home, create, row, request, decide, linked, save, get, list, analyze, update } =
    prepare(t);
  const spec = create('SPEC', '貸出', '返却期限は7日とする');
  const other = create('DESIGN', '貸出画面', '返却期限を示す', [spec.id]);
  const id = request([spec.id]);
  assert.deepEqual(row(id).specs[0].links, { designs: 1, changes: 0, tests: 0 });
  assert.throws(
    () => linked(spec.id, '返却期限は7日とする', '返却期限は14日とする', id),
    /採用した状態ではなくなりました/,
  );
  decide(id);
  assert.deepEqual(
    save(undefined, { projectId: get().projectId }).changeRequests.map((item) => item.id),
    [id],
  );
  const first = linked(spec.id, '返却期限は7日とする', '返却期限は14日とする', id);
  assert.deepEqual(first.changeRequest, { id, number: 1, base: list(spec.id)[0].digest });
  assert.equal(first.content, '返却期限は14日とする');
  const second = linked(spec.id, '返却期限は14日とする', '返却期限は14日までとする', id);
  assert.equal(second.changeRequest.base, first.changeRequest.base);
  const same = linked(spec.id, '返却期限は14日までとする', '返却期限は14日までとする \n', id);
  assert.equal(same.changeRequest, null);
  const shown = row(id).specs[0];
  assert.deepEqual(
    shown.edits.map(({ before, after }) => [before.no, after.no]),
    [
      [1, 2],
      [2, 3],
    ],
  );
  assert.equal(shown.untracked, false);
  const { changes, targets } = analyze(spec.id, shown.base.version);
  assert.deepEqual(
    changes.map(({ side, text }) => side + text),
    ['旧返却期限は7日とする', '新返却期限は14日までとする'],
  );
  assert.ok(targets.some((target) => target.id === other.id));

  // 上限を超えて自動で整理しても、採否と直した前後の版は残る。
  transaction(
    c,
    (sql) => {
      const add = sql.prepare(
        "INSERT INTO versions(project,item,no,title,digest,saved,body) VALUES (?,?,?,'貸出',?,'2099-01-01T00:00:00.000Z',?)",
      );
      for (let no = 4; no <= 205; no++)
        add.run(get().projectId, spec.id, no, textVersion('途中' + no), '途中' + no);
    },
    true,
  );
  update(spec.id, '最後');
  const erased = list(spec.id).filter((version) => version.erased);
  assert.ok(erased.length > 3 && erased.every((version) => version.no > 3));
  openRegistry(null, home);
  assert.equal(row(id).specs[0].base.kept, true);
  assert.equal(row(id).specs[0].untracked, true, '変更要求に残さない保存があったことを示す');
  const folder = join(home, '控え');
  mkdirSync(folder);
  backupRegistry(c, folder);
});

test('別の画面で仕様書か採否が変わった後の保存は断り、変更要求なしの保存は止めない', (t) => {
  const { create, row, request, decide, update, linked, ledger, save, project } = prepare(t);
  const spec = create('SPEC', '貸出', '一');
  update(spec.id, '二');
  assert.equal(project().changeRequests, undefined, '変更要求がなくても保存できる');
  const id = request([spec.id]);
  decide(id);
  update(spec.id, '別の画面');
  assert.throws(() => linked(spec.id, '二', '三', id), /別の画面でこの仕様書が変わりました/);
  assert.equal(project().documents[0].content, '別の画面');
  ledger({ action: 'reopenRequest', id, revision: row(id).revision, reason: '間違い' });
  assert.throws(() => linked(spec.id, '別の画面', '三', id), /採用した状態ではなくなりました/);
  for (const action of ['create', 'delete'])
    assert.throws(
      () => save({ action, id: spec.id, changeRequest: { id, seen: textVersion('別の画面') } }),
      /仕様書の変更にだけ/,
    );
  assert.equal(project().documents[0].content, '別の画面');
  assert.deepEqual(project().changeRequests[0].edits, []);
  update(spec.id, '三');
  assert.equal(project().documents[0].content, '三');
});

test('仕様書を削除すると変更要求の記録だけを残し、使った版は基準の版の分を除いて消える', (t) => {
  const { create, row, request, decide, linked, save, list, fixed, get, c } = prepare(t);
  const spec = create('SPEC', '貸出', '一');
  const keep = create('SPEC', '返却', '一');
  const id = request([spec.id, keep.id]);
  decide(id);
  for (const doc of [spec, keep]) linked(doc.id, '一', '二', id);
  const uses = transaction(c, (sql, db) => inspectVersions(sql, db, db.projects[0], spec.id));
  assert.deepEqual(uses.rows[0].uses, [{ name: '変更要求', sure: true }]);
  // 自動で作った計画が参照するため、計画がない仕様書と同じ状態にする。
  updateProjects(c, (db) => {
    const [project] = db.projects;
    for (const key of ['plans', 'tasks', 'links']) project[key] = [];
    project.records = project.records.filter((item) => item.id.startsWith('SPEC-'));
  });
  const { materials } = fixed(undefined, { projectId: get().projectId });
  fixed({ action: 'create', title: '合意', revision: materials.revision, ids: [keep.id] });
  for (const doc of [spec, keep]) save({ action: 'delete', id: doc.id });
  assert.deepEqual([list(spec.id).length, list(keep.id).map((item) => item.no)], [0, [2]]);
  const [gone, left] = row(id).specs;
  assert.deepEqual([gone.state, gone.title, gone.base.kept], ['deleted', '貸出', false]);
  assert.deepEqual(gone.edits[0].before, { no: null, kept: false });
  assert.deepEqual(left.edits[0].after, { no: 2, kept: true });
});

test('基準の版から変わった仕様書に、理由になる変更要求か、記録がないことを示す', (t) => {
  const { create, request, decide, update, linked, fixed, get } = prepare(t);
  const spec = create('SPEC', '貸出', '一');
  const sheet = create('DESIGN', '画面', '一');
  const query = { projectId: get().projectId };
  const view = () => fixed(undefined, query).baselines[0].items;
  const { materials } = fixed(undefined, query);
  const ids = [spec.id, sheet.id];
  fixed({ action: 'create', title: '合意', revision: materials.revision, ids });
  for (const { id } of [spec, sheet]) update(id, '二');
  assert.ok(view().every((item) => item.state === 'changed' && item.reasons === undefined));
  const id = request([spec.id]);
  decide(id);
  const reasons = { requests: [], rest: true, unclear: false };
  assert.deepEqual(view()[0].reasons, reasons);
  assert.equal(view()[1].reasons, undefined, '変更要求の対象にならない資料には示さない');
  linked(spec.id, '二', '三', id);
  const found = { id, number: 1, title: '期限の変更', status: 'adopted' };
  assert.deepEqual(view()[0].reasons, { ...reasons, requests: [found] });
  const now = fixed(undefined, query).materials;
  fixed({ action: 'create', title: '次の合意', revision: now.revision, ids });
  linked(spec.id, '三', '四', id);
  assert.deepEqual(view()[0].reasons, { requests: [found], rest: false, unclear: false });
});

test('別の案件、不明な操作、通常起動でない場合は読み書きせず、ほかの記録に触れない', (t) => {
  const { c, ledger, get, create, request, decide, project } = prepare(t);
  const spec = create('SPEC', '貸出', '一');
  const before = project();
  const id = request([spec.id]);
  decide(id, 'rejected', '不要');
  const { changeRequests, ...rest } = project();
  assert.equal(changeRequests.length, 1);
  assert.deepEqual(rest, before);
  assert.throws(() => get({ projectId: 'x' }), /作業中のプロジェクトが変わりました/);
  assert.throws(() => ledger({ projectId: 'x', action: 'createRequest' }), /変わりました/);
  for (const action of ['toString', undefined, 'overview'])
    assert.throws(() => ledger({ action }), /不明な操作/);
  assert.deepEqual(project().changeRequests, changeRequests);
  const url = new URL('http://x/api/ledger');
  assert.equal(handle({ c, method: 'GET', url: new URL('http://x/api/ledger/x') }), undefined);
  assert.throws(() => handle({ c: {}, method: 'GET', url }), /通常起動でのみ/);
});

test('表示した後に変わった本文は、変更要求を選ばない保存でも、表示した版を添えれば上書きしない', (t) => {
  const { create, save, update, get, project } = prepare(t);
  const text = (id) => project().documents.find((doc) => doc.id === id).content;
  const view = () => save(undefined, { projectId: get().projectId });
  const spec = create('SPEC', '貸出', '一');
  assert.equal(view().versions, undefined);
  const sheet = create('DESIGN', '画面', '一', [spec.id]);
  const flow = create('FLOW', '流れ', '一', [spec.id]);
  const { designChecks, versions } = view();
  assert.deepEqual(Object.keys(versions).sort(), [sheet.id, flow.id].sort());
  for (const [{ id }, seen] of [
    [spec, designChecks.specs[spec.id]],
    [sheet, versions[sheet.id]],
    [flow, versions[flow.id]],
  ]) {
    update(id, '別の画面', { seen });
    assert.throws(() => update(id, '自分', { seen }), /別の画面でこの資料の本文が変わりました/);
    assert.equal(text(id), '別の画面');
    assert.equal(update(id, '別の画面', { seen }).content, '別の画面', '送り直しは拒まない');
    save({ action: 'update', id, title: '改名', seen });
    update(id, '版を添えない');
    assert.equal(text(id), '版を添えない');
  }
  assert.equal(JSON.stringify(project()).includes('"seen"'), false);
});

test('登録と採否の処理を読み込むのは画面用の処理だけで、MCP と AI の結果の反映からは呼べない', () => {
  const app = new URL('../../../app/', import.meta.url);
  const users = readdirSync(app, { recursive: true })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => path.endsWith('.mjs'))
    .filter((path) => /\/ledger\.mjs'/.test(readFileSync(new URL(path, app), 'utf8')));
  assert.deepEqual(users.sort(), ['server/design.mjs', 'server/ledger.mjs']);
  const matched = (pattern) =>
    readdirSync(app, { recursive: true })
      .map((path) => path.replaceAll('\\', '/'))
      .filter((path) => path.endsWith('.mjs'))
      .filter((path) => pattern.test(readFileSync(new URL(path, app), 'utf8')));
  assert.deepEqual(matched(/\.changeRequests =/), ['services/projects/ledger.mjs']);
  for (const name of ['decisions', 'outline']) {
    assert.deepEqual(matched(new RegExp('/' + name + "\\.mjs'")), ['server/ledger.mjs']);
    assert.deepEqual(matched(new RegExp('\\.' + name + '\\b')), [
      'services/projects/' + name + '.mjs',
    ]);
  }
});

test('決定事項と目的・範囲は案件ごとに残り、案件を切り替えると内容も切り替わる', (t) => {
  const { c, ledger, create, save, request, project, projectId } = prepare(t);
  const spec = create('SPEC', '貸出', '一');
  const before = project();
  const view = (name, id = projectId) => ledger(undefined, { projectId: id, view: name });
  assert.deepEqual(
    [view('decisions').decisions, view('outline').values],
    [[], { purpose: '', scope: '', excluded: '' }],
  );
  assert.deepEqual(project(), before, '見ただけでは何も作らない');
  const key = randomUUID();
  const made = ledger({
    ...{ action: 'addDecision', key, date: '2027-01-01', content: '紙をやめる' },
    linkIds: [spec.id],
  });
  assert.equal(made.done, 'DECISION-' + key);
  assert.equal(made.decisions[0].links[0].title, '貸出');
  const { revision } = view('outline');
  const saved = ledger({ action: 'saveOutline', revision, purpose: '手間を減らす' });
  assert.deepEqual([saved.done, saved.values.purpose], ['outline', '手間を減らす']);
  const { decisions, outline, ...rest } = project();
  assert.deepEqual([rest, decisions.length, outline.changes.length], [before, 1, 1]);

  // リンク先の変更要求は今の採否を、削除した資料は当時の名前を示す。
  const wanted = request([]);
  assert.equal(view('decisions').requests[0].id, wanted);
  updateProjects(c, (db) => {
    const [project] = db.projects;
    for (const name of ['plans', 'tasks', 'links']) project[name] = [];
    project.records = project.records.filter((item) => item.id.startsWith('SPEC-'));
  });
  save({ action: 'delete', id: spec.id });
  const [{ content, links }] = view('decisions').decisions;
  assert.deepEqual([content, links[0].title, links[0].state], ['紙をやめる', '貸出', 'deleted']);

  for (const body of [{}, { action: 'addDecision' }, { action: 'saveOutline', purpose: '別' }])
    assert.throws(() => ledger({ projectId: 'x', ...body }), /変わりました/);
  for (const name of ['', 'toString', 'x']) assert.throws(() => view(name), /不明な記録の種類/);

  const other = { ...project(), id: 'PROJECT-b', name: '別の案件', documents: [], records: [] };
  for (const name of ['decisions', 'outline', 'changeRequests']) delete other[name];
  const pick = (id) => updateProjects(c, (db) => void (db.activeProjectId = id));
  updateProjects(c, (db) => void db.projects.push(other));
  pick(other.id);
  assert.throws(() => view('decisions'), /作業中のプロジェクトが変わりました/);
  const [shown, empty] = [view('decisions', other.id), view('outline', other.id)];
  assert.deepEqual([shown.decisions, shown.materials, empty.changes], [[], [], []]);
  pick(projectId);
  assert.equal(view('decisions').decisions.length, 1);
  assert.equal(view('outline').values.purpose, '手間を減らす');
});
