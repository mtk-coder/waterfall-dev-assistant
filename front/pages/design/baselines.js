import { requiredMaterials } from '/static/pages/design/required-materials.js';
import { createFold, entryFolds, reveal } from '/static/shared/fold.js';
import { signedText, signerNote } from '/static/shared/signoff.js';
import { el } from '/static/utils/dom.js';
import {
  button,
  erasedText,
  paged,
  residue,
  showLines,
  usedText,
} from '/static/pages/design/versions.js';

const types = {
  SPEC: '仕様書',
  DESIGN: '設計書',
  FLOW: 'フロー図',
  SEQ: 'シーケンス図',
  CLASS: 'クラス図',
};
const diagrams = {
  usecase: 'ユースケース図',
  class: 'クラス図',
  object: 'オブジェクト図',
  sequence: 'シーケンス図',
  activity: 'アクティビティ図',
  state: 'ステートマシン図',
  component: 'コンポーネント図',
  deployment: '配置図',
};
const typeName = ({ type, kind }) =>
  type === 'UML' ? (diagrams[kind] ? diagrams[kind] + '（UML）' : 'UML の図') : types[type];
const label = (row) => (typeName(row) ?? '資料') + '「' + (row.title || '名前なし') + '」';
const states = {
  changed: '変更あり',
  deleted: '削除済み',
  unknown: '確かめられない',
  added: '基準の後に追加',
  unlisted: '固定したか分からない',
  same: '変更なし',
};
const step = 20;
const nonfunctional = 'nonfunctional';
const requirements = 'requirements';
const requirementsResidue =
  '同じ文は、仕様書、要件の一覧の記録、ほかの基準の版にも残っていることがあります。';
const nonfunctionalResidue =
  '同じ値は、今の非機能要件の入力と、ほかの基準の版で固定した非機能要件にも残っていることがあります。';

function status() {
  const node = el('p');
  node.setAttribute('role', 'status');
  node.tabIndex = -1;
  return node;
}
// 結果が折りたたみの中や画面の外にあっても、見える場所に出す。
function show(node) {
  reveal(node);
  node.focus();
}
function today() {
  const date = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-');
}

