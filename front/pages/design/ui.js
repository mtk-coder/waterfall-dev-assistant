import { mountAttachments, renderMarkdown } from '/shared/attachments.js';
import { buttonRow, showGeneration } from '/static/utils/dom.js';
import { api } from '/static/api/client.js';
import { bindFold, createFold, savedFold } from '/static/shared/fold.js';
import { mountImpact } from '/static/pages/design/spec-change.js';
import { mountVersions } from '/static/pages/design/versions.js';
import { mountBaselines } from '/static/pages/design/baselines.js';
import { mountNonfunctional } from '/static/pages/design/nonfunctional.js';
import { mountRequirementLinks, waitingChoices } from '/static/pages/design/requirement-links.js';
import { badges, mountDesignCheck, tell } from '/static/pages/design/design-check.js';

const $ = (id) => document.getElementById(id);
const types = new Map([...$('type').options].map((o) => [o.value, o.text]));
let documents = [],
  plans = [],
  designChecks,
  changeRequests = [],
  signer,
  editing,
  planning = new URLSearchParams(location.search).get('view') === 'plans',
  steps = [],
  busy = false;

// 本文と一緒に受け取った版。確認や過去の版の操作で designChecks だけを新しくしても、表示中の
// 本文の版は変わらないため、別の画面の変更を見つける照合にはこちらを使う。
let received = {};
function receive(latest) {
  ({ documents, plans, designChecks, signer, changeRequests = [] } = latest);
  received = { ...designChecks?.specs, ...latest.versions };
}

// 資料と計画は同じ欄を切り替えて使うため、開閉は別々に残す。
const foldName = () => 'design-' + (planning ? 'plans' : 'documents');
bindFold($('list-fold'), foldName);
bindFold($('choices-fold'), 'design-sources');
bindFold($('steps-fold'), 'design-steps');
// 閉じた中に未入力の工程名があると、ブラウザーが入力欄を示せない。
$('steps-fold').addEventListener('invalid', () => ($('steps-fold').open = true), true);

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function check(text, checked, change) {
  const label = element('label', text);
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.onchange = () => change(input.checked);
  label.prepend(input);
  return label;
}

function describe(id) {
  const doc = documents.find((d) => d.id === id);
  return doc ? doc.title + '（' + id + '）' : id;
}

function references(ids) {
  return ids.map(describe).join('、') || 'なし';
}

function selected() {
  return [...$('choices').querySelectorAll(':checked')].map((input) => input.value);
}

function showSpecs() {
  $('choices-count').textContent =
    selected().length + ' / ' + $('choices').querySelectorAll('input').length + '件を選択';
  const ids = selected().flatMap((id) => documents.find((d) => d.id === id).specIds);
  $('specs').textContent =
    !planning && $('type').value === 'SPEC' ? '' : '関連仕様　' + references([...new Set(ids)]);
}

function renderSources() {
  const type = planning ? 'PLAN' : $('type').value;
  $('sources').hidden = type === 'SPEC';
  $('generation-hint').hidden = type !== 'SPEC';
  $('hint').textContent = planning
    ? '仕様に関連付けた資料を1件以上選択してください。'
    : type === 'DESIGN'
      ? '元の仕様書を選択してください（任意）。'
      : '仕様書または仕様に関連付けた設計書を1件以上選択してください。';
  const choices = documents.filter(
    (d) =>
      d.specIds.length &&
      (planning || d.type === 'SPEC' || (type !== 'DESIGN' && d.type === 'DESIGN')),
  );
  $('choices').replaceChildren(
    ...choices.map((d) => {
      const label = check(
        types.get(d.type) + ' ・ ' + describe(d.id),
        editing?.sourceIds.includes(d.id) ?? false,
        showSpecs,
      );
      label.firstChild.value = d.id;
      return label;
    }),
  );
  if (!choices.length)
    $('choices').textContent = '選べる資料がありません。まず仕様書を登録してください。';
  showSpecs();
}

// 編集中は工程そのものを参照し、送信時だけ1始まりの番号に変換する。
function newStep() {
  return { title: '', dependencies: new Set() };
}

