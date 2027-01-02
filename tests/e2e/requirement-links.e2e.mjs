import { browserTest as test } from '../helpers/browser-test.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readProjects, updateProjects } from '../../app/storage/projects.mjs';
import { fiveRows, requirementCase } from '../helpers/requirement-trace.mjs';
import { reviewPage, reviewWorkspace } from '../helpers/review-browser.mjs';

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const shots = process.env.SCREENSHOT_DIR;
const save = '要件の選択を保存';

for (const width of [1280, 360])
  test('幅' + width + 'で設計書の要件をキーボードで選び、工程確認と基準の版まで確かめる', async (t) => {
    const { repo, registry, launch } = reviewWorkspace(t);
    const project = { id: 'PROJECT-a', name: '合成案件', directory: repo, records: [], links: [] };
    const app = requirementCase(project);
    const spec = app.write(fiveRows);
    app.confirm(spec);
    const body = '検索の画面は R-2 を満たす。R-12 は決めていない。\n\nR-4 の貸出停止は別途まとめる。';
    const design = app.design([spec], body);
    updateProjects(registry, (db) => {
      Object.assign(db, { activeProjectId: project.id, displayName: '田中' });
      db.projects.push(project);
    });
    const { url } = await launch();
    const page = await reviewPage(t, { viewport: { width, height: 800 }, bypassCSP: true });
    page.setDefaultTimeout(Number(process.env.STEP_TIMEOUT) || 10000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (message) => {
      if (message.type() === 'error' && !/409|ERR_FAILED/.test(message.text()))
        errors.push(message.text());
    });
    const shot = async (name) => {
      const wide = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      assert.equal(wide, false, name);
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: join(shots, name + '-' + width + '.png'), fullPage: true });
    };
    const audit = async (selector) => {
      await page.addScriptTag({ content: axe });
      const found = await page.evaluate(
        async (area) => (await globalThis.axe.run(area)).violations.map((row) => row.id),
        selector,
      );
          assert.deepEqual(found, []);
    };
    const panel = page.locator('#requirement-links');
    const result = panel.locator('.requirement-result');
    // 結果は、スクロールしなくても見える場所に出る。
    const told = async (text) => {
      await result.filter({ hasText: text }).waitFor();
      const shown = await result.evaluate((node) => {
        const { top, bottom } = node.getBoundingClientRect();
        return top >= 0 && bottom <= globalThis.innerHeight;
      });
      assert.ok(shown, text);
    };
    const press = (name) => panel.getByRole('button', { name, exact: true }).press('Enter');
    const row = (number) =>
      panel.locator('li').filter({ has: page.locator('strong', { hasText: new RegExp('^' + number + '$') }) });
    const open = (path) => page.goto(url.origin + path + url.hash);
    const now = () => readProjects(registry).projects[0];
    const edit = (content) =>
      updateProjects(registry, (db) => {
        const other = requirementCase(db.projects[0]);
        other.save({ action: 'update', id: design.id, content });
      });

    // 5要件のうち、1件だけを確かに設計している。
    await open('/tasks?view=list');
    await page.locator('#check-phase').click();
    const gate = page.locator('#phase-results');
    await gate.getByText('要件 5件中、設計なし 3件、要再確認 1件').waitFor({ state: 'attached' });

    await open('/design?view=documents&document=' + design.id);
    const summary = panel.locator('summary').first();
    await summary.getByText('1 / 5件').waitFor();
    await shot('closed');
    await summary.press('Enter');
    await row('R-2').getByText('本文の1行に番号があるため、自動で選びました。').waitFor();
    assert.equal(await row('R-2').getByRole('checkbox').isChecked(), true);
    await shot('opened');
    await audit('#requirement-links');

    await row('R-4').getByRole('combobox').selectOption({ label: '扱わない' });
    await row('R-1').getByRole('checkbox').press('Space');
    await summary.getByText('保存していない選択 2件').waitFor();
    // 書きかけの本文は、要件の保存と、別の画面の変更の後も残る。
    await page.locator('#title').fill('貸出の設計（書きかけ）');
    edit(body + '\n\n別の画面の追記。');
    await press(save);
    await told('別の画面で設計書、要件、対応のどれかが変わりました');
    assert.equal(now().requirementLinks, undefined);
    await shot('conflict');
    await press('選択を残して最新を読み込む');
    await told('最新の資料を読み込みました。変えた欄の入力は残しています。');
    assert.match(await page.locator('#content').inputValue(), /別の画面の追記/);
    assert.equal(await page.locator('#title').inputValue(), '貸出の設計（書きかけ）');
    assert.equal(await row('R-1').getByRole('checkbox').isChecked(), true);

    // サーバーには届いたが、応答だけが失われた場合。
    await page.route('**/api/requirements/designs', async (route) => {
      await route.fetch();
      await route.abort();
    });
    await press(save);
    await told('保存できたかを確認できません。選択は残しています。');
    await page.unroute('**/api/requirements/designs');
    await shot('unsettled');
    await press('保存されたかを確かめる');
    await told('要件の選択は保存されていました。');
    await summary.getByText('2 / 5件').waitFor();
    assert.deepEqual(
      now()
        .requirementLinks.map(({ status, history }) => [status, history.length, history[0].name].join(' '))
        .sort(),
      ['excluded 1 田中', 'linked 1 田中'],
    );
    await row('R-5').getByRole('checkbox').press('Space');
    await press(save);
    await told('この設計書で扱う要件は3件です。');
    await shot('saved');
    await audit('#requirement-links');
    assert.equal(await page.locator('#title').inputValue(), '貸出の設計（書きかけ）');

    // 対応表と、残した基準の版で、同じ対応を確かめられる。
    page.on('dialog', (dialog) => dialog.accept());
    await open('/traceability?view=matrix');
    await page.getByRole('button', { name: /^要件 5件/ }).press('Enter');
    const item = page.locator('.requirement-item').first();
    await item.locator(':scope > summary').press('Enter');
    await item.getByRole('link', { name: '貸出の設計' }).first().waitFor();
    assert.match(await item.locator('.requirement-state').first().textContent(), /設計 あり/);
    await shot('matrix');
    await audit('.requirement-panel');
    await open('/design?view=baselines');
    const baselines = page.locator('#baselines');
    await baselines.getByRole('button', { name: '＋ 今の資料で基準の版を作る' }).press('Enter');
    await baselines.getByText('確定した要件の一覧（番号・文・対応する設計書）').waitFor();
    await baselines.getByRole('button', { name: '固定する', exact: true }).press('Enter');
    await baselines.getByText('今の資料を固定しました').waitFor();
    edit('R-2 だけの画面');
    updateProjects(registry, (db) => {
      const other = requirementCase(db.projects[0]);
      const text = fiveRows.replace('14日', '7日');
      other.rewrite(db.projects[0].documents.find(({ id }) => id === spec.id), text);
    });
    await page.reload();
    await baselines.getByRole('button', { name: '要件の一覧の差を見る' }).press('Enter');
    await baselines.locator('.revision-lines').getByText('R-3　確定（文の確認が必要）').waitFor();
    await shot('baseline');
    assert.deepEqual(errors, []);
  });
