import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup } from '../../helpers/review.mjs';
import * as trace from '../../../app/core/trace.mjs';
import { fixedDigest } from '../../../app/core/baselines.mjs';
import { usedDigest } from '../../../app/core/change-requests.mjs';
import { materialsDigest, textVersion } from '../../../app/core/version.mjs';
import { saveDocument } from '../../../app/server/design.mjs';
import { findSecrets } from '../../../app/services/projects/backup.mjs';
import { change } from '../../../app/services/projects/registry.mjs';
import { sign } from '../../../app/services/projects/signoffs.mjs';
import { editDiagram } from '../../../app/services/design/uml.mjs';
import { materialChange } from '../../../app/services/inspection/materials.mjs';
import { confirmSpecs, checkOverview } from '../../../app/services/design/spec-checks.mjs';
import { effects } from '../../../app/services/review/conflict-history.mjs';
import { destination, put, transaction } from '../../../app/storage/sqlite.mjs';
import {
  brokenVersions,
  eraseVersion,
  expendable,
  findVersion,
  inspectVersions,
  keepEvidence,
  listVersions,
  mendVersion,
  projectFields,
  readVersion,
  verifyVersions,
  versionBatch,
  versionLimits,
} from '../../../app/storage/versions.mjs';
import {
  backupRegistry,
  moveRegistry,
  openRegistry,
  readProjects,
  updateProjects,
} from '../../../app/storage/projects.mjs';

// 変更要求の記録のうち、仕様書の版を指す部分。
const request = (edits, specs = []) => {
  const row = { id: 'CR-1', number: 1, title: '題名', history: [{ specs }], edits };
  return { ...row, used: usedDigest(row) };
};

const module = (path) => new URL('../../../app/' + path, import.meta.url).href;

// 基準の版の記録のうち、資料の版を指す部分。
function baseline(...items) {
  const texts = { nonfunctional: { version: textVersion('非機能'), value: textVersion('値') } };
  return { id: 'BASE-1', items, texts, fixed: fixedDigest({ items, texts }) };
}

// 工程の判定の記録のうち、資料の版を指す部分。
const decision = (materials) => ({
  id: 'GATE-1',
  phase: 'design',
  result: 'done',
  materials,
  materialsDigest: materialsDigest(materials),
});

function prepare(t) {
  const { repo, aux } = setup(t);
  const home = realpathSync(aux);
  const c = openRegistry(null, home);
  const edit = (fn) => updateProjects(c, (db) => fn(db.projects[0], db));
  updateProjects(c, (db) => change(db, { action: 'create', directory: repo, name: '合成案件' }));
  const save = (body) => edit((p) => saveDocument(p, body, trace));
  const create = (type, title, content, sourceIds = []) =>
    save({ action: 'create', type, title, content, sourceIds });
  const update = (id, fields) => save({ action: 'update', id, ...fields });
  // 版の表を知らない、以前のアプリでの保存。
  const old = (fn) =>
    transaction(
      c,
      (sql, db) => {
        fn(db.projects[0], db);
        put(sql, c.storeId, db);
      },
      true,
    );
  return { c, home, repo, edit, save, create, update, old, ...reader(c) };
}
function reader(c) {
  const project = () => readProjects(c).projects[0];
  return {
    project,
    list: (id, owner = project()?.id) => transaction(c, (sql) => listVersions(sql, owner, id)),
    body: (id, no) => transaction(c, (sql) => readVersion(sql, project().id, id, no)?.body),
  };
}
const numbers = (rows) => rows.map((r) => r.no);
function raw(c, text, ...values) {
  const sql = new DatabaseSync(c.sqlite);
  try {
    const query = sql.prepare(text);
    return /^SELECT/.test(text) ? query.all(...values) : query.run(...values);
  } finally {
    sql.close();
  }
}

test('本文が変わった資料だけに、番号・日時・名前・前の本文を残す', (t) => {
  const { c, create, update, list, body, save, project } = prepare(t);
  const spec = create('SPEC', '受付', '必須にする');
  const other = create('DESIGN', '画面', '設計', [spec.id]);
  updateProjects(c, (db) => {
    db.displayName = ' 田中 ';
  });
  const start = Date.now();
  update(spec.id, { content: '任意にする  \n', title: '受付の改訂' });
  const rows = list(spec.id);
  assert.deepEqual(
    rows.map(({ no, title, name, erased }) => [no, title, name, erased]),
    [
      [1, '受付', null, null],
      [2, '受付の改訂', '田中', null],
    ],
  );
  assert.ok(Date.parse(rows[1].saved) >= start && Date.parse(rows[0].saved) <= start);
  assert.equal(rows[1].digest, textVersion('任意にする'));
  assert.equal(rows[1].bytes, Buffer.byteLength('任意にする  \n'));
  assert.equal(body(spec.id, 1), '必須にする');
  assert.equal(body(spec.id, 2), '任意にする  \n');
  assert.equal(body(spec.id, 3), undefined);
  assert.equal(list(other.id).length, 1);
  // 同じ内容、空白・改行コードだけ、名前だけ、ほかの記録だけの保存では増えない。
  for (const fields of [
    {},
    { content: '任意にする' },
    { content: '任意にする \r\n\r\n' },
    { title: '改題' },
  ])
    update(spec.id, fields);
  updateProjects(c, (db) => {
    db.projects[0].defaults = { note: 'x' };
  });
  assert.equal(list(spec.id).length, 2);
  // 元の内容に戻した事実は、新しい番号で残す。
  update(spec.id, { content: '必須にする' });
  assert.deepEqual(numbers(list(spec.id)), [1, 2, 3]);
  assert.equal(list(spec.id)[2].digest, list(spec.id)[0].digest);
  // 本文は案件の記録に足さない。
  assert.equal(JSON.stringify(readProjects(c)).includes('"versions"'), false);
  save({ action: 'delete', id: other.id });
  assert.deepEqual(list(other.id), []);
  assert.equal(project().documents.length, 1);
});

test('5種類の資料と UML の図を残し、改行・記号・特別な文字も元のまま読める', (t) => {
  const { create, edit, list, body, c } = prepare(t);
  const spec = create('SPEC', '仕様', '本文');
  for (const type of ['DESIGN', 'FLOW', 'SEQ', 'CLASS'])
    assert.equal(list(create(type, type, type + '本文', [spec.id]).id).length, 1);
  const odd = create('DESIGN', '文字', '\ufeffa\0b\r\n😀\t"\'\\', [spec.id]);
  assert.equal(body(odd.id, 1), '\ufeffa\0b\r\n😀\t"\'\\');
  // 対になっていない文字は SQLite に保存できない。置き換えても照合は合う。
  const half = create('DESIGN', '文字', 'x\ud800y', [spec.id]);
  assert.equal(body(half.id, 1), 'x\ufffdy');
  const diagram = edit((p) => editDiagram(p, { action: 'create', kind: 'class', content: 'A' }));
  const next = edit((p) => editDiagram(p, { action: 'update', ...diagram, content: 'B' }));
  edit((p) => editDiagram(p, { action: 'update', ...next, title: '名前だけ' }));
  assert.deepEqual(numbers(list(diagram.id)), [1, 2]);
  assert.equal(body(diagram.id, 1), 'A');
  assert.equal(transaction(c, verifyVersions), 9);
});

test('保存の途中で失敗したら、資料も版も元のままにする', (t) => {
  const { c, create, update, list, project } = prepare(t);
  const spec = create('SPEC', '受付', '必須');
  const before = project();
  for (const fail of [
    (db) => {
      throw new Error('中断' + db.version);
    },
    (db) => {
      db.projects[0].defaults = {
        toJSON() {
          throw new Error('中断');
        },
      };
    },
    (db) => {
      db.projects[0].defaults = { token: 'dummy' };
    },
  ])
    assert.throws(
      () =>
        updateProjects(c, (db) => {
          db.projects[0].documents[0].content = '任意';
          fail(db);
        }),
      /中断|認証情報/,
    );
  raw(
    c,
    "CREATE TRIGGER stop BEFORE INSERT ON versions BEGIN SELECT RAISE(ABORT,'版を足せない'); END",
  );
  assert.throws(() => update(spec.id, { content: '任意' }), /版を足せない/);
  assert.deepEqual(project(), before);
  assert.deepEqual(numbers(list(spec.id)), [1]);
});

