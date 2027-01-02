import { randomUUID } from 'node:crypto';
import { fixedDigest, soundBaseline, textItem, unsoundBaselines } from '../../core/baselines.mjs';
import { requestIndex } from '../../core/change-requests.mjs';
import { digest } from '../../core/patch.mjs';
import { comparable, textVersion } from '../../core/version.mjs';
import { readName } from '../projects/signoffs.mjs';
import { fullDifference } from '../review/spec-change.mjs';
import { readNonfunctional } from './nonfunctional.mjs';
import { requirementList } from './requirement-designs.mjs';

// 合意した時点の資料の組。資料の ID と本文の照合値だけを案件の baselines に置き、本文は
// versions の表に残す。資料・records には触れず、レビューやテストの結果を古くしない。
export const titleLimit = 100;
export const reasonLimit = 1000;

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === 'string' ? value : null);
const typeOf = (id) => id.split('-')[0];

// readable が false の一覧にない資料は、削除したかどうかが分からない。
export function gather(project) {
  const rows = new Map();
  const whole = {};
  for (const field of ['documents', 'umlDiagrams']) {
    const all = list(project[field]);
    const known = all.filter((row) => typeof row?.id === 'string');
    whole[field] =
      known.length === all.length &&
      (project[field] === undefined || Array.isArray(project[field]));
    for (const { id, title, kind, content } of known) {
      const body = text(content);
      // 本文のない図は、画面では未登録として扱う。
      const empty = field === 'umlDiagrams' && body !== null && !body.trim();
      let version;
      rows.set(id, {
        ...{ id, type: typeOf(id), title: text(title) ?? '', body, empty },
        ...(field === 'umlDiagrams' ? { kind } : {}),
        // 使うときだけ、1回だけ計算する。
        get version() {
          return (version ??= body === null ? null : textVersion(body));
        },
      });
    }
  }
  let requirements;
  return {
    rows,
    // 要件の一覧も、使うときに1回だけ計算する。
    get requirements() {
      return (requirements ??= requirementList(project));
    },
    shown: [...rows.values()].filter((row) => !row.empty),
    gone: (id) => !rows.has(id) && whole[typeOf(id) === 'UML' ? 'umlDiagrams' : 'documents'],
  };
}

// 画面に出ている欄だけを使う。判断を変えた後に残る、隠れた入力は含めない。
const decisions = { needed: '必要', unneeded: '不要', undecided: '未定' };
const entries = (project) =>
  readNonfunctional(project).items.map(({ key, name, decision, target, reason }) => {
    const value = { needed: target, unneeded: reason }[decision] ?? '';
    return { key, name, decision, value: value.trim() ? comparable(value) : '' };
  });
export const nonfunctionalText = (project) =>
  entries(project)
    .map(({ name, decision, value }) =>
      [
        name + '　' + (decisions[decision] ?? '未入力'),
        ...(value ? [decision === 'needed' ? '目標値' : '不要の理由', value] : []),
      ].join('\n'),
    )
    .join('\n\n');
// 分類の名前や文の形をアプリの更新で変えても「変更あり」にしないよう、入力だけで比べる。
const nonfunctionalValue = (project) =>
  digest(
    JSON.stringify(
      entries(project)
        .filter((row) => row.decision)
        .map(({ key, decision, value }) => [key, decision, value]),
    ),
  );
// 資料のほかに、固定した時の内容を文章にして残す記録。
const records = {
  nonfunctional: {
    title: '非機能要件',
    text: nonfunctionalText,
    value: nonfunctionalValue,
  },
  requirements: {
    title: '要件の一覧',
    text: (project, all) => all.requirements.text,
    value: (project, all) => all.requirements.value,
  },
};
const noRequirements = requirementList({}).value;

const revisionOf = (project, all) =>
  digest(
    JSON.stringify([
      all.shown.map(({ id, title, version }) => [id, title, version]),
      ...Object.values(records).map(({ value }) => value(project, all)),
    ]),
  );

// 読めない記録も捨てずに残す。記録が使う版を、読めるようになるまで消さないため。
const saved = ({ baselines }) =>
  Array.isArray(baselines) ? baselines : baselines === undefined ? [] : [baselines];
const usable = (row) => isRecord(row) && text(row.id) !== null && Array.isArray(row.items);
const released = (row) => row.released !== undefined;
const signed = (row) => ({
  at: text(row?.at),
  ...(row?.name === null || text(row?.name) !== null ? { name: row.name } : {}),
});
const now = (row) => ({
  title: row.title,
  type: row.type,
  ...(row.kind ? { kind: row.kind } : {}),
});

function stateOf({ rows, gone }, { id, version }) {
  const current = rows.get(id);
  if (!current) return gone(id) ? 'deleted' : 'unknown';
  if (current.version === null || !/^[0-9a-f]{64}$/.test(version)) return 'unknown';
  return current.version === version ? 'same' : 'changed';
}
function recordState(project, all, row, key) {
  const fixed = text(row.texts?.[key]?.value);
  if (!fixed) return 'unknown';
  return fixed === records[key].value(project, all) ? 'same' : 'changed';
}

