import { textItem, unsoundBaselines } from '../core/baselines.mjs';
import { requestVersions, savedRequests, unsoundRequests } from '../core/change-requests.mjs';
import { soundMaterials, textVersion, unsoundDecisions } from '../core/version.mjs';

// 資料の過去の本文。案件の記録（登録簿の JSON）とは別の表に置き、普段の読み書きを重くしない。
// 以前のアプリは、この表を無視して同じデータベースを使える。
const schema = `CREATE TABLE IF NOT EXISTS versions(
  project TEXT, item TEXT, no INTEGER,
  title TEXT NOT NULL, digest TEXT NOT NULL,
  saved TEXT,   -- 保存した日時。分からなければ NULL
  name TEXT,    -- 表示名。なければ NULL
  body TEXT,    -- 本文を消した版は NULL
  erased TEXT,  -- 本文を消した日時
  reason TEXT,  -- 消した理由。上限で自動は 'limit'、利用者は 'user'、壊れた本文は 'broken'
  PRIMARY KEY(project, item, no)) STRICT`;
// 本文の変化を見つけて版を残す対象。ほかの ID の行は、この処理では消さない。
const materialId = /^(?:SPEC|DESIGN|FLOW|SEQ|CLASS|UML)-/;
// この数を超えたら、どこからも使われていない古い版の本文を消す。docs/features/versions.md にも書く。
export const versionLimits = { versions: 200, bytes: 50 * 1024 * 1024 };
// 番号は1から1ずつ増やす。この範囲にない番号は壊れた行とみなし、保存や一覧では使わない。
const maxNo = 1000000000;
const validNo = 'no BETWEEN 1 AND ' + maxNo;
const batchBytes = 8 * 1024 * 1024;

const prepared = (sql) =>
  !!sql.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='versions'").get();

const digestForm = /^[0-9a-f]{64}$/;
const digestInText = /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g;
const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const isDigest = (value) => typeof value === 'string' && digestForm.test(value);
const isTime = (value) =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value);

// 照合値を読めればその版だけを、読めなければその資料の版をすべて使用中とする。
function keep(found, item, version) {
  if (isDigest(version)) found.digests.add(version);
  else found.items.add(item);
}
function readChecks(value, found) {
  if (!isRecord(value)) return (found.all = true);
  for (const design of Object.values(value)) {
    if (!isRecord(design?.specs)) return (found.all = true);
    for (const [item, row] of Object.entries(design.specs)) keep(found, item, row?.version);
  }
}
// 観点表の確認。変更案の確認は、関係する資料の版を控える。控えを1件でも読めなければ、どの版が
// 失われたか分からないため、その案件の版をすべて使用中とする。控えのない記録は版を使わない。
function readInspections(value, found) {
  if (!Array.isArray(value)) return (found.all = true);
  for (const row of value) {
    if (!isRecord(row)) return (found.all = true);
    if (!Object.hasOwn(row, 'materials') && !Object.hasOwn(row, 'materialsDigest')) continue;
    if (!soundMaterials(row)) return (found.all = true);
    for (const version of Object.values(row.materials)) found.digests.add(version);
  }
}

// 基準の版。同じ本文の別の資料の版は使わないため、資料の ID と照合値の組で決める。
// 1件でも記録の一部を読めなければ、どの版が失われたか分からないため、その案件の版を
// すべて使用中とする。
function readBaselines(value, found) {
  if (unsoundBaselines(value)) found.all = true;
  for (const row of Array.isArray(value) ? value : []) {
    for (const item of Array.isArray(row?.items) ? row.items : [])
      found.pairs.add(item?.id + ' ' + item?.version);
    for (const [key, text] of Object.entries(isRecord(row?.texts) ? row.texts : {}))
      found.pairs.add(textItem(key) + ' ' + text?.version);
  }
}

// 工程の判定。1件でも資料の版の一覧を読めなければ、どの版が失われたか分からないため、
// その案件の版をすべて使用中とする。
function readDecisions(value, found) {
  if (unsoundDecisions(value)) return (found.all = true);
  for (const { materials } of value)
    for (const version of Object.values(materials)) found.digests.add(version);
}

