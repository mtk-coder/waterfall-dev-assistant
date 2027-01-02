import { createFold, entryFolds, reveal } from '/static/shared/fold.js';
import { signedText, signerNote } from '/static/shared/signoff.js';
import { el } from '/static/utils/dom.js';
import {
  anchor,
  button,
  change,
  contents,
  current,
  eraser,
  follow,
  openDesk,
  same,
  startDraft,
  written,
} from '/static/pages/ledger/parts.js';

const types = {
  SPEC: '仕様書',
  DESIGN: '設計書',
  FLOW: 'フロー図',
  SEQ: 'シーケンス図',
  CLASS: 'クラス図',
  UML: 'UML の図',
  CR: '変更要求',
};
const requestStates = { open: '未決', adopted: '採用', rejected: '不採用', held: '保留' };
const names = { content: '決めたこと', reason: '理由', options: 'ほかの案' };
const step = 20;
const adding = 'new';
const label = ({ number }) => (number ? 'D-' + number : '読めない決定');
const headline = ({ content, erased }) => {
  if (erased) return '（文を消しました）';
  const [line] = content.split('\n');
  return line.length > 60 || line !== content ? line.slice(0, 60) + '…' : line;
};
const nameOf = ({ type, number, title }) =>
  (types[type] ?? 'リンク先') +
  (number ? ' CR-' + number : '') +
  '「' +
  (title || '名前なし') +
  '」';
function today() {
  const now = new Date();
  const two = (value) => String(value).padStart(2, '0');
  return now.getFullYear() + '-' + two(now.getMonth() + 1) + '-' + two(now.getDate());
}

