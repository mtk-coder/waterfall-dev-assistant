import { requestLabels } from '../../core/change-requests.mjs';
import { digest } from '../../core/patch.mjs';
import { gather } from '../design/baselines.mjs';
import { readName } from './signoffs.mjs';

// 決めたことの記録。案件の decisions に足し、書いた記録は書き換えない。変えるときは新しい決定を足し、
// replaces で前の決定を指す。資料・records には触れず、レビューやテストの結果を古くしない。
export const decisionLimits = { content: 2000, reason: 2000, options: 4000 };
const labels = { content: '決めたこと', reason: '理由', options: 'ほかの案' };
const fields = Object.keys(decisionLimits);

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string';
const clean = (value) => value.replace(/\r\n?/g, '\n').trim();
const again = '「最新の内容を読み込む」を押して、内容を確かめてください。';
const changed = () => new Error('表示した後に、別の画面でこの決定が変わりました。' + again);

// 欄が配列でなくても、読めない記録として残す。
const savedRows = ({ decisions: rows }) =>
  rows === undefined ? [] : Array.isArray(rows) ? rows : [rows];
const isDate = (value) => {
  if (!isText(value) || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};
const readable = (row) =>
  isRecord(row) &&
  isText(row.id) &&
  Number.isSafeInteger(row.number) &&
  isDate(row.date) &&
  fields.every((key) => isText(row[key])) &&
  (row.replaces === null || isText(row.replaces)) &&
  Array.isArray(row.links) &&
  row.links.every((link) => isText(link?.id) && isText(link.title));

const revisionOf = (row) => digest(JSON.stringify(row));
// 前の決定の ID から、置き換えた決定を引く。ほかの欄を読めない記録も、置き換えたことは示す。
const successors = (rows) =>
  new Map(rows.filter((row) => isText(row?.replaces)).map((row) => [row.replaces, row]));
const pointer = (row) =>
  row ? { id: row.id, number: Number.isSafeInteger(row.number) ? row.number : null } : null;

// 削除されたと言い切れるのは、この版のアプリが知っている資料の種類だけ。後のアプリが足した種類は
// 「確かめられない」とする。
const material = /^(?:SPEC|DESIGN|FLOW|SEQ|CLASS|UML)-/;
// リンク先にできる資料と変更要求。find は今の状態、gone は削除されたと言い切れるか。
function targets(project) {
  const { rows, shown, gone } = gather(project);
  const requests = requestLabels(project);
  const byId = new Map(requests.map((row) => [row.id, { ...row, type: 'CR' }]));
  return {
    materials: shown.map(({ id, type, kind, title }) => ({ id, type, kind, title })),
    requests: requests.toReversed(),
    find: (id) => rows.get(id) ?? byId.get(id),
    gone: (id) => material.test(id) && gone(id),
  };
}

// 本文は複製せず、ID と、決めた時の照合値だけを残す。照合値は「後で変わったか」を示すために使い、
// 過去の版を残す理由にはしない（storage/versions.mjs の projectFields）。
function linkView({ id, title, version }, { find, gone }) {
  const now = find(id);
  if (!now) {
    const [type] = id.split('-');
    return { id, type, title, state: gone(id) ? 'deleted' : 'unknown', changed: false };
  }
  return {
    ...{ id, type: now.type, kind: now.kind, title: now.title, state: 'now' },
    ...(now.type === 'CR' ? { number: now.number, status: now.status } : {}),
    changed: isText(version) && !!now.version && now.version !== version,
  };
}

export function decisionView(db, project) {
  const saved = savedRows(project);
  const rows = saved.filter(readable);
  const known = targets(project);
  const next = successors(saved);
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    projectId: project.id,
    signer: readName(db),
    limits: decisionLimits,
    materials: known.materials,
    requests: known.requests,
    decisions: rows
      .map((row) => ({
        ...{ id: row.id, number: row.number, date: row.date },
        ...Object.fromEntries(fields.map((key) => [key, row[key]])),
        ...{ at: row.at, name: row.name, erased: row.erased ?? null },
        revision: revisionOf(row),
        linkIds: row.links.map(({ id }) => id),
        links: row.links.map((link) => linkView(link, known)),
        replaces: row.replaces && (pointer(byId.get(row.replaces)) ?? { id: null, number: null }),
        replacedBy: pointer(next.get(row.id)),
      }))
      .reverse(),
    unreadable: saved.length - rows.length,
  };
}