// 変更要求。採否を決めた時の版と、直す前・直した後の版を、資料の ID と照合値の組で使う。
// 1件でも記録の一部を読めなければ、どの版が失われたか分からないため、その案件の版を
// すべて使用中とする。
function readRequests(value, found) {
  if (unsoundRequests(value)) found.all = true;
  for (const row of savedRequests({ changeRequests: value }))
    for (const [item, version] of requestVersions(row)) found.pairs.add(item + ' ' + version);
}

// 確認・承認の記録のうち、仕様書の版を使うのは設計の確認だけ。
const versionless = new Set(['inspectStart', 'inspect', 'approve', 'reject', 'securityConfirm']);
function readSignoffs(value, found) {
  if (!Array.isArray(value)) return (found.all = true);
  for (const row of value) {
    if (!isRecord(row)) return (found.all = true);
    if (versionless.has(row.kind)) continue;
    if (row.kind !== 'designCheck') {
      found.texts.push(JSON.stringify(row));
      continue;
    }
    const { specIds, versions, at } = row;
    if (!Array.isArray(specIds) || !specIds.every((id) => typeof id === 'string'))
      return (found.all = true);
    if (Object.hasOwn(row, 'versions')) {
      const known = isRecord(versions) ? versions : {};
      for (const id of new Set([...specIds, ...Object.keys(known)])) keep(found, id, known[id]);
      continue;
    }
    // 照合値を残していない以前の記録。確認した版は、その時までに保存したもののどれか。
    for (const id of specIds)
      if (!isTime(at)) found.items.add(id);
      else if (!(found.until.get(id) >= at)) found.until.set(id, at);
  }
}

// 案件の欄ごとに、資料の過去の版を使うなら参照の読み方を、使わないなら null を決める。
// 欄を足すときは、ここへも足す。版を決めずに資料だけを書く記録には、専用の読み方を作る。
// ここにない欄は、後のアプリが足した記録かもしれないため、使っているとみなして調べる。
export const projectFields = {
  baselines: readBaselines,
  phaseDecisions: readDecisions,
  changeRequests: readRequests,
  designChecks: readChecks,
  signoffs: readSignoffs,
  inspections: readInspections,
  ...Object.fromEntries(
    (
      'id name directory language framework defaults records links documents umlDiagrams plans tasks ' +
      'aiRules aiResults registrations conflictFixes checklists testCases security ' +
      'toolSettings nonfunctional specRevisions draftUndos impacts localBranchLinks branchPlans ' +
      'githubIssueProgress retiredIds retiredChecklistIds traceLinks ' +
      'requirements requirementLinks requiredMaterials decisions outline'
    )
      .split(' ')
      .map((name) => [name, null]),
  ),
};
// 資料の ID と照合値の組で決める記録。照合値が同じだけの、別の資料の版は残さない。
const paired = new Set([readBaselines, readRequests]);
const registryFields = new Set(
  'version root activeProjectId selectionRevision projects displayName'.split(' '),
);

// 版が使われているかを答える関数を返す。分からないときは「使われている」とする。
// 知らない欄は、そこに ID がある資料の版をすべて使用中とみなす。
function usage(db, project) {
  const found = {
    all: false,
    digests: new Set(),
    pairs: new Set(),
    items: new Set(),
    until: new Map(),
    texts: [],
  };
  function collect(value, unknown) {
    const text = JSON.stringify(value) ?? '';
    for (const [digest] of text.matchAll(digestInText)) found.digests.add(digest);
    if (unknown) found.texts.push(text);
  }
  for (const [key, value] of Object.entries(project)) {
    const read = Object.hasOwn(projectFields, key) ? projectFields[key] : undefined;
    if (read === null || value === undefined) continue;
    if (!paired.has(read)) collect(value, !read);
    read?.(value, found);
  }
  for (const [key, value] of Object.entries(db)) if (!registryFields.has(key)) collect(value, true);
  const before = (item, saved) =>
    found.until.has(item) && !(isTime(saved) && saved > found.until.get(item));
  const used = ({ item, digest, saved }) =>
    found.all ||
    used.sure({ item, digest }) ||
    found.items.has(item) ||
    before(item, saved) ||
    found.texts.some((text) => text.includes(item));
  // 照合値で確かめられた使用か。違えば、記録を読めないため使用中とみなしているだけ。
  used.sure = ({ item, digest }) =>
    found.digests.has(digest) || found.pairs.has(item + ' ' + digest);
  return used;
}

