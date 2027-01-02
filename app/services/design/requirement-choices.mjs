import { digest } from '../../core/patch.mjs';
import { textVersion } from '../../core/version.mjs';
import { readName } from '../projects/signoffs.mjs';
import { column, confirmedRows, requirementDesigns, settled } from './requirement-designs.mjs';
import { saveLink } from './requirement-links.mjs';
import { stateOf } from './requirements.mjs';
import { designChecks } from './spec-checks.mjs';

// 設計書で扱う要件を、人が画面で選んで残す。工程完了チェックなど AI へ渡す処理も読む
// requirement-designs.mjs とは分け、画面の API だけから使う。
const textShown = 300;
const isText = (value) => typeof value === 'string';
const upper = (value) => value.toUpperCase();
const shorten = (text) =>
  text.length <= textShown ? text : text.slice(0, textShown).toWellFormed() + '…';

function locate(project, designId) {
  const design = designChecks(project).documents.find(
    ({ id, type }) => id === designId && type === 'DESIGN',
  );
  if (!design) throw new Error('設計書が見つかりません。再読み込みしてください。');
  return design;
}
const versionOf = ({ content }) => (isText(content) ? textVersion(content) : null);
// true は扱う、false は扱わない、null はまだ確かめていない。
const choiceOf = (relation) =>
  relation?.kind === 'unsure' ? null : !!relation && settled(relation);
// 画面に示した要件と対応。仕様書の行の位置は含めない。
const shownOf = (design, rows, found) =>
  digest(
    JSON.stringify([
      design.id,
      rows.map(({ spec, row }) => {
        const relation = found.of(row).get(design.id);
        const { kind = null, reason = null, link } = relation ?? {};
        const history = (link ?? found.links(row.id).get(design.id))?.history.length ?? 0;
        return [spec.id, row.id, row.number, row.digest, stateOf(spec, row), kind, reason, history];
      }),
    ]),
  );
const rowsOf = (found, design) =>
  (found.scopes.get(design.id)?.specs ?? []).flatMap((spec) =>
    confirmedRows(spec).map((row) => ({ spec, row })),
  );

// 設計書1冊で扱う要件を選ぶ画面の内容。
export function designRequirements(db, project, designId) {
  const design = locate(project, designId);
  const found = requirementDesigns(project);
  const rows = rowsOf(found, design);
  const { mentions = new Map(), specs = [] } = found.scopes.get(design.id) ?? {};
  // 出典にない仕様書の要件は選べない。本文に番号があれば、黙って落とさずに知らせる。
  const numbers = new Set(specs.flatMap((spec) => confirmedRows(spec).map((row) => upper(row.number))));
  const elsewhere = found.specs
    .filter((spec) => !spec.deleted && !specs.includes(spec))
    .flatMap((spec) => confirmedRows(spec))
    .filter(({ number }) => mentions.has(upper(number)) && !numbers.has(upper(number)))
    .map(({ number }) => number);
  return {
    designId,
    version: versionOf(design),
    shown: shownOf(design, rows, found),
    signer: readName(db),
    unreadable: found.unreadable,
    specs: specs.map(({ id, title }) => ({ id, title })),
    // ほかの仕様書も含めて、確定した要件が1件でもあるか。
    started: found.specs.length > 0,
    elsewhere,
    rows: rows.map(({ spec, row }) => {
      const { kind = null, reason, lines = [], link } = found.of(row).get(design.id) ?? {};
      const last = link?.history.at(-1);
      return {
        id: row.id,
        number: row.number,
        specId: spec.id,
        text: row.text === null ? null : shorten(row.text),
        chosen: choiceOf(found.of(row).get(design.id)),
        kind,
        ...(reason && { reason }),
        // 要件の文が定まっていなければ、選んでもすぐに確かめ直しになるため、選ばせない。
        ...(stateOf(spec, row) !== 'same' && { blocked: true }),
        lines: lines.slice(0, 3),
        ...(last && { signed: { at: last.at, name: last.name } }),
      };
    }),
  };
}

const stale = () =>
  new Error(
    '表示した後に、別の画面で設計書、要件、対応のどれかが変わりました。上書きしないよう、保存していません。',
  );

// 人が選んだ分をまとめて残す。choices は、変えた要件だけの { 要件の ID: 扱うか }。
// seen は画面に出ていた設計書の本文の版、shown は画面に出ていた対応の照合値。
export function saveDesignRequirements(db, project, { designId, seen, shown, choices }) {
  const design = locate(project, designId);
  const found = requirementDesigns(project);
  const rows = rowsOf(found, design);
  const content = versionOf(design);
  if (content === null || seen !== content || shown !== shownOf(design, rows, found)) throw stale();
  const wanted = choices && typeof choices === 'object' ? Object.entries(choices) : [];
  const known = new Map(rows.map((item) => [item.row.id, item]));
  if (!wanted.length || wanted.some(([id, use]) => !known.has(id) || typeof use !== 'boolean'))
    throw new Error('保存する要件を選び直してください。');
  for (const [id, use] of wanted) {
    const { spec, row } = known.get(id);
    const relation = found.of(row).get(design.id);
    if (stateOf(spec, row) !== 'same')
      throw new Error('先に「要件の一覧」で、' + row.number + 'の今の文を確かめてください。');
    if (choiceOf(relation) === use) continue;
    // 本文に番号がある要件を外すときは、自動で戻らないよう、扱わないと決めた記録を残す。
    const status = use ? 'linked' : relation.lines.length ? 'excluded' : 'cleared';
    saveLink(db, project, { requirement: row, targetId: design.id, column, content, status });
  }
}