test('版を足した後に強制終了しても、片方だけが残らず、次の保存と起動ができる', (t) => {
  const { c, home, create, update, list, project } = prepare(t);
  const spec = create('SPEC', '受付', '必須');
  const before = project();
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
   import {updateProjects} from '${module('storage/projects.mjs')}';
   updateProjects(JSON.parse(process.argv[1]),(db)=>{
    const [p]=db.projects;
    p.documents[0].content='途中';
    // 版を足した後の書き出しで止める。
    p.defaults={toJSON(){process.exit(74);}};
   });`,
      JSON.stringify(c),
    ],
    { env: { ...process.env, HOME: home, USERPROFILE: home } },
  );
  assert.equal(child.status, 74, String(child.stderr));
  assert.deepEqual(reader(openRegistry(null, home)).project(), before);
  assert.deepEqual(numbers(list(spec.id)), [1]);
  update(spec.id, { content: '任意' });
  assert.deepEqual(numbers(list(spec.id)), [1, 2]);
});

test('2つのプロセスが同時に保存しても、番号が重ならず、どの版も残る', async (t) => {
  const { c, create, list, body, project } = prepare(t);
  const spec = create('SPEC', '受付', '最初');
  const children = ['甲', '乙'].map((mark) => {
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
   import {updateProjects} from '${module('storage/projects.mjs')}';
   const [c,mark]=[JSON.parse(process.argv[1]),process.argv[2]];
   for(let n=0;n<15;){
    try{updateProjects(c,(db)=>{db.projects[0].documents[0].content=mark+n;});n++;}
    catch(e){if(!/操作中|使用中/.test(e.message))throw e;}
    await new Promise(r=>setTimeout(r,2));
   }`,
        JSON.stringify(c),
        mark,
      ],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
    return once(child, 'exit');
  });
  for (const [code] of await Promise.all(children)) assert.equal(code, 0);
  const rows = list(spec.id);
  assert.deepEqual(
    numbers(rows),
    Array.from({ length: 31 }, (_, i) => i + 1),
  );
  const bodies = new Set(rows.map((r) => body(spec.id, r.no)));
  for (const mark of ['甲', '乙']) for (let n = 0; n < 15; n++) assert.ok(bodies.has(mark + n));
  assert.equal(body(spec.id, 31), project().documents[0].content);
});

test('版のない既存の記録は起動時に第1版とし、直前の仕様があれば第1版・第2版にする', (t) => {
  const { c, home, create, old, list, body } = prepare(t);
  const spec = create('SPEC', '受付', '最初');
  const design = create('DESIGN', '画面', '設計', [spec.id]);
  old((p) => saveDocument(p, { action: 'update', id: spec.id, content: '改訂' }, trace));
  raw(c, 'DROP TABLE versions');
  const text = raw(c, 'SELECT body FROM registry')[0].body;
  // 何度起動しても増えず、案件の記録は1文字も変えない。
  for (let i = 0; i < 3; i++) openRegistry(null, home);
  assert.equal(raw(c, 'SELECT body FROM registry')[0].body, text);
  assert.deepEqual(
    list(spec.id).map(({ no, saved, name }) => [no, saved, name]),
    [
      [1, null, null],
      [2, null, null],
    ],
  );
  assert.equal(body(spec.id, 1), '最初');
  assert.equal(body(spec.id, 2), '改訂');
  assert.equal(list(design.id).length, 1);
});

test('以前のアプリで編集した分は、次の起動でも、起動中の次の保存でも追いつく', (t) => {
  const { c, home, create, update, old, list, body } = prepare(t);
  const spec = create('SPEC', '受付', 'A');
  const gone = create('DESIGN', '画面', '設計', [spec.id]);
  const edit = (content) =>
    old((p) => saveDocument(p, { action: 'update', id: spec.id, content }, trace));
  edit('B');
  edit('C');
  // 起動したままの新しいアプリで保存すると、間の版は日時なし、今の版は日時ありで残る。
  update(spec.id, { content: 'D' });
  const shown = () => list(spec.id).map((r) => body(spec.id, r.no) + (r.saved ? '' : '?'));
  assert.deepEqual(shown(), ['A', 'B?', 'C?', 'D']);
  edit('E');
  edit('E  \n');
  old((p) => saveDocument(p, { action: 'delete', id: gone.id }, trace));
  openRegistry(null, home);
  openRegistry(null, home);
  assert.deepEqual(shown(), ['A', 'B?', 'C?', 'D', 'E  \n?']);
  assert.deepEqual(list(gone.id), [], '以前のアプリで削除した資料の版を残さない');
  // 表がないまま保存が始まっても、記録に残る直前の仕様（D）と前の本文から残す。
  raw(c, 'DROP TABLE versions');
  update(spec.id, { content: 'F' });
  assert.deepEqual(shown(), ['D?', 'E  \n?', 'F']);
});

test('資料を削除したら使われていない版を消し、基準の版が使う版と別の種類の記録は残す', (t) => {
  const { c, home, create, update, save, edit, old, list } = prepare(t);
  const spec = create('DESIGN', '受付', 'A');
  update(spec.id, { content: 'B' });
  const [first] = list(spec.id);
  // 後の版のアプリが足す記録の形。照合値がどの深さにあっても使用中とする。
  edit((p) => {
    p.baselines = [baseline({ id: spec.id, version: first.digest })];
  });
  const owner = readProjects(c).projects[0].id;
  raw(
    c,
    'INSERT INTO versions(project,item,no,title,digest,body) VALUES (?,?,1,?,?,?)',
    owner,
    'GATE-1',
    '根拠',
    textVersion('根拠'),
    '根拠',
  );
  save({ action: 'delete', id: spec.id });
  assert.deepEqual(numbers(list(spec.id)), [1]);
  openRegistry(null, home);
  assert.deepEqual(numbers(list(spec.id)), [1]);
  assert.equal(list('GATE-1').length, 1);
  old((_, db) => {
    db.projects = [];
    db.activeProjectId = null;
  });
  openRegistry(null, home);
  assert.deepEqual(raw(c, 'SELECT COUNT(*) AS n FROM versions')[0].n, 0);
});

test('基準の版が使うのは固定した資料の版だけで、同じ本文の別の資料の版は残さない', (t) => {
  const { c, create, update, save, edit, list } = prepare(t);
  const a = create('DESIGN', '甲', '同じ本文');
  const b = create('DESIGN', '乙', '同じ本文');
  update(a.id, { content: '甲の続き' });
  update(b.id, { content: '乙の続き' });
  edit((p) => {
    p.baselines = [baseline({ id: a.id, version: list(a.id)[0].digest })];
  });
  const uses = (id) =>
    transaction(c, (sql, db) => inspectVersions(sql, db, db.projects[0], id)).rows.find(
      (row) => row.no === 1,
    ).uses;
  assert.deepEqual(uses(a.id), [{ name: '基準の版', sure: true }]);
  assert.deepEqual(uses(b.id), []);
  save({ action: 'delete', id: b.id });
  assert.deepEqual(list(b.id), []);
  save({ action: 'delete', id: a.id });
  assert.deepEqual(numbers(list(a.id)), [1]);
});

test('読めない基準の版があれば、削除した資料の版もすべて残す', (t) => {
  const { create, update, save, edit, list } = prepare(t);
  const a = create('DESIGN', '甲', '一');
  update(a.id, { content: '二' });
  edit((p) => {
    p.baselines = [{ ...baseline({ id: a.id, version: list(a.id)[0].digest }), fixed: 'x' }];
  });
  save({ action: 'delete', id: a.id });
  assert.deepEqual(numbers(list(a.id)), [1, 2]);
});

test('案件の登録を解除すると、その案件の版だけをすべて消す', (t) => {
  const { c, home, create } = prepare(t);
  create('SPEC', '受付', 'A');
  const folder = join(home, '別案件');
  mkdirSync(folder);
  const first = readProjects(c).projects[0].id;
  updateProjects(c, (db) => change(db, { action: 'create', directory: folder, name: '別' }));
  updateProjects(c, (db) =>
    saveDocument(
      db.projects[1],
      { action: 'create', type: 'SPEC', title: '別', content: 'X', sourceIds: [] },
      trace,
    ),
  );
  updateProjects(c, (db) => change(db, { action: 'remove', id: first }));
  const left = raw(c, 'SELECT project FROM versions');
  assert.deepEqual(
    left.map((r) => r.project),
    [readProjects(c).projects[0].id],
  );
});

test('矛盾の修正の試算では版を増やさない', (t) => {
  const { c, create, project } = prepare(t);
  const spec = create('SPEC', '受付', '必須');
  const before = raw(c, 'SELECT COUNT(*) AS n FROM versions')[0].n;
  let ran = 0;
  effects(project(), 'TASK-1', [{ kind: 'spec', sourceId: spec.id }], (copy) => {
    saveDocument(copy, { action: 'update', id: spec.id, content: '任意' }, trace);
    ran++;
  });
  assert.equal(ran, 1);
  assert.equal(raw(c, 'SELECT COUNT(*) AS n FROM versions')[0].n, before);
});

test('空白だけの保存では直前の仕様を置き換えず、確認済みの版から今までをたどれる', (t) => {
  const { create, update, edit, list, body, project } = prepare(t);
  const spec = create('SPEC', '受付', 'A');
  const design = create('DESIGN', '画面', '設計', [spec.id]);
  const shown = checkOverview(project()).designs[design.id];
  edit((p) =>
    confirmSpecs(p, {
      id: design.id,
      version: shown.version,
      specs: { [spec.id]: shown.specs[0].version },
    }),
  );
  update(spec.id, { content: 'B' });
  const { revision } = project().specRevisions[spec.id];
  update(spec.id, { content: 'B  \n\n' });
  assert.equal(project().specRevisions[spec.id].revision, revision);
  assert.equal(project().specRevisions[spec.id].content, 'A');
  update(spec.id, { content: 'C' });
  const known = project().designChecks[design.id].specs[spec.id].version;
  const at = list(spec.id).findIndex((r) => r.digest === known);
  assert.deepEqual(
    list(spec.id)
      .slice(at)
      .map((r) => body(spec.id, r.no)),
    ['A', 'B', 'C'],
  );
});

