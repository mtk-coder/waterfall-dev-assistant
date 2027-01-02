import { digest } from '../../core/patch.mjs';
import { createPlan, registerStep } from '../design/catalog.mjs';
import { readUnits } from '../design/requirement-rows.mjs';
import { changeTasks, indexTask } from './plan.mjs';

// 長大な資料の派生データを制限し、残りは人が確認する。
const limit = 256;
function shorten(text, length) {
  return text.length <= length ? text : text.slice(0, length).toWellFormed() + '…';
}

// タスクに残す元の行。要件との照合でも同じ形にして比べる。
export const excerptOf = (raw) => shorten(raw.trim(), 1200);

// Excel 取込の TSV は引用されたセル内にも改行を含む。要件の一覧は maxLine を変えて全行を読む。
export function* sourceRows(content, maxLine = 10000) {
  let start = 1,
    line = 0,
    joined = '',
    quoted = false;
  for (const [raw] of content.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
    if (!raw) break;
    line++;
    if (line > maxLine) {
      yield { line, raw: '' };
      return;
    }
    if (raw.includes('"')) {
      for (let i = 0; i < raw.length; i++) {
        if (raw[i] !== '"') continue;
        if (!quoted) quoted = i === 0 || raw[i - 1] === '\t';
        else if (raw[i + 1] === '"') i++;
        else quoted = false;
      }
    }
    joined += raw;
    if (quoted) continue;
    yield { line: start, raw: joined };
    start = line + 1;
    joined = '';
  }
  if (joined) yield { line: start, raw: joined };
}

export const undecided = (text) => /未定|未確定|要確認|不明|TBD|[?？]|\[数式\]/i.test(text);

const textOf = (value) =>
  value
    .replace(/^(?:[-*+・]|\d+[.)])\s*(?:\[[ xX]\]\s*)?/, '')
    .replace(/^\||\|$/g, '')
    .trim()
    .split(/[|\t]+/)
    .map((s) =>
      s
        .trim()
        .replace(/^"([\s\S]*)"$/, '$1')
        .replaceAll('""', '"'),
    )
    .join(' / ');
// 元の行から自動で作った時の作業内容。後から書き換えたかを確かめるために使う。
export const workOf = (raw) => shorten(textOf(raw.trim()), 1200);
const headOf = (text) => shorten(text.replace(/[\r\n]+/g, ' '), 72);
// 同じく、前置きの「要確認：」などを除いた題名。
export const titleOf = (raw) => headOf(textOf(raw.trim()));
// 特定の行からではなく、残りの行や空の仕様書から作ったタスクの題名。
const wholeTitles = {
  overflow: '要確認：残りの要件を分割する',
  empty: '要確認：仕様の作業内容を確認する',
};
export const fromWhole = ({ excerpt }) => Object.values(wholeTitles).includes(excerpt);

function units(content) {
  const rows = new Map();
  let fence = false;
  for (const { raw, line } of sourceRows(content)) {
    if (line > 10000 || rows.size >= limit) {
      rows.set('overflow', {
        line,
        title: wholeTitles.overflow,
        description: '元資料の残りを確認してください。',
      });
      break;
    }
    const value = raw.trim();
    if (/^(`{3}|~~~)/.test(value)) fence = !fence;
    if (!value || fence || /^(?:#|~~~|`{3}|<!--|[-| :]+$)/.test(value)) continue;
    const text = textOf(value);
    if (!text || /^(?:ID|番号|No\.?|要件ID|項番|要件|項目) \/ /i.test(text)) continue;
    const code = /^(?:[A-Z]+[-_]\d+|要件[-ー]?\d+)(?=\s|[:：])/i.exec(text)?.[0];
    const key = code ?? digest(text);
    if (rows.has(key)) {
      const prior = rows.get(key);
      if (code && prior.description !== text && !prior.title.startsWith('要確認：'))
        prior.title = '要確認：要件IDの重複 ・ ' + prior.title;
      continue;
    }
    const unclear = text.length > 1200 || undecided(text);
    rows.set(key, {
      line,
      anonymous: !code,
      excerpt: excerptOf(value),
      title: (unclear ? '要確認：' : '') + headOf(text),
      description: shorten(text, 1200),
    });
  }
  if (!rows.size)
    rows.set('empty', {
      line: 1,
      title: wholeTitles.empty,
      description: '具体的な要件を元資料で確認してください。',
    });
  return rows;
}

