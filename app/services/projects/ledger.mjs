import {
  isDecision,
  requestIndex,
  savedRequests,
  soundRequest,
  statusOf,
  unsoundRequests,
  usedDigest,
} from '../../core/change-requests.mjs';
import { digest } from '../../core/patch.mjs';
import { textVersion } from '../../core/version.mjs';
import { readName } from './signoffs.mjs';

// 仕様を変える依頼と、その採否、採用した後に直した仕様書の版。案件の changeRequests に置く。
// 資料・records には触れず、レビューやテストの結果を古くしない。登録しなくても仕様書は直せる。
export const requestLimits = { title: 100, content: 10000, reason: 2000, impact: 4000 };
export const decisionReasonLimit = 1000;
const labels = { title: '題名', content: '依頼内容', reason: '理由', impact: '影響' };

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string';
const clean = (value) => value.replace(/\r\n?/g, '\n').trim();
const again = '一覧を読み込み直して、内容を確かめてください。';

// 画面に示せる記録か。読めない記録も捨てずに残し、件数だけを示す。
const readable = (row) =>
  isRecord(row) &&
  isText(row.id) &&
  Number.isSafeInteger(row.number) &&
  Object.keys(requestLimits).every((key) => isText(row[key])) &&
  [row.specs, row.history, row.edits].every(
    (rows) => Array.isArray(rows) && rows.every(isRecord),
  ) &&
  row.specs.every(({ id }) => isText(id)) &&
  row.edits.every(({ specId }) => isText(specId)) &&
  row.history.every(({ decision, specs }) => isText(decision) && Array.isArray(specs));

const undecided = (row) => ['open', 'held'].includes(statusOf(row));

function readSpecs(project) {
  const all = Array.isArray(project.documents) ? project.documents : [];
  const known = all.filter((doc) => isText(doc?.id));
  const specs = known.filter((doc) => doc.type === 'SPEC');
  const versions = new Map();
  const byId = new Map(specs.map((doc) => [doc.id, doc]));
  const ids = new Set(known.map((doc) => doc.id));
  return {
    rows: specs.map(({ id, title }) => ({ id, title: isText(title) ? title : '' })),
    find: (id) => byId.get(id),
    // 一覧を最後まで読めたときだけ、一覧にない資料を削除されたとみなす。
    gone: (id) => known.length === all.length && !ids.has(id),
    version(id) {
      if (!versions.has(id)) {
        const content = byId.get(id)?.content;
        versions.set(id, isText(content) ? textVersion(content) : null);
      }
      return versions.get(id);
    },
  };
}

const revisionOf = (row) => digest(JSON.stringify(row));
// 採否を決める画面に示した内容。対象の仕様書が変われば、確かめ直してもらう。
const shownOf = (row, specs, revision = revisionOf(row)) =>
  digest(JSON.stringify([revision, row.specs.map(({ id }) => specs.version(id))]));

// 直す前の版のうち、いちばん古いもの。仕様変更の影響の比較元にする。
const firstBefore = (row, specId, find) => {
  const first = row.edits.find((edit) => edit.specId === specId);
  return first && { version: first.before, ...versionAt(find, specId, first.before, first.at) };
};
const versionAt = (find, id, version, at) =>
  (isText(version) && find(id, version, isText(at) ? at : undefined)) || { no: null, kept: false };
const stamp = ({ at, name }) => ({ at, name });

function specView(row, { id, title }, specs, find, changes) {
  const now = specs.find(id);
  const current = specs.version(id);
  // 採用した後に、どの変更要求にも残さずに変わった分があるか。
  const last = row.history.at(-1);
  const from = last?.specs.find((spec) => spec?.id === id)?.version;
  const untracked =
    statusOf(row) === 'adopted' &&
    !!from &&
    !!current &&
    changes.untracked({ specId: id, from, to: current, since: last.at });
  return {
    id,
    title: (now && isText(now.title) ? now.title : title) ?? '',
    state: now ? 'now' : specs.gone(id) ? 'deleted' : 'unknown',
    target: row.specs.some((spec) => spec.id === id),
    edits: row.edits
      .filter((edit) => edit.specId === id)
      .map((edit) => {
        const before = versionAt(find, id, edit.before, edit.at);
        const after = find.next?.(id, edit.after, before.no ?? 0) ?? { no: null, kept: false };
        return { before, after, ...stamp(edit) };
      }),
    base: firstBefore(row, id, find) ?? null,
    // 読めない記録があると、その記録に残した変更かもしれないため、残していないとは言い切れない。
    untracked: untracked && !changes.unclear,
    unclear: untracked && changes.unclear,
  };
}

