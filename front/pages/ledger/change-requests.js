import { createFold, entryFolds, reveal } from '/static/shared/fold.js';
import { signedText, signerNote } from '/static/shared/signoff.js';
import { el } from '/static/utils/dom.js';
import { anchor, button, clean, residue, same, status } from '/static/pages/ledger/parts.js';

const states = { open: '未決', adopted: '採用', rejected: '不採用', held: '保留' };
const entries = { ...states, reopened: '採否の取り消し' };
const undecided = (row) => ['open', 'held'].includes(row.status);
// 依頼を直すと、これまでの採否に写しが1つ増えるか。サーバーが写しを残す条件と合わせる。
const copies = (row) => row.history.some((item) => item.requestAt === null);
const erasing =
  '誤って書いた値を消すときは、「これまでの採否」を開き、「採否を決めた時の依頼」がある記録で「この記録の文を消す」を押してください。';
const step = 20;
const adding = 'new';
const texts = ['title', 'content', 'reason', 'impact'];
const names = {
  title: '題名',
  content: '依頼内容',
  reason: '理由',
  impact: '影響',
  specIds: '対象の仕様書',
};

const label = (row) => 'CR-' + row.number;

// 変更要求の登録と採否。登録しなくても仕様書は直せる。結果は、操作した場所の近くに示す。
export async function mountChangeRequests(root, projectId, api) {
  const title = el('h2', '変更要求');
  title.id = 'change-requests-title';
  const message = status();
  const body = el('div');
  root.replaceChildren(
    title,
    el(
      'p',
      '仕様を変える依頼と、その採否を残します。採用してから仕様書を直すと、直す前と直した後の版が残ります。登録しなくても、仕様書はいつでも直せます。',
    ),
    message,
    body,
  );
  const folds = entryFolds();
  // 書きかけの入力。一覧を作り直しても残し、保存したか「やめる」を押したときだけ捨てる。
  // base は開いた時の値、edits は利用者が変えた欄、conflicts は別の画面でも変わった欄。
  const drafts = new Map();
  const choices = new Map();
  const reopens = new Map();
  const blank = () => ({
    key: globalThis.crypto.randomUUID(),
    base: { title: '', content: '', reason: '', impact: '', specIds: [] },
    edits: {},
    conflicts: new Set(),
  });
  const valuesOf = ({ title, content, reason, impact, specIds }) => ({
    ...{ title, content, reason, impact, specIds },
  });
  const current = ({ base, edits }) => ({ ...base, ...edits });
  let data,
    busy = false,
    turn = 0,
    opened = new Set(),
    reached = step;

  // 共通ナビが、画面を離れる前の確認に使う。
  const mark = () =>
    root.toggleAttribute(
      'data-unsaved',
      [...drafts.values()].some(({ edits }) => Object.keys(edits).length > 0) ||
        [...choices.values(), ...reopens.values()].some(({ reason }) => reason.trim()),
    );

  // 触っていない欄は最新の値にし、利用者が変えた欄だけを残す。
  function follow(draft, row) {
    const { base, edits, conflicts } = draft;
    for (const key of Object.keys(edits))
      if (same(Array.isArray(edits[key]) ? edits[key] : clean(edits[key]), row[key])) {
        delete edits[key];
        conflicts.delete(key);
      } else if (!same(base[key], row[key])) conflicts.add(key);
    draft.base = valuesOf(row);
  }
  // 応答が届かなかった記録が、実は保存されていたか。開いた後に増えた記録と比べる。
  const recorded = (row, draft, decision) =>
    row.history.length > draft.count &&
    row.history[0].decision === decision &&
    row.history[0].reason === clean(draft.reason);

  // 一覧を受け取る。保存済みと分かった書きかけを片付け、その結果を返す。
  function take(next) {
    data = next;
    const found = [];
    const fresh = drafts.get(adding);
    const made = fresh && data.requests.find((row) => row.id === 'CR-' + fresh.key);
    if (made) {
      drafts.delete(adding);
      follow(fresh, made);
      if (Object.keys(fresh.edits).length) drafts.set(made.id, { ...fresh, conflicts: new Set() });
      found.push({ id: made.id, text: label(made) + ' として登録されていました。' });
    }
    for (const row of data.requests) {
      const draft = drafts.get(row.id);
      if (draft) {
        const changed = Object.keys(draft.edits).length;
        follow(draft, row);
        if (changed && !Object.keys(draft.edits).length) {
          drafts.delete(row.id);
          found.push({ id: row.id, text: '入力した内容は、すでに保存されています。' });
        }
      }
      const choice = choices.get(row.id);
      if (choice && recorded(row, choice, choice.decision)) {
        choices.delete(row.id);
        found.push({ id: row.id, text: states[choice.decision] + 'として記録されていました。' });
      }
      const reopen = reopens.get(row.id);
      if (reopen && recorded(row, reopen, 'reopened')) {
        reopens.delete(row.id);
        found.push({ id: row.id, text: '採否は取り消されていました。' });
      }
    }
    return found;
  }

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
          : '結果を確認できません。入力は残しています。一覧を読み込み直して、保存されたかを確かめてください。';
    } finally {
      busy = false;
      body.inert = false;
    }
  }
  async function load(place = message) {
    const path = '/api/ledger?' + new URLSearchParams({ projectId });
    const next = await request(path, {}, '変更要求を読み込んでいます。', place);
    return next ? take(next) : null;
  }
  // key は、押した書きかけの場所。入力を残したまま最新にし、その場所に結果を示す。
  async function reload(key, place = message) {
    if (busy) return;
    const found = await load(place);
    if (!found) return show(place);
    // 一覧の上のボタンで読み込み直したときは、すべての書きかけについて示す。
    const id = key?.split(':').at(-1);
    const writing = [...drafts].filter(([name]) => !id || name === id).map(([, draft]) => draft);
    const text =
      '一覧を最新の内容にしました。' +
      (writing.some(({ conflicts }) => conflicts.size)
        ? '別の画面と食い違う欄の今の値を、入力欄の下に示しています。'
        : writing.length || [choices, reopens].some((map) => (id ? map.has(id) : map.size))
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
      // 古い一覧のまま同じ操作を繰り返させない。入力は残す。
      if (!actions.querySelector('[data-reload]')) {
        const again = button('一覧を読み込み直す', () => reload(key, place));
        again.dataset.reload = '';
        actions.append(again);
      }
      return show(place);
    }
    const notice = done(result);
    take(result);
    finish({ id: result.done, ...notice });
  }

  // 結果が折りたたみの中や画面の外にあっても、見える場所に出す。
  function show(node) {
    reveal(node);
    node.focus();
    node.scrollIntoView?.({ block: 'nearest' });
  }
  function finish(notice) {
    render(notice);
    show(body.querySelector('[data-notice]') ?? message);
  }
  // 結果を示す欄。操作した場所がなくなったときは、変更要求の見出しか一覧の上に示す。
  let pending;
  function spot(...ids) {
    const node = status();
    if (pending && ids.includes(pending.id)) {
      node.dataset.notice = '';
      node.textContent = pending.text;
      if (pending.link) node.append(' ', pending.link);
      pending = undefined;
    }
    return node;
  }

  function render(notice) {
    pending = notice;
    const { requests, unreadable, unsound } = data;
    // 作り直しても、結果や移動で開いた変更要求と、続きに表示した件数を保つ。
    const shownOpen = [...body.querySelectorAll('[data-request]')].filter((node) => node.open);
    opened = new Set(shownOpen.map((node) => node.dataset.request));
    body.replaceChildren();
    if (drafts.has(adding)) body.append(form(adding));
    else {
      const actions = el('div', undefined, 'actions');
      const open = button('＋ 変更要求を登録', () => {
        drafts.set(adding, blank());
        render();
        body.querySelector('form [name="title"]').focus();
      });
      open.className = 'primary';
      actions.append(
        open,
        button('一覧を読み込み直す', () => reload()),
      );
      body.append(actions);
    }
    const top = spot('top');
    body.append(top);
    if (unreadable)
      body.append(
        el(
          'p',
          '読めない変更要求の記録が' +
            unreadable +
            '件あります。消さずに残し、下の表示には含めていません。',
          'attention',
        ),
      );
    if (unsound)
      body.append(
        el(
          'p',
          '変更要求の記録のうち' +
            unsound +
            '件は、どの版を使ったかを読めません。必要な版を失わないよう、この案件の古い版を自動で消していません。',
          'attention',
        ),
      );
    const fold = createFold('ledger-change-requests', '変更要求の一覧', { heading: 'h3' });
    const waiting = requests.filter(undecided).length;
    fold.count.textContent = requests.length + '件';
    fold.note.textContent = waiting ? '採否が未決・保留 ' + waiting + '件' : '';
    fold.element.classList.add('ledger-list');
    let shown = 0;
    const more = button('', () => add()[0].querySelector('summary').focus());
    function add() {
      const nodes = requests.slice(shown, shown + step).map(entry);
      shown += nodes.length;
      reached = Math.max(reached, shown);
      more.before(...nodes);
      more.textContent = '続きを表示（残り ' + (requests.length - shown) + '件）';
      more.hidden = shown >= requests.length;
      return nodes;
    }
    fold.element.append(more);
    do add();
    while (shown < Math.min(reached, requests.length));
    // 結果、書きかけの入力、リンクで指定された変更要求は、続きにあっても見えるようにする。
    const needed = requests.findLastIndex(
      ({ id }) =>
        [drafts, choices, reopens].some((map) => map.has(id)) ||
        pending?.id.endsWith(id) ||
        id === wanted,
    );
    while (shown <= needed) add();
    if (!requests.length) fold.element.append(el('p', '変更要求はまだありません。'));
    body.append(fold.element);
    if (pending) {
      top.dataset.notice = '';
      top.textContent = pending.text;
      pending = undefined;
    }
    mark();
  }

  function entry(row) {
    const details = el('details', undefined, 'ledger-entry');
    details.dataset.request = row.id;
    const summary = el('summary');
    const state = el('span', states[row.status], 'version-state');
    state.dataset.status = row.status;
    summary.append(el('h4', label(row) + '　' + row.title, 'fold-title'), state);
    if (row.damaged) summary.append(el('span', '一部を読めない', 'version-state attention'));
    const edits = row.specs.reduce((count, spec) => count + spec.edits.length, 0);
    const note = el('span', edits ? '直した記録 ' + edits + '件' : '', 'fold-note');
    if (row.status === 'adopted' && !edits && row.specIds.length) {
      note.textContent = '仕様書は未反映';
      note.classList.add('attention');
    }
    summary.append(note);
    details.append(summary);
    const writing = [drafts, choices, reopens].some((map) => map.has(row.id));
    folds(details, row.id, undecided(row));
    if (writing || opened.has(row.id) || pending?.id.endsWith(row.id)) details.open = true;
    details.append(
      spot(row.id, 'erase:' + row.id),
      el('p', '登録　' + signedText(row), 'signed'),
      ...(row.updated ? [el('p', '最後に直した日時　' + signedText(row.updated), 'signed')] : []),
    );
    if (row.damaged)
      details.append(
        el(
          'p',
          'この記録の一部を読めません。読める分だけを示し、変える操作を止めています。続けるときは、新しく登録してください。',
          'attention',
        ),
      );
    if (drafts.has(row.id)) details.append(form(row.id, row));
    else details.append(contents(row));
    details.append(specs(row), decision(row));
    return details;
  }

  // 依頼の中身。採否の時の依頼にも同じ形を使う。
  function contents(row) {
    const list = el('dl', undefined, 'ledger-contents');
    for (const key of texts.slice(1))
      if (row[key]) list.append(el('dt', names[key]), el('dd', row[key]));
    return list;
  }

  const versionText = ({ no, kept }) =>
    no ? '第' + no + '版' + (kept ? '' : '（本文なし）') : '版が残っていません';
  function specs(row) {
    const box = el('div');
    if (!row.specs.length) {
      if (undecided(row))
        box.append(
          el(
            'p',
            '対象の仕様書を選んでいません。採用する前に選ぶと、直す前と直した後の版を残せます。',
          ),
        );
      else if (row.status === 'adopted')
        box.append(
          el(
            'p',
            '対象の仕様書を選んでいないため、直した版は残りません。残すときは、採否を取り消して仕様書を選び、もう一度採用してください。',
          ),
        );
      return box;
    }
    const list = el('ul');
    for (const spec of row.specs) list.append(specLine(row, spec));
    box.append(el('h5', names.specIds), list);
    return box;
  }
  function specLine(row, spec) {
    const line = el('li');
    line.dataset.spec = spec.id;
    const name = el('strong', '仕様書「' + (spec.title || '名前なし') + '」');
    line.append(name);
    const flags = [
      { deleted: '削除済み', unknown: '確かめられない' }[spec.state],
      !spec.target && '今は対象外',
    ].filter(Boolean);
    if (flags.length) line.append(' ', el('span', flags.join('・'), 'version-state attention'));
    if (undecided(row) && spec.state === 'now') {
      const { links } = spec;
      const count = el(
        'small',
        links
          ? '今つながっているもの　設計 ' +
              links.designs +
              '件・変更案 ' +
              links.changes +
              '件・テスト ' +
              links.tests +
              '件　'
          : '要件対応表を読めないため、つながっている件数を示せません。',
      );
      count.append(anchor('要件対応表で見る', '/traceability', { projectId }));
      line.append(count);
    }
    for (const edit of spec.edits)
      line.append(
        el(
          'small',
          '直す前 ' +
            versionText(edit.before) +
            ' → 直した後 ' +
            versionText(edit.after) +
            ' ・ ' +
            signedText(edit),
        ),
      );
    if (spec.unclear)
      line.append(
        el(
          'small',
          '変更要求の記録の一部を読めないため、採用した後に残さずに変わった分があるかを確かめられません。差は、仕様書の「過去の版」で見られます。',
          'attention',
        ),
      );
    if (spec.untracked)
      line.append(
        el(
          'small',
          '採用した後に、変更要求に残さずに変わった分があります。差は、仕様書の「過去の版」で見られます。',
          'attention',
        ),
      );
    if (spec.state !== 'now') return line;
    const actions = el('div', undefined, 'actions');
    const open = { view: 'documents', document: spec.id };
    if (row.status === 'adopted' && !row.damaged && spec.target)
      actions.append(
        anchor(spec.edits.length ? '仕様書を続けて直す' : '仕様書を開いて直す', '/design', {
          ...open,
          changeRequest: row.id,
        }),
      );
    // 影響を見るだけのときは、保存先の変更要求を選ばない。
    if (spec.base?.kept)
      actions.append(
        anchor('直す前の版からの影響を見る', '/design', { ...open, base: spec.base.version }),
      );
    for (const link of actions.children)
      link.setAttribute(
        'aria-label',
        '「' + (spec.title || '名前なし') + '」の' + link.textContent,
      );
    if (actions.childElementCount) line.append(actions);
    if (spec.base && !spec.base.kept)
      line.append(el('small', '直す前の版の本文が残っていないため、影響を比べられません。'));
    return line;
  }

  function decision(row) {
    const box = el('div', undefined, 'ledger-decision');
    const last = row.history.find((item) => item.decision === row.status);
    if (last) {
      box.append(el('p', states[row.status] + '　' + signedText(last), 'signed'));
      const reason = last.erased ? '文を消しました。' : last.reason;
      if (reason) box.append(el('p', '採否の理由　' + reason, 'ledger-text'));
    }
    if (choices.has(row.id)) box.append(chooser(row));
    if (reopens.has(row.id)) box.append(reopener(row));
    const actions = el('div', undefined, 'actions');
    const act = (text, run, className) => {
      const node = button(text, run, className);
      node.setAttribute('aria-label', label(row) + ' を' + text);
      actions.append(node);
      return node;
    };
    if (!row.damaged && undecided(row) && !choices.has(row.id)) {
      for (const key of ['adopted', 'rejected', 'held'])
        act(
          states[key],
          () => {
            choices.set(row.id, { decision: key, reason: '', count: row.history.length });
            render();
            find(row.id, 'textarea[name="decision-reason"]').focus();
          },
          key === 'adopted' ? 'primary' : undefined,
        ).dataset.choose = key;
      if (!drafts.has(row.id))
        act('直す', () => {
          drafts.set(row.id, { base: valuesOf(row), edits: {}, conflicts: new Set() });
          render();
          find(row.id, '[name="title"]').focus();
        }).dataset.edit = '';
    }
    if (!row.damaged && !undecided(row) && !reopens.has(row.id))
      act('採否を取り消す', () => {
        reopens.set(row.id, { reason: '', count: row.history.length });
        render();
        find(row.id, 'textarea[name="reopen-reason"]').focus();
      }).dataset.reopen = '';
    if (actions.childElementCount) box.append(actions);
    if (row.history.length) box.append(past(row));
    return box;
  }
  const find = (id, selector) =>
    [...body.querySelectorAll('[data-request]')]
      .find((node) => node.dataset.request === id)
      ?.querySelector(selector);

  // 理由だけの入力欄。採否の記録と取り消しに使う。
  function reasonForm(row, draft, { name, caption, hint, submit, blocked, cancel, run }) {
    const node = el('form', undefined, 'ledger-form');
    node.noValidate = true;
    node.autocomplete = 'off';
    const reason = el('textarea');
    reason.name = name;
    reason.rows = 2;
    reason.maxLength = data.limits.decision;
    reason.value = draft.reason;
    reason.oninput = () => {
      draft.reason = reason.value;
      mark();
    };
    const box = el('label', caption);
    box.append(reason);
    const actions = el('div', undefined, 'actions');
    const key = (name === 'reopen-reason' ? 'reopen:' : 'decide:') + row.id;
    const place = spot(key);
    if (!blocked) actions.append(el('button', submit, 'primary'));
    actions.append(button('やめる', cancel));
    if (blocked) node.append(el('p', blocked, 'attention'));
    node.append(box, el('p', hint), signerNote(document, data.signer), actions, place);
    node.onsubmit = (event) => {
      event.preventDefault();
      if (!busy && !blocked) run({ key, place, actions });
    };
    return node;
  }
  function chooser(row) {
    const draft = choices.get(row.id);
    const required = draft.decision === 'rejected';
    const hints = {
      adopted: '記録すると、対象の仕様書を開いて直せます。仕様書は自動では変わりません。',
      rejected: '仕様書は変わりません。記録は残ります。',
      held: '後から採用か不採用を選べます。',
    };
    const text = states[draft.decision];
    const node = reasonForm(row, draft, {
      name: 'decision-reason',
      caption: '「' + text + '」の理由' + (required ? '（必須）' : '（任意）'),
      hint: hints[draft.decision],
      submit: text + 'として記録',
      blocked: undecided(row)
        ? ''
        : '別の画面で採否が記録されました。書きかけの理由を残しています。必要なら写してから「やめる」を押してください。',
      cancel: () => {
        choices.delete(row.id);
        render();
        (find(row.id, '[data-choose="' + draft.decision + '"]') ?? find(row.id, 'summary')).focus();
      },
      run: (target) => {
        if (required && !draft.reason.trim()) {
          target.place.textContent = '不採用の理由を入力してください。';
          return show(target.place);
        }
        send(
          {
            action: 'decideRequest',
            ...{ id: row.id, shown: row.shown, decision: draft.decision, reason: draft.reason },
          },
          target,
          () => {
            choices.delete(row.id);
            return { text: label(row) + ' を' + text + 'として記録しました。' };
          },
        );
      },
    });
    node.setAttribute('aria-label', label(row) + ' を' + text + 'として記録');
    return node;
  }
  function reopener(row) {
    const draft = reopens.get(row.id);
    const node = reasonForm(row, draft, {
      name: 'reopen-reason',
      caption: '採否を取り消す理由（必須）',
      hint: '未決に戻します。前の採否と、直した版の記録は残ります。仕様書は元に戻りません。',
      submit: '採否を取り消す',
      blocked: undecided(row)
        ? '別の画面で、すでに採否が取り消されています。書きかけの理由を残しています。必要なら写してから「やめる」を押してください。'
        : '',
      cancel: () => {
        reopens.delete(row.id);
        render();
        (find(row.id, '[data-reopen]') ?? find(row.id, 'summary')).focus();
      },
      run: (target) => {
        if (!draft.reason.trim()) {
          target.place.textContent = '採否を取り消す理由を入力してください。';
          return show(target.place);
        }
        send(
          { action: 'reopenRequest', id: row.id, revision: row.revision, reason: draft.reason },
          target,
          () => {
            reopens.delete(row.id);
            return { text: label(row) + ' の採否を取り消し、未決に戻しました。' };
          },
        );
      },
    });
    node.setAttribute('aria-label', label(row) + ' の採否を取り消す');
    return node;
  }

  function past(row) {
    const details = el('details');
    const summary = el('summary');
    summary.append(
      el('span', 'これまでの採否', 'fold-title'),
      el('span', row.history.length + '件', 'fold-count'),
    );
    const list = el('ul');
    for (const item of row.history) {
      const line = el('li');
      line.append(el('strong', entries[item.decision] ?? '操作'), el('small', signedText(item)));
      if (item.erased)
        line.append(
          el('small', '文を消した日時　' + new Date(item.erased).toLocaleString('ja-JP')),
        );
      if (item.reason) line.append(el('p', '理由　' + item.reason, 'ledger-text'));
      if (item.request) {
        const then = el('details', undefined, 'fold');
        then.append(el('summary', '採否を決めた時の依頼'), contents(item.request));
        then.querySelector('dl').prepend(el('dt', names.title), el('dd', item.request.title));
        line.append(then);
      }
      const shared = row.history.find(({ index }) => index === item.requestAt);
      if (item.requestErased) line.append(el('p', '採否を決めた時の依頼の文は消しました。'));
      else if (shared)
        line.append(
          el(
            'p',
            '採否を決めた時の依頼は、後の記録と同じです。「' +
              entries[shared.decision] +
              '」　' +
              signedText(shared),
          ),
        );
      else if (item.requestAt === null && row.updated)
        line.append(el('p', '採否を決めた時の依頼は、今の依頼と同じです。'));
      if (!row.damaged && !item.erased && (item.reason || item.request))
        line.append(eraser(row, item));
      list.append(line);
    }
    details.append(summary, list);
    return folds(details, row.id + ' past');
  }
  // 誤って書いた値が、直せない記録に残り続けないようにする。
  function eraser(row, item) {
    const box = el('div');
    const open = button('この記録の文を消す', () => {
      const actions = el('div', undefined, 'actions');
      const key = 'erase:' + row.id;
      const place = status();
      actions.append(
        button(
          '文を消す',
          () =>
            send(
              {
                action: 'eraseReason',
                ...{ id: row.id, revision: row.revision, index: item.index, approved: true },
              },
              { key, place, actions },
              () => ({ text: '記録の文を消しました。' + residue }),
            ),
          'danger',
        ),
        button('やめる', () => {
          box.replaceChildren(open);
          open.focus();
        }),
      );
      const text = el(
        'p',
        (item.request
          ? '理由と、採否を決めた時の依頼の文を消します。同じ依頼に対するほかの採否でも、依頼の文は見られなくなります。'
          : '理由の文を消します。') +
          '元に戻せません。採否、日時、名前、直した版は残ります。今の依頼の文は「直す」で変えてください。' +
          residue,
        'attention',
      );
      text.tabIndex = -1;
      box.replaceChildren(text, actions, place);
      text.focus();
    });
    box.append(open);
    return box;
  }

  function form(key, row) {
    const draft = drafts.get(key);
    const value = current(draft);
    const blocked = row && !undecided(row);
    const change = (name, next) => {
      if (same(next, draft.base[name])) {
        delete draft.edits[name];
        draft.conflicts.delete(name);
      } else draft.edits[name] = next;
      mark();
    };
    const node = el('form', undefined, 'ledger-form');
    node.autocomplete = 'off';
    node.noValidate = true;
    node.setAttribute('aria-label', row ? label(row) + ' を直す' : '変更要求を登録');
    if (blocked)
      node.append(
        el(
          'p',
          '別の画面で採否が記録されたため、保存できません。書きかけの内容を残しています。直すときは、先に採否を取り消してください。',
          'attention',
        ),
      );
    const captions = {
      title: '題名（必須）',
      content: '依頼内容（必須）',
      reason: '理由（任意）',
      impact: '影響（任意。見直しが必要な設計・実装・テストなど）',
    };
    for (const name of texts) {
      const control = el(name === 'title' ? 'input' : 'textarea');
      control.name = name;
      control.maxLength = data.limits[name];
      if (name !== 'title') control.rows = name === 'content' ? 4 : 2;
      control.value = value[name];
      control.oninput = () => change(name, control.value);
      const caption = el('label', captions[name]);
      caption.append(control);
      node.append(caption);
    }
    node.append(targets(draft, value, row, change));
    if (draft.conflicts.size) {
      const box = el('div', undefined, 'ledger-conflict');
      box.append(
        el(
          'p',
          '変えた欄が、別の画面でも変わりました。このまま保存すると、入力した値に置き換わります。',
          'attention',
        ),
      );
      const list = el('dl', undefined, 'ledger-contents');
      for (const name of draft.conflicts) {
        const now = draft.base[name];
        list.append(
          el('dt', '今の' + names[name]),
          el(
            'dd',
            (name === 'specIds' ? now.map((id) => specName(id, row)).join('、') : now) || 'なし',
          ),
        );
      }
      box.append(list);
      node.append(box);
    }
    const actions = el('div', undefined, 'actions');
    if (!blocked) actions.append(el('button', row ? '保存' : '登録', 'primary'));
    actions.append(
      button('やめる', () => {
        drafts.delete(key);
        render();
        (row
          ? (find(row.id, '[data-edit]') ?? find(row.id, 'summary'))
          : body.querySelector('button')
        ).focus();
      }),
    );
    const spotKey = key === adding ? adding : 'edit:' + key;
    const place = spot(spotKey);
    if (row && !blocked && copies(row))
      node.append(
        el('p', '保存すると、直す前の依頼の文が「これまでの採否」に残ります。' + erasing),
      );
    node.append(signerNote(document, data.signer), actions, place);
    node.onsubmit = (event) => {
      event.preventDefault();
      if (busy || blocked) return;
      const fields = current(draft);
      const missing = ['title', 'content'].find((name) => !fields[name].trim());
      if (missing) {
        place.textContent = names[missing] + 'を入力してください。';
        return show(place);
      }
      send(
        row
          ? { action: 'updateRequest', id: row.id, revision: row.revision, ...fields }
          : { action: 'createRequest', key: draft.key, ...fields },
        { key: spotKey, place, actions },
        (result) => {
          drafts.delete(key);
          const made = result.requests.find((item) => item.id === result.done);
          const held = (item) => item.history.filter(({ request }) => request).length;
          return {
            text:
              label(made) +
              (row ? ' を保存しました。' : ' として登録しました。採否を選べます。') +
              (row && held(made) > held(row)
                ? '直す前の依頼の文を「これまでの採否」に残しました。' + erasing
                : ''),
          };
        },
      );
    };
    return node;
  }
  const specName = (id, row) =>
    (data.specs.find((spec) => spec.id === id) ?? row?.specs.find((spec) => spec.id === id))
      ?.title || '名前なし';
  function targets(draft, value, row, change) {
    const fold = createFold('ledger-specs', names.specIds + '（任意）', { heading: 'span' });
    const field = el('fieldset');
    field.setAttribute('aria-label', names.specIds);
    fold.element.append(field);
    // 削除した仕様書が対象に残っていても、外せるように示す。
    const lost = [...new Set([...draft.base.specIds, ...value.specIds])].filter(
      (id) => !data.specs.some((spec) => spec.id === id),
    );
    const all = [
      ...data.specs.map(({ id, title }) => [id, title || '名前なし']),
      ...lost.map((id) => [id, specName(id, row) + '（一覧にない仕様書）']),
    ];
    const chosen = new Set(value.specIds);
    const count = () => (fold.count.textContent = chosen.size + ' / ' + all.length + '件を選択');
    count();
    for (const [id, text] of all) {
      const line = el('label');
      const input = el('input');
      input.type = 'checkbox';
      input.name = 'spec';
      input.value = id;
      input.checked = chosen.has(id);
      input.onchange = () => {
        if (input.checked) chosen.add(id);
        else chosen.delete(id);
        count();
        change(
          'specIds',
          all.map(([known]) => known).filter((known) => chosen.has(known)),
        );
      };
      line.append(input, text);
      field.append(line);
    }
    if (!all.length) field.append(el('p', '仕様書がまだありません。選ばずに登録できます。'));
    return fold.element;
  }

  let wanted = new URLSearchParams(document.defaultView.location.search).get('request');
  const first = async () => {
    if (!(await load())) {
      body.replaceChildren(button('一覧を読み込み直す', first));
      return;
    }
    // 1件もなければ、登録の欄を開いておく。
    if (!data.requests.length && !data.unreadable) drafts.set(adding, blank());
    go();
  };
  // wanted の変更要求へ移る。なければ理由を示す。
  function go(notice) {
    const found = data.requests.find((row) => row.id === wanted);
    render(
      wanted && !found
        ? { id: 'top', text: '指定された変更要求が見つかりません。一覧から選び直してください。' }
        : notice,
    );
    if (!found) return;
    const summary = find(wanted, 'summary');
    reveal(summary);
    summary.focus({ preventScroll: true });
    summary.scrollIntoView?.({ block: 'center' });
  }
  await first();
  return {
    // ほかのタブのリンクから移るとき。別の画面で登録した分も見えるよう、読み直してから移る。
    async open(id) {
      wanted = id;
      const found = busy ? null : await load();
      if (found) go(found[0]);
    },
    // タブへ戻ったとき。操作を止めずに読み、その間に操作が始まっていれば反映しない。
    async refresh() {
      if (busy || !data) return;
      const now = ++turn;
      const path = '/api/ledger?' + new URLSearchParams({ projectId });
      const next = await api(path, { cache: 'no-store' }).catch(() => null);
      if (!next || turn !== now || body.contains(document.activeElement)) return;
      render(take(next)[0]);
    },
  };
}