// 画面に示す、版を使う記録の種類。最後は、その記録が使う資料の種類。
const purposes = [
  ['設計書の確認', ['designChecks', 'signoffs'], /^SPEC-/],
  ['変更案の確認', ['inspections'], /^/],
  ['基準の版', ['baselines'], /^/],
  ['工程の判定', ['phaseDecisions'], /^/],
  ['変更要求', ['changeRequests'], /^/],
];
function usesOf(db, project) {
  const part = (test) => Object.fromEntries(Object.entries(project).filter(([key]) => test(key)));
  const groups = purposes.map(([name, keys, items]) => ({
    name,
    items,
    used: usage(
      {},
      part((key) => keys.includes(key)),
    ),
  }));
  groups.push({
    name: 'ほかの記録',
    items: /^/,
    used: usage(
      db,
      part((key) => !Object.hasOwn(projectFields, key)),
    ),
  });
  return (row) =>
    groups
      .filter(({ items, used }) => items.test(row.item) && used(row))
      .map(({ name, used }) => ({ name, sure: used.sure(row) }));
}

// 保存の前後で比べる本文。revised は、以前のアプリも残していた直前の仕様。
// 図の欄は登録簿の検査の対象外で、壊れた値もここへ届く。読めない行は版の対象から外す。
function materials(project) {
  const rows = new Map();
  const whole = {};
  for (const field of ['documents', 'umlDiagrams']) {
    const list = Array.isArray(project[field]) ? project[field] : [];
    const readable = list.filter((row) => typeof row?.id === 'string');
    whole[field] = Array.isArray(project[field]) && readable.length === list.length;
    for (const { id, title, content } of readable) {
      const old = project.specRevisions?.[id];
      const revised =
        old?.projectId === project.id && old.id === id && typeof old.content === 'string'
          ? old.content
          : null;
      // 本文が読めない資料も、削除した資料と区別するために残す。
      const text = typeof content === 'string' ? content : null;
      rows.set(id, { title: typeof title === 'string' ? title : '', content: text, revised });
    }
  }
  // 欄を最後まで読めたときだけ、一覧にない資料を削除されたとみなす。
  const removed = (id) =>
    materialId.test(id) &&
    !rows.has(id) &&
    whole[id.startsWith('UML-') ? 'umlDiagrams' : 'documents'];
  return { rows, removed };
}
export const snapshot = (db) => new Map(db.projects.map((p) => [p.id, materials(p)]));

// 過去の版の片付けと追いつきは、失敗しても後でやり直せる。その分だけを戻して続ける。
// SQLite が全体を取り消していれば ROLLBACK TO も失敗し、呼び出し元の保存ごと戻る。
function attempt(sql, fn) {
  sql.exec('SAVEPOINT attempt');
  try {
    fn();
  } catch {
    sql.exec('ROLLBACK TO attempt');
  }
  sql.exec('RELEASE attempt');
}

