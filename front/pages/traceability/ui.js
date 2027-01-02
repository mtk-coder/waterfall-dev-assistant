import { api } from '/static/api/client.js';
import { bindFold, createFold, entryFolds, reveal } from '/static/shared/fold.js';
import { signedList, signedText, signerNote } from '/static/shared/signoff.js';
import { el } from '/static/utils/dom.js';
const $ = (id) => document.getElementById(id);
const nav = $('app-nav').dataset;
let url = new URL(location.href);
const dialog = $('detail');
const table = $('rows').closest('table');
bindFold($('table-fold'), 'trace-table');
const entryFold = entryFolds();
let data,
  generation = 0,
  focus;
const recheck = {
  要再確認: '設計書を確認した後に、この仕様書の本文が変わりました。',
  版の記録なし: 'どの版の仕様書で確認したか記録がありません。',
};
function button(text, action, label) {
  const b = el('button', text);
  b.onclick = action;
  if (label) b.setAttribute('aria-label', label);
  return b;
}
// 確定した要件ごとの状態。仕様書の行を開いたときに示す。未確定の案件では何も足さない。
const trace = requirementRows();
function option(value, title) {
  return Object.assign(el('option', title), { value });
}
function render() {
  const filter = $('filter').value;
  const term = $('search').value.trim().toLowerCase();
  const matched = new Set(
    data.targets
      .filter((t) => term && [t.title, t.id, t.evidence].join(' ').toLowerCase().includes(term))
      .map((t) => t.column + ':' + t.id),
  );
  const rows = data.rows
    .filter(
      (r) =>
        !term ||
        [r.id, r.title, r.content].join(' ').toLowerCase().includes(term) ||
        Object.entries(r.cells).some(([k, c]) => c.items.some((i) => matched.has(k + ':' + i.id))),
    )
    .filter(
      (r) =>
        !filter ||
        (filter === 'missing'
          ? Object.values(r.cells).some((c) => c.missing)
          : r.cells[filter]?.missing),
    );
  const count = rows.length + ' / ' + data.rows.length + '件';
  $('notice').textContent =
    '仕様書 ' +
    count +
    '　' +
    (!data.rows.length
      ? '対象の仕様書がありません。'
      : !rows.length
        ? '該当する仕様書はありません。'
        : '件数は自動・手動の対応の合計です。');
  table.hidden = $('table-fold').hidden = !rows.length;
  const gaps = rows.filter((r) => Object.values(r.cells).some((c) => c.missing)).length;
  $('table-count').textContent = count;
  $('table-note').textContent = gaps ? '不足あり ' + gaps + '件' : '';
  $('head').replaceChildren(
    ...['仕様書', ...Object.values(data.columns)].map((label) =>
      Object.assign(el('th', label), { scope: 'col' }),
    ),
  );
  $('rows').replaceChildren();
  for (const row of rows) {
    const tr = el('tr');
    const th = Object.assign(el('th'), { scope: 'row' });
    const title = button(row.title, () => openCell(row));
    if (focus?.id === row.id && !focus.key) focus.button = title;
    title.append(el('small', row.id));
    th.append(title);
    tr.append(th);
    for (const [key, label] of Object.entries(data.columns)) {
      const cell = row.cells[key];
      const td = el('td');
      td.dataset.label = label;
      const text = cell.state + ' · ' + cell.items.length;
      const b = button(text, () => openCell(row, key), row.title + ' ' + label + ' ' + text);
      b.dataset.state = cell.state;
      b.classList.toggle('gap', cell.missing);
      td.append(b);
      tr.append(td);
      if (focus?.id === row.id && focus.key === key) focus.button = b;
    }
    $('rows').append(tr);
    trace.attach(row, th);
  }
}
function show(row, key) {
  const proof = $('proof');
  proof.replaceChildren(el('small', row.id));
  $('heading').textContent = row.title + (key ? ' ／ ' + data.columns[key] : '');
  if (!key) proof.append(el('pre', row.content || '本文のない旧記録です。'));
  else {
    const cell = row.cells[key];
    proof.append(el('p', cell.state + ' ・ ' + cell.items.length + '件'));
    for (const gap of cell.gaps) proof.append(el('p', '結果なし　' + gap));
    const candidates = data.targets.filter(
      (t) =>
        t.column === key &&
        (!t.planId || data.plans.some((p) => p.id === t.planId && p.specIds?.includes(row.id))),
    );
    function entry(fold, t, item) {
      const d = el('details');
      const s = el('summary', (item ? item.state + ' ／ ' : '') + t.title);
      const plan = data.plans.find((p) => p.id === t.planId);
      s.append(
        el(
          'small',
          [item?.automatic ? '自動' : '', item?.manual ? '手動' : '', plan?.title, t.id]
            .filter(Boolean)
            .join(' ・ '),
        ),
      );
      d.append(s);
      const reason = recheck[item?.state];
      if (reason && key === 'review') {
        const link = el('a', '確認履歴で確認し直す');
        link.href =
          '/inspection?' +
          new URLSearchParams({ view: 'history', purpose: 'review', inspectionId: t.id }) +
          location.hash;
        d.append(
          el(
            'p',
            t.unreadable
              ? '確認を始めた時の設計資料の記録を読めないため、本文が変わったか確かめられません。'
              : '変更案の確認を始めた後に、関係する設計資料の本文が変わりました。',
          ),
          link,
        );
      } else if (reason) {
        const link = el('a', '設計書を開いて見直す');
        link.href =
          '/design?' +
          new URLSearchParams({ view: 'documents', document: t.id }) +
          location.hash;
        d.append(el('p', reason), link);
      }
      d.append(el('pre', t.evidence || '本文なし'));
      const refs = data.rows.filter((r) => r.cells[key].items.some((i) => i.id === t.id));
      if (refs.length)
        d.append(
          el('small', '対応する仕様書　' + refs.map((r) => r.title + ' (' + r.id + ')').join('、')),
        );
      if (!item || item.manual)
        d.append(
          button(item ? '解除' : '登録', () =>
            load({ column: key, specId: row.id, targetId: t.id, action: item ? 'remove' : 'add' }),
          ),
        );
      fold.element.append(entryFold(d, [row.id, key, t.id].join(' ')));
    }
    const linked = createFold('trace-links', '対応の根拠');
    linked.count.textContent = cell.items.length + '件';
    if (!cell.items.length) linked.element.append(el('p', '対応はありません。'));
    proof.append(linked.element);
    for (const item of cell.items)
      entry(
        linked,
        data.targets.find((t) => t.column === key && t.id === item.id),
        item,
      );
    const rest = candidates.filter((t) => !cell.items.some((i) => i.id === t.id));
    const addable = createFold('trace-candidates', '対応を追加');
    addable.count.textContent = rest.length + '件';
    addable.element.append(
      el(
        'small',
        '資料を開いて登録できます。自動対応は元の資料で管理します。手動対応で他の仕様書の合格は引き継ぎません。',
      ),
    );
    if (!rest.length) addable.element.append(el('p', '追加できる対象がありません。'));
    for (const t of rest) entry(addable, t);
    proof.append(addable.element);
  }
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  $('heading').focus();
}
async function openCell(row, key) {
  focus = { id: row.id, key };
  await load(null, true);
}
function reset(text) {
  if (dialog.open) dialog.close();
  trace.clear();
  $('rows').replaceChildren();
  $('proof').replaceChildren();
  $('notice').textContent = text;
  table.hidden = $('table-fold').hidden = true;
}
async function load(edit = null, inspect = false) {
  const current = ++generation;
  const old = data;
  const projectId = nav.activeProjectId;
  const planId =
    old || $('plan').options.length > 1 ? $('plan').value : (url.searchParams.get('planId') ?? '');
  if (
    !projectId ||
    url.searchParams.getAll('projectId').length > 1 ||
    url.searchParams.getAll('planId').length > 1 ||
    (url.searchParams.has('projectId') && url.searchParams.get('projectId') !== projectId)
  ) {
    data = null;
    reset('作業中の案件を確認してください。');
    $('plan').replaceChildren(option('', '全計画'));
    return;
  }
  if (!edit && !inspect) {
    data = null;
    reset('読込中…');
  }
  $('proof').inert = true;
  try {
    const query = { projectId, planId };
    if (old && (inspect || edit || old.planId !== planId))
      query.selectionRevision = old.selectionRevision;
    const result = edit
      ? await api('/api/traceability', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...query, ...edit, version: old.version }),
        })
      : await api('/api/traceability?' + new URLSearchParams(query));
    if (current !== generation) return;
    if (
      result.projectId !== projectId ||
      result.planId !== planId ||
      (inspect && old.version !== result.version)
    )
      throw Error('表示内容が変わりました。再読込してください。');
    data = result;
    // 共通ナビが URL を更新している場合があるため、表示中の URL に反映する。
    url = new URL(location.href);
    if (planId) url.searchParams.set('planId', planId);
    else url.searchParams.delete('planId');
    if (url.href !== location.href) {
      const history = document.defaultView.history;
      history.replaceState(history.state, '', url);
    }
    const filter = $('filter').value;
    $('filter').replaceChildren(
      option('', 'すべての仕様書'),
      option('missing', '不足あり'),
      ...Object.entries(data.columns).map(([k, v]) => option(k, v + 'の不足')),
    );
    $('filter').value = filter;
    $('plan').replaceChildren(
      option('', '全計画'),
      ...data.plans.map((p) => option(p.id, p.title)),
    );
    $('plan').value = planId;
    render();
    if (!edit && !inspect) trace.load(projectId, planId);
    if (edit || inspect)
      show(
        data.rows.find((r) => r.id === focus.id),
        focus.key,
      );
  } catch (error) {
    if (current !== generation) return;
    reset(error.message);
    $('plan').replaceChildren(option('', '全計画'));
    data = null;
  } finally {
    if (current === generation) $('proof').inert = false;
  }
}
$('close').onclick = () => dialog.close();
dialog.onclose = () => {
  (focus?.button?.isConnected ? focus.button : $('reload')).focus();
};
$('search').oninput = $('filter').onchange = () => {
  if (!data) return;
  render();
  // 探している仕様書を、閉じた表の中に隠さない。
  if (!table.hidden) $('table-fold').open = true;
};
$('plan').onchange = $('reload').onclick = () => load();
document.addEventListener('ach:project-state', () => load());
// 「要件の一覧」で確定や引き継ぎをして戻ったときは、要件ごとの状態だけを読み直す。
document.addEventListener('ach:screen', ({ detail }) => {
  if (detail === 'matrix' && data) trace.load(data.projectId, data.planId);
});
if (nav.projectState === 'ready') load();

