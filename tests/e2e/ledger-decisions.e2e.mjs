import { browserTest as test } from '../helpers/browser-test.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { reviewWorkspace, reviewPage } from '../helpers/review-browser.mjs';
import { readProjects, updateProjects } from '../../app/storage/projects.mjs';

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

for (const width of [1280, 360])
  test(
    '幅' + width + 'で決定と目的・範囲を残し、変えた後も前の内容と案件の区別が分かる',
    async (t) => {
      const { aux, repo, registry, launch } = reviewWorkspace(t);
      const { url, request } = await launch();
      const post = async (path, data) => {
        const response = await request('/api/' + path, data);
        const body = await response.json();
        assert.equal(response.status, 200, body.error);
        return body;
      };
      const second = join(aux, '別の案件');
      mkdirSync(second);
      const add = (directory, name) => post('projects', { action: 'create', directory, name });
      const other = (await add(second, '別の案件')).activeProjectId;
      const projectId = (await add(repo, '合成案件')).activeProjectId;
      const ledger = (body) => post('ledger', { projectId, ...body });
      const spec = await post('design', {
        ...{ projectId, action: 'create', type: 'SPEC', title: '備品貸出の仕様', sourceIds: [] },
        content: '返却期限は7日とする。',
      });
      const wanted = (
        await ledger({
          ...{ action: 'createRequest', key: randomUUID(), title: '期限を延ばす' },
          ...{ content: '14日にする', specIds: [] },
        })
      ).done;
      const project = () => readProjects(registry).projects.find((row) => row.id === projectId);

      const page = await reviewPage(t, { viewport: { width, height: 800 }, bypassCSP: true });
      page.setDefaultTimeout(10000);
      const problems = [];
      page.on('pageerror', (error) => problems.push(String(error)));
      page.on('console', (message) => {
        // 表示後に変わった場面の409と、応答を届けない場面は、ブラウザーが通信の失敗として記録する。
        if (message.type() === 'error' && !/status of 409|ERR_FAILED/.test(message.text()))
          problems.push(message.text());
      });
      const shot = (name) =>
        process.env.SCREENSHOT_DIR &&
        page.screenshot({ path: join(process.env.SCREENSHOT_DIR, name + '-' + width + '.png') });
      // 結果が、スクロールしなくても見え、横にはみ出さない。
      const visible = async (locator) => {
        await locator.waitFor();
        const shown = await locator.evaluate((node) => {
          const box = node.getBoundingClientRect();
          const { scrollWidth, clientWidth } = globalThis.document.documentElement;
          return box.top >= 0 && box.bottom <= globalThis.innerHeight && scrollWidth <= clientWidth;
        });
        assert.ok(shown);
      };
      const audit = async () => {
        await page.addScriptTag({ content: axe });
        const found = await page.evaluate(async () =>
          (await globalThis.axe.run('main')).violations.map((row) => row.id),
        );
        assert.deepEqual(found, []);
      };
      const tab = (name) =>
        page.locator('.screen-links').getByRole('link', { name, exact: true }).press('Enter');
      const decisions = page.locator('#decisions');
      const outline = page.locator('#outline');
      const entry = (id) => decisions.locator('[data-decision="' + id + '"]');
      const press = (name, area) =>
        area.getByRole('button', { name, exact: true }).first().press('Enter');
      const field = (name, area = decisions) => area.locator('[name="' + name + '"]');

      // 引数を省略した画面には、変更要求だけを出す。
      await page.goto(url.origin + '/ledger' + url.hash);
      await page.locator('#change-requests [data-request]').first().waitFor();
      assert.deepEqual([await decisions.isVisible(), await outline.isVisible()], [false, false]);

      // はじめから欄が開いていて、決めたこと・記録の2回で残せる。空でも不足とは示さない。
      await tab('決定事項');
      await field('content').waitFor();
      assert.doesNotMatch(await page.locator('main').innerText(), /不足/);
      await shot('decisions-empty');
      await audit();
      await field('content').fill('紙の台帳をやめ、画面だけで記録する。');
      await field('reason').fill('二重の記入で抜けが出たため。目印の値');
      await field('options').fill('紙も残す案は、手間が減らないため選ばない。');
      await decisions.getByRole('checkbox', { name: '仕様書「備品貸出の仕様」' }).press('Space');
      await decisions.getByRole('checkbox', { name: /変更要求 CR-1/ }).press('Space');
      // タブを行き来しても書きかけは消えない。
      await tab('目的・範囲');
      await field('purpose', outline).waitFor();
      await shot('outline-empty');
      await audit();
      await tab('決定事項');
      assert.match(await field('content').inputValue(), /紙の台帳/);
      // 保存の応答が届かなくても、読み込み直すと記録済みと分かり、二重に残さない。
      await page.route('**/api/ledger', async (route) => {
        await route.fetch();
        await route.abort();
      });
      await press('記録', decisions);
      await visible(decisions.getByText(/結果を確認できません。入力は残しています/));
      await shot('decisions-unknown');
      await page.unroute('**/api/ledger');
      await press('最新の内容を読み込む', decisions);
      await visible(decisions.getByText('D-1 として記録されていました。'));
      assert.equal(project().decisions.length, 1);
      const [first] = project().decisions;
      await shot('decisions-created');
      await audit();

      // 変えると前の決定が残る。別の画面が先に変えていれば、入力を残して止まる。
      await press('D-1 を変える', entry(first.id));
      await field('content').fill('紙の台帳は3か月だけ残す。');
      await field('reason').fill('慣れるまでの控えが要るため。');
      await shot('decisions-replace');
      await audit();
      await press('新しい決定として記録', entry(first.id));
      await visible(decisions.getByText(/D-2 として記録しました。D-1 は置き換え済み/));
      await shot('decisions-replaced');
      const [, next] = project().decisions;
      assert.deepEqual([next.replaces, project().decisions[0]], [first.id, first]);
      await press('D-1 を見る', entry(next.id));
      await visible(entry(first.id).locator('summary').first());
      await entry(first.id).getByText('D-2 に置き換わりました。').waitFor();

      // 誤って書いた値を消す。結果は操作した場所に出る。
      await press('D-1 の文を消す', entry(first.id));
      await visible(entry(first.id).getByText(/元に戻せません/));
      await shot('decisions-erase');
      await press('文を消す', entry(first.id));
      await visible(decisions.getByText(/D-1 の文を消しました/));
      await shot('decisions-erased');
      await audit();
      assert.doesNotMatch(JSON.stringify(project()), /目印の値/);

      await press('D-2 を変える', entry(next.id));
      await field('content').fill('自分の案');
      const { decisions: rows } = await (
        await request('/api/ledger?view=decisions&projectId=' + projectId)
      ).json();
      const { revision } = rows.find((row) => row.id === next.id);
      await ledger({
        ...{
          action: 'addDecision',
          key: randomUUID(),
          date: '2027-01-03',
          content: '別の画面の案',
        },
        ...{ replaces: next.id, revision },
      });
      await press('新しい決定として記録', entry(next.id));
      await visible(decisions.getByText(/保存していません。.*D-3 に置き換わっています/));
      await press('最新の内容を読み込む', entry(next.id));
      await visible(decisions.getByText('最新の内容にしました。入力は残しています。'));
      assert.equal(await field('content').inputValue(), '自分の案');
      await shot('decisions-conflict');
      await press('やめる', entry(next.id));

      // 資料が変わるか削除されても決定は残る。変更要求へは同じ画面の中で移る。
      await post('design', { projectId, action: 'update', id: spec.id, content: '14日とする。' });
      await press('一覧を読み込み直す', decisions);
      await entry(next.id).getByText('決定を記録した後に、本文が変わりました。').waitFor();
      updateProjects(registry, (db) => {
        const row = db.projects.find((item) => item.id === projectId);
        for (const key of ['plans', 'tasks', 'links', 'documents', 'records']) row[key] = [];
      });
      await press('一覧を読み込み直す', decisions);
      await entry(next.id).getByText('削除済み').waitFor();
      await entry(next.id).getByText('削除済み').scrollIntoViewIfNeeded();
      await shot('decisions-links');
      await audit();
      await entry(next.id)
        .getByRole('link', { name: /変更要求 CR-1/ })
        .press('Enter');
      await visible(page.locator('[data-request="' + wanted + '"] > summary:focus'));

      // 目的・範囲は1欄だけでも残せ、変えると前の文と日時・名前が残る。
      await tab('目的・範囲');
      await field('purpose', outline).fill('備品の貸出にかかる手間を減らす。');
      await press('保存', outline);
      await visible(outline.getByText('保存しました。'));
      await shot('outline-saved');
      await press('直す', outline);
      await field('purpose', outline).fill('貸出と返却の手間を減らす。');
      const now = await (await request('/api/ledger?view=outline&projectId=' + projectId)).json();
      await ledger({
        ...{ action: 'saveOutline', revision: now.revision, ...now.values },
        scope: '別の画面の範囲',
      });
      await press('保存', outline);
      await visible(outline.getByText(/保存していません。.*目的・範囲の記録が変わりました/));
      await shot('outline-conflict');
      await press('最新の内容を読み込む', outline);
      await visible(outline.getByText('最新の内容にしました。入力は残しています。'));
      assert.deepEqual(
        [await field('purpose', outline).inputValue(), await field('scope', outline).inputValue()],
        ['貸出と返却の手間を減らす。', '別の画面の範囲'],
      );
      await press('保存', outline);
      await visible(outline.getByText(/保存しました。変えた欄の前の文を/));
      await outline.locator('summary', { hasText: 'これまでの変更' }).press('Enter');
      await outline.getByText('備品の貸出にかかる手間を減らす。').waitFor();
      await shot('outline-changes');
      await audit();
      await outline.getByRole('button', { name: /^この記録の文を消す/ }).press('Enter');
      await press('文を消す', outline);
      await visible(outline.getByText(/^前の文を消しました。/));
      await shot('outline-erased');
      assert.doesNotMatch(JSON.stringify(project().outline), /備品の貸出/);

      // 案件を切り替えると、内容も切り替わる。
      for (const [id, seen] of [
        [other, 0],
        [projectId, 3],
      ]) {
        await tab('決定事項');
        await page.locator('#app-project').selectOption(id);
        await decisions.getByText('決定の一覧' + seen + '件').waitFor();
        assert.equal(await decisions.locator('[data-decision]').count(), seen);
        await tab('目的・範囲');
        if (seen) await outline.getByText('貸出と返却の手間を減らす。').waitFor();
        else assert.equal(await field('purpose', outline).inputValue(), '');
      }
      assert.deepEqual(problems, []);
    },
  );

