import { el } from '/static/utils/dom.js';
import { signedText, signerNote } from '/static/shared/signoff.js';

const shownChanges = 10;
const badges = { done: 'done', conditional: 'conditional', rejected: 'rejected' };

// 工程完了チェックの根拠と、人が残す工程の判定。
// run は二重の操作を防いで処理を行い、返した ID の要素へキーボードの位置を戻す。
export function phaseDecisions(root, api, run) {
  // 書きかけの判定。根拠を確認し直しても、画面のほかの操作をしても失わない。
  const drafts = new Map();
  let data;
  const hash = () => document.defaultView.location.hash;
  const draftKey = (phase) => JSON.stringify([data.projectId, phase.key]);
  const written = (draft) =>
    draft.result !== 'done' || draft.reason.trim() !== '' || draft.baseline;
  const link = (text, href) => Object.assign(el('a', text), { href: href + hash() });

  function button(text, onclick, className) {
    const node = el('button', text, className);
    node.type = 'button';
    node.onclick = onclick;
    return node;
  }

  function gate({ phase, counts, evidence, href, action }) {
    const group = el('details', undefined, 'fold');
    const list = el('ul');
    for (const { state, reason, ids, href: to, action: label } of evidence) {
      // 必要な資料の名前は理由に含まれるため、内部の ID は示さない。
      const shown = ids.filter((id) => !id.startsWith('NEED-'));
      const item = el('li', [state, reason, ...shown].join('　'));
      if (to) item.append('　', link(label, to));
      list.append(item);
    }
    group.append(el('summary', phase + '　' + counts.join('、')), list, link(action, href));
    return group;
  }

  function changeList(changes) {
    const fill = (rows) => {
      const list = el('ul');
      for (const { label, text, href, action } of rows) {
        const item = el('li', label + '：' + text);
        if (href) item.append('　', link(action, href));
        list.append(item);
      }
      return list;
    };
    const box = el('div', undefined, 'phase-changes');
    box.append(
      el('p', '判定後に変更あり ' + changes.length + '件', 'attention'),
      fill(changes.slice(0, shownChanges)),
    );
    if (changes.length > shownChanges) {
      const rest = el('details', undefined, 'fold');
      const more = changes.slice(shownChanges);
      rest.append(el('summary', 'ほかの変更 ' + more.length + '件'), fill(more));
      box.append(rest);
    }
    return box;
  }

  // 判定した時の根拠は、押したときだけ読む。
  function past(decision) {
    const box = el('div');
    const status = el('p', undefined, 'hint');
    status.setAttribute('role', 'status');
    const open = button('その時の根拠を見る', async () => {
      if (open.disabled) return;
      status.textContent = '読み込み中…';
      try {
        const query = new URLSearchParams({ projectId: data.projectId, id: decision.id });
        const { rows } = await api('/api/phase-decisions?' + query, { cache: 'no-store' });
        const list = el('ul');
        for (const { phase, state, reason, targets } of rows)
          list.append(el('li', [phase, state, reason, ...targets].join('　')));
        list.tabIndex = -1;
        box.replaceChildren(list);
        list.focus();
      } catch (error) {
        status.textContent = error.message;
      }
    });
    box.append(open, status);
    return box;
  }

  // 判定と同時に残した基準の版へ移れるようにする。
  function kept({ baseline }) {
    const box = el('p', '基準の版「' + (baseline.title || '名前なし') + '」も残しました', 'hint');
    if (baseline.released) box.append('（解除済み）');
    box.append('。', link('基準の版を見る', '/design?view=baselines'));
    return box;
  }

  function history(decisions) {
    const fold = el('details', undefined, 'fold');
    fold.append(el('summary', 'これまでの判定 ' + decisions.length + '件'));
    const list = el('ul');
    for (const decision of decisions) {
      const item = el('li', decision.label + '　' + signedText(decision));
      if (decision.reason) item.append(el('p', '理由：' + decision.reason, 'phase-reason'));
      if (decision.baseline) item.append(kept(decision));
      if (decision.counts.length) item.append(el('p', decision.counts.join('／'), 'hint'));
      item.append(past(decision));
      list.append(item);
    }
    fold.append(list);
    return fold;
  }

  // 判定と同時に、今の資料を基準の版として残す欄。名前は選んだときだけ示す。
  function baselineFields(phase, draft, id) {
    const box = el('div', undefined, 'phase-baseline');
    const { count, unreadable } = data.baseline;
    const check = el('input');
    Object.assign(check, { type: 'checkbox', id: id + '-baseline' });
    check.disabled = !count;
    if (!count) draft.baseline = false;
    check.checked = draft.baseline;
    const caption = el('label');
    caption.append(check, ' この時点の資料を基準の版として残す');
    const note = el(
      'p',
      count
        ? '今の資料 ' +
            count +
            '件と、非機能要件、確定した要件の一覧を、後の変更と比べられるように残します。' +
            (unreadable ? '本文を読めない資料 ' + unreadable + '件は入りません。' : '')
        : '固定できる資料がないため、基準の版は残せません。',
      'hint',
    );
    note.id = id + '-baseline-note';
    check.setAttribute('aria-describedby', note.id);
    const name = el('input');
    Object.assign(name, { type: 'text', id: id + '-baseline-title', maxLength: data.titleLimit });
    name.autocomplete = 'off';
    name.value = draft.title ?? phase.baselineTitle;
    name.oninput = () => {
      draft.title = name.value;
    };
    const named = el('label', '基準の版の名前');
    named.htmlFor = name.id;
    const show = () => (named.hidden = name.hidden = !check.checked);
    check.onchange = () => {
      draft.baseline = check.checked;
      show();
    };
    show();
    box.append(caption, note, named, name);
    return box;
  }

  function form(phase, close) {
    const draft = drafts.get(draftKey(phase));
    const box = el('form', undefined, 'phase-form');
    box.autocomplete = 'off';
    box.id = 'phase-form-' + phase.key;
    const choices = el('fieldset');
    choices.append(el('legend', phase.name + 'の判定'));
    for (const { value, label } of data.results) {
      const caption = el('label');
      const radio = el('input');
      Object.assign(radio, { type: 'radio', name: box.id + '-result', value });
      radio.checked = draft.result === value;
      radio.onchange = () => {
        draft.result = value;
      };
      caption.append(radio, ' ' + label);
      choices.append(caption);
    }
    box.append(choices);
    if (phase.undecided.length)
      box.append(
        el(
          'p',
          '前の工程が完了していません：' +
            phase.undecided.join('、') +
            '。このまま判定もできます。',
          'attention',
        ),
      );
    const note = el(
      'p',
      phase.reasonRequired
        ? '確認済みでない根拠があります。理由を書いてください。'
        : '根拠はすべて確認済みです。理由は空でも記録できます。',
      phase.reasonRequired ? 'attention' : 'hint',
    );
    note.id = box.id + '-note';
    const reason = el('textarea');
    Object.assign(reason, { id: box.id + '-reason', rows: 3, maxLength: data.reasonLimit });
    reason.value = draft.reason;
    reason.required = phase.reasonRequired;
    reason.setAttribute('aria-describedby', note.id);
    reason.oninput = () => {
      draft.reason = reason.value;
    };
    const caption = el('label', '理由' + (phase.reasonRequired ? '（必須）' : '（任意）'));
    caption.htmlFor = reason.id;
    const fixing = baselineFields(phase, draft, box.id);
    const save = el('button', '判定を記録', 'primary');
    save.id = 'phase-save-' + phase.key;
    const actions = el('div', undefined, 'actions');
    actions.append(save, button('取りやめる', close));
    const problem = el('div', undefined, 'phase-problem');
    problem.setAttribute('role', 'alert');
    box.append(note, caption, reason, fixing, signerNote(document, data.signer), actions, problem);

    function failed(text) {
      const retry = button('根拠を確認し直す', () => check(phase.key));
      retry.id = 'phase-retry-' + phase.key;
      problem.replaceChildren(el('p', text), retry);
      problem.scrollIntoView?.({ block: 'nearest' });
      return retry.id;
    }
    box.onsubmit = (event) => {
      event.preventDefault();
      if (phase.reasonRequired && !reason.value.trim()) {
        problem.replaceChildren(el('p', '理由を書いてください。'));
        reason.focus();
        return;
      }
      const title = document.getElementById(box.id + '-baseline-title');
      if (draft.baseline && !title.value.trim()) {
        problem.replaceChildren(el('p', '基準の版の名前を入力してください。'));
        title.focus();
        return;
      }
      const baseline = draft.baseline
        ? { title: title.value, revision: data.baseline.revision }
        : undefined;
      problem.replaceChildren(el('p', '記録しています…'));
      const { projectId } = data;
      const key = draftKey(phase);
      const sending = contentOf(draft, phase);
      run(async (current) => {
        try {
          const next = await api('/api/phase-decisions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              projectId,
              phase: phase.key,
              result: draft.result,
              reason: draft.reason,
              shown: phase.shown,
              baseline,
            }),
          });
          drafts.delete(key);
          if (!(await current())) return;
          render(next, {
            [phase.key]: baseline
              ? '判定を記録し、基準の版「' + baseline.title.trim() + '」を残しました。'
              : '判定を記録しました。',
          });
          return reach(phase.key);
        } catch (error) {
          if (!(await current().catch(() => false))) return;
          const refused = [400, 409, 413].includes(error.status);
          if (!refused) {
            draft.sent ??= { latest: phase.decisions[0]?.id, rows: [] };
            draft.sent.rows.push(sending);
          }
          return failed(
            refused
              ? (baseline ? '判定も基準の版も残していません。' : '記録していません。') +
                  error.message
              : '記録できたか確認できません。根拠を確認し直して、判定が残っているかを確かめてください。' +
                  (baseline ? '判定が残っていれば、基準の版も残っています。' : ''),
          );
        }
      });
    };
    return box;
  }

  // 結果を、操作した工程のところに見えるように示す。
  function reach(key) {
    const section = document.getElementById('phase-' + key);
    section?.querySelector('.phase-status')?.scrollIntoView?.({ block: 'nearest' });
    return 'phase-decide-' + key;
  }

  // 応答が届かなかった判定が実は記録されていたら、同じ入力をもう一度記録させない。
  function settle(phase) {
    const key = draftKey(phase);
    const draft = drafts.get(key);
    if (!draft?.sent) return;
    const { latest, rows } = draft.sent;
    const past = phase.decisions.findIndex((row) => row.id === latest);
    const added = past < 0 ? phase.decisions : phase.decisions.slice(0, past);
    const same = (a, b) => a.result === b.result && a.reason === b.reason && a.title === b.title;
    const recorded = added
      .map(({ result, reason, baseline }) => ({ result, reason, title: baseline?.title ?? null }))
      .find((row) => rows.some((sent) => same(sent, row)));
    if (!recorded) return;
    // 名前を変えていなければ、次の候補の名前に替わっていても、送った時のままとみなす。
    if (same(recorded, contentOf(draft, { baselineTitle: recorded.title ?? '' }))) {
      drafts.delete(key);
      return (
        '先ほど送った判定は、記録されていました。' +
        (recorded.title === null ? '' : '基準の版「' + recorded.title + '」も残っています。')
      );
    }
    delete draft.sent;
    return '先ほど送った判定は、記録されていました。今の入力欄の内容は、まだ記録していません。';
  }
  const contentOf = (draft, phase) => ({
    result: draft.result,
    reason: draft.reason.trim(),
    title: draft.baseline ? (draft.title ?? phase.baselineTitle).trim() : null,
  });

  function section(phase, message) {
    const box = el('div', undefined, 'phase-decision');
    box.id = 'phase-' + phase.key;
    const title = el('h3', phase.name);
    title.id = box.id + '-title';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-labelledby', title.id);
    const [latest] = phase.decisions;
    const line = el('p', undefined, 'phase-latest');
    line.append(
      el('strong', latest?.label ?? '未判定', 'phase-badge ' + (badges[latest?.result] ?? '')),
    );
    if (latest) line.append(' ' + signedText(latest));
    box.append(title, line);
    if (latest?.reason) box.append(el('p', '理由：' + latest.reason, 'phase-reason'));
    if (latest?.baseline) box.append(kept(latest));
    if (phase.changes.length) box.append(changeList(phase.changes));
    for (const text of phase.notes) box.append(el('p', text, 'hint'));
    if (phase.gate) box.append(...phase.gate.map(gate));
    if (phase.decisions.length) box.append(history(phase.decisions));
    if (!phase.gate) return box;

    const status = el('p', message, 'phase-status');
    status.setAttribute('role', 'status');
    const place = el('div');
    const open = button(latest ? '判定し直す' : '判定する', () => {
      if (drafts.has(draftKey(phase))) return close();
      drafts.set(draftKey(phase), { result: 'done', reason: '', baseline: false });
      status.textContent = '';
      show();
      place.querySelector('input').focus();
    });
    open.id = 'phase-decide-' + phase.key;
    open.setAttribute('aria-label', phase.name + 'を' + open.textContent);
    function show() {
      const draft = drafts.has(draftKey(phase));
      open.setAttribute('aria-expanded', String(draft));
      place.replaceChildren(...(draft ? [form(phase, close)] : []));
    }
    function close() {
      const draft = drafts.get(draftKey(phase));
      if (written(draft) && !document.defaultView.confirm('書きかけの判定を破棄しますか？')) return;
      drafts.delete(draftKey(phase));
      show();
      open.focus();
    }
    box.append(open, status, place);
    show();
    return box;
  }

  function render(next, messages = {}) {
    data = next;
    root.replaceChildren();
    if (data.phases.every((phase) => !phase.gate))
      root.append(
        el('span', '工程確認はオフです。オンにすると判定できます。'),
        link('Tool設定', '/settings?view=tools'),
        ...(data.phases.some((phase) => phase.decisions.length)
          ? [el('p', '今の根拠を調べないため、判定後の変更は分かりません。', 'hint')]
          : []),
      );
    if (data.unreadable)
      root.append(
        el(
          'p',
          '読めない判定の記録が' +
            data.unreadable +
            '件あります。消さずに残し、下の表示には含めていません。',
          'attention',
        ),
      );
    if (data.unsound)
      root.append(
        el(
          'p',
          '判定の記録のうち' +
            data.unsound +
            '件は、どの資料の版を使ったかを読めません。必要な版を失わないよう、この案件の古い版を自動で消していません。',
          'attention',
        ),
      );
    for (const phase of data.phases)
      if (phase.gate || phase.decisions.length)
        root.append(section(phase, settle(phase) ?? messages[phase.key]));
  }

  // key があれば、確認し直した後にその工程の入力へ戻る。
  function check(key) {
    return run(async (current, projectId) => {
      // 以前の根拠を、確認した結果と見誤らないようにする。入力の途中なら残す。
      if (!key) root.replaceChildren(el('p', '確認しています…', 'hint'));
      try {
        const query = new URLSearchParams({ projectId });
        const next = await api('/api/phase-decisions?' + query, { cache: 'no-store' });
        if (!(await current()) || next.projectId !== projectId) return;
        render(next);
        if (!key) return;
        if (document.getElementById('phase-form-' + key)) {
          const status = document.querySelector('#phase-' + key + ' .phase-status');
          status.textContent ||= '根拠を確認し直しました。上の根拠を見てから記録してください。';
          status.scrollIntoView?.({ block: 'nearest' });
          return 'phase-save-' + key;
        }
        return reach(key);
      } catch (error) {
        if (!(await current().catch(() => false))) return;
        const problem = el('p', '根拠を確認できませんでした。' + error.message, 'attention');
        problem.setAttribute('role', 'alert');
        root.querySelector('#phase-check-problem')?.remove();
        problem.id = 'phase-check-problem';
        if (key && data) {
          document.querySelector('#phase-form-' + key + ' .phase-problem')?.append(problem);
          return 'phase-retry-' + key;
        }
        root.replaceChildren(problem);
      }
    });
  }

  return {
    check: () => check(),
    // 別の操作で一覧を閉じても、書きかけが残っていることを示す。
    clear(projectId) {
      root.replaceChildren();
      const left = [...drafts].some(
        ([key, draft]) => JSON.parse(key)[0] === projectId && written(draft),
      );
      if (left)
        root.append(
          el('p', '書きかけの判定を残しています。「工程確認」を押すと続きを書けます。', 'hint'),
        );
    },
    dirty: () => [...drafts.values()].some(written),
    discard: () => drafts.clear(),
  };
}
