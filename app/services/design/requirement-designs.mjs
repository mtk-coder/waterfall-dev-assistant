import { digest } from '../../core/patch.mjs';
import { comparable, textVersion } from '../../core/version.mjs';
import { sourceRows, undecided } from '../tasks/materials.mjs';
import { readLinks } from './requirement-links.mjs';
import { codesIn, readUnits } from './requirement-rows.mjs';
import { readSpecs, savedRequirements, stateOf } from './requirements.mjs';
import { designChecks } from './spec-checks.mjs';

// 要件と設計書の対応。設計書の本文にある要件の番号と、人が選んだ分から、表示のたびに計算する。
// 番号があっても確かでなければ「あり」とせず、「要再確認」として人に確かめてもらう。
export const [covered, doubtful, uncovered] = ['あり', '要再確認', 'なし'];
export const column = 'design';
const isText = (value) => typeof value === 'string';
const list = (value) => (Array.isArray(value) ? value : []);
const upper = (value) => value.toUpperCase();
export const confirmedRows = (spec) => spec.rows.filter(({ status }) => status === 'confirmed');

// 番号の近くにあると、その要件を設計したとは言えない言葉。
const denial =
  /対象外|対象に(?:し|含め)(?:ない|ません)|対象とは?し(?:ない|ません)|扱(?:わない|いません|わず)|含(?:まない|みません|まず|めない|めません|めず)|除外|別途|別紙|別の設計書|見送|保留|未対応|未設計|廃止|取り下げ/;
const denied = (text) => denial.test(text) || undecided(text);
// 「次の要件は扱わない：」のように、後の行をまとめて除く前置き。
const preface = /[:：]$|(?:次|以下|下記)[のは]/;
const hiddenRows = new Set(['コードの囲みの中', 'コメントの中']);
const mentionReasons = {
  hidden: '番号が、コードの囲みかコメントの中だけにあります。',
  denied: '番号の近くに「対象外」「別途」「未定」などの言葉があります。',
};

