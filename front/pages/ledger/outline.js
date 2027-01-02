import { createFold } from '/static/shared/fold.js';
import { signedText, signerNote } from '/static/shared/signoff.js';
import { el } from '/static/utils/dom.js';
import {
  button,
  change,
  contents,
  current,
  eraser,
  follow,
  openDesk,
  startDraft,
  written,
} from '/static/pages/ledger/parts.js';

const names = { purpose: '目的', scope: '範囲', excluded: '範囲外' };
const captions = {
  purpose: '目的（任意。何のために作るか）',
  scope: '範囲（任意。作るもの、対象の業務や利用者など）',
  excluded: '範囲外（任意。今回は作らないもの）',
};
const step = 20;
const erasing =
  '誤って書いた値は、「これまでの変更」を開き、その記録の「この記録の文を消す」で消してください。';
const filled = (values) => Object.values(values).some((value) => value);

// 案件の目的・範囲・範囲外。どの欄も任意で、空でも不足とは示さない。
export async function mountOutline(root, projectId, api) {
  let data;
  let draft = null;
  let reached = step;

  function take(next) {
    data = next;
    if (!draft || !written(draft)) {
      draft = null;
      return [];
    }
    follow(draft, data.values);
    if (written(draft)) return [];
    draft = null;
    return [{ id: 'top', text: '入力した内容は、すでに保存されています。' }];
  }
  const desk = openDesk({
    ...{ root, projectId, api, take, render, id: 'outline', view: 'outline' },
    title: '目的・範囲',
    lead: 'この案件の目的と、作るもの・作らないものを残します。どれも任意で、空のままでも作業は止まりません。',
    writing: () => !!draft && written(draft),
    conflicts: () => !!draft?.conflicts.size,
  });
  const { body } = desk;

  function render() {
    const { values, changes, unreadable } = data;
    // まだ何も書いていなければ、入力欄を開いておく。
    if (!filled(values)) draft ??= startDraft(values);
    body.replaceChildren(desk.spot('top', 'outline'));
    if (unreadable)
      body.append(
        el(
          'p',
          '読めない目的・範囲の記録が' +
            unreadable +
            '件あります。消さずに残し、下の表示には含めていません。',
          'attention',
        ),
      );
    if (changes.length)
      body.append(el('p', '最後に変えた日時　' + signedText(changes[0]), 'signed'));
    if (draft) body.append(form());
    else {
      const actions = el('div', undefined, 'actions');
      actions.append(
        button(
          '直す',
          () => {
            draft = startDraft(values);
            desk.draw();
            body.querySelector('textarea').focus();
          },
          'primary',
        ),
        button('読み込み直す', () => desk.reload()),
      );
      body.append(
        contents(Object.entries(names).map(([key, name]) => [name, values[key]])),
        actions,
      );
    }
    if (changes.length) body.append(past());
  }

  function form() {
    const value = current(draft);
    const node = el('form', undefined, 'ledger-form');
    node.autocomplete = 'off';
    node.noValidate = true;
    node.setAttribute('aria-label', '目的・範囲を書く');
    for (const [name, caption] of Object.entries(captions)) {
      const control = el('textarea');
      control.name = name;
      control.rows = 4;
      control.maxLength = data.limit;
      control.value = value[name];
      control.oninput = () => {
        change(draft, name, control.value);
        desk.mark();
      };
      const box = el('label', caption);
      box.append(control);
      node.append(box);
    }
    if (draft.conflicts.size) {
      const box = el('div', undefined, 'ledger-conflict');
      box.append(
        el(
          'p',
          '変えた欄の今の値が、開いた時と違います。このまま保存すると、入力した値に置き換わります。',
          'attention',
        ),
        contents(
          [...draft.conflicts].map((key) => ['今の' + names[key], draft.base[key] || 'なし']),
        ),
      );
      node.append(box);
    }
    if (filled(data.values))
      node.append(
        el('p', '保存すると、変えた欄の前の文が「これまでの変更」に残ります。' + erasing),
      );
    const actions = el('div', undefined, 'actions');
    const place = desk.spot('form');
    actions.append(el('button', '保存', 'primary'));
    if (filled(data.values) || written(draft))
      actions.append(
        button('やめる', () => {
          draft = null;
          desk.draw();
          (body.querySelector('textarea') ?? body.querySelector('button')).focus();
        }),
      );
    node.append(signerNote(document, data.signer), actions, place);
    node.onsubmit = (event) => {
      event.preventDefault();
      if (!desk.idle()) return;
      if (!written(draft)) {
        place.textContent = '変えた内容がありません。';
        return desk.show(place);
      }
      desk.send(
        { action: 'saveOutline', revision: data.revision, ...current(draft) },
        { key: 'form', place, actions },
        (result) => {
          draft = null;
          const [last] = result.changes;
          return {
            text:
              '保存しました。' +
              (result.changes.length > data.changes.length && filled(last.before)
                ? '変えた欄の前の文を「これまでの変更」に残しました。' + erasing
                : ''),
          };
        },
      );
    };
    return node;
  }

  function past() {
    const { changes, revision } = data;
    const fold = createFold('ledger-outline-changes', 'これまでの変更', { initial: false });
    fold.count.textContent = changes.length + '件';
    const list = el('ul');
    const more = button('', () => add()[0].focus());
    let shown = 0;
    function add() {
      const nodes = changes.slice(shown, shown + step).map((item) => {
        const keys = Object.keys(item.before);
        const line = el('li');
        line.tabIndex = -1;
        line.append(
          el('strong', keys.map((key) => names[key]).join('・') + 'を変更'),
          el('small', signedText(item)),
          desk.spot('change:' + item.index),
        );
        if (item.erased)
          line.append(
            el('p', '前の文は消しました。' + new Date(item.erased).toLocaleString('ja-JP')),
          );
        else {
          line.append(
            contents(keys.map((key) => ['前の' + names[key], item.before[key] || 'なし'])),
          );
          if (filled(item.before))
            line.append(
              eraser(desk, {
                caption: 'この記録の文を消す',
                label: 'この記録の文を消す（' + signedText(item) + '）',
                warning:
                  'この記録にある前の文を消します。変えた欄、日時、名前は残ります。今の目的・範囲と、ほかの記録に書いた同じ値は消えません。',
                key: 'change:' + item.index,
                fields: { action: 'eraseOutline', revision, index: item.index },
                done: '前の文を消しました。',
              }),
            );
        }
        return line;
      });
      shown += nodes.length;
      reached = Math.max(reached, shown);
      list.append(...nodes);
      more.textContent = '続きを表示（残り ' + (changes.length - shown) + '件）';
      more.hidden = shown >= changes.length;
      return nodes;
    }
    // 続きを表示した後に作り直しても、見ていた件数を保つ。
    do add();
    while (shown < Math.min(reached, changes.length));
    const at = desk.pending()?.id.split('change:')[1];
    while (at && shown < changes.length && changes[shown - 1].index > Number(at)) add();
    fold.element.append(list, more);
    fold.element.classList.add('ledger-entry');
    return fold.element;
  }

  await desk.open();
  return { refresh: desk.refresh };
}