// 決まった大きさの版を、古い順に直接入れる。
function fill(c, item, count, size) {
  const owner = readProjects(c).projects[0].id;
  transaction(
    c,
    (sql) => {
      const add = sql.prepare(
        'INSERT INTO versions(project,item,no,title,digest,saved,body) VALUES (?,?,?,?,?,?,?)',
      );
      for (let i = 1; i <= count; i++) {
        const text = (item + '本文' + i).padEnd(size, 'x');
        add.run(owner, item, i, '題', textVersion(text), '2027-01-01T00:00:00.000Z', text);
      }
    },
    true,
  );
}
const kept = (rows) => rows.filter((r) => !r.erased).map((r) => r.no);

test('1資料200版を超えたら、古い版の本文だけを消し、番号・日時・消した日時を残す', (t) => {
  const { c, home, create, update, list, body } = prepare(t);
  const doc = create('DESIGN', '甲', '最初');
  const other = create('DESIGN', '乙', '別');
  raw(c, 'DELETE FROM versions WHERE item=?', doc.id);
  fill(c, doc.id, 200, 20);
  const start = Date.now();
  // 今の本文が最新の版と違うため、追いつきの1版と、この保存の1版が増える。
  update(doc.id, { content: '次' });
  const rows = list(doc.id);
  assert.equal(rows.length, 202);
  assert.deepEqual(
    kept(rows),
    Array.from({ length: 200 }, (_, i) => i + 3),
  );
  for (const row of rows.slice(0, 2)) {
    assert.ok(Date.parse(row.erased) >= start);
    assert.deepEqual([row.reason, row.saved, row.bytes], ['limit', '2027-01-01T00:00:00.000Z', 0]);
    assert.match(row.digest, /^[0-9a-f]{64}$/);
    assert.equal(body(doc.id, row.no), null);
  }
  assert.deepEqual(kept(list(other.id)), [1]);
  // 消した日時は後から変わらず、起動と、本文が同じ保存では消さない。
  openRegistry(null, home);
  update(doc.id, { title: '改題' });
  assert.deepEqual(list(doc.id), rows);
  assert.equal(transaction(c, verifyVersions), 203);
  update(doc.id, { content: 'その次' });
  assert.equal(kept(list(doc.id))[0], 4);
});

test('案件の合計50MBを超えたら、資料をまたいで古い版から消し、ほかの案件と別の種類の記録は数えない', (t) => {
  const { c, home, create, update, list } = prepare(t);
  const a = create('DESIGN', '甲', 'a');
  const b = create('DESIGN', '乙', 'b');
  raw(c, 'DELETE FROM versions');
  const mb = 1024 * 1024;
  fill(c, a.id, 30, mb);
  fill(c, 'GATE-1', 10, mb);
  fill(c, b.id, 21, mb);
  update(b.id, { content: 'b2' });
  assert.deepEqual(kept(list(a.id))[0], 3);
  assert.equal(kept(list(b.id)).length, 23);
  assert.equal(kept(list('GATE-1')).length, 10);
  const left = [...list(a.id), ...list(b.id)].reduce((sum, r) => sum + r.bytes, 0);
  assert.ok(left <= versionLimits.bytes && left > versionLimits.bytes - 2 * mb);
  // 以前のアプリで増えた分も、次の起動で同じ目安に合わせる。
  raw(c, 'DELETE FROM versions WHERE item=?', a.id);
  fill(c, a.id, 30, mb);
  openRegistry(null, home);
  const total = [...list(a.id), ...list(b.id)].reduce((sum, r) => sum + r.bytes, 0);
  assert.ok(total <= versionLimits.bytes);
  assert.ok(list(b.id).at(-1).bytes > 0 && list(a.id).at(-1).bytes > 0);
});

test('使用中の版と最新の版は、上限を超えていても選ばない', (t) => {
  const { c, create, update, edit, list, project } = prepare(t);
  const a = create('SPEC', '甲', 'a0');
  const b = create('SPEC', '乙', 'b0');
  for (let i = 1; i < 6; i++) {
    update(a.id, { content: 'a' + i });
    update(b.id, { content: 'b' + i });
  }
  const choose = (limits, db = readProjects(c)) => {
    const { count, bytes, rows } = transaction(c, (sql) =>
      expendable(sql, db, db.projects[0], { versions: 200, bytes: 1e9, ...limits }),
    );
    assert.deepEqual([count, bytes], [12, 24]);
    return rows.map((r) => (r.item === a.id ? 'a' : 'b') + (r.no - 1)).sort();
  };
  assert.deepEqual(choose({}), []);
  assert.deepEqual(choose({ versions: 4 }), ['a0', 'a1', 'b0', 'b1']);
  assert.deepEqual(choose({ bytes: 18 }), ['a0', 'a1', 'b0']);
  const digests = list(a.id).map((r) => r.digest);
  const all = { versions: 0, bytes: 0 };
  const restB = ['b0', 'b1', 'b2', 'b3', 'b4'];
  const checks = (version) => ({ D: { projectId: 'P', specs: { [a.id]: { version } } } });
  edit((p) => {
    p.baselines = [baseline({ id: a.id, version: digests[0] })];
    p.phaseDecisions = [decision({ [a.id]: digests[1] })];
    p.changeRequests = [request([{ specId: a.id, before: digests[2], after: digests[2] }])];
    p.designChecks = checks(digests[3]);
  });
  assert.deepEqual(choose({ versions: 4 }), ['a4', 'b0', 'b1']);
  assert.deepEqual(choose(all), ['a4', ...restB]);

  const change = (fn) => {
    const db = { ...readProjects(c), projects: [project()] };
    for (const key of ['baselines', 'phaseDecisions', 'changeRequests', 'designChecks'])
      delete db.projects[0][key];
    fn(db.projects[0], db);
    return choose(all, db);
  };
  const every = ['a0', 'a1', 'a2', 'a3', 'a4', ...restB];
  assert.deepEqual(
    change(() => {}),
    every,
  );
  // 照合値が壊れている記録は、その記録にある資料の版をどれも消さない。
  for (const version of ['', 'こわれた値', digests[0].slice(1), digests[0].toUpperCase()]) {
    assert.deepEqual(
      change((p) => {
        p.designChecks = checks(version);
      }),
      restB,
    );
    assert.deepEqual(
      change((p) => {
        p.changeRequests = [request([{ specId: a.id, before: version, after: digests[1] }])];
      }),
      [],
    );
  }
  // 欄そのものが読めなければ、どの版も消さない。
  for (const broken of ['こわれた値', 1, null, true])
    for (const key of ['baselines', 'phaseDecisions', 'changeRequests', 'designChecks'])
      assert.deepEqual(
        change((p) => {
          p[key] = broken;
        }),
        [],
      );
  // 後のアプリが足した知らない欄は、照合値でも、資料の ID と番号でも、使用中とみなす。
  for (const value of [
    { list: [{ target: a.id, no: 2 }] },
    { [a.id]: 3 },
    [['参照 ' + a.id + ' 第2版']],
  ]) {
    assert.deepEqual(
      change((p) => {
        p.futureRecords = value;
      }),
      restB,
    );
    assert.deepEqual(
      change((p, db) => {
        db.sharedRecords = value;
      }),
      restB,
    );
  }
  assert.deepEqual(
    change((p) => {
      p.futureRecords = { text: '版 ' + digests[1] };
    }),
    every.filter((x) => x !== 'a1'),
  );
  // 版を使わないと分かっている記録と、関係のない欄は、消す妨げにしない。
  assert.deepEqual(
    change((p, db) => {
      p.futureRecords = { count: 3, note: 'メモ' };
      p.requirements = [{ id: 'REQ-1', specId: a.id, digest: digests[1] }];
      db.displayName = '田中';
    }),
    every,
  );
});

test('案件に足す欄は、版を使うかどうかを決めてから使う', () => {
  const folder = fileURLToPath(new URL('../../../app/', import.meta.url));
  const names = new Set();
  for (const file of readdirSync(folder, { recursive: true }))
    if (file.endsWith('.mjs'))
      for (const [, name] of readFileSync(join(folder, file), 'utf8').matchAll(
        /\bproject\.(\w+) *(?:\?\?=|\|\|=|=(?![=>]))/g,
      ))
        names.add(name);
  assert.ok(names.size > 20);
  const undecided = [...names].filter(
    (name) =>
      !/(?:Disabled|Revision|Version|Id)$/.test(name) && !Object.hasOwn(projectFields, name),
  );
  assert.deepEqual(undecided, [], 'app/storage/versions.mjs の projectFields に足してください。');
});

test('本文が読めない資料は削除とみなさず、過去の版を残して続ける', (t) => {
  const { home, create, update, old, edit, list, body } = prepare(t);
  const doc = create('DESIGN', '甲', 'A');
  update(doc.id, { content: 'B' });
  const spoil = (p) => {
    delete p.documents[0].content;
  };
  edit(spoil);
  assert.deepEqual(numbers(list(doc.id)), [1, 2]);
  old(spoil);
  openRegistry(null, home);
  assert.deepEqual(numbers(list(doc.id)), [1, 2]);
  update(doc.id, { content: 'C' });
  assert.deepEqual(
    list(doc.id).map((r) => body(doc.id, r.no)),
    ['A', 'B', 'C'],
  );
});