function summarizeSteps() {
  const blank = steps.filter((step) => !step.title.trim()).length;
  $('steps-count').textContent = steps.length + '工程';
  $('steps-note').textContent = blank ? '工程名が未入力 ' + blank + '件' : '';
}
function renderSteps(focus) {
  summarizeSteps();
  $('steps').replaceChildren(
    ...steps.map((step, i) => {
      const field = document.createElement('fieldset');
      const label = element('label', '工程名 ' + (i + 1));
      const input = document.createElement('input');
      input.required = true;
      input.value = step.title;
      input.oninput = () => {
        step.title = input.value;
        summarizeSteps();
        for (const span of $('steps').querySelectorAll('[data-index="' + i + '"]'))
          span.textContent = step.title;
      };
      label.append(input);
      field.append(element('legend', '工程 ' + (i + 1)), label);
      if (i) field.append(element('strong', '依存先'));
      steps.slice(0, i).forEach((other, j) => {
        const choice = check('工程 ' + (j + 1) + '　', step.dependencies.has(other), (checked) => {
          if (checked) step.dependencies.add(other);
          else step.dependencies.delete(other);
        });
        const name = element('span', other.title);
        name.dataset.index = j;
        choice.append(name);
        field.append(choice);
      });
      const actions = element('div', '');
      actions.className = 'actions';
      function action(text, disabled, run) {
        const b = element('button', text);
        b.type = 'button';
        b.disabled = disabled;
        b.onclick = run;
        actions.append(b);
      }
      function move(j) {
        steps.splice(i, 1);
        steps.splice(j, 0, step);
        renderSteps(j);
      }
      action('上へ', i === 0 || step.dependencies.has(steps[i - 1]), () => move(i - 1));
      action('下へ', i === steps.length - 1 || steps[i + 1]?.dependencies.has(step), () =>
        move(i + 1),
      );
      action(
        '工程を削除',
        steps.length === 1 || steps.some((s) => s.dependencies.has(step)),
        () => {
          steps.splice(i, 1);
          renderSteps(Math.min(i, steps.length - 1));
        },
      );
      field.append(actions);
      return field;
    }),
  );
  if (focus === undefined) return;
  $('steps-fold').open = true;
  $('steps').children[focus].querySelector('input').focus();
}

function showPlan(plan) {
  const list = document.createElement('ol');
  for (const step of plan.steps) {
    const row = document.createElement('li');
    row.append(element('strong', step.title), element('p', step.id));
    const dependencies = step.dependsOn.map((id) => {
      const index = plan.steps.findIndex((s) => s.id === id);
      return index < 0 ? id : '工程 ' + (index + 1) + '　' + plan.steps[index].title;
    });
    row.append(element('small', '依存先　' + (dependencies.join('、') || 'なし')));
    list.append(row);
  }
  const fold = createFold('design-plan-steps', '工程と依存関係');
  fold.count.textContent = plan.steps.length + '工程';
  fold.element.append(list);
  $('detail').replaceChildren(
    element('p', '出典　' + references(plan.sourceIds)),
    element('p', '関連仕様　' + references(plan.specIds)),
    fold.element,
  );
}

let dispose, recovery;
function manageOrphans() {
  recovery?.();
  if (!$('recovery').open || !matchesNav()) return;
  recovery = mountAttachments($('orphan-files'), {
    projectId: target,
    kind: $('recovery-kind').value,
    orphan: true,
  });
}
$('recovery').ontoggle = manageOrphans;
$('recovery-kind').onchange = manageOrphans;
let checkDraft;
import('/static/shared/draft-check.js')
  .then(({ mountCheck }) => {
    checkDraft = mountCheck(
      $('body-label'),
      () => target,
      () => !planning && ['SPEC', 'DESIGN'].includes($('type').value),
      () => ({
        kind: $('type').value,
        title: $('title').value,
        content: $('content').value,
        sourceIds: $('type').value === 'DESIGN' ? selected() : [],
      }),
      $('content'),
    );
    checkDraft.undo.open(planning ? null : editing);
  })
  .catch(() => {});

function bindAttachments() {
  checkDraft?.reset();
  checkDraft?.undo.open(planning ? null : editing);
  dispose?.();
  $('preview').hidden = planning;
  $('preview').open = false;
  $('markdown').replaceChildren();
  if (planning || $('type').value !== 'SPEC') return;
  dispose = mountAttachments($('attachments'), {
    projectId: target,
    kind: 'spec',
    ownerId: editing?.id,
    onImport: ({ text }) => {
      if (busy || !matchesNav() || $('workspace').hidden)
        throw new Error('作業対象を再確認してください。');
      checkDraft?.reset();
      checkDraft?.undo.clear();
      $('content').value = text;
      $('preview').open = false;
      $('content').focus();
    },
  });
}
$('preview').ontoggle = () => {
  if ($('preview').open) renderMarkdown($('markdown'), $('content').value);
};
$('content').oninput = () => {
  $('preview').open = false;
};

const checkOf = (item) => designChecks?.designs[item?.id];

function showCheck() {
  mountDesignCheck($('design-check'), planning ? null : checkOf(editing), {
    openSpec,
    confirm: confirmDesign,
    signer,
  });
}

