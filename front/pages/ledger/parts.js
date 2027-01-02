import { reveal } from '/static/shared/fold.js';
import { el } from '/static/utils/dom.js';

// 「案件の記録」のタブで共通の部品。記録の種類ごとの画面は、読み書きと結果の表示を openDesk に任せる。
export const residue =
  '控え、データベースのファイルの空き領域などには、同じ値が残ることがあります。漏れて困る値は、発行元で無効にするか変更してください。';

export function button(text, click, className) {
  const node = el('button', text, className);
  node.type = 'button';
  node.onclick = click;
  return node;
}
export function anchor(text, path, query) {
  const node = el('a', text);
  node.href = path + '?' + new URLSearchParams(query) + document.defaultView.location.hash;
  return node;
}
export function status() {
  const node = el('p');
  node.setAttribute('role', 'status');
  node.tabIndex = -1;
  return node;
}
export const clean = (value) => value.replace(/\r\n?/g, '\n').trim();
export const same = (a, b) =>
  Array.isArray(a) ? JSON.stringify(a.toSorted()) === JSON.stringify(b.toSorted()) : a === b;

// 書きかけの入力。base は開いた時の値、edits は利用者が変えた欄、conflicts は別の画面でも変わった欄。
export const startDraft = (base) => ({
  key: globalThis.crypto.randomUUID(),
  base,
  edits: {},
  conflicts: new Set(),
});
export const current = ({ base, edits }) => ({ ...base, ...edits });
export const written = ({ edits }) => Object.keys(edits).length > 0;
export function change({ base, edits, conflicts }, name, value) {
  if (same(value, base[name])) {
    delete edits[name];
    conflicts.delete(name);
  } else edits[name] = value;
}
// 触っていない欄は最新の値にし、利用者が変えた欄だけを残す。
export function follow(draft, values) {
  const { base, edits, conflicts } = draft;
  for (const key of Object.keys(edits))
    if (same(Array.isArray(edits[key]) ? edits[key] : clean(edits[key]), values[key])) {
      delete edits[key];
      conflicts.delete(key);
    } else if (!same(base[key], values[key])) conflicts.add(key);
  draft.base = values;
}

