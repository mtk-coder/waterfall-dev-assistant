import { browserTest as test } from '../helpers/browser-test.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { readProjects, updateProjects } from '../../app/storage/projects.mjs';
import { fiveRows, requirementCase } from '../helpers/requirement-trace.mjs';
import { reviewPage, reviewWorkspace } from '../helpers/review-browser.mjs';

const shots = process.env.SCREENSHOT_DIR;

async function prepare(t, build) {
  const { repo, registry, launch } = reviewWorkspace(t);
  const project = { id: 'PROJECT-a', name: '合成案件', directory: repo, records: [], links: [] };
  const app = requirementCase(project);
  const made = build(app);
  updateProjects(registry, (db) => {
    Object.assign(db, { activeProjectId: project.id, displayName: '田中' });
    db.projects.push(project);
  });
  const { url } = await launch();
  const page = await reviewPage(t, { viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(Number(process.env.STEP_TIMEOUT) || 10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/409|ERR_FAILED/.test(message.text()))
      errors.push(message.text());
  });
  const visible = (locator) =>
    locator.evaluate((node) => {
      const { top, bottom } = node.getBoundingClientRect();
      return top >= 0 && bottom <= globalThis.innerHeight;
    });
  const told = async (text) => {
    const notice = page.locator('.requirement-panel [role=status]').filter({ hasText: text });
    await notice.waitFor();
    assert.ok(await visible(notice), text);
    assert.ok(await notice.evaluate((node) => node === node.ownerDocument.activeElement));
  };
  const both = async (name) => {
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 800 });
      const wide = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      assert.equal(wide, false, name + ' ' + width);
      if (!shots) continue;
      mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: join(shots, name + '-' + width + '.png'), fullPage: true });
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  };
  const saved = () => readProjects(registry).projects[0];
  const edit = (change) => updateProjects(registry, (db) => change(db.projects[0], db));
  const open = () => page.goto(url.origin + '/traceability?view=matrix' + url.hash);
  const item = (number) =>
    page
      .locator('.requirement-item')
      .filter({ has: page.locator('summary strong', { hasText: new RegExp('^' + number + '$') }) });
  return { ...made, app, page, url, errors, told, both, saved, edit, open, item };
}