function edited() {
  try {
    return Object.keys(payload()).length > 2;
  } catch {
    return true;
  }
}

// 変更内容は仕様書の既存の差分表示で確かめ、見ていた設計書へ戻れるようにする。
function openSpec({ id, changed, confirmed }) {
  const design = editing.id;
  const spec = documents.find((d) => d.id === id);
  if (edited() && !confirm('保存していない入力は失われます。仕様書を開きますか？')) return;
  const back = () => openItem(documents.find((d) => d.id === design));
  const base = confirmed?.kept ? confirmed : undefined;
  openItem(spec, false, { analyze: changed || !!base, base, back });
  $('spec-change').querySelector('summary').focus();
}

async function confirmDesign({ version, specs }) {
  if (busy || $('workspace').hidden || !matchesNav()) return;
  const panel = $('design-check');
  // 確認するのは保存済みの内容。入力中の変更を見直した結果として記録しない。
  if (edited())
    return tell(
      panel,
      '保存していない入力があります。先に「変更を保存」を押してから確認済みにしてください。',
    );
  busy = true;
  $('workspace').inert = true;
  let message;
  try {
    if (!(await verifyProject()) || !matchesNav()) return;
    const result = await api('/api/design?' + new URLSearchParams({ expectedProjectId: target }), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: target,
        action: 'confirmSpecs',
        id: editing.id,
        version,
        specs: Object.fromEntries(specs.map((spec) => [spec.id, spec.version])),
      }),
    });
    if (!matchesNav()) return;
    ({ designChecks } = result);
    showCheck();
    renderList();
    message = '現在の仕様書で確認済みとして記録しました。';
  } catch (error) {
    if (!matchesNav()) return;
    message = error.status
      ? error.message
      : '記録の結果を確認できません。再読み込みして状態を確認してください。';
  } finally {
    busy = false;
    $('workspace').inert = false;
  }
  tell(panel, message);
}

// 本文の変更を残す変更要求。採用したもののうち、この仕様書を対象にするものだけを選べる。
// 選ばなくても保存できる。requested は、変更要求の画面から指定されたもの。
let requested = new URLSearchParams(location.search).get('changeRequest');
let openedId;
const offered = () =>
  planning || editing?.type !== 'SPEC'
    ? []
    : changeRequests.filter((row) => row.specIds.includes(editing.id));
const requestUrl = (id) =>
  '/ledger?' + new URLSearchParams({ view: 'requests', request: id }) + location.hash;
function requestLink(id, text) {
  const link = element('a', text);
  link.href = requestUrl(id);
  return link;
}
function showRequests() {
  const id = requested;
  const box = $('change-request');
  box.replaceChildren();
  const rows = offered();
  const found = rows.find((row) => row.id === id);
  if (id && !found && editing && !planning)
    box.append(
      element(
        'p',
        '指定された変更要求は、採用した状態ではないか、この仕様書を対象にしていません。変更要求に残さずに保存できます。',
      ),
      requestLink(id, '変更要求を確かめる'),
    );
  if (!rows.length) return;
  const label = element('label', '本文の変更を残す変更要求（任意）');
  const select = document.createElement('select');
  select.id = 'request';
  for (const [value, text] of [
    ['', '残さない'],
    ...rows.map((row) => [row.id, 'CR-' + row.number + '　' + row.title]),
  ]) {
    const option = element('option', text);
    option.value = value;
    select.append(option);
  }
  select.value = found ? found.id : '';
  select.onchange = () => (requested = select.value || null);
  label.append(select);
  box.append(
    label,
    element('small', '選んで本文を変えると、直す前と直した後の版を変更要求に残します。'),
  );
}
const wholeRange =
  '直す前の版から今までの、すべての変更を比べます。変更要求に残していない変更も含みます。';
const linkedRequest = () => $('request')?.value || null;

const noun = () => (editing?.type === 'SPEC' ? '仕様書' : '資料');
const flat = (value) => value.replace(/\r\n?/g, '\n');
const sameSet = (a, b) => a.length === b.length && a.every((id) => b.includes(id));
const sameDocument = (doc, { title, content, sourceIds }) =>
  (title === undefined || doc.title === title) &&
  (content === undefined || flat(doc.content) === flat(content)) &&
  (sourceIds === undefined || sameSet(doc.sourceIds, sourceIds));

// 結果を、操作した「変更を保存」の近くに示す。
function notice(text, ...nodes) {
  $('status').textContent = '';
  $('error').textContent = text;
  for (const node of nodes) $('error').append(' ', node);
  $('error').focus();
}
function action(text, click) {
  const button = element('button', text);
  button.type = 'button';
  button.onclick = click;
  return button;
}