test('壊れた版は読み取りと照合で見つけ、ほかの操作と起動は止めない', (t) => {
  const { c, home, create, update, list, body } = prepare(t);
  const spec = create('SPEC', '受付', 'A');
  update(spec.id, { content: 'B' });
  raw(c, 'UPDATE versions SET body=? WHERE no=1', '書き換え');
  assert.throws(() => body(spec.id, 1), /「受付」の第1版.*読めません/);
  assert.throws(() => transaction(c, verifyVersions), /「受付」の第1版/);
  openRegistry(null, home);
  update(spec.id, { content: 'C' });
  assert.equal(body(spec.id, 3), 'C');
  // 本文を消した版は、番号と照合値だけが残る状態として扱う。
  raw(c, "UPDATE versions SET body=NULL,erased='2027-01-02T00:00:00.000Z' WHERE no=1");
  assert.equal(body(spec.id, 1), null);
  assert.deepEqual(kept(list(spec.id)), [2, 3]);
  assert.equal(transaction(c, verifyVersions), 3);
});

test('保存先を変えても版がそろい、変えた先で続きの番号を付ける', (t) => {
  const { c, home, create, update, list } = prepare(t);
  const spec = create('SPEC', '受付', 'A');
  update(spec.id, { content: 'B' });
  const before = list(spec.id);
  const folder = join(home, '専用');
  mkdirSync(folder);
  moveRegistry(c, destination(folder));
  assert.throws(() => update(spec.id, { content: 'C' }), /保存先が変わりました/);
  const moved = openRegistry(null, home);
  const next = reader(moved);
  assert.deepEqual(next.list(spec.id), before);
  updateProjects(moved, (db) =>
    saveDocument(db.projects[0], { action: 'update', id: spec.id, content: 'C' }, trace),
  );
  assert.deepEqual(numbers(next.list(spec.id)), [1, 2, 3]);
});

test('確認や固定に使った版の参照が読めなければ、その資料の版を消さない', (t) => {
  const { c, create, update, list } = prepare(t);
  const a = create('SPEC', '甲', 'a0');
  const b = create('SPEC', '乙', 'b0');
  for (const n of [1, 2]) {
    update(a.id, { content: 'a' + n });
    update(b.id, { content: 'b' + n });
  }
  const [{ digest }] = list(a.id);
  const choose = (key, value) => {
    const db = readProjects(c);
    db.projects[0][key] = value;
    const { rows } = transaction(c, (sql) =>
      expendable(sql, db, db.projects[0], { versions: 0, bytes: 0 }),
    );
    return rows.map((r) => (r.item === a.id ? 'a' : 'b') + r.no).sort();
  };
  const checks = (row) => ({ 'DESIGN-1': { projectId: 'P', specs: { [a.id]: row } } });
  const at = '2027-01-01T00:00:00.000Z';
  const free = ['b1', 'b2'];
  assert.deepEqual(choose('designChecks', checks({ version: digest })), ['a2', ...free]);
  for (const version of [null, undefined, 12, {}, [], [digest.slice(1)], true, 'zz'])
    assert.deepEqual(choose('designChecks', checks({ version, confirmedAt: at })), free);
  for (const row of [null, digest, 3, []])
    assert.deepEqual(choose('designChecks', checks(row)), free);
  // どの仕様書の確認か分からなければ、その案件の版を消さない。
  for (const design of [null, 'x', [], {}, { specs: null }, { specs: 'x' }, { specs: [] }])
    assert.deepEqual(choose('designChecks', { 'DESIGN-1': design }), []);
});

test('基準の版が使う版は消さず、一部でも壊れていれば、その案件の版を1つも消さない', (t) => {
  const { c, create, update, list } = prepare(t);
  const a = create('SPEC', '甲', 'a0');
  const b = create('DESIGN', '乙', 'b0');
  for (const n of [1, 2]) {
    update(a.id, { content: 'a' + n });
    update(b.id, { content: 'b' + n });
  }
  const items = [
    { id: a.id, title: '甲', version: list(a.id)[0].digest },
    { id: b.id, title: '乙', version: list(b.id)[1].digest },
  ];
  const sound = baseline(...items);
  const choose = (value) => {
    const db = readProjects(c);
    db.projects[0].baselines = value;
    const { rows } = transaction(c, (sql) =>
      expendable(sql, db, db.projects[0], { versions: 0, bytes: 0 }),
    );
    return rows.map((r) => (r.item === a.id ? 'a' : 'b') + r.no).sort();
  };
  assert.deepEqual(choose([]), ['a1', 'a2', 'b1', 'b2']);
  assert.deepEqual(choose([sound]), ['a2', 'b1']);
  // 解除しても、固定した本文は残す。
  assert.deepEqual(choose([{ ...sound, released: { reason: '不要' } }]), ['a2', 'b1']);
  const other = list(a.id)[1].digest;
  const { version } = items[0];
  for (const row of [
    // 片方だけが壊れても、もう片方だけを守って終わりにしない。
    ...[null, '', 'zz', 12, {}, version.slice(1), version.toUpperCase(), other].map((value) => ({
      ...sound,
      items: [{ ...items[0], version: value }, items[1]],
    })),
    { ...sound, items: [items[1]] },
    { ...sound, items: [{ ...items[0], id: 'SPEC-x' }, items[1]] },
    ...[null, undefined, 'x', {}, [null]].map((value) => ({ ...sound, items: value })),
    { ...sound, texts: null },
    { ...sound, fixed: undefined },
    null,
    'x',
    [],
  ]) {
    assert.deepEqual(choose([row]), [], JSON.stringify(row));
    assert.deepEqual(choose([sound, row]), [], JSON.stringify(row));
  }
});

test('工程の判定が使う版は消さず、一部でも壊れていれば、その案件の版を1つも消さない', (t) => {
  const { c, home, create, update, edit, list, body } = prepare(t);
  const a = create('SPEC', '甲', 'a0');
  const b = create('DESIGN', '乙', 'b0');
  for (const n of [1, 2]) {
    update(a.id, { content: 'a' + n });
    update(b.id, { content: 'b' + n });
  }
  const first = { [a.id]: list(a.id)[0].digest, [b.id]: list(b.id)[1].digest };
  const choose = (value) => {
    const db = readProjects(c);
    db.projects[0].phaseDecisions = value;
    const { rows } = transaction(c, (sql) =>
      expendable(sql, db, db.projects[0], { versions: 0, bytes: 0 }),
    );
    return rows.map((r) => (r.item === a.id ? 'a' : 'b') + r.no).sort();
  };
  assert.deepEqual(choose([]), ['a1', 'a2', 'b1', 'b2']);
  assert.deepEqual(choose([decision(first)]), ['a2', 'b1']);
  // 製造やテストの判定は、資料の版を使わない。
  assert.deepEqual(choose([decision({}), decision(first)]), ['a2', 'b1']);
  const other = list(a.id)[1].digest;
  const broken = [
    // 片方だけが壊れても、もう片方だけを守って終わりにしない。
    ...[null, '', 'zz', 12, {}, first[a.id].slice(1), first[a.id].toUpperCase(), other].map(
      (version) => ({ ...decision(first), materials: { ...first, [a.id]: version } }),
    ),
    { ...decision(first), materials: { [b.id]: first[b.id] } },
    { ...decision(first), materials: { 'SPEC-x': first[a.id], [b.id]: first[b.id] } },
    ...[null, undefined, 'x', [], 1].map((materials) => ({ ...decision(first), materials })),
    ...[null, undefined, 'x', first[a.id]].map((value) => ({
      ...decision(first),
      materialsDigest: value,
    })),
    null,
    'x',
    [],
  ];
  for (const row of broken) {
    assert.deepEqual(choose([row]), [], JSON.stringify(row));
    assert.deepEqual(choose([decision(first), row]), [], JSON.stringify(row));
  }
  edit((p) => void (p.phaseDecisions = [decision(first)]));
  openRegistry(null, home);
  assert.equal(body(b.id, 2), 'b1');
  assert.equal(body(a.id, 1), 'a0');
});

test('利用者が資料を削除したら、工程の判定だけが使う版も消し、ほかの記録が使う版は残す', (t) => {
  const { home, create, update, edit, old, save, list, project } = prepare(t);
  const docs = ['甲', '乙', '丙', '丁'].map((title) => create('DESIGN', title, title + '0'));
  const [judged, based, dropped, left] = docs.map((doc) => doc.id);
  for (const id of [judged, based, dropped, left]) update(id, { content: '次' });
  const first = Object.fromEntries(docs.map(({ id }) => [id, list(id)[0].digest]));
  const rows = [decision(first)];
  edit((p) => {
    p.phaseDecisions = rows;
    p.baselines = [baseline({ id: based, version: first[based] })];
  });
  save({ action: 'delete', id: judged });
  save({ action: 'delete', id: based });
  assert.deepEqual(numbers(list(judged)), []);
  assert.deepEqual(numbers(list(based)), [1]);
  // 以前のアプリで削除した場合も、次の起動で同じように消す。
  old((p) => {
    for (const key of ['documents', 'records']) p[key] = p[key].filter((d) => d.id !== dropped);
  });
  openRegistry(null, home);
  assert.deepEqual(numbers(list(dropped)), []);
  assert.deepEqual(project().phaseDecisions, rows, '判定の記録と照合値は変えない');
  // 版の一覧が壊れた判定があっても、利用者の削除では残さない。
  edit((p) => void (p.phaseDecisions = [{ ...rows[0], materials: {} }]));
  save({ action: 'delete', id: left });
  assert.deepEqual(numbers(list(left)), []);
});

