'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { outliers, forecast } = require('./signals.cjs');

const HOUR = 3600000, anchor = '2025-07-01T12:00:00Z';
const when = hours => new Date(Date.parse(anchor) + hours * HOUR).toISOString();
function row(id, views, creator = 'demo') {
  return { creator, url: 'https://www.instagram.com/reel/' + id + '/', publishedAt: when(-14 * 24),
    views, pinned: false, paid: false, ambiguous: false };
}
function batch(views = [1000, 2000, 3000, 4000, 5000, 9000]) {
  return { schema: 'ig-reel-signals-v1', asOf: anchor, age: { minDays: 7, maxDays: 35 },
    rows: views.map((v, i) => row('R' + i, v)) };
}
const last = values => outliers(batch(values)).results.at(-1);
const entry = { id: 'test', topic: 'Animation', metric: 'Weekly mentions', asOf: when(-168),
  baseline: 10, direction: 'up', horizonHours: 168, actual: { observedAt: anchor, value: 15 } };
const ledger = (...entries) => ({ schema: 'ig-topic-forecast-v1', asOf: anchor, entries });

test('each creator has a separate leave-one-out baseline, including ties and even peer counts', () => {
  const doc = batch();
  doc.rows.push(...Array.from({ length: 7 }, (_, i) => row('B' + i, [2, 2, 2, 3, 4, 5, 10][i], 'SMALL')));
  doc.rows[5].creator = 'DEMO';
  const report = outliers(doc);
  assert.equal(report.creators, 2);
  assert.equal(report.results[5].peers, 5);
  assert.equal(report.results[5].peerMedian.display, 3000);
  assert.equal(report.results[5].multiple.display, 3);
  assert.equal(report.results[5].status, 'outlier');
  assert.equal(report.results.at(-1).peerMedian.display, 2.5);
  assert.equal(report.results.at(-1).multiple.display, 4);
  for (let n = 6; n <= 32; n++) {
    const values = Array.from({ length: n }, (_, i) => (i * 17 + n * 13) % 11 + 1);
    const { results } = outliers(batch(values));
    results.forEach((r, i) => {
      const peers = values.filter((_, j) => j !== i).sort((a, b) => a - b), m = (peers.length - 1) / 2;
      assert.equal(r.peerMedian.display, (peers[Math.floor(m)] + peers[Math.ceil(m)]) / 2);
    });
  }
});

test('snapshot uses inclusive completed days, one clock and real calendar timestamps', () => {
  const doc = batch();
  [7, 35, 35.99, 6.99, 36, 11].forEach((d, i) => { doc.rows[i].publishedAt = when(-24 * d); });
  doc.rows[5].observedAt = when(-1);
  doc.rows.push({ ...row('year', 20), publishedAt: '2025-02-30T00:00:00Z' },
    { ...row('clock', 80), publishedAt: '2025-06-20' });
  const report = outliers(doc);
  assert.deepEqual(report.results.map(r => r.ageDays), [7, 35, 35]);
  assert.deepEqual(report.excluded.map(e => e.reason),
    ['outside-window', 'outside-window', 'different-snapshot', 'invalid-time', 'invalid-time']);
  assert.ok(report.results.every(r => r.status === 'insufficient-peers' && r.multiple === null));
  for (const age of [null, {}, { minDays: 35, maxDays: 7 }, { ...doc.age, checkpointHours: 24 }]) {
    assert.throws(() => outliers({ ...doc, age }), /minDays/);
  }
});

test('matched checkpoints permit different publication dates but reject drifting or future observations', () => {
  const doc = batch();
  doc.age = { checkpointHours: 168 };
  doc.rows.forEach((r, i) => { r.publishedAt = when(-168 - i); r.observedAt = when(-i); });
  doc.rows[0].observedAt = '2025-07-01T08:00:00-04:00';
  doc.rows.push({ ...row('later', 12), observedAt: when(-167) }, row('missing', 200),
    { ...row('future', 99), publishedAt: when(-167), observedAt: when(1) });
  const report = outliers(doc);
  assert.equal(report.results.at(-1).status, 'outlier');
  assert.deepEqual(report.excluded.map(e => e.reason), ['off-checkpoint', 'invalid-time', 'invalid-time']);
  assert.throws(() => outliers({ ...doc, publicUnverified: true }), /common snapshot/);
});