// 入力を残したまま、一覧を読み直す。読めなければ、もう一度試す操作を示して null を返す。
async function readLatest(retry) {
  if (busy || !matchesNav()) {
    if (!busy) notice('作業対象を確認できません。入力は残しています。', retry());
    return null;
  }
  busy = true;
  $('workspace').inert = true;
  let latest, failed;
  try {
    if (!(await verifyProject(revision, true)) || !matchesNav()) return null;
    latest = await api('/api/design?' + new URLSearchParams({ projectId: target }), {
      cache: 'no-store',
    });
  } catch (error) {
    failed = error.message;
  } finally {
    busy = false;
    $('workspace').inert = false;
    release();
  }
  if (stopped) return null;
  if (latest && matchesNav()) return latest;
  notice(
    '最新の内容を読み込めませんでした。入力は残しています。' + (latest ? '' : failed),
    retry(),
  );
  return null;
}

// 開いている資料を最新にし、base から変えた欄だけ、入力を残す。残した欄と別の画面の変更を返す。
function adopt(latest, now, base) {
  const title = $('title').value;
  const content = $('content').value;
  const sourceIds = selected();
  const kept = {
    title: title.trim() !== base.title && title.trim() !== now.title,
    content: flat(content) !== flat(base.content) && flat(content) !== flat(now.content),
    sources: !sameSet(sourceIds, base.sourceIds) && !sameSet(sourceIds, now.sourceIds),
  };
  receive(latest);
  openItem(now, false);
  if (kept.title) $('title').value = title;
  if (kept.content) $('content').value = content;
  if (kept.sources) {
    for (const input of $('choices').querySelectorAll('input'))
      input.checked = sourceIds.includes(input.value);
    showSpecs();
  }
  const any = kept.title || kept.content || kept.sources;
  return { kept, any, moved: flat(now.content) !== flat(base.content) };
}
const replaced =
  '本文は別の画面でも変わりました。このまま保存すると、入力した本文に置き換わります。下の「過去の版」で、別の画面の変更を確かめてください。';
const removed = () =>
  'この' + noun() + 'は、別の画面で削除されました。入力を写してから、一覧を選び直してください。';

// 別の画面で資料か変更要求が変わり、保存できなかったとき。
// quiet なら、結果を返して、操作した場所で示してもらう。
async function catchUp(quiet = false) {
  const old = editing;
  const latest = await readLatest(catchUpButton);
  if (!latest) return;
  const now = latest.documents.find((doc) => doc.id === old.id);
  if (!now) return notice(removed());
  const { kept, any, moved } = adopt(latest, now, old);
  const text =
    '最新の' +
    noun() +
    'を読み込みました。' +
    (any ? '変えた欄の入力は残しています。' : '') +
    (moved && kept.content ? replaced : '');
  if (!quiet) return notice(text);
  // 本文を置き換える前に気付けるよう、「変更を保存」の近くにも示す。
  if (moved && kept.content) $('error').textContent = replaced;
  return text;
}
const catchUpButton = () =>
  action('入力を残して最新の' + noun() + 'を読み込む', () => catchUp());

// 送った保存の応答が届かなかったとき。結果を確かめるまで、同じ保存を送り直さない。
// sent は送った内容、ids は送る前からあった資料と計画。
let unsettled;
const settleButton = () => action('保存されたかを確かめる', () => settle());
function unsure() {
  notice('保存できたかを確認できません。入力は残しています。', settleButton());
}
async function settle() {
  const { sent, ids } = unsettled;
  const old = editing;
  const latest = await readLatest(settleButton);
  if (!latest || !unsettled) return;
  const again = (what) =>
    what + 'されていませんでした。入力は残しています。もう一度「' + $('save').textContent + '」を押してください。';
  if (!old) {
    const made = (sent.action === 'plan' ? latest.plans : latest.documents).find(
      (row) =>
        !ids.has(row.id) &&
        (sent.action === 'plan'
          ? row.title === sent.title &&
            sameSet(row.sourceIds, sent.sourceIds) &&
            row.steps.map((step) => step.title).join('\n') ===
              sent.steps.map((step) => step.title).join('\n')
          : row.type === sent.type && sameDocument(row, sent)),
    );
    unsettled = undefined;
    if (!made) return notice(again('登録'));
    registration = undefined;
    if (sent.action === 'plan') {
      receive(latest);
      openItem(made, false);
      return finish('登録されていました。');
    }
    const { any } = adopt(latest, made, sent);
    return any
      ? notice('登録されていました。その後に変えた欄の入力は残しています。')
      : finish('登録されていました。');
  }
  const now = latest.documents.find((doc) => doc.id === old.id);
  unsettled = undefined;
  if (!now) {
    if (sent.action !== 'delete') return notice(removed());
    receive(latest);
    openItem(undefined, false);
    return finish('資料は削除されていました。');
  }
  if (sent.action === 'delete') {
    adopt(latest, now, old);
    return notice('資料は削除されていませんでした。入力は残しています。');
  }
  const done = sameDocument(now, sent);
  const { kept, any, moved } = adopt(latest, now, done ? { ...old, ...sent } : old);
  if (!done) return notice(moved && kept.content ? '保存を確認できませんでした。' + replaced : again('保存'));
  const links = sent.changeRequest
    ? [
        '変更要求に残ったかは、次のリンクで確かめられます。',
        requestLink(sent.changeRequest.id, '変更要求を確かめる'),
      ]
    : [];
  return any
    ? notice('保存されていました。その後に変えた欄の入力は残しています。', ...links)
    : finish('保存されていました。', ...links);
}
function finish(text, ...nodes) {
  $('status').textContent = text;
  for (const node of nodes) $('status').append(' ', node);
  $('editor').dispatchEvent(new document.defaultView.Event('ach:saved', { bubbles: true }));
  $('status').focus();
}

