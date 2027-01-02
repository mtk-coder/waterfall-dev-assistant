import { api } from '/static/api/client.js';
import { createFold, entryFolds, reveal } from '/static/shared/fold.js';
import { signedList, signedText, signerNote } from '/static/shared/signoff.js';
import { el } from '/static/utils/dom.js';

// 長い一覧は少しずつ示す。候補は、示した分だけを確定の対象にする。
const steps = { candidates: 100, review: 10, confirmed: 50, excluded: 50, withdrawn: 50 };
// 「…した日時」と、これまでの操作の両方に使うため、した形で書く。
const operations = {
  confirm: '確定した',
  exclude: '対象外にした',
  carry: '選んだ文で確定し直した',
  renumber: '今の番号で確定し直した',
  withdraw: '取り下げた',
  restore: '確定に戻した',
  erase: '文を消した',
};
const operated = (line) => operations[line?.action] ?? '操作した';
const reviewed = ['changed', 'missing', 'renumbered'];
const rowsText = (lines) =>
  lines.slice(0, 3).join('、') + (lines.length > 3 ? ' ほか' + (lines.length - 3) : '') + '行';
const marksText = (marks) =>
  marks.slice(0, 3).join('、') + (marks.length > 3 ? ' ほか' + (marks.length - 3) : '') || 'なし';
const short = (text) => (text.length > 60 ? text.slice(0, 60) + '…' : text).replace(/\s+/g, ' ');
const specName = ({ title, deleted }) => (title || '名前なし') + (deleted ? '（削除済み）' : '');

function button(text, click, className) {
  const node = el('button', text, className);
  node.type = 'button';
  node.onclick = click;
  return node;
}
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
  node.scrollIntoView?.({ block: 'nearest' });
}