function writer(sql) {
  const last = sql.prepare(
    'SELECT rowid AS position,no,digest FROM versions WHERE project=? AND item=? AND ' +
      validNo +
      ' ORDER BY no DESC LIMIT 1',
  );
  const insert = sql.prepare(
    'INSERT INTO versions(project,item,no,title,digest,saved,name,body) VALUES (?,?,?,?,?,?,?,?)',
  );
  const order = sql.prepare(
    'SELECT rowid AS position,CASE WHEN ' +
      validNo +
      ' AND no<>' +
      maxNo +
      ' THEN no END AS no FROM versions WHERE project=? AND item=? ORDER BY rowid',
  );
  const move = sql.prepare('UPDATE versions SET no=? WHERE rowid=?');
  // 版は番号の順に欠番なしで足すため、行の並びから壊れた番号の元の値が分かる。前後の番号の間に
  // ちょうど収まらなければ、決められないので null を返す。end は、後ろに番号の正しい版がないこと。
  function original(project, item, position) {
    const rows = order.all(project, item);
    let before = 0,
      lost = [];
    for (const row of rows) {
      if (row.no === null) {
        lost.push(row.position);
        continue;
      }
      if (lost.includes(position)) {
        const fits = row.no - before - 1 === lost.length;
        return fits ? { no: before + 1 + lost.indexOf(position), end: false } : null;
      }
      before = row.no;
      lost = [];
    }
    const no = before + 1 + lost.indexOf(position);
    return rows.some((row) => row.no === no) ? null : { no, end: true };
  }
  // 上限に届くのは壊れた番号だけ。元の番号へ直し、決められなければ読めない番号にして保存を続ける。
  function newest(project, item) {
    const row = last.get(project, item);
    if (row?.no !== maxNo) return row;
    move.run(original(project, item, row.position)?.no ?? -maxNo - row.position, row.position);
    return last.get(project, item);
  }
  function append(project, item, title, content, saved = null, name = null) {
    const no = (newest(project, item)?.no ?? 0) + 1;
    insert.run(project, item, no, title, textVersion(content), saved, name, content);
  }
  // 今の版と同じ内容なら増やさない。元の内容に戻した場合は、新しい番号で残す。
  function add(project, item, title, content, saved, name) {
    if (newest(project, item)?.digest !== textVersion(content))
      append(project, item, title, content, saved, name);
  }
  // 記録していない変更に追いつく。いつ誰が保存したか分からないため、日時と名前は残さない。
  function follow(project, item, { title, content, revised }) {
    if (content === null) return;
    const latest = newest(project, item);
    const current = textVersion(content);
    if (latest?.digest === current) return;
    if (revised !== null && textVersion(revised) !== current) add(project, item, title, revised);
    add(project, item, title, content);
  }
  return { add, append, follow, original, last };
}

// 利用者が削除した資料の版を消す。設計書と変更案の確認、工程の判定、変更要求に使った版も、画面で
// 確かめた上での削除なので残さない。判定の記録と照合値は残り、「判定後に変更あり」に削除を示す。
// 変更要求の記録も残り、版が残っていないことを示す。確認の記録も残り、
// 設計書の「これまでの確認」には「削除した仕様書」、変更案の確認には「要再確認」と出る。
function removeUnused(sql, db, project, item) {
  const rest = {
    ...project,
    designChecks: undefined,
    inspections: undefined,
    phaseDecisions: undefined,
    changeRequests: undefined,
  };
  if (Array.isArray(rest.signoffs))
    rest.signoffs = rest.signoffs.filter((row) => row?.kind !== 'designCheck');
  const used = usage(db, rest);
  // 番号が壊れた行も残さないよう、行の位置で指定する。
  const remove = sql.prepare('DELETE FROM versions WHERE rowid=?');
  const rows = sql
    .prepare('SELECT rowid AS position,digest,saved FROM versions WHERE project=? AND item=?')
    .all(project.id, item);
  for (const { position, digest, saved } of rows)
    if (!used({ item, digest, saved })) remove.run(position);
}

// 上限を超えた分の本文を消す。番号、保存した日時、照合値は残し、消した日時と理由を加える。
function trim(sql, db, project, now) {
  const erase = sql.prepare(
    "UPDATE versions SET body=NULL,erased=?,reason='limit' WHERE project=? AND item=? AND no=?",
  );
  for (const { item, no } of expendable(sql, db, project).rows)
    erase.run(now, project.id, item, no);
}

// 登録簿の保存と同じトランザクションで呼ぶ。before は変更前の snapshot。
export function record(sql, before, db) {
  sql.exec(schema);
  const { add, follow } = writer(sql);
  const name = (typeof db.displayName === 'string' && db.displayName.trim()) || null;
  const saved = new Date().toISOString();
  const after = snapshot(db);
  for (const id of before.keys())
    if (!after.has(id)) sql.prepare('DELETE FROM versions WHERE project=?').run(id);
  for (const project of db.projects) {
    const old = before.get(project.id)?.rows ?? new Map();
    const { rows: now, removed } = after.get(project.id);
    let changed = false;
    for (const item of old.keys()) if (removed(item)) removeUnused(sql, db, project, item);
    for (const [item, row] of now) {
      const previous = old.get(item);
      if (row.content === null || previous?.content === row.content) continue;
      if (previous) follow(project.id, item, previous);
      add(project.id, item, row.title, row.content, saved, name);
      changed = true;
    }
    if (changed) attempt(sql, () => trim(sql, db, project, saved));
  }
}