// 一覧から選んだ資料を URL に残し、再読み込みで同じ資料を開く。画面を開いただけでは加えない。
function keepAddress(item) {
  const url = new URL(location.href);
  // 変更要求の指定は、開いた仕様書だけに使う。
  if (openedId !== undefined && openedId !== (item?.id ?? null)) {
    requested = null;
    url.searchParams.delete('changeRequest');
  }
  openedId = item?.id ?? null;
  if (!loaded && !url.searchParams.has('document')) return;
  url.searchParams.delete('base');
  if (planning || !item) url.searchParams.delete('document');
  else url.searchParams.set('document', item.id);
  const { history } = document.defaultView;
  history.replaceState(history.state, '', url);
}

function renderList() {
  const items = planning ? plans : documents;
  $('list').replaceChildren(
    ...items.map((entry, index) => {
      const button = element('button', entry.title);
      const type = planning ? entry.steps.length + ' 工程' : types.get(entry.type);
      const detail = element('small', type + ' ・ ' + entry.id);
      const state = planning ? '' : badges[checkOf(entry)?.state];
      const badge = element('small', state ?? '');
      if (state === badges.stale) badge.className = 'attention';
      button.setAttribute('aria-current', String(entry === editing));
      button.onclick = () => openItem(entry);
      return buttonRow(button, 'entry-detail-' + index, detail, ...(state ? [badge] : []));
    }),
  );
  if (!items.length)
    $('list').textContent = planning ? '計画はまだありません。' : '資料はまだありません。';
}

function openItem(item, focus = true, from = undefined) {
  editing = item;
  unsettled = registration = undefined;
  keepAddress(item);
  showCheck();
  const shown = planning ? null : item;
  mountRequirementLinks($('requirement-links'), shown, {
    projectId: target,
    api,
    current: matchesNav,
    seen: () => received[item.id],
    exclusive,
    refresh: () => catchUp(true),
  });
  const setBases = mountImpact($('spec-change'), shown, target, api, matchesNav, from);
  mountVersions($('versions'), shown, {
    projectId: target,
    api,
    current: matchesNav,
    onRows: setBases,
    // 消した版で確認した設計書があれば、差の示し方も変わる。
    onErased: (result) => {
      ({ designChecks } = result);
      renderList();
    },
  });
  $('error').textContent = $('status').textContent = '';
  $('heading').textContent = planning
    ? (item?.title ?? '実装計画の作成')
    : item
      ? '資料の編集'
      : '資料の作成';
  $('identity').textContent = item?.id ?? '';
  $('documents').setAttribute('aria-pressed', String(!planning));
  $('plans').setAttribute('aria-pressed', String(planning));
  $('add').textContent = planning ? '＋ 計画を作成' : '＋ 資料を作成';
  const items = planning ? plans : documents;
  const name = foldName();
  if ($('list-fold').dataset.name !== name) {
    $('list-fold').dataset.name = name;
    $('list-fold').open = savedFold(name);
  }
  $('list-name').textContent = planning ? '実装計画' : '設計資料';
  $('list-count').textContent = items.length + '件';
  $('list-note').textContent = item ? '表示中 ' + item.title : '';
  renderList();
  $('editor').hidden = planning && !!item;
  $('detail').hidden = !$('editor').hidden;
  if (planning && item) showPlan(item);
  else {
    $('kind').hidden = $('body-label').hidden = planning;
    $('type').disabled = !!item;
    $('type').value = item?.type ?? 'SPEC';
    $('title').value = item?.title ?? '';
    $('content').disabled = planning;
    $('content').value = item?.content ?? '';
    $('planner').hidden = !planning;
    steps = planning ? [newStep()] : [];
    renderSteps();
    renderSources();
    $('remove').hidden = !item;
    $('save').textContent = planning ? '計画を登録' : item ? '変更を保存' : '資料を登録';
  }
  showRequests();
  bindAttachments();
  if (focus) $('heading').focus();
}

