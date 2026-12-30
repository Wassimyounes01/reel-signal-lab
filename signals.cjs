#!/usr/bin/env node
'use strict';

// Offline, read-only comparisons of operator-supplied observations. No scraping.
const { read, need, InputError } = require('./local-json.cjs');
const HOUR = 3600000, DAY = 24 * HOUR;
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const fields = (x, allowed) => object(x) && Object.keys(x).every(k => allowed.includes(k));
const text = x => typeof x === 'string' && x.length <= 300 && x.trim() && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(x);
const number = x => Number.isFinite(x) && x >= 0 && x <= Number.MAX_SAFE_INTEGER;
function time(s) {
  // Require an unambiguous instant. Date.parse alone silently rolls February 30 into March.
  const m = typeof s === 'string' && /^(\d{4})-(\d\d)-(\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.exec(s);
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 ||
      +m[3] > new Date(Date.UTC(+m[1] + 400, +m[2], 0)).getUTCDate()) return NaN;
  return Date.parse(s);
}

function clock(doc) {
  const stamp = time(doc.asOf);
  need(Number.isFinite(stamp) && stamp <= Date.now(), 'Use an asOf timestamp with a timezone no later than the current clock.');
  return stamp;
}

function count(v) {
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)$/.test(s)) v = Number(s.replaceAll(',', ''));
    else {
      const m = /^(0|[1-9]\d*)(?:\.(\d{1,6}))?\s*([KM])$/i.exec(s);
      if (!m) return null;
      const unit = m[3].toUpperCase() === 'K' ? 1000 : 1000000;
      const step = unit / 10 ** (m[2]?.length || 0);
      const display = Number(m[1]) * unit + Number(m[2] || 0) * step;
      if (step < 1 || !Number.isSafeInteger(display + step)) return null;
      // Union of nearest-unit rounding (including ties) and truncation.
      return { low: Math.max(0, Math.ceil(display - step / 2)), display, high: display + step - 1 };
    }
  }
  return Number.isSafeInteger(v) && v >= 0 ? { low: v, display: v, high: v } : null;
}