// 設計書の本文にある番号ごとに、行番号と、確かでない理由を返す。1か所でも確かなら reason は null。
export function readMentions(content) {
  const { units, skipped } = readUnits(content);
  const levels = new Map();
  for (const { line, raw } of sourceRows(content, Infinity)) {
    const mark = /^\s*(#{1,6})(?=\s)/.exec(raw)?.[1];
    if (mark) levels.set(line, mark.length);
  }
  const rows = [
    ...units.flatMap(({ lines, text }) => lines.map((line) => ({ line, text }))),
    ...skipped.map(({ line, text, reason }) => ({ line, text, hidden: hiddenRows.has(reason) })),
  ].sort((a, b) => a.line - b.line);
  const found = new Map();
  let headings = [],
    excluded = false;
  for (const { line, text, hidden } of rows) {
    const level = hidden ? undefined : levels.get(line);
    if (level) {
      headings = headings.filter((heading) => heading.level < level);
      excluded = false;
    }
    const outside = excluded || headings.some((heading) => heading.denied);
    for (const part of text.split(/(?<=[。\n])/))
      for (const code of codesIn(part)) {
        const reason = hidden
          ? mentionReasons.hidden
          : outside || denied(part)
            ? mentionReasons.denied
            : null;
        const old = found.get(code);
        if (!old) found.set(code, { reason, lines: [line] });
        else {
          old.reason &&= reason;
          if (old.lines.at(-1) !== line) old.lines.push(line);
        }
      }
    if (level) headings.push({ level, denied: denied(text) });
    else if (!hidden && denied(text) && preface.test(text) && !codesIn(text).length) excluded = true;
  }
  return found;
}

// 仕様書の中で、番号ごとに、その番号を持つ要件か行。前に使っていた番号も含める。番号を振り直すと、
// 同じ番号が別の要件を指すことがあるため、2つ以上あれば、どちらかを推測しない。
function claimsOf(spec) {
  const claims = new Map();
  const claim = (code, owner) => {
    if (!isText(code) || !code) return;
    if (!claims.has(upper(code))) claims.set(upper(code), new Set());
    claims.get(upper(code)).add(owner);
  };
  const owners = new Map();
  for (const row of spec.rows) {
    const unit = spec.found.get(row)?.unit;
    if (row.status === 'excluded') continue;
    if (unit) owners.set(unit, row);
    for (const code of [row.number, row.code, ...list(row.history).map((old) => old?.before?.code)])
      claim(code, row);
  }
  for (const unit of spec.units ?? []) claim(unit.code, owners.get(unit) ?? unit);
  return claims;
}

// 要件の文が変わった後に、設計書を見直した記録があるか。文が変わっていなければ true。
// 見直した記録には、設計書の「仕様書との確認」を使う。
function reviewed(project, design, spec, row) {
  const last = list(row.history).findLast(
    (entry) => isText(entry?.before?.digest) && entry.before.digest !== entry.digest,
  );
  if (!last) return true;
  const saved = project.designChecks?.[design.id];
  const record = saved?.projectId === project.id ? saved.specs?.[spec.id] : null;
  if (!isText(record?.version)) return false;
  return (
    record.version === last.spec ||
    (spec.units && record.version === textVersion(spec.content)) ||
    (isText(record.confirmedAt) && isText(last.at) && record.confirmedAt > last.at)
  );
}

export const settled = ({ kind }) => kind === 'automatic' || kind === 'manual';
const reasons = {
  state: '要件の文が変わったか、仕様書にないため、先に「要件の一覧」で確かめます。',
  shared: '同じ番号を、ほかの要件か、確定していない行でも使っているか、前に使っていました。',
  changed: '要件の文が変わった後に、この設計書を見直した記録がありません。',
  moved: '設計書を選んだ後に、要件の文が変わりました。',
  empty: '設計書の本文がありません。',
};

// 確定した要件ごとの、設計書との対応。specs は、読み込み済みの readSpecs の結果。
// kind は automatic が本文の番号、manual が人の選択、unsure が確認待ち、excluded が人が扱わないと決めた分。
export function requirementDesigns(project, specs) {
  const relations = new Map();
  const scopes = new Map();
  const result = {
    ...{ specs: [], scopes, unreadable: 0 },
    of: (row) => relations.get(row) ?? new Map(),
    links: () => new Map(),
  };
  // 要件を使っていない案件では、仕様書も設計書も読まない。
  if (!savedRequirements(project).some((row) => row?.status === 'confirmed')) return result;
  result.specs = specs ?? readSpecs(project);
  const byId = new Map(result.specs.filter(({ deleted }) => !deleted).map((spec) => [spec.id, spec]));
  const claims = new Map();
  const claimsIn = (spec, code) => {
    if (!claims.has(spec)) claims.set(spec, claimsOf(spec));
    return claims.get(spec).get(code) ?? [];
  };
  const links = readLinks(project, column);
  Object.assign(result, { unreadable: links.unreadable, links: links.of });
  const { documents, tracked } = designChecks(project);
  for (const design of documents) {
    if (design.type !== 'DESIGN' || !isText(design.id)) continue;
    const mine = tracked(design).flatMap((id) => byId.get(id) ?? []);
    const body = isText(design.content) && design.content.trim() ? design.content : null;
    const specOf = new Map(mine.flatMap((spec) => confirmedRows(spec).map((row) => [row, spec])));
    const mentions = body ? readMentions(body) : new Map();
    scopes.set(design.id, { design, specs: mine, mentions });
    const own = new Map();
    for (const [code, { reason, lines }] of mentions) {
      const owners = new Set(mine.flatMap((spec) => [...claimsIn(spec, code)]));
      for (const row of owners) {
        if (!specOf.has(row)) continue;
        const why =
          reason ??
          (owners.size > 1 ? reasons.shared : null) ??
          (reviewed(project, design, specOf.get(row), row) ? null : reasons.changed);
        const old = own.get(row);
        const all = [...new Set([...(old?.lines ?? []), ...lines])].sort((a, b) => a - b);
        if (!why || old?.kind === 'automatic') own.set(row, { kind: 'automatic', lines: all });
        else own.set(row, { kind: 'unsure', reason: old?.reason ?? why, lines: all });
      }
    }
    for (const [row, spec] of specOf) {
      const link = links.of(row.id).get(design.id);
      const now = own.get(row);
      let relation = now;
      if (link && link.status !== 'cleared') {
        const same = link.digest === row.digest;
        const kind = { linked: 'manual', excluded: 'excluded' }[link.status];
        if (same && kind === 'manual' && !body) relation = { kind: 'unsure', reason: reasons.empty };
        else if (same) relation = { kind };
        else if (!now && kind === 'manual') relation = { kind: 'unsure', reason: reasons.moved };
        if (relation) relation = { ...relation, lines: now?.lines ?? [], link };
      }
      if (!relation) continue;
      if (relation.kind !== 'excluded' && stateOf(spec, row) !== 'same')
        relation = { ...relation, kind: 'unsure', reason: reasons.state };
      if (!relations.has(row)) relations.set(row, new Map());
      relations.get(row).set(design.id, relation);
    }
  }
  return result;
}

// 要件1件の設計の状態。確かな設計書が1つでもあれば「あり」とする。
export function designState(relations) {
  const all = [...relations.values()];
  if (all.some(settled)) return covered;
  return all.some(({ kind }) => kind === 'unsure') ? doubtful : uncovered;
}

// 工程完了チェックの根拠。要件を確定した仕様書ごとに1行で示す。確定していない案件では何も返さない。
// items は確定した要件、found は設計がないか、確かめる要件。文や番号は含めない。
export function requirementEvidence(project) {
  const found = requirementDesigns(project);
  return found.specs.flatMap((spec) => {
    const rows = spec.deleted ? [] : confirmedRows(spec);
    if (!rows.length) return [];
    const states = rows.map((row) => designState(found.of(row)));
    const count = (state) => states.filter((other) => other === state).length;
    const [none, doubt] = [count(uncovered), count(doubtful)];
    const left = [none && '設計なし ' + none + '件', doubt && '要再確認 ' + doubt + '件'];
    return {
      kind: 'requirementDesign',
      state: doubt ? '要再確認' : none ? '不足' : '確認済み',
      reason: [
        '要件 ' + rows.length + '件' + (none || doubt ? '中' : 'すべてに設計あり'),
        ...left.filter(Boolean),
      ].join('、'),
      id: spec.id,
      items: rows.map(({ id, digest: text }) => [id, text]),
      found: rows.flatMap(({ id }, i) => (states[i] === covered ? [] : [[id, states[i]]])),
    };
  });
}

// 基準の版に残す要件の一覧。text は後から読む文章、value は変わったかを比べる照合値。
// 見出しや言い回しをアプリの更新で変えても「変更あり」にしないよう、中身だけで比べる。
export function requirementList(project) {
  const saved = savedRequirements(project);
  if (!saved.length) return { text: '確定した要件はありません。', value: digest('[]') };
  const specs = readSpecs(project);
  const found = requirementDesigns(project, specs);
  const titles = new Map(list(project.documents).map((doc) => [doc?.id, doc?.title]));
  const values = [];
  const blocks = specs.flatMap((spec) => {
    const rows = spec.rows.filter(({ status }) => status !== 'excluded');
    if (!rows.length) return [];
    const lines = rows.map((row) => {
      const { id, number, status, digest: key, text } = row;
      const active = status === 'confirmed';
      const same = stateOf(spec, row) === 'same';
      const related = [...found.of(row)].filter(([, { kind }]) => kind !== 'excluded');
      const designs = related.map(([design, relation]) => [design, settled(relation)]);
      values.push([spec.id, id, number, status, key, text === null, active && same, designs.sort()]);
      // 記録では長い文を省いているため、今の仕様書にあれば全文を残す。
      const full = text !== null && same ? spec.found.get(row).unit.text : text;
      const named = designs.map(
        ([design, sure]) =>
          '「' + (titles.get(design) ?? '') + '」（' + design + '）' + (sure ? '' : '　要再確認'),
      );
      return [
        number + '　' + (active ? '確定' : '取り下げ') + (active && !same ? '（文の確認が必要）' : ''),
        ...comparable(full ?? '（文は消去済み）').split('\n'),
        'ID　' + id,
        ...(active ? ['設計書　' + (named.join('、') || 'なし')] : []),
      ].join('\n  ');
    });
    const title = '仕様書「' + spec.title + '」（' + spec.id + '）' + (spec.deleted ? '　削除済み' : '');
    return [[title, ...lines].join('\n\n')];
  });
  const unreadable = saved.length - specs.reduce((sum, { rows }) => sum + rows.length, 0);
  if (unreadable) blocks.push('読めない要件の記録　' + unreadable + '件');
  values.sort(([, a], [, b]) => (a < b ? -1 : 1));
  return {
    text: blocks.join('\n\n') || '確定した要件はありません。',
    value: digest(JSON.stringify(unreadable ? [values, unreadable] : values)),
  };
}