function payload() {
  const title = $('title').value.trim();
  const sourceIds = selected();
  if (!title) throw new Error('タイトルを入力してください。');
  if ((planning || !['SPEC', 'DESIGN'].includes($('type').value)) && !sourceIds.length) {
    $('choices-fold').open = true;
    throw new Error('出典を選択してください。');
  }
  if (planning) {
    if (steps.some((s) => !s.title.trim())) {
      $('steps-fold').open = true;
      throw new Error('工程名を入力してください。');
    }
    return {
      action: 'plan',
      title,
      sourceIds,
      steps: steps.map((s) => ({
        title: s.title.trim(),
        dependsOn: steps.flatMap((other, i) => (s.dependencies.has(other) ? [i + 1] : [])),
      })),
    };
  }
  const content = $('content').value;
  if (!content.trim()) throw new Error('本文を入力してください。');
  // 出典にした仕様書は、画面に表示していた版で確認したものとして記録する。
  const specVersions = Object.fromEntries(sourceIds.map((id) => [id, received[id]]));
  const shown = $('type').value === 'DESIGN' && sourceIds.length ? { specVersions } : {};
  if (!editing)
    return { action: 'create', type: $('type').value, title, content, sourceIds, ...shown };
  const changes = { action: 'update', id: editing.id };
  if (title !== editing.title) changes.title = title;
  if (content !== editing.content.replace(/\r\n?/g, '\n')) {
    changes.content = content;
    // 表示していた版を添え、別の画面の変更を知らずに上書きしない。
    const id = linkedRequest();
    const seen = received[editing.id];
    if (id) changes.changeRequest = { id, seen };
    else if (seen) changes.seen = seen;
  }
  if (
    sourceIds.length !== editing.sourceIds.length ||
    sourceIds.some((id) => !editing.sourceIds.includes(id))
  )
    Object.assign(changes, { sourceIds }, shown);
  return changes;
}

const nav = $('app-nav').dataset;
const changed = '作業中のプロジェクトが変わりました。再読み込みしてください。';
let target;
let stopped = false;
let revision = 0;
let loaded = false;
// 保存中に案件の再確認が始まった。終わってから画面を戻す。
let held = false;
// 新しい仕様書の登録ごとの番号。同じ入力を送り直しても、2件にしない。
let registration;

function stop(message) {
  if (stopped) return;
  stopped = true;
  recovery?.();
  dispose?.();
  $('project').textContent = '';
  $('workspace').hidden = true;
  $('status').textContent = message;
  $('reload').hidden = false;
  $('projects').hidden = false;
  $('status').focus();
}

function matchesNav(version = revision) {
  return (
    !stopped &&
    version === revision &&
    nav.projectState === 'ready' &&
    nav.activeProjectId === target
  );
}

// 表示開始時の対象を固定し、切替で停止した画面には以後どの応答も反映しない。
// strict なら、通信の失敗では画面を閉じず、呼び出し元に任せる。
async function verifyProject(version = revision, strict = false) {
  if (!matchesNav(version)) return false;
  try {
    const { projects, activeProjectId } = await api('/api/projects', { cache: 'no-store' });
    if (!matchesNav(version)) return false;
    if ((activeProjectId ?? '') !== target) {
      stop(changed);
      document.dispatchEvent(new document.defaultView.Event('ach:project-resync'));
      return false;
    }
    const current = projects.find((p) => p.id === target);
    if (!current)
      stop(target ? 'プロジェクトを確認できません。' : 'プロジェクトを選択してください。');
    return current;
  } catch (error) {
    if (strict) throw error;
    if (matchesNav(version)) stop('プロジェクトを確認できません。再読み込みしてください。');
    return false;
  }
}

