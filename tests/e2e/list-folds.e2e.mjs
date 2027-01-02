import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { browserTest as test } from '../helpers/browser-test.mjs';
import { allLists } from '../helpers/all-lists.mjs';
import { reply } from '../helpers/ai-provider.mjs';
import { conflictProject, conflicted } from '../helpers/conflicts.mjs';
import { stopServer } from '../helpers/stop-server.mjs';
import { server } from '../../app/server/web.mjs';
import { reviewPage } from '../helpers/review-browser.mjs';
import { updateProjects } from '../../app/storage/projects.mjs';
import { route, screens } from '../../front/layouts/routes.js';

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

// 開閉を付けない一覧と理由。新しい一覧は、開閉を付けるか、ここに理由を書いて追加する。
const exemptions = {
  '.screen-links': '画面内の短いメニュー',
  '#profile-settings ul': '表示名の扱いを先に読んでもらう短い説明',
  '.task-tabs': '完了と未完了を切り替えるタブ',
  '#phase-results': '4つの工程の判定。中の根拠と履歴は1つずつ閉じられる',
  '.metrics': '件数だけを常に示す集計',
  '.stage-counts': '件数だけを常に示す集計',
  '.destinations': '固定の移動先を並べたメニュー',
  'header nav': '差分確認の各欄へ移る短いメニュー',
  '.actions, .row, .bar': '短いボタンとリンクの並び',
  '.branch-tree, .branch-tree *': '枝を1本ずつ開閉できるツリー',
  '.uml-columns': '入力欄とプレビューを並べた枠',
  '#branch-saved': 'Branch Tree に保存した枝の案内と操作',
  '#detail, #detail > .columns': '取得結果の枠。中の一覧は1つずつ閉じられる',
  '#approval *': '部分承認のブロックと承認ボタン',
  '.conflict-output': '矛盾の修正案の差分と承認。閉じて見落とさないよう常に示す',
  '.conflict-choose, .conflict-actions': '矛盾を選ぶ・案を作る・承認する短いボタンの並び',
};

const pick = (selector, value) => (page) => page.locator(selector).selectOption(value);
const click =
  (...selectors) =>
  async (page) => {
    for (const selector of selectors) await page.locator(selector).click();
  };
// 各画面の見出しに示す名前・件数と、途中で一覧を表示する操作。
const lists = {
  '/': ['未試験 2件', '試験結果の不一致 1件', '未着手・作業中・承認待ちの一覧', '承認待ち 2件'],
  '/consistency': [click('#extract', '#compare'), '比較の結果 1 件', '関連資料'],
  '/traceability': [
    '対応表 2 / 2件',
    click('#rows tr td button >> nth=0'),
    '対応の根拠',
    '対応を追加',
  ],
  '/traceability?view=matrix': ['対応表 2 / 2件'],
  '/traceability?view=requirements': ['候補 4件', '確定した要件 0件'],
  '/projects?view=manage': ['登録一覧 2件'],
  '/projects?view=materials': [
    '仕様書 作成済み 2 件',
    '設計書 作成済み 2 件',
    '観点表 作成済み 3 件',
    '規約 作成済み 2 件',
  ],
  '/projects?view=trace': ['資料・作業', '関連付け'],
  '/tasks?view=list': [
    click('#check-phase'),
    '未着手・作業中・承認待ちの一覧',
    '3. 観点表を確認 4件',
  ],
  // 枝の一覧は Git の読み取りを待って最後に描くため、表示を待ってから調べる。
  '/tasks?view=branches': [(page) => page.locator('.branch-tree .branch-name').nth(1).waitFor()],
  '/tasks?view=pause': ['確認済みの項目 2件', '残作業 2件'],
  '/design?view=documents': ['設計資料 4件', '原本の一覧 2件', '仕様変更の影響'],
  '/design?view=nonfunctional': ['分類ごとの条件 入力済み 0 / 6件'],
  '/design?view=baselines': [
    click('#baselines .primary'),
    '必要な資料 0件',
    '固定する資料 4 / 4件を選択',
  ],
  '/design?view=plans': ['実装計画 2件', '工程と依存関係 2工程'],
  ...Object.fromEntries(
    Object.keys(screens.get('/uml')).map((key) => [
      route('/uml', key),
      ['図の一覧 1件', '材料にする資料 4 / 4件を選択'],
    ]),
  ),
  '/inspection?view=tables': ['観点一覧 2件', '原本の一覧 2件'],
  '/inspection?view=history': [pick('#purpose', 'review'), '確認履歴 2件'],
  '/ai-rules.html?view=compose': [pick('#task', 'TASK-1'), '適用する規約', 'ファイルの候補'],
  '/ai-rules.html?view=history': [pick('#task', 'TASK-1'), '記録した指示 2件'],
  '/implementation-chat': ['会話履歴 2件', '一緒に送信する内容 1件'],
  '/implementation-chat?step=impact': ['分析する追跡ファイル 2 / 25件'],
  '/review?view=impact': [pick('#task', 'TASK-1'), '影響分析の結果'],
  '/review?view=cli': ['工程の一覧 2件'],
  '/review?view=git': [
    click('#show-staged'),
    '変更ファイル 2件',
    'ステージ済み 1件',
    '未ステージ 1件',
    '差分の内容',
  ],
  '/security?view=tables': ['確認項目（1件以上） 0 / 2件'],
  '/security?view=history': ['検査の記録 2件'],
  '/testing?step=test': [click('#preview'), '作成した候補'],
  '/testing?step=record': ['テストケース 3件'],
  '/testing?step=results': [
    'テストケース 3件',
    click('.case:has-text("二重送信") > summary'),
    '実行履歴 3件',
  ],
  '/settings?view=tools': ['Tool 一覧', '追加情報の一覧'],
  '/settings?view=storage': ['控えに入るもの・入らないもの', '控えから戻す手順'],
  '/knowledge?view=search': ['事例 2件'],
  '/ledger?view=requests': ['対象の仕様書（任意） 0 / 2件を選択', '変更要求の一覧 0件'],
  '/ledger?view=decisions': ['関係する資料・変更要求（任意） 0 / 4件を選択', '決定の一覧 0件'],
};

