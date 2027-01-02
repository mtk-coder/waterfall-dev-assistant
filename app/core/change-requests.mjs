import { digest } from './patch.mjs';

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const isDigest = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const list = (value) => (Array.isArray(value) ? value : []);

// 変更要求の記録が指す、仕様書の版（資料の ID と本文の照合値の組）。採否を決めた時の版と、
// 直す前・直した後の版。
export const requestVersions = (row) => [
  ...list(row?.history).flatMap((entry) =>
    list(entry?.specs).map((spec) => [spec?.id, spec?.version]),
  ),
  ...list(row?.edits).flatMap((edit) => [
    [edit?.specId, edit?.before],
    [edit?.specId, edit?.after],
  ]),
];
// used と合わなければ、一部が欠けたか変わっている。どの版が失われたかは分からないため、
// 読み手は、その記録が使う版が分からないものとして扱う。
export const usedDigest = (row) => digest(JSON.stringify(requestVersions(row)));
export const soundRequest = (row) =>
  isRecord(row) &&
  Array.isArray(row.history) &&
  Array.isArray(row.edits) &&
  row.history.every((entry) => Array.isArray(entry?.specs)) &&
  requestVersions(row).every(([id, version]) => typeof id === 'string' && isDigest(version)) &&
  row.used === usedDigest(row);
// 欄が配列でなくても、読めない記録として残す。
export const savedRequests = ({ changeRequests: rows }) =>
  rows === undefined ? [] : Array.isArray(rows) ? rows : [rows];
// 使う版を読めない記録の件数。1件でもあれば、その案件の古い版を自動で消さない。
export const unsoundRequests = (value = []) =>
  Array.isArray(value) ? value.filter((row) => !soundRequest(row)).length : 1;

const decisions = ['adopted', 'rejected', 'held'];
export const isDecision = (value) => decisions.includes(value);
// 採否は最後の記録で決める。まだ決めていないか、取り消した後は open。
export function statusOf({ history }) {
  const last = history.at(-1)?.decision;
  return isDecision(last) ? last : 'open';
}

// ほかの記録から変更要求を指すときに示す、番号・題名・今の採否。読めない記録は含めない。
export const requestLabels = (project) =>
  savedRequests(project)
    .filter(
      (row) =>
        isRecord(row) &&
        [row.id, row.title].every((value) => typeof value === 'string') &&
        Number.isSafeInteger(row.number) &&
        Array.isArray(row.history),
    )
    .map((row) => ({ id: row.id, number: row.number, title: row.title, status: statusOf(row) }));

// 一覧1回につき1度だけ作る索引。記録の検査と、仕様書ごとの並べ替えを繰り返さない。
export function requestIndex(project) {
  const saved = savedRequests(project);
  const sound = new Set(saved.filter(soundRequest));
  const unclear = sound.size < saved.length;
  const specs = new Map();
  for (const row of sound)
    for (const edit of row.edits) {
      if (typeof edit.at !== 'string') continue;
      if (!specs.has(edit.specId)) specs.set(edit.specId, []);
      specs.get(edit.specId).push({ row, edit });
    }
  for (const rows of specs.values()) {
    rows.sort((a, b) => (a.edit.at < b.edit.at ? -1 : a.edit.at > b.edit.at ? 1 : 0));
    // gaps は、先頭からここまでに、前の版とつながらない所がいくつあるか。
    rows.forEach((item, i) => {
      const prior = rows[i - 1];
      item.gaps = prior ? prior.gaps + (prior.edit.after === item.edit.before ? 0 : 1) : 0;
    });
  }
  // since より後に残した最初の位置。
  function after(rows, since) {
    let low = 0;
    let high = rows.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (rows[middle].edit.at > since) high = middle;
      else low = middle + 1;
    }
    return low;
  }
  // 仕様書が from から to の版へ変わった間に、どの変更要求にも残していない変更があるか。
  function untracked({ specId, from, to, since = '' }) {
    const rows = specs.get(specId) ?? [];
    const first = rows[after(rows, since)];
    if (!first) return from !== to;
    const last = rows.at(-1);
    return first.edit.before !== from || last.gaps > first.gaps || last.edit.after !== to;
  }
  // 変わった理由になる変更要求。rest は、変更要求に残していない変更がほかにあること、
  // unclear は、読めない記録があること。変更要求を使っていない案件では null を返す。
  function reasons(range) {
    if (!saved.length) return null;
    const rows = specs.get(range.specId) ?? [];
    const found = new Set(rows.slice(after(rows, range.since ?? '')).map(({ row }) => row));
    return {
      requests: [...found].map((row) => ({
        ...{ id: row.id, number: row.number, title: row.title },
        status: statusOf(row),
      })),
      rest: untracked(range),
      unclear,
    };
  }
  return { sound, unclear, untracked, reasons };
}