async function save(remove = false) {
  if (busy || $('workspace').hidden || !matchesNav()) return;
  if (unsettled) return settle();
  let data;
  try {
    data = remove ? { action: 'delete', id: editing.id } : payload();
  } catch (error) {
    $('error').textContent = error.message;
    $('error').focus();
    return;
  }
  const request = { projectId: target, ...data };
  const undo = !planning && !remove ? checkDraft?.undo.fields() : undefined;
  const body = JSON.stringify({ ...request, ...undo });
  const extra = data.action === 'update' ? JSON.stringify({ id: data.id }).length - 1 : 0;
  const limit = 16 * 1024 * 1024 + extra;
  if (new TextEncoder().encode(body).length > limit) {
    $('error').textContent = undo?.draftUndo
      ? '取消記録を含む保存上限を超えました。保存を中止しました。下書きを控えるか、反映を元に戻してください。'
      : '送信内容が' + limit + 'バイトを超えます。入力を短くしてください。';
    $('error').focus();
    return;
  }
  busy = true;
  $('workspace').inert = true;
  $('error').textContent = '';
  $('status').textContent = '保存中…';
  const ids = new Set([...documents, ...plans].map((row) => row.id));
  const spec = data.action === 'create' && data.type === 'SPEC';
  if (spec && registration?.body !== body)
    registration = { body, id: globalThis.crypto.randomUUID() };
  // posted は送り始めたこと、done は結果を画面に示し終えたこと。
  let posted = false;
  let saved = false;
  let done = false;
  try {
    if (!(await verifyProject(revision, true)) || !matchesNav()) return;
    posted = true;
    const query = new URLSearchParams({ expectedProjectId: target });
    const result = await api('/api/design?' + query, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(spec ? { 'X-Registration-Id': registration.id } : {}),
      },
      body,
    });
    saved = true;
    if (!(await verifyProject(revision, true)) || !matchesNav()) return;
    const chosen = remove ? null : linkedRequest();
    // 資料を保存すると、本文の版と確認の状態も変わる。
    const reread = !planning && !remove;
    if (reread) {
      const latest = await api('/api/design?' + new URLSearchParams({ projectId: target }), {
        cache: 'no-store',
      });
      if (!(await verifyProject(revision, true)) || !matchesNav()) return;
      receive(latest);
    } else if (planning) plans.push(result);
    else documents = documents.filter((d) => d !== editing);
    done = true;
    openItem(
      remove
        ? undefined
        : reread
          ? documents.find((d) => d.id === result.id)
          : result,
      false,
      // 続けて影響を確かめられるよう、直す前の版と比べて開く。
      result.changeRequest?.base
        ? {
            analyze: true,
            base: { digest: result.changeRequest.base, label: '直す前の版', note: wholeRange },
          }
        : undefined,
    );
    $('status').textContent = remove ? '資料を削除しました。' : '保存しました。';
    if (result.changeRequest) {
      const { id, number } = result.changeRequest;
      $('status').append(
        ' 変更要求 CR-' + number + ' に、直す前と直した後の版を残しました。 ',
        requestLink(id, '変更要求に戻る'),
      );
    } else if (chosen)
      $('status').append(' 本文の版が変わっていないため、変更要求には何も残していません。');
    if (checkOf(editing)?.state === 'stale')
      $('status').append(
        ' この設計書は要再確認のままです。見直しが終わったら「仕様書との確認」で確認済みにしてください。',
      );
    const affected = Object.values(designChecks?.designs ?? {}).filter((row) =>
      row.specs.some((spec) => spec.id === result.id && spec.state === 'stale'),
    ).length;
    if (affected)
      $('status').append(' この仕様書に対応する設計書のうち' + affected + '件が要再確認です。');
    $('editor').dispatchEvent(new document.defaultView.Event('ach:saved', { bubbles: true }));
    showGeneration($('status'), result.taskGeneration, target);
    $('status').focus();
  } catch (error) {
    if (done || !matchesNav()) return;
    if (!posted) {
      notice('保存していません。サーバーに接続できませんでした。入力は残しています。');
      return;
    }
    if (saved || ![400, 409, 413].includes(error.status)) return;
    done = true;
    if (error.status === 409 && error.message === changed) {
      stop(error.message);
      return;
    }
    if (!(await verifyProject()) || !matchesNav()) return;
    notice(error.message);
    if (error.status === 409 && (data.changeRequest || data.seen))
      $('error').append(' ', catchUpButton());
  } finally {
    busy = false;
    $('workspace').inert = false;
    if (posted && !done && !stopped) {
      unsettled = { sent: data, ids };
      unsure();
    } else if (!posted && !stopped && !$('error').textContent)
      notice('保存していません。作業対象の確認と重なりました。もう一度押してください。');
    release();
    if ($('error').textContent) $('error').focus();
  }
}
// 資料の保存と重ねずに、この案件が今も作業対象かを確かめてから run を行う。行わなければ undefined。
async function exclusive(run) {
  if (busy || $('workspace').hidden || !matchesNav()) return;
  busy = true;
  $('workspace').inert = true;
  try {
    if (!(await verifyProject(revision, true)) || !matchesNav()) return;
    return await run();
  } catch (error) {
    if (error.status === 409 && error.message === changed) stop(changed);
    throw error;
  } finally {
    busy = false;
    $('workspace').inert = false;
    release();
  }
}
// 保存の結果を確かめられていない入力があるか。
const unconfirmed = () => !!unsettled || waitingChoices();
// 保存中に始まった案件の再確認を、保存の後で済ませる。入力と保存の結果は残る。
function release() {
  if (!held) return;
  held = false;
  syncNavigation();
}

