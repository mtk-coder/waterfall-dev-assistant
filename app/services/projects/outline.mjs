import { digest } from '../../core/patch.mjs';
import { readName } from './signoffs.mjs';

// 案件の目的・範囲・範囲外。案件の outline に置き、どの欄も任意。資料・records には触れない。
// changes には、変えた欄の前の値だけを残す。全部の写しを残すと、誤って書いた値が、ほかの欄を
// 直すたびに増えて消しきれなくなる。
export const outlineLimit = 4000;
const labels = { purpose: '目的', scope: '範囲', excluded: '範囲外' };
const fields = Object.keys(labels);

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string';
const clean = (value) => value.replace(/\r\n?/g, '\n').trim();
const again = '「最新の内容を読み込む」を押して、内容を確かめてください。';

const readableChange = (row) =>
  isRecord(row) &&
  isText(row.at) &&
  isRecord(row.before) &&
  Object.entries(row.before).every(
    ([key, value]) => fields.includes(key) && (value === null || isText(value)),
  );
const empty = { purpose: '', scope: '', excluded: '', changes: [] };
// 読めない記録は broken に移して残し、新しく書けるようにする。
function read({ outline }) {
  if (outline === undefined) return empty;
  const sound =
    isRecord(outline) &&
    fields.every((key) => isText(outline[key])) &&
    Array.isArray(outline.changes);
  return sound ? outline : { ...empty, broken: [outline] };
}
const revisionOf = ({ outline }) => digest(JSON.stringify(outline) ?? '');

export function outlineView(db, project) {
  const row = read(project);
  const broken = Array.isArray(row.broken) ? row.broken.length : 0;
  const changes = row.changes.flatMap((item, index) =>
    readableChange(item)
      ? [
          {
            ...{ index, at: item.at, name: item.name },
            ...{ before: item.before, erased: item.erased ?? null },
          },
        ]
      : [],
  );
  return {
    projectId: project.id,
    signer: readName(db),
    limit: outlineLimit,
    values: Object.fromEntries(fields.map((key) => [key, row[key]])),
    revision: revisionOf(project),
    changes: changes.reverse(),
    unreadable: broken + row.changes.length - changes.length,
  };
}

const changed = () => new Error('表示した後に、別の画面で目的・範囲の記録が変わりました。' + again);

export function saveOutline(db, project, { revision, ...input }) {
  const old = read(project);
  const next = {};
  for (const key of fields) {
    const value = input[key] ?? '';
    if (!isText(value) || !value.isWellFormed() || clean(value).length > outlineLimit)
      throw new Error(labels[key] + 'は' + outlineLimit + '文字以内で入力してください。');
    next[key] = clean(value);
  }
  const edited = fields.filter((key) => old[key] !== next[key]);
  // 応答が届かずに同じ内容を送り直したときも、ここで終える。
  if (!edited.length) return { id: 'outline' };
  if (revision !== revisionOf(project)) throw changed();
  const change = {
    ...{ at: new Date().toISOString(), name: readName(db) },
    before: Object.fromEntries(edited.map((key) => [key, old[key]])),
  };
  project.outline = { ...old, ...next, changes: [...old.changes, change] };
  return { id: 'outline' };
}

// 誤って書いた値を、これまでの変更から消す。日時、名前、変えた欄は残す。
export function eraseOutline(db, project, { revision, index, approved }) {
  if (revision !== revisionOf(project)) throw changed();
  const old = read(project);
  const entry = Number.isSafeInteger(index) ? old.changes[index] : undefined;
  if (
    approved !== true ||
    !readableChange(entry) ||
    !Object.values(entry.before).some((value) => value)
  )
    throw new Error('文を消す記録を確かめてください。' + again);
  const row = {
    ...entry,
    before: Object.fromEntries(Object.keys(entry.before).map((key) => [key, null])),
    erased: new Date().toISOString(),
  };
  project.outline = {
    ...old,
    changes: old.changes.map((item, i) => (i === index ? row : item)),
  };
  return { id: 'outline' };
}
