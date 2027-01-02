import { createFold, reveal } from '../../shared/fold.js';
import { showLines, versionTitle } from './versions.js';

function node(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}
function button(text, click) {
  const el = node('button', text);
  el.type = 'button';
  el.onclick = click;
  return el;
}

const discarded =
  '分析中に作業案件を確認したため、結果を表示していません。もう一度「影響を分析」を押してください。';

// from は、要再確認の設計書から開いたときの戻り先。変更がある仕様だけを続けて分析する。
// from.base は最初に選ぶ比較元の版で、label はその説明、note は選んでいる間に示す注意。返す関数へ過去の版を渡すと、比較元に
// 選べるようになる。
export function mountImpact(root, doc, projectId, api, current, from) {
  root.replaceChildren();
  if (doc?.type !== 'SPEC') return () => {};
  const fold = createFold('design-impact', '仕様変更の影響', { heading: 'span', initial: false });
  const panel = fold.element;
  const controls = node('div', '');
  const output = node('div', '');
  output.setAttribute('aria-live', 'polite');
  // 分析中も読み取れるように、操作を止める範囲の外に置く。
  const status = node('p', '');
  status.setAttribute('role', 'status');
  const lock = (on) => {
    controls.inert = output.inert = on;
  };
  const active = () => panel.parentNode === root && current();
  let busy = false;
  // 比較元。空なら直前の版、ほかは過去の版の照合値。
  const base = node('select', '');
  const note = '（' + (from?.base?.label ?? '設計書を確認した版') + '）';
  const chosen = () => (base.value ? { base: base.value } : {});
  function options(rows) {
    const value = base.options.length ? base.value : (from?.base?.digest ?? '');
    const choices = [['', '直前の版']];
    const seen = new Set();
    for (const row of rows.slice(0, -1).toReversed()) {
      if (row.state !== 'kept' || seen.has(row.digest) || row.digest === rows.at(-1).digest)
        continue;
      seen.add(row.digest);
      const checked = row.digest === from?.base?.digest ? note : '';
      choices.push([row.digest, versionTitle(row) + checked]);
    }
    // 一覧を読む前や、選んだ後に本文が消えた場合も、黙って別の版に変えない。
    if (value && !seen.has(value)) {
      const old = [...base.options].find((option) => option.value === value)?.textContent;
      choices.push([value, old ?? (from.base.no ? '第' + from.base.no + '版' : '過去の版') + note]);
    }
    base.replaceChildren(
      ...choices.map(([digest, text]) => {
        const option = node('option', text);
        option.value = digest;
        return option;
      }),
    );
    base.value = value;
  }
  options([]);
  const range = node('p', from?.base?.note ?? '');
  const showRange = () => (range.hidden = !from?.base?.note || base.value !== from.base.digest);
  showRange();
  base.onchange = () => {
    showRange();
    if (!output.childElementCount) return;
    output.replaceChildren();
    fold.count.textContent = fold.note.textContent = '';
    status.textContent = '比較元を変えました。「影響を分析」を押してください。';
  };
  async function send(action, data, show, pending) {
    if (!active() || busy) return;
    busy = true;
    lock(true);
    // 選択済みの旧結果を残すと、応答で置き換わるときに選択が黙って消える。
    if (pending) {
      output.replaceChildren();
      fold.count.textContent = fold.note.textContent = '';
      status.textContent = pending;
    }
    // 本文を差し替えたら、見出しに前の分析の件数と注意を残さない。
    const fail = (error) => {
      output.replaceChildren(node('p', error.message));
      fold.count.textContent = '';
      fold.note.textContent = '処理できませんでした';
    };
    let finish;
    try {
      const result = await api('/api/spec-change', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, projectId, specId: doc.id, ...data }),
      });
      finish = () => show(result);
    } catch (error) {
      finish = () => fail(error);
    }
    // 操作を止めたまま表示すると読み上げられないため、先に再開する。
    busy = false;
    lock(false);
    const visible = active();
    if (pending) status.textContent = visible ? '' : discarded;
    reveal(status);
    if (!visible) return;
    try {
      finish();
    } catch (error) {
      fail(error);
    }
  }
  function render(result, compared) {
    const {
      changes,
      targets,
      missing,
      plans,
      partial,
      limits = [],
      version,
      selectionRevision,
    } = result;
    const changed = createFold('design-impact-lines', '変更した行', { heading: 'strong' });
    changed.count.textContent = changes.length + '行';
    showLines(changed.element, changes);
    output.replaceChildren(changed.element);
    fold.count.textContent = '見直す対象 ' + targets.length + '件';
    fold.note.textContent = [
      missing.length && '未確認 ' + missing.length + '件',
      partial && '差分は一部省略',
      limits.length && '対象は一部の行から検索',
    ]
      .filter(Boolean)
      .join('・');
    if (partial) output.append(node('p', '長い差分は変更区間で表示、または一部省略しています。'));
    if (limits.length)
      output.append(
        node(
          'p',
          '見直す対象の一部は、変わった行にある語句で探します。今回は' +
            limits.join('・') +
            'だけを調べたため、漏れがあるかもしれません。出典や手動で対応付けた対象は、すべて調べています。',
        ),
      );
    output.append(
      node(
        'p',
        '確定は仕様との関連が記録されている対象です。修正の要否や試験結果の有効性は個別に確認してください。',
      ),
    );
    for (const kind of missing) output.append(node('p', kind + ' ・ 未確認　対応する証跡なし'));
    const choices = createFold('design-impact-targets', '見直す対象（最大50件）', {
      heading: 'strong',
    });
    const fields = node('fieldset', '');
    fields.setAttribute('aria-label', '見直す対象（最大50件）');
    choices.element.append(fields);
    const selected = new Set();
    const confirm = node('div', '');
    const plan = node('select', '');
    for (const p of plans) {
      const option = node('option', p.title + ' ・ ' + p.id);
      option.value = p.id;
      plan.append(option);
    }
    const preview = button('選択を確認', () => {
      const data = {
        ...compared,
        version,
        selectionRevision,
        planId: plan.value,
        targetIds: [...selected],
      };
      send('preview', data, (result) => {
        confirm.replaceChildren(
          node('h4', '修正タスクの作成'),
          node('p', projectId + ' ／ ' + doc.id + ' ／ ' + result.plan + ' ・ ' + data.planId),
          ...result.targets.map((t) => node('p', t)),
          button('作成する', () =>
            send(
              'create',
              { ...data, confirmation: result.confirmation, approved: true },
              ({ created }) => {
                output.replaceChildren(
                  node('p', created.length + '件を作成しました。'),
                  ...created.map((id) => node('p', id)),
                );
                fold.count.textContent = '作成済み ' + created.length + '件';
                fold.note.textContent = '';
              },
            ),
          ),
          button('戻る', () => confirm.replaceChildren()),
        );
      });
    });
    function reset() {
      confirm.replaceChildren();
      choices.count.textContent = selected.size + ' / ' + targets.length + '件を選択';
      preview.disabled = !selected.size || selected.size > 50 || !plan.value;
    }
    for (const t of targets) {
      const label = node('label', '');
      const input = node('input', '');
      input.type = 'checkbox';
      input.disabled = !!t.existing || t.certainty === '未確認';
      input.onchange = () => {
        if (input.checked) selected.add(t.id);
        else selected.delete(t.id);
        reset();
      };
      label.append(
        input,
        node('strong', t.kind + ' ・ ' + t.certainty + '　' + t.title),
        node(
          'small',
          [t.id, t.location, t.reason, t.existing && '作成済み ' + t.existing]
            .filter(Boolean)
            .join(' ／ '),
        ),
      );
      fields.append(label);
    }
    if (!targets.length) return;
    reset();
    output.append(choices.element);
    if (!plans.length) {
      output.append(node('p', 'この仕様に関連する計画が必要です。'));
      return;
    }
    const label = node('label', '作成先の計画');
    label.append(plan);
    plan.onchange = reset;
    reset();
    output.append(label, preview, confirm);
  }
  function analyze() {
    const compared = chosen();
    return send('analyze', compared, (result) => render(result, compared), '分析しています。');
  }
  const source = node('label', '比較元');
  source.append(base);
  controls.append(
    node(
      'p',
      '比較元の版と現在の保存本文を比較します。下書きは含みません。分析だけでは変更しません。',
    ),
    source,
    range,
    button('影響を分析', analyze),
  );
  if (from?.back) controls.append(button('設計書に戻る', from.back));
  panel.append(controls, status, output);
  root.append(panel);
  if (!from) return options;
  panel.open = true;
  if (from.analyze) analyze();
  return options;
}
