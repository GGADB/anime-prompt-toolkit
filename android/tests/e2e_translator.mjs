// End-to-end test for the restyled translator page (offline engine + mocked native bridge).
// Run: node tests/e2e_translator.mjs
import { launchPage, fileUrl } from './cdp.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'shots');
mkdirSync(shots, { recursive: true });

const page = await launchPage({ width: 412, height: 915, port: 9346 });
async function waitFor(expr, timeout = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await page.eval(expr)) return;
    await sleep(60);
  }
  throw new Error('waitFor timeout: ' + expr);
}

try {
  // Bridge stub: mimics the Android AnimaNative JS interface before page scripts run.
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__store = '[]';
    window.__copied = '';
    window.__httpCalls = [];
    window.__httpMode = 'google-ok';
    window.AnimaNative = {
      loadHistory: function () { return window.__store; },
      saveHistory: function (s) { window.__store = s; },
      copyText: function (t) { window.__copied = t; return true; },
      beginTranslation: function(url, ms) { this.pending = this.httpGet(url, ms); },
      translationResult: function() { return this.pending; },
      cancelTranslation: function() { this.pending = null; },
      httpGet: function (url, timeoutMs) {
        window.__httpCalls.push(url);
        if (url.indexOf('translate.googleapis.com') !== -1) {
          if (window.__httpMode === 'google-ok' || window.__httpMode === 'mymemory-ok') {
            return JSON.stringify({ ok: true, body: JSON.stringify([[[ 'a girl standing under the starry sky, gentle smile', '原文', null, null, 10 ]]]) });
          }
          return JSON.stringify({ ok: false, error: 'mock google down' });
        }
        if (url.indexOf('api.mymemory.translated.net') !== -1) {
          return JSON.stringify({ ok: true, body: JSON.stringify({ responseData: { translatedText: 'a girl standing under the starry sky, gentle smile' } }) });
        }
        return JSON.stringify({ ok: false, error: 'unexpected url' });
      }
    };
  ` });
  await page.goto(fileUrl(path.join(root, 'app/src/main/assets/app/translator.html')));

  // 1. Initial state
  let info = JSON.parse(await page.eval(`JSON.stringify({
    stat: document.getElementById('dictStat').innerText,
    examples: document.querySelectorAll('.ex-chip').length,
    resultHidden: document.getElementById('resultCard').classList.contains('hidden'),
    hist: document.getElementById('histList').innerText,
    sw: document.documentElement.scrollWidth, vw: innerWidth, vh: innerHeight,
    modes: Array.from(document.getElementById('modeSelect').options).map(o => o.value),
    engines: Array.from(document.getElementById('engineSelect').options).map(o => o.value)
  })`));
  assert.match(info.stat, /词库 2869 条/);
  assert.equal(info.examples, 4);
  assert.ok(info.resultHidden);
  assert.match(info.hist, /还没有翻译记录/);
  assert.equal(info.sw, info.vw);
  assert.deepEqual(info.modes, ['official_sfw', 'anime_sfw', 'nsfw_adult', 'nsfw_yuri', 'raw_only']);
  assert.deepEqual(info.engines, ['auto', 'google', 'mymemory', 'offline']);
  await page.screenshot(path.join(shots, 'translator-01-initial.png'));
  console.log('PASS translator initial state');
  assert.equal(await page.eval("document.getElementById('engineSelect').value"), 'offline');
  await page.eval(`document.getElementById('zhInput').value='森林里有一只正在看天空的小猫';
    document.getElementById('engineSelect').value='auto';
    document.getElementById('translateBtn').click();`);
  assert.equal(await page.eval('window.__httpCalls.length'),0);
  assert.equal(await page.eval("document.getElementById('permission').classList.contains('hidden')"),false);
  await page.eval(`document.getElementById('acceptNet').click();
    window.origGet = window.AnimaNative.httpGet;
    window.AnimaNative.httpGet = function(url){window.__httpCalls.push(url);return null};
    document.getElementById('translateBtn').click();
    document.getElementById('cancelNet').click();`);
  await waitFor("!document.getElementById('translateBtn').disabled");
  assert.equal(await page.eval('window.__httpCalls.length'),1);
  assert.equal(await page.eval('window.__store'),'[]');
  await page.eval(`window.AnimaNative.httpGet=window.origGet;window.__httpCalls=[];
    document.getElementById('engineSelect').value='offline';
    document.getElementById('engineSelect').onchange();`);
  console.log('PASS offline default, consent and cancellation without fallback');

  // 2. Offline translate the first example (written from scratch UI → engine → output)
  await page.eval(`document.querySelector('.ex-chip').click(); document.getElementById('engineSelect').value='offline'; document.getElementById('translateBtn').click();`);
  await waitFor(`!document.getElementById('resultCard').classList.contains('hidden') && !document.getElementById('translateBtn').disabled`);
  info = JSON.parse(await page.eval(`JSON.stringify({
    input: document.getElementById('zhInput').value,
    pos: document.getElementById('posOut').value,
    neg: document.getElementById('negOut').value,
    badge: document.getElementById('engineBadge').innerText,
    summary: document.getElementById('breakdownSummary').innerText,
    matched: document.getElementById('matchedPills').textContent,
    histCount: document.getElementById('histCount').innerText,
    histItems: document.querySelectorAll('.hist-item').length,
    toast: document.getElementById('toast').innerText
  })`));
  assert.match(info.input, /流萤/);
  assert.match(info.pos, /firefly \(honkai: star rail\)/);
  assert.match(info.pos, /official art, official style/);
  assert.match(info.pos, /masterpiece, best quality/);
  assert.match(info.neg, /monochrome, greyscale, sketch, lineart/);
  assert.match(info.badge, /纯离线词典引擎/);
  assert.match(info.summary, /命中 \d+ 个专词/);
  assert.match(info.matched, /流萤\s*→\s*firefly \(honkai: star rail\)/);
  assert.match(info.histCount, /共 1 条/);
  assert.equal(info.histItems, 1);
  assert.match(info.toast, /翻译完成/);
  await page.screenshot(path.join(shots, 'translator-02-offline-result.png'));
  console.log('PASS offline translation + result + history');

  // 3. Copy result through bridge
  await page.eval(`document.querySelector('[data-copy="posOut"]').click()`);
  assert.equal(await page.eval(`window.__copied`), info.pos);
  await page.eval(`document.querySelector('[data-copy="negOut"]').click()`);
  assert.equal(await page.eval(`window.__copied`), info.neg);
  console.log('PASS copy positive/negative');

  // 4. Raw mode + simple input
  await page.eval(`document.getElementById('zhInput').value='流萤'; document.getElementById('modeSelect').value='raw_only'; document.getElementById('engineSelect').value='offline'; document.getElementById('translateBtn').click();`);
  await sleep(150);
  await waitFor(`!document.getElementById('translateBtn').disabled && document.getElementById('resultCard').classList.contains('hidden') === false`);
  info = JSON.parse(await page.eval(`JSON.stringify({pos: document.getElementById('posOut').value, neg: document.getElementById('negOut').value, summary: document.getElementById('breakdownSummary').innerText})`));
  assert.equal(info.pos, 'firefly (honkai: star rail), honkai: star rail');
  assert.equal(info.neg, 'monochrome, greyscale, sketch, lineart, lowres, worst quality, low quality, blurry, jpeg artifacts, bad anatomy, bad hands, score_1, score_2, score_3, realistic, photorealistic, 3d, oil painting');
  console.log('PASS raw_only mode output');

  // 5. Online path through native bridge: Google success
  await page.eval(`document.getElementById('zhInput').value='一个穿着白色连衣裙的女孩站在星空下，温柔地微笑'; document.getElementById('modeSelect').value='official_sfw'; document.getElementById('engineSelect').value='auto'; document.getElementById('engineSelect').onchange(); document.getElementById('acceptNet').click(); window.__httpMode='google-ok'; window.__httpCalls=[]; document.getElementById('translateBtn').click();`);
  await sleep(200);
  await waitFor(`document.getElementById('engineBadge').innerText.includes('Google')`);
  info = JSON.parse(await page.eval(`JSON.stringify({badge: document.getElementById('engineBadge').innerText, prose: document.getElementById('prosePreview').textContent, pos: document.getElementById('posOut').value, calls: window.__httpCalls.length, lastUrl: window.__httpCalls[window.__httpCalls.length-1]})`));
  assert.match(info.badge, /🌐 Anima词库 \+ Google 免费翻译/);
  assert.match(info.prose, /a girl standing under the starry sky/);
  assert.match(info.pos, /a girl standing under the starry sky, gentle smile$/);
  assert.ok(info.calls >= 1);
  assert.match(info.lastUrl, /translate\.googleapis\.com\/translate_a\/single/);
  console.log('PASS online Google path via native bridge');

  // 6. Online fallback to MyMemory when Google fails
  await page.eval(`window.__httpMode='mymemory-ok'; window.AnimaNative.httpGet = function(url){ window.__httpCalls.push(url); if(url.indexOf('translate.googleapis.com')!==-1) return JSON.stringify({ok:false,error:'mock google down'}); return JSON.stringify({ok:true, body: JSON.stringify({responseData:{translatedText:'a girl standing under the starry sky, gentle smile'}})}); }; document.getElementById('translateBtn').click();`);
  await sleep(200);
  await waitFor(`document.getElementById('engineBadge').innerText.includes('MyMemory')`);
  info = JSON.parse(await page.eval(`JSON.stringify({badge: document.getElementById('engineBadge').innerText, prose: document.getElementById('prosePreview').textContent})`));
  assert.match(info.badge, /MyMemory 免费翻译/);
  assert.match(info.prose, /a girl standing under the starry sky/);
  console.log('PASS MyMemory fallback path');

  // 7. Online all fail → offline fallback + warning
  await page.eval(`window.AnimaNative.httpGet = function(url){ window.__httpCalls.push(url); return JSON.stringify({ok:false,error:'mock offline'}); }; document.getElementById('translateBtn').click();`);
  await sleep(200);
  await waitFor(`document.getElementById('engineBadge').innerText.includes('离线词典降级')`);
  info = JSON.parse(await page.eval(`JSON.stringify({badge: document.getElementById('engineBadge').innerText, warn: document.getElementById('warnBox').innerText, shown: document.getElementById('warnBox').classList.contains('show')})`));
  assert.match(info.warn, /在线翻译暂时不可用（mock offline）/);
  assert.match(info.warn, /已自动降级为纯离线词典引擎/);
  console.log('PASS offline fallback warning');

  // 8. History: star, filter, search, restore, delete, clear unstarred
  info = JSON.parse(await page.eval(`JSON.stringify({items: document.querySelectorAll('.hist-item').length, store: JSON.parse(window.__store).length})`));
  assert.ok(info.items >= 5, 'history items present');
  assert.equal(info.items, info.store);
  await page.screenshot(path.join(shots, 'translator-03-history.png'));
  // star the newest item
  await page.eval(`document.querySelector('.hist-item [data-hist="star"]').click()`);
  assert.equal(await page.eval(`document.querySelectorAll('.hist-item.starred').length`), 1);
  // filter only starred
  await page.eval(`document.getElementById('starFilterBtn').click()`);
  assert.equal(await page.eval(`document.querySelectorAll('.hist-item').length`), 1);
  await page.eval(`document.getElementById('starFilterBtn').click()`);
  // search history
  await page.eval(`const i=document.getElementById('histSearch'); i.value='星空'; i.dispatchEvent(new Event('input',{bubbles:true}));`);
  let matched = await page.eval(`document.querySelectorAll('.hist-item').length`);
  assert.ok(matched >= 1 && matched < info.items);
  // restore first filtered item into input and show result
  await page.eval(`document.getElementById('histSearch').value=''; document.getElementById('histSearch').dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('.hist-item [data-hist="restore"]').click();`);
  assert.match(await page.eval(`document.getElementById('zhInput').value`), /连衣裙/);
  // copy from history
  await page.eval(`document.querySelector('.hist-item [data-hist="copy-pos"]').click()`);
  assert.ok((await page.eval(`window.__copied`)).length > 10);
  // delete one item
  const before = await page.eval(`document.querySelectorAll('.hist-item').length`);
  await page.eval(`document.querySelector('.hist-item:not(.starred) [data-hist="delete"]').click()`);
  assert.equal(await page.eval(`document.querySelectorAll('.hist-item').length`), before - 1);
  // clear unstarred keeps the starred one
  await page.eval(`document.getElementById('clearHistBtn').click()`);
  info = JSON.parse(await page.eval(`JSON.stringify({count: document.querySelectorAll('.hist-item').length, starred: document.querySelectorAll('.hist-item.starred').length})`));
  assert.equal(info.count, 1);
  assert.equal(info.starred, 1);
  console.log('PASS history star/filter/search/restore/copy/delete/clear');

  // 9. Empty input + narrow viewport
  await page.eval(`document.getElementById('zhInput').value=''; document.getElementById('translateBtn').click();`);
  assert.match(await page.eval(`document.getElementById('toast').innerText`), /先写一句中文/);
  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
  await sleep(120);
  info = JSON.parse(await page.eval(`JSON.stringify({sw: document.documentElement.scrollWidth, vw: innerWidth})`));
  assert.equal(info.sw, info.vw, '360px translator layout has no horizontal overflow');
  await page.screenshot(path.join(shots, 'translator-04-360.png'));
  await page.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(120);
  await page.screenshot(path.join(shots, 'translator-05-desktop.png'));
  console.log('PASS empty input + narrow/desktop layout');

  if (page.errors.length) throw new Error('console errors: ' + page.errors.join(' || '));
  console.log('\nALL TRANSLATOR E2E CHECKS PASSED');
} finally {
  await page.close();
}