// 採否を決めた時の依頼。依頼を直すたびに1つだけ写しを残すため、写しがない採否は、次の写しと
// 同じ依頼に対するもの。index はその写しの位置で、後に写しがなければ今の依頼（null）。
function requestOf(history, index) {
  const at = history.findIndex((entry, i) => i >= index && Object.hasOwn(entry, 'request'));
  if (at === index) return {};
  return {
    requestAt: at < 0 ? null : at,
    requestErased: at >= 0 && !isRecord(history[at].request),
  };
}

function view(row, specs, find, changes) {
  const used = new Map(row.edits.map(({ specId, title }) => [specId, { id: specId, title }]));
  for (const spec of row.specs) used.set(spec.id, spec);
  const revision = revisionOf(row);
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    content: row.content,
    reason: row.reason,
    impact: row.impact,
    ...stamp(row),
    updated: isRecord(row.updated) ? stamp(row.updated) : null,
    status: statusOf(row),
    damaged: !changes.sound.has(row),
    specIds: row.specs.map(({ id }) => id),
    revision,
    shown: shownOf(row, specs, revision),
    specs: [...used.values()].map((spec) => specView(row, spec, specs, find, changes)),
    history: row.history
      .map((entry, index) => ({
        index,
        decision: entry.decision,
        reason: isText(entry.reason) ? entry.reason : null,
        ...stamp(entry),
        // 採否の後に依頼を直したときは、採否の時の依頼を示す。
        request: isRecord(entry.request) ? entry.request : null,
        erased: entry.erased ?? null,
        ...(isDecision(entry.decision) && !entry.erased ? requestOf(row.history, index) : {}),
      }))
      .reverse(),
  };
}

// 画面用の一覧。find(資料の ID, 照合値, 日時) は版の番号と、本文が残っているかを返す。
export function overview(db, project, find) {
  const saved = savedRequests(project);
  const rows = saved.filter(readable);
  const specs = readSpecs(project);
  const changes = requestIndex(project);
  return {
    projectId: project.id,
    signer: readName(db),
    limits: { ...requestLimits, decision: decisionReasonLimit },
    specs: specs.rows,
    requests: rows.map((row) => view(row, specs, find, changes)).reverse(),
    unreadable: saved.length - rows.length,
    // 1件でもあれば、その案件の古い版は自動で消えない（storage/versions.mjs）。
    unsound: Array.isArray(project.changeRequests)
      ? saved.length - changes.sound.size
      : unsoundRequests(project.changeRequests),
  };
}

// 仕様書を直すときに選べる変更要求。題名より詳しい内容は渡さない。
export const adoptedRequests = (project) =>
  savedRequests(project)
    .filter((row) => readable(row) && soundRequest(row) && statusOf(row) === 'adopted')
    .map(({ id, number, title, specs }) => ({
      ...{ id, number, title },
      specIds: specs.map((spec) => spec.id),
    }));

