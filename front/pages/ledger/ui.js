import { api } from '/static/api/client.js';
import { mountChangeRequests } from '/static/pages/ledger/change-requests.js';

// タブごとの欄と、その中身を作る処理。記録の種類を足すときは、ここと layouts/routes.js へ足す。
const tabs = { 'change-requests': mountChangeRequests };

const $ = (id) => document.getElementById(id);
const nav = $('app-nav');
const message = $('status');
let projectId;

function stop(text, reload = true) {
  $('workspace').hidden = true;
  message.hidden = false;
  message.textContent = text;
  $('reload').hidden = !reload;
  $('projects').hidden = false;
  message.focus();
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
  for (const [id, mount] of Object.entries(tabs)) mount($(id), projectId, api);
}

$('projects').href = '/projects' + location.hash;
$('reload').onclick = () => location.reload();
document.addEventListener('ach:project-state', sync);
// 共通ナビの移動は、ナビが先に確かめる。再読み込みと、ブラウザーを閉じるときだけここで確かめる。
document.defaultView.addEventListener('beforeunload', (event) => {
  if ($('workspace').querySelector('[data-unsaved]')) event.preventDefault();
});
sync();