for (const width of [1280, 360])
  test('幅' + width + 'で、変える途中に決定の文を消しても、入力を黙って失わない', async (t) => {
    const { repo, launch } = reviewWorkspace(t);
    const { url, request } = await launch();
    const post = async (path, data) => {
      const response = await request('/api/' + path, data);
      const body = await response.json();
      assert.equal(response.status, 200, body.error);
      return body;
    };
    const { activeProjectId: projectId } = await post('projects', {
      ...{ action: 'create', directory: repo, name: '合成案件' },
    });
    const { decisions } = await post('ledger', {
      ...{ projectId, action: 'addDecision', key: randomUUID(), date: '2027-01-03' },
      ...{ content: '決定 目印の値', reason: '残したい理由', options: '残したい案' },
    });
    const page = await reviewPage(t, { viewport: { width, height: 800 }, bypassCSP: true });
    page.setDefaultTimeout(10000);
    const shot = (name) =>
      process.env.SCREENSHOT_DIR &&
      page.screenshot({ path: join(process.env.SCREENSHOT_DIR, name + '-' + width + '.png') });
    const press = (name) => page.getByRole('button', { name, exact: true }).press('Enter');
    const field = (name) => page.locator('#decisions [name="' + name + '"]');
    const notice = page.locator('#decisions [data-notice]');
    await page.goto(url.origin + '/ledger?view=decisions' + url.hash);
    await page.locator('#decisions .ledger-entry > summary').press('Enter');
    await press('D-1 を変える');
    await field('content').fill('決定');
    assert.equal(await page.getByRole('button', { name: 'D-1 の文を消す' }).count(), 0);
    const guide = page.getByText(/D-1 の文を消すときは、先に記録するか/);
    await guide.scrollIntoViewIfNeeded();
    await shot('decisions-editing');

    // 別の画面で文が消されたら、空になった欄を示し、消された値を戻さない。
    const [{ id, revision }] = decisions;
    await post('ledger', { projectId, action: 'eraseDecision', id, revision, approved: true });
    await press('新しい決定として記録');
    await page.getByText(/保存していません。.*「最新の内容を読み込む」を押して/).waitFor();
    await press('最新の内容を読み込む');
    await notice.getByText(/D-1 の文が消されました。.*「理由」「ほかの案」は空に/).waitFor();
    const seen = await notice.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const { scrollWidth, clientWidth } = globalThis.document.documentElement;
      return box.top >= 0 && box.bottom <= globalThis.innerHeight && scrollWidth <= clientWidth;
    });
    assert.ok(seen);
    await shot('decisions-erased-elsewhere');
    assert.deepEqual(
      [await field('content').inputValue(), await field('reason').inputValue()],
      ['決定', ''],
    );
    assert.doesNotMatch(await page.locator('#decisions').innerText(), /目印の値|残したい/);
    await page.addScriptTag({ content: axe });
    const found = await page.evaluate(async () =>
      (await globalThis.axe.run('main')).violations.map((row) => row.id),
    );
    assert.deepEqual(found, []);
    await field('reason').fill('書き直した理由');
    await press('新しい決定として記録');
    await notice
      .getByText(/^D-2 として記録しました。D-1 は置き換え済みとして残しています。$/)
      .waitFor();
  });