function requirementRows() {
  const path = '/api/traceability/requirements';
  const pageSize = 50;
  const choiceSize = 20;
  const kinds = {
    automatic: '自動で結び付け',
    manual: '人が結び付け',
    unsure: '確認が必要',
    excluded: '関係なし',
  };
  const designKinds = {
    automatic: '本文の番号から自動で対応',
    manual: '人が選択',
    unsure: '確認が必要',
    excluded: '扱わない',
  };
  const decisions = {
    linked: '結び付けた',
    excluded: '関係がないと決めた',
    cleared: '取り消した',
  };
  const filters = { '': 'すべて', missing: '不足あり', doubt: '要再確認' };
  const warnings = ['失敗', '古い結果', '要再確認'];
  let projectId,
    planId,
    found = null,
    turn = 0,
    busy = false;
  // 表を作り直しても残す、開いた行と絞り込み。
  const opened = new Set();
  const openRows = new Set();
  const details = new Map();
  const views = new Map();
  const rowFold = entryFolds();
  const viewOf = (specId) => {
    if (!views.has(specId)) views.set(specId, { filter: '', term: '', shown: pageSize });
    return views.get(specId);
  };
  const note = el('p');
  note.setAttribute('role', 'status');
  $('table-fold').before(note);

  const query = (more) => path + '?' + new URLSearchParams({ projectId, planId, ...more });
  const linkTo = (text, page, params) => {
    const a = el('a', text);
    a.href = page + '?' + new URLSearchParams(params) + location.hash;
    return a;
  };
  function status() {
    const node = el('p');
    node.setAttribute('role', 'status');
    node.tabIndex = -1;
    return node;
  }
  // 結果が折りたたみの中や画面の外にあっても、見える場所に出す。
  function tell(node) {
    reveal(node);
    node.focus({ preventScroll: true });
    node.scrollIntoView?.({ block: 'center' });
  }

  function clear() {
    turn++;
    found = null;
    details.clear();
    note.replaceChildren();
  }
  async function load(project, plan) {
    const current = ++turn;
    if (project !== projectId || plan !== planId) {
      found = null;
      for (const memory of [opened, openRows, details, views]) memory.clear();
    }
    [projectId, planId] = [project, plan];
    note.replaceChildren();
    try {
      const next = await api(query(), { cache: 'no-store' });
      if (current !== turn) return false;
      if (next.projectId !== projectId) throw Error('作業中の案件が変わりました。');
      found = next;
      details.clear();
      draw();
      return true;
    } catch (error) {
      if (current !== turn) return false;
      // 対応表はそのまま使える。要件ごとの古い状態は残さない。
      found = null;
      draw();
      note.replaceChildren(
        '要件ごとの状態を読み込めませんでした。' + error.message + ' ',
        button('要件ごとの状態を読み込み直す', () => load(projectId, planId)),
      );
      return false;
    }
  }
  function draw() {
    for (const node of $('rows').querySelectorAll('.requirement-open, .requirement-row'))
      node.remove();
    for (const th of $('rows').querySelectorAll('th[data-spec]')) attach({ id: th.dataset.spec }, th);
    const notes = [
      found?.unreadable &&
        '読めない結び付けの記録が' +
          found.unreadable +
          '件あります。消さずに残し、状態には含めていません。',
      found?.deleted &&
        '削除した仕様書に、確定した要件が' +
          found.deleted +
          '件残っています。「要件の一覧」で確かめてください。',
    ].filter(Boolean);
    note.replaceChildren(notes.join(' '));
  }

  // 仕様書の行に「要件 5件」を足す。押すと、すぐ下の行に要件を並べる。
  function attach(row, th) {
    th.dataset.spec = row.id;
    const spec = found?.specs?.find(({ id }) => id === row.id);
    if (!spec) return;
    const tr = el('tr', undefined, 'requirement-row');
    const td = el('td');
    td.colSpan = Object.keys(data.columns).length + 1;
    td.id = 'requirements-of-' + spec.id;
    tr.append(td);
    const lacking = spec.rows.filter(isMissing).length;
    const unsure = spec.rows.filter(({ doubt }) => doubt).length;
    const open = button('要件 ' + spec.rows.length + '件', () => toggle(!opened.has(spec.id)));
    open.className = 'requirement-open';
    open.setAttribute('aria-controls', td.id);
    open.append(
      el(
        'small',
        [lacking ? '不足 ' + lacking + '件' : '不足なし', unsure && '要再確認 ' + unsure + '件']
          .filter(Boolean)
          .join(' ・ '),
      ),
    );
    th.append(open);
    th.parentElement.after(tr);
    function toggle(on) {
      if (on) opened.add(spec.id);
      else opened.delete(spec.id);
      tr.hidden = !on;
      open.setAttribute('aria-expanded', String(on));
      td.replaceChildren(...(on ? [panel(spec, td)] : []));
    }
    toggle(opened.has(spec.id));
  }
  const isMissing = ({ cells }) => Object.values(cells).some(({ missing }) => missing);

  function panel(spec, td) {
    const view = viewOf(spec.id);
    const box = el('div', undefined, 'requirement-panel');
    const title = data.rows.find(({ id }) => id === spec.id).title;
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', title + 'の要件');
    const toList = [
      spec.candidates && '確定していない候補 ' + spec.candidates + '件',
      spec.review && '文を確かめる要件 ' + spec.review + '件',
    ].filter(Boolean);
    if (toList.length) {
      const p = el(
        'p',
        (spec.changed ? '確定した後に仕様書が変わりました。' : '') + toList.join('、') + 'があります。',
        'attention',
      );
      p.append(
        linkTo('要件の一覧で確かめる', '/traceability', { view: 'requirements', specId: spec.id }),
      );
      box.append(p);
    }
    if (spec.withdrawn)
      box.append(el('small', '取り下げた要件 ' + spec.withdrawn + '件は、ここに含めていません。'));
    const filter = el('select');
    filter.append(...Object.entries(filters).map(([value, text]) => option(value, text)));
    filter.value = view.filter;
    const search = Object.assign(el('input'), { type: 'search', value: view.term });
    search.placeholder = '番号・要件の文';
    const controls = el('div', undefined, 'actions');
    for (const [text, control] of [
      ['要件の表示', filter],
      ['要件の検索', search],
    ]) {
      const label = el('label', text);
      label.append(control);
      controls.append(label);
    }
    const count = status();
    const list = el('div', undefined, 'requirement-list');
    const more = button('', () => {
      const from = list.childElementCount;
      view.shown += pageSize;
      fill();
      list.children[from]?.querySelector('summary').focus();
    });
    function fill() {
      const term = view.term.trim().toLowerCase();
      const rows = spec.rows.filter(
        (row) =>
          (!term || ((row.number ?? '') + ' ' + (row.text ?? '')).toLowerCase().includes(term)) &&
          (!view.filter || (view.filter === 'doubt' ? row.doubt : isMissing(row))),
      );
      count.textContent = rows.length + ' / ' + spec.rows.length + '件の要件';
      list.replaceChildren(...rows.slice(0, view.shown).map((row) => line(row, td)));
      more.hidden = rows.length <= view.shown;
      more.textContent = '続きを表示（残り' + (rows.length - view.shown) + '件）';
    }
    filter.onchange = () => {
      Object.assign(view, { filter: filter.value, shown: pageSize });
      fill();
    };
    search.oninput = () => {
      Object.assign(view, { term: search.value, shown: pageSize });
      fill();
    };
    fill();
    box.append(controls, count, list, more, ...unbound(spec));
    return box;
  }

  // どの要件の状態にも数えていないタスクと変更案。理由を示し、黙って落とさない。
  function unbound(spec) {
    const nodes = [];
    if (spec.unbound) {
      const fold = el('details', undefined, 'fold');
      fold.append(
        el('summary', '要件に結び付いていないタスク ' + spec.unbound + '件'),
        el(
          'p',
          '要件の状態には数えていません。関係する要件の行を開き、「タスクを結び付ける」で選べます。',
        ),
      );
      const ul = el('ul');
      for (const task of spec.unboundTasks) {
        const li = el('li');
        li.append(taskLink(task), el('small', [task.plan, task.reason].join(' ・ ')));
        ul.append(li);
      }
      if (spec.unbound > spec.unboundTasks.length)
        ul.append(el('li', 'ほか' + (spec.unbound - spec.unboundTasks.length) + '件'));
      fold.append(ul);
      nodes.push(rowFold(fold, spec.id + ' unbound'));
    }
    if (spec.lost)
      nodes.push(
        el(
          'p',
          'タスクがない工程の確認が' +
            spec.lost +
            '件あります。どの要件の確認か分からないため、要件の状態には数えていません。上の対応表の「レビュー」で確かめてください。',
          'attention',
        ),
      );
    if (spec.loose)
      nodes.push(
        el(
          'p',
          'タスクが分からない変更案が' +
            spec.loose +
            '件あります。要件の状態には数えていません。上の対応表の「実装」で確かめてください。',
          'attention',
        ),
      );
    return nodes;
  }
  const taskLink = (task) =>
    linkTo(task.title, '/tasks', { projectId, planId: task.planId, taskId: task.id });

  function summaryOf(row) {
    const summary = el('summary');
    const text = el('span', undefined, 'requirement-text');
    text.append(row.text ?? '（文は消去済み）');
    const reasons = [
      row.state !== 'same' && '要件の文の確認が必要',
      row.waiting && '確かめる結び付け ' + row.waiting + '件',
      row.waitingDesigns && '確かめる設計書 ' + row.waitingDesigns + '件',
    ].filter(Boolean);
    if (reasons.length) text.append(el('small', reasons.join(' ・ '), 'attention'));
    summary.append(el('strong', row.number ?? ''), text);
    for (const [key, label] of Object.entries(found.columns)) {
      const { state, missing, reason, shared } = row.cells[key];
      const cell = el('span', undefined, 'requirement-state');
      cell.dataset.state = warnings.includes(state) ? 'warning' : missing ? 'missing' : 'done';
      cell.append(el('small', label), ' ' + state);
      if (reason && missing) cell.append(el('small', reason));
      // この要件自身の結果と見分けられるよう、原因になった共通の確認を示す。
      if (shared) cell.append(el('small', shared.join('・') + 'の確認による'));
      summary.append(cell);
    }
    return summary;
  }
  function line(row, td) {
    const node = el('details', undefined, 'requirement-item fold');
    node.dataset.requirement = row.id;
    const body = el('div', undefined, 'requirement-body');
    node.append(summaryOf(row), body);
    node.open = openRows.has(row.id);
    const draw = (notice) => fillDetail(row, body, td, notice);
    node.ontoggle = () => {
      if (!node.isConnected || node.open === openRows.has(row.id)) return;
      if (node.open) {
        openRows.add(row.id);
        draw();
      } else openRows.delete(row.id);
    };
    if (node.open) draw();
    return node;
  }

  async function read(requirementId, place, text) {
    const current = turn;
    place.textContent = text;
    try {
      const result = await api(query({ requirementId }), { cache: 'no-store' });
      if (current !== turn) return null;
      details.set(requirementId, { ...result.detail, signer: result.signer, term: '' });
      place.textContent = '';
      return result.detail;
    } catch (error) {
      if (current === turn) place.textContent = '読み込めませんでした。' + error.message;
      return null;
    }
  }
  async function fillDetail(row, body, td, notice) {
    if (!details.has(row.id)) {
      const wait = status();
      body.replaceChildren(wait);
      if (!(await read(row.id, wait, '詳細を読み込んでいます。'))) {
        if (wait.textContent && wait.isConnected) wait.after(reload(row.id, wait, td));
        return;
      }
      if (!body.isConnected) return;
    }
    const detail = details.get(row.id);
    body.replaceChildren();
    if (detail.lines.length)
      body.append(el('small', '仕様書の' + detail.lines.join('、') + '行'));
    if (detail.text && detail.text !== row.text)
      body.append(el('p', detail.text, 'requirement-text'));
    if (detail.reason) {
      const p = el('p', detail.reason + '要件の文を確かめるまで、合格や反映済みと示しません。', 'attention');
      p.append(
        linkTo('要件の一覧で確かめる', '/traceability', {
          view: 'requirements',
          specId: detail.specId,
        }),
      );
      body.append(p);
    }
    const top = status();
    top.dataset.at = '';
    body.append(...designsOf(detail), el('h3', 'この要件のタスク'), top);
    if (!detail.linkedTasks.length) body.append(el('p', '結び付いているタスクはありません。'));
    const list = el('ul', undefined, 'requirement-tasks');
    for (const task of detail.linkedTasks) list.append(taskItem(detail, task, td));
    for (const task of detail.missingTasks) list.append(goneItem(detail, task, td));
    body.append(list);
    if (detail.shared.length) {
      const names = el('ul');
      for (const one of detail.shared) names.append(evidence(one, 'review'));
      body.append(
        el('h3', '計画や資料の確認'),
        el(
          'small',
          'ほかの要件にも関わる確認です。不適合や確認の残りは、この要件の状態にも含めます。適合だけでは合格にしません。',
        ),
        names,
      );
    }
    body.append(chooser(detail, td));
    if (notice) {
      const own = [...body.querySelectorAll('[data-at]')].find(
        (node) => node.dataset.at === notice.taskId,
      );
      const place = own ?? top;
      place.textContent = notice.text;
      place.dataset.notice = '';
      tell(place);
    }
  }

  // 設計書との対応。選ぶ操作は、本文の番号と並べて確かめられる設計書の画面で行う。
  function designsOf(detail) {
    const open = ({ id, title }) =>
      linkTo(title || id, '/design', { view: 'documents', document: id });
    const ul = el('ul', undefined, 'requirement-tasks');
    for (const design of detail.designs) {
      const li = el('li');
      const kind = el('span', designKinds[design.kind], 'requirement-kind');
      kind.classList.toggle('attention', design.kind === 'unsure');
      li.append(open(design), ' ', kind);
      if (design.lines.length)
        li.append(el('small', '本文の' + design.lines.join('、') + '行に番号があります。'));
      if (design.reason)
        li.append(
          el('p', design.reason + '確かめるまで「設計あり」と示しません。設計書の「この設計書で扱う要件」で決められます。', 'attention'),
        );
      li.append(...history(design));
      ul.append(li);
    }
    for (const design of detail.lostDesigns) {
      const li = el('li');
      li.append(
        el(
          'p',
          design.title === null
            ? '選んだ設計書は削除されています。'
            : '選んだ設計書は、今はこの仕様書を出典にしていません。設計には数えていません。',
          'attention',
        ),
        ...(design.title === null ? [el('small', design.id)] : [open(design)]),
      );
      ul.append(li);
    }
    return [
      el('h3', 'この要件の設計書'),
      ul.childElementCount
        ? ul
        : el(
            'p',
            '対応する設計書はありません。この仕様書を出典にした設計書の本文に要件の番号を書くか、設計書の「この設計書で扱う要件」で選びます。',
          ),
    ];
  }
  function evidence(one, type) {
    const item = el('li');
    const where = {
      change: ['/review', { view: 'blocks' }],
      review: ['/inspection', { view: 'history', purpose: 'review', inspectionId: one.id }],
      test: ['/testing', { step: 'results' }],
    }[type];
    const state = el('span', one.state, 'requirement-state');
    state.dataset.state = warnings.includes(one.state)
      ? 'warning'
      : ['反映済み', '合格'].includes(one.state)
        ? 'done'
        : 'missing';
    item.append(state, ' ', linkTo(one.title || one.id, ...where));
    return item;
  }
  function history(task) {
    return task.history.length
      ? [
          signedList(
            document,
            'これまでの操作',
            task.history.map((row) => signedText(row) + '　' + (decisions[row.action] ?? '操作した')),
          ),
        ]
      : [];
  }
  function actionsOf(detail, task, td, entries) {
    const result = status();
    result.dataset.at = task.id;
    const actions = el('div', undefined, 'actions');
    for (const [action, text, done] of entries)
      actions.append(
        button(
          text,
          () => send(detail, { taskId: task.id, action, revision: task.revision }, result, done, td),
          text + '：' + (task.title ?? task.id),
        ),
      );
    return [...(entries.length ? [actions] : []), result];
  }
  function taskItem(detail, task, td) {
    const li = el('li');
    li.dataset.task = task.id;
    const kind = el('span', kinds[task.kind], 'requirement-kind');
    kind.classList.toggle('attention', task.kind === 'unsure');
    li.append(
      taskLink(task),
      ' ',
      kind,
      el('small', [task.plan, 'タスク ' + task.state + '（' + task.stateReason + '）'].join(' ・ ')),
    );
    if (task.reason)
      li.append(
        el('p', task.reason + '確かめるまで、このタスクの結果は要件の状態に数えません。', 'attention'),
      );
    if (task.kind === 'excluded')
      li.append(el('small', '人が関係がないと決めたため、要件の状態に数えていません。'));
    for (const [key, label, type] of [
      ['changes', '変更案', 'change'],
      ['reviews', 'レビュー', 'review'],
      ['tests', 'テスト', 'test'],
    ]) {
      const rows = task[key];
      const group = el('div', undefined, 'requirement-evidence');
      group.append(el('strong', label + ' ' + rows.length + '件'));
      if (rows.length) {
        const ul = el('ul');
        ul.append(...rows.map((one) => evidence(one, type)));
        group.append(ul);
      }
      li.append(group);
    }
    const entries = [];
    const settled = detail.state === 'same';
    if (task.kind === 'unsure') {
      if (settled)
        entries.push(
          [
            'link',
            'この要件のタスクとして結び付ける',
            'タスクを結び付けました。変更案・レビュー・テストの結果を、この要件の状態に数えます。',
          ],
          ['exclude', 'この要件とは関係がない', '関係がないタスクとして残しました。'],
        );
      else li.append(el('small', '先に「要件の一覧」で要件の文を確かめると、ここで決められます。'));
    }
    if (task.clearable)
      entries.push(['clear', '人の判断を取り消す', '人の判断を取り消しました。']);
    if (entries.length) li.append(signerNote(document, detail.signer));
    li.append(...history(task), ...actionsOf(detail, task, td, entries));
    return li;
  }
  function goneItem(detail, task, td) {
    const li = el('li');
    li.append(
      el(
        'p',
        task.moved
          ? '結び付けたタスクは、今はこの仕様書の計画にありません。要件の状態には数えていません。'
          : '結び付けたタスクは削除されています。',
        'attention',
      ),
      ...(task.moved && task.title ? [taskLink(task)] : []),
      el('small', task.id),
      ...history(task),
      ...actionsOf(detail, task, td, [
        ['clear', '結び付けを取り消す', '結び付けを取り消しました。'],
      ]),
    );
    return li;
  }

  // ほかのタスクを人が選ぶ。件数が多いため、検索して一部だけを並べる。
  function chooser(detail, td) {
    const fold = el('details', undefined, 'fold requirement-choices');
    fold.append(el('summary', 'タスクを結び付ける'));
    if (!detail.choices.length)
      fold.append(el('p', '結び付けられるタスクがありません。タスクの計画で、この仕様書を出典に選んでください。'));
    else if (detail.state !== 'same')
      fold.append(el('p', '先に「要件の一覧」で、この要件の今の文を確かめてください。', 'attention'));
    else {
      const memory = details.get(detail.id);
      const label = el('label', 'タスクの検索');
      const search = Object.assign(el('input'), { type: 'search', value: memory.term });
      label.append(search);
      const count = status();
      const ul = el('ul', undefined, 'requirement-tasks');
      const fill = () => {
        const term = memory.term.trim().toLowerCase();
        // どの要件にも結び付いていないタスクを先に示す。
        const rows = detail.choices
          .filter(
            ({ title, plan, id }) =>
              !term || [title, plan, id].join(' ').toLowerCase().includes(term),
          )
          .sort((a, b) => !!a.numbers.length - !!b.numbers.length);
        count.textContent =
          rows.length +
          '件' +
          (rows.length > choiceSize
            ? 'のうち' + choiceSize + '件を表示しています。検索で絞り込めます。'
            : '');
        ul.replaceChildren(
          ...rows.slice(0, choiceSize).map((task) => {
            const li = el('li');
            li.dataset.task = task.id;
            li.append(
              taskLink(task),
              el(
                'small',
                [
                  task.plan,
                  task.numbers.length
                    ? task.numbers.slice(0, 3).join('、') + 'に結び付いています'
                    : task.reason,
                ]
                  .filter(Boolean)
                  .join(' ・ '),
              ),
              ...history(task),
              ...actionsOf(detail, task, td, [
                [
                  'link',
                  '結び付ける',
                  'タスクを結び付けました。変更案・レビュー・テストの結果を、この要件の状態に数えます。',
                ],
              ]),
            );
            return li;
          }),
        );
      };
      search.oninput = () => {
        memory.term = search.value;
        fill();
      };
      fill();
      fold.append(
        el(
          'p',
          '1つのタスクを複数の要件に結び付けられます。結び付けると、そのタスクの結果をこの要件の状態に数えます。タスクの記録は変わりません。',
        ),
        signerNote(document, detail.signer),
        label,
        count,
        ul,
      );
    }
    return rowFold(fold, detail.id + ' choices', !!details.get(detail.id).term);
  }

  // 古い表示のまま同じ操作を繰り返させない。検索の文字と開いた行は残す。
  function reload(requirementId, place, td) {
    const again = button('要件の状態を読み込み直す', async () => {
      if (busy) return;
      const term = details.get(requirementId)?.term ?? '';
      busy = td.inert = true;
      place.textContent = '読み込んでいます。';
      const current = turn;
      let next, result;
      try {
        next = await api(query(), { cache: 'no-store' });
        if (current !== turn) return;
        if (!rowOf(next, requirementId)) return drop(next, requirementId);
        result = await api(query({ requirementId }), { cache: 'no-store' });
      } catch (error) {
        if (current !== turn) return;
        place.textContent = '読み込めませんでした。' + error.message;
        return tell(place);
      } finally {
        busy = td.inert = false;
      }
      if (current !== turn) return;
      found = next;
      details.clear();
      details.set(requirementId, { ...result.detail, signer: result.signer, term });
      redraw(requirementId, {
        taskId: place.dataset.at,
        text: '最新の内容にしました。今の結び付きを確かめてください。',
      });
    });
    again.dataset.reload = '';
    return again;
  }
  const rowOf = ({ specs }, requirementId) =>
    specs.flatMap(({ rows }) => rows).find(({ id }) => id === requirementId);
  // 見ている間に取り下げなどでなくなった要件を一覧から外し、ほかの要件は続けて使えるようにする。
  function drop(next, requirementId) {
    const spec = found.specs.find(({ rows }) => rows.some(({ id }) => id === requirementId));
    const { number } = rowOf(found, requirementId);
    found = next;
    details.clear();
    openRows.delete(requirementId);
    draw();
    const text =
      (number ?? '選んだ要件') +
      'は、確定した要件の一覧からなくなりました。ほかの要件は最新の状態です。';
    const place = document
      .getElementById('requirements-of-' + spec.id)
      ?.querySelector('.requirement-panel > [role=status]');
    if (place) {
      place.textContent = text + place.textContent;
      return tell(place);
    }
    // 確定した要件がなくなった仕様書には、要件を並べる場所がない。
    note.prepend(text);
    note.tabIndex = -1;
    tell(note);
  }
  function redraw(requirementId, notice) {
    draw();
    const node = [...$('rows').querySelectorAll('[data-requirement]')].find(
      (item) => item.dataset.requirement === requirementId,
    );
    const row = rowOf(found, requirementId);
    if (node) return fillDetail(row, node.querySelector('.requirement-body'), node.closest('td'), notice);
    // 絞り込みの対象から外れた要件は、一覧の件数の場所で結果を知らせる。
    const spec = found.specs.find(({ rows }) => rows.includes(row));
    const place = document
      .getElementById('requirements-of-' + spec.id)
      .querySelector('.requirement-panel > [role=status]');
    place.textContent =
      row.number + '：' + notice.text + '今の絞り込みでは表示していません。' + place.textContent;
    tell(place);
  }
  async function send(detail, fields, place, done, td) {
    if (busy) return;
    const current = turn;
    busy = td.inert = true;
    place.textContent = '保存しています。';
    try {
      const result = await api(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, planId, requirementId: detail.id, ...fields }),
      });
      if (current !== turn) return;
      busy = td.inert = false;
      const { term } = details.get(detail.id);
      found = result.overview;
      // ほかの要件の詳細も、結び付き先の表示が変わる。
      details.clear();
      details.set(detail.id, { ...result.detail, signer: result.signer, term });
      await redraw(detail.id, { taskId: fields.taskId, text: done });
    } catch (error) {
      if (current !== turn) return;
      busy = td.inert = false;
      place.textContent = [400, 409, 413].includes(error.status)
        ? '保存していません。' + error.message
        : '結果を確認できません。読み込み直して、保存されたかを確かめてください。';
      if (!place.nextElementSibling?.matches('[data-reload]'))
        place.after(reload(detail.id, place, td));
      tell(place);
    } finally {
      busy = td.inert = false;
    }
  }
  return { load, clear, attach };
}
