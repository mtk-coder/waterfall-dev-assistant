import { randomUUID } from 'node:crypto';
import { digest } from '../../core/patch.mjs';
import { textVersion } from '../../core/version.mjs';
import { readName } from '../projects/signoffs.mjs';
import { linkedRequirements } from './requirement-links.mjs';
import { bodyOf, compareMarks, numberCheck, readUnits } from './requirement-rows.mjs';

// 1つの仕様書で一度に扱う候補の数。超えた分は件数を示し、確定した後に続きを出す。
export const candidateLimit = 2000;
// 記録に残す文の長さ。照合には、省く前の全文を使う。
export const textLimit = 4000;
const numberLimit = 50;
const nearLimit = 5;
// 候補に含めない行を、理由ごとに示す数。
const skippedLimit = 100;
const statuses = ['confirmed', 'excluded', 'withdrawn'];

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string';
const list = (value) => (Array.isArray(value) ? value : []);
const upper = (value) => value.toUpperCase();

// 欄が配列でなくても、読めない記録として残す。
export const savedRequirements = (project) =>
  project.requirements === undefined ? [] : [project.requirements].flat();
const readable = (row) =>
  isRecord(row) &&
  isText(row.id) &&
  isText(row.specId) &&
  statuses.includes(row.status) &&
  isText(row.digest) &&
  (isText(row.text) || row.text === null) &&
  (isText(row.number) || row.status === 'excluded');
const shorten = (text) =>
  text.length <= textLimit ? text : text.slice(0, textLimit).toWellFormed() + '…';

const marksOf = (row) => list(row.marks).filter((mark) => isRecord(mark) && isText(mark.value));

// 要件と今の行を対応させる。文が同じ行を先に決め、残りは番号が1対1で合うときだけ結ぶ。
// それ以外は推測せず、対応する文がないものとして人に任せる。
function match(rows, units) {
  const found = new Map();
  const free = new Map(units.map((unit) => [unit.key, unit]));
  const active = rows.filter((row) => row.status === 'confirmed');
  const ended = rows.filter((row) => row.status !== 'confirmed');
  for (const row of [...active, ...ended]) {
    const unit = free.get(row.digest);
    if (!unit) continue;
    const marks = compareMarks(marksOf(row), unit.marks);
    found.set(row, { unit, marks, state: marks && !marks.shift ? 'renumbered' : 'same' });
    free.delete(row.digest);
  }
  const byCode = (items) => Map.groupBy(items, ({ code }) => (isText(code) ? upper(code) : null));
  const left = byCode(active.filter((row) => !found.has(row)));
  const open = byCode([...free.values()]);
  // 番号が同じ行の文が変わった要件。その行は、ほかの要件の引き継ぎ先にも選べる。
  const held = new Map();
  for (const [code, targets] of left) {
    const lines = open.get(code) ?? [];
    if (code === null || targets.length !== 1 || lines.length !== 1) continue;
    found.set(targets[0], { unit: lines[0], state: 'changed' });
    held.set(lines[0], targets[0]);
    free.delete(lines[0].key);
  }
  // 確定した要件の文ではない行は、どの操作の後でも引き継ぎ先に選べる。取り下げや対象外の記録が
  // 押さえたままにすると、先に別の要件として確定した行へ戻せなくなる。
  for (const row of ended) if (found.has(row)) held.set(found.get(row).unit, row);
  return { found, held, free: [...free.values()] };
}

const prefixOf = (code) => upper(code).replace(/\d+$/, '');