$('projects').href = '/projects' + location.hash;
$('reload').onclick = () => location.reload();
$('add').onclick = () => openItem();
$('documents').onclick = () => {
  planning = false;
  openItem(documents[0]);
};
$('plans').onclick = () => {
  planning = true;
  openItem(plans[0]);
};
$('type').onchange = () => {
  renderSources();
  bindAttachments();
};
$('append').onclick = () => {
  steps.push(newStep());
  renderSteps(steps.length - 1);
};
$('editor').onsubmit = (event) => {
  event.preventDefault();
  save();
};
$('remove').onclick = () => {
  if (editing && confirm('「' + editing.title + '」を削除しますか？過去の版も消え、元に戻せません。基準の版に使った版は残ります。基準の版の記録を読めないときは、過去の版をすべて残します。' + (editing.type === 'SPEC' ? '要件の一覧で確定した要件の記録は残ります。変更要求の記録は残りますが、直す前と直した後の版は消えます。' : '')))
    save(true);
};

async function load(version) {
  try {
    // 保存の結果を確かめられていない入力は、通信の失敗で隠さない。
    const project = await verifyProject(version, unconfirmed());
    if (!project || !matchesNav(version)) return;
    if (!loaded) {
      const data = await api('/api/design?' + new URLSearchParams({ projectId: target }), {
        cache: 'no-store',
      });
      if (!(await verifyProject(version)) || !matchesNav(version)) return;
      receive(data);
      const wanted = planning ? null : new URLSearchParams(location.search).get('document');
      const found = documents.find((d) => d.id === wanted);
      const base = new URLSearchParams(location.search).get('base');
      openItem(
        wanted ? found : planning ? plans[0] : documents[0],
        false,
        // 変更要求から開いたときは、直す前の版を比較元にして影響分析を始める。
        found && base
          ? {
              analyze: true,
              base: { digest: base, label: '変更要求で直す前の版', note: wholeRange },
            }
          : undefined,
      );
      // 別の資料を代わりに開くと、見直す対象を取り違える。
      if (wanted && !found)
        $('status').textContent =
          '指定された資料が見つかりません。削除された可能性があります。一覧から選び直してください。';
      loaded = true;
      checkDraft?.refresh();
      const view = new URLSearchParams(location.search).get('view');
      if (view === 'nonfunctional')
        mountNonfunctional($('nonfunctional'), target, api, verifyProject);
      if (view === 'baselines') mountBaselines($('baselines'), target, api, verifyProject);
    }
    $('project').textContent = project.name;
    $('workspace').hidden = false;
  } catch {
    if (!matchesNav(version)) return;
    if (unconfirmed()) return ($('workspace').hidden = false);
    stop(
      location.hash
        ? '読み込みに失敗しました。接続を確認してください。'
        : 'サーバーが表示したURLを末尾までコピーして開いてください。',
    );
  }
}
function syncNavigation() {
  if (stopped) return;
  // 同じ作業対象への復帰時は、確認が終わるまで入力を隠して保持する。
  revision++;
  $('workspace').hidden = true;
  if (busy) {
    // 同じ案件を確かめ直している間は、保存の結果を待ってから画面を戻す。
    if (nav.projectState === 'loading' || matchesNav()) held = true;
    else stop('保存結果を確認できません。再読み込みして登録状況を確認してください。');
    return;
  }
  if (nav.projectState === 'loading') return;
  if (nav.projectState === 'error' && unconfirmed()) return ($('workspace').hidden = false);
  if (nav.projectState !== 'ready') {
    stop(
      location.hash
        ? '作業対象を確認できません。再読み込みしてください。'
        : 'サーバーが表示したURLを末尾までコピーして開いてください。',
    );
    return;
  }
  target ??= nav.activeProjectId;
  if (!matchesNav()) return stop(changed);
  load(revision);
}
function resume() {
  if (!$('workspace').hidden) syncNavigation();
}
document.addEventListener('ach:project-state', syncNavigation);
document.defaultView.addEventListener('focus', resume);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) resume();
});
document.defaultView.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
syncNavigation();
