// End-to-end interaction test for the refactored prompt directory.
// Run: node tests/e2e_handbook.mjs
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

const page = await launchPage({ width: 412, height: 915, port: 9345 });
const $eval = (s) => page.eval(s);
const clickText = async (selector, text) => {
  const ok = await page.eval(`(() => {
    const els = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
    const el = els.find(x => (x.innerText || '').includes(${JSON.stringify(text)}));
    if (!el) return false;
    el.click(); return true;
  })()`);
  assert.ok(ok, `clickText: no ${selector} containing ${text}`);
};

try {
  const url = fileUrl(path.join(root, 'app/src/main/assets/app/handbook.html'));
  await page.goto(url);

  // 1. Initial state
  let info = JSON.parse(await $eval(`JSON.stringify({
    steps: Array.from(document.querySelectorAll('.step-chip')).map(x=>x.innerText.replace(/\\s+/g,' ').trim()),
    hot: Array.from(document.querySelectorAll('#stepPanel .row-zh')).slice(0,6).map(x=>x.innerText),
    rows: document.querySelectorAll('#stepPanel .row').length,
    sw: document.documentElement.scrollWidth, vw: innerWidth,
    count: document.getElementById('hbCount').innerText
  })`));
  assert.equal(info.steps.length, 9, '9 positive steps when 18+ off');
  assert.ok(!info.steps.some(s => s.includes('18+')), '18+ step hidden by default');
  assert.deepEqual(info.hot, ['流萤', '三月七', '卡芙卡', '知更鸟', '花火', '黄泉']);
  assert.equal(info.sw, info.vw, 'no horizontal overflow');
  assert.match(info.count, /正面 0 · 负面 24/);
  console.log('PASS initial home screen');

  // 2. One-tap character select → preview + toast
  await clickText('#stepPanel .row', '流萤');
  info = JSON.parse(await $eval(`JSON.stringify({
    picked: Array.from(document.querySelectorAll('.picked-row')).map(x=>x.innerText),
    toast: document.getElementById('toast').innerText,
    count: document.getElementById('hbCount').innerText,
    cmd: document.getElementById('cmdbarText').innerText,
    onRows: document.querySelectorAll('#stepPanel .row.on').length
  })`));
  assert.equal(info.picked.length, 1);
  assert.match(info.picked[0], /流萤/);
  assert.match(info.picked[0], /firefly \(honkai: star rail\), honkai: star rail/);
  assert.match(info.toast, /已选 流萤 → firefly/);
  assert.match(info.cmd, /已选 流萤/);
  assert.equal(info.onRows, 1);
  await page.screenshot(path.join(shots, 'handbook-01-character-selected.png'));
  console.log('PASS select 流萤 → prompt preview appears');

  // 3. Output panel
  await $eval(`document.getElementById('cmdbar').click()`);
  info = JSON.parse(await $eval(`JSON.stringify({
    done: Array.from(document.querySelectorAll('.step-chip')).some(x=>x.innerText.includes('成品') && x.classList.contains('active')),
    pos: document.getElementById('posOut').value,
    neg: document.getElementById('negOut').value,
    sw: document.documentElement.scrollWidth, vw: innerWidth
  })`));
  assert.ok(info.done);
  assert.match(info.pos, /firefly \(honkai: star rail\)/);
  assert.match(info.pos, /honkai: star rail/);
  assert.match(info.neg, /monochrome, greyscale, sketch, lineart/);
  assert.match(info.neg, /score_1, score_2, score_3/);
  assert.match(info.neg, /watermark, signature, artist name, text/);
  assert.equal(info.sw, info.vw);
  await page.screenshot(path.join(shots, 'handbook-02-output.png'));
  console.log('PASS output panel shows positive/negative prompts');

  await $eval("document.getElementById('mix').click()");
  const firstMix = await $eval("document.getElementById('posOut').value");
  assert.match(firstMix, /firefly/);
  assert.match(firstMix, /safe/);
  assert.ok(firstMix.length > info.pos.length + 50);
  await $eval("document.getElementById('mix').click()");
  assert.notEqual(await $eval("document.getElementById('posOut').value"), firstMix);
  assert.equal(await $eval("document.getElementById('negOut').value"), info.neg);
  await $eval("document.getElementById('undoMix').click()");
  assert.equal(await $eval("document.getElementById('posOut').value"), firstMix);
  console.log('PASS random mix, manual character, negatives and undo');
  await page.goto(url);
  await clickText('#stepPanel .row', '流萤');
  await $eval("document.getElementById('cmdbar').click()");

  // 4. Copy via native bridge stub (simulates Android WebView bridge)
  await $eval(`window.__copied = ''; window.AnimaNative = { copyText: (t) => { window.__copied = t; return true; } };`);
  await $eval(`document.querySelector('[data-action="copy-pos"]').click()`);
  assert.match(await $eval(`window.__copied`), /firefly \(honkai: star rail\)/);
  await $eval(`document.querySelector('[data-action="copy-neg"]').click()`);
  assert.match(await $eval(`window.__copied`), /monochrome, greyscale, sketch, lineart/);
  console.log('PASS copy positive/negative through bridge');

  // 5. Style step + preset
  await clickText('.step-chip', '画风');
  assert.ok(await page.eval(`!!document.querySelector('.preset-box')`));
  await $eval(`document.querySelector('[data-preset="official_art"]').click()`);
  info = JSON.parse(await $eval(`JSON.stringify({
    active: document.querySelector('.preset-btn.active')?.innerText,
    count: document.getElementById('hbCount').innerText,
    sub: Array.from(document.querySelectorAll('.subtab')).map(x=>x.innerText.replace(/\\s+/g,' ').trim()),
    rows: document.querySelectorAll('#stepPanel .row').length
  })`));
  assert.match(info.active, /官方原画风/);
  assert.equal(info.count, '正面 15 · 负面 24'); // firefly(2) + quality(4) + safe(1) + style(8)
  assert.ok(info.rows > 15, 'style rows rendered');
  assert.ok(info.sub.length === 5);
  await page.screenshot(path.join(shots, 'handbook-03-style.png'));
  console.log('PASS style step + preset');

  // Verify final assembled prompt ordering through output step
  await $eval(`document.getElementById('cmdbar').click()`);
  let pos = await page.eval(`document.getElementById('posOut').value`);
  assert.match(pos, /^masterpiece, best quality, very aesthetic, absurdres, safe, firefly/);
  console.log('PASS prompt ordering (quality → rating → character …)');

  // 6. NSFW gate: off by default, on shows the extra step, off removes its tokens
  await clickText('.step-chip', '角色');
  await $eval(`document.getElementById('nsfwToggle').click()`);
  info = JSON.parse(await $eval(`JSON.stringify({
    steps: Array.from(document.querySelectorAll('.step-chip')).map(x=>x.innerText.replace(/\\s+/g,' ').trim()),
    on: document.getElementById('nsfwToggle').classList.contains('on')
  })`));
  assert.ok(info.on);
  assert.equal(info.steps.length, 10);
  assert.ok(info.steps.some(s => s.includes('18+ 成人')));
  await clickText('.step-chip', '18+ 成人');
  info = JSON.parse(await $eval(`JSON.stringify({
    notices: document.querySelectorAll('.adult-notice').length,
    subs: document.querySelectorAll('.subtab').length,
    rows: document.querySelectorAll('#stepPanel .row').length,
    firstSub: document.querySelector('.subtab.active')?.innerText
  })`));
  assert.equal(info.notices, 1);
  assert.ok(info.subs >= 8);
  assert.ok(info.rows > 5);
  await page.screenshot(path.join(shots, 'handbook-04-nsfw.png'));
  // select the first item and verify child/loli safety negative auto appended
  await $eval(`document.querySelector('#stepPanel .row').click()`);
  const adultCount = await page.eval(`document.getElementById('hbCount').innerText`);
  assert.notEqual(adultCount, '正面 15 · 负面 24');
  await $eval(`document.getElementById('cmdbar').click()`);
  let outNeg = await page.eval(`document.getElementById('negOut').value`);
  let safety = await page.eval(`document.querySelector('.safety-note')?.innerText || ''`);
  assert.match(outNeg, /child, loli/);
  assert.match(safety, /child, loli/);
  // turn 18+ off while an 18+ item is selected → removes it and hides step
  await $eval(`document.getElementById('nsfwToggle').click()`);
  info = JSON.parse(await $eval(`JSON.stringify({
    steps: document.querySelectorAll('.step-chip').length,
    pos: document.getElementById('posOut')?.value || '',
    hasAdultStep: !!document.querySelector('.step-chip.nsfw-chip'),
    count: document.getElementById('hbCount').innerText
  })`));
  assert.equal(info.steps, 9);
  assert.ok(!info.hasAdultStep);
  assert.equal(info.count, '正面 15 · 负面 24');
  console.log('PASS NSFW toggle, safety negative, removal on off');

  // 7. Negative directory
  await $eval(`document.querySelector('.mode-tab[data-mode="neg"]').click()`);
  info = JSON.parse(await $eval(`JSON.stringify({
    steps: Array.from(document.querySelectorAll('.step-chip')).map(x=>x.innerText.replace(/\\s+/g,' ').trim()),
    on: document.querySelectorAll('#stepPanel .row.on').length,
    rows: document.querySelectorAll('#stepPanel .row').length,
    count: document.getElementById('hbCount').innerText
  })`));
  assert.ok(info.steps[0].includes('基础默认'));
  assert.ok(info.steps[1].includes('防翻车细目'));
  assert.equal(info.on, 6, '6 default negative rows selected');
  assert.equal(info.rows, 6);
  await page.screenshot(path.join(shots, 'handbook-05-negative-default.png'));
  await clickText('.step-chip', '防翻车细目');
  info = JSON.parse(await $eval(`JSON.stringify({rows: document.querySelectorAll('#stepPanel .row').length})`));
  assert.equal(info.rows, 14);
  await clickText('#stepPanel .row', '禁止打码');
  await $eval(`document.getElementById('cmdbar').click()`);
  outNeg = await page.eval(`document.getElementById('negOut').value`);
  assert.match(outNeg, /censored, bar censor, mosaic censoring/);
  await page.screenshot(path.join(shots, 'handbook-06-negative-output.png'));
  // clear all → defaults restored
  await $eval(`document.querySelector('[data-action="clear-all"]').click()`);
  info = JSON.parse(await $eval(`JSON.stringify({
    count: document.getElementById('hbCount').innerText,
    on: document.querySelectorAll('#stepPanel .row.on').length,
    step: document.querySelector('.step-chip.active')?.innerText.replace(/\\s+/g,' ').trim()
  })`));
  assert.equal(info.count, '正面 0 · 负面 24');
  assert.match(info.step, /基础默认/);
  console.log('PASS negative directory + clear/reset');

  // 8. Global search across positive directory
  await $eval(`document.querySelector('.mode-tab[data-mode="pos"]').click()`);
  await $eval(`const i=document.getElementById('searchInput'); i.value='五条悟'; i.dispatchEvent(new Event('input',{bubbles:true}));`);
  info = JSON.parse(await $eval(`JSON.stringify({
    rows: Array.from(document.querySelectorAll('#stepPanel .row')).map(x=>x.innerText),
    meta: document.querySelector('.list-meta')?.innerText,
    nextHidden: document.getElementById('nextBtn').classList.contains('hidden'),
    clearShown: !document.getElementById('searchClear').classList.contains('hidden')
  })`));
  assert.equal(info.rows.length, 1);
  assert.match(info.rows[0], /五条悟/);
  assert.match(info.rows[0], /gojo satoru, jujutsu kaisen/);
  assert.match(info.meta, /找到 1 个结果/);
  assert.ok(info.nextHidden && info.clearShown);
  await page.screenshot(path.join(shots, 'handbook-07-search.png'));
  await $eval(`document.querySelector('#stepPanel .row').click()`);
  // search remains active and row toggled on
  info = JSON.parse(await $eval(`JSON.stringify({
    on: document.querySelectorAll('#stepPanel .row.on').length,
    cmd: document.getElementById('cmdbarText').innerText
  })`));
  assert.equal(info.on, 1);
  assert.match(info.cmd, /五条悟/);
  await $eval(`document.getElementById('searchClear').click()`);
  assert.equal(await page.eval(`document.getElementById('searchInput').value`), '');
  info = JSON.parse(await page.eval(`JSON.stringify({label: document.querySelector('.step-chip.active')?.innerText.replace(/\\s+/g,' ').trim(), picked: Array.from(document.querySelectorAll('.picked-row')).map(x=>x.innerText)})`));
  assert.match(info.label, /角色/);
  assert.ok(info.picked.some(t => /五条悟/.test(t)));
  console.log('PASS global search + selection persists after clearing search');

  // 9. Browse by work (崩坏：星穹铁道) in games category
  await $eval(`document.querySelector('[data-charcat="l1_games"]').click()`);
  await clickText('.work-head', '崩坏：星穹铁道');
  info = JSON.parse(await $eval(`JSON.stringify({
    rows: Array.from(document.querySelectorAll('.work.open .row-zh')).map(x=>x.innerText),
    names: Array.from(document.querySelectorAll('.work.open .row-zh')).slice(0,6).map(x=>x.innerText)
  })`));
  for (const n of ['流萤', '丹恒', '景元', '砂金', '星期日', '白厄', '昔涟']) assert.ok(info.rows.includes(n), 'missing HSR char ' + n);
  await clickText('.work.open .row', '丹恒');
  info = JSON.parse(await page.eval(`JSON.stringify({picked: Array.from(document.querySelectorAll('.picked-row')).map(x=>x.innerText), cmd: document.getElementById('cmdbarText').innerText})`));
  assert.ok(info.picked.some(t => /丹恒/.test(t) && /dan heng \(honkai: star rail\), honkai: star rail/.test(t)));
  await page.screenshot(path.join(shots, 'handbook-08-work-browse.png'));
  console.log('PASS works accordion + added HSR characters (丹恒/景元/砂金/星期日/白厄/昔涟)');

  // 10. Other popular added characters present in their works
  await $eval(`document.querySelector('[data-charcat="l1_anime"]').click()`);
  await clickText('.work-head', '咒术回战');
  const jjkNames = JSON.parse(await page.eval(`JSON.stringify(Array.from(document.querySelectorAll('.work.open .row-zh')).map(x=>x.innerText))`));
  for (const n of ['五条悟', '虎杖悠仁', '伏黑惠', '两面宿傩', '夏油杰']) assert.ok(jjkNames.includes(n), 'missing JJK char ' + n);
  await $eval(`document.querySelector('.work.open [data-work]')?.click()`);
  await clickText('.work-head', '鬼灭之刃');
  const dsNames = JSON.parse(await page.eval(`JSON.stringify(Array.from(document.querySelectorAll('.work.open .row-zh')).map(x=>x.innerText))`));
  for (const n of ['灶门炭治郎', '灶门祢豆子', '灶门炭治郎', '我妻善逸', '炼狱杏寿郎']) assert.ok(dsNames.includes(n), 'missing DS char ' + n);
  console.log('PASS added cute/popular characters visible in JJK & Demon Slayer');

  // 11. Original character (OC) mode
  await clickText('.step-chip', '角色');
  await $eval(`document.querySelector('[data-charmode="oc"]').click()`);
  info = JSON.parse(await page.eval(`JSON.stringify({rows: document.querySelectorAll('#stepPanel .row').length, first: document.querySelector('#stepPanel .row-zh')?.innerText})`));
  assert.equal(info.rows, 15);
  assert.match(info.first, /原创角色锁定/);
  await clickText('#stepPanel .row', '猫娘 / 狐娘');
  await clickText('.step-chip', '外貌');
  info = JSON.parse(await page.eval(`JSON.stringify({subs: Array.from(document.querySelectorAll('.subtab')).map(x=>x.innerText.replace(/\\s+/g,' ').trim())})`));
  assert.ok(info.subs.some(s => s.includes('发色')) && info.subs.some(s => s.includes('发型')) && info.subs.some(s => s.includes('兽耳')));
  console.log('PASS OC mode + appearance sub-tabs');

  // 12. Tablet / desktop layout + short-phone layout no overflow
  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
  await $eval(`window.dispatchEvent(new Event('resize'))`);
  await clickText('.step-chip', '角色');
  await $eval(`document.querySelector('[data-charmode="ip"]').click()`);
  info = JSON.parse(await page.eval(`JSON.stringify({sw: document.documentElement.scrollWidth, vw: innerWidth})`));
  assert.equal(info.sw, info.vw, '360px viewport has no horizontal overflow');
  await page.screenshot(path.join(shots, 'handbook-09-360.png'));
  await page.send('Emulation.setDeviceMetricsOverride', { width: 820, height: 1000, deviceScaleFactor: 1, mobile: false });
  await $eval(`window.dispatchEvent(new Event('resize'))`);
  await page.screenshot(path.join(shots, 'handbook-10-tablet.png'));
  console.log('PASS 360px & tablet layout screenshots');

  if (page.errors.length) throw new Error('console errors: ' + page.errors.join(' || '));
  console.log('\nALL HANDBOOK E2E CHECKS PASSED');
} finally {
  await page.close();
}