// 要確認の要件の、引き継ぎ先の手がかり。番号の振り直しや入れ替えで、番号だけを頼りに別の要件の
// 文を選ばせないため。決めるのは人で、自動では結ばない。
function relate(spec) {
  const { rows, found, held, free } = spec;
  const body = (text) => (text.length > textLimit ? null : bodyOf(text) || null);
  const review = rows.filter(
    (row) => row.status === 'confirmed' && ['changed', 'missing'].includes(stateOf(spec, row)),
  );
  const related = new Map();
  if (!review.length) return { related, twinOf: () => null };
  const open = [...free, ...held.keys()].sort((a, b) => a.lines[0] - b.lines[0]);
  const lines = Map.groupBy(open, ({ text }) => body(text));
  const owners = Map.groupBy(
    rows.filter(({ status, text }) => status !== 'excluded' && text !== null),
    ({ text }) => body(text),
  );
  const waiting = Map.groupBy(review, ({ text }) => body(text ?? ''));
  // 確定した時の文には列の見出しがないため、ID の列かどうかは、今の行で決める。
  const isNumber = {
    before: numberCheck(
      rows.filter(({ status }) => status === 'confirmed').map(({ text }) => text ?? ''),
    ),
    now: numberCheck((spec.units ?? []).map(({ text }) => text)),
  };
  const settled = new Set(rows.filter((row) => row.status === 'confirmed'));
  for (const row of review) settled.delete(row);
  // 今の仕様書で新しく現れた番号。あれば、番号を振り直した可能性がある。
  const source = textVersion(spec.content);
  const fresh = new Set(free.filter(({ code }) => code).map(({ code }) => prefixOf(code)));
  for (const row of settled)
    if (isText(row.code) && list(row.history).findLast((entry) => entry?.digest)?.spec === source)
      fresh.add(prefixOf(row.code));
  for (const row of review) {
    const own = body(row.text ?? '');
    const now = found.get(row)?.unit;
    const all = (own && lines.get(own)) || [];
    const twins = all.filter((unit) => unit !== now);
    const text = now && body(now.text);
    const others = (key) => (key && owners.get(key)?.filter((item) => item !== row)) || [];
    const [only] = all;
    related.set(row, {
      twins: twins.slice(0, nearLimit),
      // 番号が同じ行の文が、別の要件の文と同じ。
      owner: others(text)[0]?.number ?? null,
      // 番号を除くと同じ文の行が、別の要件として確定済み。取り下げると選べる。
      rival: others(own).find((item) => settled.has(item))?.number ?? null,
      // 1対1で合い、番号とはっきり分かる行頭だけが変わった行。人が一覧で確かめて、まとめて引き継ぐ。
      move:
        all.length === 1 &&
        waiting.get(own).length === 1 &&
        !['withdrawn', 'excluded'].includes(held.get(only)?.status) &&
        isNumber.before(row.text, only.inIdColumn) &&
        isNumber.now(only.text, only.inIdColumn)
          ? only
          : null,
    });
  }
  const clues = [...related.values()].some((row) => row.twins.length || row.owner || row.rival);
  for (const [row, clue] of related) {
    const now = found.get(row)?.unit;
    clue.doubt =
      !!now && (clues || fresh.has(prefixOf(now.code))) && !(clue.move === now && !clue.rival);
  }
  return {
    related,
    twinOf: ({ text }) => waiting.get(body(text) ?? undefined)?.[0].number ?? null,
  };
}

// 対応する文がない要件ごとに、前後の要件が同じ位置にある候補を近い順に選ぶ。
// 並べるだけで、引き継ぎ先は人が決める。free は行の順に並んでいる。
function nearby(rows, { found, free }) {
  const near = new Map();
  const after = (line) => {
    let [low, high] = [0, free.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (free[middle].lines[0] > line) high = middle;
      else low = middle + 1;
    }
    return low;
  };
  let before = 0;
  let waiting = [];
  function settle(line) {
    const [start, end] = [after(before), after(line)];
    for (const [place, row] of waiting.entries()) {
      const from = Math.max(start, Math.min(start + place, end) - nearLimit);
      near.set(
        row,
        free
          .slice(from, Math.min(end, from + 2 * nearLimit + 1))
          .map(({ key }, i) => ({ key, far: Math.abs(from + i - start - place) }))
          .sort((a, b) => a.far - b.far)
          .slice(0, nearLimit)
          .map(({ key }) => key),
      );
    }
    waiting = [];
  }
  for (const row of rows) {
    if (row.status !== 'confirmed') continue;
    const line = found.get(row)?.unit.lines[0];
    if (line === undefined) waiting.push(row);
    else {
      if (waiting.length) settle(line);
      before = line;
    }
  }
  if (waiting.length) settle(Infinity);
  return near;
}