// 決めたことの記録。書いた決定は書き換えず、変えるときは新しい決定で置き換える。
// openRequest は、同じ画面の変更要求のタブへ移る処理。
export async function mountDecisions(root, projectId, api, { openRequest } = {}) {
  const folds = entryFolds();
  // 新しい決定か、変える決定の ID ごとの書きかけ。保存したか「やめる」を押したときだけ捨てる。
  const drafts = new Map();
  const titles = new Map();
  let data;
  let reach = () => {};
  let opened = new Set();
  let reached = step;

  const valuesOf = ({ content, reason, options, linkIds }, date = today()) => ({
    ...{ content, reason, options, linkIds, date },
  });
  const blank = () => valuesOf({ content: '', reason: '', options: '', linkIds: [] });

  // 保存済みと分かった書きかけを片付け、その結果を返す。
  function take(next) {
    // 1件もなければ、はじめから入力欄を開いておく。
    if (!data && !next.decisions.length && !next.unreadable)
      drafts.set(adding, startDraft(blank()));
    data = next;
    // 今の名前、新しい決定に残る名前の順に使う。文を消した決定の空の名前は、ほかになければ使う。
    const known = new Map();
    for (const row of [
      ...data.materials,
      ...data.requests.map((item) => ({ ...item, type: 'CR' })),
      ...data.decisions.flatMap(({ links }) => links),
    ])
      if (!known.get(row.id)?.title) known.set(row.id, row);
    for (const [id, row] of known) titles.set(id, nameOf(row));
    const found = [];
    for (const [place, draft] of [...drafts]) {
      const made = data.decisions.find((row) => row.id === 'DECISION-' + draft.key);
      const old = data.decisions.find((row) => row.id === place);
      if (made) {
        // 応答が届かなかった記録。書き足した分は、その決定を変える入力として残す。
        drafts.delete(place);
        const rest = { ...startDraft(valuesOf(made, made.date)), edits: current(draft) };
        // 記録した後に文が消されていれば、送った値を入力欄へ戻さない。
        if (made.erased && draft.sent)
          for (const key of Object.keys(names))
            if (same(rest.edits[key], draft.sent[key])) delete rest.edits[key];
        follow(rest, rest.base);
        if (written(rest)) drafts.set(made.id, rest);
        found.push({
          id: made.id,
          text:
            label(made) +
            (made.erased
              ? ' として記録され、その後に別の画面で文が消されていました。消された値は入力欄に戻していません。'
              : ' として記録されていました。') +
            (drafts.has(made.id) ? '書き足した分は、この決定を変える入力として残しています。' : ''),
        });
      } else if (old) {
        // 開いた後に文が消されたか。消された値は戻さず、空になった欄を記録するまで示す。
        if (old.erased && !draft.lost && draft.base.content) {
          const emptied = Object.keys(names).filter(
            (key) => draft.base[key] && !Object.hasOwn(draft.edits, key),
          );
          draft.lost =
            '別の画面で、' +
            label(old) +
            ' の文が消されました。変えた欄の入力は残しています。' +
            (emptied.length
              ? '触っていなかった' +
                emptied.map((key) => '「' + names[key] + '」').join('') +
                'は空になりました。消された値は戻していません。必要な内容は書き直してください。'
              : '');
          found.push({ id: 'form:' + place, text: draft.lost });
        }
        follow(draft, valuesOf(old, draft.base.date));
      }
    }
    return found;
  }

  const desk = openDesk({
    ...{ root, projectId, api, take, render, id: 'decisions', view: 'decisions' },
    title: '決定事項',
    lead: '決めたことと、その理由を残します。残すかどうかは任意で、なくても作業は止まりません。書いた決定は書き換えず、変えるときは新しい決定で置き換えます。決定は削除できません。取りやめるときも、その決定を変えて、取りやめることを残します。',
    writing: (key) =>
      key ? drafts.has(key.split(':').at(-1)) : [...drafts.values()].some(written),
  });
  const { body } = desk;
  const entryOf = (id) =>
    [...body.querySelectorAll('[data-decision]')].find((node) => node.dataset.decision === id);

  function start(key, base) {
    drafts.set(key, startDraft(base));
    desk.draw();
    const field = (entryOf(key) ?? body).querySelector('[name="content"]');
    field.focus();
  }
  // 前後の決定へ移る。続きにあっても見えるようにする。
  function go(id) {
    reach(id);
    const summary = entryOf(id)?.querySelector('summary');
    if (!summary) return;
    summary.parentElement.open = true;
    reveal(summary);
    summary.focus({ preventScroll: true });
    summary.scrollIntoView?.({ block: 'center' });
  }

  function render() {
    const { decisions, unreadable } = data;
    // 作り直しても、結果や移動で開いた決定を閉じない。
    const shownOpen = [...body.querySelectorAll('[data-decision]')].filter((node) => node.open);
    opened = new Set(shownOpen.map((node) => node.dataset.decision));
    body.replaceChildren();
    if (drafts.has(adding)) body.append(form(adding));
    else {
      const actions = el('div', undefined, 'actions');
      actions.append(
        button('＋ 決定を記録', () => start(adding, blank()), 'primary'),
        button('一覧を読み込み直す', () => desk.reload()),
      );
      body.append(actions);
    }
    body.append(desk.spot('top'));
    if (unreadable)
      body.append(
        el(
          'p',
          '読めない決定の記録が' +
            unreadable +
            '件あります。消さずに残し、下の表示には含めていません。',
          'attention',
        ),
      );
    const fold = createFold('ledger-decisions', '決定の一覧');
    const replaced = decisions.filter((row) => row.replacedBy).length;
    fold.count.textContent = decisions.length + '件';
    fold.note.textContent = replaced ? '置き換え済み ' + replaced + '件を含む' : '';
    fold.element.classList.add('ledger-list');
    let shown = 0;
    const more = button('', () => add()[0].querySelector('summary').focus());
    function add() {
      const nodes = decisions.slice(shown, shown + step).map(entry);
      shown += nodes.length;
      reached = Math.max(reached, shown);
      more.before(...nodes);
      more.textContent = '続きを表示（残り ' + (decisions.length - shown) + '件）';
      more.hidden = shown >= decisions.length;
      return nodes;
    }
    reach = (id) => {
      const index = decisions.findIndex((row) => row.id === id);
      while (shown <= index) add();
    };
    fold.element.append(more);
    // 続きを表示した後に作り直しても、見ていた件数を保つ。
    do add();
    while (shown < Math.min(reached, decisions.length));
    // 結果と書きかけの入力は、続きにあっても見えるようにする。
    for (const id of drafts.keys()) reach(id);
    reach(desk.pending()?.id);
    if (!decisions.length) fold.element.append(el('p', '決定はまだありません。'));
    body.append(fold.element);
  }

  function entry(row) {
    const details = el('details', undefined, 'ledger-entry');
    details.dataset.decision = row.id;
    const summary = el('summary');
    const state = el(
      'span',
      row.replacedBy ? label(row.replacedBy) + ' に置き換え' : '今の決定',
      'version-state',
    );
    state.dataset.status = row.replacedBy ? 'replaced' : 'now';
    summary.append(
      el('h4', label(row) + '　' + headline(row), 'fold-title'),
      state,
      el('span', row.date, 'fold-note'),
    );
    details.append(summary);
    folds(details, row.id);
    if (opened.has(row.id) || drafts.has(row.id) || desk.pending()?.id === row.id)
      details.open = true;
    details.append(
      desk.spot(row.id),
      el('p', '決めた日　' + row.date + '　記録　' + signedText(row), 'signed'),
    );
    for (const [other, before, after] of [
      [row.replacedBy, 'この決定は ', ' に置き換わりました。'],
      [row.replaces, '', ' を置き換えた決定です。'],
    ]) {
      if (!other) continue;
      const line = el('p', before + label(other) + after);
      if (data.decisions.some(({ id }) => id === other.id))
        line.append(
          ' ',
          button(label(other) + ' を見る', () => go(other.id)),
        );
      details.append(line);
    }
    if (row.erased)
      details.append(el('p', '文を消した日時　' + new Date(row.erased).toLocaleString('ja-JP')));
    details.append(contents(Object.entries(names).map(([key, name]) => [name, row[key]])));
    if (row.links.length) {
      const list = el('ul');
      list.append(...row.links.map(linkLine));
      details.append(el('h5', '関係する資料・変更要求'), list);
    }
    if (drafts.has(row.id)) details.append(form(row.id, row));
    else if (!row.replacedBy) {
      const actions = el('div', undefined, 'actions');
      const open = button(label(row) + ' を変える', () => start(row.id, valuesOf(row)));
      open.dataset.replace = '';
      actions.append(open);
      details.append(actions);
    }
    // 入力欄を開いたまま消すと、まだ記録していない欄の前の値も失われる。
    if (!row.erased && drafts.has(row.id))
      details.append(
        el('p', label(row) + ' の文を消すときは、先に記録するか「やめる」を押してください。'),
      );
    else if (!row.erased)
      details.append(
        eraser(desk, {
          caption: label(row) + ' の文を消す',
          warning:
            (row.replacedBy
              ? ''
              : '残したい内容があれば、先に「' +
                label(row) +
                ' を変える」で値を除いて記録してください。') +
            label(row) +
            ' の決めたこと・理由・ほかの案と、リンク先の名前の写しを消します。番号、決めた日、日時、名前、リンク先は残ります。ほかの決定、資料、変更要求に書いた同じ値は消えません。',
          key: row.id,
          fields: { action: 'eraseDecision', id: row.id, revision: row.revision },
          done:
            label(row) +
            ' の文を消しました。ほかの決定に同じ値があれば、そちらでも消してください。',
        }),
      );
    return details;
  }

  function linkLine(link) {
    const line = el('li');
    const text = nameOf(link);
    if (link.state !== 'now') {
      line.append(
        text + ' ',
        el('span', link.state === 'deleted' ? '削除済み' : '確かめられない', 'version-state'),
      );
      return line;
    }
    if (link.type === 'CR') {
      const node = anchor(text, '/ledger', { view: 'requests', request: link.id });
      node.onclick = (event) => {
        if (!openRequest || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        openRequest(link.id);
      };
      line.append(node, ' ', el('span', requestStates[link.status], 'version-state'));
    } else
      line.append(
        link.type === 'UML'
          ? anchor(text, '/uml', { view: link.kind })
          : anchor(text, '/design', { view: 'documents', document: link.id }),
      );
    if (link.changed) line.append(el('small', '決定を記録した後に、本文が変わりました。'));
    return line;
  }

  function form(key, row) {
    const draft = drafts.get(key);
    const value = current(draft);
    const blocked = row?.replacedBy;
    const set = (name, next) => {
      change(draft, name, next);
      desk.mark();
    };
    const node = el('form', undefined, 'ledger-form');
    node.autocomplete = 'off';
    node.noValidate = true;
    node.setAttribute('aria-label', row ? label(row) + ' を変える' : '決定を記録');
    if (blocked)
      node.append(
        el(
          'p',
          '別の画面で、この決定は ' +
            label(blocked) +
            ' に置き換わりました。書きかけの内容を残しています。必要なら写してから「やめる」を押し、今の決定を変えてください。',
          'attention',
        ),
      );
    else if (row)
      node.append(
        el(
          'p',
          '新しい決定として記録し、' +
            label(row) +
            ' を置き換えます。' +
            label(row) +
            (row.erased
              ? ' の文は、すでに消しています。'
              : ' の文は消えずに残ります。誤って書いた値は、下の欄から除いて記録した後、「' +
                label(row) +
                ' の文を消す」で消してください。') +
            '決定を取りやめるときは、「決めたこと」に取りやめることを書いてください。',
        ),
      );
    if (draft.lost && desk.pending()?.text !== draft.lost)
      node.append(el('p', draft.lost, 'attention'));
    const field = (name, caption, rows) => {
      const control = el(rows ? 'textarea' : 'input');
      control.name = name;
      if (rows) Object.assign(control, { rows, maxLength: data.limits[name] });
      else control.type = 'date';
      control.value = value[name];
      control.oninput = () => set(name, control.value);
      const box = el('label', caption);
      box.append(control);
      node.append(box);
    };
    field('content', names.content + '（必須）', 3);
    field('date', '決めた日（必須）');
    field('reason', names.reason + '（任意）', 2);
    field('options', names.options + '（任意。選ばなかった案と、その理由など）', 2);
    node.append(targets(value, set));
    const actions = el('div', undefined, 'actions');
    if (!blocked) actions.append(el('button', row ? '新しい決定として記録' : '記録', 'primary'));
    actions.append(
      button('やめる', () => {
        drafts.delete(key);
        desk.draw();
        (row
          ? (entryOf(key).querySelector('[data-replace]') ?? entryOf(key).querySelector('summary'))
          : body.querySelector('button')
        ).focus();
      }),
    );
    const spot = 'form:' + key;
    const place = desk.spot(spot);
    node.append(signerNote(document, data.signer), actions, place);
    node.onsubmit = (event) => {
      event.preventDefault();
      if (!desk.idle() || blocked) return;
      const fields = current(draft);
      const missing = [
        [!fields.content.trim(), '決めたことを入力してください。'],
        [!fields.date, '決めた日を入力してください。'],
      ].find(([empty]) => empty);
      if (missing) {
        place.textContent = missing[1];
        return desk.show(place);
      }
      draft.sent ??= fields;
      desk.send(
        {
          ...{ action: 'addDecision', key: draft.key, ...fields },
          ...(row ? { replaces: row.id, revision: row.revision } : {}),
        },
        { key: spot, place, actions },
        (result) => {
          drafts.delete(key);
          const made = result.decisions.find((item) => item.id === result.done);
          return {
            text:
              label(made) +
              ' として記録しました。' +
              (row
                ? label(row) +
                  (row.erased
                    ? ' は置き換え済みとして残しています。'
                    : ' は置き換え済みとして残し、前の文も残っています。誤って書いた値は、「' +
                      label(row) +
                      ' の文を消す」で消してください。')
                : ''),
          };
        },
      );
    };
    return node;
  }

  function targets(value, set) {
    const fold = createFold('ledger-decision-links', '関係する資料・変更要求（任意）', {
      heading: 'span',
    });
    const area = el('fieldset');
    area.setAttribute('aria-label', '関係する資料・変更要求');
    fold.element.append(area);
    const all = [...data.requests, ...data.materials].map(({ id }) => id);
    // 削除された資料が選ばれていても、外せるように示す。
    const lost = value.linkIds.filter((id) => !all.includes(id));
    const chosen = new Set(value.linkIds);
    const ids = [...lost, ...all];
    const count = () => (fold.count.textContent = chosen.size + ' / ' + ids.length + '件を選択');
    count();
    for (const id of ids) {
      const line = el('label');
      const input = el('input');
      input.type = 'checkbox';
      input.name = 'link';
      input.value = id;
      input.checked = chosen.has(id);
      input.onchange = () => {
        if (input.checked) chosen.add(id);
        else chosen.delete(id);
        count();
        set('linkIds', [...chosen]);
      };
      line.append(
        input,
        (titles.get(id) ?? 'リンク先') + (lost.includes(id) ? '（一覧にない）' : ''),
      );
      area.append(line);
    }
    if (!ids.length) area.append(el('p', '資料も変更要求もまだありません。選ばずに記録できます。'));
    return fold.element;
  }

  await desk.open();
  return { refresh: desk.refresh };
}
