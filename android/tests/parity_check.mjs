// Compare the App's JavaScript translation engine against the ORIGINAL Python server.py.
// First run: python tests/parity_ref.py
// Then:      node tests/parity_check.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const assets = path.join(root, 'app/src/main/assets/app');

// Minimal browser-like globals for Node
globalThis.window = globalThis;
let historyStore = '[]';
globalThis.AnimaNative = {
  loadHistory: () => historyStore,
  saveHistory: (s) => { historyStore = s; },
  httpGet: () => { throw new Error('offline parity test must not call network'); }
};
vm.runInThisContext(fs.readFileSync(path.join(assets, 'data/anima_dict.js'), 'utf8'), { filename: 'anima_dict.js' });
vm.runInThisContext(fs.readFileSync(path.join(assets, 'engine.js'), 'utf8'), { filename: 'engine.js' });
const Engine = globalThis.AnimaEngine;

function normalize(record) {
  const rec = { ...record };
  for (const k of ['id', 'time', 'elapsed_ms', 'starred']) delete rec[k];
  return rec;
}

function diff(a, b, p = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return `${p}: js=${JSON.stringify(a)} python=${JSON.stringify(b)}`;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const d = diff(a[k], b[k], p ? `${p}.${k}` : k);
    if (d) return d;
  }
  return `${p}: differs`;
}

const cases = JSON.parse(fs.readFileSync(path.join(here, 'parity_cases.json'), 'utf8'));
const ref = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'python_ref.json'), 'utf8'));
assert.equal(ref.length, cases.length);

let failures = 0;
for (let i = 0; i < cases.length; i++) {
  historyStore = '[]';
  const c = cases[i];
  const r = ref[i];
  assert.equal(r.name, c.name);
  const jsRes = await Engine.runTranslation(c.payload);
  if (r.ok !== jsRes.ok) {
    console.log('FAIL', c.name, 'ok mismatch', jsRes.ok, r.ok);
    failures++; continue;
  }
  if (!r.ok) {
    if (jsRes.error !== r.error) { console.log('FAIL', c.name, 'error mismatch', jsRes.error, '!=', r.error); failures++; }
    continue;
  }
  const d = diff(normalize(jsRes.result), r.result, 'result');
  if (d) {
    console.log('FAIL', c.name, '→', d);
    failures++;
  }
}
console.log(`parity: ${cases.length - failures}/${cases.length} cases identical to upstream Python (offline engine)`);

// Extra sanity checks for the added common characters / aliases (not part of upstream parity)
const extraChecks = [
  ['五条悟', 'gojo satoru, jujutsu kaisen'],
  ['宿傩', 'ryoumen sukuna (jujutsu kaisen), jujutsu kaisen'],
  ['丹恒', 'dan heng (honkai: star rail), honkai: star rail'],
  ['昔涟', 'cyrene (honkai: star rail), honkai: star rail'],
  ['纳西妲', 'nahida (genshin impact), genshin impact'],
  ['灶门炭治郎', 'kamado tanjirou, kimetsu no yaiba'],
  ['阿尼亚', 'anya (spy x family), spy x family'],
  ['空条承太郎', 'kujo jotaro, jojo no kimyou na bouken'],
  ['洁世一', 'isagi yoichi, blue lock'],
  ['路飞', 'monkey d. luffy, one piece'],
  ['利威尔', 'levi (shingeki no kyojin), shingeki no kyojin']
];
let extraOk = 0;
for (const [zh, en] of extraChecks) {
  historyStore = '[]';
  const r = await Engine.runTranslation({ text: zh, mode: 'raw_only', engine: 'offline' });
  assert.ok(r.ok);
  assert.ok(r.result.positive.includes(en), `${zh} → expected ${en}, got ${r.result.positive}`);
  extraOk++;
}
console.log(`added characters/aliases recognized by translator dictionary: ${extraOk}/${extraChecks.length}`);
if (failures) process.exit(1);
console.log('PARITY OK');
