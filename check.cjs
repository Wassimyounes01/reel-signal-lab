#!/usr/bin/env node
'use strict';

// House style for a short scripted clip. The evidence fields are editorial reminders.
const { read, InputError } = require('./local-json.cjs');
const categories = ['tutorial', 'comparison', 'field-test', 'explainer', 'behind-the-scenes'];
const generic = new Set(['#viral', '#fyp', '#explore', '#explorepage', '#trending',
  '#reels', '#foryou', '#foryoupage', '#instagood']);
const body = value => typeof value === 'string' ? value.trim().replace(/\r\n?/g, '\n') : '';
const tokens = str => str.toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) || [];
const normalize = text => text.normalize('NFKC').toLowerCase();

function check(packet) {
  if (!packet || typeof packet !== 'object' || Array.isArray(packet)) {
    throw new InputError('Supply a draft object or a nonempty array of drafts.');
  }
  const errors = [];
  const caption = body(packet.caption), script = body(packet.script);
  if (!categories.includes(packet.category)) errors.push('Choose a supported category.');
  const split = caption.split('\n');
  const last = split.pop() || '';
  const tags = last.match(/\S+/gu) || [];
  if (split.at(-1) !== '' || !/\p{L}/u.test(split.join(''))) {
    errors.push('Separate caption text and tags with a blank line.');
  }
  if (tags.length !== 3 || tags.some(t => !/^#[\p{L}\p{N}_]+$/u.test(t) || !/\p{L}/u.test(t)) ||
      (normalize(caption).match(/#/gu) || []).length !== 3 || new Set(tags.map(normalize)).size !== 3) {
    errors.push('Use exactly three distinct hashtags on the final line.');
  }
  if (tags.some(t => generic.has(normalize(t)))) errors.push('Replace generic tags with specific topics.');
  const both = caption + '\n' + script;
  if (/[#＃]/u.test(script) || !script || /(^|\n)\s*(?:caption|script|voiceover|hook|timestamp|source|shot|cta|proof|b-roll)\s*[:：]|https?:\/\/|^\s*\d{1,2}:\d\d|[\[\]\x60]|\*\*/imu.test(both)) {
    errors.push('Remove labels, links and production notes. Keep a plain spoken script.');
  }
  if (/[\u200b\u2060\ufeff\u202a-\u202e]/u.test(both)) errors.push('Remove invisible formatting.');
  if (/\b(?:guarantee(?:s|d)? (?:to go viral|reach|virality|more views)|will go viral|guaranteed viral|algorithm will push)\b/i.test(both)) {
    errors.push('Remove promises of guaranteed reach.');
  }
  if ((packet.category === 'field-test' || /\b(?:i|we) (?:just )?(?:tested|tried|ran|built|installed|printed|measured|downloaded)\b/i.test(both)) &&
      !body(packet.firsthandEvidence)) errors.push('Add firsthandEvidence for the first-person claim.');
  if (/\b(?:I['’]ll (?:DM|send)|comment.{0,30}(?:send|DM)|link in (?:my )?bio)\b/i.test(both) &&
      !body(packet.deliveryEvidence)) errors.push('Add deliveryEvidence for the offer.');
  const pauses = packet.pauseSeconds ?? 0;
  if (!Number.isFinite(pauses) || pauses < 0 || pauses > 60) errors.push('Check pauseSeconds.');
  const readText = packet.spokenRead === undefined ? script : body(packet.spokenRead);
  const words = tokens(readText).length;
  if (packet.spokenRead !== undefined) {
    // Count repeated words separately. A single matching word cannot stand in for a whole script.
    const original = tokens(script), expanded = new Map();
    for (const word of tokens(readText)) expanded.set(word, (expanded.get(word) || 0) + 1);
    let shared = 0;
    for (const word of original) {
      if (expanded.get(word) > 0) {
        shared++;
        expanded.set(word, expanded.get(word) - 1);
      }
    }
    if (!original.length || shared / original.length < 0.75) errors.push('Timing read differs from the script.');
  }
  const hold = Number.isFinite(pauses) ? pauses : 0;
  const fast = 60 * words / 165 + hold, slow = 60 * words / 150 + hold;
  if (fast < 40 || slow > 60 || !words) errors.push('Script falls outside the 40–60 second window.');
  return { ok: errors.length === 0, errors, words,
    estimatedSeconds: [fast, slow].map(x => +x.toFixed(1)), tagCount: tags.length };
}

module.exports = { check, categories };
if (require.main === module) {
  const usage = 'node check.cjs <draft.json>';
  try {
    if (process.argv.length !== 3) throw new InputError(usage);
    if (process.argv[2] === '--help') console.log(usage);
    else {
      const data = read(process.argv[2]);
      const rows = Array.isArray(data) ? data : [data];
      if (!rows.length) throw new InputError('Supply at least one draft.');
      const results = rows.map(check);
      console.log(JSON.stringify(results, null, 2));
      if (results.some(x => !x.ok)) process.exitCode = 1;
    }
  } catch (e) {
    console.error(e instanceof InputError ? e.message : 'Unreadable or invalid local JSON.');
    process.exitCode = 2;
  }
}
