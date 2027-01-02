import { comparable, textVersion } from '../../core/version.mjs';
import { sourceRows, undecided } from '../tasks/materials.mjs';

// 仕様書の行を、要件の文として読む。タスクの自動作成とは読み方を分ける。タスクは行頭の
// 「1.」などを空白がなくても外すため、「1.5秒」が「5秒」になる。要件では、値が欠けないことを
// 優先し、外した番号も marks に残す。

const numberColumn = /^(?:番号|No\.?|項番|連番|通番|#)$/i;
const idColumn = /^(?:ID|要件ID)$/i;
// 列の数を、値ではなく番号とみなす見出し。
const codeColumn = /^(?:(?:要件|機能)?ID|(?:要件|機能)番号)$/i;
// 値の行のこともある見出し。候補に出し、初めはチェックしない。
const maybeColumn = /^(?:要件番号|機能ID|機能番号|要件|項目)$/i;
const fenceLine = /^(`{3,}|~{3,})[^`]*$/;
const ruler = /^[-| :]+$/;
const normal = (text) => text.normalize('NFKC');

// 番号のように見えるが、規格や方式の名前であるもの。
const standards =
  /^(?:UTF|SHA|MD|ISO|IEC|JIS|RFC|IEEE|AES|RSA|DES|HTTP|TLS|SSL|CP|WINDOWS|SHIFT|EUC|UTC|GMT|WCAG|ECMA|ES|USB|COVID)(?![A-Z])/i;
const letterCode = '(?:[A-Z]+[-_])*[A-Z]+[-_]?\\d+(?:[-_.]\\d+)*';
const wordCode = '要件[-ー]?\\d+';
const codeHead = new RegExp(
  '^[[【(*]{0,3}(' + letterCode + '|' + wordCode + ')[\\])】*]{0,3}(?=[\\s:、,/]|$)',
  'i',
);
// 「A4」「MP3」などと区別するため、区切りのない番号は3桁以上とする。
const isCode = (code) => !standards.test(code) && /[-_ー]|\d{3}|^要件/.test(code);
function codeOf(text) {
  const code = codeHead.exec(normal(text.slice(0, 80)))?.[1];
  return code && isCode(code) ? code : null;
}
// 行頭の番号と、残りの文。引き継ぎ先を探す手がかりだけに使い、変更の判定には使わない。
function splitHead(text) {
  // 丸数字は、正規化すると続く値と見分けられなくなるため、先に外す。
  const full = normal(text.replace(/^[①-⑳]\s*/, ''));
  const code = codeOf(text) && codeHead.exec(full)?.[0];
  const head =
    code || /^(?:#?\d+(?:[.-]\d+)*[.)]?(?=\s)|\d+[.)](?=[^\d\s])|\(\d+\))/.exec(full)?.[0] || '';
  return { code: !!code, head, body: full.slice(head.length).replace(/^[\s:、,/]+/, '') };
}
export const bodyOf = (text) => splitHead(text).body;
const valueUnit =
  /^(?:[%℃°]|[a-z]{1,3}(?![a-z])|[秒分時日週月年件円人個回本台倍行割点枚度]|か月|文字|ページ|以[上下内]|未満|まで|ミリ|キロ|メガ|ギガ)/i;
// 文の途中にある番号を、行頭の番号と同じ形で、大文字にそろえて返す。設計書の本文から要件の番号を
// 探すために使う。「R-12」を「R-1」と、「R-1.5」を「R-1」と読まないよう、前後の続きまで確かめる。
const codeInText = new RegExp(
  '(?<![A-Za-z0-9_]|[A-Za-z0-9]-)(?:' +
    letterCode +
    ')(?![A-Za-z0-9_]|[-.][A-Za-z0-9])|(?<!\\p{Script=Han})' +
    wordCode +
    '(?![A-Za-z0-9_]|[-.][A-Za-z0-9])',
  'giu',
);
const addresses = /(?<![a-z\d+.-])[a-z][a-z\d+.-]{1,20}:\/\/[^\s「」（）]+/gi;
export function codesIn(text) {
  // 番号に続く丸数字や上付きの数字は、正規化すると番号の一部に見えるため、先に外す。
  const full = normal(text.replace(/\p{No}/gu, ' ').replace(addresses, ' '));
  const found = new Set();
  for (const { 0: code, index } of full.matchAll(codeInText)) {
    const rest = full.slice(index + code.length, index + code.length + 8);
    // 「要件3件」「要件5つ」は件数。
    if (/^要件/.test(code) && (valueUnit.test(rest) || rest.startsWith('つ'))) continue;
    if (isCode(code)) found.add(code.toUpperCase());
  }
  return [...found];
}
// 行頭が、値ではなく番号とはっきり分かるかを返す関数を作る。まとめて引き継ぐ対象を選ぶために使う。
// 「REQ-1」「(1)」「①」「#1」と、ID の列の数は番号とみなす。「1.1」「1-2」は値と同じ形なので、
// 隣の番号の行がほかにあり、同じ番号の行がないときだけにする。「12 桁」などの数だけの行頭は含めない。
export function numberCheck(texts) {
  const levelOf = (head) => /^((?:\d+[.-])+)(\d+)[.)]?$/.exec(head);
  const counts = new Map();
  for (const text of texts) {
    const level = levelOf(splitHead(text).head);
    if (level) counts.set(level[1] + level[2], (counts.get(level[1] + level[2]) ?? 0) + 1);
  }
  return (text, inIdColumn = false) => {
    const { code, head, body } = splitHead(text);
    if (!head || code || /^[(#]/.test(head)) return true;
    const level = levelOf(head);
    if (!level) return inIdColumn;
    const [, parent, last] = level;
    return (
      inIdColumn ||
      (!valueUnit.test(body) &&
        counts.get(parent + last) === 1 &&
        [-1, 1].some((step) => counts.has(parent + (Number(last) + step))))
    );
  };
}

const unquote = (cell) => /^"((?:[^"]|"")*)"$/.exec(cell)?.[1].replaceAll('""', '"') ?? cell;
// 空の欄も残す。詰めると、値が別の列へ移った変更を見落とす。
function cellsOf(raw, piped) {
  const cells = piped
    ? raw
        .trim()
        .replace(/^\||(?<!\\)\|$/g, '')
        .split(/(?<!\\)\|/)
    : Array.from(
        raw.replace(/[\r\n]+$/, '').matchAll(/("(?:[^"]|"")*"|[^\t]*)(?:\t|$)/g),
        ([, cell]) => cell,
      );
  const read = cells.map((cell) => (piped ? cell.trim() : unquote(cell.trim())));
  while (read.length && !read.at(-1)) read.pop();
  return read;
}

// 行番号の並び。1ずつ増えていれば、始まりの番号を from に残す。始まりが同じ連番どうしの違いは
// 行の挿入や移動によるずれとみなせる。乱れた並びの from は null で、ずれとはみなさない。
function sequence(value, before) {
  const number = Number(normal(value));
  return { from: number === before?.last + 1 ? before.from : number, last: number, gap: false };
}
function extend(run, value) {
  const number = Number(normal(value));
  if (number !== run.last + 1) run.from = null;
  run.last = number;
}

// 候補に含めない行も、理由を付けて skip として返す。黙って除くと、要件の行を見落とす。
function* readRows(content) {
  const rows = [...sourceRows(content, Infinity)];
  const closing = rows.findLastIndex(({ raw }) => raw.includes('-->'));
  const isRuler = (row) =>
    !!row && /\|/.test(row.raw) && /-/.test(row.raw) && ruler.test(row.raw.trim());
  const lists = new Map();
  let fence = null,
    opened,
    comment = false,
    block = null,
    table;
  for (const [i, { line, raw }] of rows.entries()) {
    let value = raw.trim();
    if (comment) {
      const end = value.indexOf('-->');
      if (end < 0) {
        if (value) yield { line, skip: 'コメントの中', text: value };
        continue;
      }
      if (end) yield { line, skip: 'コメントの中', text: value.slice(0, end) };
      comment = false;
      value = value.slice(end + 3).trim();
    }
    const mark = fenceLine.exec(value)?.[1];
    if (mark && (!fence || mark[0] === fence)) {
      fence = fence ? null : mark[0];
      opened = line;
      block = null;
      continue;
    }
    if (fence) {
      if (value) yield { line, skip: 'コードの囲みの中', text: value };
      continue;
    }
    if (value.startsWith('<!--')) {
      const end = value.indexOf('-->');
      // 閉じていないコメントは、残りの行を隠さないよう、この行だけを除く。
      comment = end < 0 && i < closing;
      const inner = value.slice(4, end < 0 ? undefined : end).trim();
      if (inner) yield { line, skip: 'コメントの中', text: inner };
      value = end < 0 ? '' : value.slice(end + 3).trim();
    }
    if (!value) {
      for (const run of lists.values()) run.gap = true;
      block = null;
      continue;
    }
    if (ruler.test(value)) continue;

    const headed = value.includes('|') && isRuler(rows[i + 1]);
    const piped = value.startsWith('|') || headed || (!!block?.piped && value.includes('|'));
    const tabbed = !piped && raw.includes('\t') && (value.includes('\t') || !!block);
    if (!piped && !tabbed) block = null;

    const marks = [];
    let inIdColumn = false;
    let hint = null;
    // 「#1 …」は見出しではない。番号付きの見出しは、要件のこともあるため候補に出す。
    if (!block && /^#(?!\t|\d)/.test(value)) {
      const title = value.replace(/^#+\s*/, '').replace(/\s+#+$/, '');
      if (!codeOf(title)) {
        if (!/^\d+(?:\.\d+)+\.?\s/.test(normal(title))) {
          if (title) yield { line, skip: '章の見出し', text: title };
          continue;
        }
        hint = '章の見出し';
      }
      value = title;
    }
    let cells = [value];
    if (piped || tabbed) {
      cells = cellsOf(value === raw.trim() ? raw : value, piped);
      const margin = cells.findIndex((cell) => cell);
      if (margin < 0) continue;
      const first = normal(cells[margin]);
      const start = !block || headed || block.piped !== piped;
      if (start) block = { piped, margin: piped ? 0 : margin, number: -1, run: null, ids: false };
      const named = cells.length > margin + 1;
      // 項目名が「ID」や「番号」の値の行を隠さない。見出しとみなすのは表の最初の行だけにし、
      // 途中の「No」などは候補に残して示す。
      const numbered = named && numberColumn.test(first) && (start || tabbed);
      if (numbered) {
        block.number = margin;
        block.run = null;
      }
      if (start) block.ids = named && codeColumn.test(first);
      const known =
        numbered || (named && start && (idColumn.test(first) || maybeColumn.test(first)));
      if (known || (start && headed)) {
        const sure = start && !maybeColumn.test(first) && (numbered || idColumn.test(first));
        if (sure && !cells.slice(margin + 1).some((cell) => /\d/.test(normal(cell)))) {
          yield { line, skip: '表の見出し', text: cells.slice(margin).join(' / ') };
          continue;
        }
        hint = '表の見出し';
      } else if (/\p{L}/u.test(first) && !/\d/.test(first)) block.ids = false;
      inIdColumn = block.ids && margin === block.margin;
      let cut = Math.min(block.margin, margin);
      if (block.number >= 0 && !hint) {
        const cell = cells[block.number] ?? '';
        const number = /^(\d+)\.?$/.exec(normal(cell))?.[1];
        if (number && margin === block.number && cells.length > margin + 1) {
          if (block.run) extend(block.run, number);
          else table = block.run = sequence(number, table);
          marks.push({ value: cell, run: block.run });
          cells[block.number] = '';
        } else if (margin === block.number && /[\p{L}]/u.test(first) && !/\d/.test(first)) {
          // 番号の列に言葉だけがある行からは、別の表とみなす。見出しを引き継がない。
          block.number = -1;
        }
        // 番号の列そのものは、空でも文に含めない。
        if (cells[block.number] === '') cut = block.number + 1;
      }
      cells = cells.slice(cut);
    }

    const plain = !piped && !tabbed;
    if (plain && /\n|""/.test(value)) cells[0] = unquote(value);
    const indent = raw.length - raw.trimStart().length;
    let style = '';
    if (!marks.length && !hint) {
      if (plain) cells[0] = cells[0].replace(/^(?:[-*+][ \u3000]+|・\s*)(?=\S)/, '');
      // 「1.検索」も番号とみなす。「1.5秒」や「3.x系」は値のこともあるため、かなと漢字が続くときだけ。
      const list =
        /^([\d０-９]+)([.)．）])(?:[ \u3000]+(?=\S)|$|(?=[「『【\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]))/u.exec(
          cells[0],
        );
      if (list && (list[0].length < cells[0].length || cells.length > 1)) {
        style = normal(list[2]);
        const key = indent + style;
        const old = lists.get(key);
        // 空行を挟んで1に戻れば、別のリストとみなす。
        const same = old && !old.closed && !(old.gap && Number(normal(list[1])) === 1);
        const run = same ? old : sequence(list[1], old);
        if (same) extend(run, list[1]);
        run.gap = false;
        lists.set(key, run);
        marks.push({ value: list[1], run });
        cells[0] = cells[0].slice(list[0].length);
        if (!cells[0]) cells.shift();
      }
      if (plain) cells[0] = cells[0].replace(/^\[[ xX]\]\s*(?=\S)/, '');
    }
    for (const [key, run] of lists)
      if (parseInt(key) >= indent && key !== indent + style) run.closed = true;

    const text = comparable(cells.join(' / ').trim());
    if (!text) continue;
    if (/^!\[[^\]]*\]\([^)]*\)$/.test(text)) hint = '画像';
    if (/^\[[^\]]*\]\(#[^)]*\)$/.test(text)) hint = '目次のリンク';
    // 欄の区切りも照合に含める。1つの欄だけなら、文の照合値と同じになる。
    yield { line, text, key: textVersion(cells.join('\t')), hint, marks, inIdColumn };
  }
  if (fence) yield { unclosed: opened };
}