// 案件の仕様書と、要件だけが残る削除済みの仕様書。
export function readSpecs(project) {
  const linked = linkedRequirements(project);
  const saved = savedRequirements(project).filter(readable);
  const rows = Map.groupBy(saved, (row) => row.specId);
  const specs = list(project.documents)
    .filter((doc) => doc?.type === 'SPEC')
    .map(({ id, title, content }) => ({ id, title, content, deleted: false }));
  const known = new Set(specs.map(({ id }) => id));
  for (const [id, [row]] of rows)
    if (!known.has(id))
      specs.push({
        id,
        title: isText(row.specTitle) ? row.specTitle : '',
        content: '',
        deleted: true,
      });
  return specs.map(({ content, ...spec }) => {
    const read = isText(content)
      ? readUnits(content)
      : { units: null, skipped: [], unclosed: null };
    const own = rows.get(spec.id) ?? [];
    return { ...spec, content, linked, rows: own, ...read, ...match(own, read.units ?? []) };
  });
}

export const stateOf = (spec, row) => (spec.units ? (spec.found.get(row)?.state ?? 'missing') : 'unknown');
export const unsettled = (spec) =>
  spec.rows.filter(
    (row) => row.status === 'confirmed' && !['same', 'unknown'].includes(stateOf(spec, row)),
  ).length;
// 直前にまとめて確定・対象外にした組。その後に操作したもの、タスクを結び付けたものと、仕様書の文や
// 番号が変わったものは、取り消しに巻き込まない。
function lastBatch(spec) {
  let last = null;
  for (const row of spec.rows) {
    const entry = list(row.history)[0];
    if (!isText(entry?.batch?.id) || !isText(entry.at)) continue;
    // 記録は確定した順に並ぶので、同じ時刻なら後の組を直前とする。
    if (!last || (entry.batch.id !== last.id && entry.at >= last.at))
      last = { ...entry.batch, at: entry.at, name: entry.name, rows: [] };
    if (
      last.id === entry.batch.id &&
      row.history.length === 1 &&
      !spec.linked.has(row.id) &&
      stateOf(spec, row) === 'same'
    )
      last.rows.push(row);
  }
  return last?.rows.length ? last : null;
}
function lastView(spec) {
  const last = lastBatch(spec);
  if (!last) return null;
  const { id, at, name, rows } = last;
  const confirmed = rows.filter(({ status }) => status === 'confirmed').length;
  return {
    id,
    at,
    name,
    confirmed,
    excluded: rows.length - confirmed,
    // 候補に戻して記録がなくなった行は数えない。
    kept: spec.rows.filter((row) => list(row.history)[0]?.batch?.id === id).length - rows.length,
  };
}
// 画面に示した文と記録。行の位置と、1からの連番のずれだけの違いは含めない。
const shownOf = ({ id, units, rows }) =>
  digest(
    JSON.stringify([
      id,
      units
        ?.map(({ key, marks }) => [
          key,
          ...marks.filter(({ from }) => from !== 1).map(({ value }) => value),
        ])
        .sort(([a], [b]) => (a < b ? -1 : 1)) ?? null,
      rows.map((row) => [row.id, row.status, row.digest, row.text === null, row.history?.length]),
    ]),
  );
const valuesOf = (marks) => marks.map(({ value }) => value);
const unitView = ({ key, text, code, lines, marks, hint, unclear }) => ({
  key,
  text: shorten(text),
  code,
  lines,
  marks: valuesOf(marks),
  hint,
  unclear,
});

// 取り下げた要件の文が、今は別の要件の文になっているときの番号。
function takenBy(spec) {
  const owners = new Map(
    spec.rows.filter(({ status }) => status === 'confirmed').map((row) => [row.digest, row.number]),
  );
  return ({ digest: key }) => owners.get(key) ?? null;
}