// 基準の版が使う本文を、後から読めるように残す。登録簿の保存と同じトランザクションで呼ぶ。
// 今の本文の版がないか、消されているか、壊れていれば、新しい番号で足す。
// texts は資料以外の記録を文章にしたもの。この処理のほかでは、自動で消さない。
export function keepVersions(sql, project, ids, texts) {
  sql.exec(schema);
  const { append, follow } = writer(sql);
  const { rows } = materials(project);
  function keep(item, title, content, ...signed) {
    const found = findVersion(sql, project.id, item, textVersion(content));
    if (typeof found?.body !== 'string') append(project.id, item, title, content, ...signed);
  }
  for (const item of ids) {
    const row = rows.get(item);
    follow(project.id, item, row);
    keep(item, row.title, row.content);
  }
  for (const { item, title, content, at, name } of texts) keep(item, title, content, at, name);
}

// 工程を判定した時の根拠の全文を、判定の ID で残す。登録簿の保存と同じトランザクションで呼ぶ。
// 判定が使う版を後から読めるよう、以前のアプリで変えた資料があれば先に版を足す。
export function keepEvidence(sql, project, { id, title, body, at, name }) {
  sql.exec(schema);
  const { add, follow } = writer(sql);
  for (const [item, row] of materials(project).rows) follow(project.id, item, row);
  add(project.id, id, title, body, at, name);
}

// 起動時に表を用意し、版がない資料と、以前のアプリで変えたり消したりした資料に合わせる。
export function catchUp(sql, db) {
  sql.exec(schema);
  const { follow } = writer(sql);
  const projects = new Map(db.projects.map((p) => [p.id, p]));
  const current = snapshot(db);
  attempt(sql, () => {
    for (const { project, item } of sql
      .prepare('SELECT DISTINCT project,item FROM versions')
      .all()) {
      if (!projects.has(project)) sql.prepare('DELETE FROM versions WHERE project=?').run(project);
      else if (current.get(project).removed(item))
        removeUnused(sql, db, projects.get(project), item);
    }
  });
  for (const [project, { rows }] of current)
    for (const [item, row] of rows) follow(project, item, row);
  const now = new Date().toISOString();
  for (const project of db.projects) attempt(sql, () => trim(sql, db, project, now));
}

// Node 22 の SQLite は、文字列を NUL 文字で打ち切って読む。本文はバイト列で読み、元の文字へ戻す。
const bodyBytes = 'CAST(body AS BLOB) AS body';
const text = (row) => ({
  ...row,
  body: row.body && Buffer.from(row.body.buffer, row.body.byteOffset, row.body.length).toString(),
});

export class VersionError extends Error {}
function checked({ title, no, digest, body }) {
  if (body !== null && textVersion(body) !== digest)
    throw new VersionError('資料「' + title + '」の第' + no + '版の本文を正しく読めません。');
}
// 控えを作ったときに、全版の番号と本文を照合し、件数を返す。本文を消した版は番号だけを調べる。
// 起動と保存は止めない。過去の版が壊れていても、今の資料は使えるため。
export function verifyVersions(sql) {
  if (!prepared(sql)) return 0;
  const odd = sql
    .prepare(
      'SELECT title FROM versions WHERE project IS NULL OR item IS NULL OR (' +
        validNo +
        ') IS NOT TRUE LIMIT 1',
    )
    .get();
  if (odd) throw new VersionError('資料「' + odd.title + '」の過去の版の番号を正しく読めません。');
  const { n } = sql.prepare('SELECT COUNT(*) AS n FROM versions').get();
  if (n)
    for (const row of sql
      .prepare('SELECT title,no,digest,' + bodyBytes + ' FROM versions')
      .iterate())
      checked(text(row));
  return n;
}