test('paid, pinned, missing, inconsistent or ambiguous observations cannot become peers', () => {
  const doc = batch();
  const invalid = [{ paid: true }, { pinned: true }, { paid: null }, { pinned: null }, { ambiguous: true },
    { ambiguous: undefined }, { views: null }, { views: -1 }, { views: '1,2K' }, { views: '1.1234K' },
    { views: Number.MAX_SAFE_INTEGER + 1 }, { views: '1.2B' }, { noPaidDisclosure: false }, { unexpected: true },
    { creator: 'another user' }, { url: 'https://instagram.com/other/reel/something/' }];
  doc.rows.unshift(...invalid.map((change, i) => ({ ...row('X' + i, 999999), ...change })));
  const { excluded, results } = outliers(doc);
  assert.equal(excluded.length, invalid.length);
  assert.equal(results.length, 6);
  assert.equal(results.at(-1).multiple.display, 3);
  assert.equal(last([0, 0, 0, 1, 2, 9]).status, 'zero-baseline');
  assert.equal(last([0, 0, 0, 1, 2, 9]).multiple, null);
  assert.equal(last([1, 2, 3, 4, 99999]).status, 'insufficient-peers');
  assert.throws(() => outliers({ ...batch(), minPeers: 2 }));
});

test('public mode retains unknown promotion only after an explicit disclosure and pin check', () => {
  const doc = batch();
  doc.publicUnverified = true;
  doc.rows.forEach(r => Object.assign(r, { paid: null, noPaidDisclosure: true, pinned: 'not-shown' }));
  const r = doc.rows[0];
  doc.rows.push(...[{ paid: true }, { paid: false }, { paid: undefined }, { pinned: true }, { pinned: null },
    { noPaidDisclosure: undefined }, { noPaidDisclosure: false }, { ambiguous: true }]
    .map((change, i) => ({ ...r, url: row('H' + i, 1).url, ...change })));
  const report = outliers(doc);
  assert.equal(report.promotion, 'unknown');
  assert.equal(report.excluded.length, 8);
  assert.equal(report.results.at(-1).status, 'outlier');
  assert.ok(report.results.every(x => x.promotion === 'unknown'));
  assert.equal(outliers({ ...doc, publicUnverified: false }).results.length, 0);
});

test('K and M precision changes the decision, including when only the reference group is rounded', () => {
  const peers = [1000, 1000, 1000, 1000, 1000];
  const near = last([...peers, '3.0K']);
  assert.deepEqual(near.views, { low: 2950, display: 3000, high: 3099 });
  assert.equal(near.status, 'uncertain-rounding');
  assert.equal(last([...peers, '3.1k']).status, 'outlier');
  assert.equal(last([...peers, '2.9K']).status, 'below-threshold');
  assert.equal(last([...peers, '3,000']).status, 'outlier');
  assert.deepEqual(last([...peers, '1.50M']).views, { low: 1495000, display: 1500000, high: 1509999 });
  const uncertain = last([...Array(5).fill('1.0K'), 3000]);
  assert.equal(uncertain.status, 'uncertain-rounding');
  assert.equal(uncertain.multiple.low, 3000 / 1099);
  assert.equal(uncertain.multiple.high, 3000 / 950);
});

test('duplicates collapse across URL and handle aliases, conflicts quarantine every copy regardless of order', () => {
  const doc = batch();
  doc.rows.push({ ...row('R0', '1,000', 'DEMO'), url: 'https://m.instagram.com/demo/reels/R0/?ignored=1' });
  assert.equal(outliers(doc).excluded[0].reason, 'duplicate');
  assert.equal(outliers(doc).results.at(-1).peers, 5);
  for (const change of [{ views: '1K' }, { creator: 'other' }, { paid: true }, { publishedAt: when(-312) }]) {
    const rows = [...doc.rows, { ...row('R0', 1000), ...change }];
    for (const list of [rows, [...rows].reverse()]) {
      const result = outliers({ ...doc, rows: list });
      assert.equal(result.results.length, 5);
      assert.equal(result.excluded.filter(r => r.reason === 'conflicting-duplicate').length, 3);
      assert.ok(result.results.every(r => r.multiple === null));
    }
  }
});

