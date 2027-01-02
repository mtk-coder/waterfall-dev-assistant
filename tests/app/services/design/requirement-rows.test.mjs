import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bodyOf,
  codesIn,
  compareMarks,
  readUnits,
  numberCheck,
} from '../../../../app/services/design/requirement-rows.mjs';

test('文の途中の番号を、行頭の番号と同じ形で読み、値や別の番号と取り違えない', () => {
  const cases = [
    ['R-1とR-12、R-1.5を扱う', ['R-1', 'R-12', 'R-1.5']],
    ['（REQ-01）「F-01-02」要件R-3の画面', ['REQ-01', 'F-01-02', 'R-3']],
    ['Ｒ－１２、ｒｅｑ＿０１', ['R-12', 'REQ_01']],
    ['FR001/FR002。', ['FR001', 'FR002']],
    ['要件3を扱う。要件-4', ['要件3', '要件-4']],
    ['R-1①、R-2²', ['R-1', 'R-2']],
    ['R-3.', ['R-3']],
    ['1.5秒、-5℃、2.3、14日、A4、MP3、UTF-8、SHA-256', []],
    ['要件3件、要件5つ、要件 24件、全要件3、機能要件4、要件1.5', []],
    ['R-1a、XR_1a、R-1-b、R-1.md、https://example.com/R-9/R-8', []],
    ['CR-1、PR-2', ['CR-1', 'PR-2']],
  ];
  for (const [text, expected] of cases) assert.deepEqual(codesIn(text), expected, text);
  // 長い英字の続きでも、時間がかからない。
  const start = performance.now();
  for (const text of ['a'.repeat(200000), 'a-'.repeat(100000), 'a_'.repeat(100000)])
    assert.deepEqual(codesIn(text), []);
  assert.ok(performance.now() - start < 2000);
});

const units = (content) => readUnits(content).units;
const texts = (content) => units(content).map(({ text }) => text);
// 前の文が今も同じ文・同じ番号の行としてあるか。
const kept = (before, after) => {
  const now = new Map(units(after).map((unit) => [unit.key, unit]));
  return units(before).every(({ key, marks }) => {
    const unit = now.get(key);
    return !!unit && !compareMarks(marks, unit.marks);
  });
};

test('見出し、表の見出し、コード、コメントは候補にしない', () => {
  assert.deepEqual(
    units(
      '# 見出し\n\n| ID | 内容 |\n|---|---|\n| A-1 | 保存 |\n\n```\nコード\n```\n<!-- 注 -->\n- 未定\n',
    ).map(({ text, unclear }) => [text, unclear]),
    [
      ['A-1 / 保存', false],
      ['未定', true],
    ],
  );
  assert.deepEqual(texts('# 見出しだけ\n'), []);
});

test('行頭の数値や記号を欠かさず読み、値の変更を見つける', () => {
  for (const [a, b] of [
    ['1.5秒', '3.5秒'],
    ['99.9%以上', '90.9%以上'],
    ['0.5mm以下', '1.5mm以下'],
    ['-5℃以下', '5℃以下'],
    ['-10〜40℃', '10〜40℃'],
    ['2.0以上', '3.0以上'],
    ['1.1 表示', '2.1 表示'],
    ['+10%', '-10%'],
    ['2027.1.3まで', '2028.1.3まで'],
    ['10.0.0.1へ接続', '20.0.0.1へ接続'],
    ['- 1.5秒', '- 3.5秒'],
    ['| 1.5秒 | a |', '| 3.5秒 | a |'],
    ['1.5秒\ta', '3.5秒\ta'],
  ]) {
    assert.ok(!kept(a + 'を守る\n', b + 'を守る\n'), a + ' → ' + b);
    const [text] = texts(a + 'を守る\n');
    assert.match(text, /\d+\.\d|[-+]?\d+/);
  }
  assert.deepEqual(texts('1.1 ログインできる\n2.1 ログインできる\n'), [
    '1.1 ログインできる',
    '2.1 ログインできる',
  ]);
});

