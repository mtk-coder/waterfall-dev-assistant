import {
  createRequest,
  decideRequest,
  eraseReason,
  overview,
  reopenRequest,
  updateRequest,
} from '../services/projects/ledger.mjs';
import { matrix } from '../services/review/traceability.mjs';
import { readWithVersions, updateProjects } from '../storage/projects.mjs';
import { versionIndex } from '../storage/versions.mjs';

// 画面を開いた後に別のタブで作業案件が変わった場合は、読み書きしない。
function active(db, projectId) {
  const project = db.projects.find((p) => p.id === projectId && p.id === db.activeProjectId);
  if (!project) throw new Error('作業中のプロジェクトが変わりました。再読み込みしてください。');
  return project;
}

const actions = {
  createRequest,
  updateRequest,
  decideRequest,
  reopenRequest,
  eraseReason,
};

// 採否を決める前の変更要求に、対象の仕様書へ今つながっている件数を、要件対応表から添える。
function withLinks(project, view) {
  const open = view.requests.filter((row) => ['open', 'held'].includes(row.status));
  if (!open.some((row) => row.specs.length)) return view;
  let rows;
  try {
    rows = new Map(matrix(project).rows.map((row) => [row.id, row.cells]));
  } catch {
    // 対応表を作れない案件でも、登録と採否は続けられる。
    rows = new Map();
  }
  const count = (cells, columns, prefix) =>
    new Set(
      columns
        .flatMap((column) => cells[column].items)
        .filter(({ id }) => id.startsWith(prefix))
        .map(({ id }) => id),
    ).size;
  for (const spec of open.flatMap((row) => row.specs)) {
    const cells = rows.get(spec.id);
    spec.links = cells
      ? {
          designs: count(cells, ['basic', 'detail'], ''),
          changes: count(cells, ['implementation'], 'CHANGE-'),
          tests: count(cells, ['test'], ''),
        }
      : null;
  }
  return view;
}

// 登録と採否は、人が画面で行う。MCP と AI の結果の反映には、この操作を足さない。
export function handle({ c, method, url, body }) {
  if (url.pathname !== '/api/ledger' || !['GET', 'POST'].includes(method)) return;
  if (!c.sqlite) throw new Error('案件の記録は、通常起動でのみ使えます。');
  const read = (db, sql, projectId) => {
    const project = active(db, projectId);
    return [project, overview(db, project, versionIndex(sql, project.id))];
  };
  if (method === 'GET')
    return withLinks(
      ...readWithVersions(c, (db, sql) => read(db, sql, url.searchParams.get('projectId'))),
    );
  const [done, project, view] = updateProjects(c, (db, sql) => {
    const project = active(db, body?.projectId);
    if (!Object.hasOwn(actions, body.action)) throw new Error('不明な操作です。');
    const { id } = actions[body.action](db, project, body);
    return [id, ...read(db, sql, body.projectId)];
  });
  return { done, ...withLinks(project, view) };
}