// 仕様書の行から要件を確定する。結果は、操作した場所に示す。
export function mountRequirements(root, projectId, request = api) {
  const view = document.defaultView;
  const title = el('h2', '要件の一覧');
  title.id = 'requirements-title';
  const message = status();
  const picker = el('select');
  picker.id = 'requirement-spec';
  const caption = el('label', '仕様書');
  caption.append(picker);
  const controls = el('div', undefined, 'actions');
  controls.append(
    caption,
    button('一覧を読み込み直す', () => reload()),
  );
  const body = el('div');
  root.replaceChildren(
    title,
    el(
      'p',
      '仕様書の行から要件の候補を出します。確定すると番号が付き、仕様書を書き換えた後も記録が残ります。確定しなくても、ほかの作業は進められます。',
    ),
    controls,
    message,
    body,
  );
  const folds = entryFolds();
  // 書きかけの選択。一覧を作り直しても、ほかの仕様書を見ても残す。
  const drafts = new Map();
  let data,
    busy = false,
    closed = false,
    wanted = new URL(view.location.href).searchParams.get('specId');
  function draft() {
    if (!drafts.has(data.specId))
      drafts.set(data.specId, {
        choices: new Map(),
        picks: new Map(),
        stays: new Set(),
        pages: {},
        all: false,
      });
    return drafts.get(data.specId);
  }
  const chosen = () => {
    const memory = drafts.get(data?.specId);
    return memory ? memory.choices.size + memory.picks.size + memory.stays.size : 0;
  };
  // 共通ナビが、画面を離れる前の確認に使う。
  const mark = () =>
    root.toggleAttribute(
      'data-unsaved',
      [...drafts.values()].some(
        ({ choices, picks, stays }) => choices.size || picks.size || stays.size,
      ),
    );

  async function call(path, options, text, place) {
    busy = true;
    body.inert = controls.inert = true;
    place.textContent = text;
    try {
      const result = await request(path, { cache: 'no-store', ...options });
      if (closed) return;
      place.textContent = '';
      return result;
    } catch (error) {
      if (closed) return;
      if (!options.method) place.textContent = '読み込めませんでした。' + error.message;
      else
        place.textContent = [400, 409, 413].includes(error.status)
          ? '保存していません。' + error.message
          : '結果を確認できません。一覧を読み込み直して、保存されたかを確かめてください。';
    } finally {
      busy = false;
      body.inert = controls.inert = false;
    }
  }

  async function load(specId, place = message) {
    const query = new URLSearchParams({ projectId, ...(specId && { specId }) });
    const found = await call('/api/requirements?' + query, {}, '要件を読み込んでいます。', place);
    if (!found) return false;
    data = found;
    render();
    return true;
  }
  async function reload(place = message) {
    if (busy) return;
    const before = chosen();
    if (await load(data?.specId ?? wanted, place)) {
      const lost = before - chosen();
      message.textContent =
        '一覧を最新の内容にしました。' +
        (lost > 0
          ? '選んでいた内容のうち' +
            lost +
            '件は、対象の行か要件が一覧からなくなったため外しました。'
          : before
            ? '選んでいた内容は残しています。'
            : '');
    }
    if (!closed) show(place.isConnected ? place : message);
  }
  picker.onchange = async () => {
    const next = picker.value;
    if (!(await load(next)) && data) picker.value = data.specId ?? '';
    picker.focus();
  };
  // 送った後に表示を作り直し、result の文を、操作した行があった場所に示す。
  async function send(fields, place, notice, forget) {
    if (busy) return;
    const { specId, shown } = data;
    const done = await call(
      '/api/requirements',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, specId, shown, ...fields }),
      },
      '処理しています。',
      place,
    );
    if (closed) return;
    if (!done) {
      // 古い一覧のまま同じ操作を繰り返させない。選択は残す。
      if (!place.nextElementSibling?.matches('[data-reload]')) {
        const again = button('一覧を読み込み直す', () => reload(place));
        again.dataset.reload = '';
        place.after(again);
      }
      return show(place);
    }
    forget?.();
    data = done;
    render(notice);
    show(body.querySelector('[data-notice]'));
  }

  function remember() {
    const url = new URL(view.location.href);
    if (!data.specId || url.searchParams.get('specId') === data.specId) return;
    url.searchParams.set('specId', data.specId);
    view.history.replaceState(view.history.state, '', url);
  }

  function render(notice) {
    message.textContent = '';
    picker.replaceChildren(
      ...data.specs.map((spec) => {
        const counts = [
          spec.candidates && '候補 ' + spec.candidates + '件',
          spec.review && '要確認 ' + spec.review + '件',
        ].filter(Boolean);
        const option = el(
          'option',
          specName(spec) + (counts.length ? '　' + counts.join('・') : ''),
        );
        option.value = spec.id;
        return option;
      }),
    );
    picker.value = data.specId ?? '';
    caption.hidden = !data.specs.length;
    body.replaceChildren();
    if (data.unreadable)
      body.append(
        el(
          'p',
          '読めない要件の記録が' +
            data.unreadable +
            '件あります。消さずに残し、下の表示には含めていません。その文が候補に出ることがあります。',
          'attention',
        ),
      );
    if (!data.specId) {
      const link = el('a', '仕様書を登録する');
      link.href = '/design?view=documents' + view.location.hash;
      const empty = el('p', '仕様書がまだありません。');
      empty.append(' ', link);
      return body.append(empty);
    }
    remember();
    const spec = data.specs.find(({ id }) => id === data.specId);
    const memory = draft();
    // 一覧からなくなった行の選択だけを忘れる。
    const keys = new Set(data.candidates.map(({ key }) => key));
    for (const key of memory.choices.keys()) if (!keys.has(key)) memory.choices.delete(key);
    const review = data.confirmed.filter(({ state }) => reviewed.includes(state));
    const ids = new Set([...data.confirmed, ...data.withdrawn].map(({ id }) => id));
    for (const id of memory.picks.keys()) if (!ids.has(id)) memory.picks.delete(id);
    const moving = new Set(review.filter(({ move }) => move).map(({ id }) => id));
    for (const id of memory.stays) if (!moving.has(id)) memory.stays.delete(id);
    mark();

    body.append(
      el(
        'p',
        '要件 ' +
          spec.confirmed +
          '件 ・ 候補 ' +
          spec.candidates +
          '件 ・ 要確認 ' +
          spec.review +
          '件',
        'requirement-counts',
      ),
    );
    const shifted = data.confirmed.filter((row) => row.state === 'same' && row.nowMarks).length;
    if (shifted)
      body.append(
        el(
          'p',
          '行の番号がずれた要件が' +
            shifted +
            '件あります。1からの連番に行を足したか動かしたためとみなし、確認は求めていません。番号が要件の番号なら、「確定した要件」で前後の番号を確かめてください。',
          'attention',
        ),
      );
    if (data.unclosed)
      body.append(
        el(
          'p',
          data.unclosed +
            '行で始まるコードの囲みが閉じていません。その後の行は、候補に含めていません。仕様書に囲みの終わりを足してください。',
          'attention',
        ),
      );
    if (spec.deleted)
      body.append(
        el('p', 'この仕様書は削除済みです。確定した要件の記録だけが残っています。', 'attention'),
      );
    else if (!data.readable)
      body.append(
        el(
          'p',
          '仕様書の本文を読めないため、今の文と比べられません。要件の記録は残っています。',
          'attention',
        ),
      );
    const options = targets();
    const groups = [
      ['review', '要確認', review, (row, at) => reviewItem(row, options, at)],
      ['candidates', '候補', data.candidates],
      ['confirmed', '確定した要件', data.confirmed, (row, at) => confirmedItem(row, options, at)],
      ['excluded', '対象外', data.excluded, excludedItem, false],
      [
        'withdrawn',
        '取り下げ',
        data.withdrawn,
        (row, at) => withdrawnItem(row, options, at),
        false,
      ],
    ];
    for (const [key, name, rows, item, initial] of groups) {
      if (!rows.length && notice?.group !== key && !['candidates', 'confirmed'].includes(key))
        continue;
      const fold = createFold('requirement-' + key, name, { initial });
      fold.element.dataset.group = key;
      const total = key === 'candidates' ? rows.length + data.rest : rows.length;
      fold.count.textContent = total + '件';
      const text = typeof notice?.text === 'function' ? notice.text() : notice?.text;
      const told = notice?.group === key ? noticeLine(text) : undefined;
      if (key === 'candidates') {
        if (told) fold.element.append(told);
        fold.element.append(
          ...undoLast(),
          rows.length ? candidateForm(rows, review) : emptyCandidates(spec),
          ...skippedRows(),
        );
      } else if (rows.length || told) {
        if (key === 'review') fold.element.append(...renumberAll(rows), ...moveAll(rows));
        fold.element.append(...listed(key, rows, item, told, notice?.at));
      } else fold.element.append(el('p', 'まだありません。'));
      body.append(fold.element);
    }
  }
  function noticeLine(text) {
    const node = status();
    node.dataset.notice = '';
    node.textContent = text;
    return node;
  }
  function emptyCandidates(spec) {
    return el(
      'p',
      spec.deleted || !data.readable
        ? '候補はありません。'
        : spec.confirmed || data.excluded.length || data.withdrawn.length
          ? '新しい候補はありません。'
          : '候補になる行がありません。',
    );
  }

  // 候補に含めない行も、理由ごとに示す。要件の行を黙って落とさない。
  function skippedRows() {
    const groups = data.skipped ?? [];
    if (!groups.length) return [];
    const total = groups.reduce((sum, { count }) => sum + count, 0);
    const details = el('details', undefined, 'fold');
    details.append(
      el('summary', '候補に含めていない行 ' + total + '件'),
      el(
        'p',
        '要件の行があれば、仕様書で、見出しやコードの囲みではない普通の行にすると候補に出ます。表の見出しと取り違えた行は、その上に見出しの行を足します。',
      ),
      ...groups.flatMap(({ reason, count, rows }) => {
        const list = el('ul');
        list.append(...rows.map(({ line, text }) => el('li', line + '行　' + text)));
        if (count > rows.length) list.append(el('li', 'ほか' + (count - rows.length) + '件'));
        return [el('p', reason + ' ' + count + '件'), list];
      }),
    );
    return [folds(details, 'skipped')];
  }
  // 直前にまとめて確定・対象外にした分を、確かめてから候補に戻す。
  function undoLast() {
    const { last } = data;
    if (!last || !data.readable) return [];
    const { id, confirmed, excluded, kept } = last;
    const what = [confirmed && '確定' + confirmed + '件', excluded && '対象外' + excluded + '件']
      .filter(Boolean)
      .join('と');
    const place = el('div');
    const result = status();
    const actions = el('div', undefined, 'actions');
    const ask = button('直前の' + what + 'を取り消す', () => {
      actions.hidden = true;
      const box = el('div', undefined, 'version-question');
      box.setAttribute('role', 'group');
      const question = el('h4', '直前の' + what + 'を取り消しますか？');
      box.setAttribute('aria-label', question.textContent);
      question.tabIndex = -1;
      box.append(
        question,
        el('p', signedText(last) + 'の操作です。要件と対象外の記録を消し、候補に戻します。'),
        ...(kept
          ? [
              el(
                'p',
                'その後に別の操作をしたか、タスクを結び付けたか、仕様書の行が変わった' +
                  kept +
                  '件は、そのまま残します。',
              ),
            ]
          : []),
        button(
          '取り消して候補に戻す',
          () =>
            send({ action: 'undo', batch: id, count: confirmed + excluded }, result, {
              group: 'candidates',
              text:
                '直前の' +
                what +
                'を取り消し、候補に戻しました。' +
                (kept ? kept + '件はそのまま残しています。' : ''),
            }),
          'danger',
        ),
        button('やめる', () => {
          place.replaceChildren();
          actions.hidden = false;
          ask.focus();
        }),
      );
      place.replaceChildren(box);
      question.focus();
    });
    actions.append(ask);
    return [actions, place, result];
  }

  // 件数の多い一覧を区切って示す。told は、操作した行があった場所に出す結果。
  function listed(key, rows, item, told, at = 0) {
    const { pages } = draft();
    const list = el('ul', undefined, 'requirement-list');
    const more = button('', () => {
      const from = shown;
      pages[key] = shown + steps[key];
      add(pages[key]);
      list.querySelectorAll(':scope > li')[from]?.querySelector('input, strong')?.focus();
    });
    let shown = 0;
    function add(until) {
      const next = rows.slice(shown, until);
      list.append(...next.map((row, i) => item(row, shown + i)));
      shown += next.length;
      more.hidden = shown >= rows.length;
      more.textContent = '続きを表示（残り' + (rows.length - shown) + '件）';
    }
    add(Math.max(pages[key] ?? steps[key], told ? at + 1 : 0));
    if (told) {
      const line = el('li');
      line.append(told);
      list.insertBefore(line, list.children[at] ?? null);
    }
    return [list, more];
  }

  function candidateForm(rows, review) {
    const memory = draft();
    const { choices, pages } = memory;
    // 要件でなさそうな行は、初めはチェックしない。変えた行だけを覚える。
    const isOn = (row) => choices.get(row.key) ?? !row.hint;
    const choose = (row, on) => {
      if (on === !row.hint) choices.delete(row.key);
      else choices.set(row.key, on);
    };
    const form = el('form', undefined, 'requirement-form');
    form.setAttribute('aria-label', '候補を確定する');
    form.autocomplete = 'off';
    form.append(
      el(
        'p',
        '要件でない行はチェックを外します。外した行は「対象外」として残り、次からは候補に出ません。後で候補に戻せます。',
      ),
    );
    const waiting = review.filter(({ state, doubt }) => state === 'missing' || doubt).length;
    if (waiting)
      form.append(
        el(
          'p',
          '引き継ぎ先を決めていない要件が' +
            waiting +
            '件あります。番号を振り直した行や、文を書き直しただけの行は、ここで確定せず、先に上の「要確認」で引き継いでください。',
          'attention',
        ),
      );
    const boxes = [];
    const save = el('button', '', 'primary');
    const rest = el('p');
    const all = el('input');
    all.type = 'checkbox';
    all.checked = memory.all;
    const allText = el('span');
    const allLine = el('label', undefined, 'requirement-all');
    allLine.append(all, ' ', allText);
    // 確定に送る行。表示していない行は、人が選んだときだけ含める。
    const sending = () => (all.checked ? rows : rows.slice(0, boxes.length));
    function count() {
      const target = sending();
      const on = target.filter(isOn).length;
      const out = target.length - on;
      const unseen = target.length - boxes.length;
      save.textContent =
        (on
          ? '選んだ' + on + '件を確定' + (out ? '（外した' + out + '件は対象外）' : '')
          : '外した' + out + '件を対象外にする') +
        (unseen ? '。うち' + unseen + '件は表示していません' : '');
      const hidden = rows.slice(boxes.length);
      allLine.hidden = !hidden.length;
      const hinted = hidden.filter((row) => !isOn(row)).length;
      allText.textContent =
        '表示していない' +
        hidden.length +
        '件も、まとめて処理する' +
        (hinted ? '（うち' + hinted + '件は対象外）' : '');
      const left = rows.length + data.rest - target.length;
      rest.textContent = left
        ? (all.checked ? '一度に処理できる件数を超えた' : '表示していない') +
          left +
          '件は変わらず、候補に残ります。'
        : '';
      rest.hidden = !left;
      mark();
    }
    all.onchange = () => {
      memory.all = all.checked;
      count();
    };
    function item(row) {
      const node = el('li');
      const line = el('label', undefined, 'requirement-choice');
      const input = el('input');
      input.type = 'checkbox';
      input.value = row.key;
      input.checked = isOn(row);
      input.onchange = () => {
        choose(row, input.checked);
        count();
      };
      boxes.push({ input, row });
      const text = el('span', row.text, 'requirement-text');
      line.append(input, el('small', rowsText(row.lines)), text);
      node.append(line);
      if (row.marks?.length) node.append(el('small', '行の番号 ' + marksText(row.marks)));
      if (row.hint)
        node.append(
          el('small', row.hint + 'のようです。要件なら、チェックを付けてください。', 'attention'),
        );
      if (row.twinOf)
        node.append(
          el(
            'small',
            row.twinOf +
              'の文と、行頭の番号を除いて同じです。同じ要件なら、先に上の「要確認」で引き継いでください。',
            'attention',
          ),
        );
      if (row.duplicate)
        node.append(
          el(
            'small',
            '同じ番号の行がほかにもあります。番号が使われていれば、別の番号を付けます。',
            'attention',
          ),
        );
      if (row.unclear) node.append(el('small', '未定や要確認の言葉があります。', 'attention'));
      return node;
    }
    const [list, more] = listed('candidates', rows, item);
    const next = more.onclick;
    more.onclick = () => {
      next();
      count();
    };
    const every = (checked) => () => {
      for (const { input, row } of boxes) {
        input.checked = checked;
        choose(row, checked);
      }
      count();
    };
    const pickers = el('div', undefined, 'actions');
    pickers.append(
      button('表示中をすべて選ぶ', every(true)),
      button('表示中の選択をすべて外す', every(false)),
    );
    const actions = el('div', undefined, 'actions');
    actions.append(save);
    const result = status();
    form.append(pickers, list, more);
    if (rows.length > boxes.length) form.append(allLine);
    form.append(rest, signerNote(document, data.signer), actions, result);
    count();
    form.onsubmit = (event) => {
      event.preventDefault();
      const target = sending();
      const keysOf = (on) => target.filter((row) => isOn(row) === on).map(({ key }) => key);
      const [confirm, exclude] = [keysOf(true), keysOf(false)];
      const text = () => {
        const left = data.candidates.length + data.rest;
        return [
          confirm.length && confirm.length + '件を確定しました。',
          exclude.length && exclude.length + '件を対象外にしました。',
          left && '候補がまだ' + left + '件残っています。',
        ]
          .filter(Boolean)
          .join('');
      };
      return send(
        { action: 'confirm', confirm, exclude },
        result,
        { group: 'candidates', text },
        () => {
          for (const { key } of target) choices.delete(key);
          delete pages.candidates;
          memory.all = false;
        },
      );
    };
    return form;
  }

  // 1件の行。見出しに番号、続けて文と位置、最後に操作と結果を置く。
  function entry(row, name) {
    const node = el('li');
    node.dataset.id = row.id;
    const head = el('strong', name);
    head.tabIndex = -1;
    // 番号と同じ文字で始まる文は、番号を二重に示さない。
    const own = row.text?.startsWith(name) ? row.text.slice(name.length) : row.text;
    const text = el(
      'span',
      own?.replace(/^[\s:：/]+/, '') ?? '文は消しました。',
      'requirement-text',
    );
    node.append(head, ' ', text);
    const actions = el('div', undefined, 'actions');
    const result = status();
    const label = (text, click, className) => {
      const b = button(text, click, className);
      b.setAttribute('aria-label', name + 'を' + text);
      return b;
    };
    return { node, actions, result, label };
  }
  function history(row) {
    const [latest] = row.history;
    const lines = row.history.map(
      (line) =>
        operated(line) +
        '　' +
        signedText(line) +
        (line.before === undefined
          ? ''
          : '　前の文：' + (line.before === null ? '消しました' : line.before)),
    );
    return [
      el('p', operated(latest) + '日時　' + signedText(latest), 'signed'),
      ...(lines.length > 1 ? [folds(signedList(document, 'これまでの操作', lines), row.id)] : []),
    ];
  }
  // 表の番号の列や「1.」の番号。文には含めず、別に示す。
  function marksNote(row) {
    if (row.nowMarks)
      return [
        el(
          'small',
          '行の番号 ' +
            marksText(row.marks) +
            ' → ' +
            marksText(row.nowMarks) +
            (row.state === 'same' ? '（行の追加や移動による連番のずれとみなしています）' : ''),
          row.state === 'same' ? undefined : 'attention',
        ),
      ];
    return row.marks?.length ? [el('small', '行の番号 ' + marksText(row.marks))] : [];
  }
  const numberNote = (row) =>
    row.code && row.code.toUpperCase() !== row.number?.toUpperCase()
      ? [el('small', '仕様書の番号は ' + row.code + ' です。')]
      : [];

  // 選択肢は多いことがあるため、1度だけ作って写す。
  function targets() {
    const group = el('optgroup');
    group.label = 'ほかの候補（行の順）';
    const known = new Map();
    for (const row of data.candidates) {
      const option = el('option', short(row.text) + '（' + rowsText(row.lines) + '）');
      option.value = row.key;
      known.set(row.key, option);
      group.append(option);
    }
    // 番号が同じ要件の「今の文」になっている行と、取り下げ・対象外の行。
    const taken = (data.held ?? []).map((row) => {
      const option = el('option', short(row.text) + '（' + rowsText(row.lines) + '）');
      option.value = row.key;
      return { option, status: row.status };
    });
    return { group, known, taken };
  }
  const settleNumbers = (rows, result, at) =>
    send({ action: 'renumber', ids: rows.map(({ id }) => id) }, result, {
      group: 'review',
      at,
      text:
        rows.length > 1
          ? '番号だけが変わった' + rows.length + '件を、今の行の番号で確定し直しました。'
          : rows[0].number + 'を、今の行の番号で確定し直しました。',
    });
  function renumberAll(review) {
    const rows = review.filter(({ state }) => state === 'renumbered');
    if (rows.length < 2) return [];
    const result = status();
    const actions = el('div', undefined, 'actions');
    actions.append(
      button('番号だけが変わった' + rows.length + '件を、まとめて確定し直す', () =>
        settleNumbers(rows, result),
      ),
    );
    return [actions, result];
  }
  // 番号だけが変わったとみられる要件の一覧。前後の文を見て、外すものを決めてからまとめて引き継ぐ。
  function moveAll(review) {
    const rows = review.filter(({ move }) => move);
    if (rows.length < 2) return [];
    const { stays } = draft();
    const details = el('details', undefined, 'fold');
    const list = el('ul', undefined, 'requirement-list');
    const result = status();
    const save = button('', () => {
      const ids = rows.filter(({ id }) => !stays.has(id)).map(({ id }) => id);
      if (!ids.length) return (result.textContent = '引き継ぐ要件を選んでください。');
      return send({ action: 'carryAll', ids }, result, {
        group: 'review',
        text: ids.length + '件を、一覧の今の文で確定し直しました。要件の番号は変わりません。',
      });
    });
    const count = () => {
      save.textContent = '選んだ' + (rows.length - stays.size) + '件を、まとめて引き継ぐ';
      mark();
    };
    for (const row of rows) {
      const node = el('li');
      const line = el('label', undefined, 'requirement-choice');
      const input = el('input');
      input.type = 'checkbox';
      input.checked = !stays.has(row.id);
      input.onchange = () => {
        if (input.checked) stays.delete(row.id);
        else stays.add(row.id);
        count();
      };
      const text = el('span', undefined, 'requirement-text');
      text.append(
        el('small', '前の文　' + row.text),
        el('small', '今の文　' + row.move.text + '（' + rowsText(row.move.lines) + '）'),
      );
      line.append(input, el('strong', row.number), text);
      node.append(line);
      list.append(node);
    }
    count();
    const actions = el('div', undefined, 'actions');
    actions.append(save);
    details.append(
      el('summary', '番号だけが変わったとみられる要件 ' + rows.length + '件を、まとめて確かめる'),
      el(
        'p',
        '行頭の番号を除いた文が、仕様書の1行とだけ同じ要件です。前後の文を確かめ、違うものはチェックを外してください。',
      ),
      list,
      actions,
      result,
    );
    return [folds(details, 'moves')];
  }

  const optionOf = (row, before = '') => {
    const option = el('option', before + short(row.text) + '（' + rowsText(row.lines) + '）');
    option.value = row.key;
    return option;
  };
  // 引き継ぎ先の選択と保存。取り下げや対象外の行も選べる。選べる行がなければ null。
  function chooser(row, { group, known, taken }, { result, label, action, place }) {
    const { picks } = draft();
    const twins = row.twins ?? [];
    const { now } = row;
    const listed = new Set(twins.map(({ key }) => key));
    if (now) listed.add(now.key);
    const others = taken.filter(({ option: { value } }) => !listed.has(value) && value !== row.key);
    if (!now && !known.size && !twins.length && !others.length) return null;
    const select = el('select');
    const initial = now && !row.doubt ? now.key : '';
    if (!initial) {
      const none = el('option', '選んでください');
      none.value = '';
      select.append(none);
    }
    const add = (name, options) => {
      if (!options.length) return;
      const part = el('optgroup');
      part.label = name;
      part.append(...options);
      select.append(part);
    };
    add(
      '番号を除くと同じ文の行',
      twins.map((twin) => optionOf(twin)),
    );
    if (now) select.append(optionOf(now, '番号が同じ行：'));
    const near = (row.near ?? []).filter((key) => known.has(key) && !listed.has(key));
    add(
      '近い位置の候補',
      near.map((key) => known.get(key).cloneNode(true)),
    );
    for (const key of near) listed.add(key);
    for (const [status, name] of [
      ['confirmed', 'ほかの要件と番号が同じ行'],
      ['withdrawn', '取り下げた要件の行'],
      ['excluded', '対象外にした行'],
    ])
      add(
        name,
        others.filter((item) => item.status === status).map(({ option }) => option.cloneNode(true)),
      );
    if ([...known.keys()].some((key) => !listed.has(key))) {
      const rest = group.cloneNode(true);
      for (const option of [...rest.children]) if (listed.has(option.value)) option.remove();
      select.append(rest);
    }
    select.value = picks.get(row.id) ?? initial;
    // 選んでいた候補がなくなれば、別の候補を選んだことにしない。
    if (select.selectedIndex < 0) {
      select.value = initial;
      picks.delete(row.id);
    }
    select.onchange = () => {
      if (select.value === initial) picks.delete(row.id);
      else picks.set(row.id, select.value);
      mark();
    };
    const caption = el('label', '引き継ぎ先', 'requirement-target');
    caption.append(select);
    select.setAttribute('aria-label', row.number + 'の引き継ぎ先');
    const save = label(action, () => {
      if (!select.value) {
        result.textContent = '引き継ぎ先の文を選んでください。';
        return select.focus();
      }
      return send(
        { action: 'carry', id: row.id, key: select.value },
        result,
        {
          ...place,
          text: row.number + 'を、選んだ文で確定しました。番号は変わりません。',
        },
        () => picks.delete(row.id),
      );
    });
    return { caption, select, save };
  }
  // 確定済みか取り下げた要件を、別の行に結び直す。選択肢は、開いたときに作る。
  function relink(row, options, { result, label, place }) {
    if (!options.known.size && !options.taken.some(({ option }) => option.value !== row.key))
      return [];
    const box = el('div');
    const open = label('別の行に結び直す', () => expand().focus());
    function expand() {
      const made = chooser(row, options, { result, label, action: '選んだ行に結び直す', place });
      const actions = el('div', undefined, 'actions');
      actions.append(
        made.save,
        button('やめる', () => {
          draft().picks.delete(row.id);
          mark();
          result.textContent = '';
          box.replaceChildren();
          open.hidden = false;
          open.focus();
        }),
      );
      box.replaceChildren(made.caption, actions);
      open.hidden = true;
      return made.select;
    }
    // 選びかけていれば、一覧を作り直した後も開いておく。
    if (draft().picks.has(row.id)) expand();
    return [open, box];
  }
  function reviewItem(row, options, at) {
    const changed = row.state === 'changed';
    const { node, actions, result, label } = entry(row, row.number);
    if (row.state === 'renumbered') {
      const [open, box] = relink(row, options, { result, label, place: { group: 'review', at } });
      node.append(
        el('p', '文は同じですが、行の番号が変わりました。', 'attention'),
        ...marksNote(row),
        el('small', rowsText(row.lines)),
        el('small', '別の要件に変わったときは取り下げます。'),
        ...history(row),
      );
      actions.append(label('今の番号で確定し直す', () => settleNumbers([row], result, at)));
      if (open) actions.append(open);
      actions.append(withdrawal(row, label, result, 'review', at));
      node.append(actions, ...(box ? [box] : []), result);
      return node;
    }
    const clues = [
      row.twins?.length &&
        '行頭の番号を除くと同じ文の行があります。番号だけが変わったときは、その行を選んでください。',
      row.owner && '番号が同じ行の今の文は、' + row.owner + 'の文と、行頭の番号を除いて同じです。',
      row.rival &&
        '行頭の番号を除くと同じ文の行が、' +
          row.rival +
          'として確定済みです。同じ要件なら、' +
          row.rival +
          'を取り下げると、その行を選べます。',
    ].filter(Boolean);
    if (row.doubt && !clues.length)
      clues.push('番号を振り直した可能性があるため、引き継ぎ先は初めから選んでいません。');
    node.append(
      el(
        'p',
        changed ? '番号が同じ行の文が変わりました。' : '対応する文がありません。',
        'attention',
      ),
      ...clues.map((text) => el('p', text, 'attention')),
      ...numberNote(row),
      ...marksNote(row),
    );
    if (changed) {
      const now = el('p', '今の文（' + rowsText(row.now.lines) + '）　');
      now.append(el('span', row.now.text, 'requirement-text'));
      node.append(now);
    }
    const made = chooser(row, options, {
      result,
      label,
      action: changed ? '選んだ文で確定し直す' : '引き継ぐ',
      place: { group: 'review', at },
    });
    if (made) {
      node.append(made.caption);
      actions.append(made.save);
    } else node.append(el('p', '引き継げる候補がありません。'));
    actions.append(withdrawal(row, label, result, 'review', at));
    node.append(
      el('small', '別の要件に変わったときは取り下げます。新しい文は、候補から確定します。'),
      ...history(row),
      actions,
      result,
    );
    return node;
  }
  const withdrawal = (row, label, result, group, at) =>
    label('取り下げ', () =>
      send({ action: 'withdraw', id: row.id }, result, {
        group,
        at,
        text: row.number + 'を取り下げました。下の「取り下げ」から戻せます。',
      }),
    );

  function confirmedItem(row, options, at) {
    const { node, actions, result, label } = entry(row, row.number);
    const state = {
      changed: '文が変わりました（上の「要確認」で確かめてください）',
      missing: '対応する文がありません（上の「要確認」で確かめてください）',
      renumbered: '行の番号が変わりました（上の「要確認」で確かめてください）',
    }[row.state];
    if (state) node.append(el('small', state, 'attention'));
    else if (row.lines.length) node.append(el('small', rowsText(row.lines)));
    node.append(...numberNote(row), ...marksNote(row), ...history(row));
    // 要確認の要件は、上の欄で文を見比べてから取り下げる。
    const place = { group: 'confirmed', at };
    const [open, box] =
      data.readable && !state ? relink(row, options, { result, label, place }) : [];
    if (open) actions.append(open);
    if (data.readable && !state) actions.append(withdrawal(row, label, result, 'confirmed', at));
    node.append(actions, ...(box ? [box] : []), result);
    return node;
  }

  function excludedItem(row, at) {
    const { node, actions, result, label } = entry(row, '対象外');
    node.append(
      el('small', row.present ? rowsText(row.lines) : '今の仕様書にこの文はありません。'),
      ...history(row),
    );
    if (data.readable)
      actions.append(
        label('候補に戻す', () =>
          send({ action: 'restore', id: row.id }, result, {
            group: 'excluded',
            at,
            text: row.present
              ? '候補に戻しました。'
              : '対象外の記録を消しました。同じ文を書くと、候補に出ます。',
          }),
        ),
      );
    actions
      .querySelector('button')
      ?.setAttribute('aria-label', '「' + short(row.text ?? '') + '」を候補に戻す');
    node.append(actions, result);
    return node;
  }

  function withdrawnItem(row, options, at) {
    const { node, actions, result, label } = entry(row, row.number);
    if (row.present)
      node.append(el('small', '仕様書には、この文が残っています（' + rowsText(row.lines) + '）。'));
    if (row.takenBy)
      node.append(
        el(
          'small',
          'この文は、今は' +
            row.takenBy +
            'の要件の文です。確定に戻すには、別の行に結び直すか、先に' +
            row.takenBy +
            'を取り下げます。',
        ),
      );
    node.append(...history(row));
    const place = el('div');
    if (data.readable && row.text === null) {
      if (row.present)
        actions.append(
          label('仕様書の文で確定に戻す', () =>
            send({ action: 'restore', id: row.id }, result, {
              group: 'withdrawn',
              at,
              text: row.number + 'を、仕様書の今の文で確定に戻しました。',
            }),
          ),
        );
      else if (!row.takenBy)
        node.append(
          el('small', '同じ文を仕様書に書くと、確定に戻せます。別の文は候補から確定します。'),
        );
    }
    if (data.readable && row.text !== null) {
      const ask = label('文を消す', () => {
        actions.hidden = true;
        const box = el('div', undefined, 'version-question');
        box.setAttribute('role', 'group');
        box.setAttribute('aria-label', row.number + 'の文を消しますか？');
        const question = el('h4', row.number + 'の文を消しますか？');
        question.tabIndex = -1;
        box.append(
          question,
          el(
            'p',
            '誤って書いた値などを、この要件の記録から消します。これまでの操作に残る前の文も消します。消した文は元に戻せません。番号、日時、照合用の値（SHA-256）は残ります。',
          ),
          el(
            'p',
            '同じ文が仕様書に残っていても、候補には出ません。もう一度要件にするときは、仕様書に同じ文がある間に「仕様書の文で確定に戻す」を押します。',
          ),
          el(
            'p',
            '同じ値は、仕様書、過去の版、基準の版の要件の一覧、自動で作ったタスク、以前の控え、データベースのファイルの空き領域などに残ることがあります。漏れて困る値は、発行元で無効にするか変更してください。',
          ),
          button(
            '文を消す',
            () =>
              send({ action: 'erase', id: row.id }, result, {
                group: 'withdrawn',
                at,
                text: row.number + 'の文を消しました。',
              }),
            'danger',
          ),
          button('やめる', () => {
            place.replaceChildren();
            actions.hidden = false;
            ask.focus();
          }),
        );
        place.replaceChildren(box);
        question.focus();
      });
      if (!row.takenBy)
        actions.append(
          label('確定に戻す', () =>
            send({ action: 'restore', id: row.id }, result, {
              group: 'withdrawn',
              at,
              text: row.number + 'を確定に戻しました。',
            }),
          ),
        );
      actions.append(ask);
    }
    const [open, box] = data.readable
      ? relink(row, options, { result, label, place: { group: 'withdrawn', at } })
      : [];
    if (open) actions.append(open);
    node.append(actions, place, ...(box ? [box] : []), result);
    return node;
  }

  const ready = (async () => {
    if ((await load(wanted)) || !wanted || closed) return;
    // 古いリンクの仕様書がなければ、理由を残して一覧を出す。
    const reason = message.textContent;
    wanted = null;
    if (await load()) message.textContent = reason;
  })();
  return { ready, close: () => (closed = true) };
}

// 対応表の処理とは分け、タブを開いたときだけ読み込む。
const root = document.getElementById('requirements');
const nav = document.getElementById('app-nav')?.dataset;
let mounted;
function open() {
  if (document.body.dataset.view !== 'requirements' || nav.projectState !== 'ready') return;
  const projectId = nav.activeProjectId;
  // 別の画面から戻っただけでは作り直さず、選択を残す。
  if (mounted?.projectId === (projectId ?? '')) return;
  mounted?.close();
  root.removeAttribute('data-unsaved');
  if (!projectId) {
    mounted = { projectId: '', close: () => {} };
    return root.replaceChildren(
      Object.assign(el('h2', '要件の一覧'), { id: 'requirements-title' }),
      el('p', '作業中の案件を選ぶと、要件の一覧を表示します。'),
    );
  }
  mounted = { projectId, ...mountRequirements(root, projectId) };
}
if (root && nav) {
  document.addEventListener('ach:project-state', open);
  document.addEventListener('ach:screen', open);
  document.defaultView.addEventListener('beforeunload', (event) => {
    if (root.hasAttribute('data-unsaved')) event.preventDefault();
  });
  open();
}