test('どの行のどの1文字を変えても、消しても、文か番号の変更として見つける', () => {
  const lines = [
    '1.5秒以内に返す',
    '99.9%以上の稼働率',
    '.5mm以下',
    '-5℃以上',
    '－5℃以上',
    '+10%まで',
    '±3度',
    '1.1 ログインできる',
    '3.2.1 検索できる',
    '3) 予約できる',
    '(1) 印刷できる',
    '① 通知できる',
    '2027.1.3まで',
    '2027-01-03まで',
    '2027/1/3まで',
    '10.0.0.1へ接続する',
    '192.168.0.0/16から接続する',
    '100件まで',
    '1,000円以下',
    '¥500以下',
    '$5.00以下',
    '<3秒',
    '>=3秒',
    '~3秒',
    '*必須* 入力',
    '5kg-10kg',
    '24時間365日',
    'REQ-01 貸し出せる',
    'REQ-01-02: 返せる',
    'UTF-8で保存する',
    '「5」を返す',
    '"5"を返す',
    '12:30に送る',
    'A|Bを選ぶ',
    '- 1.5秒以内',
    '- -5℃以上',
    '5. 検索できる',
    '5. 3秒以内',
    '| 1.5秒 | -5℃ | |',
    '| 貸出 | | ○ |',
    '| | 100 | 件 |',
    '1.5秒\t-5℃',
    '\t100\t件まで',
    '貸出\t\t○',
    '上限\t"5件\n""必須"""',
  ];
  // 表の区切りと、箇条書きの記号は値ではないため、書き換えの対象から外す。
  const skip = (line, i) =>
    /[|\t\n"]/.test(line[i]) ||
    /\s/.test(line[i]) ||
    (i === 0 && /^- /.test(line)) ||
    (i === 1 && /^\d[.)] /.test(line));
  let count = 0;
  for (const line of lines)
    for (const before of ['', '前の行\n', '# 章\n\n- 前\n\n'])
      for (let i = 0; i < line.length; i++) {
        if (skip(line, i)) continue;
        for (const put of ['', '0', '7', '-', '.', '漢']) {
          if (put === line[i]) continue;
          const next = line.slice(0, i) + put + line.slice(i + 1);
          count++;
          assert.ok(
            !kept(before + line + '\n後の行\n', before + next + '\n後の行\n'),
            JSON.stringify([line, next]),
          );
        }
      }
  assert.ok(count > 5000);
});

test('番号の列がある表でも、どの1文字を変えても見つける', () => {
  const tables = [
    'No\t件数\t内容\n1\t50\t登録できる\n\t100\t件まで一覧に示す\n3\t5\t秒以内\n',
    '番号\t要件\n101\t検索できる\n102\t登録できる\n',
    'No\t内容\n1\t検索できる\n上限\t単位\n100\t件まで\n',
    '| No | 内容 |\n|---|---|\n| 1 | 検索 |\n| 2 | 登録 |\n| 3 | 削除 |\n',
    '| 項番 | 値 | 単位 |\n|:--|--:|---|\n| 1-1 | 5 | 秒 |\n| 1-2 | 6 | 分 |\n',
    '1. 検索\n2. 登録\n3. 削除\n',
  ];
  for (const table of tables) {
    const start = table.indexOf('\n') + 1;
    for (let i = table[0] === '1' ? 0 : start; i < table.length; i++) {
      if (/[|\t\n\s:.-]/.test(table[i])) continue;
      for (const put of ['0', '7', '漢']) {
        if (put === table[i]) continue;
        const next = table.slice(0, i) + put + table.slice(i + 1);
        assert.ok(!kept(table, next), JSON.stringify([table, next]));
      }
    }
  }
});

test('番号の列は、元の行の先頭の欄が整数のときだけ外し、外した番号を残す', () => {
  const marks = (content) =>
    units(content).map(({ text, marks: list }) => [text, ...list.map(({ value }) => value)]);
  assert.deepEqual(marks('No\t件数\t内容\n1\t50\t登録できる\n\t100\t件まで示す\n'), [
    ['50 / 登録できる', '1'],
    ['100 / 件まで示す'],
  ]);
  // 続けて書いた別の表には、前の表の見出しを引き継がない。
  assert.deepEqual(marks('No\t内容\n1\t検索できる\n上限\t単位\n100\t件まで\n'), [
    ['検索できる', '1'],
    ['上限 / 単位'],
    ['100 / 件まで'],
  ]);
  assert.deepEqual(
    marks('| No | 内容 |\n|---|---|\n| 1 | 検索 |\n| 上限 | 単位 |\n|---|---|\n| 100 | 件 |\n'),
    [['検索', '1'], ['上限 / 単位'], ['100 / 件']],
  );
  assert.deepEqual(marks('| 項番 | 内容 |\n|---|---|\n| 1-1 | 検索 |\n| 2 | 登録 |\n'), [
    ['1-1 / 検索'],
    ['登録', '2'],
  ]);
  for (const head of ['No', 'No.', '№', 'Ｎｏ', '#', '連番', '番号', '項番'])
    assert.deepEqual(marks(head + '\t内容\n1\t検索できる\n'), [['検索できる', '1']], head);
  // A列が空いた表。
  assert.deepEqual(marks('\tNo\t内容\n\t1\t検索できる\n'), [['検索できる', '1']]);
  assert.deepEqual(marks('1. 検索\n2. 登録\n'), [
    ['検索', '1'],
    ['登録', '2'],
  ]);
  assert.deepEqual(marks('1.\t検索\n'), [['検索', '1']]);
});