test('判定の根拠を登録簿と同じ保存で残し、失敗したら両方とも残さない', (t) => {
  const { c, home, create, old, list, body, project } = prepare(t);
  const spec = create('SPEC', '受付', 'A');
  // 以前のアプリで直した後に、次の起動を待たず判定しても、見た版を後から読める。
  old((p) => void (p.documents[0].content = 'B'));
  const row = { id: 'GATE-1', title: '工程の判定の根拠', body: '{}', at: null, name: '田中' };
  assert.throws(
    () =>
      updateProjects(c, (db, sql) => {
        keepEvidence(sql, db.projects[0], row);
        db.projects[0].phaseDecisions = [{}];
        throw new Error('中断');
      }),
    /中断/,
  );
  assert.deepEqual([list('GATE-1'), project().phaseDecisions], [[], undefined]);
  updateProjects(c, (db, sql) => keepEvidence(sql, db.projects[0], row));
  assert.deepEqual([body('GATE-1', 1), list('GATE-1')[0].name], ['{}', '田中']);
  assert.equal(body(spec.id, 2), 'B');
  openRegistry(null, home);
  assert.equal(list('GATE-1').length, 1);
  assert.equal(transaction(c, verifyVersions), 3);
  updateProjects(c, (db) => change(db, { action: 'remove', id: db.projects[0].id }));
  assert.equal(transaction(c, verifyVersions), 0);
});

test('仕様書を確認し直しても、以前の確認に使った版は消さない', (t) => {
  const { c, home, create, update, edit, save, list, body, project } = prepare(t);
  const spec = create('SPEC', '受付', '一');
  const design = create('DESIGN', '画面', '設計', [spec.id]);
  const confirm = () =>
    edit((p, db) => {
      const { designs, specs } = checkOverview(p);
      const { version } = designs[design.id];
      confirmSpecs(p, { id: design.id, version, specs: { [spec.id]: specs[spec.id] } }, db);
    });
  confirm();
  update(spec.id, { content: '二' });
  update(spec.id, { content: '三' });
  confirm();
  const digests = list(spec.id).map((r) => r.digest);
  const signed = project().signoffs.filter((r) => r.kind === 'designCheck');
  assert.deepEqual(signed.at(-1).versions, { [spec.id]: digests[2] });
  assert.ok(signed.some((r) => r.versions?.[spec.id] === digests[0]));
  // 照合値は画面へ返さない。
  const { history } = checkOverview(project()).designs[design.id];
  assert.ok(history.length >= 2);
  for (const row of history) assert.deepEqual(Object.keys(row).sort(), ['at', 'name', 'specs']);

  const owner = project().id;
  transaction(
    c,
    (sql) => {
      const add = sql.prepare(
        'INSERT INTO versions(project,item,no,title,digest,saved,body) VALUES (?,?,?,?,?,?,?)',
      );
      for (let no = 4; no <= 203; no++)
        add.run(
          owner,
          spec.id,
          no,
          '受付',
          textVersion('版' + no),
          new Date().toISOString(),
          '版' + no,
        );
    },
    true,
  );
  openRegistry(null, home);
  update(spec.id, { content: '最後' });
  const left = kept(list(spec.id));
  assert.equal(left.length, 200);
  assert.ok(left.includes(1) && left.includes(3) && !left.includes(2));
  assert.equal(body(spec.id, 1), '一');
  // 利用者が資料を削除したときは、確認の記録があっても版を消す。
  const gone = create('DESIGN', '別', 'A');
  update(gone.id, { content: 'B' });
  const versions = { [gone.id]: list(gone.id)[0].digest };
  edit((p, db) => sign(db, p, 'designCheck', design.id, { specIds: [gone.id], versions }));
  save({ action: 'delete', id: gone.id });
  assert.deepEqual(list(gone.id), []);
  assert.equal(body(spec.id, 1), '一');
});

test('確認の記録から使った版が分からなければ、消さない側に倒す', (t) => {
  const { c, create, update, list } = prepare(t);
  const a = create('SPEC', '甲', 'a0');
  const b = create('SPEC', '乙', 'b0');
  for (const n of [1, 2, 3]) {
    update(a.id, { content: 'a' + n });
    update(b.id, { content: 'b' + n });
  }
  const day = (n) => '2027-01-0' + n + 'T00:00:00.000Z';
  raw(c, 'UPDATE versions SET saved=NULL WHERE no=1');
  raw(c, 'UPDATE versions SET saved=? WHERE no=2', day(2));
  raw(c, 'UPDATE versions SET saved=? WHERE no=3', day(3));
  const [{ digest }] = list(a.id);
  const choose = (signoffs) => {
    const db = readProjects(c);
    db.projects[0].signoffs = signoffs;
    const { rows } = transaction(c, (sql) =>
      expendable(sql, db, db.projects[0], { versions: 0, bytes: 0 }),
    );
    return rows.map((r) => (r.item === a.id ? 'a' : 'b') + r.no).sort();
  };
  const free = ['b1', 'b2', 'b3'];
  const every = ['a1', 'a2', 'a3', ...free];
  const row = (fields) => ({
    kind: 'designCheck',
    targetId: 'DESIGN-1',
    specIds: [a.id],
    at: day(2),
    name: null,
    ...fields,
  });
  assert.deepEqual(choose([]), every);
  assert.deepEqual(choose([row({ versions: { [a.id]: digest } })]), ['a2', 'a3', ...free]);
  for (const version of [null, 12, '', digest.slice(1), {}])
    assert.deepEqual(choose([row({ versions: { [a.id]: version } })]), free);
  assert.deepEqual(choose([row({ versions: {} })]), free);
  for (const versions of [null, 'zz', []]) assert.deepEqual(choose([row({ versions })]), free);
  // 照合値のない以前の記録は、その確認より後に保存した版だけを消せる。
  assert.deepEqual(choose([row()]), ['a3', ...free]);
  assert.deepEqual(choose([row({ at: day(1) }), row({ at: day(3) })]), free);
  assert.deepEqual(choose([row({ at: day(1) })]), ['a2', 'a3', ...free]);
  for (const at of [null, undefined, 'zz', 5, '1', 'Jan 1 2027'])
    assert.deepEqual(choose([row({ at })]), free);
  // どの仕様書か分からない確認と、読めない行・欄では、その案件の版を消さない。
  for (const specIds of [undefined, null, 'zz', [null], [3]])
    assert.deepEqual(choose([row({ specIds })]), []);
  for (const broken of [null, 'zz', {}, [null], ['zz'], [[]]]) assert.deepEqual(choose(broken), []);
  // 版を使わない種類は妨げにせず、知らない種類は資料の ID があれば使用中とみなす。
  for (const kind of ['inspectStart', 'inspect', 'approve', 'reject', 'securityConfirm'])
    assert.deepEqual(choose([{ kind, targetId: a.id, at: day(2), name: null }]), every);
  assert.deepEqual(choose([{ kind: 'future', targetId: a.id, at: day(2), name: null }]), free);
  assert.deepEqual(choose([{ targetId: a.id }]), free);
});

test('図の欄が壊れていても保存と起動を止めず、残っている版を消さない', (t) => {
  const { c, home, create, update, old, edit, list } = prepare(t);
  const doc = create('DESIGN', '画面', '0');
  const diagram = edit((p) => editDiagram(p, { action: 'create', kind: 'class', content: 'A' }));
  const row = { kind: 'class', title: '', content: 'X' };
  const broken = [
    {},
    'x',
    3,
    null,
    [null],
    ['x'],
    [row],
    [{ ...row, id: ['a'] }],
    [{ ...row, id: 5 }],
  ];
  for (const [i, value] of broken.entries()) {
    old((p) => {
      p.umlDiagrams = value;
    });
    update(doc.id, { content: 'n' + i });
    openRegistry(null, home);
    assert.equal(list(doc.id).length, i + 2, JSON.stringify(value));
    assert.equal(list(diagram.id).length, 1, JSON.stringify(value));
  }
  old((p) => {
    p.umlDiagrams = [{ ...row, id: diagram.id, title: { toString: 1 } }];
  });
  openRegistry(null, home);
  assert.equal(list(diagram.id).length, 2);
  // 控えの検査も、壊れた欄で止めない。
  old((p) => {
    p.umlDiagrams = [null];
  });
  const db = readProjects(c);
  const versions = transaction(c, (sql) => versionBatch(sql, 0));
  assert.equal(findSecrets(db, [], { versions }).complete, true);
  // 正しく読める一覧からなくなった図だけを、削除とみなす。
  old((p) => {
    p.umlDiagrams = [];
  });
  openRegistry(null, home);
  assert.equal(list(diagram.id).length, 0);
});