export function listVersions(sql, project, item) {
  return sql
    .prepare(
      'SELECT no,title,digest,saved,name,erased,reason,COALESCE(octet_length(body),0) AS bytes FROM versions WHERE project=? AND item=? AND ' +
        validNo +
        ' ORDER BY no',
    )
    .all(project, item);
}
// 版がなければ undefined。本文を消した版は body が null。
export function readVersion(sql, project, item, no) {
  const row = sql
    .prepare(
      'SELECT no,title,digest,saved,name,erased,reason,' +
        bodyBytes +
        ' FROM versions WHERE project=? AND item=? AND no=?',
    )
    .get(project, item, no);
  if (!row) return;
  const version = text(row);
  checked(version);
  return version;
}

// 認証情報の検査で少しずつ読む。1回の読み取りを短くし、ほかの保存を長く待たせない。
export function versionBatch(sql, after, limit = batchBytes) {
  const rows = [];
  if (!prepared(sql)) return rows;
  const query = sql.prepare(
    'SELECT rowid AS position,project,item,title,name,digest,' +
      bodyBytes +
      ' FROM versions WHERE rowid>? ORDER BY rowid',
  );
  let size = 0;
  for (const row of query.iterate(after)) {
    rows.push(text(row));
    size += row.body?.length ?? 0;
    if (size >= limit) break;
  }
  return rows;
}

// 上限を超えた分として消せる版を、古い順に選ぶ。本文を消した版と、資料以外の記録は数えない。
// 使用中の版と各資料の最新版は選ばないため、選んだ後も上限を超えていることがある。
export function expendable(sql, db, project, { versions, bytes: limit } = versionLimits) {
  const all = sql
    .prepare(
      'SELECT item,no,digest,saved,octet_length(body) AS bytes FROM versions WHERE project=? AND body IS NOT NULL AND ' +
        validNo +
        ' ORDER BY rowid',
    )
    .all(project.id)
    .filter((row) => materialId.test(row.item));
  const counts = new Map(),
    latest = new Map();
  let total = 0;
  for (const { item, no, bytes } of all) {
    counts.set(item, (counts.get(item) ?? 0) + 1);
    latest.set(item, Math.max(latest.get(item) ?? 0, no));
    total += bytes;
  }
  const rows = [];
  const over = total > limit || [...counts.values()].some((n) => n > versions);
  if (over) {
    const used = usage(db, project);
    let free = all.filter((row) => row.no !== latest.get(row.item) && !used(row));
    let left = total;
    const choose = (excess) => {
      free = free.filter((row) => {
        if (!excess(row)) return true;
        counts.set(row.item, counts.get(row.item) - 1);
        left -= row.bytes;
        rows.push({ item: row.item, no: row.no, bytes: row.bytes });
        return false;
      });
    };
    choose((row) => counts.get(row.item) > versions);
    choose(() => left > limit);
  }
  return { count: all.length, bytes: total, rows };
}

const intact = ({ digest, body }) => textVersion(body) === digest;
const stateOf = (row) => (row.body === null ? 'erased' : intact(row) ? 'kept' : 'broken');
const contentOf = (project, item) => (project && materials(project).rows.get(item)) ?? null;
const previousOf = (project, item) => {
  const revised = contentOf(project, item)?.revised;
  return typeof revised === 'string' ? textVersion(revised) : null;
};
// 仕様書の直前の本文は案件の記録にも写しがある。その写しも一緒に消す版かを答える。
// 本文の残る同じ内容の版がほかにあれば消さない。照合値まで壊れた版は、並びで直前の版と見分ける。
const holdsCopy = (rows, row, previous) =>
  previous !== null &&
  row.state !== 'erased' &&
  !rows.some((r) => r.no !== row.no && r.state === 'kept' && r.digest === previous) &&
  (row.digest === previous || (row.state === 'broken' && row.no === rows.at(-2)?.no));