function readInput(project, input, old) {
  const row = {};
  for (const [key, limit] of Object.entries(requestLimits)) {
    const value = input[key] ?? '';
    if (!isText(value) || !value.isWellFormed() || clean(value).length > limit)
      throw new Error(labels[key] + 'は' + limit + '文字以内で入力してください。');
    row[key] = clean(value);
  }
  if (!row.title || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(row.title))
    throw new Error('題名を1行で入力してください。');
  if (!row.content) throw new Error('依頼内容を入力してください。');
  const ids = input.specIds ?? [];
  const specs = readSpecs(project);
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length)
    throw new Error('対象の仕様書を選び直してください。');
  row.specs = ids.map((id) => {
    // 削除した仕様書が対象に残っていても、ほかの欄だけを直せるようにする。
    const found = specs.rows.find((spec) => spec.id === id);
    const kept = found ?? old?.specs.find((spec) => spec.id === id);
    if (!kept)
      throw new Error('対象の仕様書が見つかりません。一覧を読み込み直して、選び直してください。');
    return { id, title: kept.title };
  });
  return row;
}
const contentOf = ({ title, content, reason, impact, specs }) => ({
  ...{ title, content, reason, impact },
  specs: specs.map(({ id, title }) => ({ id, title })),
});
const sameRequest = (a, b) =>
  Object.keys(requestLimits).every((key) => a[key] === b[key]) &&
  a.specs.length === b.specs.length &&
  a.specs.every(({ id }) => b.specs.some((spec) => spec.id === id));

const sealed = (row) => ({ ...row, used: usedDigest(row) });
function replace(project, old, next) {
  const row = sealed(next);
  project.changeRequests = savedRequests(project).map((item) => (item === old ? row : item));
  return row;
}
function select(project, id) {
  const row = savedRequests(project).find((item) => readable(item) && item.id === id);
  if (!row) throw new Error('変更要求が見つかりません。一覧を読み込み直してください。');
  // 欠けた記録を書き直すと、使っていた版が分からないまま、消してよい版に見えてしまう。
  if (!soundRequest(row))
    throw new Error('この変更要求は記録の一部を読めないため、変えられません。');
  return row;
}
const changed = () =>
  new Error('表示した後に、別の画面でこの変更要求か対象の仕様書が変わりました。' + again);

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// key は画面が登録ごとに作る番号。応答が届かずに同じ内容を送り直しても、2件にしない。
export function createRequest(db, project, { key, ...input }) {
  if (!isText(key) || !uuid.test(key))
    throw new Error('登録の番号が不正です。再読み込みしてください。');
  const id = 'CR-' + key;
  const rows = savedRequests(project);
  const row = readInput(project, input);
  const same = rows.find((item) => item?.id === id);
  if (same) {
    if (readable(same) && sameRequest(same, row)) return same;
    throw new Error('この変更要求は、すでに登録されています。' + again);
  }
  const numbers = rows.map((item) => item?.number).filter(Number.isSafeInteger);
  const made = sealed({
    id,
    number: Math.max(rows.length, ...numbers) + 1,
    ...row,
    at: new Date().toISOString(),
    name: readName(db),
    history: [],
    edits: [],
  });
  project.changeRequests = [...rows, made];
  return made;
}

export function updateRequest(db, project, { id, revision, ...input }) {
  const old = select(project, id);
  if (revision !== revisionOf(old)) throw changed();
  if (!undecided(old))
    throw new Error('採否を決めた変更要求は直せません。先に採否を取り消してください。');
  const next = readInput(project, input, old);
  if (sameRequest(old, next)) return old;
  // 何に対する採否だったかが分かるよう、採否の時の依頼を残してから直す。前の写しより後の採否は
  // すべて同じ依頼に対するものなので、写しは最後の1つだけに付ける。文を消した記録には戻さない。
  const copied = old.history.findLastIndex((entry) => Object.hasOwn(entry, 'request'));
  const last = old.history.findLastIndex(({ decision, erased }) => isDecision(decision) && !erased);
  const history = old.history.map((entry, i) =>
    i === last && i > copied ? { ...entry, request: contentOf(old) } : entry,
  );
  const updated = { at: new Date().toISOString(), name: readName(db) };
  return replace(project, old, { ...old, ...next, updated, history });
}

function readReason(value, required, message) {
  if (
    !isText(value ?? '') ||
    !(value ?? '').isWellFormed() ||
    clean(value ?? '').length > decisionReasonLimit
  )
    throw new Error('理由は' + decisionReasonLimit + '文字以内で入力してください。');
  const reason = clean(value ?? '');
  if (required && !reason) throw new Error(message);
  return reason;
}

