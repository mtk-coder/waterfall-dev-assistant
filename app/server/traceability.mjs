import { readProjects, updateProjects } from '../storage/projects.mjs';
import { digest } from '../core/patch.mjs';
import { readName } from '../services/projects/signoffs.mjs';
import { matrix, columns } from '../services/review/traceability.mjs';
import { designChecks, recordNew } from '../services/design/spec-checks.mjs';
import {
  editRequirementLink,
  requirementDetail,
  requirementOverview,
} from '../services/review/requirement-trace.mjs';

function check(ok) {
  if (!ok) throw Error('案件・計画・対応が変更されたか、対象が不正です。再読込してください。');
}
// 要件ごとの表。結び付けは人が画面で行い、MCP と AI の結果の反映には、この操作を足さない。
function requirements({ c, method, url, body }) {
  const write = method === 'POST';
  const input = write ? (body ?? {}) : Object.fromEntries(url.searchParams);
  const { projectId, planId = '', requirementId } = input;
  check(typeof projectId === 'string' && typeof planId === 'string' && !(write && url.search));
  function access(db) {
    const project = db.projects.find((p) => p.id === projectId && p.id === db.activeProjectId);
    if (!project || (c.sqlite && c.root && project.directory !== c.root))
      throw Error('作業中のプロジェクトが変わりました。再読み込みしてください。');
    if (write) editRequirementLink(db, project, planId, input);
    if (requirementId === undefined) return { projectId, ...requirementOverview(project, planId) };
    return {
      projectId,
      signer: readName(db),
      detail: requirementDetail(project, planId, requirementId),
      // 結び付けると、どの要件にも結び付かないタスクの件数も変わる。
      ...(write && { overview: requirementOverview(project, planId) }),
    };
  }
  return write ? updateProjects(c, access) : access(readProjects(c));
}
export function handle(args) {
  const { c, method, url, body } = args;
  if (url.pathname === '/api/traceability/requirements' && ['GET', 'POST'].includes(method))
    return requirements(args);
  if (url.pathname !== '/api/traceability') return;
  const write = method === 'POST';
  const query = Object.fromEntries(url.searchParams);
  check(
    write
      ? !url.search
      : [...url.searchParams].length === Object.keys(query).length &&
          Object.keys(query).every((k) => ['projectId', 'planId', 'selectionRevision'].includes(k)),
  );
  const { projectId, planId = '', selectionRevision } = write ? (body ?? {}) : query;
  check(typeof projectId === 'string' && typeof planId === 'string');
  if (write)
    check(
      Object.keys(body).every((k) =>
        [
          'projectId',
          'planId',
          'selectionRevision',
          'version',
          'action',
          'specId',
          'column',
          'targetId',
        ].includes(k),
      ),
    );
  function access(db) {
    const project = db.projects.find((p) => p.id === projectId && p.id === db.activeProjectId);
    check(project && (!c.sqlite || !c.root || project.directory === c.root));
    check(
      write
        ? db.selectionRevision === selectionRevision
        : selectionRevision === undefined || String(db.selectionRevision) === selectionRevision,
    );
    function view() {
      const data = matrix(project, planId);
      const version = digest(
        JSON.stringify([projectId, db.selectionRevision, project.traceRevision ?? 0, data]),
      );
      return { ...data, projectId, selectionRevision: db.selectionRevision, version, columns };
    }
    const data = view();
    if (!write) return data;
    const { action, column, specId, targetId, version } = body;
    check(
      version === data.version &&
        ['add', 'remove'].includes(action) &&
        Object.hasOwn(columns, column),
    );
    const row = data.rows.find((r) => r.id === specId);
    const target = data.targets.find((t) => t.id === targetId && t.column === column);
    check(
      row &&
        target &&
        (!target.planId ||
          data.plans.some((p) => p.id === target.planId && p.specIds?.includes(specId))),
    );
    const item = row.cells[column].items.find((i) => i.id === targetId);
    if (action === 'add') {
      check(!item);
      // 表の版を照合済みのため、対応付けた仕様の本文は利用者に見えていた版と同じ。
      const { documents, versions, tracked } = designChecks(project);
      const design = documents.find((d) => d.id === targetId && d.type === 'DESIGN');
      const before = design ? tracked(design) : [];
      (project.traceLinks ??= []).push({ specId, column, targetId, planId: target.planId });
      if (design) recordNew(project, design, before, Object.fromEntries(versions), db);
    } else {
      check(item?.manual);
      project.traceLinks = project.traceLinks.filter(
        (l) =>
          !(
            l.specId === specId &&
            l.column === column &&
            l.targetId === targetId &&
            l.planId === target.planId
          ),
      );
    }
    project.traceRevision = (project.traceRevision ?? 0) + 1;
    return view();
  }
  return write ? updateProjects(c, access) : access(readProjects(c));
}