// 1つの資料の版を古い順に返す。本文は返さず、残っているか、読めるか、何に使ったかを示す。
export function inspectVersions(sql, db, project, item) {
  const content = contentOf(project, item)?.content ?? null;
  const rows = [];
  let odd = 0;
  if (prepared(sql)) {
    const uses = usesOf(db, project);
    const query = sql.prepare(
      'SELECT no,title,digest,saved,name,erased,reason,' +
        bodyBytes +
        ' FROM versions WHERE project=? AND item=? AND ' +
        validNo +
        ' ORDER BY no',
    );
    for (const raw of query.iterate(project.id, item)) {
      const { body, ...row } = text(raw);
      const state = stateOf({ ...row, body });
      rows.push({ ...row, state, uses: uses({ ...row, item }) });
    }
    odd = sql
      .prepare(
        'SELECT COUNT(*) AS n FROM versions WHERE project=? AND item=? AND (' +
          validNo +
          ') IS NOT TRUE',
      )
      .get(project.id, item).n;
  }
  const previous = previousOf(project, item);
  for (const row of rows) if (holdsCopy(rows, row, previous)) row.previous = true;
  // 空き不足などで今の本文を版に足せていなければ、recorded を false にして画面で知らせる。
  const recorded = content === null || rows.at(-1)?.digest === textVersion(content);
  return { rows, odd, recorded };
}

// 照合値から版を探す。同じ内容の版が複数あれば、本文が読め、until までに保存した新しいものを選ぶ。
export function findVersion(sql, project, item, digest, until = '9') {
  if (!sql || !prepared(sql)) return;
  const rows = sql
    .prepare(
      'SELECT no,title,digest,saved,name,erased,reason FROM versions WHERE project=? AND item=? AND digest=? AND ' +
        validNo +
        " ORDER BY COALESCE(saved,'')>?,no DESC",
    )
    .all(project, item, digest, until);
  const body = sql.prepare(
    'SELECT ' + bodyBytes + ' FROM versions WHERE project=? AND item=? AND no=?',
  );
  for (const row of rows) {
    const found = text({ ...row, ...body.get(project, item, row.no) });
    if (stateOf(found) === 'kept') return found;
  }
  return rows[0] && { ...rows[0], body: null };
}

// 案件の版を本文なしで一度に読み、照合値から探す関数を返す。多くの版を並べる画面で使う。
// 選び方は findVersion と同じ。本文が壊れているかは、開くまで調べない。
export function versionIndex(sql, project) {
  const index = new Map();
  const key = (item, digest) => item + ' ' + digest;
  if (sql && prepared(sql))
    for (const row of sql
      .prepare(
        'SELECT item,no,digest,saved,body IS NOT NULL AS kept FROM versions WHERE project=? AND ' +
          validNo +
          ' ORDER BY no DESC',
      )
      .iterate(project)) {
      const rows = index.get(key(row.item, row.digest));
      if (rows) rows.push(row);
      else index.set(key(row.item, row.digest), [row]);
    }
  const shown = (row) => row && { no: row.no, kept: !!row.kept };
  const find = (item, digest, until = '9') => {
    const all = index.get(key(item, digest)) ?? [];
    const kept = all.filter((row) => row.kept);
    const rows = kept.length ? kept : all;
    return shown(rows.find((row) => !((row.saved ?? '') > until)) ?? rows[0]);
  };
  // no より後に、初めてこの内容になった版。同じ内容に何度も戻した資料でも取り違えない。
  find.next = (item, digest, no) =>
    shown((index.get(key(item, digest)) ?? []).findLast((row) => row.no > no));
  return find;
}

const changed =
  '表示した後に過去の版が変わりました。最新の一覧を確かめてから、やり直してください。';
const sameUses = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 改訂の ID は、修正タスクの重複を防ぐため残す。
const dropCopy = (project, item) => delete project.specRevisions[item].content;
// 本文だけを消す。番号、日時、名前、照合値は残す。最新の版は、今の資料と同じ本文なので消さない。
// 壊れた最新の版は、今の資料の本文で直す。
// 削除した資料と、資料以外の記録を文章にしたものには今の本文がないため、最新の版も消せる。
export function eraseVersion(sql, db, project, item, { no, digest, uses }) {
  const current = contentOf(project, item);
  if (!prepared(sql)) throw new VersionError(changed);
  if (current) writer(sql).follow(project.id, item, current);
  const { rows } = inspectVersions(sql, db, project, item);
  const row = rows.find((r) => r.no === no && r.digest === digest);
  // 確かめている間に確認や合意に使われた版を、知らせずに消さない。
  if (!row || row.state === 'erased' || !sameUses(row.uses, uses)) throw new VersionError(changed);
  const set = (...values) =>
    sql
      .prepare('UPDATE versions SET body=?,erased=?,reason=? WHERE project=? AND item=? AND no=?')
      .run(...values, project.id, item, no);
  const broken = row.state === 'broken';
  if (current && row === rows.at(-1)) {
    if (!broken || current.content === null)
      throw new VersionError(
        '最新の版の本文は消せません。先に資料の本文を直して保存してください。',
      );
    set(current.content, null, null);
    return 'restored';
  }
  set(null, new Date().toISOString(), broken ? 'broken' : 'user');
  if (row.previous) dropCopy(project, item);
  return 'erased';
}

