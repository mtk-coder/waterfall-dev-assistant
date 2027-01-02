import { browserTest as test } from '../helpers/browser-test.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { reviewWorkspace, reviewPage } from '../helpers/review-browser.mjs';
import { readProjects } from '../../app/storage/projects.mjs';

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

for (const width of [1280, 360])
  test('幅' + width + 'で変更要求を登録して採否を決め、直した版と影響までたどる', async (t) => {
    const { repo, registry, launch } = reviewWorkspace(t);
    const { url, request } = await launch();
    const post = async (path, data) => {
      const response = await request('/api/' + path, data);
      const body = await response.json();
      assert.equal(response.status, 200, body.error);
      return body;
    };
    const { activeProjectId: projectId } = await post('projects', {
      action: 'create',
      directory: repo,
      name: '合成案件',
    });
    const save = (body) => post('design', { projectId, ...body });
    const spec = await save({
      ...{ action: 'create', type: 'SPEC', title: '備品貸出の仕様', sourceIds: [] },
      content: '返却期限は7日とする。\n氏名を必須にする。',
    });
    const screen = await save({
      ...{ action: 'create', type: 'DESIGN', title: '貸出画面', sourceIds: [spec.id] },
      content: '返却期限は7日とする。',
    });
    const { materials } = await (await request('/api/baselines?projectId=' + projectId)).json();
    await post('baselines', {
      ...{ projectId, action: 'create', revision: materials.revision },
      ...{ ids: [spec.id], title: '初回の合意' },
    });
    const project = () => readProjects(registry).projects[0];
    const rows = () => project().changeRequests ?? [];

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
    const audit = async (selector) => {
      await page.addScriptTag({ content: axe });
      const found = await page.evaluate(
        async (area) => (await globalThis.axe.run(area)).violations.map((row) => row.id),
        selector,
      );
      assert.deepEqual(found, []);
    };
    const area = page.locator('#change-requests');
    const press = (name, within = area) =>
      within.getByRole('button', { name, exact: true }).press('Enter');
    const field = (name) => area.locator('[name="' + name + '"]');

    // 1件もなければ登録の欄が開いていて、題名・依頼内容・登録の3回で残せる。
    await page.goto(url.origin + '/ledger' + url.hash);
    await field('title').waitFor();
    await shot('ledger-empty');
    await audit('main');
    await field('title').fill('返却期限を14日に延ばす');
    await field('content').fill('長期の現場で7日では返せない。');
    await area.getByRole('checkbox', { name: '備品貸出の仕様' }).press('Space');
    await press('登録');
    await visible(area.getByText('CR-1 として登録しました。採否を選べます。'));
    await area.getByText(/設計 1件・変更案 0件・テスト 0件/).waitFor();
    await shot('ledger-created');
    await audit('main');

    // 保存の応答が届かなくても、読み込み直すと保存済みと分かり、二重に登録しない。
    await press('＋ 変更要求を登録');
    await field('title').fill('延滞の通知を足す');
    await field('content').fill('期限の翌日に知らせる。');
    await page.route('**/api/ledger', async (route) => {
      await route.fetch();
      await route.abort();
    });
    await press('登録');
    await visible(area.getByText(/結果を確認できません。入力は残しています/));
    await shot('ledger-unknown');
    assert.equal(await field('title').inputValue(), '延滞の通知を足す');
    await page.unroute('**/api/ledger');
    await press('一覧を読み込み直す');
    await visible(area.getByText('CR-2 として登録されていました。'));
    assert.equal(rows().length, 2);
    const [first, second] = rows();
    const entry = (id) => area.locator('[data-request="' + id + '"]');

    // 不採用は理由がないと記録しない。
    await press('CR-2 を不採用', entry(second.id));
    await press('不採用として記録', entry(second.id));
    await visible(area.getByText('不採用の理由を入力してください。'));
    await field('decision-reason').fill('次の版で考える');
    await press('不採用として記録', entry(second.id));
    await visible(area.getByText('CR-2 を不採用として記録しました。'));
    await shot('ledger-rejected');

    // 別の画面が先に直した変更要求は上書きせず、変えた欄だけを残す。
    await press('CR-1 を直す', entry(first.id));
    await field('impact').fill('貸出画面と通知を見直す');
    await field('title').fill('返却期限を延ばす');
    const view = await (await request('/api/ledger?projectId=' + projectId)).json();
    const { revision } = view.requests.find((row) => row.id === first.id);
    const { title, content, reason, impact } = first;
    await post('ledger', {
      ...{ projectId, action: 'updateRequest', id: first.id, revision },
      ...{ title: title + '（別画面）', content: content + '別画面の補足。', reason, impact },
      specIds: [spec.id],
    });
    await press('保存', entry(first.id));
    await visible(area.getByText(/^保存していません。/));
    await shot('ledger-conflict');
    await press('一覧を読み込み直す', entry(first.id));
    await visible(area.getByText(/別の画面と食い違う欄の今の値を、入力欄の下に示しています/));
    assert.equal(await field('title').inputValue(), '返却期限を延ばす');
    assert.equal(await field('impact').inputValue(), '貸出画面と通知を見直す');
    assert.match(await field('content').inputValue(), /別画面の補足/);
    await entry(first.id).getByText('返却期限を14日に延ばす（別画面）').last().waitFor();
    await shot('ledger-reloaded');
    await audit('main');
    await press('保存', entry(first.id));
    await visible(area.getByText('CR-1 を保存しました。'));

    await press('CR-1 を採用', entry(first.id));
    await shot('ledger-adopt');
    await press('採用として記録', entry(first.id));
    await visible(area.getByText('CR-1 を採用として記録しました。'));
    await shot('ledger-adopted');
    await audit('main');

    // 採用から仕様書へ移ると、変更要求が選ばれている。
    await entry(first.id)
      .getByRole('link', { name: '「備品貸出の仕様」の仕様書を開いて直す' })
      .press('Enter');
    await page.waitForURL(/\/design\?/);
    const select = page.locator('#request');
    await select.waitFor();
    assert.equal(await select.inputValue(), first.id);
    const text = page.locator('#content');
    await text.fill('返却期限は14日とする。\n氏名を必須にする。');
    await select.scrollIntoViewIfNeeded();
    await shot('design-request');
    await audit('#change-request');

    // 別の画面で仕様が変わっていれば保存せず、入力を残して最新を読み込める。
    const other = '返却期限は7日とする。\n氏名と所属を必須にする。';
    await save({ action: 'update', id: spec.id, content: other });
    await page.locator('#save').press('Enter');
    await visible(page.getByText(/別の画面でこの仕様書が変わりました/));
    await shot('design-conflict');
    assert.equal(project().documents.find((doc) => doc.id === spec.id).content, other);
    assert.deepEqual(rows()[0].edits, []);
    await page.getByRole('button', { name: '入力を残して最新の仕様書を読み込む' }).press('Enter');
    await visible(page.getByText(/最新の仕様書を読み込みました。変えた欄の入力は残しています/));
    assert.match(await text.inputValue(), /14日[^]*氏名を必須/);
    assert.equal(await select.inputValue(), first.id);
    await text.fill('返却期限は14日とする。\n氏名と所属を必須にする。');
    await page.locator('#save').press('Enter');

    // 保存すると、直す前の版を比較元にして影響分析が開く。
    await page.getByText(/変更要求 CR-1 に、直す前と直した後の版を残しました/).waitFor();
    const change = page.locator('#spec-change');
    // 比較元の名前は、過去の版の一覧が届いてから版の番号に変わる。
    const compared = (name) =>
      change
        .locator('select')
        .first()
        .locator('option:checked', { hasText: name })
        .waitFor({ state: 'attached' });
    await compared(/第2版.*（直す前の版）/);
    await change.getByText('貸出画面').first().waitFor();
    await shot('design-saved');
    assert.equal(rows()[0].edits.length, 1);
    await audit('#spec-change');

    await page.getByRole('link', { name: '変更要求に戻る' }).press('Enter');
    await page.waitForURL(/\/ledger\?/);
    await visible(entry(first.id).locator('summary').first());
    await entry(first.id)
      .getByText(/直す前 第2版 → 直した後 第3版/)
      .waitFor();
    await entry(first.id)
      .getByText(/変更要求に残さずに変わった分があります/)
      .waitFor();
    await shot('ledger-edited');

    // 後からも、同じ比較元で影響を開ける。
    await entry(first.id)
      .getByRole('link', { name: '「備品貸出の仕様」の直す前の版からの影響を見る' })
      .press('Enter');
    await page.waitForURL(/base=/);
    await change.getByText('貸出画面').first().waitFor();
    await compared(/第2版.*（変更要求で直す前の版）/);
    // 見るだけでは、次の保存に結び付けない。比べる範囲も示す。
    assert.equal(await select.inputValue(), '');
    await change.getByText(/変更要求に残していない変更も含みます/).scrollIntoViewIfNeeded();
    await shot('design-impact');
    await audit('#spec-change');
    await page.goto(url.origin + '/ledger?view=requests&request=' + first.id + url.hash);

    // 間違えた採否は理由を書いて取り消し、前の記録を残す。
    await press('CR-1 を採否を取り消す', entry(first.id));
    await field('reopen-reason').fill('対象を見直す');
    await press('採否を取り消す', entry(first.id).locator('form'));
    await visible(area.getByText('CR-1 の採否を取り消し、未決に戻しました。'));
    await entry(first.id).locator('summary', { hasText: 'これまでの採否' }).press('Enter');
    await entry(first.id).getByText('理由　対象を見直す').waitFor();
    await shot('ledger-reopened');
    await audit('main');
    assert.deepEqual(
      rows()[0].history.map((row) => row.decision),
      ['adopted', 'reopened'],
    );

    await page.goto(url.origin + '/design?view=baselines' + url.hash);
    await page.locator('.baseline > summary').first().waitFor();
    const reasonLink = page.locator('.baseline').getByRole('link', { name: 'CR-1' });
    if (!(await reasonLink.isVisible()))
      await page.locator('.baseline > summary').first().press('Enter');
    await reasonLink.scrollIntoViewIfNeeded();
    await shot('baseline-reason');
    await audit('#baselines');
    assert.equal(project().documents.find((doc) => doc.id === screen.id).content, screen.content);
    assert.deepEqual(problems, []);
  });