// 採用・不採用・保留。前の記録は変えず、後ろに足す。
export function decideRequest(db, project, { id, shown, decision, reason }) {
  const old = select(project, id);
  const specs = readSpecs(project);
  if (shown !== shownOf(old, specs)) throw changed();
  if (!undecided(old))
    throw new Error('採否はすでに決まっています。変えるときは、先に採否を取り消してください。');
  if (!isDecision(decision)) throw new Error('採用・不採用・保留から選んでください。');
  const entry = {
    decision,
    reason: readReason(reason, decision === 'rejected', '不採用の理由を入力してください。'),
    at: new Date().toISOString(),
    name: readName(db),
    // 採否を決めた時の仕様書。後で変わったかどうかを示すために使う。
    specs: old.specs.flatMap(({ id }) =>
      specs.version(id) ? [{ id, version: specs.version(id) }] : [],
    ),
  };
  return replace(project, old, { ...old, history: [...old.history, entry] });
}

// 間違えた採否を取り消し、決めていない状態に戻す。前の採否と、直した版の記録は残す。
export function reopenRequest(db, project, { id, revision, reason }) {
  const old = select(project, id);
  if (revision !== revisionOf(old)) throw changed();
  if (undecided(old))
    throw new Error('この変更要求の採否は、まだ決まっていないか、すでに取り消されています。');
  const entry = {
    decision: 'reopened',
    reason: readReason(reason, true, '採否を取り消す理由を入力してください。'),
    at: new Date().toISOString(),
    name: readName(db),
    specs: [],
  };
  return replace(project, old, { ...old, history: [...old.history, entry] });
}

// 誤って書いた値を、これまでの採否の記録から消す。採否、日時、名前、版は残す。
export function eraseReason(db, project, { id, revision, index, approved }) {
  const old = select(project, id);
  if (revision !== revisionOf(old)) throw changed();
  const entry = Number.isSafeInteger(index) ? old.history[index] : undefined;
  if (approved !== true || !entry || entry.erased)
    throw new Error('文を消す記録を確かめてください。' + again);
  const next = { ...entry, reason: null, erased: new Date().toISOString() };
  // 同じ依頼に対するほかの採否が、後の依頼に対するものに見えないよう、消したことを残す。
  if (Object.hasOwn(entry, 'request')) next.request = null;
  return replace(project, old, {
    ...old,
    history: old.history.map((item, i) => (i === index ? next : item)),
  });
}

// 仕様書の保存に結び付ける前に確かめる。seen は、画面に出ていた仕様書の版。
export function checkLink(project, { id, seen } = {}, specId) {
  const row = select(project, id);
  const name = '変更要求 CR-' + row.number;
  if (statusOf(row) !== 'adopted')
    throw new Error(name + ' は、採用した状態ではなくなりました。保存していません。');
  if (!row.specs.some((spec) => spec.id === specId))
    throw new Error(name + ' は、この仕様書を対象にしていません。保存していません。');
  const now = readSpecs(project).version(specId);
  if (!now || now !== seen)
    throw new Error(
      '表示した後に、別の画面でこの仕様書が変わりました。直す前の版を取り違えないよう、保存していません。',
    );
  return { id, specId, before: now };
}
// 直す前と直した後の版を残す。本文の版が変わらない保存では何も残さず null を返す。
export function linkEdit(db, project, { id, specId, before }) {
  const specs = readSpecs(project);
  const after = specs.version(specId);
  if (!after || after === before) return null;
  const old = select(project, id);
  const edit = {
    specId,
    title: specs.find(specId).title,
    before,
    after,
    at: new Date().toISOString(),
    name: readName(db),
  };
  return replace(project, old, { ...old, edits: [...old.edits, edit] });
}
// 保存した後に開く影響分析の比較元。本文が残っていなければ null。
export function impactBase(row, specId, find) {
  const base = firstBefore(row, specId, find);
  return base?.kept ? base.version : null;
}
