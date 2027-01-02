import { digest } from '../../core/patch.mjs';
import { readName } from '../projects/signoffs.mjs';

// 要件と、タスクか設計書の結び付けのうち、人が決めた分だけを案件の requirementLinks に残す。自動の分は
// 表示のたびに計算する。文や題名は写さず、決めた時の照合値だけを持つ。
// linked は結び付けた、excluded は関係がないと決めた、cleared は取り消した状態。
const statuses = ['linked', 'excluded', 'cleared'];
// task はタスク、design は設計書。
const columns = ['task', 'design'];

const isText = (value) => typeof value === 'string';
// 欄が配列でなくても、読めない記録として残す。
const saved = ({ requirementLinks: rows }) => (rows === undefined ? [] : [rows].flat());
const readable = (row) =>
  !!row &&
  typeof row === 'object' &&
  !Array.isArray(row) &&
  [row.requirementId, row.column, row.targetId, row.digest, row.content].every(isText) &&
  statuses.includes(row.status) &&
  Array.isArray(row.history);

// 結び付けた後に、タスクの内容が変わったかを確かめる値。
export const contentOf = ({ title, description = '' }) =>
  digest(JSON.stringify([title, description]));

export function readLinks(project, column = columns[0]) {
  const all = saved(project);
  const byRequirement = new Map();
  for (const row of all) {
    if (!readable(row) || row.column !== column) continue;
    if (!byRequirement.has(row.requirementId)) byRequirement.set(row.requirementId, new Map());
    byRequirement.get(row.requirementId).set(row.targetId, row);
  }
  return {
    unreadable: all.filter((row) => !readable(row)).length,
    of: (requirementId) => byRequirement.get(requirementId) ?? new Map(),
  };
}

// 人の結び付けがある要件。まとめた確定を取り消すときに、巻き込まないために使う。
export const linkedRequirements = (project) =>
  new Set(
    saved(project)
      .filter((row) => readable(row) && row.status !== 'cleared')
      .map(({ requirementId }) => requirementId),
  );

// 決めた時の要件の文と、タスクか設計書の内容を、照合値で残す。ほかの記録には触れない。
// content は設計書の本文の照合値。設計書は直しながら使うため、本文が変わっても確かめ直しは求めない。
export function saveLink(
  db,
  project,
  { requirement, targetId, task, status, column = columns[0], content },
) {
  const rows = saved(project);
  const old = rows.findLast(
    (row) =>
      readable(row) &&
      row.column === column &&
      row.requirementId === requirement.id &&
      row.targetId === targetId,
  );
  const proof = {
    digest: requirement.digest,
    content: content ?? (task ? contentOf(task) : (old?.content ?? '')),
  };
  const next = {
    ...old,
    requirementId: requirement.id,
    column,
    targetId,
    status,
    ...proof,
    history: [
      ...(old?.history ?? []),
      { action: status, at: new Date().toISOString(), name: readName(db), ...proof },
    ],
  };
  project.requirementLinks = old ? rows.map((row) => (row === old ? next : row)) : [...rows, next];
  return next;
}
