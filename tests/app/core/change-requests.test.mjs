import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  requestIndex,
  requestLabels,
  requestVersions,
  soundRequest,
  unsoundRequests,
  usedDigest,
} from '../../../app/core/change-requests.mjs';
import { digest } from '../../../app/core/patch.mjs';

const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(digest);
const edit = (before, after, at, specId = 'SPEC-1') => ({ specId, before, after, at });
function request(number, edits, specs = []) {
  const row = { id: 'CR-' + number, number, title: '題名' + number, history: [{ specs }], edits };
  return { ...row, used: usedDigest(row) };
}

test('採否の時の版と直す前後の版を読み、一部でも欠けるか変われば読めない記録とする', () => {
  const row = request(1, [edit(a, b, '1')], [{ id: 'SPEC-1', version: a }]);
  assert.deepEqual(requestVersions(row), [
    ['SPEC-1', a],
    ['SPEC-1', a],
    ['SPEC-1', b],
  ]);
  assert.equal(soundRequest(row), true);
  assert.equal(soundRequest(request(2, [])), true);
  for (const broken of [{ edits: [] }, { history: [] }, { used: '' }, { edits: null }])
    assert.equal(soundRequest({ ...row, ...broken }), false);
  assert.equal(soundRequest(request(1, [edit(a, 'x', '1')])), false);
  assert.deepEqual(
    [undefined, [], [row], [row, null], null, 'x'].map(unsoundRequests),
    [0, 0, 0, 1, 1, 1],
  );
});

test('変更の理由になる変更要求を順にたどり、残していない変更があれば区別する', () => {
  const range = { specId: 'SPEC-1', from: a, to: c, since: '1' };
  const numbers = (rows, more) => {
    const found = requestIndex({ changeRequests: rows }).reasons({ ...range, ...more });
    return found && [found.requests.map((row) => row.number), found.rest, found.unclear];
  };
  assert.equal(numbers(undefined), null, '変更要求を使わない案件には何も示さない');
  const first = request(1, [edit(a, b, '2')]);
  const second = request(2, [edit(b, c, '3'), edit(d, a, '1'), edit(a, d, '3', 'SPEC-2')]);
  assert.deepEqual(numbers([second, first]), [[1, 2], false, false]);
  assert.deepEqual(numbers([first]), [[1], true, false]);
  assert.deepEqual(numbers([second]), [[2], true, false]);
  assert.deepEqual(numbers([request(3, [])]), [[], true, false]);
  assert.deepEqual(numbers([first, second], { to: d }), [[1, 2], true, false]);
  assert.deepEqual(numbers([first, { ...second, used: '' }]), [[1], true, true]);
});

test('索引を使っても、記録を1件ずつたどった結果と変わらず、記録の検査は1度だけにする', () => {
  // 仕様書1つの変更を、残した順にたどる単純な数え方。
  const walk = (rows, { specId, from, to, since }) => {
    const edits = rows
      .flatMap((row) => row.edits.map((item) => ({ row, item })))
      .filter(({ item }) => item.specId === specId && item.at > since)
      .sort((x, y) => (x.item.at < y.item.at ? -1 : x.item.at > y.item.at ? 1 : 0));
    let version = from;
    let rest = false;
    for (const { item } of edits) {
      if (item.before !== version) rest = true;
      version = item.after;
    }
    return [[...new Set(edits.map(({ row }) => row.number))], rest || version !== to];
  };
  let seed = 7;
  const pick = (items) => items[(seed = (seed * 48271) % 2147483647) % items.length];
  const versions = [a, b, c];
  const specs = ['SPEC-1', 'SPEC-2'];
  const times = ['1', '2', '3', '4', '5'];
  const seen = { true: 0, false: 0 };
  for (let round = 0; round < 300; round++) {
    const rows = Array.from({ length: pick([1, 2, 3]) }, (_, i) =>
      request(
        i + 1,
        Array.from({ length: pick([0, 1, 2, 3]) }, () =>
          edit(pick(versions), pick(versions), pick(times), pick(specs)),
        ),
      ),
    );
    const index = requestIndex({ changeRequests: rows });
    for (const specId of specs)
      for (const since of ['', '2', '5']) {
        const range = { specId, since, from: pick(versions), to: pick(versions) };
        const [numbers, rest] = walk(rows, range);
        const found = index.reasons(range);
        assert.deepEqual([found.requests.map((row) => row.number), found.rest], [numbers, rest]);
        assert.equal(index.untracked(range), rest);
        seen[rest]++;
      }
  }
  assert.ok(seen.true > 50 && seen.false > 50);

  let reads = 0;
  const rows = [request(1, [edit(a, b, '1')]), request(2, [edit(b, c, '2')])].map((row) => {
    const { used, ...rest } = row;
    return Object.defineProperty(rest, 'used', { get: () => (reads++, used) });
  });
  const index = requestIndex({ changeRequests: rows });
  for (let i = 0; i < 50; i++) index.reasons({ specId: 'SPEC-1', from: a, to: c });
  assert.equal(reads, 2);
});

test('ほかの記録から指すための番号・題名・今の採否を返し、読めない記録は含めない', () => {
  const row = { ...request(1, []), history: [{ decision: 'held' }] };
  const shown = [{ id: 'CR-1', number: 1, title: '題名1', status: 'held' }];
  const broken = [null, 'x', { ...row, title: 1 }, { ...row, number: '1' }, { ...row, history: 1 }];
  assert.deepEqual(requestLabels({ changeRequests: [row, ...broken] }), shown);
  assert.deepEqual([requestLabels({}), requestLabels({ changeRequests: null })], [[], []]);
});