function identify(row) {
  if (!object(row) || typeof row.url !== 'string') return null;
  const m = /^https:\/\/(?:(?:www|m)\.)?instagram\.com\/(?:([a-z0-9._]{1,30})\/)?reels?\/([a-z0-9_-]{1,40})\/?(?:[?#].*)?$/i.exec(row.url.trim());
  if (!m) return null;
  return { url: 'https://www.instagram.com/reel/' + m[2] + '/', owner: m[1]?.toLowerCase() };
}

function cohort(doc) {
  const a = doc.age;
  if (fields(a, ['minDays', 'maxDays']) && [a.minDays, a.maxDays].every(x => Number.isSafeInteger(x) && x >= 0)
      && a.minDays <= a.maxDays) return 'snapshot';
  need(fields(a, ['checkpointHours']) && Number.isSafeInteger(a.checkpointHours * HOUR)
    && Number.isSafeInteger(a.checkpointHours) && a.checkpointHours > 0, 'Declare minDays and maxDays or one checkpointHours age.');
  need(!doc.publicUnverified, 'Public unverified rows require one common snapshot window.');
  return 'checkpoint';
}

const ROW = ['creator', 'url', 'publishedAt', 'observedAt', 'views', 'pinned', 'paid', 'noPaidDisclosure', 'ambiguous'];
function inspect(row, ref, doc, mode, asOf) {
  if (!fields(row, ROW)) return 'unexpected-fields';
  const creator = typeof row.creator === 'string' && row.creator.trim().replace(/^@/, '').toLowerCase();
  if (!creator || !/^[a-z0-9_](?:[a-z0-9._]{0,28}[a-z0-9_])?$/.test(creator) || creator.includes('..') ||
      (ref.owner && ref.owner !== creator)) return 'invalid-creator';
  if (row.paid === true) return 'paid';
  if (row.pinned === true) return 'pinned';
  if (row.pinned !== false && !(doc.publicUnverified && row.pinned === 'not-shown')) return 'pin-unknown';
  if (row.ambiguous !== false) return 'ambiguous';
  if (doc.publicUnverified) {
    if (row.paid !== null || row.noPaidDisclosure !== true) return 'public-disclosure-unverified';
  } else if (row.paid !== false || (row.noPaidDisclosure !== undefined && row.noPaidDisclosure !== true)) {
    return 'promotion-unverified';
  }
  const published = time(row.publishedAt);
  const observed = row.observedAt === undefined && mode === 'snapshot' ? asOf : time(row.observedAt);
  if (!Number.isFinite(published) || !Number.isFinite(observed) || observed > asOf || published > observed) return 'invalid-time';
  const age = observed - published, ageDays = Math.floor(age / DAY);
  if (mode === 'snapshot') {
    if (observed !== asOf) return 'different-snapshot';
    if (ageDays < doc.age.minDays || ageDays > doc.age.maxDays) return 'outside-window';
  } else if (age !== doc.age.checkpointHours * HOUR) return 'off-checkpoint';
  const views = count(row.views);
  if (!views) return 'invalid-views';
  return { creator, url: ref.url, publishedAt: new Date(published).toISOString(), observedAt: new Date(observed).toISOString(),
    ageDays, views, promotion: doc.publicUnverified ? 'unknown' : 'operator-declared-unpaid' };
}

// Sort each endpoint once. Skip the candidate's own rank when finding the middle of the peers.
const endpoints = ['low', 'display', 'high'];
function leaveOneOut(rows) {
  const sorted = endpoints.map(k => {
    const list = [...rows].sort((a, b) => a.views[k] - b.views[k]);
    const rank = new Map(list.map((r, i) => [r, i]));
    return row => {
      const at = i => list[i + Number(i >= rank.get(row))].views[k];
      const middle = (list.length - 2) / 2;
      return [k, at(Math.floor(middle)) / 2 + at(Math.ceil(middle)) / 2];
    };
  });
  return row => Object.fromEntries(sorted.map(measure => measure(row)));
}

function outliers(doc) {
  need(fields(doc, ['schema', 'asOf', 'age', 'publicUnverified', 'minPeers', 'minMultiple', 'rows']) &&
    doc.schema === 'ig-reel-signals-v1' && Array.isArray(doc.rows), 'Use ig-reel-signals-v1 with rows.');
  const { minPeers = 5, minMultiple = 3, publicUnverified = false } = doc;
  need(typeof publicUnverified === 'boolean' && Number.isSafeInteger(minPeers) && minPeers >= 3 &&
    Number.isFinite(minMultiple) && minMultiple > 1, 'Use boolean publicUnverified, at least 3 peers and a multiple above 1.');
  const asOf = clock(doc), mode = cohort(doc);
  const seen = new Map(), groups = new Map(), excluded = [], results = [];
  doc.rows.forEach((row, i) => {
    const ref = identify(row);
    if (!ref) { excluded.push({ row: i + 1, reason: 'invalid-reel-url' }); return; }
    const found = inspect(row, ref, doc, mode, asOf);
    if (!seen.has(ref.url)) seen.set(ref.url, []);
    seen.get(ref.url).push({ row: i + 1, found });
  });
  for (const [url, entries] of seen) {
    const first = entries[0].found, key = JSON.stringify(first);
    const conflict = entries.some(e => JSON.stringify(e.found) !== key);
    for (const e of entries) {
      const reason = conflict ? 'conflicting-duplicate' : typeof first === 'string' ? first : e !== entries[0] ? 'duplicate' : null;
      if (reason) { excluded.push({ row: e.row, url, reason }); continue; }
      if (!groups.has(first.creator)) groups.set(first.creator, []);
      groups.get(first.creator).push(first);
    }
  }
  for (const rows of groups.values()) {
    const peers = rows.length - 1, median = peers >= minPeers ? leaveOneOut(rows) : null;
    for (const row of rows) {
      const peerMedian = median?.(row) ?? null;
      const multiple = peerMedian?.low > 0 ? {
        low: row.views.low / peerMedian.high, display: row.views.display / peerMedian.display, high: row.views.high / peerMedian.low
      } : null;
      const status = !median ? 'insufficient-peers' : !multiple ? 'zero-baseline' :
        multiple.low >= minMultiple ? 'outlier' : multiple.high < minMultiple ? 'below-threshold' : 'uncertain-rounding';
      results.push({ ...row, peers, peerMedian, multiple, status });
    }
  }
  return { schema: 'ig-reel-report-v1', asOf: doc.asOf, mode, age: doc.age, minPeers, minMultiple,
    promotion: publicUnverified ? 'unknown' : 'operator-declared-unpaid',
    scope: 'Within-creator public view comparisons. K/M bounds allow rounding or truncation. Age mix, promotion and distribution may differ.',
    received: doc.rows.length, creators: groups.size, results, excluded: excluded.sort((a, b) => a.row - b.row) };
}

function forecast(doc) {
  need(fields(doc, ['schema', 'asOf', 'entries']) && doc.schema === 'ig-topic-forecast-v1' &&
    Array.isArray(doc.entries), 'Use ig-topic-forecast-v1 with entries.');
  const asOf = clock(doc), ids = new Set(), targets = new Set();
  const results = doc.entries.map((entry, i) => {
    const label = 'Entry ' + (i + 1) + '. ';
    need(fields(entry, ['id', 'topic', 'metric', 'asOf', 'baseline', 'direction', 'horizonHours', 'actual']),
      label + 'Unexpected forecast fields.');
    const { id, topic, metric, direction, baseline, horizonHours, actual } = entry;
    const declared = time(entry.asOf), due = declared + horizonHours * HOUR;
    need([id, topic, metric].every(text) && ['up', 'down', 'flat'].includes(direction) && number(baseline) &&
      declared <= asOf && Number.isSafeInteger(horizonHours) && horizonHours > 0 && Number.isFinite(new Date(due).getTime()),
      label + 'Require an ID, topic, metric, nonnegative baseline, past declaration, positive whole horizonHours and up, down or flat.');
    const target = JSON.stringify([topic, metric].map(s => s.normalize('NFKC').trim().toLowerCase()).concat(declared, due));
    need(!ids.has(id.trim()) && !targets.has(target), label + 'Duplicate ID or same forecast target.');
    ids.add(id.trim());
    targets.add(target);
    const result = { id, topic, metric, asOf: entry.asOf, baseline, direction, horizonHours,
      dueAt: new Date(due).toISOString(), status: 'hold', actual: null, observedDirection: null, delta: null };
    if (asOf < due) return result;
    if (actual == null) return { ...result, status: 'awaiting-actual' };
    need(fields(actual, ['value', 'observedAt']) && number(actual.value) && Number.isFinite(time(actual.observedAt)),
      label + 'Supply an actual value with its observation timestamp, or omit actual.');
    if (time(actual.observedAt) !== due) return { ...result, status: 'off-horizon' };
    const delta = actual.value - baseline, observedDirection = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
    return { ...result, status: observedDirection === direction ? 'hit' : 'miss', actual: actual.value, observedDirection, delta };
  });
  return { schema: 'ig-topic-review-v1', asOf: doc.asOf, results,
    hits: results.filter(r => r.status === 'hit').length, misses: results.filter(r => r.status === 'miss').length,
    scope: 'Self-declared baseline and timestamp. Preserve the original forecast separately. Only exact-horizon observations are scored.' };
}

function run(argv) {
  const usage = 'node signals.cjs outliers <snapshot.json> | forecast <ledger.json>. See README.md.';
  if (argv.length === 1 && argv[0] === '--help') return { usage };
  need(argv.length === 2 && ['outliers', 'forecast'].includes(argv[0]), usage);
  const data = read(argv[1]);
  return argv[0] === 'outliers' ? outliers(data) : forecast(data);
}
if (require.main === module) {
  try { console.log(JSON.stringify(run(process.argv.slice(2)), null, 2)); }
  catch (e) { console.error(e instanceof InputError ? e.message : 'Unreadable or invalid local JSON.'); process.exitCode = 1; }
}
module.exports = { outliers, forecast, run };