// 同じ文が何行あっても1件とし、行番号と、外した番号を並べる。
// skipped は候補に含めない行、unclosed は閉じていないコードの囲みが始まる行。
export function readUnits(content) {
  const units = new Map();
  const skipped = [];
  let unclosed = null;
  for (const row of readRows(content)) {
    const { line, text, key, hint, marks, inIdColumn, skip, unclosed: start } = row;
    if (start) unclosed = start;
    if (skip) skipped.push({ line, reason: skip, text });
    if (start || skip) continue;
    const same = units.get(key);
    if (same) {
      same.lines.push(line);
      same.marks.push(...marks);
      same.hint &&= hint;
      same.inIdColumn &&= inIdColumn;
    } else
      units.set(key, {
        key,
        text,
        code: codeOf(text),
        lines: [line],
        marks: [...marks],
        hint,
        inIdColumn,
        unclear: undecided(text),
      });
  }
  const list = [...units.values()];
  for (const unit of list)
    unit.marks = unit.marks.map(({ value, run }) => ({ value, from: run.from }));
  return { units: list, skipped, unclosed };
}

// 文が同じ行の番号の違い。なければ null。shift は、行の挿入や移動による連番のずれかどうか。
// ずれとみなすのは1から始まる連番だけ。101から始まる番号などは、要件の番号かもしれない。
// 番号がない側は、1からの連番と同じ扱いにする。「-」を「1.」に直しただけでは確認を求めない。
export function compareMarks(saved, now) {
  const left = [...saved];
  const right = [];
  for (const mark of now) {
    const i = left.findIndex(({ value }) => value === mark.value);
    if (i < 0) right.push(mark);
    else left.splice(i, 1);
  }
  if (!left.length && !right.length) return null;
  return { shift: [...left, ...right].every(({ from }) => from === 1) };
}