test('future outcomes stay hidden until due, even with an actual already supplied', () => {
  const report = forecast({ ...ledger(entry), asOf: when(-1) });
  assert.equal(report.results[0].status, 'hold');
  assert.equal(report.results[0].actual, null);
  assert.equal(report.results[0].observedDirection, null);
  assert.equal(report.results[0].delta, null);
  assert.equal(report.hits + report.misses, 0);
  assert.throws(() => forecast({ ...ledger(entry), asOf: '2999-01-01T00:00:00Z' }));
});

test('forecasts score only fixed-horizon measurements, including flat, zero and adverse results', () => {
  const cases = [
    ['up', 15, 0], ['down', 0, 0], ['flat', 10, 0], ['up', 9, 0], ['flat', 10, 1],
    ['up', 20, -1], ['up', null, 0]
  ];
  const report = forecast({ ...ledger(...cases.map(([direction, value, offset], i) => ({
    ...entry, topic: 'Subject ' + i, id: 'id' + i, direction,
    actual: value === null ? null : { observedAt: when(offset), value }
  }))), asOf: when(24) });
  assert.equal(report.hits, 3);
  assert.equal(report.misses, 1);
  assert.deepEqual(report.results.map(r => r.status), ['hit','hit','hit','miss','off-horizon','off-horizon','awaiting-actual']);
  assert.equal(report.results[1].delta, -10);
  assert.equal(report.results[3].observedDirection, 'down');
  assert.equal(report.results[4].actual, null);
});

test('invalid forecasts and repeated targets cannot pad the score', () => {
  for (const change of [{ direction: 'maybe' }, { baseline: null }, { baseline: '10' }, { horizonHours: 0 },
    { asOf: when(1) }, { confidence: 1 }, { actual: { observedAt: anchor, value: -1 } }]) {
    assert.throws(() => forecast(ledger({ ...entry, ...change })));
  }
  assert.throws(() => forecast(ledger(entry, { ...entry, id: 'second', topic: 'ANIMATION', direction: 'down' })), /Duplicate/);
  assert.throws(() => forecast(ledger(entry, { ...entry, topic: 'different' })), /Duplicate/);
});

test('real CLI reads synthetic files without changes, rejects duplicate JSON keys and suppresses parser details', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'signals-test-')));
  const file = path.join(root, 'private-test.json');
  t.after(() => { fs.unlinkSync(file); fs.rmdirSync(root); });
  function cli(cmd, input, expected = 0) {
    const body = typeof input === 'string' ? input : JSON.stringify(input);
    fs.writeFileSync(file, body);
    const p = spawnSync(process.execPath, [path.join(__dirname, 'signals.cjs'), cmd, file], { encoding: 'utf8', windowsHide: true });
    assert.equal(p.status, expected, p.stderr);
    assert.equal(fs.readFileSync(file, 'utf8'), body);
    assert.equal(expected ? p.stdout : p.stderr, '');
    assert.doesNotMatch(p.stderr, /private-test/);
    return expected ? p.stderr : JSON.parse(p.stdout);
  }
  assert.deepEqual(cli('outliers', batch()), outliers(batch()));
  assert.deepEqual(cli('forecast', ledger(entry)), forecast(ledger(entry)));
  assert.match(cli('outliers', '{"paid":true,"p\\u0061id":false}', 1), /Duplicate/);
  assert.match(cli('forecast', '{"private-test":', 1), /invalid local JSON/);
  assert.deepEqual(fs.readdirSync(root), ['private-test.json']);
});

test('sample files reproduce the guide and a rounded count can change the verdict', () => {
  const sample = structuredClone(require('./examples/snapshot.json'));
  const report = outliers(sample);
  assert.deepEqual(report.excluded.map(e => e.reason), ['pinned']);
  assert.equal(report.results.at(-1).multiple.display, 3.6);
  sample.rows[5].views = '3.0K';
  assert.equal(outliers(sample).results.at(-1).status, 'uncertain-rounding');
  assert.deepEqual(forecast(require('./examples/forecast.json')).results.map(x => x.status), ['hit', 'miss', 'hold']);
});