test('古い版を消す処理だけが失敗しても、資料の保存と起動を続け、後で消し直す', (t) => {
  const { c, home, create, update, project, list } = prepare(t);
  const doc = create('DESIGN', '甲', '最初');
  raw(c, 'DELETE FROM versions');
  fill(c, doc.id, 200, 20);
  // 2件目で失敗させ、途中まで消した分も戻ることを確かめる。
  raw(
    c,
    "CREATE TRIGGER stop BEFORE UPDATE ON versions WHEN OLD.no=2 BEGIN SELECT RAISE(ABORT,'消せない'); END",
  );
  update(doc.id, { content: '次' });
  assert.equal(project().documents[0].content, '次');
  assert.equal(kept(list(doc.id)).length, 202);
  openRegistry(null, home);
  assert.equal(kept(list(doc.id)).length, 202);
  raw(c, 'DROP TRIGGER stop');
  openRegistry(null, home);
  assert.equal(kept(list(doc.id)).length, 200);
  // 版を足せないときは、これまでどおり保存ごと戻す。
  raw(c, "CREATE TRIGGER stop BEFORE INSERT ON versions BEGIN SELECT RAISE(ABORT,'足せない'); END");
  assert.throws(() => update(doc.id, { content: 'その次' }), /足せない/);
  assert.equal(project().documents[0].content, '次');
});

test('起動時に空き容量が足りなければ、案内して起動を続け、空きが戻れば追いつく', (t) => {
  const { c, home, create, project, list, update } = prepare(t);
  const docs = Array.from({ length: 5 }, (_, i) =>
    create('DESIGN', '資料' + i, 'あ'.repeat(40000)),
  );
  raw(c, 'DROP TABLE versions');
  raw(c, 'VACUUM');
  const notes = [];
  t.mock.method(console, 'error', (text) => notes.push(text));
  // ページ数の上限で、容量不足を再現する。
  const { exec } = DatabaseSync.prototype;
  const limit = (pages) =>
    t.mock.method(DatabaseSync.prototype, 'exec', function (text) {
      exec.call(this, text);
      if (text.startsWith('BEGIN')) this.prepare('PRAGMA max_page_count=' + pages(this)).get();
    });
  const used = (sql) => sql.prepare('PRAGMA page_count').get().page_count;
  const before = project();
  const first = limit((sql) => used(sql) + 3);
  openRegistry(null, home);
  first.mock.restore();
  assert.match(notes.join(), /空き容量が足りない.*過去の版/);
  assert.deepEqual(project(), before);
  // 新しい保存先を作るときの容量不足は、理由を示して止める。
  const other = join(home, '別のホーム');
  mkdirSync(other);
  const second = limit(() => 2);
  assert.throws(() => openRegistry(null, other), /空き容量が足りません/);
  second.mock.restore();
  openRegistry(null, home);
  for (const doc of docs) assert.equal(list(doc.id).length, 1);
  update(docs[0].id, { content: '次' });
  assert.equal(list(docs[0].id).length, 2);
  assert.equal(notes.length, 1);
});

test('版の番号がおかしくても起動と保存は続け、控えで資料を示し、資料の削除で消す', (t) => {
  for (const bad of ['0', '-1', '9007199254740993', '9223372036854775807']) {
    const { c, home, create, update, list, save } = prepare(t);
    const doc = create('DESIGN', '画面', 'A');
    update(doc.id, { content: 'B' });
    raw(c, 'UPDATE versions SET no=' + bad + ' WHERE no=1');
    openRegistry(null, home);
    update(doc.id, { content: 'C' });
    assert.deepEqual(numbers(list(doc.id)), [2, 3], bad);
    const folder = join(home, '控え');
    mkdirSync(folder);
    assert.throws(
      () => backupRegistry(c, folder),
      /資料「画面」の過去の版の番号を正しく読めません.*壊れた過去の版.*控えは作っていません/,
    );
    assert.deepEqual(readdirSync(folder), []);
    save({ action: 'delete', id: doc.id });
    assert.equal(raw(c, 'SELECT COUNT(*) AS n FROM versions')[0].n, 0);
    backupRegistry(c, folder);
  }
});

test('変更案の確認で控えた版は自動で消さず、控えが一部でも壊れていれば案件の版を消さない', (t) => {
  const { c, create, update, edit, list } = prepare(t);
  const a = create('SPEC', '甲', 'a0');
  const b = create('SPEC', '乙', 'b0');
  for (const n of [1, 2]) {
    update(a.id, { content: 'a' + n });
    update(b.id, { content: 'b' + n });
  }
  const materials = { [a.id]: list(a.id)[0].digest };
  const sound = { id: 'INSPECTION-1', materials, materialsDigest: materialsDigest(materials) };
  const choose = (inspections) => {
    const db = readProjects(c);
    db.projects[0].inspections = inspections;
    const { rows } = transaction(c, (sql) =>
      expendable(sql, db, db.projects[0], { versions: 0, bytes: 0 }),
    );
    return rows.map((r) => (r.item === a.id ? 'a' : 'b') + r.no).sort();
  };
  const old = { id: 'INSPECTION-0', targetHash: 'x', items: [] };
  assert.deepEqual(choose(undefined), ['a1', 'a2', 'b1', 'b2']);
  assert.deepEqual(choose([old]), ['a1', 'a2', 'b1', 'b2']);
  assert.deepEqual(choose([old, sound]), ['a2', 'b1', 'b2']);
  for (const broken of [
    null,
    'x',
    { ...sound, materials: {} },
    { ...sound, materials: null },
    { ...sound, materials: { [a.id]: 'zz' } },
    { ...sound, materialsDigest: undefined },
    { id: 'INSPECTION-1', materialsDigest: sound.materialsDigest },
  ])
    assert.deepEqual(choose([old, sound, broken]), [], JSON.stringify(broken));
  for (const broken of [null, 'x', 1, {}]) assert.deepEqual(choose(broken), []);
  // 実際の保存でも、上限を超えたときに残る。
  edit((p) => {
    p.inspections = [sound];
  });
  for (let i = 3; i < versionLimits.versions + 3; i++) update(a.id, { content: 'a' + i });
  const rows = list(a.id);
  assert.ok(rows[0].bytes > 0);
  assert.equal(rows[1].reason, 'limit');
});

// 画面と同じ手順で、表示した行をそのまま渡して操作する。
function screen(t) {
  const made = prepare(t);
  const { c, home } = made;
  const view = (id) => transaction(c, (sql, db) => inspectVersions(sql, db, db.projects[0], id));
  const erase = (id, no, change = {}) => {
    const row = view(id).rows.find((r) => r.no === no);
    return updateProjects(c, (db, sql) =>
      eraseVersion(sql, db, db.projects[0], id, { ...row, ...change }),
    );
  };
  const broken = () => transaction(c, brokenVersions);
  const mend = (row) => updateProjects(c, (db, sql) => mendVersion(sql, db, row));
  let count = 0;
  const backup = () => {
    const folder = join(home, '控え' + count++);
    mkdirSync(folder);
    return backupRegistry(c, folder);
  };
  return { ...made, view, erase, broken, mend, backup };
}

test('過去の版の本文だけを消し、番号・日時・理由を残す。最新の版と、表示と違う版は消さない', (t) => {
  const { create, update, view, erase, body, project } = screen(t);
  const spec = create('SPEC', '受付', '秘密の値');
  update(spec.id, { content: '二' });
  const first = view(spec.id).rows[0];
  assert.equal(first.state, 'kept');
  assert.equal(first.previous, true);
  assert.equal('body' in first, false);
  assert.throws(() => erase(spec.id, 2), /最新の版の本文は消せません/);
  for (const change of [
    { digest: '0'.repeat(64) },
    { uses: [{ name: '別', sure: true }] },
    { no: 9 },
  ])
    assert.throws(() => erase(spec.id, 1, change), /表示した後に過去の版が変わりました/);
  const { revision } = project().specRevisions[spec.id];
  assert.equal(body(spec.id, 1), '秘密の値');

  assert.equal(erase(spec.id, 1), 'erased');
  const { rows, recorded } = view(spec.id);
  assert.equal(recorded, true);
  const [{ erased, reason, state, ...left }] = rows;
  assert.ok(Date.parse(erased));
  assert.deepEqual([reason, state], ['user', 'erased']);
  for (const key of ['no', 'title', 'digest', 'saved', 'name']) assert.equal(left[key], first[key]);
  assert.equal(body(spec.id, 1), null);
  assert.throws(() => erase(spec.id, 1), /変わりました/);
  // 直前の仕様として案件の記録に残る写しも消し、改訂の ID は残す。
  assert.equal(JSON.stringify(project().specRevisions).includes('秘密'), false);
  assert.equal(project().specRevisions[spec.id].revision, revision);
  // 消した本文を、次の保存で作り直さない。
  update(spec.id, { content: '三' });
  assert.deepEqual(kept(view(spec.id).rows), [2, 3]);
});

test('同じ内容の版が残る間は直前の仕様を残し、照合値からは読める版を選ぶ', (t) => {
  const { c, create, update, erase, project } = screen(t);
  const spec = create('SPEC', '受付', '甲');
  for (const content of ['乙', '甲', '丙']) update(spec.id, { content });
  const find = (until) =>
    transaction(c, (sql) => findVersion(sql, project().id, spec.id, textVersion('甲'), until));
  assert.equal(find().no, 3);
  raw(c, "UPDATE versions SET saved='2027-01-01T00:00:00.000Z' WHERE no=1");
  const noon = '2027-01-01T12:00:00.000Z';
  assert.equal(find(noon).no, 1);
  erase(spec.id, 1);
  assert.equal(project().specRevisions[spec.id].content, '甲');
  assert.equal(find(noon).no, 3);
  erase(spec.id, 3);
  assert.equal('content' in project().specRevisions[spec.id], false);
  assert.equal(find().body, null);
});