test('要件ごとの状態を1行で示し、キーボードだけで手作りのタスクを結び付けて取り消せる', async (t) => {
  const { page, errors, told, both, saved, edit, open, item, tasks } = await prepare(t, (app) => {
    const spec = app.write(fiveRows);
    app.write('- 知らせる\n', '通知の仕様');
    app.confirm(spec);
    const task = app.taskOf('検索');
    task.status = 'done';
    const change = app.change(task);
    app.test(change, app.design([spec]));
    app.review(change.id);
    const { tasks } = app.handmade([spec], ['貸出画面を作る', '帳票を作る']);
    app.change(tasks[0]);
    return { tasks };
  });
  await open();
  const toggle = page.getByRole('button', { name: /^要件 5件/ });
  await toggle.waitFor();
  // 確定していない仕様書には、何も足さない。
  assert.equal(await page.locator('.requirement-open').count(), 1);
  await toggle.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  const cells = (number) => item(number).locator('summary .requirement-state').allTextContents();
  // 設計を除く、タスクから先の状態。本文に番号のない設計書だけでは「設計あり」と示さない。
  const states = async (number) => {
    const [design, ...rest] = await cells(number);
    assert.equal(design, '設計 なし');
    return rest;
  };
  assert.deepEqual(await states('R-2'), ['タスク 確認済み', '実装 反映済み', 'レビュー 合格', 'テスト 合格']);
  for (const number of ['R-1', 'R-3', 'R-4', 'R-5'])
    assert.deepEqual(await states(number), [
      'タスク 不足未完了',
      '実装 未実施',
      'レビュー 未実施',
      'テスト 未実施',
    ]);
  await both('requirements');

  await page.getByLabel('要件の表示').selectOption({ label: '不足あり' });
  assert.equal(await page.locator('.requirement-item').count(), 5);
  const summary = item('R-1').locator(':scope > summary');
  await summary.press('Enter');
  const choices = item('R-1').locator('.requirement-choices > summary');
  await choices.press('Enter');
  await item('R-1').getByLabel('タスクの検索').fill('貸出画面');
  await both('choices');
  await page.setViewportSize({ width: 360, height: 800 });
  await item('R-1').getByRole('button', { name: '結び付ける：貸出画面を作る' }).press('Enter');
  await told('タスクを結び付けました');
  assert.deepEqual((await states('R-1'))[1], '実装 部分');
  assert.deepEqual((await states('R-3'))[1], '実装 未実施');
  assert.deepEqual(
    saved().requirementLinks.map(({ targetId, status, history }) => [
      targetId,
      status,
      history[0].name,
    ]),
    [[tasks[0].id, 'linked', '田中']],
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await both('linked');
  await item('R-1').getByRole('button', { name: /^人の判断を取り消す/ }).press('Enter');
  await told('人の判断を取り消しました');
  assert.equal((await states('R-1'))[1], '実装 未実施');

  // 別の画面で先に変わったら保存せず、検索の文字を残して読み込み直せる。
  await choices.press('Enter').catch(() => {});
  if (!(await item('R-1').getByLabel('タスクの検索').isVisible())) await choices.press('Enter');
  assert.equal(await item('R-1').getByLabel('タスクの検索').inputValue(), '貸出画面');
  edit((project) => {
    project.tasks.find(({ id }) => id === tasks[0].id).title = '貸出画面を直す';
  });
  await item('R-1').getByRole('button', { name: /^結び付ける：/ }).press('Enter');
  await told('保存していません');
  assert.equal(saved().requirementLinks[0].status, 'cleared');
  await both('conflict');
  await item('R-1').getByRole('button', { name: '要件の状態を読み込み直す' }).press('Enter');
  await told('最新の内容にしました');
  assert.equal(await item('R-1').getByLabel('タスクの検索').inputValue(), '貸出画面');
  await item('R-1').getByRole('button', { name: '結び付ける：貸出画面を直す' }).press('Enter');
  await told('タスクを結び付けました');
  assert.deepEqual(errors, []);
});

test('文が変わった要件は合格と示さず、確かめた結果が届かなくても二重に残さない', async (t) => {
  const { page, url, errors, told, both, saved, open, item } = await prepare(t, (app) => {
    const spec = app.write(fiveRows);
    app.confirm(spec);
    const task = app.taskOf('14日');
    task.status = 'done';
    app.review(app.change(task).id);
    app.rewrite(spec, fiveRows.replace('14日', '7日'));
  });
  await open();
  await page.getByRole('button', { name: /^要件 5件/ }).press('Enter');
  const states = () => item('R-3').locator('summary .requirement-state').allTextContents();
  assert.deepEqual(await states(), [
    '設計 なし',
    'タスク 要再確認',
    '実装 要再確認',
    'レビュー 要再確認',
    'テスト 要再確認',
  ]);
  await both('changed');
  // 同じ画面の「要件の一覧」で引き継いで戻ると、読み直した状態になる。
  await page.goto(url.origin + '/traceability?view=requirements' + url.hash);
  await page.getByLabel('R-3の引き継ぎ先').selectOption({ label: '返却期限は7日とする（5行）' });
  await page.getByRole('button', { name: /引き継ぐ/ }).press('Enter');
  await page.getByText('R-3を、選んだ文で確定しました').waitFor();
  await open();
  await page.getByRole('button', { name: /^要件 5件/ }).press('Enter');
  await item('R-3').locator(':scope > summary').press('Enter');
  await item('R-3').getByText('前の文から作ったタスクです').waitFor();
  assert.equal((await states())[2], '実装 未実施');
  await both('unsure');

  // サーバーには届いたが、応答だけが失われた場合。
  await page.route('**/api/traceability/requirements', async (route) => {
    await route.fetch();
    await route.abort();
  });
  const decide = item('R-3').getByRole('button', { name: /^この要件のタスクとして結び付ける/ });
  await decide.press('Enter');
  await told('結果を確認できません');
  await page.unroute('**/api/traceability/requirements');
  // 読み込み直さずに押しても、二重に残さない。
  await decide.press('Enter');
  await told('保存していません');
  assert.equal(saved().requirementLinks[0].history.length, 1);
  await item('R-3').getByRole('button', { name: '要件の状態を読み込み直す' }).press('Enter');
  await told('最新の内容にしました');
  await item('R-3').getByText('人が結び付け', { exact: true }).waitFor();
  assert.equal((await states())[2], '実装 部分');
  assert.equal(saved().requirementLinks.length, 1);
  assert.deepEqual(errors, []);
});

test('共通の確認による失敗を見分け、見ている間に取り下げた要件があっても続けて使える', async (t) => {
  const { page, errors, told, both, open, item } = await prepare(t, (app) => {
    const spec = app.write(fiveRows);
    app.confirm(spec);
    app.review(app.change(app.taskOf('登録')).id, 'fail');
    app.review(spec.id, 'fail');
  });
  await open();
  await page.getByText('仕様書 1 / 1件', { exact: false }).waitFor();
  await page.getByRole('button', { name: /^要件 5件/ }).press('Enter');
  const review = (number) =>
    item(number).locator('summary .requirement-state').nth(3).textContent();
  assert.equal(await review('R-1'), 'レビュー 失敗');
  assert.equal(await review('R-2'), 'レビュー 失敗仕様書の確認による');
  await both('shared');
  // 表示を変えずに、別の画面で取り下げた状態にする。
  await page.evaluate(async () => {
    const { api } = await import('/static/api/client.js');
    const projectId = globalThis.document.getElementById('app-nav').dataset.activeProjectId;
    const now = await api('/api/requirements?' + new URLSearchParams({ projectId }));
    await api('/api/requirements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId,
        specId: now.specId,
        shown: now.shown,
        action: 'withdraw',
        id: now.confirmed.find(({ number }) => number === 'R-2').id,
      }),
    });
  });
  await item('R-2').locator(':scope > summary').press('Enter');
  await item('R-2').getByRole('button', { name: '要件の状態を読み込み直す' }).press('Enter');
  await told('R-2は、確定した要件の一覧からなくなりました');
  assert.equal(await page.locator('.requirement-item').count(), 4);
  await both('withdrawn');
  await item('R-3').locator(':scope > summary').press('Enter');
  await item('R-3').getByText('この要件のタスク').waitFor();
  assert.deepEqual(errors, []);
});
