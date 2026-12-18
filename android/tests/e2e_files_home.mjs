// Checks the Claude-Code-style home hub + the built-in toolkit file list / viewer.
// Run: node tests/e2e_files_home.mjs
import { launchPage, fileUrl } from './cdp.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const assets = path.join(root, 'app/src/main/assets');
const appDir = path.join(assets, 'app');
const shots = path.join(here, 'shots');
mkdirSync(shots, { recursive: true });

const page = await launchPage({ width: 412, height: 915, port: 9347 });
try {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__openedTools = [];
    window.AnimaHost = { openTool: function (name) { window.__openedTools.push(name); } };
  ` });
  await page.goto(fileUrl(path.join(appDir, 'home.html')));

  // 1. Home hub
  let info = JSON.parse(await page.eval(`JSON.stringify({
    title: document.querySelector('.hub-head h1').innerText,
    items: Array.from(document.querySelectorAll('.cmd-item')).map(x => x.querySelector('.cmd-title').innerText.replace(/\\s+/g, ' ').trim()),
    sw: document.documentElement.scrollWidth, vw: innerWidth
  })`));
  assert.equal(info.sw, info.vw);
  assert.equal(info.items.length, 3);
  assert.match(info.items[0], /提示词目录/);
  assert.match(info.items[1], /自然语言翻译机/);
  assert.match(info.items[2], /工具包文件/);
  await page.screenshot(path.join(shots, 'home-01.png'));

  await page.eval(`document.querySelectorAll('.cmd-item')[0].click(); document.querySelectorAll('.cmd-item')[1].click(); document.querySelectorAll('.cmd-item')[2].click();`);
  assert.deepEqual(JSON.parse(await page.eval(`JSON.stringify(window.__openedTools)`)), ['handbook', 'translator', 'files']);
  console.log('PASS home hub → native openTool(handbook|translator|files)');

  // 2. File list; install a bridge stub backed by the actual asset files
  const listed = [
    'Anima_Anime_NSFW_T2I.json', 'Anima_Anime_Ref.json',
    'anime_prompt_toolkit_readme.md', 'README_Anima_Uncensor.md', 'LICENSE',
    'Anima翻译机/server.py', 'Anima翻译机/anima_dict.json', 'Anima翻译机/index.html', 'Anima_Prompt_Lookup.html'
  ];
  const map = {};
  for (const rel of listed) {
    const buf = readFileSync(path.join(assets, 'upstream', rel));
    map[rel] = { content: buf.toString('utf8'), size: buf.length };
  }
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__toolkitFiles = ${JSON.stringify(map)};
    window.__copied = ''; window.__shared = null;
    window.AnimaNative = {
      readToolkitFile: function (path) {
        var f = window.__toolkitFiles[path];
        if (!f) return JSON.stringify({ ok: false, error: '未找到文件：' + path });
        return JSON.stringify({ ok: true, content: f.content, size: f.size });
      },
      copyText: function (t) { window.__copied = t; return true; },
      shareText: function (title, text) { window.__shared = { title: title, length: text.length }; }
    };
  ` });
  await page.goto(fileUrl(path.join(appDir, 'files.html')));
  info = JSON.parse(await page.eval(`JSON.stringify({
    rows: Array.from(document.querySelectorAll('.file-row')).map(x => x.getAttribute('data-file')),
    sw: document.documentElement.scrollWidth, vw: innerWidth
  })`));
  assert.deepEqual(info.rows, listed);
  assert.equal(info.sw, info.vw);
  await page.screenshot(path.join(shots, 'files-01-list.png'));
  console.log('PASS toolkit files list (9 curated files)');

  // 3. Open workflow JSON → viewer pretty prints, copy & share
  const loaded = page.once('Page.loadEventFired', 10000);
  await page.eval(`document.querySelector('[data-file="Anima_Anime_NSFW_T2I.json"]').click()`);
  await loaded;
  await sleep(250);
  info = JSON.parse(await page.eval(`JSON.stringify({
    title: document.getElementById('fileTitle').innerText,
    meta: document.getElementById('fileMeta').innerText,
    content: document.getElementById('fileContent').textContent,
    kind: document.getElementById('kindTag').innerText,
    sw: document.documentElement.scrollWidth, vw: innerWidth, hasCopyBtn: !!document.getElementById('copyBtn')
  })`));
  assert.match(info.title, /文生图工作流/);
  assert.equal(info.kind, 'JSON');
  const wf = JSON.parse(info.content);
  assert.ok(wf && typeof wf === 'object', 'displayed content is valid JSON');
  assert.ok(Object.keys(wf).length > 2, 'workflow has nodes');
  assert.match(info.meta, /B · \d+ 行/);
  assert.equal(info.sw, info.vw);
  await page.eval(`document.getElementById('copyBtn').click()`);
  assert.equal(await page.eval(`window.__copied`), info.content);
  await page.eval(`document.getElementById('shareBtn').click()`);
  const shared = JSON.parse(await page.eval(`JSON.stringify(window.__shared)`));
  assert.equal(shared.length, info.content.length);
  await page.screenshot(path.join(shots, 'files-02-workflow-json.png'));
  console.log('PASS workflow JSON viewer: pretty print / copy / share');

  // 4. Markdown doc viewer
  await page.goto(fileUrl(path.join(appDir, 'file.html')) + '?path=' + encodeURIComponent('anime_prompt_toolkit_readme.md'));
  info = JSON.parse(await page.eval(`JSON.stringify({
    title: document.getElementById('fileTitle').innerText,
    content: document.getElementById('fileContent').textContent,
    md: document.getElementById('fileContent').classList.contains('md'),
    meta: document.getElementById('fileMeta').innerText
  })`));
  assert.match(info.title, /项目总说明/);
  assert.ok(info.md);
  assert.match(info.content, /anime-prompt-toolkit/);
  assert.match(info.content, /MIT License|MIT/);
  await page.screenshot(path.join(shots, 'files-03-markdown.png'));
  console.log('PASS markdown doc viewer');

  // 5. Unknown file path → graceful error
  await page.goto(fileUrl(path.join(appDir, 'file.html')) + '?path=' + encodeURIComponent('../secret.txt'));
  const errText = await page.eval(`document.querySelector('.v-loading')?.innerText || document.getElementById('fileContent').textContent.slice(0,120)`);
  assert.match(errText, /读取|失败|未找到/);
  console.log('PASS unknown file shows graceful error');

  if (page.errors.length) {
    // ignore the intentional navigation to the bogus asset URL above (ERR_FILE_NOT_FOUND) if any
    const real = page.errors.filter(x => !/ERR_FILE_NOT_FOUND|__never__/.test(x));
    if (real.length) throw new Error('console errors: ' + real.join(' || '));
  }
  console.log('\nALL HOME / FILES E2E CHECKS PASSED');
} finally {
  await page.close();
}
