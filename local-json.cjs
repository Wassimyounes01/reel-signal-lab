'use strict';
const fs = require('node:fs');
const path = require('node:path');

class InputError extends Error {}
function need(ok, message) { if (!ok) throw new InputError(message); }

function read(file) {
  need(typeof file === 'string' && /\.json$/i.test(file) && !/^[\\/]{2}|^[a-z][\w+.-]*:\/\//i.test(file),
    'Use a local JSON file.');
  const full = path.resolve(file), root = path.parse(full).root;
  need(!/^[\\/]{2}/.test(root) && !full.slice(root.length).includes(':'), 'Use a local JSON file.');
  let current = root, stat;
  for (const part of full.slice(root.length).split(path.sep)) {
    stat = fs.lstatSync(current = path.join(current, part));
    need(!stat.isSymbolicLink(), 'Use a direct path without links.');
  }
  need(stat.isFile() && stat.size <= 4 * 1024 * 1024, 'Use a JSON file up to 4 MiB.');
  const body = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(full));
  const data = JSON.parse(body);
  // JSON.parse accepts repeated keys. Never let a second flag or timestamp replace the first.
  const stack = [];
  for (const [token] of body.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    if (token === '{') stack.push(new Set());
    else if (token === '}') stack.pop();
    else if (token.endsWith(':')) {
      const k = JSON.parse(token.slice(0, -1));
      need(!stack.at(-1).has(k), 'Duplicate JSON field.');
      stack.at(-1).add(k);
    }
  }
  return data;
}

module.exports = { read, need, InputError };
