// Generates clean phone-size preview screenshots for docs/preview/.
// Run: node tests/preview_shots.mjs
import { launchPage, fileUrl } from './cdp.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const appDir = path.join(root, 'app/src/main/assets/app');
const outDir = path.join(root, 'docs/preview');
mkdirSync(outDir, { recursive: true });

async function clickText(page, selector, text) {
  const ok = await page.eval(`(() => {
    const el = Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(x => (x.innerText || '').includes(${JSON.stringify(text)}));
    if (!el) return false; el.click(); return true;
  })()`);
  if (!ok) throw new Error('not found: ' + selector + ' / ' + text);
}

const page = await launchPage({ width: 412, height: 915, port: 9349 });
try {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__store = '[]'; window.__copied = ''; window.__opened = [];
    window.AnimaHost = { openTool: function (n) { window.__opened.push(n); } };
    window.AnimaNative = {
      loadHistory: function () { return window.__store; },
      saveHistory: function (s) { window.__store = s; },
      copyText: function (t) { window.__copied = t; return true; },
      httpGet: function () { return JSON.stringify({ ok: false, error: 'mock offline' }); },
      shareText: function () {}
    };
  ` });

  // 1. Home
  await page.goto(fileUrl(path.join(appDir, 'home.html')));
  await page.screenshot(path.join(outDir, '01-home.png'));
  console.log('shot 01-home');

  // 2. Prompt directory
  await page.goto(fileUrl(path.join(appDir, 'handbook.html')));
  await page.screenshot(path.join(outDir, '02-handbook-home.png'));
  await clickText(page, '#stepPanel .row', '流萤');
  await sleep(2900);
  await page.eval(`window.scrollTo(0, 0)`);
  await page.screenshot(path.join(outDir, '03-handbook-character.png'));
  console.log('shot 02-03');

  await clickText(page, '.step-chip', '人数');
  await clickText(page, '#stepPanel .row', '单人女性');
  await clickText(page, '.step-chip', '画风');
  await page.eval(`document.querySelector('[data-preset="official_art"]').click()`);
  await clickText(page, '.step-chip', '场景');
  await clickText(page, '#stepPanel .row', '春日樱花神社夕阳阶梯');
  await page.eval(`window.scrollTo(0, 0)`);
  await sleep(2900);
  await page.screenshot(path.join(outDir, '04-handbook-scene.png'));
  await page.eval(`document.getElementById('cmdbar').click()`);
  await sleep(150);
  await page.eval(`window.scrollTo(0, 0)`);
  await page.screenshot(path.join(outDir, '05-handbook-output.png'));
  console.log('shot 04-05');

  await page.eval(`document.querySelector('.mode-tab[data-mode="neg"]').click()`);
  await sleep(150);
  await page.screenshot(path.join(outDir, '06-handbook-negative.png'));
  console.log('shot 06');

  // 3. Translator
  await page.goto(fileUrl(path.join(appDir, 'translator.html')));
  await page.screenshot(path.join(outDir, '07-translator.png'));
  await page.eval(`document.querySelector('.ex-chip').click(); document.getElementById('engineSelect').value='offline'; document.getElementById('translateBtn').click();`);
  await sleep(500);
  await page.eval(`document.getElementById('resultCard').scrollIntoView({block:'start'}); window.scrollBy(0,-8);`);
  await sleep(2500);
  await page.screenshot(path.join(outDir, '08-translator-result.png'));
  console.log('shot 07-08');

  // 4. Toolkit files + workflow viewer
  await page.goto(fileUrl(path.join(appDir, 'files.html')));
  await page.screenshot(path.join(outDir, '09-files.png'));
  const wf = readFileSync(path.join(root, 'app/src/main/assets/upstream/Anima_Anime_NSFW_T2I.json'));
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.AnimaNative.readToolkitFile = function (path) {
      if (path === 'Anima_Anime_NSFW_T2I.json') return JSON.stringify({ ok: true, size: ${wf.length}, content: ${JSON.stringify(wf.toString('utf8'))} });
      return JSON.stringify({ ok: false, error: 'not found' });
    };
  ` });
  await page.goto(fileUrl(path.join(appDir, 'file.html')) + '?path=' + encodeURIComponent('Anima_Anime_NSFW_T2I.json'));
  await sleep(200);
  await page.screenshot(path.join(outDir, '10-file-viewer.png'));
  console.log('shot 09-10');

  if (page.errors.length) console.log('page errors:', page.errors);
} finally {
  await page.close();
}