for (const width of [1280, 360])
  test(
    '幅' + width + 'で、本文を消した後や応答が届かないときも、上書きも入力の消失もない',
    async (t) => {
      const { repo, registry, launch } = reviewWorkspace(t);
      const { url, request } = await launch();
      const post = async (path, data) => {
        const response = await request('/api/' + path, data);
        const body = await response.json();
        assert.equal(response.status, 200, body.error);
        return body;
      };
      const { activeProjectId: projectId } = await post('projects', {
        action: 'create',
        directory: repo,
        name: '合成案件',
      });
      const save = (body) => post('design', { projectId, ...body });
      const { id } = await save({ action: 'create', type: 'SPEC', title: '貸出', content: '一版' });
      await save({ action: 'update', id, content: '二版' });
      const ledger = (body) => post('ledger', { projectId, ...body });
      const made = await ledger({
        ...{ action: 'createRequest', key: randomUUID(), title: '期限', content: '依頼' },
        specIds: [id],
      });
      const [{ id: requestId, shown }] = made.requests;
      await ledger({ action: 'decideRequest', id: requestId, shown, decision: 'adopted' });
      const project = () => readProjects(registry).projects[0];
      const text = () => project().documents.find((doc) => doc.id === id).content;
      const page = await reviewPage(t, { viewport: { width, height: 800 }, bypassCSP: true });
      page.setDefaultTimeout(10000);
      const shot = (name) =>
        process.env.SCREENSHOT_DIR &&
        page.screenshot({ path: join(process.env.SCREENSHOT_DIR, name + '-' + width + '.png') });
      const visible = async (locator) => {
        await locator.waitFor();
        assert.ok(
          await locator.evaluate((node) => {
            const box = node.getBoundingClientRect();
            const { scrollWidth, clientWidth } = globalThis.document.documentElement;
            return (
              box.top >= 0 && box.bottom <= globalThis.innerHeight && scrollWidth <= clientWidth
            );
          }),
        );
      };
      const query = new URLSearchParams({
        view: 'documents',
        document: id,
        changeRequest: requestId,
      });
      await page.goto(url.origin + '/design?' + query + url.hash);
      const content = page.locator('#content');
      const select = page.locator('#request');
      await select.waitFor();
      const press = (name) => page.getByRole('button', { name, exact: true }).press('Enter');

      // 過去の版の本文を消した後も、別の画面の変更を見つけて止まる。
      await content.fill('自分の入力');
      await save({ action: 'update', id, content: '別の画面の三版' });
      const versions = page.locator('#versions');
      await versions.locator('summary').first().press('Enter');
      await press('第1版の本文を消す');
      await versions.getByRole('button', { name: '本文を消す', exact: true }).press('Enter');
      await versions.getByText(/第1版の本文を消しました/).waitFor();
      await page.locator('#save').press('Enter');
      await visible(page.getByText(/別の画面でこの仕様書が変わりました/));
      assert.deepEqual([text(), project().changeRequests[0].edits], ['別の画面の三版', []]);
      // 変更要求を選ばなくても、知らずに上書きしない。
      await select.selectOption('');
      await page.locator('#save').press('Enter');
      await visible(page.getByText(/別の画面でこの資料の本文が変わりました/));
      await shot('design-unlinked-conflict');
      assert.equal(text(), '別の画面の三版');
      await press('入力を残して最新の仕様書を読み込む');
      await visible(page.getByText(/最新の仕様書を読み込みました/));
      assert.equal(await content.inputValue(), '自分の入力');

      // 保存されなかった通信の失敗では、入力を残して送り直せる。
      await select.selectOption(requestId);
      const block = async (run) => {
        await page.route('**/api/design?*', async (route) => {
          if (route.request().method() !== 'POST') return route.continue();
          if (run) await route.fetch();
          await route.abort();
        });
        await page.locator('#save').press('Enter');
        await visible(page.getByText(/保存できたかを確認できません。入力は残しています/));
        await page.unroute('**/api/design?*');
        assert.equal(await content.inputValue(), '自分の入力');
      };
      await block(false);
      await shot('design-unknown');
      await press('保存されたかを確かめる');
      await visible(page.getByText(/保存されていませんでした。入力は残しています/));
      assert.deepEqual([text(), project().changeRequests[0].edits], ['別の画面の三版', []]);
      // 保存された後に応答だけが届かなければ、二重に残さず、保存済みと示す。
      await block(true);
      await press('保存されたかを確かめる');
      await visible(page.getByText(/^保存されていました。/));
      await shot('design-settled');
      await page.addScriptTag({ content: axe });
      const found = await page.evaluate(async () =>
        (await globalThis.axe.run('#status')).violations.map((row) => row.id),
      );
      assert.deepEqual(found, []);
      await page.locator('#save').press('Enter');
      await page.getByText(/^保存しました。/).waitFor();
      assert.equal(text(), '自分の入力');
      assert.equal(project().changeRequests[0].edits.length, 1);
      const { rows } = await (
        await request('/api/design?' + new URLSearchParams({ projectId, id, versions: 1 }))
      ).json();
      assert.equal(rows.length, 4);

      // 直すと前の依頼が残ることを知らせる。
      const view = await (await request('/api/ledger?projectId=' + projectId)).json();
      const { revision } = view.requests[0];
      await ledger({ action: 'reopenRequest', id: requestId, revision, reason: '直す' });
      await page.goto(url.origin + '/ledger?view=requests&request=' + requestId + url.hash);
      await page.getByRole('button', { name: 'CR-1 を直す' }).press('Enter');
      await page.locator('[name=content]').fill('直した依頼');
      await page.getByText(/保存すると、直す前の依頼の文が/).scrollIntoViewIfNeeded();
      await shot('ledger-copy-before');
      await page.locator('[name=title]').press('Enter');
      await visible(page.getByText(/CR-1 を保存しました。直す前の依頼の文を/));
      await shot('ledger-copy-after');
    },
  );
