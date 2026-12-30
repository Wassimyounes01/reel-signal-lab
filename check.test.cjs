'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { check, categories } = require('./check.cjs');
const base = { category: 'tutorial', caption: 'Fold an envelope from scrap paper.\n\n#PaperCraft #Envelope #Origami', script: 'word '.repeat(120) };
const fails = (name, patch) => test(name, () => assert.equal(check({ ...base, ...patch }).ok, false));

test('every category including a documented field test passes', () => {
  for (const category of categories) {
    assert.deepEqual(check({ ...base, category, firsthandEvidence: 'Trial recorded in a notebook' }),
      { ok: true, errors: [], words: 120, estimatedSeconds: [43.6, 48], tagCount: 3 });
  }
});
test('boundary pace, holds, CRLF and spoken numbers', () => {
  for (const n of [110, 150]) assert.equal(check({ ...base, script: 'test '.repeat(n) }).ok, true);
  assert.equal(check({ ...base, caption: base.caption.replaceAll('\n', '\r\n'),
    script: 'test '.repeat(109) + '11', spokenRead: 'test '.repeat(109) + 'eleven', pauseSeconds: 2 }).ok, true);
});

for (const [name, t] of Object.entries({ two: '#A #B', four: '#A #B #C #D', duplicate: '#Tea #tea #Mint',
  punctuation: '#A #B #C!', junk: '#viral #Tea #Mint', invisible: '#A #B #C\u200B', digits: '#123 #Tea #B',
  spoof: '#A #Ａ #C' })) fails(name, { caption: 'Words\n\n' + t });
fails('tag hidden in body', { caption: '#More ' + base.caption });
fails('tags with no copy', { caption: '#A #B #C' });
fails('unsupported first person', { script: 'I tested it. ' + base.script });
fails('unverified category', { category: 'field-test' });
fails('unverified offer', { caption: 'Comment ZIP and I’ll send it. ' + base.caption });
fails('silent overrun', { pauseSeconds: 13 });
fails('short', { script: 'a '.repeat(109) });
fails('long', { script: 'a '.repeat(151) });
fails('no stage directions', { script: '[show paper] ' + base.script });
fails('falsely timed', { script: 'other words', spokenRead: base.script });
fails('repeated word masking unrelated timing read', { spokenRead: 'word ' + 'unrelated '.repeat(119) });
fails('unfounded certainty', { script: 'This will go viral. ' + base.script });

test('the sample script has 116 words and three seconds of pauses', () => {
  const sample = require('./examples/draft.json');
  assert.deepEqual(check(sample), { ok: true, errors: [], words: 116, estimatedSeconds: [45.2, 49.4], tagCount: 3 });
});

test('the CLI distinguishes draft issues from unreadable inputs', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'draft-check-')));
  const file = path.join(root, 'draft.json');
  function cli(input) {
    fs.writeFileSync(file, input);
    return spawnSync(process.execPath, [require.resolve('./check.cjs'), file], { encoding: 'utf8', windowsHide: true });
  }
  try {
    const batch = cli(JSON.stringify([base, { ...base, script: 'Short.' }]));
    assert.equal(batch.status, 1);
    assert.deepEqual(JSON.parse(batch.stdout).map(x => x.ok), [true, false]);
    assert.equal(cli('[]').status, 2);
    assert.equal(cli('{"script":"one","script":"two"}').status, 2);
  } finally {
    fs.unlinkSync(file);
    fs.rmdirSync(root);
  }
});