function describe(project, all, row, find, changes) {
  const open = !released(row);
  const until = text(row.at) ?? undefined;
  const version = (item, value) => find(item, value, until) ?? { no: null, kept: false };
  const fixed = row.items.filter((item) => text(item?.id) !== null);
  const items = fixed.map((item) => {
    const current = all.rows.get(item.id);
    const title = text(item.title) ?? '';
    const state = open ? stateOf(all, item) : null;
    // 変更要求が対象にするのは仕様書だけ。ほかの資料には、理由の記録の有無を示さない。
    const reasons =
      state === 'changed' && typeOf(item.id) === 'SPEC'
        ? changes.reasons({
            ...{ specId: item.id, from: item.version, to: current.version },
            since: until,
          })
        : null;
    return {
      ...{ id: item.id, type: typeOf(item.id), title },
      ...(current?.kind ? { kind: current.kind } : {}),
      ...(current && current.title !== title ? { renamed: current.title } : {}),
      state,
      ...(reasons ? { reasons } : {}),
      ...version(item.id, item.version),
      nowNo: (current?.version && find(item.id, current.version)?.no) ?? null,
    };
  });
  const record = (key) => ({
    state: open ? recordState(project, all, row, key) : null,
    ...version(textItem(key), row.texts?.[key]?.version),
  });
  // 要件の一覧を残す前に固定した基準の版では null。変更とは数えない。
  const requirements = row.texts?.requirements === undefined ? null : record('requirements');
  const unused = row.texts?.requirements?.value === noRequirements;
  const used = new Set(fixed.map((item) => item.id));
  const others = new Set(list(row.otherIds));
  const rest = all.shown.filter(({ id }) => open && !used.has(id));
  const pick = (test) => rest.filter(test).map((other) => ({ id: other.id, ...now(other) }));
  return {
    id: row.id,
    title: text(row.title) ?? '',
    ...signed(row),
    damaged: !soundBaseline(row),
    released: open ? null : { ...signed(row.released), reason: text(row.released?.reason) ?? '' },
    items,
    nonfunctional: record('nonfunctional'),
    requirements,
    // 要件を使っていない案件では、要件の一覧の行を出さない。
    withoutRequirements:
      (requirements ? unused && requirements.state !== 'changed' : all.requirements.value === noRequirements),
    // 固定した時に選ばなかった資料は、後から足した資料と分ける。
    added: pick(({ id }) => !others.has(id)),
    others: pick(({ id }) => others.has(id)),
  };
}

// 画面用の一覧。find(資料の ID, 照合値, 日時) は版の番号と、本文が残っているかを返す。
export function overview(db, project, find) {
  const all = gather(project);
  const rows = saved(project);
  const changes = requestIndex(project);
  const baselines = rows
    .filter(usable)
    .map((row) => describe(project, all, row, find, changes))
    .reverse();
  const current = baselines.find((row) => !row.released);
  return {
    projectId: project.id,
    signer: readName(db),
    titleLimit,
    reasonLimit,
    materials: {
      revision: revisionOf(project, all),
      rows: all.shown.map((row) => ({ id: row.id, ...now(row), readable: row.version !== null })),
    },
    // 既定の比較の相手は、解除していない最新のもの。
    baselines: baselines.map((row) => ({ ...row, current: row === current })),
    unreadable: rows.length - baselines.length,
    // 1件でもあれば、その案件の古い版は自動で消えない（storage/versions.mjs）。
    unsound: unsoundBaselines(rows),
  };
}

export const isTitle = (value) =>
  typeof value === 'string' &&
  !!value.trim() &&
  value.trim().length <= titleLimit &&
  value.isWellFormed() &&
  !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value.trim());

// 今の資料を全部固定するときの対象と、表示した内容の照合値。工程の判定と同時に作るときに使う。
export function fixable(project, all = gather(project)) {
  const ids = all.shown.filter((row) => row.version !== null).map((row) => row.id);
  return { revision: revisionOf(project, all), ids, unreadable: all.shown.length - ids.length };
}
// 先頭の語に今日の日付を付けた、まだ使っていない名前。
export function freeTitle(project, head) {
  const date = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const day = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-');
  const used = new Set(saved(project).map((row) => row?.title));
  const base = head + ' ' + day;
  let title = base;
  for (let n = 2; used.has(title); n++) title = base + '（' + n + '）';
  return title;
}
// 名前と、解除したかどうか。見つからなければ null。
export function baselineOf(project, id) {
  const row = saved(project).find((item) => usable(item) && item.id === id);
  return row ? { title: text(row.title) ?? '', released: released(row) } : null;
}

