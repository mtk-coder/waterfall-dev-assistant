import { browserTest as test } from '../helpers/browser-test.mjs';
import assert from 'node:assert/strict';
import { reviewWorkspace, reviewPage, taskRecords } from '../helpers/review-browser.mjs';
import { availablePages } from '../../app/server/web.mjs';
import { updateProjects } from '../../app/storage/projects.mjs';

const plan = { id: 'PLAN-a', title: '入力チェック', specIds: [], steps: [] };
const tasks = ['先頭の別タスク', '作業中のタスク'].map((title, i) => ({
  id: 'TASK-00000000-0000-4000-8000-00000000000' + i,
  title,
  planId: plan.id,
  specIds: [],
  dependsOn: [],
  status: 'pending',
  stepId: null,
}));
const [first, working] = tasks.map((task) => task.id);
const ids = { projectId: 'PROJECT-a', planId: plan.id, taskId: working };
const work = { workProjectId: ids.projectId, workPlanId: ids.planId, workTaskId: ids.taskId };

// タスクを選ぶ画面。この中の組み合わせは、どれも表示中のタスクを引き継ぐ。
// initial は、タスクを指定せずに開いたときの従来の初期選択。
const holders = {
  '/tasks': { key: 'view=list', ready: '#list button[aria-current=true]', initial: first },
  '/implementation-chat': { key: 'step=impact', ready: '#workspace', initial: first },
  '/review': { key: 'view=blocks', ready: '#impl-work', initial: first },
  '/testing': { key: 'step=results', ready: '#workspace', initial: undefined },
  '/inspection': { key: 'view=tables', ready: '#workspace', initial: '' },
  '/ai-rules.html': { key: 'view=compose', ready: '#workspace', initial: first },
};
// タスクを選ばない画面と理由。作業中のタスクは work で始まる名前で URL に持ち、次にタスクを選ぶ画面へ渡す。
const without = {
  '/': '案件の概要と入口。タスクを選ぶ欄がない',
  '/projects': '案件の登録と選択。タスクは案件を決めた後に選ぶ',
  '/design': '設計資料と計画が対象。タスクを選ぶ欄がない',
  '/uml': '案件に登録する設計図が対象。タスクを選ぶ欄がない',
  '/security': '検査対象は案件のファイル。タスクを選ぶ欄がない',
  '/traceability': '案件全体の関連が対象。作業中のタスクを持たない',
  '/ledger': '変更要求など案件全体の記録が対象。タスクを選ぶ欄がない',
  '/consistency': '案件の文書全体が対象。タスクを選ぶ欄がない',
  '/settings': '全体の設定。タスクに依存しない',
  '/knowledge': '事例の検索と登録。タスクに依存しない',
  '/github': '接続とリポジトリの設定。タスクに依存しない',
  '/ai-settings': 'AI の接続設定。タスクに依存しない',
};

async function fixture(t) {
  const { repo, registry, launch } = reviewWorkspace(t);
  updateProjects(registry, (db) => {
    db.activeProjectId = ids.projectId;
    db.projects.push({
      id: ids.projectId,
      name: '案件甲',
      directory: repo,
      ...taskRecords(tasks, [plan]),
    });
  });
  const { url } = await launch();
  const page = await reviewPage(t, { viewport: { width: 1366, height: 820 } });
  page.setDefaultTimeout(10000);
  const open = async (path, query) => {
    await page.goto('about:blank');
    const target = new URL(path, url.origin);
    for (const [key, value] of Object.entries(query)) target.searchParams.set(key, value);
    await page.goto(target.href + url.hash);
    await settled(page);
  };
  const origin = async (path) => {
    await open(holders[path] ? path + '?' + holders[path].key : path, holders[path] ? ids : work);
    if (!holders[path] || (await selected(page, path)) === working) return;
    // 出発側の準備だけを行う。URL の指定を使うかは、移動先としての確認で見る。
    await page.locator('#task').selectOption(working);
  };
  return { page, url, open, origin };
}

// 共通ナビの案件確認と機能一覧の表示、画面側のタスク確認が終わるまで待つ。
async function settled(page) {
  await page.locator('#app-nav[data-project-state=ready]').waitFor();
  await page.locator('#app-nav a[href^="/settings"]').first().waitFor({ state: 'attached' });
  await page.evaluate(() => globalThis.document.getElementById('app-nav').selectionReady);
}
async function selected(page, path) {
  page.setDefaultTimeout(10000);
  await page.waitForURL((target) => target.pathname === path);
  await settled(page);
  await page.locator(holders[path].ready).waitFor();
  if (path === '/tasks') return page.locator(holders[path].ready).getAttribute('value');
  if (path === '/testing') return page.locator('#workspace').evaluate((el) => el.dataset.taskId);
  return page.locator('#task').inputValue();
}
// 共通ナビにない移動先（設定内の各画面など）は、本文に置いたリンクで同じ移動処理を確かめる。
async function find(page, path) {
  for (const item of await page.locator('#app-nav a[href^="' + path + '"]').all())
    if (await item.evaluate((el, to) => el.pathname === to, path)) return item;
  await page.evaluate((to) => {
    const link = globalThis.document.createElement('a');
    link.href = to + globalThis.location.hash;
    link.id = 'body-link';
    globalThis.document.getElementById('body-link')?.remove();
    globalThis.document.querySelector('main').append(link);
  }, path);
  return page.locator('#body-link');
}
function carries(page, pair) {
  const query = new URL(page.url()).searchParams;
  for (const [key, value] of Object.entries(ids))
    assert.deepEqual(query.getAll(key), [value], pair + ' ' + key);
}

