import { editRequirements, overview } from '../services/design/requirements.mjs';
import {
  designRequirements,
  saveDesignRequirements,
} from '../services/design/requirement-choices.mjs';
import { readProjects, updateProjects } from '../storage/projects.mjs';

// 画面を開いた後に別のタブで作業案件が変わった場合は、読み書きしない。
function active(db, projectId) {
  const project = db.projects.find((p) => p.id === projectId && p.id === db.activeProjectId);
  if (!project) throw new Error('作業中のプロジェクトが変わりました。再読み込みしてください。');
  return project;
}

// 設計書で扱う要件の選択。これも人が画面で行い、MCP と AI の結果の反映には足さない。
function designs({ c, method, url, body }) {
  if (method === 'GET') {
    const db = readProjects(c);
    const project = active(db, url.searchParams.get('projectId'));
    return designRequirements(db, project, url.searchParams.get('designId'));
  }
  return updateProjects(c, (db) => {
    const project = active(db, body?.projectId);
    saveDesignRequirements(db, project, body);
    return designRequirements(db, project, body.designId);
  });
}

// 要件の確定は人が画面で行う。MCP と AI の結果の反映には、この操作を足さない。
export function handle(args) {
  const { c, method, url, body } = args;
  if (url.pathname === '/api/requirements/designs' && ['GET', 'POST'].includes(method))
    return designs(args);
  if (url.pathname !== '/api/requirements' || !['GET', 'POST'].includes(method)) return;
  if (method === 'GET') {
    const db = readProjects(c);
    const project = active(db, url.searchParams.get('projectId'));
    return overview(db, project, url.searchParams.get('specId'));
  }
  return updateProjects(c, (db) => {
    const project = active(db, body?.projectId);
    editRequirements(db, project, body);
    return overview(db, project, body.specId);
  });
}
