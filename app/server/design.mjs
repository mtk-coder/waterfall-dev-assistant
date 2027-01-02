import { randomUUID } from 'node:crypto';
import { digest } from '../core/patch.mjs';
import { generateSpec, registerOnce } from '../services/tasks/materials.mjs';
import { createRequire } from 'node:module';
import {
  eraseVersion,
  findVersion,
  inspectVersions,
  readVersion,
  versionIndex,
} from '../storage/versions.mjs';
import { textVersion } from '../core/version.mjs';
import { fullDifference } from '../services/review/spec-change.mjs';
import { createPlan, editDocument } from '../services/design/catalog.mjs';
import { adoptedRequests, checkLink, impactBase, linkEdit } from '../services/projects/ledger.mjs';
import { readName } from '../services/projects/signoffs.mjs';
import {
  checkOverview,
  confirmSpecs,
  designChecks,
  recordNew,
  specVersion,
} from '../services/design/spec-checks.mjs';

const require = createRequire(import.meta.url);
function select(db, projectId) {
  const project = db.projects.find((p) => p.id === projectId);
  if (!project) throw new Error('プロジェクトが見つかりません。');
  return project;
}

// 正本やタスクの入力に混ぜず、直前の一括反映だけを保存する。
function remember(project, doc, previous, body) {
  const id = doc.id;
  const old = project.draftUndos?.[id];
  if (body.action === 'delete') {
    if (old) delete project.draftUndos[id];
    return;
  }
  if (
    old &&
    (old.id !== id || old.projectId !== project.id || old.hash !== digest(JSON.stringify(previous)))
  )
    throw new Error('反映記録と資料の版が一致しません。');
  if (body.undoRevision !== undefined && body.undoRevision !== (old?.revision ?? null))
    throw new Error('反映記録が変更されました。下書きを控えて再読み込みしてください。');
  if (body.undoCleared === true) {
    if (!old || body.undoRevision !== old.revision || body.draftUndo !== undefined)
      throw new Error('取消対象を確認してください。');
    delete project.draftUndos[id];
    return;
  }
  // 未取得は取消ではない。改題・出典変更なら保存ロック内で照合値を更新する。
  if (body.draftUndo === undefined) {
    if (!old) return;
    if (previous.content !== doc.content)
      throw new Error('反映記録を確認できません。下書きを控えて再読み込みしてください。');
    old.hash = digest(JSON.stringify(doc));
    old.revision = randomUUID();
    return;
  }
  if (old && body.undoRevision !== old.revision) throw new Error('反映記録を再確認してください。');
  const changes = body.draftUndo;
  if (
    !['SPEC', 'DESIGN'].includes(doc.type) ||
    !Array.isArray(changes) ||
    !changes.length ||
    changes.length > 20
  )
    throw new Error('反映記録が不正です。');
  const content = doc.content.replace(/\r\n?/g, '\n');
  let referenced = 0;
  const ranges = changes
    .map((change) => {
      const { start, before, length } = change ?? {};
      let after = change?.after;
      if (!Number.isSafeInteger(start) || start < 0) throw new Error('反映位置が不正です。');
      if (length !== undefined) {
        if (
          after !== undefined ||
          !Number.isSafeInteger(length) ||
          length <= 0 ||
          start + length > content.length
        )
          throw new Error('反映範囲が不正です。');
        referenced += length;
        if (referenced > content.length) throw new Error('反映範囲が重複しています。');
        after = content.slice(start, start + length);
      }
      if (
        ![before, after].every(
          (value) => typeof value === 'string' && value.trim() && value.isWellFormed(),
        )
      )
        throw new Error('反映記録が不正です。');
      return { start, before, after };
    })
    .sort((a, b) => a.start - b.start);
  const conflict = ranges.some(
    ({ start, after }, i) =>
      !content.startsWith(after, start) ||
      (i && ranges[i - 1].start + ranges[i - 1].after.length > start),
  );
  (project.draftUndos ??= {})[id] = {
    projectId: project.id,
    id,
    revision: randomUUID(),
    hash: digest(JSON.stringify(doc)),
    changes: ranges,
    conflict: conflict || body.undoConflict === true,
  };
}

// 資料画面と矛盾の修正で、直前の版・反映記録・作業の生成を同じ手順で保存する。
export function saveDocument(project, body, trace, db) {
  const previous = project.documents?.find((row) => row.id === body.id);
  const before = previous ? designChecks(project).tracked(previous) : [];
  const doc = editDocument(project, body, trace);
  if (body.action === 'delete') {
    if (project.designChecks) delete project.designChecks[doc.id];
  } else if (doc.type === 'DESIGN') recordNew(project, doc, before, body.specVersions, db);
  if (previous?.type === 'SPEC') {
    if (body.action === 'delete') {
      if (project.specRevisions) delete project.specRevisions[doc.id];
    } else if (specVersion(previous) !== specVersion(doc)) {
      (project.specRevisions ??= {})[doc.id] = {
        projectId: project.id,
        id: doc.id,
        revision: randomUUID(),
        content: previous.content,
      };
    }
  }
  remember(project, doc, previous, body);
  return doc.type === 'SPEC' ? generateSpec(project, doc, previous, trace) : doc;
}

const checks = (project, sql) =>
  checkOverview(project, (id, digest, at) =>
    findVersion(sql, project.id, id, digest, typeof at === 'string' ? at : undefined),
  );