// 画面の HTML にはじめからある枠と入力欄は除き、表示時に増えた同種の項目が並ぶ場所を一覧とみなす。
async function unfolded(page) {
  return page.evaluate(async (exempt) => {
    const main = globalThis.document.querySelector('main') ?? globalThis.document.body;
    for (const details of main.querySelectorAll('details')) details.open = true;
    const text = await (await fetch(globalThis.location.pathname)).text();
    const page = new globalThis.DOMParser().parseFromString(text, 'text/html');
    const key = (el) =>
      [el, el.parentElement].map((e) => e?.tagName + '#' + e?.id + '.' + e?.className).join('<');
    const fixed = new Set([...page.querySelectorAll('main *')].map(key));
    const shown = (el) => el.getClientRects().length > 0;
    const item = (el) =>
      [
        'A',
        'BUTTON',
        'LI',
        'TR',
        'ARTICLE',
        'SECTION',
        'FIELDSET',
        'DIV',
        'DETAILS',
        'LABEL',
      ].includes(el.tagName) &&
      shown(el) &&
      // 件数を示す開閉欄が並ぶ場所は、それぞれを閉じられる。
      !el.matches('details.fold') &&
      (el.tagName !== 'LABEL' || el.querySelector('[type=checkbox], [type=radio]')) &&
      (['LI', 'TR'].includes(el.tagName) || !fixed.has(key(el)));
    const used = new Set();
    const found = [];
    for (const el of main.querySelectorAll('*')) {
      if (el.closest('details.fold, svg, pre') || !shown(el)) continue;
      const tags = [...el.children].filter(item).map((child) => child.tagName + child.className);
      if (new Set(tags).size === tags.length) continue;
      const reason = exempt.find((selector) => el.matches(selector));
      if (reason) used.add(reason);
      else found.push(el.tagName + '#' + el.id + '.' + el.className);
    }
    const plain = [...main.querySelectorAll('details:not(.fold)')]
      .filter((el) => shown(el) && !el.closest('#branches'))
      .map((el) => el.querySelector('summary').textContent);
    return { found: [...found, ...plain], used: [...used] };
  }, Object.keys(exemptions));
}

const heading = (fold) =>
  fold
    .locator(':scope > summary')
    .innerText()
    .then((text) => text.replace(/\s+/g, ' ').trim());