function rowView(spec, row) {
  const { unit, marks } = spec.found.get(row) ?? {};
  return {
    id: row.id,
    number: row.number ?? null,
    code: row.code ?? null,
    text: row.text,
    lines: unit?.lines ?? [],
    present: !!unit,
    key: unit?.key ?? null,
    marks: valuesOf(marksOf(row)),
    // 行に付く番号が変わったときだけ、今の番号を示す。
    nowMarks: marks ? valuesOf(unit.marks) : null,
    history: list(row.history)
      .filter(isRecord)
      .map(({ action, at, name, before }) => ({
        action,
        at,
        name,
        // null は、消した文。
        ...(isRecord(before) && before.text !== undefined && { before: before.text }),
      }))
      .reverse(),
  };
}

// 候補は表示のたびに計算し、保存しない。specId がなければ最初の仕様書を示す。
export function overview(db, project, specId) {
  const saved = savedRequirements(project);
  const specs = readSpecs(project);
  const spec = specId ? specs.find(({ id }) => id === specId) : specs[0];
  if (specId && !spec) throw new Error('仕様書が見つかりません。一覧から選び直してください。');
  const view = {
    projectId: project.id,
    signer: readName(db),
    unreadable: saved.filter((row) => !readable(row)).length,
    specId: spec?.id ?? null,
    specs: specs.map((row) => ({
      id: row.id,
      title: row.title,
      deleted: row.deleted,
      confirmed: row.rows.filter(({ status }) => status === 'confirmed').length,
      candidates: row.free.length,
      review: unsettled(row),
    })),
  };
  if (!spec) return view;
  const codes = Map.groupBy(
    (spec.units ?? []).filter(({ code }) => code),
    ({ code }) => upper(code),
  );
  const near = nearby(spec.rows, spec);
  const { related, twinOf } = relate(spec);
  const taken = takenBy(spec);
  const skipped = Map.groupBy(spec.skipped, ({ reason }) => reason);
  const pick = (status) => spec.rows.filter((row) => row.status === status);
  return {
    ...view,
    readable: !!spec.units,
    shown: shownOf(spec),
    candidates: spec.free.slice(0, candidateLimit).map((unit) => ({
      ...unitView(unit),
      duplicate: !!unit.code && codes.get(upper(unit.code)).length > 1,
      twinOf: twinOf(unit),
    })),
    rest: Math.max(0, spec.free.length - candidateLimit),
    skipped: [...skipped].map(([reason, rows]) => ({
      reason,
      count: rows.length,
      rows: rows
        .slice(0, skippedLimit)
        .map(({ line, text }) => ({ line, text: text.slice(0, 200).toWellFormed() })),
    })),
    unclosed: spec.unclosed,
    last: lastView(spec),
    // 候補ではないが、引き継ぎ先に選べる行。番号が同じ要件の「今の文」か、取り下げと対象外の行。
    held: [...spec.held].map(([unit, row]) => ({
      ...unitView(unit),
      number: row.number ?? null,
      status: row.status,
    })),
    confirmed: pick('confirmed').map((row) => {
      const state = stateOf(spec, row);
      const extra =
        state === 'changed'
          ? { now: unitView(spec.found.get(row).unit) }
          : state === 'missing'
            ? { near: near.get(row) ?? [] }
            : null;
      if (!extra) return { ...rowView(spec, row), state };
      const { twins, move, ...clue } = related.get(row);
      return {
        ...rowView(spec, row),
        state,
        ...extra,
        ...clue,
        twins: twins.map(unitView),
        move: move && unitView(move),
      };
    }),
    excluded: pick('excluded').map((row) => rowView(spec, row)),
    withdrawn: pick('withdrawn').map((row) => ({
      ...rowView(spec, row),
      takenBy: taken(row),
    })),
  };
}

const again = () => new Error('対象を確かめて、選び直してください。');

// 仕様書の番号を使い、なければ連番を付ける。使った番号は、取り下げた後も別の要件に付けない。
function numbering(project, specs) {
  const used = new Set(
    savedRequirements(project)
      .filter((row) => isText(row?.number))
      .map((row) => upper(row.number)),
  );
  const written = new Set(
    specs.flatMap(({ units }) => (units ?? []).map(({ code }) => code && upper(code))),
  );
  let n = 0;
  return ({ code }) => {
    let number = code;
    if (!code || code.length > numberLimit || used.has(upper(code)))
      do number = 'R-' + ++n;
      while (used.has(number) || written.has(number));
    used.add(upper(number));
    return number;
  };
}