// keep(資料の ID, 文章) は、今の本文を版として残す。失敗したら案件の記録も保存しない。
export function createBaseline(db, project, { title, revision, ids }, keep) {
  if (!isTitle(title))
    throw new Error('基準の版の名前は' + titleLimit + '文字以内の1行で入力してください。');
  const all = gather(project);
  if (revision !== revisionOf(project, all))
    throw new Error(
      '表示した後に資料、非機能要件、要件の一覧のどれかが変わりました。一覧を読み込み直して、内容を確かめてください。',
    );
  const wanted = new Set(Array.isArray(ids) ? ids : []);
  const picked = all.shown.filter((row) => wanted.has(row.id) && row.version !== null);
  if (!picked.length || picked.length !== ids.length)
    throw new Error('固定する資料を1件以上、一覧から選んでください。');
  const at = new Date().toISOString();
  const name = readName(db);
  const contents = Object.entries(records).map(([key, record]) => ({
    key,
    title: record.title,
    content: record.text(project, all),
    value: record.value(project, all),
  }));
  keep(
    picked.map((row) => row.id),
    contents.map(({ key, title, content }) => ({ item: textItem(key), title, content, at, name })),
  );
  const fixed = {
    items: picked.map(({ id, title, version }) => ({ id, title, version })),
    texts: Object.fromEntries(
      contents.map(({ key, content, value }) => [key, { version: textVersion(content), value }]),
    ),
  };
  const row = {
    id: 'BASE-' + randomUUID(),
    title: title.trim(),
    ...fixed,
    fixed: fixedDigest(fixed),
    otherIds: all.shown.filter((other) => !picked.includes(other)).map((other) => other.id),
    at,
    name,
  };
  project.baselines = [...saved(project), row];
  return row;
}

function select(project, id) {
  const row = saved(project).find((item) => usable(item) && item.id === id);
  if (!row) throw new Error('基準の版が見つかりません。一覧を読み込み直してください。');
  return row;
}

// 記録は消さず、比較の対象から外す。固定した本文も残す。
export function releaseBaseline(db, project, { id, reason }) {
  const row = select(project, id);
  if (released(row))
    throw new Error('この基準の版は、すでに解除されています。一覧を読み込み直してください。');
  if (
    typeof reason !== 'string' ||
    !reason.trim() ||
    reason.trim().length > reasonLimit ||
    !reason.isWellFormed()
  )
    throw new Error('解除する理由を' + reasonLimit + '文字以内で入力してください。');
  row.released = { reason: reason.trim(), at: new Date().toISOString(), name: readName(db) };
  return row;
}

// 固定した1件と、今の内容。item は資料の ID か、'nonfunctional' か 'requirements'。
export function fixedItem(project, id, item) {
  const row = select(project, id);
  const all = gather(project);
  const open = !released(row);
  const until = text(row.at) ?? undefined;
  // 同じ本文を使う基準の版の名前と、使うかどうかを読めない、ほかの記録の件数。
  const users = (test) => {
    const rows = saved(project);
    const same = rows.filter((other) => usable(other) && test(other));
    return {
      baselines: same.map((other) => text(other.title) ?? ''),
      unclear: unsoundBaselines(rows.filter((other) => !same.includes(other))),
    };
  };
  if (Object.hasOwn(records, item)) {
    const version = text(row.texts?.[item]?.version);
    if (item === 'requirements' && version === null)
      throw new Error('この基準の版に、要件の一覧は残っていません。');
    const state = recordState(project, all, row, item);
    return {
      ...{ item: textItem(item), version, until },
      state: open ? state : null,
      content: open ? records[item].text(project, all) : null,
      present: false,
      same: state === 'same',
      ...users((other) => other.texts?.[item]?.version === version),
    };
  }
  const found = row.items.find((other) => text(other?.id) !== null && other.id === item);
  if (!found) throw new Error('この基準の版に、その資料はありません。');
  const version = text(found.version);
  return {
    ...{ item, version, until },
    state: open ? stateOf(all, found) : null,
    content: (open && all.rows.get(item)?.body) ?? null,
    present: !all.gone(item),
    same: false,
    ...users((other) => other.items.some((o) => o?.id === item && o.version === version)),
  };
}

// 固定した本文と、今までの差。version は読み出した版で、なければ undefined。
// 今ある資料の本文は「過去の版」で消すため、ここから消せるのは資料の一覧にないものだけ。
export function compareFixed(fixed, version, uses) {
  const { state, content, baselines, same, unclear } = fixed;
  const body = version?.body ?? null;
  const view = { state, no: version?.no ?? null, body };
  if (body === null)
    return { ...view, erased: version?.erased ?? null, reason: version?.reason ?? null };
  if (state === 'changed' && content !== null) Object.assign(view, fullDifference(body, content));
  if (!fixed.present)
    view.erase = {
      baselines,
      uses: uses.filter((use) => use.name !== '基準の版'),
      ...{ same, unclear },
      confirmation: digest(
        JSON.stringify([fixed.item, fixed.version, baselines, uses, same, unclear]),
      ),
    };
  return view;
}