test('壊れた非機能要件の版にも、基準の版に使ったことを示す', (t) => {
  const { c, create, edit, list, broken } = screen(t);
  const doc = create('DESIGN', '画面', '一');
  edit((p) => {
    p.baselines = [baseline({ id: doc.id, version: list(doc.id)[0].digest })];
  });
  const add = (no, text) =>
    raw(
      c,
      'INSERT INTO versions(project,item,no,title,digest,body) VALUES (?,?,?,?,?,?)',
      ...[readProjects(c).projects[0].id, 'NONFUNCTIONAL', no, '非機能要件'],
      ...[textVersion(text), '壊れた本文'],
    );
  add(1, '非機能');
  add(2, '固定していない文章');
  assert.deepEqual(
    broken().map(({ no, uses }) => [Number(no), uses]),
    [
      [1, [{ name: '基準の版', sure: true }]],
      [2, []],
    ],
  );
});

test('版の使い道を、確かめられたものと分からないものに分けて示す', (t) => {
  const { create, update, edit, view } = screen(t);
  const spec = create('SPEC', '受付', '一');
  const other = create('DESIGN', '画面', '一');
  update(spec.id, { content: '二' });
  const { digest } = view(spec.id).rows[0];
  const uses = (no, id = spec.id) => view(id).rows[no - 1].uses;
  const use = (name, sure = true) => ({ name, sure });
  assert.deepEqual(uses(1), []);
  edit((p, db) => {
    sign(db, p, 'designCheck', other.id, { specIds: [spec.id], versions: { [spec.id]: digest } });
  });
  assert.deepEqual(uses(1), [use('設計書の確認')]);
  assert.deepEqual(uses(2), []);
  assert.deepEqual(uses(1, other.id), [], '同じ本文の別の資料には示さない');
  const item = { id: spec.id, version: digest };
  edit((p) => {
    p.baselines = [baseline(item)];
    p.phaseDecisions = [decision({ [spec.id]: digest })];
    p.changeRequests = [request([{ specId: spec.id, before: digest, after: digest }])];
    const materials = { [spec.id]: digest };
    p.inspections = [{ id: 'INSPECTION-1', materials, materialsDigest: materialsDigest(materials) }];
    p.later = { item: spec.id };
  });
  const all = ['設計書の確認', '変更案の確認', '基準の版', '工程の判定', '変更要求'].map((name) =>
    use(name),
  );
  assert.deepEqual(uses(1), [...all, use('ほかの記録', false)]);
  assert.deepEqual(uses(2), [use('ほかの記録', false)]);
});

test('今の本文が版に残っていなければ知らせ、表がなくても読める', (t) => {
  const { c, create, old, view, broken } = screen(t);
  const doc = create('DESIGN', '画面', 'A');
  old((p) => {
    p.documents[0].content = 'B';
  });
  assert.equal(view(doc.id).recorded, false);
  raw(c, 'DROP TABLE versions');
  assert.deepEqual(view(doc.id), { rows: [], odd: 0, recorded: false });
  assert.deepEqual(broken(), []);
});

test('壊れた版は本文を消すか今の本文で直し、控えを作れるようにする', (t) => {
  const { c, create, update, view, erase, body, backup } = screen(t);
  const doc = create('DESIGN', '画面', 'A');
  update(doc.id, { content: 'B' });
  raw(c, "UPDATE versions SET body='壊れた'");
  assert.throws(backup, /第1版.*壊れた過去の版/);
  const states = view(doc.id).rows.map((r) => r.state);
  assert.deepEqual(states, ['broken', 'broken']);
  assert.equal(erase(doc.id, 1), 'erased');
  assert.equal(view(doc.id).rows[0].reason, 'broken');
  assert.throws(backup, /第2版/);
  assert.equal(erase(doc.id, 2), 'restored');
  assert.equal(body(doc.id, 2), 'B');
  assert.equal(view(doc.id).rows[1].erased, null);
  backup();
});

test('控えの画面から、壊れ方ごとに直し、どの壊れ方でも控えを作れるようにする', (t) => {
  const { c, home, create, update, broken, mend, list, body, project, backup } = screen(t);
  const a = create('DESIGN', '甲', 'a1');
  const b = create('DESIGN', '乙', 'b1');
  for (const n of [2, 3]) {
    update(a.id, { content: 'a' + n });
    update(b.id, { content: 'b' + n });
  }
  const at = (id, no) => " WHERE item='" + id + "' AND no=" + no;
  raw(c, 'UPDATE versions SET no=0' + at(a.id, 2));
  raw(c, "UPDATE versions SET body='x'" + at(a.id, 1));
  raw(c, "UPDATE versions SET digest='x'" + at(a.id, 3));
  raw(c, 'UPDATE versions SET no=-5' + at(b.id, 3));
  raw(c, "UPDATE versions SET body='x'" + at(b.id, 2));
  assert.throws(backup, /壊れた過去の版/);
  const plans = broken().map((r) => r.title + r.no + ' ' + r.plan);
  assert.deepEqual(plans.sort(), [
    '乙-5 remove',
    '乙2 erase',
    '甲0 renumber',
    '甲1 erase',
    '甲3 erase',
  ]);
  const [row] = broken();
  assert.equal(row.projectName, '合成案件');
  for (const change of [
    { no: '8' },
    { digest: 'y' },
    { plan: 'other' },
    { uses: null },
    { position: 99 },
  ])
    assert.throws(() => mend({ ...row, ...change }), /変わりました/);
  for (let i = 0; i < 20 && broken().length; i++) mend(broken()[0]);
  assert.deepEqual(broken(), []);
  for (const doc of [a, b]) {
    const rows = list(doc.id);
    assert.deepEqual(
      numbers(rows),
      rows.map((_, i) => i + 1),
    );
    const now = project().documents.find((d) => d.id === doc.id).content;
    assert.equal(body(doc.id, rows.length), now, '今の本文が最新の版に残る');
  }
  assert.equal(body(a.id, 2), 'a2', '番号を直した版の本文は失わない');
  backup();
  openRegistry(null, home);
  assert.deepEqual(broken(), []);
});

test('最新の版の本文が壊れていれば、控えの画面から今の本文で直す', (t) => {
  const { c, create, broken, mend, body, backup } = screen(t);
  const doc = create('DESIGN', '甲', '今の本文');
  raw(c, "UPDATE versions SET body='x'");
  const [row] = broken();
  assert.equal(row.plan, 'restore');
  mend(row);
  assert.equal(body(doc.id, 1), '今の本文');
  backup();
});

test('番号が上限ちょうどに壊れても、何度でも保存でき、元の番号へ戻す', (t) => {
  for (const no of [1, 2]) {
    const { c, home, create, update, list, body } = screen(t);
    const doc = create('DESIGN', '画面', 'A');
    update(doc.id, { content: 'B' });
    raw(c, 'UPDATE versions SET no=1000000000 WHERE no=' + no);
    for (const content of ['C', 'D', 'E']) update(doc.id, { content });
    openRegistry(null, home);
    const rows = list(doc.id);
    assert.deepEqual(
      numbers(rows),
      rows.map((_, i) => i + 1),
    );
    assert.equal(body(doc.id, no), 'AB'[no - 1]);
    assert.equal(body(doc.id, rows.length), 'E');
  }
});

test('番号が2つ以上壊れても、どの順で直しても元の番号に戻し、中身を入れ替えない', (t) => {
  for (const pick of [(rows) => rows[0], (rows) => rows.at(-1)])
    for (const [second, third] of [
      [0, -1],
      [-1, 0],
      [-1, 1000000000],
    ]) {
      const { c, create, update, broken, mend, list, body, backup } = screen(t);
      const doc = create('DESIGN', '画面', '本文1');
      for (const n of [2, 3, 4]) update(doc.id, { content: '本文' + n });
      raw(c, 'UPDATE versions SET no=' + second + ' WHERE no=2');
      raw(c, 'UPDATE versions SET no=' + third + ' WHERE no=3');
      // 上限ちょうどの番号は、次の保存で直る。
      if (third > 0) update(doc.id, { content: '本文5' });
      else
        assert.deepEqual(
          broken().map((row) => [row.plan, row.to]),
          [
            ['renumber', 2],
            ['renumber', 3],
          ],
        );
      for (let rows = broken(); rows.length; rows = broken()) mend(pick(rows));
      for (const { no } of list(doc.id)) assert.equal(body(doc.id, no), '本文' + Math.min(no, 5));
      assert.deepEqual(numbers(list(doc.id)).slice(0, 4), [1, 2, 3, 4]);
      backup();
    }
});

