import { createFold, reveal } from '../../shared/fold.js';
import { signedText, signerNote } from '../../shared/signoff.js';
import { el } from '../../utils/dom.js';
import { button, paged } from './versions.js';

const step = 50;
const filters = {
  '': 'すべて',
  chosen: '扱う要件',
  none: '扱わない要件',
  unsure: '確かめる要件',
  changed: '保存していない選択',
};
// まだ保存していない選択。資料の保存や読み直しで欄を作り直しても残すため、設計書ごとに持つ。
// sent は、送ったが応答が届いていない選択。結果を確かめるまで送り直さない。
const drafts = new Map();
const draftOf = (id) => {
  if (!drafts.has(id)) drafts.set(id, { picks: new Map(), sent: null, filter: '', term: '', notice: '' });
  return drafts.get(id);
};
const owners = new WeakMap();
// 応答が届いていない選択があれば、通信の失敗で画面を閉じない。
export const waitingChoices = () => [...drafts.values()].some(({ sent }) => sent);
const unsavedChoices = () => [...drafts.values()].some(({ picks, sent }) => picks.size || sent);

// 設計書で扱う要件を選ぶ欄。結果は、操作した「要件の選択を保存」のすぐ下に示す。
// seen は画面に出ている本文の版、exclusive はほかの保存と重ねずに実行する関数。
// refresh は、入力を残したまま資料を読み直す関数で、この欄も作り直す。
export function mountRequirementLinks(root, item, { projectId, api, current, seen, exclusive, refresh }) {
  root.replaceChildren();
  owners.delete(root);
  root.toggleAttribute('data-unsaved', unsavedChoices());
  if (item?.type !== 'DESIGN' || !item.id) return;
  const draft = draftOf(item.id);
  const { picks } = draft;
  const fold = createFold('design-requirements', 'この設計書で扱う要件', {
    ...{ heading: 'span', initial: false },
  });
  const panel = fold.element;
  panel.classList.add('requirement-links');
  const body = el('div');
  const result = el('div', undefined, 'requirement-result');
  result.setAttribute('role', 'status');
  result.tabIndex = -1;
  panel.append(body, result);
  const path = '/api/requirements/designs';
  // 欄を作り直した後は、前の欄に届いた応答を使わない。
  owners.set(root, panel);
  const mounted = () => owners.get(root) === panel;
  const place = () => panel.parentNode === root || root.append(panel);
  const hash = () => document.defaultView.location.hash;
  let data;

  function tell(text, ...nodes) {
    result.replaceChildren(text, ...nodes.flatMap((node) => [' ', node]));
    reveal(result);
    result.focus({ preventScroll: true });
    result.scrollIntoView?.({ block: 'nearest' });
  }
  const again = () => button('選択を残して最新を読み込む', catchUp);
  async function catchUp() {
    const text = await refresh();
    if (!text) return;
    // 資料を読み直すと欄を作り直すため、結果は新しい欄が示す。
    draft.show(text);
  }
  draft.show = (text) => {
    // まだ読み込み中なら、読み込んだ後に示す。
    if (data) tell(text + result.textContent);
    else draft.notice = text;
  };
  const read = () =>
    api(path + '?' + new URLSearchParams({ projectId, designId: item.id }), { cache: 'no-store' });

  async function load() {
    let next;
    try {
      next = await read();
    } catch (error) {
      if (!mounted()) return;
      place();
      fold.note.textContent = '読み込めませんでした';
      const retry = button('要件を読み込み直す', load);
      const text = '要件を読み込めませんでした。' + error.message;
      if (draft.notice || draft.sent || data) return tell(text, retry);
      return result.replaceChildren(text, ' ', retry);
    }
    if (mounted()) accept(next);
  }

  // 受け取った内容を示す。応答が届かなかった保存があれば、ここで結果を確かめる。
  function accept(next) {
    data = next;
    const lines = [draft.notice];
    draft.notice = '';
    const rows = new Map(data.rows.map((row) => [row.id, row]));
    if (draft.sent) {
      const done = [...draft.sent].every(([id, use]) => rows.get(id)?.chosen === use);
      draft.sent = null;
      lines.push(
        done
          ? '要件の選択は保存されていました。'
          : '要件の選択は保存されていませんでした。選択は残しています。もう一度「要件の選択を保存」を押してください。',
      );
    }
    const before = picks.size;
    let lost = 0;
    for (const [id, use] of picks) {
      const row = rows.get(id);
      if (!row || row.blocked) lost++;
      if (!row || row.blocked || row.chosen === use) picks.delete(id);
    }
    if (lost)
      lines.push('選べなくなった要件の選択 ' + lost + '件を外しました。要件の一覧か出典を確かめてください。');
    if (before && !picks.size && !lost && lines.every((line) => !line))
      lines.push('選んだ内容は、すでに保存されています。');
    render();
    const text = lines.filter(Boolean).join('');
    if (text) tell(text);
    else result.replaceChildren();
  }

  const useOf = (row) => picks.get(row.id) ?? row.chosen;
  function summarize() {
    const changed = picks.size;
    const unsure = data.rows.filter((row) => useOf(row) === null).length;
    fold.count.textContent =
      data.rows.filter((row) => row.chosen === true).length + ' / ' + data.rows.length + '件';
    fold.note.textContent = [
      changed && '保存していない選択 ' + changed + '件',
      unsure && '確かめる要件 ' + unsure + '件',
    ]
      .filter(Boolean)
      .join('・');
    fold.note.classList.toggle('attention', !!fold.note.textContent);
    root.toggleAttribute('data-unsaved', unsavedChoices());
  }
  const toList = (specId, text) => {
    const link = el('a', text);
    link.href =
      '/traceability?' +
      new URLSearchParams({ view: 'requirements', ...(specId && { specId }) }) +
      hash();
    return link;
  };

  function render() {
    // 要件を確定していない案件では、何も足さない。
    if (!data.started) return panel.remove();
    place();
    summarize();
    body.replaceChildren(
      el(
        'p',
        '保存した本文に要件の番号（R-1 など）があれば、自動で選びます。番号がない要件は、ここで選べます。選んでも、本文、仕様書との確認、テストやレビューの結果は変わりません。',
      ),
    );
    if (data.unreadable)
      body.append(
        el(
          'p',
          '読めない対応の記録が' + data.unreadable + '件あります。消さずに残し、ここには含めていません。',
          'attention',
        ),
      );
    if (data.elsewhere.length)
      body.append(
        el(
          'p',
          '本文にある ' +
            data.elsewhere.slice(0, 5).join('、') +
            (data.elsewhere.length > 5 ? ' ほか' + (data.elsewhere.length - 5) + '件' : '') +
            ' は、出典にしていない仕様書の要件の番号と同じです。この設計書で扱うなら、上の「出典」でその仕様書を選んで保存してください。',
          'attention',
        ),
      );
    if (!data.rows.length) {
      const p = el(
        'p',
        data.specs.length
          ? '出典にした仕様書に、確定した要件がありません。'
          : '出典に仕様書がありません。上の「出典」で仕様書を選んで保存すると、要件を選べます。',
      );
      if (data.specs.length) p.append(toList(data.specs[0].id, '要件の一覧で確定する'));
      return body.append(p);
    }
    const filter = el('select');
    for (const [value, text] of Object.entries(filters)) {
      const option = el('option', text);
      option.value = value;
      filter.append(option);
    }
    filter.value = draft.filter;
    const search = el('input');
    search.type = 'search';
    search.placeholder = '番号・要件の文';
    // 検索の文字は、画面を離れるときの「未保存の入力」に数えない。
    search.defaultValue = draft.term;
    const controls = el('div', undefined, 'actions');
    for (const [text, control] of [
      ['要件の表示', filter],
      ['要件の検索', search],
    ]) {
      const label = el('label', text);
      label.append(control);
      controls.append(label);
    }
    const count = el('p');
    count.setAttribute('role', 'status');
    const list = el('ul', undefined, 'requirement-choices');
    const end = el('div');
    function fill() {
      const term = draft.term.trim().toLowerCase();
      const wanted = {
        '': () => true,
        chosen: (row) => useOf(row) === true,
        none: (row) => useOf(row) === false,
        unsure: (row) => useOf(row) === null,
        changed: (row) => picks.has(row.id),
      }[draft.filter];
      const rows = data.rows.filter(
        (row) =>
          wanted(row) &&
          (!term || ((row.number ?? '') + ' ' + (row.text ?? '')).toLowerCase().includes(term)),
      );
      count.textContent = rows.length + ' / ' + data.rows.length + '件の要件を表示';
      const { more, next } = paged(rows, step, line, '件');
      more.onclick = () => {
        const nodes = next();
        list.append(...nodes);
        nodes[0].querySelector('input, select, a')?.focus();
      };
      list.replaceChildren(...next());
      end.replaceChildren(more);
    }
    filter.onchange = () => {
      draft.filter = filter.value;
      fill();
    };
    search.oninput = () => {
      draft.term = search.defaultValue = search.value;
      fill();
    };
    fill();
    const actions = el('div', undefined, 'actions');
    actions.append(button('要件の選択を保存', save, 'primary'));
    body.append(controls, count, list, end, signerNote(document, data.signer), actions);
  }

  function pick(row, use) {
    if (use === null || use === row.chosen) picks.delete(row.id);
    else picks.set(row.id, use);
    summarize();
    if (!draft.sent) result.replaceChildren();
  }
  const placeOf = ({ lines }) => (lines.length ? '本文の' + lines.join('、') + '行' : '');
  function basisOf(row) {
    const at = row.signed ? '（' + signedText(row.signed) + '）' : '';
    return (
      {
        automatic: placeOf(row) + 'に番号があるため、自動で選びました。',
        manual: '人が扱うと決めました' + at + '。',
        excluded: '人が扱わないと決めました' + at + '。' + (row.lines.length ? placeOf(row) + 'に番号があります。' : ''),
        unsure: [placeOf(row), row.reason].filter(Boolean).join('：'),
      }[row.kind] ?? ''
    );
  }
  function line(row) {
    const node = el('li');
    node.dataset.requirement = row.id;
    const text = el('span', undefined, 'requirement-text');
    text.append(row.text ?? '（文は消去済み）');
    const basis = el('small', basisOf(row));
    basis.classList.toggle('attention', row.kind === 'unsure');
    const spec =
      data.specs.length > 1
        ? [el('small', '仕様書　' + data.specs.find(({ id }) => id === row.specId).title)]
        : [];
    const label = el('label');
    const number = el('strong', row.number ?? '');
    if (row.blocked) {
      if (!row.kind) basis.textContent = '要件の文が変わったか、仕様書にないため、まだ選べません。';
      node.append(number, ' ', text, ...spec, basis, toList(row.specId, '要件の一覧で確かめる'));
      return node;
    }
    if (row.chosen === null) {
      const select = el('select');
      for (const [value, name] of [
        ['', '確かめていない'],
        ['yes', '扱う'],
        ['no', '扱わない'],
      ]) {
        const option = el('option', name);
        option.value = value;
        select.append(option);
      }
      const use = picks.get(row.id);
      select.value = use === undefined ? '' : use ? 'yes' : 'no';
      select.onchange = () => pick(row, { yes: true, no: false }[select.value] ?? null);
      label.append(number, ' ', text, select);
    } else {
      const input = el('input');
      input.type = 'checkbox';
      input.checked = useOf(row);
      input.onchange = () => pick(row, input.checked);
      label.className = 'requirement-check';
      label.append(input, number, text);
    }
    node.append(label, ...spec, ...(basis.textContent ? [basis] : []));
    return node;
  }

  async function save() {
    if (draft.sent) return settle();
    if (!picks.size) return tell('変えた選択がありません。要件を選び直してから保存してください。');
    const choices = Object.fromEntries(picks);
    let posted = false;
    let text;
    tell('保存中…');
    try {
      const next = await exclusive(() => {
        posted = true;
        draft.sent = new Map(picks);
        return api(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId, designId: item.id, seen: seen(), shown: data.shown, choices }),
        });
      });
      if (!posted) text = '保存していません。作業対象の確認と重なりました。もう一度押してください。';
      else {
        draft.sent = null;
        picks.clear();
        // 欄を作り直していれば、新しい欄が最新の内容を読んでいる。
        if (!mounted()) return;
        data = next;
        render();
        return tell(
          '要件の選択を保存しました。この設計書で扱う要件は' +
            data.rows.filter((row) => row.chosen === true).length +
            '件です。',
        );
      }
    } catch (error) {
      if (!posted) text = '保存していません。サーバーに接続できませんでした。選択は残しています。';
      else if ([400, 409, 413].includes(error.status)) {
        draft.sent = null;
        if (mounted()) tell(error.message + '選択は残しています。', again());
        return;
      } else {
        if (mounted()) unsure();
        return;
      }
    }
    if (mounted()) tell(text);
  }
  const unsure = () =>
    tell(
      '要件の選択を保存できたかを確認できません。選択は残しています。',
      button('保存されたかを確かめる', settle),
    );
  async function settle() {
    if (!current()) return;
    tell('保存の結果を確かめています。');
    try {
      const next = await read();
      if (mounted()) accept(next);
    } catch {
      if (mounted()) unsure();
    }
  }
  load();
}