// 欄の枠と、読み書きの流れ。結果は、操作した場所の近くに示す。
// take は受け取った一覧を控えて、保存済みと分かった結果（id と text）の配列を返す。render は中身を作り直す。
// writing は、場所（なければ全体）に書きかけがあるかを、conflicts は、別の画面と食い違う欄があるかを返す。
export function openDesk({
  root,
  id,
  title,
  lead,
  projectId,
  view,
  api,
  take,
  render,
  writing,
  conflicts,
}) {
  const heading = el('h2', title);
  heading.id = id + '-title';
  const message = status();
  const body = el('div');
  root.replaceChildren(heading, el('p', lead), message, body);
  let busy = false;
  let loaded = false;
  let turn = 0;
  let pending;

  async function request(path, options, text, place) {
    busy = true;
    turn++;
    body.inert = true;
    place.textContent = text;
    try {
      const result = await api(path, { cache: 'no-store', ...options });
      place.textContent = '';
      return result;
    } catch (error) {
      if (!options.method) place.textContent = '読み込めませんでした。' + error.message;
      else
        place.textContent = [400, 409, 413].includes(error.status)
          ? '保存していません。' + error.message
          : '結果を確認できません。入力は残しています。「最新の内容を読み込む」を押して、保存されたかを確かめてください。';
    } finally {
      busy = false;
      body.inert = false;
    }
  }
  // 結果が折りたたみの中や画面の外にあっても、見える場所に出す。
  function show(node) {
    reveal(node);
    node.focus();
    node.scrollIntoView?.({ block: 'nearest' });
  }
  function draw(notice) {
    pending = notice;
    render();
    // 示す場所がなくなった結果も、見出しの下に出す。
    const lost = pending && !body.querySelector('[data-notice]');
    message.textContent = lost ? pending.text : '';
    pending = undefined;
    root.toggleAttribute('data-unsaved', writing());
  }
  function finish(notice) {
    draw(notice);
    show(body.querySelector('[data-notice]') ?? message);
  }
  async function load(place = message) {
    const path = '/api/ledger?' + new URLSearchParams({ projectId, view });
    const next = await request(path, {}, title + 'を読み込んでいます。', place);
    if (!next) return null;
    loaded = true;
    return take(next);
  }
  // key は、押した書きかけの場所。入力を残したまま最新にし、その場所に結果を示す。
  async function reload(key, place = message) {
    if (busy) return;
    const found = await load(place);
    if (!found) return show(place);
    const text =
      '最新の内容にしました。' +
      (conflicts?.()
        ? '別の画面と食い違う欄の今の値を、入力欄の下に示しています。'
        : writing(key)
          ? '入力は残しています。'
          : '');
    finish(found[0] ?? { id: key ?? 'top', text });
  }
  async function send(fields, { key, place, actions }, done) {
    if (busy) return;
    const result = await request(
      '/api/ledger',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, ...fields }),
      },
      '処理しています。',
      place,
    );
    if (!result) {
      // 古い内容のまま同じ操作を繰り返させない。入力は残す。
      if (!actions.querySelector('[data-reload]')) {
        const again = button('最新の内容を読み込む', () => reload(key, place));
        again.dataset.reload = '';
        actions.append(again);
      }
      return show(place);
    }
    const notice = done(result);
    take(result);
    finish({ id: result.done, ...notice });
  }
  return {
    ...{ body, draw, reload, send, show },
    // 書きかけを変えたときに呼ぶ。共通ナビが、画面を離れる前の確認に使う。
    mark: () => root.toggleAttribute('data-unsaved', writing()),
    idle: () => !busy,
    pending: () => pending,
    // 結果を示す欄。その場所の結果があれば中に入れる。
    spot(...ids) {
      const node = status();
      if (pending && ids.includes(pending.id)) {
        node.dataset.notice = '';
        node.textContent = pending.text;
      }
      return node;
    },
    // 最初の表示。
    async open() {
      const found = await load();
      if (found) draw(found[0]);
      else body.replaceChildren(button('読み込み直す', () => reload()));
    },
    // ほかのタブから戻ったとき。操作を止めずに読み、その間に操作が始まっていれば反映しない。
    // 古い表示のままでも、保存のときにサーバーが照合する。
    async refresh() {
      if (busy || !loaded) return;
      const now = ++turn;
      const path = '/api/ledger?' + new URLSearchParams({ projectId, view });
      const next = await api(path, { cache: 'no-store' }).catch(() => null);
      if (!next || turn !== now || body.contains(document.activeElement)) return;
      draw(take(next)[0]);
    },
  };
}

// 誤って書いた文を、残る場所を示して確かめてから消すボタン。
export function eraser(desk, { caption, label, warning, key, fields, done }) {
  const box = el('div');
  const open = button(caption, () => {
    const actions = el('div', undefined, 'actions');
    const place = status();
    actions.append(
      button(
        '文を消す',
        () =>
          desk.send({ ...fields, approved: true }, { key, place, actions }, () => ({
            id: key,
            text: done + residue,
          })),
        'danger',
      ),
      button('やめる', () => {
        box.replaceChildren(open);
        open.focus();
      }),
    );
    const text = el('p', warning + '元に戻せません。' + residue, 'attention');
    text.tabIndex = -1;
    box.replaceChildren(text, actions, place);
    text.focus();
  });
  if (label) open.setAttribute('aria-label', label);
  box.append(open);
  return box;
}

// 名前の付いた文の一覧。空の欄は出さない。
export function contents(rows) {
  const list = el('dl', undefined, 'ledger-contents');
  for (const [name, text] of rows) if (text) list.append(el('dt', name), el('dd', text));
  return list;
}