function readInput(input) {
  const row = { date: input.date };
  if (!isDate(row.date)) throw new Error('決めた日を入力してください。');
  for (const key of fields) {
    const value = input[key] ?? '';
    if (!isText(value) || !value.isWellFormed() || clean(value).length > decisionLimits[key])
      throw new Error(labels[key] + 'は' + decisionLimits[key] + '文字以内で入力してください。');
    row[key] = clean(value);
  }
  if (!row.content) throw new Error('決めたことを入力してください。');
  const ids = input.linkIds ?? [];
  if (!Array.isArray(ids) || !ids.every(isText) || new Set(ids).size !== ids.length)
    throw new Error('関係する資料や変更要求を選び直してください。');
  return [row, ids];
}
const sameDecision = (saved, row, ids) =>
  saved.date === row.date &&
  fields.every((key) => saved[key] === row[key]) &&
  saved.links.length === ids.length &&
  saved.links.every(({ id }) => ids.includes(id));

function select(rows, id) {
  const row = rows.find((item) => readable(item) && item.id === id);
  if (!row) throw new Error('決定が見つかりません。「最新の内容を読み込む」を押してください。');
  return row;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// key は画面が記録ごとに作る番号。応答が届かずに同じ内容を送り直しても、2件にしない。
// replaces は置き換える決定の ID、revision は画面に出ていたその決定の照合値。
export function addDecision(db, project, { key, replaces = null, revision, ...input }) {
  if (!isText(key) || !uuid.test(key))
    throw new Error('記録の番号が不正です。再読み込みしてください。');
  const id = 'DECISION-' + key;
  const rows = savedRows(project);
  const [row, ids] = readInput(input);
  const same = rows.find((item) => item?.id === id);
  if (same) {
    if (readable(same) && same.replaces === replaces && sameDecision(same, row, ids)) return same;
    throw new Error('この決定は、すでに記録されています。' + again);
  }
  const old = replaces === null ? null : select(rows, replaces);
  if (old) {
    const next = pointer(successors(rows).get(old.id));
    if (next)
      throw new Error(
        '別の画面で、この決定はすでに' +
          (next.number ? ' D-' + next.number + ' に' : '') +
          '置き換わっています。' +
          again,
      );
    if (revision !== revisionOf(old)) throw changed();
    if (sameDecision(old, row, ids)) throw new Error('前の決定から変えた内容がありません。');
  }
  const { find } = targets(project);
  const links = ids.map((linkId) => {
    const now = find(linkId);
    // 前の決定が指す資料は、削除された後も引き継げる。
    const kept = old?.links.find((link) => link.id === linkId);
    if (!now && !kept)
      throw new Error(
        'リンク先が見つかりません。「最新の内容を読み込む」を押して、選び直してください。',
      );
    if (!now) return kept;
    return { id: linkId, title: now.title, ...(now.version ? { version: now.version } : {}) };
  });
  const numbers = rows.map((item) => item?.number).filter(Number.isSafeInteger);
  const made = {
    ...{ id, number: Math.max(rows.length, ...numbers) + 1, ...row, links, replaces },
    ...{ at: new Date().toISOString(), name: readName(db) },
  };
  project.decisions = [...rows, made];
  return made;
}

// 誤って書いた値を消す。番号、日付、日時、名前、リンク先の ID、置き換えの関係は残す。
export function eraseDecision(db, project, { id, revision, approved }) {
  const rows = savedRows(project);
  const old = select(rows, id);
  if (revision !== revisionOf(old)) throw changed();
  if (approved !== true) throw new Error('文を消す決定を確かめてください。' + again);
  if (old.erased) throw new Error('この決定の文は、すでに消しています。');
  const row = {
    ...old,
    ...Object.fromEntries(fields.map((key) => [key, ''])),
    links: old.links.map((link) => ({ ...link, title: '' })),
    erased: new Date().toISOString(),
  };
  project.decisions = rows.map((item) => (item === old ? row : item));
  return row;
}
