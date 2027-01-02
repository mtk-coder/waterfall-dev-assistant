import { readProjects } from '../storage/projects.mjs';

const MiB = 1024 * 1024;
const standard = 4096;
const documents = new Set([
  '/api/design',
  '/api/projects',
  '/api/inspection',
  '/api/tasks',
  '/api/knowledge',
  '/api/consistency',
  '/api/testing/generate',
  '/api/testing/record',
  '/api/attachments',
]);
const implementation = new Set([
  '/api/implementation/impact',
  '/api/implementation/propose',
  '/api/implementation/apply',
]);
const rules = '/api/ai-rules';
const instructions = rules + '/instructions';

// action が判明する前にストリームで止める絶対上限。
export function streamLimit(path) {
  if (path === '/api/implementation/tools') return 128 * 1024;
  if (['/api/nonfunctional', '/api/baselines', '/api/phase-decisions'].includes(path))
    return 128 * 1024;
  if (['/api/requirements', '/api/requirements/designs', '/api/ledger'].includes(path)) return MiB;
  if (path === '/api/tasks/branches') return MiB;
  if (['/api/uml', '/api/uml/generate', '/api/conflicts', '/api/conflicts/propose'].includes(path))
    return MiB;
  if (path === '/api/inspection') return 32 * MiB;
  if (['/api/design', '/api/projects', '/api/tasks'].includes(path)) return 16 * MiB + 53;
  if (path === rules) return MiB + 53;
  if (path === instructions || path === '/api/draft-check') return MiB;
  if (path === '/api/security') return 5 * MiB;
  if (documents.has(path)) return 16 * MiB;
  return implementation.has(path) ? 2 * MiB : standard;
}

function issued(id, type) {
  return (
    typeof id === 'string' &&
    id.startsWith(type + '-') &&
    /^[A-Z]+-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
  );
}
function field(key, id) {
  return JSON.stringify({ [key]: id }).length - 1;
}
function extra(c, path, body) {
  const { id, kind, projectId, taskId, checklistId } = body;
  const db = readProjects(c);
  if (path === '/api/projects')
    return issued(id, 'PROJECT') && db.projects.some((p) => p.id === id) ? field('id', id) : 0;
  const project = db.projects.find((p) => p.id === projectId);
  if (!project) return 0;
  if (path === '/api/design') {
    const doc = project.documents?.find((d) => d.id === id);
    if (!doc || !issued(id, doc.type)) return 0;
    // SPEC新規で省略可能なsourceIds:[]は、更新時にtypeと入れ替わると1バイト増える。
    const empty =
      doc.type === 'SPEC' &&
      !('type' in body) &&
      Array.isArray(body.sourceIds) &&
      !body.sourceIds.length;
    return field('id', id) + (empty ? 1 : 0);
  }
  if (path === '/api/tasks')
    return issued(taskId, 'TASK') &&
      project.tasks?.some((t) => t.id === taskId && t.planId === body.planId)
      ? field('taskId', taskId)
      : 0;
  if (db.activeProjectId !== projectId) return 0;
  if (path === rules) {
    const rows = kind === 'RULE' ? project.aiRules?.rules : project.aiRules?.templates;
    return issued(id, kind) && rows?.some((row) => row.id === id) ? field('id', id) : 0;
  }
  if (path !== '/api/inspection' || !issued(checklistId, 'CHECKLIST')) return 0;
  const table = project.checklists?.find((t) => t.id === checklistId);
  const diff = 'changes' in body;
  const rows = diff ? body.changes : body.items;
  if (!table || !Array.isArray(rows) || (diff && 'items' in body)) return 0;
  const existing = new Set(table.items.map((item) => item.id));
  let count = field('checklistId', checklistId) + (diff ? 2 : 0);
  for (const row of rows) {
    if (row?.id === undefined) continue;
    if (!issued(row.id, 'ITEM') || !existing.delete(row.id)) return 0;
    count += field('id', row.id);
  }
  return count;
}

// 受信した生のバイト数を使い、発行済みIDが必要な更新だけその実増分を認める。
export function jsonLimit(c, path, body, size) {
  const action = body?.action;
  if (path === instructions)
    return ['preview', 'record', 'providerPreview', 'send'].includes(action) &&
      typeof body.request === 'string' &&
      body.request.trim()
      ? MiB
      : standard;
  if (path === '/api/security') return action === 'inspect' ? 5 * MiB : standard;
  if (
    path === rules &&
    (!['RULE', 'TEMPLATE'].includes(body?.kind) || !['create', 'update'].includes(action))
  )
    return standard;
  const base = path === rules ? MiB : documents.has(path) ? 16 * MiB : streamLimit(path);
  if (size <= base || action !== 'update' || streamLimit(path) === base) return base;
  return Math.min(streamLimit(path), base + extra(c, path, body));
}