test('すべての画面を、タスクを選ぶ画面か、理由付きの選ばない画面に分類する', () => {
  assert.deepEqual(
    availablePages().toSorted(),
    [...Object.keys(holders), ...Object.keys(without)].toSorted(),
    '新しい画面は holders か、理由を添えて without に登録する',
  );
  for (const reason of Object.values(without)) assert.ok(reason);
});

for (const from of Object.keys(holders))
  test('クリックと新しいタブの両方で作業中のタスクを引き継ぐ ' + from, async (t) => {
    const { page, url, origin } = await fixture(t);
    const failures = [];
    for (const to of Object.keys(holders)) {
      if (to === from) continue;
      for (const way of ['クリック', '新しいタブ']) {
        const pair = from + ' → ' + to + ' ' + way;
        await origin(from);
        // 別の段階のリンクは畳まれているため、表示位置に依存しない操作を送る。
        const item = await find(page, to);
        let target = page;
        if (way === 'クリック') await item.dispatchEvent('click');
        else
          [target] = await Promise.all([
            page.context().waitForEvent('page'),
            item.dispatchEvent('click', { ctrlKey: true }),
          ]);
        try {
          assert.equal(await selected(target, to), working, pair);
          carries(target, pair);
          assert.ok(new URL(target.url()).hash === url.hash);
          assert.ok(await target.locator('.move-notice').isHidden());
        } catch (error) {
          if (error.code !== 'ERR_ASSERTION') throw error;
          // 失敗の詳細は伏せられるため、どの組み合わせかだけを残す。
          t.diagnostic('タスクまたは計画を引き継がない: ' + pair);
          failures.push(pair);
        }
        if (target !== page) await target.close();
      }
    }
    assert.deepEqual(failures, []);
  });

// 1回ごとの受け渡しをすべて確かめるため、経由する画面の数と順序によらず同じタスクが残る。
for (const chosen of [true, false])
  test(
    chosen
      ? 'タスクを選ばない画面が関わる全組み合わせで、どの開き方でも作業中のタスクを渡す'
      : 'タスクを選んでいなければ、選ばない画面からの移動に指定を付けない',
    async (t) => {
      const { page, open, origin } = await fixture(t);
      const all = [...Object.keys(holders), ...Object.keys(without)];
      const failures = [];
      for (const from of chosen ? all : Object.keys(without)) {
        if (chosen) await origin(from);
        else await open(from, {});
        // 移動先だけを記録し、同じ画面から全移動先を確かめる。
        await page.evaluate(() => {
          globalThis.navigation.addEventListener('navigate', (event) => {
            if (event.destination.sameDocument) return;
            globalThis.moved = event.destination.url;
            event.preventDefault();
          });
        });
        for (const to of all) {
          if (to === from || (holders[from] && holders[to])) continue;
          const item = await find(page, to);
          const urls = await item.evaluate((el) => {
            el.dispatchEvent(new globalThis.PointerEvent('pointerdown', { bubbles: true }));
            const prepared = el.href;
            globalThis.moved = undefined;
            el.click();
            return [prepared, globalThis.moved];
          });
          const expected = chosen ? Object.entries(holders[to] ? ids : work) : [];
          const names = Object.keys({ ...ids, ...work });
          for (const [i, way] of ['新しいタブ', 'クリック'].entries()) {
            const target = urls[i] && new URL(urls[i]);
            const given = [...(target?.searchParams ?? [])].filter(([key]) => names.includes(key));
            if (target?.pathname === to && JSON.stringify(given) === JSON.stringify(expected))
              continue;
            failures.push(from + ' → ' + to + ' ' + way);
            t.diagnostic('指定が異なる: ' + failures.at(-1));
          }
        }
      }
      assert.deepEqual(failures, []);
    },
  );

test('タスクを指定せずに開いた画面は、従来の初期選択のままにする', async (t) => {
  const { page, open } = await fixture(t);
  for (const [path, { key, initial }] of Object.entries(holders)) {
    await open(path + '?' + key, {});
    assert.equal(await selected(page, path), initial, path);
    assert.ok(await page.locator('.move-notice').isHidden());
  }
});