export function generationResult(
  project,
  item,
  plans = project.plans?.filter((p) => p.material) ?? [],
  count = 0,
) {
  return {
    ...item,
    taskGeneration: {
      projectId: project.id,
      count,
      planIds: plans.map((p) => p.id),
      planTitles: plans.map((p) => p.title),
    },
  };
}

// 既存の保存ロック内で、検証・正本・生成結果・再送記録をまとめて確定する。
export function registerOnce(project, kind, body, registrationId, save) {
  if (body.action !== 'create') return save();
  const fingerprint = digest(JSON.stringify([kind, body]));
  // 旧クライアントの仕様作成は完全に同じ要求だけを再送とみなす。
  if (registrationId === undefined && kind !== 'spec') return save();
  if (registrationId !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(registrationId))
    throw new Error('登録操作IDが不正です。');
  const key = registrationId === undefined ? 'legacy:' + fingerprint : registrationId;
  const previous = project.registrations?.find((r) => r.key === key);
  if (previous) {
    const rows =
      kind === 'spec'
        ? project.documents
        : kind === 'rule'
          ? project.aiRules?.rules
          : project.checklists;
    const item = rows?.find((row) => row.id === previous.id);
    if (
      previous.fingerprint !== fingerprint ||
      !item ||
      digest(JSON.stringify(item)) !== previous.saved
    )
      throw new Error('登録操作の内容が異なるか、資料が変更されています。再読込してください。');
    const plans =
      kind === 'spec'
        ? project.plans.filter((p) => p.material && p.sourceIds[0] === item.id)
        : undefined;
    return generationResult(project, item, plans);
  }
  const result = save();
  const saved = { ...result };
  delete saved.taskGeneration;
  (project.registrations ??= []).push({
    key,
    fingerprint,
    id: result.id,
    saved: digest(JSON.stringify(saved)),
  });
  return result;
}

export function generateSpec(project, doc, previous, trace) {
  let plan = project.plans?.find((p) => p.material && p.sourceIds[0] === doc.id);
  if (previous?.content === doc.content) return generationResult(project, doc, plan ? [plan] : []);
  const before = previous?.content ? units(previous.content) : new Map();
  const next = units(doc.content);
  const known = new Set(plan?.material.keys ?? before.keys());
  // 消えた行との対応を推測しない。新旧の対応が不明な行はすべて未着手で残す。
  const removed = [...before].some(([key, row]) => row.anonymous && !next.has(key));
  const added = [];
  for (const [key, row] of next) {
    if (known.has(key)) continue;
    known.add(key);
    if (removed && row.anonymous && !row.title.startsWith('要確認：'))
      row.title = '要確認：' + row.title;
    added.push(row);
  }
  if (plan) {
    plan.material.keys = [...known];
    // 既存の作業には触れず、当初の抜粋と現行仕様の照合を促す。
    if ([...before].some(([key, row]) => row.description !== next.get(key)?.description))
      plan.material.review = true;
  }
  if (!added.length) return generationResult(project, doc, plan ? [plan] : []);
  let steps;
  if (!plan) {
    plan = createPlan(
      project,
      { title: '仕様から自動作成 ・ ' + shorten(doc.title, 80), sourceIds: [doc.id], steps: added },
      trace,
    );
    plan.material = { keys: [...known] };
    steps = plan.steps;
  } else {
    steps = added.map(({ title }) => ({ id: trace.createId('STEP'), title, dependsOn: [] }));
    for (const step of steps) registerStep(project, plan, step, trace);
    plan.steps.push(...steps);
  }
  const tasks = changeTasks({ ...plan, steps }, [], { action: 'generate' }, trace.createId);
  // 表の行の先頭の数が番号か値かは、見出しで決まる。後で見出しが変わっても同じ文の要件と
  // 照合できるよう、作った時に要件として読んだ文の照合値を残す。
  const digests = new Map(
    readUnits(doc.content).units.flatMap(({ key, lines }) => lines.map((line) => [line, key])),
  );
  for (const [i, task] of tasks.entries()) {
    const { description, line, excerpt, title } = added[i];
    task.description = description;
    task.origin = {
      line,
      excerpt: excerpt ?? title,
      ...(excerpt && digests.has(line) && { digest: digests.get(line) }),
    };
    indexTask(project, task, trace, true);
  }
  (project.tasks ??= []).push(...tasks);
  return generationResult(project, doc, [plan], tasks.length);
}