// 過去の版を返すのは、画面の操作に答えるときだけ。相談、依頼、MCP には渡さない。
function versioned(project, id, sql) {
  const rows = [...(project.documents ?? []), ...(project.umlDiagrams ?? [])];
  const item = rows.find((row) => row?.id === id);
  if (!item) throw new Error('資料が見つかりません。再読み込みしてください。');
  if (!sql) throw new Error('過去の版は、通常起動でのみ使えます。');
  return item;
}
function showVersion(sql, project, item, no) {
  const row = Number.isSafeInteger(no) && no > 0 && readVersion(sql, project.id, item.id, no);
  if (!row) throw new Error('過去の版が見つかりません。再読み込みしてください。');
  const { title, body, digest } = row;
  if (body === null || typeof item.content !== 'string') return { no, title, body };
  const same = digest === textVersion(item.content);
  return { no, title, body, same, ...fullDifference(body, item.content) };
}
// 画面が表示していた版を添えた保存では、別の画面の変更を知らずに上書きさせない。
function checkSeen(project, { action, id, content, seen }) {
  if (action !== 'update' || content === undefined || seen === undefined) return;
  const now = project.documents?.find((doc) => doc.id === id)?.content;
  if (typeof now !== 'string' || typeof content !== 'string') return;
  if (![seen, textVersion(content)].includes(textVersion(now)))
    throw new Error(
      '表示した後に、別の画面でこの資料の本文が変わりました。上書きしないよう、保存していません。',
    );
}
function get(db, sql, query) {
  const project = select(db, query.get('projectId'));
  const { documents = [], plans = [] } = project;
  const id = query.get('id');
  if (id === null) {
    const view = { documents, plans, designChecks: checks(project, sql), signer: readName(db) };
    const changeRequests = adoptedRequests(project);
    // 表示した本文の版。仕様書の分は designChecks.specs にある。
    const versions = documents.flatMap(({ id, type, content }) =>
      type !== 'SPEC' && typeof content === 'string' ? [[id, textVersion(content)]] : [],
    );
    return {
      ...view,
      ...(versions.length ? { versions: Object.fromEntries(versions) } : {}),
      ...(changeRequests.length ? { changeRequests } : {}),
    };
  }
  if (query.has('versions')) {
    versioned(project, id, sql);
    return inspectVersions(sql, db, project, id);
  }
  if (query.has('version'))
    return showVersion(sql, project, versioned(project, id, sql), Number(query.get('version')));
  const item = [...documents, ...plans].find((entry) => entry.id === id);
  if (!item) throw new Error('資料または計画が見つかりません。');
  if (!query.has('undo')) return item;
  if (project.id !== db.activeProjectId || !['SPEC', 'DESIGN'].includes(item.type))
    throw new Error('取消対象を確認してください。');
  const record = project.draftUndos?.[id];
  if (
    record &&
    (record.id !== id ||
      record.projectId !== project.id ||
      record.hash !== digest(JSON.stringify(item)))
  )
    throw new Error('反映記録と資料の版が一致しません。');
  return { document: item, record, selectionRevision: db.selectionRevision };
}

export function handle({ c, method, url, body, registrationId }, dependencies = {}) {
  if (url.pathname !== '/api/design' || !['GET', 'POST'].includes(method)) return;
  const storage = dependencies.storage ?? require('../storage/projects.mjs');
  if (method === 'GET')
    return storage.readWithVersions(c, (db, sql) => get(db, sql, url.searchParams));
  const trace = dependencies.trace ?? require('../core/trace.mjs');
  return storage.updateProjects(c, (db, sql) => {
    // 画面を開いてから保存ロック取得までに別タブが作業対象を切り替えた場合は書き込まない。
    const expected = url.searchParams.getAll('expectedProjectId');
    if (
      expected.length &&
      (expected.length !== 1 ||
        !expected[0] ||
        expected[0] !== body?.projectId ||
        expected[0] !== db.activeProjectId)
    )
      throw new Error('作業中のプロジェクトが変わりました。再読み込みしてください。');
    const project = select(db, body?.projectId);
    if (body.action === 'plan') return createPlan(project, body, trace);
    if (body.action === 'confirmSpecs') {
      confirmSpecs(project, body, db);
      return { designChecks: checks(project, sql) };
    }
    if (body.action === 'eraseVersion') {
      const { id } = versioned(project, body.id, sql);
      if (body.approved !== true) throw new Error('消す版を確認してください。');
      const result = eraseVersion(sql, db, project, id, body);
      const versions = inspectVersions(sql, db, project, id);
      return { result, ...versions, designChecks: checks(project, sql) };
    }
    // 変更要求は、人が画面で選んだときだけ結び付ける。矛盾の修正や AI の結果の反映では残さない。
    if (body.changeRequest !== undefined) {
      if (body.action !== 'update') throw new Error('変更要求は、仕様書の変更にだけ残せます。');
      const link = checkLink(project, body.changeRequest, body.id);
      const result = saveDocument(project, body, trace, db);
      const row = linkEdit(db, project, link);
      const base = row && impactBase(row, link.specId, versionIndex(sql, project.id));
      return { ...result, changeRequest: row && { id: row.id, number: row.number, base } };
    }
    checkSeen(project, body);
    const save = () => saveDocument(project, body, trace, db);
    return body.type === 'SPEC'
      ? registerOnce(project, 'spec', body, registrationId, save)
      : save();
  });
}