test('値が別の列へ移ると、文の変更とみなす', () => {
  assert.ok(!kept('| 品名 | ○ | |\n', '| 品名 | | ○ |\n'));
  assert.ok(!kept('a\t5\t\tb\n', 'a\t\t5\tb\n'));
});

test('連番かどうかを、並びと始まりから決める', () => {
  const from = (content) => units(content).flatMap(({ marks }) => marks.map((m) => m.from));
  const table = (...numbers) => 'No\t内容\n' + numbers.map((n) => n + '\ta' + n).join('\n');
  assert.deepEqual(from(table(1, 2, 3)), [1, 1, 1]);
  assert.deepEqual(from(table(5, 6)), [5, 5]);
  assert.deepEqual(from(table(1, 3, 2)), [null, null, null]);
  assert.deepEqual(
    from('1. a\n   1. b\n   2. c\n2. d\n\n1. e\n\n本文\n\n2. f\n'),
    [1, 1, 1, 1, 1, 1],
  );
  const mark = (value, start) => ({ value, from: start });
  assert.equal(compareMarks([mark('1', 1)], [mark('1', null)]), null);
  assert.deepEqual(compareMarks([mark('1', 1)], [mark('2', 1)]), { shift: true });
  assert.deepEqual(compareMarks([], [mark('2', 1)]), { shift: true });
  assert.deepEqual(compareMarks([mark('1', 1)], [mark('2', null)]), { shift: false });
  assert.deepEqual(compareMarks([mark('101', 101)], [mark('201', 201)]), { shift: false });
  assert.deepEqual(compareMarks([mark('101', 101)], []), { shift: false });
});

test('要件でなさそうな行は理由を付けて残し、迷う行は普通の候補にする', () => {
  const hints = units(
    [
      '| 用語 | 説明 |',
      '|---|---|',
      '| 備品 | 貸す物 |',
      '',
      '![図](a.png)',
      '[目次へ](#top)',
      '[別紙](a.md)',
      '以上',
      '',
      '機能ID\t内容',
      'F-1\t検索',
    ].join('\n'),
  ).map(({ text, hint }) => [text, hint]);
  assert.deepEqual(hints, [
    ['用語 / 説明', '表の見出し'],
    ['備品 / 貸す物', null],
    ['![図](a.png)', '画像'],
    ['[目次へ](#top)', '目次のリンク'],
    ['[別紙](a.md)', null],
    ['以上', null],
    ['機能ID / 内容', '表の見出し'],
    ['F-1 / 検索', null],
  ]);
  // 同じ文が普通の行にもあれば、候補として扱う。
  assert.equal(units('| a | b |\n|---|---|\n| a | b |\n')[0].hint, null);
});

test('項目名が「ID」や「番号」の値の行を、見出しとして隠さない', () => {
  const table = '| 項目名 | 型 |\n|---|---|\n| ID | 文字列 |\n| 番号 | 整数 |\n| 氏名 | 文字列 |\n';
  assert.deepEqual(
    units(table).map(({ text, hint }) => [text, hint]),
    [
      ['項目名 / 型', '表の見出し'],
      ['ID / 文字列', null],
      ['番号 / 整数', null],
      ['氏名 / 文字列', null],
    ],
  );
  assert.ok(!kept('番号\t12345\n氏名\t田中\n', '番号\t12346\n氏名\t田中\n'));
  assert.deepEqual(texts('氏名\t田中\n番号\t5\n100\t件\n'), ['氏名 / 田中', '番号 / 5', '件']);
});

test('コメントは除いた行を返し、閉じていなければ後の行を隠さない', () => {
  const read = readUnits('- a\n<!-- メモ\n- 隠す\n--> - b\n<!-- 注 --> - c\n- d\n');
  assert.deepEqual(
    read.units.map(({ text }) => text),
    ['a', 'b', 'c', 'd'],
  );
  assert.deepEqual(
    read.skipped.map(({ line, reason, text }) => [line, reason, text]),
    [
      [2, 'コメントの中', 'メモ'],
      [3, 'コメントの中', '- 隠す'],
      [5, 'コメントの中', '注'],
    ],
  );
  assert.deepEqual(texts('<!-- 閉じない\n- a\n'), ['a']);
});