function confirm(spec, { confirm: chosen, exclude }, { numberOf, stamp }) {
  if (!Array.isArray(chosen) || !Array.isArray(exclude)) throw again();
  const keys = new Set([...chosen, ...exclude]);
  const open = spec.free.slice(0, candidateLimit);
  const units = open.filter(({ key }) => keys.has(key));
  if (!keys.size || keys.size !== chosen.length + exclude.length || units.length !== keys.size)
    throw again();
  const confirmed = new Set(chosen);
  const batch = { id: randomUUID() };
  const made = units.map((unit) => {
    const status = confirmed.has(unit.key) ? 'confirmed' : 'excluded';
    return {
      line: unit.lines[0],
      row: {
        id: 'REQ-' + randomUUID(),
        specId: spec.id,
        specTitle: spec.title,
        number: status === 'confirmed' ? numberOf(unit) : null,
        code: unit.code,
        text: shorten(unit.text),
        digest: unit.key,
        marks: unit.marks,
        status,
        history: [
          stamp(status === 'confirmed' ? 'confirm' : 'exclude', { digest: unit.key, batch }),
        ],
      },
    };
  });
  // 仕様書の並びに合わせて差し込む。対応する文がない要件は、前の要件の後ろに残る。
  const rows = [];
  for (const row of spec.rows) {
    const line = spec.found.get(row)?.unit.lines[0];
    while (line !== undefined && made.length && made[0].line < line) rows.push(made.shift().row);
    rows.push(row);
  }
  return [...rows, ...made.map(({ row }) => row)];
}

// 1件の要件を変える。知らない欄は残す。
function changeOne(spec, input, statusNow, change) {
  const row = spec.rows.find(({ id, status }) => id === input.id && status === statusNow);
  if (!row) throw again();
  const next = change(row);
  return spec.rows.flatMap((other) => (other === row ? (next ? [next] : []) : [other]));
}
const signed = (row, entry, values) => ({
  ...row,
  history: [...list(row.history), entry],
  ...values,
});

// 今の文と番号に置き換える。前の内容は履歴に残し、後から何を確定していたかを確かめられるようにする。
function replace(spec, row, unit, entry) {
  const { text, digest: key, code, marks } = row;
  return signed(row, entry, {
    specTitle: spec.title,
    code: unit.code,
    text: shorten(unit.text),
    digest: unit.key,
    marks: unit.marks,
    history: [
      ...list(row.history),
      {
        ...entry,
        digest: unit.key,
        before: { ...(key !== unit.key && { text }), digest: key, code, marks },
      },
    ],
  });
}

