import { api } from '/static/api/client.js';
import { mountChangeRequests } from '/static/pages/ledger/change-requests.js';
import { mountDecisions } from '/static/pages/ledger/decisions.js';
import { mountOutline } from '/static/pages/ledger/outline.js';

// タブごとの欄と、その中身を作る処理。mount は、タブへ戻ったときに呼ぶ refresh を返す。
// 記録の種類を足すときは、次へも足す。
// - 画面：layouts/routes.js、ledger.html、ui.css（引数を省略した画面で隠す指定）
// - サーバー：server/ledger.mjs の views、server/web.mjs（画面のファイルの登録）
// - 案件に保存欄を足すとき：storage/versions.mjs の projectFields、services/projects/backup.mjs の areas
const tabs = {
  requests: { panel: 'change-requests', mount: mountChangeRequests },
  decisions: { panel: 'decisions', mount: mountDecisions },
  outline: { panel: 'outline', mount: mountOutline },
};
const first = 'requests';

const $ = (id) => document.getElementById(id);
const nav = $('app-nav');
const message = $('status');
let projectId;
const mounted = new Map();

function stop(text, reload = true) {
  $('workspace').hidden = true;
  message.hidden = false;
  message.textContent = text;
  $('reload').hidden = !reload;
  $('projects').hidden = false;
  message.focus();
}

// 初めて見たときに読み込む。戻ったときは、ほかのタブと別の画面の変更に追いつく。入力は残る。
async function open() {
  if (!projectId || $('workspace').hidden) return;
  const view = document.body.dataset.view || first;
  const tab = tabs[view];
  if (!tab) return;
  if (mounted.has(view)) return (await mounted.get(view))?.refresh?.();
  mounted.set(view, tab.mount($(tab.panel), projectId, api, { openRequest }));
  await mounted.get(view);
}
// 決定のリンクから、書きかけを残したまま変更要求のタブへ移る。
async function openRequest(id) {
  const view = document.defaultView;
  const url = new URL(location.href);
  url.searchParams.set('request', id);
  view.history.replaceState(view.history.state, '', url);
  document.dispatchEvent(new view.CustomEvent('ach:workflow', { detail: 'requests' }));
  await open();
  await (await mounted.get('requests')).open(id);
}

// 表示を始めたときの案件を固定する。案件を切り替えると、共通ナビが画面を読み直す。
// 確認中も入力は隠さない。保存のたびに、サーバーが作業中の案件と照合する。
function sync() {
  const { projectState, activeProjectId } = nav.dataset;
  $('workspace').inert = projectState === 'switching';
  if (projectState === 'error' && projectId === undefined)
    return stop('作業対象を確認できません。再読み込みしてください。');
  if (projectState !== 'ready') return;
  if (projectId !== undefined) {
    if (activeProjectId !== projectId)
      stop('作業中のプロジェクトが変わりました。再読み込みしてください。');
    return;
  }
  projectId = activeProjectId;
  if (!projectId) return stop('プロジェクトを選択してください。', false);
  message.hidden = true;
  $('workspace').hidden = false;
  open();
}

$('projects').href = '/projects' + location.hash;
$('reload').onclick = () => location.reload();
document.addEventListener('ach:project-state', sync);
document.addEventListener('ach:screen', open);
// 共通ナビの移動は、ナビが先に確かめる。再読み込みと、ブラウザーを閉じるときだけここで確かめる。
document.defaultView.addEventListener('beforeunload', (event) => {
  if ($('workspace').querySelector('[data-unsaved]')) event.preventDefault();
});
sync();