// 控えを作れない原因になる版と、直し方。plan は restore（今の本文で直す）、erase（本文を消す）、
// renumber（元の番号 to に直す）、remove（番号を読めず、元の番号も分からないため行ごと消す）。
// previous は、消すと仕様変更の影響で直前の版と比べられなくなる版。
export function brokenVersions(sql, db) {
  if (!prepared(sql)) return [];
  const projects = new Map(db.projects.map((p) => [p.id, p]));
  const { original, last } = writer(sql);
  const query = sql.prepare(
    'SELECT rowid AS position,project,item,CAST(no AS TEXT) AS no,(' +
      validNo +
      ') IS TRUE AS numbered,title,digest,saved,' +
      bodyBytes +
      ' FROM versions ORDER BY rowid',
  );
  const found = [];
  for (const raw of query.iterate()) {
    const { body, numbered, ...row } = text(raw);
    const odd = !numbered;
    const broken = stateOf({ ...row, body }) === 'broken';
    if (odd || broken) found.push({ ...row, odd, broken });
  }
  const lists = new Map();
  function listOf(project, item) {
    const key = JSON.stringify([project.id, item]);
    if (!lists.has(key)) lists.set(key, inspectVersions(sql, db, project, item).rows);
    return lists.get(key);
  }
  return found.map(({ broken, ...row }) => {
    const project = projects.get(row.project);
    const latest = project && last.get(row.project, row.item);
    const content = contentOf(project, row.item)?.content ?? null;
    const extra = {};
    let plan = 'erase';
    if (row.odd) {
      // 最後の版を番号だけ直すと、古い本文が最新の版に見えることがある。今の本文は別の版に残す。
      const place = project && original(row.project, row.item, row.position);
      plan = place && !place.end ? 'renumber' : 'remove';
      if (plan === 'renumber') extra.to = place.no;
    } else if (latest && String(latest.no) === row.no && content !== null)
      plan = textVersion(content) === row.digest ? 'restore' : 'erase';
    const previous = previousOf(project, row.item);
    if (previous !== null && ['erase', 'remove'].includes(plan)) {
      const no = row.odd ? null : Number(row.no);
      const state = broken ? 'broken' : 'kept';
      if (holdsCopy(listOf(project, row.item), { no, digest: row.digest, state }, previous))
        extra.previous = true;
    }
    const uses = project ? usesOf(db, project)(row) : [];
    return { ...row, projectName: project?.name ?? null, plan, uses, ...extra };
  });
}
export function mendVersion(sql, db, { position, no, digest, plan, uses, to, previous }) {
  const row = brokenVersions(sql, db).find((r) => r.position === position);
  if (
    !row ||
    row.no !== no ||
    row.digest !== digest ||
    row.plan !== plan ||
    row.to !== to ||
    row.previous !== previous ||
    !sameUses(row.uses, uses)
  )
    throw new VersionError(changed);
  const project = db.projects.find((p) => p.id === row.project);
  const current = contentOf(project, row.item);
  const { follow } = writer(sql);
  // 最新の版が壊れていても、今の本文は正しい番号の版に残す。
  if (current) follow(row.project, row.item, current);
  const run = (query, ...values) => sql.prepare(query + ' WHERE rowid=?').run(...values, position);
  if (plan === 'remove') run('DELETE FROM versions');
  else if (plan === 'renumber') run('UPDATE versions SET no=?', to);
  else if (plan === 'restore')
    run('UPDATE versions SET body=?,erased=NULL,reason=NULL', current.content);
  else run("UPDATE versions SET body=NULL,erased=?,reason='broken'", new Date().toISOString());
  if (previous) dropCopy(project, row.item);
  return plan;
}
