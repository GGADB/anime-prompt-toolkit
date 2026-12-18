/*
 * Anima Prompt Toolkit - App translation engine
 * ------------------------------------------------------------
 * 这是上游 `Anima翻译机/server.py` 的 JavaScript 移植版（MIT License，
 * 原项目：https://github.com/xiaolanxiaobai945/anime-prompt-toolkit）。
 * 作用：让翻译机在安卓 App 里不依赖 Python 服务也能工作：
 *   - 离线词典引擎：按原版贪心最长匹配识别角色 / 画师 / 服装 / 场景等专词
 *   - 联网润色：与原版一致的 Google / MyMemory 公共翻译接口
 *   - 历史记录：安卓端存 SharedPreferences，桌面浏览器回退 localStorage
 * 所有翻译规则（角色顺序、分级预设、负面词、未成年/仅 SFW 角色保护）
 * 均与上游 server.py 保持一致。
 */
(function (root, factory) {
  root.AnimaEngine = factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var HISTORY_KEY = 'anima_prompt_toolkit_history_v1';

  var ROLE_ORDER = {
    quality: 1,
    rating: 2,
    subject: 3,
    character: 4,
    series: 5,
    artist: 6,
    style: 7,
    camera: 8,
    appearance: 9,
    expression: 10,
    clothing: 11,
    pose: 12,
    nsfw: 13,
    scene: 14,
    general: 15
  };

  var MT_FIXUPS = [
    ['\\bblack silk stockings\\b', 'black pantyhose'],
    ['\\bblack silk\\b', 'black pantyhose'],
    ['\\bwhite silk stockings\\b', 'white pantyhose'],
    ['\\bwhite silk\\b', 'white pantyhose'],
    ['\\bdouble ponytails\\b', 'twintails'],
    ['\\btwin ponytails\\b', 'twintails'],
    ['\\bcelluloid\\b', 'cel shading'],
    ['\\barmor[- ]piercing\\b', 'torn clothes, battle damage'],
    ['\\barmor breaking\\b', 'torn clothes, battle damage'],
    ['\\blooking at the camera\\b', 'looking at viewer'],
    ['\\blooking into the camera\\b', 'looking at viewer'],
    ['\\blooking at the lens\\b', 'looking at viewer'],
    ['\\bflat[- ]chested\\b', 'flat chest'],
    ['\\bA[- ]cup\\b', 'flat chest, very small breasts'],
    ['\\bB[- ]cup\\b', 'small breasts, modest breasts'],
    ['\\bdumb hair\\b', 'ahoge'],
    ['\\bpassers[- ]by\\b', 'passersby']
  ];

  var CN_NUM_MAP = {
    '一': 1, '1': 1, '单': 1,
    '两': 2, '二': 2, '双': 2, '2': 2,
    '三': 3, '3': 3,
    '四': 4, '4': 4,
    '五': 5, '5': 5,
    '六': 6, '6': 6,
    '七': 7, '7': 7,
    '八': 8, '8': 8
  };

  var MINOR_GUARD_PATTERNS = [
    '萝莉', '幼女', '小学生', '儿童', '小孩', '正太', '\\bloli\\b', '\\bshota\\b', '\\bchild\\b'
  ];

  var MODE_PRESETS = {
    official_sfw: {
      pos_prefix: ['masterpiece, best quality, safe', 'official art, official style, anime key visual, anime coloring, clean lineart, studio quality, colored, vivid colors'],
      neg: [
        'monochrome, greyscale, sketch, lineart',
        'lowres, worst quality, low quality, blurry, jpeg artifacts',
        'bad anatomy, bad hands, extra digits, missing fingers',
        'score_1, score_2, score_3',
        'realistic, photorealistic, 3d, oil painting',
        'text, gibberish text, watermark, signature, artist name'
      ],
      is_nsfw: false
    },
    anime_sfw: {
      pos_prefix: ['masterpiece, best quality, very aesthetic, absurdres, safe', 'colored, vivid colors, anime screencap, cel shading, clean lineart'],
      neg: [
        'monochrome, greyscale, sketch, lineart',
        'lowres, worst quality, low quality, blurry, jpeg artifacts',
        'bad anatomy, bad hands, extra digits, missing fingers',
        'score_1, score_2, score_3',
        'realistic, photorealistic, 3d, oil painting',
        'text, watermark, signature, artist name'
      ],
      is_nsfw: false
    },
    nsfw_adult: {
      pos_prefix: ['masterpiece, best quality, very aesthetic, absurdres', 'uncensored, nsfw, mature female', 'colored, vivid colors, anime screencap, cel shading, clean lineart'],
      neg: [
        'censored, bar censor, mosaic censoring',
        'monochrome, greyscale, sketch, lineart',
        'lowres, worst quality, low quality, blurry, jpeg artifacts',
        'bad anatomy, bad hands, extra digits, missing fingers',
        'score_1, score_2, score_3',
        'realistic, photorealistic, 3d, oil painting',
        'child, loli'
      ],
      is_nsfw: true
    },
    nsfw_yuri: {
      pos_prefix: ['masterpiece, best quality, very aesthetic, absurdres', 'uncensored, nsfw, explicit, 2girls, yuri, girls love, mature female', 'colored, vivid colors, anime screencap, cel shading, clean lineart'],
      neg: [
        'censored, bar censor, mosaic censoring',
        'monochrome, greyscale, sketch, lineart',
        'lowres, worst quality, low quality, blurry, jpeg artifacts',
        'bad anatomy, bad hands, extra digits, missing fingers',
        'score_1, score_2, score_3',
        'realistic, photorealistic, 3d, oil painting',
        'child, loli'
      ],
      is_nsfw: true
    },
    raw_only: {
      pos_prefix: [],
      neg: [
        'monochrome, greyscale, sketch, lineart',
        'lowres, worst quality, low quality, blurry, jpeg artifacts',
        'bad anatomy, bad hands, score_1, score_2, score_3',
        'realistic, photorealistic, 3d, oil painting'
      ],
      is_nsfw: false
    }
  };

  var ANTI_HUGE_BREASTS_NEG = 'huge breasts, gigantic breasts, large breasts, big breasts, massive breasts, cleavage';

  var CTX_RE = /[\s,，。、！!？?；;：:（）\(\)的了在和与着把给]+/g;
  var ANCHOR_ROLES = { character: true, series: true, clothing: true, appearance: true, scene: true, pose: true };

  function getDict() {
    return Array.isArray(root.ANIMA_DICT) ? root.ANIMA_DICT : [];
  }

  function getBridge() {
    try {
      return (root.AnimaNative && typeof root.AnimaNative === 'object') ? root.AnimaNative : null;
    } catch (e) {
      return null;
    }
  }

  function loadHistory() {
    try {
      var raw;
      var bridge = getBridge();
      if (bridge && typeof bridge.loadHistory === 'function') {
        raw = bridge.loadHistory();
      } else if (typeof localStorage !== 'undefined') {
        raw = localStorage.getItem(HISTORY_KEY);
      }
      if (!raw) return [];
      var data = JSON.parse(raw);
      return Array.isArray(data) ? data : [];
    } catch (e) {
      return [];
    }
  }

  function saveHistory(items) {
    var original = items.length;
    try {
      var raw = JSON.stringify(items);
      while (items.length > 200 || new Blob([raw]).size > 2097152) {
        var i = items.length - 1;
        while (i > 0 && items[i].starred) i--;
        if (i <= 0) return {ok:false, error:'历史空间不足，请删除部分记录后再试'};
        items.splice(i, 1);
        raw = JSON.stringify(items);
      }
      var bridge = getBridge();
      if (bridge && typeof bridge.saveHistory === 'function') {
        if (bridge.saveHistory(raw) === false) throw new Error();
      } else if (typeof localStorage !== 'undefined') {
        localStorage.setItem(HISTORY_KEY, raw);
      } else throw new Error();
      return {ok:true, items:items, removed:original-items.length};
    } catch (e) {
      return {ok:false, error:'历史保存失败，请检查存储空间'};
    }
  }

  function randomHex(len) {
    var out = '';
    try {
      if (root.crypto && typeof root.crypto.getRandomValues === 'function') {
        var buf = new Uint8Array(Math.ceil(len / 2));
        root.crypto.getRandomValues(buf);
        for (var i = 0; i < buf.length; i++) out += ('0' + buf[i].toString(16)).slice(-2);
        return out.slice(0, len);
      }
    } catch (e) { /* fall through */ }
    while (out.length < len) out += Math.floor(Math.random() * 16).toString(16);
    return out.slice(0, len);
  }

  function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
  }

  function nowString() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' +
      pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function dedupeTokens(tagChunks) {
    var seen = Object.create(null);
    var out = [];
    for (var c = 0; c < tagChunks.length; c++) {
      var parts = String(tagChunks[c]).split(',');
      for (var i = 0; i < parts.length; i++) {
        var t = parts[i].trim();
        if (!t) continue;
        var k = t.toLowerCase();
        if (!seen[k]) {
          seen[k] = true;
          out.push(t);
        }
      }
    }
    return out;
  }

  /**
   * 与 server.py extract_entities 相同的贪心最长匹配扫描。
   * 返回 { matches: [[start, end, entry], ...], mtInput, unmatchedChunks }
   */
  function extractEntities(text) {
    var dict = getDict();
    var lowerText = text.toLowerCase();
    var n = text.length;
    var used = new Array(n);
    var matches = [];
    var i;

    // 1) 用户直接写的 @画师 提及
    var atRe = /@[a-zA-Z0-9_\-\(\)\s\.]{2,32}/g;
    var m;
    while ((m = atRe.exec(text)) !== null) {
      var s = m.index;
      var e = s + m[0].length;
      var raw = text.slice(s, e).trim().replace(/[,，。、 ]+$/, '');
      if (raw.length >= 3) {
        e = s + raw.length;
        for (i = s; i < e; i++) used[i] = true;
        matches.push([s, e, { zh: raw, en: raw.toLowerCase(), role: 'artist', sfw_only: false }]);
      }
    }

    // 2) 词典扫描（上游词典已按 zh 长度降序排好，这里保持原顺序）
    for (var d = 0; d < dict.length; d++) {
      var entry = dict[d];
      var key = String(entry.zh).toLowerCase();
      var klen = key.length;
      if (klen < 2) continue;
      var startPos = 0;
      while (true) {
        var idx = lowerText.indexOf(key, startPos);
        if (idx === -1) break;
        var endIdx = idx + klen;
        var overlap = false;
        for (i = idx; i < endIdx; i++) {
          if (used[i]) { overlap = true; break; }
        }
        if (!overlap) {
          for (i = idx; i < endIdx; i++) used[i] = true;
          matches.push([idx, endIdx, entry]);
        }
        startPos = endIdx;
      }
    }

    matches.sort(function (a, b) { return a[0] - b[0]; });

    // 3) 为机翻构造句子：角色/服装/场景/动作等用短英文锚点占位
    var piecesForMt = [];
    var unmatchedChunks = [];
    var cursor = 0;

    function pushSegment(seg) {
      piecesForMt.push(seg);
      var cleanedSeg = seg.replace(CTX_RE, ' ').trim();
      if (cleanedSeg) unmatchedChunks.push(cleanedSeg);
    }

    for (var j = 0; j < matches.length; j++) {
      var ms = matches[j][0];
      var me = matches[j][1];
      var ent = matches[j][2];
      if (ms > cursor) pushSegment(text.slice(cursor, ms));

      var parts = String(ent.en).split(',');
      var firstEn = parts[0].trim();
      if (firstEn === 'safe' && parts.length > 1) firstEn = parts[1].trim();
      var anchor = firstEn.replace(/\s*\([^)]*\)/g, '').trim();
      if (ANCHOR_ROLES[ent.role]) piecesForMt.push(' ' + anchor + ' ');
      else piecesForMt.push(' ');
      cursor = me;
    }
    if (cursor < n) pushSegment(text.slice(cursor));

    var mtInput = piecesForMt.join('').replace(/\s+/g, ' ').trim();
    return { matches: matches, mtInput: mtInput, unmatchedChunks: unmatchedChunks };
  }

  function detectCountTags(text) {
    var found = [];
    var mGirls = text.match(/([一二两三四五六七八1-8])\s*(?:个|名|位)?\s*(?:女生|女孩|少女|妹子|美少女|女角色|姐妹|人)/);
    if (mGirls) {
      var num = CN_NUM_MAP[mGirls[1]];
      if (num === 1) found.push('1girl');
      else if (num && num >= 2 && num <= 5) found.push(num + 'girls');
      else if (num && num >= 6) found.push('6+girls');
    }
    var mBoys = text.match(/([一二两三四五1-5])\s*(?:个|名|位)?\s*(?:男生|男孩|少年|男主|男性)/);
    if (mBoys) {
      var numB = CN_NUM_MAP[mBoys[1]];
      if (numB === 1) found.push('1boy');
      else if (numB && numB >= 2) found.push(numB + 'boys');
    }
    return found;
  }

  function polishMtEnglish(enText) {
    if (!enText) return '';
    var s = String(enText).trim();
    for (var i = 0; i < MT_FIXUPS.length; i++) {
      s = s.replace(new RegExp(MT_FIXUPS[i][0], 'gi'), MT_FIXUPS[i][1]);
    }
    s = s.replace(/\s+([,\.!?;:])/g, '$1');
    s = s.replace(/\s{2,}/g, ' ');
    s = s.replace(/^[ ,.]+|[ ,.]+$/g, '');
    return s;
  }

  function hasChinese(s) {
    return /[\u4e00-\u9fff]/.test(s);
  }

  var stopRequest = null;
  function httpGetText(url, timeoutMs) {
    var bridge = getBridge();
    return new Promise(function (resolve, reject) {
      if (!bridge || !bridge.beginTranslation) return reject(new Error('联网服务不可用'));
      var start = Date.now();
      function fail(message) {
        stopRequest = null;
        bridge.cancelTranslation();
        reject(new Error(message));
      }
      function poll() {
        if (stopRequest !== cancel) return;
        if (Date.now() - start >= timeoutMs) return fail('请求超时');
        try {
          var raw = bridge.translationResult();
          if (!raw) return setTimeout(poll, 60);
          var result = JSON.parse(raw);
          stopRequest = null;
          if (!result.ok) return reject(new Error(result.error || '翻译服务不可用'));
          resolve(result.body);
        } catch (e) { fail('网络返回异常'); }
      }
      function cancel() { fail('已取消'); }
      stopRequest = cancel;
      bridge.beginTranslation(url, timeoutMs);
      setTimeout(poll, 30);
    });
  }

  async function translateGoogleWeb(text) {
    var params = new URLSearchParams({ client: 'gtx', sl: 'zh-CN', tl: 'en', dt: 't', q: text });
    var url = 'https://translate.googleapis.com/translate_a/single?' + params.toString();
    var raw = await httpGetText(url, 7000);
    var data = JSON.parse(raw);
    var segs = data && data[0] ? data[0] : [];
    var out = '';
    for (var i = 0; i < segs.length; i++) {
      if (segs[i] && segs[i][0]) out += segs[i][0];
    }
    return out.trim();
  }

  async function translateMyMemory(text) {
    var params = new URLSearchParams({ q: text, langpair: 'zh-CN|en' });
    var url = 'https://api.mymemory.translated.net/get?' + params.toString();
    var raw = await httpGetText(url, 8000);
    var data = JSON.parse(raw);
    var translated = (data && data.responseData && data.responseData.translatedText) || '';
    if (!translated || String(translated).toUpperCase().indexOf('MYMEMORY WARNING') !== -1) {
      throw new Error('MyMemory 临时限流');
    }
    return String(translated).trim();
  }

  async function runTranslation(payload) {
    payload = payload || {};
    var startMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    var zhText = (payload.text === undefined || payload.text === null ? '' : String(payload.text)).trim();
    var mode = payload.mode || 'official_sfw';
    var engine = payload.engine || 'offline';
    var bustCtrl = payload.bust_ctrl || 'auto';
    var crowdCtrl = payload.crowd_ctrl || 'auto';
    var includeProse = payload.include_prose === undefined ? true : !!payload.include_prose;

    if (!zhText) {
      return { ok: false, error: '请输入中文自然语言描述' };
    }

    var preset = MODE_PRESETS[mode] || MODE_PRESETS.official_sfw;
    var warnings = [];

    // 1. 专词 / 角色 / 画师识别
    var extracted = extractEntities(zhText);
    var matches = extracted.matches;
    var mtInput = extracted.mtInput;
    var unmatchedChunks = extracted.unmatchedChunks;
    var matchedTags = [];
    var sfwLockedHit = false;
    var charCount = 0;
    var hasSmallBustIntent = false;
    var smallBustMarks = ['flat chest', 'small breasts', 'modest breasts'];

    for (var i = 0; i < matches.length; i++) {
      var ent = matches[i][2];
      matchedTags.push({ zh: ent.zh, en: ent.en, role: ent.role, sfw_only: ent.sfw_only });
      if (ent.sfw_only) sfwLockedHit = true;
      if (ent.role === 'character') charCount += 1;
      var enLower = String(ent.en).toLowerCase();
      for (var s = 0; s < smallBustMarks.length; s++) {
        if (enLower.indexOf(smallBustMarks[s]) !== -1) { hasSmallBustIntent = true; break; }
      }
    }

    // 未成年 / 仅 SFW 角色保护（与原版一致）
    var minorTextHit = false;
    for (var p = 0; p < MINOR_GUARD_PATTERNS.length; p++) {
      if (new RegExp(MINOR_GUARD_PATTERNS[p], 'i').test(zhText)) { minorTextHit = true; break; }
    }
    var effectiveNsfw = preset.is_nsfw;
    if ((sfwLockedHit || minorTextHit) && effectiveNsfw) {
      effectiveNsfw = false;
      warnings.push('检测到未成年/仅限 SFW 角色或词汇，已自动切换为全年龄 safe 模式并过滤 NSFW 标签。');
    }

    // 2. 联网自然语言翻译（离线 / 未勾选 / 无剩余中文时跳过）
    var proseEn = '';
    var engineUsed = '⚡ 纯离线词典引擎';

    if (engine !== 'offline' && includeProse && hasChinese(mtInput)) {
      var providers = [];
      if (engine === 'google') {
        providers = [['Google 免费翻译', translateGoogleWeb]];
      } else if (engine === 'mymemory') {
        providers = [['MyMemory 免费翻译', translateMyMemory]];
      } else {
        providers = [['Google 免费翻译', translateGoogleWeb], ['MyMemory 免费翻译', translateMyMemory]];
      }
      var lastErr = null;
      for (var k = 0; k < providers.length; k++) {
        try {
          var rawEn = await providers[k][1](mtInput);
          proseEn = polishMtEnglish(rawEn);
          engineUsed = '🌐 Anima词库 + ' + providers[k][0];
          lastErr = null;
          break;
        } catch (e) {
          if (e.message === "已取消") throw e;
          lastErr = (e && e.message) ? e.message : String(e);
        }
      }
      if (lastErr) {
        engineUsed = '⚡ 离线词典降级（联网暂不可用）';
        warnings.push('在线翻译暂时不可用（' + lastErr + '），已自动降级为纯离线词典引擎。');
      }
    } else if (engine !== 'offline' && !hasChinese(mtInput)) {
      engineUsed = '⚡ Anima词库全命中（无需额外机翻）';
    }

    // 3. 按 Anima 官方推荐顺序拼装正面提示词
    var posBuckets = [];

    function pushPrefix(p) {
      var r = (p.indexOf('nsfw') !== -1 || p.indexOf('safe') !== -1) ? 'rating' : (p.indexOf('colored') !== -1 ? 'style' : 'quality');
      posBuckets.push([ROLE_ORDER[r], p]);
    }

    var prefixPreset;
    if (effectiveNsfw) {
      prefixPreset = preset;
    } else {
      prefixPreset = (preset.is_nsfw && !effectiveNsfw) ? MODE_PRESETS.anime_sfw : preset;
    }
    for (var a = 0; a < prefixPreset.pos_prefix.length; a++) pushPrefix(prefixPreset.pos_prefix[a]);

    var detectedCounts = detectCountTags(zhText);
    for (var b = 0; b < detectedCounts.length; b++) posBuckets.push([ROLE_ORDER.subject, detectedCounts[b]]);

    if (crowdCtrl === 'no_crowd') posBuckets.push([ROLE_ORDER.subject, 'no other people']);
    else if (crowdCtrl === 'allow_crowd') posBuckets.push([ROLE_ORDER.subject, 'crowd, background people']);

    if (bustCtrl === 'ab_cup') {
      posBuckets.push([ROLE_ORDER.appearance, 'small breasts, modest breasts, natural proportions, slender']);
      hasSmallBustIntent = true;
    }

    for (var c = 0; c < matchedTags.length; c++) {
      var mt = matchedTags[c];
      if (!effectiveNsfw && mt.role === 'nsfw') continue;
      posBuckets.push([ROLE_ORDER[mt.role] || 15, mt.en]);
    }

    posBuckets.sort(function (x, y) { return x[0] - y[0]; });
    var orderedTags = dedupeTokens(posBuckets.map(function (item) { return item[1]; }));

    if (effectiveNsfw) {
      orderedTags = orderedTags.filter(function (t) { return t.toLowerCase() !== 'safe'; });
    } else {
      orderedTags = orderedTags.filter(function (t) {
        var low = t.toLowerCase();
        return low !== 'nsfw' && low !== 'explicit' && low !== 'uncensored';
      });
    }

    var positive = orderedTags.join(', ');
    if (proseEn && proseEn.length >= 6) {
      positive = positive ? (positive + ', ' + proseEn) : proseEn;
    }

    // 4. 自动配套负面提示词
    var negBase = (effectiveNsfw ? preset.neg : ((preset.is_nsfw && !effectiveNsfw) ? MODE_PRESETS.anime_sfw.neg : preset.neg)).slice();
    if (bustCtrl === 'anti_huge' || bustCtrl === 'ab_cup' || hasSmallBustIntent) {
      negBase.push(ANTI_HUGE_BREASTS_NEG);
    }
    var noOtherPeople = crowdCtrl === 'no_crowd' || orderedTags.some(function (t) {
      return t.toLowerCase().indexOf('no other people') !== -1;
    });
    if (noOtherPeople) negBase.push('extra people, crowd');

    var multiGirlsTags = { '3girls': true, '4girls': true, '5girls': true, '6+girls': true };
    if (charCount >= 3 || orderedTags.some(function (t) { return multiGirlsTags[t]; })) {
      negBase.push('duplicate character, clone, fused bodies');
      warnings.push('检测到多人构图（识别到 ' + charCount + ' 个角色）：建议 ComfyUI 里把 CFG 调到 4.5~5.0、步数 32~36，并尽量用 cowboy shot 或分左右站位防串色。');
    }

    var negative = dedupeTokens(negBase).join(', ');
    var elapsedMs = Math.max(0, Math.round(((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - startMs));

    var record = {
      id: randomHex(10),
      time: nowString(),
      zh: zhText,
      mode: mode,
      engine_used: engineUsed,
      elapsed_ms: elapsedMs,
      positive: positive,
      negative: negative,
      prose_en: proseEn,
      matched_tags: matchedTags,
      unmatched_chunks: unmatchedChunks,
      warnings: warnings,
      starred: false
    };

    var items = loadHistory();
    items.unshift(record);
    var stored = saveHistory(items);
    if (!stored.ok) record.warnings.push(stored.error);
    if (stored.removed) record.warnings.push('历史已满，已移除最早的未收藏记录：' + stored.removed + ' 条');
    return { ok: true, result: record };
  }

  return {
    // 核心
    extractEntities: extractEntities,
    detectCountTags: detectCountTags,
    polishMtEnglish: polishMtEnglish,
    dedupeTokens: dedupeTokens,
    cancel: function () { if (stopRequest) stopRequest(); },
    runTranslation: runTranslation,
    MODE_PRESETS: MODE_PRESETS,
    // 历史记录（对应上游 HTTP 接口，界面里调用这些方法）
    getStats: function () {
      return { ok: true, dict_count: getDict().length, history_count: loadHistory().length };
    },
    getHistory: function () {
      return { ok: true, items: loadHistory() };
    },
    toggleStar: function (id) {
      var items = loadHistory();
      for (var i = 0; i < items.length; i++) {
        if (items[i].id === id) { items[i].starred = !items[i].starred; break; }
      }
      return saveHistory(items);
    },
    deleteHistory: function (id) {
      var items = loadHistory().filter(function (it) { return it.id !== id; });
      return saveHistory(items);
    },
    clearHistory: function (keepStarred) {
      if (keepStarred === undefined) keepStarred = true;
      var items = loadHistory().filter(function (it) { return keepStarred && it.starred; });
      return saveHistory(items);
    }
  };
});