const actions = {
  confirm,
  // 人が選んだ今の文で確定し直す。ID と画面の番号は変えない。誤って引き継いだ要件や、取り下げた
  // 要件も結び直せる。確定した要件の文の行は選べないため、2つの要件が同じ行を引き継ぐことはない。
  carry: (spec, { id, key }, { stamp }) => {
    const row = spec.rows.find((item) => item.id === id && item.status !== 'excluded');
    const unit = [...spec.free, ...spec.held.keys()].find((item) => item.key === key);
    if (!row || !unit || (row.status === 'confirmed' && row.digest === key)) throw again();
    return spec.rows.flatMap((other) =>
      other === row
        ? [{ ...replace(spec, row, unit, stamp('carry')), status: 'confirmed' }]
        : // 要件にした行に、対象外の記録を残さない。
          other.status === 'excluded' && other.digest === key
          ? []
          : [other],
    );
  },
  // 番号だけが変わったとみられる要件を、人が一覧で確かめた分だけまとめて引き継ぐ。
  carryAll: (spec, { ids }, { stamp }) => {
    const { related } = relate(spec);
    const chosen = new Set(Array.isArray(ids) ? ids : []);
    const moves = new Map([...related].filter(([row, { move }]) => move && chosen.has(row.id)));
    if (!moves.size || moves.size !== ids.length) throw again();
    return spec.rows.map((row) =>
      moves.has(row) ? replace(spec, row, moves.get(row).move, stamp('carry')) : row,
    );
  },
  // 直前にまとめて確定・対象外にした行を、候補に戻す。
  undo: (spec, { batch, count }) => {
    const last = lastBatch(spec);
    // 表示した後にタスクを結び付けると、確かめた件数と違う数を取り消すことになる。
    if (!last || last.id !== batch || (count !== undefined && count !== last.rows.length))
      throw again();
    const gone = new Set(last.rows);
    return spec.rows.filter((row) => !gone.has(row));
  },
  // 文は同じで、行の番号だけが変わった要件を、今の番号で確定し直す。
  renumber: (spec, { ids }, { stamp }) => {
    const chosen = new Set(Array.isArray(ids) ? ids : []);
    const rows = spec.rows.filter(
      (row) =>
        chosen.has(row.id) && row.status === 'confirmed' && stateOf(spec, row) === 'renumbered',
    );
    if (!rows.length || rows.length !== ids.length) throw again();
    return spec.rows.map((row) =>
      rows.includes(row) ? replace(spec, row, spec.found.get(row).unit, stamp('renumber')) : row,
    );
  },
  withdraw: (spec, input, { stamp }) =>
    changeOne(spec, input, 'confirmed', (row) =>
      signed(row, stamp('withdraw'), { status: 'withdrawn' }),
    ),
  // 取り下げた要件は確定に、対象外は候補に戻す。
  restore: (spec, input, { stamp }) =>
    spec.rows.some(({ id, status }) => id === input.id && status === 'excluded')
      ? changeOne(spec, input, 'excluded', () => null)
      : changeOne(spec, input, 'withdrawn', (row) => {
          const owner = takenBy(spec)(row);
          if (owner)
            throw new Error(
              'この文は、今は' +
                owner +
                'の要件の文です。別の行を選ぶか、先に' +
                owner +
                'を取り下げてください。',
            );
          if (row.text !== null) return signed(row, stamp('restore'), { status: 'confirmed' });
          // 文を消した要件は、同じ文が仕様書にあるときだけ、その文で戻す。
          const unit = spec.found.get(row)?.unit;
          if (!unit)
            throw new Error('文を消した要件は、同じ文が仕様書にあるときだけ確定に戻せます。');
          return { ...replace(spec, row, unit, stamp('restore')), status: 'confirmed' };
        }),
  // 誤って書いた値を消せるよう、取り下げた要件の文と、履歴に残る前の文を消す。
  // 照合値は、候補に二重に出さないため残す。
  erase: (spec, input, { stamp }) =>
    changeOne(spec, input, 'withdrawn', (row) => {
      if (row.text === null) throw again();
      const history = list(row.history).map((entry) =>
        isText(entry?.before?.text) ? { ...entry, before: { ...entry.before, text: null } } : entry,
      );
      return signed({ ...row, history }, stamp('erase'), { text: null });
    }),
};

// 確定、対象外、引き継ぎ、取り下げは人が画面で行う。資料・タスク・索引には触れない。
// 触れると、レビューやテストの結果が古い扱いになる。
export function editRequirements(db, project, input) {
  if (!Object.hasOwn(actions, input?.action)) throw new Error('不明な操作です。');
  const specs = readSpecs(project);
  const spec = specs.find(({ id }) => id === input.specId);
  if (!spec) throw new Error('仕様書が見つかりません。一覧から選び直してください。');
  if (!spec.units) throw new Error('仕様書の本文を読めないため、操作できません。');
  if (input.shown !== shownOf(spec))
    throw new Error('表示した後に、仕様書か要件が変わりました。読み込み直して確かめてください。');
  const at = new Date().toISOString();
  const name = readName(db);
  // どの本文を見て操作したかを照合値で残す。
  const source = spec.deleted ? null : textVersion(spec.content);
  const rows = actions[input.action](spec, input, {
    numberOf: numbering(project, specs),
    stamp: (action, more) => ({ action, at, name, spec: source, ...more }),
  });
  const own = new Set(spec.rows);
  project.requirements = [...savedRequirements(project).filter((row) => !own.has(row)), ...rows];
}