// Enter で閉じ、スペースで開く。閉じても見出しと件数を残し、操作した位置から離れない。
async function toggles(page, fold) {
  const summary = fold.locator(':scope > summary');
  if (!(await fold.evaluate((el) => el.open))) await summary.press('Enter');
  const text = await heading(fold);
  await summary.press('Enter');
  assert.equal(await fold.evaluate((el) => el.open), false);
  assert.ok(
    await fold.evaluate((el) =>
      [...el.children].every((child) => child.tagName === 'SUMMARY' || !child.checkVisibility()),
    ),
  );
  assert.equal(await heading(fold), text);
  assert.ok(
    await summary.evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      const { activeElement, defaultView } = el.ownerDocument;
      return activeElement === el && top > -1 && bottom < defaultView.innerHeight + 1;
    }),
  );
  await summary.press('Space');
  assert.equal(await fold.evaluate((el) => el.open), true);
  assert.ok(await summary.evaluate((el) => el === el.ownerDocument.activeElement));
}

const paths = [
  '/',
  '/consistency',
  '/traceability',
  ...[...screens].flatMap(([path, entries]) => Object.keys(entries).map((key) => route(path, key))),
];

const used = new Set();
const size = { width: 1280, height: 900 };

// name は「名前 件数」の先頭。複数あるときは最初に見えている一覧を使う。
const foldOf = (page, name) =>
  page
    .locator('details.fold:visible')
    .filter({
      has: page.locator(':scope > summary').filter({
        hasText: new RegExp('^\\s*' + name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&').replaceAll(' ', '\\s*')),
      }),
    })
    .first();

async function inspect(page, label, names, problems) {
  for (const name of names) {
    if (typeof name === 'function') {
      await name(page);
      continue;
    }
    const fold = foldOf(page, name);
    try {
      await fold.waitFor();
      await toggles(page, fold);
    } catch (error) {
      problems.push(label + ' ' + name + ' ' + error.message.split('\n')[0]);
    }
  }
  const result = await unfolded(page);
  for (const selector of result.used) used.add(selector);
  problems.push(...result.found.map((where) => label + ' 開閉なし ' + where));
  await page.evaluate(axe);
  const violations = await page.evaluate(async () =>
    (
      await globalThis.axe.run('main', {
        runOnly: ['summary-name', 'nested-interactive', 'color-contrast', 'aria-valid-attr-value'],
      })
    ).violations.flatMap((rule) => rule.nodes.map((node) => rule.id + ' ' + node.target)),
  );
  problems.push(...violations.map((where) => label + ' ' + where));
}
function report(t, problems) {
  // 合成データだけを扱うため、見つけた場所をそのまま示す。
  if (problems.length) t.diagnostic(problems.join('\n'));
  assert.equal(problems.length, 0);
}

test('全画面の件数がある一覧に、同じ見た目と操作の開閉を付ける', async (t) => {
  const { url, edit } = await allLists(t);
  edit();
  const first = await reviewPage(t, { viewport: size });
  const problems = [];
  async function visit(page, path) {
    await page.goto(url.origin + path + url.hash);
    await page.locator('#app-nav[data-project-state=ready]').waitFor();
    await page.waitForLoadState('networkidle');
    await inspect(page, path, lists[path] ?? [], problems);
  }
  // 独立したページに分け、画面を並行して巡る。
  const rest = [...paths];
  const pages = [first];
  for (let i = 0; i < 2; i++)
    pages.push(await first.context().browser().newPage({ viewport: size }));
  await Promise.all(
    pages.map(async (page) => {
      page.setDefaultTimeout(10000);
      for (let path; (path = rest.shift());)
        await visit(page, path).catch((error) =>
          problems.push(path + ' ' + error.message.split('\n')[0]),
        );
    }),
  );
  report(t, problems);
});

test('GitHub の検索結果と実装依頼の比較・承認も、確認と承認を隠さず開閉できる', async (t) => {
  const { url } = await allLists(t);
  const github = await reviewPage(t, { viewport: size });
  const chat = await github.context().browser().newPage({ viewport: size });
  const problems = [];
  async function search(page) {
    await page.goto(url.origin + '/github?view=repositories' + url.hash);
    await page.locator('#login').click();
    await page.locator('#query').fill('team');
    await page.locator('#query').press('Enter');
    await page.locator('[data-repo="5"]').click();
    // タブの直下の一覧は、見出しでタブの名前と件数を見た目に繰り返さない。
    const title = foldOf(page, '未着手・作業中の一覧').locator(':scope > summary');
    assert.equal(await title.locator('.fold-count').textContent(), '');
    assert.equal(
      await title.locator('.fold-title').evaluate((el) => el.lastChild.textContent),
      '一覧',
    );
    await inspect(
      page,
      '/github',
      ['リポジトリ', '未着手・作業中の一覧', '未解決 PR 2 件', 'ローカル案件 1件'],
      problems,
    );
  }
  async function implement(page) {
    await page.goto(url.origin + '/implementation-chat' + url.hash);
    await page.locator('#implement').click();
    const approval = page.locator('#approval');
    await approval.getByRole('button', { name: /取り込む/ }).click();
    await approval.getByText(/保留 2 ブロック/).waitFor();
    // 承認するブロックの選択は、開閉欄の外で常に示す。
    assert.equal(await approval.locator('input[type=checkbox]:visible').count(), 2);
    assert.equal(await approval.locator('details input[type=checkbox]').count(), 0);
    await page.locator('#ai').selectOption('Claude');
    await page.locator('#request').fill('見出しを短くする');
    await page.locator('#targets input').first().check();
    await page.locator('#rules input').first().check();
    await inspect(
      page,
      '/implementation-chat 依頼',
      ['対象ファイル 1 / 2件', '規約 1 / 2件'],
      problems,
    );
    await page.locator('#preview').click();
    // 送信する全文とボタンは、開閉欄の外で常に示す。
    for (const id of ['payload', 'send']) {
      await page.locator('#' + id).waitFor();
      assert.equal(await page.locator('details #' + id).count(), 0);
    }
    await inspect(page, '/implementation-chat 確認', [], problems);
    await page.locator('#send').click();
    await page.locator('#comparison button').first().waitFor();
    await inspect(
      page,
      '/implementation-chat 比較',
      ['照合した根拠 10件', '生成の候補 2件'],
      problems,
    );
  }
  for (const page of [github, chat]) page.setDefaultTimeout(12000);
  await Promise.all([search(github), implement(chat)]);
  report(t, problems);
});

test('矛盾の詳細は、閉じても件数と残りが見出しに出て、警告と承認を隠さない', async (t) => {
  const { c, compare } = await conflictProject(t);
  await compare();
  t.mock.method(globalThis, 'fetch', async () =>
    reply({ ...conflicted, findings: [conflicted.findings[0]] }),
  );
  let url;
  t.mock.method(console, 'log', (line) => {
    if (String(line).startsWith('Dashboard: ')) url = new URL(line.slice(11));
  });
  const srv = server(c, 0);
  t.after(() => stopServer(srv));
  await once(srv, 'listening');
  const page = await reviewPage(t, { viewport: size });
  page.setDefaultTimeout(12000);
  const problems = [];
  const panel = page.locator('#conflicts');
  const visit = async (path) => {
    await page.goto(url.origin + path + url.hash);
    await panel.locator('article').first().waitFor();
  };
  const names = ['矛盾の詳細と直し方 3件 矛盾が残っています'];
  await visit('/review?view=impact&taskId=TASK-a');
  await inspect(page, '/review 矛盾', names, problems);
  await visit('/implementation-chat?step=impact&taskId=TASK-a');
  await inspect(page, '/implementation-chat 影響分析の矛盾', names, problems);
  for (const i of [0, 1]) {
    const card = panel.locator('.conflict-list article').nth(i);
    const details = card.locator('details');
    if (!(await details.evaluate((el) => el.open))) await details.locator('summary').click();
    await card.getByRole('radio', { name: 'コードを直す' }).check();
  }
  await panel.getByRole('button', { name: '入力した内容で修正案を作る' }).click();
  await panel.getByRole('checkbox', { name: /^変更 1/ }).check();
  const fold = foldOf(page, '矛盾の詳細と直し方');
  await fold.locator(':scope > summary').click();
  assert.equal(await fold.evaluate((el) => el.open), false);
  assert.match(await heading(fold), /3件 矛盾が残っています・未反映の修正案 2件・箇所が不明 1件/);
  // 修正案の差分と承認は、一覧を閉じても見える。
  const accept = panel.getByRole('button', { name: 'チェックした変更を反映' });
  assert.ok(await accept.isVisible());
  await inspect(page, '/implementation-chat 修正案', [], problems);
  await accept.click();
  await panel.getByRole('heading', { name: '再照合が必要です' }).waitFor();
  await inspect(page, '/implementation-chat 反映後', ['反映した修正 1件'], problems);
  await page.locator('#ai').selectOption('Claude');
  await panel.getByRole('button', { name: '直した内容で再照合へ進む' }).click();
  await page.locator('#send').click();
  await panel.getByRole('heading', { name: '直した後の照合結果' }).waitFor();
  await inspect(page, '/implementation-chat 再照合後', ['矛盾ごとの結果 3件'], problems);
  const saved = await page.evaluate(() => globalThis.sessionStorage.getItem('ach-folds'));
  for (const name of Object.keys(JSON.parse(saved))) assert.match(name, /^[a-z-]+$/);
  report(t, problems);
});

test('再表示・検索・指定項目・新しい記録・入力の不足で、開閉と表示が食い違わない', async (t) => {
  const { url, registry, cases } = await allLists(t);
  const page = await reviewPage(t, { viewport: size });
  page.setDefaultTimeout(10000);
  const open = async (path) => {
    await page.goto(url.origin + path + url.hash);
    await page.waitForLoadState('networkidle');
  };
  const at = (id) => page.locator('#' + id);
  const isOpen = (id) => at(id).evaluate((el) => el.open);
  const close = async (id) => {
    await at(id).locator(':scope > summary').click();
    assert.equal(await isOpen(id), false);
  };

  // 検索した結果は開いて示し、利用者が閉じた状態は変えない。
  await open('/knowledge?view=search');
  await close('results-fold');
  await page.reload();
  await at('results-count').getByText('2件').waitFor();
  assert.equal(await isOpen('results-fold'), false);
  await page.locator('#search [name=q]').fill('印刷');
  await page.locator('#search [name=q]').press('Enter');
  await at('results-count').getByText('1件').waitFor();
  assert.equal(await isOpen('results-fold'), true);
  await page.reload();
  await at('results-count').getByText('2件').waitFor();
  assert.equal(await isOpen('results-fold'), false);

  // 閉じても選択を保ち、選択した件数を見出しに残す。
  await open('/ai-rules.html?view=compose');
  await page.locator('#rules input').first().check();
  await close('rules-fold');
  assert.match(await heading(at('rules-fold')), /1 \/ 2件/);
  await at('rules-fold').locator(':scope > summary').click();
  assert.ok(await page.locator('#rules input').first().isChecked());

  // 閉じた一覧の必須入力が空なら、開いて入力欄へ移る。
  await open('/inspection?view=tables');
  await page.locator('#items textarea').first().fill('');
  await close('items-fold');
  await page.getByRole('button', { name: '表を保存' }).click();
  assert.equal(await isOpen('items-fold'), true);
  assert.ok(
    await page
      .locator('#items textarea')
      .first()
      .evaluate((el) => el === el.ownerDocument.activeElement),
  );

  // リンクで指定した項目は、閉じた一覧の中でも開いて示す。
  await open('/testing?step=results');
  await close('cases-fold');
  await open('/testing?step=results&projectId=PROJECT-a&caseId=' + cases[0].id);
  await page.locator('.case[open]').getByText(cases[0].id).waitFor();
  assert.equal(await isOpen('cases-fold'), true);

  // 閉じている間の新しい記録は見出しに示し、開くと最新まで送る。
  await open('/implementation-chat');
  await close('history-fold');
  updateProjects(registry, (db) => {
    const { instructions } = db.projects[0].aiRules;
    for (let i = 2; i < 12; i++)
      instructions.push({ ...instructions[0], id: 'INSTRUCTION-' + i, instruction: '追加の依頼' });
  });
  await at('reload').click();
  await at('history-note').getByText('新しい記録 10件').waitFor();
  assert.equal(await isOpen('history-fold'), false);
  await at('history-fold').locator(':scope > summary').click();
  await at('history-note').waitFor({ state: 'hidden' });
  const gap = await at('history').evaluate(
    (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
  );
  assert.ok(gap < 2);

  // 保存するのは固定の一覧名と開閉だけ。
  const saved = await page.evaluate(() => globalThis.sessionStorage.getItem('ach-folds'));
  for (const [name, value] of Object.entries(JSON.parse(saved))) {
    assert.match(name, /^[a-z-]+$/);
    assert.equal(typeof value, 'boolean');
  }
});

test('開閉を付けない一覧の理由は、画面に残っているものだけにする', (t) => {
  const unused = Object.keys(exemptions).filter((key) => !used.has(key));
  if (unused.length) t.diagnostic('未使用の除外 ' + unused);
  assert.equal(unused.length, 0);
});