test('要件の番号と、規格や方式の名前を区別する', () => {
  const code = (text) => units(text)[0].code;
  for (const [text, expected] of [
    ['REQ-01 検索', 'REQ-01'],
    ['要件3：検索', '要件3'],
    ['F-01-02 検索', 'F-01-02'],
    ['FR001 検索', 'FR001'],
    ['[REQ-4] 検索', 'REQ-4'],
    ['**REQ-3** 検索', 'REQ-3'],
    ['ＲＥＱ－０１　検索', 'REQ-01'],
    ['UTF-8 で保存する', null],
    ['SHA-256 で計算する', null],
    ['A4 で印刷する', null],
    ['REQ-01を参照する', null],
  ])
    assert.equal(code(text), expected, text);
  assert.equal(bodyOf('[REQ-4] 検索'), '検索');
  assert.equal(bodyOf('3.2.1 検索'), '検索');
  assert.equal(bodyOf('REQ-1 / 検索'), '検索');
  assert.equal(bodyOf('1.5秒以内'), '1.5秒以内');
});

test('番号付きの見出しと「#1 …」は候補に出し、ほかに除いた行は理由を付けて返す', () => {
  const read = readUnits(
    [
      '# 勤怠の仕様',
      '## FR-001 出勤を打刻できること',
      '### 3.1 退勤を打刻できること ###',
      '#1 休憩を登録できること',
      '',
      'ID\t一意に採番すること',
      'A-1\t保存',
      '',
      '```js',
      'const a = 1;',
      '```',
      '```',
      '有給は時間単位',
    ].join('\n'),
  );
  assert.deepEqual(
    read.units.map(({ text, code, hint }) => [text, code, hint]),
    [
      ['FR-001 出勤を打刻できること', 'FR-001', null],
      ['3.1 退勤を打刻できること', null, '章の見出し'],
      ['#1 休憩を登録できること', null, null],
      ['A-1 / 保存', 'A-1', null],
    ],
  );
  assert.deepEqual(
    read.skipped.map(({ line, reason, text }) => [line, reason, text]),
    [
      [1, '章の見出し', '勤怠の仕様'],
      [6, '表の見出し', 'ID / 一意に採番すること'],
      [10, 'コードの囲みの中', 'const a = 1;'],
      [13, 'コードの囲みの中', '有給は時間単位'],
    ],
  );
  assert.equal(read.unclosed, 12);
  assert.equal(readUnits('```\na\n```\n').unclosed, null);
});

test('空白のない「1.検索」も番号とみなし、値は欠かさない', () => {
  for (const mark of ['1.', '１．', '1)', '１）']) {
    const [unit] = units(mark + '検索できる\n');
    assert.deepEqual(
      [unit.text, unit.marks],
      ['検索できる', [{ value: mark.slice(0, 1), from: 1 }]],
    );
  }
  for (const text of ['1.5秒以内', '１．５秒以内', '3.x系を使う', '10.0.0.1へ接続', '2027.1.3まで'])
    assert.deepEqual(texts(text + '\n'), [text]);
  const list = (rows) => rows.map((x, i) => i + 1 + '.' + x).join('\n');
  const names = ['検索', '登録', '削除'];
  const now = new Map(units(list(['追加', ...names])).map((u) => [u.key, u]));
  for (const { key, marks } of units(list(names)))
    assert.deepEqual(compareMarks(marks, now.get(key).marks), { shift: true });
});

test('引き継ぎの手がかりでは、いろいろな番号の形を外し、値らしい数字を見分ける', () => {
  for (const text of ['(1)検索', '(1) 検索', '①検索', '1.1 検索', '1-2 検索', '#1 検索', '1.検索'])
    assert.equal(bodyOf(text), '検索', text);
  for (const text of ['1.5 秒以内に返す', '99.9 %以上', '100 ms以内'])
    assert.equal(numberCheck([text])(text), false, text);
  const isNumber = numberCheck([
    '1.1 検索',
    '1.2 登録',
    '2.1 削除',
    '3.1 通知',
    '3.1 通知2',
    '3.2 印刷',
  ]);
  for (const text of ['1.1 検索', 'REQ-1 秒で返す', '検索', '(1) 本人確認', '①検索', '#1 検索'])
    assert.equal(isNumber(text), true, text);
  for (const text of ['2.1 削除', '3.1 通知', '12 桁', '1.1 秒'])
    assert.equal(isNumber(text), false, text);
  assert.equal(isNumber('12 / 検索', true), true);
});