// 合意した時点の資料の組を固定し、後の変更と比べる。結果は、操作した場所の中に示す。
// verify は、画面を開いたときの案件が今も作業対象かを照合する。
export async function mountBaselines(root, projectId, api, verify) {
  const title = el('h2', '基準の版');
  title.id = 'baselines-title';
  const message = status();
  const body = el('div');
  const required = requiredMaterials({ post, load, label, isBusy: () => busy });
  root.replaceChildren(
    required.element,
    title,
    el(
      'p',
      '合意した時点の資料の組に名前を付けて残し、後の変更と比べます。固定した後も、資料はそのまま直せます。',
    ),
    message,
    body,
  );
  required.element.hidden = true;
  const folds = entryFolds();
  // 書きかけの入力。一覧を作り直しても残し、保存したか「やめる」を押したときだけ捨てる。
  const empty = () => ({ open: false, title: undefined, off: new Set() });
  const draft = empty();
  const reasons = new Map();
  let data,
    busy = false;

  async function request(path, options, text, place) {
    busy = true;
    body.inert = required.element.inert = true;
    place.textContent = text;
    try {
      if (options.method && !(await verify())) {
        place.textContent =
          '作業対象を確認できないため、保存していません。もう一度押してください。';
        return;
      }
      const result = await api(path, { cache: 'no-store', ...options });
      place.textContent = '';
      return result;
    } catch (error) {
      if (!options.method) place.textContent = '読み込めませんでした。' + error.message;
      else
        place.textContent = [400, 409, 413].includes(error.status)
          ? '保存していません。' + error.message
          : '結果を確認できません。一覧を読み込み直して、保存されたかを確かめてください。';
    } finally {
      busy = false;
      body.inert = required.element.inert = false;
    }
  }
  function post(fields, place) {
    return request(
      '/api/baselines',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, ...fields }),
      },
      '処理しています。',
      place,
    );
  }

  // place は、読み込みの経過と失敗を示す場所。
  async function load(place = message) {
    const path = '/api/baselines?' + new URLSearchParams({ projectId });
    const found = await request(path, {}, '基準の版を読み込んでいます。', place);
    if (!found) {
      if (!data) body.replaceChildren(button('一覧を読み込み直す', reload));
      return false;
    }
    data = found;
    render();
    required.show(found);
    required.element.hidden = false;
    return true;
  }
  async function reload() {
    if (busy) return;
    if (await load()) message.textContent = '一覧を最新の内容にしました。';
    message.focus();
  }
  // 古い一覧のまま同じ操作を繰り返させない。入力は残す。
  function fail(place, actions) {
    if (!actions.querySelector('[data-reload]')) {
      const again = button('一覧を読み込み直す', reload);
      again.dataset.reload = '';
      actions.append(again);
    }
    place.focus();
  }

  function render(notice) {
    const open = el('div', undefined, 'actions');
    const create = button('＋ 今の資料で基準の版を作る', () => {
      draft.open = true;
      render();
      body.querySelector('form input').focus();
    });
    create.className = 'primary';
    create.disabled = !data.materials.rows.some((row) => row.readable);
    open.append(create, button('一覧を読み込み直す', reload));
    body.replaceChildren();
    if (draft.open && !create.disabled) body.append(creation());
    else body.append(open);
    if (create.disabled)
      body.append(el('p', '資料がまだありません。設計資料を登録すると、基準の版を作れます。'));
    for (const { id, released } of data.baselines) if (released) reasons.delete(id);
    if (data.unreadable)
      body.append(
        el(
          'p',
          '読めない基準の版の記録が' +
            data.unreadable +
            '件あります。消さずに残し、下の表示には含めていません。',
          'attention',
        ),
      );
    if (data.unsound)
      body.append(
        el(
          'p',
          '基準の版の記録のうち' +
            data.unsound +
            '件は、どの資料の版を使ったかを読めません。必要な版を失わないよう、この案件の古い版を自動で消していません。',
          'attention',
        ),
      );
    const list = el('div', undefined, 'baseline-list');
    const { more, next } = paged(data.baselines, step, (row) => entry(row, notice), '件');
    const add = () => {
      const nodes = next();
      list.append(...nodes);
      return nodes;
    };
    more.onclick = () => add()[0].querySelector('summary').focus();
    add();
    // 結果と書きかけの入力は、続きにあっても見えるようにする。
    const forms = data.baselines.filter((row) => reasons.has(row.id)).length;
    const missing = () =>
      (notice && !list.querySelector('[data-notice]')) ||
      list.querySelectorAll('textarea').length < forms;
    while (missing() && !more.hidden) add();
    if (!data.baselines.length) list.append(el('p', '基準の版はまだありません。'));
    body.append(list, more);
  }

  function creation() {
    const form = el('form', undefined, 'baseline-form');
    form.autocomplete = 'off';
    form.noValidate = true;
    form.setAttribute('aria-label', '基準の版を作る');
    const name = el('input');
    name.maxLength = data.titleLimit;
    const used = new Set(data.baselines.map((row) => row.title));
    const initial = '基準の版 ' + today();
    let free = initial;
    for (let n = 2; used.has(free); n++) free = initial + '（' + n + '）';
    name.defaultValue = free;
    if (draft.title !== undefined) name.value = draft.title;
    name.oninput = () => (draft.title = name.value);
    const caption = el('label', '名前（例　要件定義、基本設計）');
    caption.append(name);

    const fold = createFold('design-baseline-materials', '固定する資料');
    const boxes = data.materials.rows.map((row) => {
      const line = el('label');
      const input = el('input');
      input.type = 'checkbox';
      input.value = row.id;
      input.disabled = !row.readable;
      input.checked = row.readable && !draft.off.has(row.id);
      input.onchange = () => {
        if (input.checked) draft.off.delete(row.id);
        else draft.off.add(row.id);
        count();
      };
      line.append(input, label(row) + (row.readable ? '' : '　本文を読めないため選べません'));
      return { input, line };
    });
    const picked = () => boxes.filter(({ input }) => input.checked).map(({ input }) => input.value);
    const count = () =>
      (fold.count.textContent = picked().length + ' / ' + boxes.length + '件を選択');
    const all = (checked) => () => {
      for (const { input } of boxes)
        if (!input.disabled && input.checked !== checked) {
          input.checked = checked;
          input.onchange();
        }
    };
    count();
    const both = el('div', undefined, 'actions');
    both.append(button('すべて選ぶ', all(true)), button('選択をすべて外す', all(false)));
    fold.element.append(both, ...boxes.map(({ line }) => line));

    const save = el('button', '固定する', 'primary');
    const actions = el('div', undefined, 'actions');
    actions.append(
      save,
      button('やめる', () => {
        Object.assign(draft, empty());
        render();
        body.querySelector('button').focus();
      }),
    );
    const result = status();
    form.append(
      caption,
      fold.element,
      el('p', '非機能要件の今の入力と、確定した要件の一覧（番号・文・対応する設計書）も、一緒に残します。'),
      signerNote(document, data.signer),
      actions,
      result,
    );
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (busy) return;
      const ids = picked();
      if (!name.value.trim() || !ids.length) {
        result.textContent = ids.length
          ? '名前を入力してください。'
          : '固定する資料を1件以上選んでください。';
        return result.focus();
      }
      const { revision } = data.materials;
      const made = await post({ action: 'create', title: name.value, revision, ids }, result);
      if (!made) return fail(result, actions);
      data = made;
      Object.assign(draft, empty());
      finish({ id: made.done, text: '今の資料を固定しました。この後の変更は、ここに示します。' });
    };
    return form;
  }

  function finish(notice) {
    render(notice);
    show(body.querySelector('[data-notice]'));
  }

  const changesOf = (row) => {
    // 固定した資料の行が欠けた記録では、後から足した資料と見分けられない。
    const added = row.damaged ? 'unlisted' : 'added';
    const rows = [
      ...row.items.map((item) => ({ ...item, label: label(item), item: item.id })),
      { ...row.nonfunctional, label: '非機能要件', item: nonfunctional },
      ...(row.requirements && !row.withoutRequirements
        ? [{ ...row.requirements, label: '要件の一覧', item: requirements }]
        : []),
      ...row.added.map((item) => ({ state: added, label: label(item), item: item.id })),
    ];
    return Object.entries(states).map(([state, text]) => ({
      state,
      text,
      rows: rows.filter((other) => (other.state ?? 'same') === state),
    }));
  };

  function entry(row, notice) {
    const details = el('details', undefined, 'baseline');
    const summary = el('summary');
    const groups = changesOf(row);
    const changed = groups.filter(({ state, rows }) => state !== 'same' && rows.length);
    summary.append(el('h3', row.title || '名前なし', 'fold-title'));
    if (row.damaged) summary.append(el('span', '一部を読めない', 'version-state attention'));
    const badge = row.released ? '解除済み' : row.current ? '比較の相手' : '';
    if (badge) summary.append(el('span', badge, 'version-state'));
    summary.append(el('span', '資料 ' + row.items.length + '件', 'fold-count'));
    const note = el(
      'span',
      row.released
        ? ''
        : changed.map(({ text, rows }) => text + ' ' + rows.length + '件').join('・') || '変更なし',
      'fold-note',
    );
    if (changed.length) note.classList.add('attention');
    summary.append(note);
    details.append(summary);
    folds(details, row.id, row.current);

    const result = status();
    if (notice?.id === row.id) {
      result.dataset.notice = '';
      result.textContent = notice.text;
    }
    details.append(el('p', '固定した日時　' + signedText(row), 'signed'), result);
    if (row.released) {
      details.append(
        el('p', '解除した日時　' + signedText(row.released), 'signed'),
        el('p', '解除した理由　' + (row.released.reason || '記録なし'), 'baseline-reason'),
        el('p', '解除したため、今の資料とは比べません。固定した内容は、下から見られます。'),
      );
    }
    if (row.damaged)
      details.append(
        el('p', 'この記録の一部を読めません。読める分だけを示しています。', 'attention'),
      );
    for (const { state, text, rows } of groups) {
      if (!rows.length) continue;
      const list = el('ul');
      const { more, next } = paged(rows, step, (item) => line(row, item), '件');
      const add = () => {
        const nodes = next();
        list.append(...nodes);
        return nodes;
      };
      more.onclick = () => add()[0].querySelector('button, strong').focus();
      add();
      if (state !== 'same') {
        details.append(list, more);
        continue;
      }
      // 変更を見落とさないよう、変更なしの分は閉じておく。開閉は版ごとに覚える。
      const fold = el('details');
      const head = el('summary');
      head.append(
        el('span', row.released ? '固定した内容' : text, 'fold-title'),
        el('span', rows.length + '件', 'fold-count'),
      );
      fold.append(head, list, more);
      details.append(folds(fold, row.id + ' same'));
    }
    if (!row.requirements && !row.withoutRequirements)
      details.append(
        el(
          'p',
          'この基準の版は、要件の一覧を残す前に作りました。要件の変更は比べていません。',
          'signed',
        ),
      );
    if (row.others.length)
      details.append(
        el(
          'p',
          '固定した時に選ばなかった資料 ' +
            row.others.length +
            '件　' +
            row.others.slice(0, step).map(label).join('、') +
            (row.others.length > step ? ' ほか' : ''),
          'signed',
        ),
      );
    if (!row.released) details.append(release(row));
    if (reasons.has(row.id)) details.open = true;
    return details;
  }

  // 固定した後に仕様書を変えた理由。変更要求を使っている案件の、仕様書だけに示す。
  function explained({ requests, rest, unclear }) {
    const note = el('small');
    if (requests.length) note.append('変更要求 ');
    for (const [i, { id, number, title, status }] of requests.entries()) {
      const link = el('a', 'CR-' + number);
      link.title = title;
      link.href =
        '/ledger?' +
        new URLSearchParams({ view: 'requests', request: id }) +
        document.defaultView.location.hash;
      const now = { open: '未決', rejected: '不採用', held: '保留' }[status];
      note.append(i ? '、' : '', link, now ? '（今の採否は' + now + '）' : '');
    }
    if (unclear) note.append('　変更要求の記録の一部を読めないため、理由をすべては示せません');
    else if (rest)
      note.append(requests.length ? '　ほかに理由の記録がない変更あり' : '理由の記録なし');
    return note;
  }

  function release(row) {
    const box = el('div');
    const open = button('解除', () => {
      reasons.set(row.id, '');
      box.replaceChildren(form());
      box.querySelector('textarea').focus();
    });
    function form() {
      const node = el('form', undefined, 'baseline-form');
      node.noValidate = true;
      const reason = el('textarea');
      reason.rows = 2;
      reason.maxLength = data.reasonLimit;
      reason.value = reasons.get(row.id);
      reason.oninput = () => reasons.set(row.id, reason.value);
      const caption = el('label', '解除する理由');
      caption.append(reason);
      const actions = el('div', undefined, 'actions');
      actions.append(
        el('button', '解除する', 'danger'),
        button('やめる', () => {
          reasons.delete(row.id);
          box.replaceChildren(open);
          open.focus();
        }),
      );
      const result = status();
      node.append(
        caption,
        el('p', '比較の対象から外します。記録と固定した本文は残ります。解除は取り消せません。'),
        signerNote(document, data.signer),
        actions,
        result,
      );
      node.onsubmit = async (event) => {
        event.preventDefault();
        if (busy) return;
        if (!reason.value.trim()) {
          result.textContent = '解除する理由を入力してください。';
          return result.focus();
        }
        const fields = { action: 'release', id: row.id, reason: reason.value };
        const done = await post(fields, result);
        if (!done) return fail(result, actions);
        reasons.delete(row.id);
        data = done;
        finish({ id: row.id, text: '解除しました。' });
      };
      return node;
    }
    open.setAttribute('aria-label', '「' + (row.title || '名前なし') + '」を解除');
    box.append(reasons.has(row.id) ? form() : open);
    return box;
  }

  function line(row, item) {
    const node = el('li');
    node.dataset.item = item.item;
    const heading = el('strong', item.label);
    heading.tabIndex = -1;
    const state = el('span', '', 'version-state');
    const lost = el('span', '', 'version-state attention');
    const numbers = el('small');
    const area = el('div');
    const result = status();
    node.append(heading, ' ', state, ' ', lost, numbers);
    function mark(value, kept) {
      state.textContent = states[value] ?? '';
      state.classList.toggle('attention', !['same', null].includes(value));
      lost.textContent = kept ? '' : '本文なし';
    }
    const other = ['added', 'unlisted'].includes(item.state);
    mark(item.state, other || item.kept);
    if (other) return node;
    if (item.reasons) node.append(explained(item.reasons));
    numbers.textContent = [
      (item.no ? '第' + item.no + '版' : '版の番号が分かりません') +
        (item.state === 'changed' && item.nowNo ? ' → 現在 第' + item.nowNo + '版' : ''),
      item.renamed !== undefined && '今の名前 ' + (item.renamed || '名前なし'),
    ]
      .filter(Boolean)
      .join(' ・ ');
    const text = item.state === 'changed' ? '差を見る' : '固定した本文を見る';
    const open = button(text, () => look());
    open.setAttribute('aria-label', item.label + 'の' + text);
    open.setAttribute('aria-expanded', 'false');
    const actions = el('div', undefined, 'actions');
    actions.append(open);
    node.append(actions, area, result);

    async function look() {
      if (busy) return;
      if (open.getAttribute('aria-expanded') === 'true') {
        area.replaceChildren();
        open.setAttribute('aria-expanded', 'false');
        return;
      }
      const path =
        '/api/baselines?' + new URLSearchParams({ projectId, id: row.id, item: item.item });
      const found = await request(path, {}, '読み込んでいます。', result);
      if (!found) return result.focus();
      open.setAttribute('aria-expanded', 'true');
      // 一覧を出した後に資料が変わっていれば、今の状態を示す。
      mark(found.state, found.body !== null);
      const fixed = found.no ? '固定した第' + found.no + '版' : '固定した本文';
      const title = el('h4');
      title.tabIndex = -1;
      area.replaceChildren(title);
      if (found.body === null) {
        title.textContent = '固定した本文は残っていません';
        area.append(el('p', erasedText(found) || '固定した時の本文を読めません。'));
        return title.focus();
      }
      if (found.changes) {
        title.textContent = fixed + 'から現在までの差';
        area.append(el('p', '「旧」は固定した内容、「新」は現在の保存内容の行です。'));
        if (found.partial)
          area.append(el('p', '変更が多いため、変わった範囲をまとめて示しています。'));
        showLines(area, found.changes);
      } else {
        title.textContent = fixed + 'の内容';
        if (found.state === 'same') area.append(el('p', '現在の内容と同じです。'));
        if (found.state === 'deleted')
          area.append(el('p', '資料は削除済みです。固定した時の本文だけが残っています。'));
      }
      const whole = el('details', undefined, 'fold');
      const content = el('pre', found.body);
      content.tabIndex = 0;
      content.setAttribute('aria-label', item.label + 'の固定した本文');
      whole.open = !found.changes;
      whole.append(el('summary', '固定した本文の全文'), content);
      area.append(whole);
      if (found.erase) {
        const ask = button('固定した本文を消す', () => question(found.erase));
        ask.setAttribute('aria-label', item.label + 'の固定した本文を消す');
        area.append(ask);
      }
      title.focus();
    }

    // 過去の版の画面に出ない本文にも、誤って書いた値を消す手段を用意する。
    function question({ baselines, uses, same, unclear, confirmation }) {
      const box = el('div', undefined, 'version-question');
      const title = el('h4', '固定した本文を消しますか？');
      title.tabIndex = -1;
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', title.textContent);
      const names = baselines.map((name) => '「' + (name || '名前なし') + '」').join('、');
      box.append(
        title,
        el(
          'p',
          names +
            'で固定した本文です。' +
            usedText(uses) +
            '消すと、固定した時の内容と、今との差を見られなくなります。',
          'attention',
        ),
      );
      if (unclear)
        box.append(
          el(
            'p',
            '読めない基準の版の記録が、ほかに' +
              unclear +
              '件あります。同じ本文を使っていても、ここでは分かりません。',
            'attention',
          ),
        );
      if (item.item === nonfunctional) {
        const link = el('a', '非機能要件を開く');
        link.href = '/design?view=nonfunctional' + document.defaultView.location.hash;
        const first = el(
          'p',
          (same ? '今の入力は、この本文と同じです。' : '') +
            nonfunctionalResidue +
            '誤って入れた値を消すときは、先に非機能要件の入力を直してください。直さずに固定すると、同じ値がまた残ります。',
          'attention',
        );
        first.append(' ', link);
        box.append(first);
      }
      if (item.item === requirements) {
        const link = el('a', '要件の一覧を開く');
        link.href = '/traceability?view=requirements' + document.defaultView.location.hash;
        const first = el(
          'p',
          requirementsResidue +
            '誤って入れた値を消すときは、先に仕様書の本文を直し、要件の一覧でその要件を取り下げて「文を消す」を行ってください。消さずに固定すると、同じ値がまた残ります。',
          'attention',
        );
        first.append(' ', link);
        box.append(first);
      }
      box.append(
        el('p', '固定した日時・名前・版の番号は残ります。消した本文は元に戻せません。'),
        el('p', residue),
      );
      const erase = button('本文を消す', async () => {
        if (busy) return;
        const fields = {
          action: 'erase',
          id: row.id,
          item: item.item,
          confirmation,
          approved: true,
        };
        const done = await post(fields, result);
        if (!done) return fail(result, actions);
        data = done;
        area.replaceChildren();
        open.setAttribute('aria-expanded', 'false');
        mark(item.state, false);
        result.textContent =
          '固定した本文を消しました。' +
          ({ nonfunctional: nonfunctionalResidue, requirements: requirementsResidue }[item.item] ?? '') +
          '控え、空き領域、取り消しや照合の記録などには残ることがあります。漏れて困る値は、発行元で無効にするか変更してください。';
        show(result);
      });
      erase.className = 'danger';
      const cancel = button('やめる', () => {
        box.remove();
        for (const other of area.children) other.hidden = false;
        area.lastElementChild.focus();
      });
      for (const other of area.children) other.hidden = true;
      box.append(erase, cancel);
      area.append(box);
      title.focus();
    }
    return node;
  }

  if (!(await load())) return;
  const wanted = new URLSearchParams(document.defaultView.location.search).get('required');
  if (wanted !== null) required.reach(wanted);
}