test('番号を1つに決められない版は、元の番号に直すと言わない', (t) => {
  const { c, create, update, broken, mend, list, body, backup } = screen(t);
  const doc = create('DESIGN', '画面', '本文1');
  for (const n of [2, 3, 4]) update(doc.id, { content: '本文' + n });
  // 空いている番号は2と3だが、残っているのは1つだけ。
  raw(c, 'DELETE FROM versions WHERE no=2');
  raw(c, 'UPDATE versions SET no=0 WHERE no=3');
  const [row] = broken();
  assert.deepEqual([row.plan, row.to], ['remove', undefined]);
  mend(row);
  assert.deepEqual(numbers(list(doc.id)), [1, 4]);
  assert.equal(body(doc.id, 4), '本文4');
  backup();
});

test('壊れた直前の版を消すと、案件の記録に残る写しも消す', (t) => {
  for (const column of ['body', 'digest', 'no'])
    for (const place of ['資料', '控え']) {
      const { c, create, update, view, erase, broken, mend, project, backup } = screen(t);
      const spec = create('SPEC', '受付', '最初');
      for (const content of ['秘密の値', '今']) update(spec.id, { content });
      const { revision } = project().specRevisions[spec.id];
      raw(c, 'UPDATE versions SET ' + column + "='" + (column === 'no' ? 0 : 'x') + "' WHERE no=2");
      if (column === 'no') {
        // 番号も本文も読めなければ、番号を直してから本文を消す。
        raw(c, "UPDATE versions SET body='x' WHERE no=0");
        assert.equal(broken()[0].plan, 'renumber');
        mend(broken()[0]);
      }
      assert.equal(view(spec.id).rows[1].previous, true, '消す前に知らせる');
      assert.equal(broken()[0].previous, true, '消す前に知らせる');
      if (place === '資料') erase(spec.id, 2);
      else mend(broken()[0]);
      assert.deepEqual(
        project().specRevisions[spec.id],
        { projectId: project().id, id: spec.id, revision },
        column + place,
      );
      backup();
    }
});

test('直前でない壊れた版を消しても、直前の仕様の写しは残す', (t) => {
  const { c, create, update, view, erase, project } = screen(t);
  const spec = create('SPEC', '受付', '一');
  for (const content of ['二', '三']) update(spec.id, { content });
  raw(c, "UPDATE versions SET body='x' WHERE no=1");
  assert.equal(view(spec.id).rows[0].previous, undefined);
  erase(spec.id, 1);
  assert.equal(project().specRevisions[spec.id].content, '二');
});

test('資料を削除すると変更案の確認に使った版も消し、確認は要再確認と理由を示す', (t) => {
  const { c, create, update, save, edit, list } = prepare(t);
  const spec = create('SPEC', '仕様', '本文');
  for (const type of ['DESIGN', 'FLOW']) {
    const doc = create(type, '受付', 'A', [spec.id]);
    update(doc.id, { content: '秘密の値' });
    const materials = { [doc.id]: list(doc.id).at(-1).digest };
    const run = { id: 'INSPECTION-1', materials, materialsDigest: materialsDigest(materials) };
    edit((p) => {
      p.inspections = [run];
      // 同じ版を工程の判定も使っていても残さない。
      p.phaseDecisions = [decision(materials)];
    });
    update(doc.id, { content: 'B' });
    save({ action: 'delete', id: doc.id });
    assert.deepEqual(numbers(list(doc.id)), []);
    const [project] = readProjects(c).projects;
    assert.deepEqual(project.inspections, [run], '確認の記録は残す');
    const [row] = materialChange(project, run).materials;
    assert.equal(row.missing, true);
    assert.match(row.label, /読めないか削除された/);
  }
});

test('資料を削除すると、変更案の確認と工程の判定だけが使う版は消え、基準の版が使う版は残る', (t) => {
  const { home, create, update, save, edit, old, list, body, project } = prepare(t);
  const spec = create('SPEC', '仕様', '本文');
  // 後の2件は、以前のアプリで削除し、次の起動で追いつく場合。
  for (const [type, shared, later] of [
    ['DESIGN', false, false],
    ['FLOW', true, false],
    ['DESIGN', true, true],
    ['FLOW', false, true],
  ]) {
    const doc = create(type, '受付', '確認した本文', [spec.id]);
    for (const content of ['判定した本文', '合意した本文', '今の本文']) update(doc.id, { content });
    const [inspected, decided, agreed] = list(doc.id).map((row) => row.digest);
    // shared では、基準の版と同じ版を確認と判定も使う。
    const materials = { [doc.id]: shared ? agreed : inspected };
    const run = { id: 'INSPECTION-1', materials, materialsDigest: materialsDigest(materials) };
    const gate = decision({ [doc.id]: shared ? agreed : decided });
    const base = baseline({ id: doc.id, version: agreed });
    edit((p) => Object.assign(p, { inspections: [run], phaseDecisions: [gate], baselines: [base] }));
    if (later) {
      old((p) => {
        for (const key of ['documents', 'records']) p[key] = p[key].filter((d) => d.id !== doc.id);
        p.links = p.links.filter((link) => link.toId !== doc.id);
      });
      openRegistry(null, home);
    } else save({ action: 'delete', id: doc.id });
    assert.deepEqual(numbers(list(doc.id)), [3], type + shared + later);
    assert.equal(body(doc.id, 3), '合意した本文');
    const { inspections, phaseDecisions, baselines } = project();
    assert.deepEqual([inspections, phaseDecisions, baselines], [[run], [gate], [base]]);
    assert.equal(materialChange(project(), run).materials[0].missing, true);
  }
});

test('変更要求が使う版は自動で消さず、一部でも壊れていれば、その案件の版を1つも消さない', (t) => {
  const { c, create, update, list } = prepare(t);
  const a = create('SPEC', '甲', 'x0');
  const b = create('SPEC', '乙', 'x0');
  for (const n of [1, 2, 3, 4])
    for (const { id } of [a, b]) update(id, { content: 'x' + n });
  const [decided, before, after] = list(a.id).map((row) => row.digest);
  const choose = (value) => {
    const db = readProjects(c);
    db.projects[0].changeRequests = value;
    const { rows } = transaction(c, (sql) =>
      expendable(sql, db, db.projects[0], { versions: 0, bytes: 0 }),
    );
    return rows.map((r) => (r.item === a.id ? 'a' : 'b') + r.no).sort();
  };
  const others = ['b1', 'b2', 'b3', 'b4'];
  const row = request([{ specId: a.id, before, after }], [{ id: a.id, version: decided }]);
  assert.deepEqual(choose(undefined), ['a1', 'a2', 'a3', 'a4', ...others]);
  // 同じ本文の別の資料の版は使わない。採否だけで版を使わない記録は、残す理由にしない。
  assert.deepEqual(choose([row, request([])]), ['a4', ...others]);
  const edit = row.edits[0];
  for (const broken of [
    { ...row, edits: [] },
    { ...row, edits: undefined },
    { ...row, edits: [{ ...edit, before: before.slice(1) }] },
    { ...row, edits: [{ ...edit, after: null }] },
    { ...row, edits: [{ ...edit, specId: b.id }] },
    { ...row, edits: [null] },
    { ...row, history: [] },
    { ...row, history: [{}] },
    { ...row, history: 'x' },
    { ...row, used: undefined },
    null,
    'x',
    [],
  ])
    for (const rows of [[broken], [row, broken]])
      assert.deepEqual(choose(rows), [], JSON.stringify(broken));
  for (const value of [null, 'x', 1, row]) assert.deepEqual(choose(value), []);
});

test('決定事項が控える照合値は、資料の古い版を残す理由にしない', (t) => {
  const { c, create, update, list } = prepare(t);
  const { id } = create('SPEC', '甲', 'x0');
  for (const content of ['x1', 'x2']) update(id, { content });
  const db = readProjects(c);
  const limits = { versions: 0, bytes: 0 };
  const choose = () =>
    transaction(c, (sql) => expendable(sql, db, db.projects[0], limits)).rows.map((row) => row.no);
  const before = choose();
  const links = list(id).map(({ digest: version }) => ({ id, title: '甲', version }));
  for (const decisions of [[{ id: 'DECISION-1', links }], 'x', null]) {
    Object.assign(db.projects[0], { decisions, outline: { purpose: links[0].version } });
    assert.deepEqual(choose(), before);
  }
  assert.ok(before.includes(1));
});

test('資料を削除すると変更要求だけが使う版は消え、基準の版が使う版は残り、変更要求の記録は変えない', (t) => {
  const { home, create, update, save, edit, old, list, project } = prepare(t);
  for (const later of [false, true]) {
    const doc = create('DESIGN', '画面', '一');
    for (const content of ['二', '三', '四']) update(doc.id, { content });
    const [first, second, third] = list(doc.id).map((row) => row.digest);
    const row = request(
      [{ specId: doc.id, before: first, after: second }],
      [{ id: doc.id, version: first }],
    );
    edit((p) => {
      p.changeRequests = later ? [row, { ...row, used: 'x' }] : [row];
      p.baselines = [baseline({ id: doc.id, version: third })];
    });
    const before = project().changeRequests;
    if (later) {
      old((p) => {
        for (const key of ['documents', 'records']) p[key] = p[key].filter((d) => d.id !== doc.id);
      });
      openRegistry(null, home);
    } else save({ action: 'delete', id: doc.id });
    assert.deepEqual(numbers(list(doc.id)), [3]);
    assert.deepEqual(project().changeRequests, before);
  }
});
