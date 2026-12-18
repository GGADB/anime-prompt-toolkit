/*
 * Anima Prompt Toolkit - new "prompt directory" (Claude Code style)
 * 数据源：window.LOOKUP_DATA（由 upstream/Anima_Prompt_Lookup.html 提取整理）
 * 目标：把原来满屏彩色卡片重构成「正面目录 / 负面目录 + 分步向导」：
 *   角色 → 人数 → 外貌 → 画风 → 镜头 → 动作 → 服装 → 场景 →（18+）→ 成品
 * 点选任意词条即可看到它对应的英文标签，底部随时查看并复制成品。
 */
(function () {
  'use strict';

  var D = window.LOOKUP_DATA;
  var panelEl = document.getElementById('stepPanel');

  if (!D || !D.targetTree) {
    panelEl.innerHTML = '<div class="empty-state">词库数据没有加载出来，请重新安装 App 或检查 assets/app/data/lookup-data.js。</div>';
    return;
  }

  // ---------------------------------------------------------------- utils
  function $(id) { return document.getElementById(id); }

  function escapeHtml(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function stripEmoji(s) {
    var out = String(s === null || s === undefined ? '' : s);
    try { out = out.replace(/\p{Extended_Pictographic}/gu, ''); } catch (e) { /* 旧内核忽略 */ }
    return out.replace(/\uFE0F|\u200D/g, '').replace(/\s+/g, ' ').trim();
  }

  function cleanLabel(s) {
    return stripEmoji(s).replace(/^[\s\-–—·:：\/|]+/, '').trim();
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  function tokenize(en) {
    return String(en || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
  }

  function dedupeTokenList(tokens) {
    var seen = Object.create(null);
    var out = [];
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i].trim();
      if (!t) continue;
      var k = t.toLowerCase();
      if (!seen[k]) { seen[k] = true; out.push(t); }
    }
    return out;
  }

  var toastTimer = null;
  function showToast(msg) {
    var el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  function copyText(text, label) {
    if (!text) { showToast('内容为空，先选几个词吧'); return; }
    var okLabel = label || '已复制到剪贴板';
    var bridge = window.AnimaNative;
    if (bridge && typeof bridge.copyText === 'function') {
      try {
        var ok = bridge.copyText(text);
        showToast(ok === false ? '复制失败，请长按文本框手动复制' : okLabel);
        return;
      } catch (e) { /* 回退到浏览器方式 */ }
    }
    function fallback() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.top = '0';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, ta.value.length);
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        showToast(ok ? okLabel : '复制失败，请长按文本框手动复制');
      } catch (e) {
        showToast('复制失败，请长按文本框手动复制');
      }
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { showToast(okLabel); }, fallback);
    } else {
      fallback();
    }
  }

  // ---------------------------------------------------------------- catalog
  var ROLE_ORDER = {
    quality: 1, rating: 2, subject: 3, character: 4, series: 5, artist: 6,
    style: 7, camera: 8, appearance: 9, expression: 10, clothing: 11, pose: 12,
    nsfw: 13, scene: 14, general: 15
  };

  var seq = 0;
  var CATALOG = new Map();

  function addEntry(o) {
    var e = {};
    for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) e[k] = o[k];
    e.id = 'e' + (++seq);
    e.zhClean = cleanLabel(e.zh || '');
    e.enClean = String(e.en || '').trim();
    e.noteClean = stripEmoji(e.note || '');
    e.nsfw = !!e.nsfw;
    e.searchText = [
      e.zh, e.zhClean, e.enClean, e.noteClean, e.workZh, e.workEn, e.aliases,
      e.groupZh, e.searchContext, e.role
    ].filter(Boolean).join('\n').toLowerCase();
    CATALOG.set(e.id, e);
    return e;
  }

  // --- 1. command groups (画风 / 人数 / 镜头 / 动作 / 服装 / 场景 / NSFW / 负面词) ---
  var GROUPS = {};
  (D.commandTree || []).forEach(function (l1) {
    (l1.children || []).forEach(function (l2) {
      (l2.groups || []).forEach(function (g) {
        var gid = g.id;
        var adultGroup = !!(g.nsfw || l2.nsfw || l1.nsfw) || g.role === 'nsfw';
        var isNeg = g.role === 'negative' || gid === 'cg_negative';
        var ids = [];
        (g.items || []).forEach(function (it) {
          var nsfw = adultGroup || !!it.nsfw;
          if (gid === 'cg_rating' && /^(nsfw|explicit|uncensored|ecchi)$/i.test(String(it.en).trim())) nsfw = true;
          var e = addEntry({
            kind: isNeg ? 'neg' : 'cmd',
            zh: it.zh, en: it.en, note: it.note || '',
            role: isNeg ? 'negative' : (it.role || g.role || 'general'),
            nsfw: nsfw,
            groupId: gid,
            groupZh: cleanLabel(g.zh),
            searchContext: cleanLabel(l1.zh) + ' ' + cleanLabel(l2.zh) + ' ' + cleanLabel(g.zh)
          });
          ids.push(e.id);
        });
        GROUPS[gid] = {
          id: gid, zh: cleanLabel(g.zh), itemIds: ids, isNeg: isNeg, nsfw: adultGroup
        };
      });
    });
  });

  // --- 2. custom OC groups (原创人设 / 发色 / 发型 / 瞳色 / 体型 / 兽耳) ---
  var CUSTOM = {};
  (D.customGroups || []).forEach(function (g, idx) {
    var isIdentity = g.id === 'oc_archetype' || idx === 0;
    var ids = [];
    (g.items || []).forEach(function (it) {
      var e = addEntry({
        kind: isIdentity ? 'oc' : 'look',
        zh: it.zh, en: it.en, note: it.note || '',
        role: it.role || g.role || 'appearance',
        nsfw: false,
        groupId: g.id,
        groupZh: cleanLabel(g.zh),
        searchContext: '原创角色 自定角色 OC ' + cleanLabel(g.zh)
      });
      ids.push(e.id);
    });
    CUSTOM[g.id] = { id: g.id, zh: cleanLabel(g.zh), itemIds: ids };
  });

  // --- 3. characters / artists / works from targetTree ---
  var WORKS = [];
  var WORKS_BY_ID = {};
  var L1_CATS = [];
  var ARTIST_IDS = [];
  var KEY_TO_CHAR = {};

  (D.targetTree || []).forEach(function (l1) {
    if (l1.id === 'l1_artists') {
      (l1.children || []).forEach(function (l2) {
        (l2.works || []).forEach(function (w) {
          (w.items || []).forEach(function (it) {
            if ((it.role || '') !== 'artist') return;
            var e = addEntry({
              kind: 'artist',
              zh: it.zh, en: it.en, note: it.note || '',
              role: 'artist',
              nsfw: !!(it.nsfw || w.nsfw || l2.nsfw || l1.nsfw),
              workZh: cleanLabel(w.zh), workEn: w.en || '',
              groupZh: cleanLabel(l2.zh),
              searchContext: '画师 @画师 ' + cleanLabel(l1.zh) + ' ' + cleanLabel(l2.zh) + ' ' + cleanLabel(w.zh)
            });
            ARTIST_IDS.push(e.id);
          });
        });
      });
      return;
    }

    var cat = { id: l1.id, label: cleanLabel(l1.zh), works: [] };
    (l1.children || []).forEach(function (l2) {
      var l2Label = cleanLabel(l2.zh);
      (l2.works || []).forEach(function (w) {
        var workZh = cleanLabel(w.zh);
        var work = {
          id: w.id, zh: workZh, en: w.en || '', aliases: w.aliases || '',
          nsfw: !!w.nsfw, l2Zh: l2Label, itemIds: []
        };
        (w.items || []).forEach(function (it) {
          if ((it.role || '') !== 'character') return;
          var aliases = [].concat(it.aliases || [], w.aliases || '').join(' ');
          var e = addEntry({
            kind: 'char',
            zh: it.zh, en: it.en, note: it.note || '',
            role: 'character',
            nsfw: !!(it.nsfw || w.nsfw || l2.nsfw || l1.nsfw),
            workId: w.id, workZh: workZh, workEn: work.en,
            l2Zh: l2Label, aliases: aliases,
            searchContext: '角色 人物 ' + cleanLabel(l1.zh) + ' ' + l2Label + ' ' + workZh + ' ' + (w.aliases || '')
          });
          work.itemIds.push(e.id);
          KEY_TO_CHAR[workZh + '\u0001' + e.zhClean] = e;
        });
        if (work.itemIds.length) {
          WORKS.push(work);
          WORKS_BY_ID[work.id] = work;
          cat.works.push(work);
        }
      });
    });
    if (cat.works.length) L1_CATS.push(cat);
  });

  // --- 4. default negative words (from upstream SFW_NEG_ITEMS) ---
  var NEG_DEFAULT_PAIRS = [
    ['黑白 / 单色 / 线稿', 'monochrome, greyscale, sketch, lineart'],
    ['低清 / 最差质量 / 模糊 / JPEG 噪点', 'lowres, worst quality, low quality, blurry, jpeg artifacts'],
    ['人体崩坏 / 手部崩坏 / 多手指', 'bad anatomy, bad hands, extra digits, missing fingers'],
    ['低分标注（排除低分样本）', 'score_1, score_2, score_3'],
    ['写实 / 3D / 油画', 'realistic, photorealistic, 3d, oil painting'],
    ['文字 / 水印 / 签名 / 画师名', 'watermark, signature, artist name, text']
  ];
  var NEG_DEFAULT_IDS = NEG_DEFAULT_PAIRS.map(function (p) {
    return addEntry({
      kind: 'neg_default', zh: p[0], en: p[1], note: '', role: 'negative', nsfw: false,
      groupZh: '基础默认负面词', searchContext: '负面词 防翻车 基础默认 推荐'
    }).id;
  });

  // --- 5. quick style presets ---
  var PRESETS = {
    official_art: {
      label: '官方原画风 · 推荐',
      tokens: [
        ['safe', 'rating'],
        ['official art, official style, anime key visual, anime coloring, clean lineart, studio quality, colored, vivid colors', 'style'],
        ['masterpiece, best quality, very aesthetic, absurdres', 'quality']
      ]
    },
    galgame_cg: {
      label: 'Galgame CG 风',
      tokens: [
        ['safe', 'rating'],
        ['official art, game cg, visual novel, colored, vivid colors, clean lineart, soft shading, luminous lighting', 'style'],
        ['masterpiece, best quality, very aesthetic, absurdres', 'quality']
      ]
    },
    sfw_anime: {
      label: '纯净二次元 · 1girl',
      tokens: [
        ['safe', 'rating'],
        ['1girl, solo', 'subject'],
        ['colored, vivid colors, anime screencap, cel shading, clean lineart', 'style'],
        ['masterpiece, best quality, very aesthetic, absurdres', 'quality']
      ]
    }
  };
  var PRESET_ENTRIES = {};
  Object.keys(PRESETS).forEach(function (key) {
    PRESET_ENTRIES[key] = PRESETS[key].tokens.map(function (tok) {
      return addEntry({
        kind: 'preset', zh: PRESETS[key].label, en: tok[0], note: '', role: tok[1],
        nsfw: false, presetKey: key, groupZh: '起手预设'
      });
    });
  });

  // ---------------------------------------------------------------- sections
  function idsFrom(opts) {
    var ids = [];
    (opts.groups || []).forEach(function (g) {
      if (!GROUPS[g]) { console.warn('[handbook] missing group', g); return; }
      ids = ids.concat(GROUPS[g].itemIds);
    });
    (opts.customs || []).forEach(function (c) {
      if (!CUSTOM[c]) { console.warn('[handbook] missing custom group', c); return; }
      ids = ids.concat(CUSTOM[c].itemIds);
    });
    if (opts.ids) ids = ids.concat(opts.ids);
    return ids;
  }

  function mkSec(key, label, opts) {
    return { key: key, label: label, itemIds: idsFrom(opts || {}) };
  }

  var SECTIONS = {
    count: [
      mkSec('count_main', '人数与路人', { groups: ['cg_subject'] })
    ],
    looks: [
      mkSec('looks_color', '发色', { customs: ['oc_hair_color'] }),
      mkSec('looks_hair', '发型', { customs: ['oc_hair_style'] }),
      mkSec('looks_eyes', '瞳色与五官', { customs: ['oc_eyes_face'] }),
      mkSec('looks_body', '肤色 · 体型 · 胸围', { customs: ['oc_body_bust'] }),
      mkSec('looks_traits', '兽耳 · 翅膀 · 尾巴', { customs: ['oc_traits'] }),
      mkSec('looks_more', '更多外貌词', { groups: ['cg_appearance'] })
    ],
    style: [
      mkSec('style_look', '画风质感', { groups: ['cg_style'] }),
      mkSec('style_quality', '画质词', { groups: ['cg_quality'] }),
      mkSec('style_moe', '萌系 / Q版', { groups: ['cg_moe_age'] }),
      mkSec('style_rating', '安全分级', { groups: ['cg_rating'] }),
      mkSec('style_artist', '@ 画师签名', { ids: ARTIST_IDS })
    ],
    camera: [
      mkSec('camera_main', '镜头与分布', { groups: ['cg_camera'] })
    ],
    action: [
      mkSec('pose', '动作姿态', { groups: ['cg_pose'] }),
      mkSec('expression', '表情与视线', { groups: ['cg_expression'] })
    ],
    cloth: [
      mkSec('cloth_main', '服装与材质', { groups: ['cg_clothing'] }),
      mkSec('cloth_acc', '配饰与道具', { groups: ['cg_accessories'] })
    ],
    scene: [
      mkSec('scene_preset', '大场景一键套用', { groups: ['cg_scene_presets'] }),
      mkSec('scene_fest', '节日氛围', { groups: ['cg_festivals'] }),
      mkSec('scene_bg', '精细背景', { groups: ['cg_bg_places'] }),
      mkSec('scene_weather', '天气与光影', { groups: ['cg_weather_light'] })
    ],
    nsfw: [
      mkSec('nsfw_undress', '穿脱与破甲', { groups: ['cg_nsfw_undress'] }),
      mkSec('nsfw_lingerie', '情趣服饰', { groups: ['cg_nsfw_lingerie'] }),
      mkSec('nsfw_body', '身体细节', { groups: ['cg_nsfw_body'] }),
      mkSec('nsfw_pose', '亲密体位', { groups: ['cg_nsfw_pose'] }),
      mkSec('nsfw_expressions', '表情神态', { groups: ['cg_nsfw_expressions'] }),
      mkSec('nsfw_yuri', '百合互动', { groups: ['cg_nsfw_yuri'] }),
      mkSec('nsfw_acts', '亲密行为', { groups: ['cg_nsfw_acts'] }),
      mkSec('nsfw_props', '道具与束缚', { groups: ['cg_nsfw_props'] }),
      mkSec('nsfw_scenes', '私密场景', { groups: ['cg_nsfw_scenes'] })
    ],
    ng_default: [
      mkSec('ng_default_main', '推荐默认（6）', { ids: NEG_DEFAULT_IDS })
    ],
    ng_more: [
      { key: 'ng_more_main', label: '防翻车细目', itemIds: GROUPS['cg_negative'] ? GROUPS['cg_negative'].itemIds : [] }
    ]
  };

  // ---------------------------------------------------------------- step definitions
  var POS_STEPS = [
    {
      id: 'char', label: '角色', type: 'char',
      hint: '先选你想画的人。上面可以直接搜名字或作品，比如：流萤、五条悟、芙莉莲。点一下选中，再点一下取消。'
    },
    {
      id: 'count', label: '人数', type: 'list', sections: SECTIONS.count,
      hint: '决定画面里有几个人。一个人通常选「1girl」；多人就加 2girls、3girls… 不想出现路人，就选「仅限所选角色」。'
    },
    {
      id: 'looks', label: '外貌', type: 'list', sections: SECTIONS.looks,
      hint: '换发色、发型、瞳色、体型，或者加兽耳、翅膀。完全可选；不选就保留角色原本的设定。'
    },
    {
      id: 'style', label: '画风', type: 'list', sections: SECTIONS.style,
      hint: '挑画面的质感。不知道选什么就点上面的起手预设「官方原画风」，它会自动配好画风、画质和安全分级。'
    },
    {
      id: 'camera', label: '镜头', type: 'list', sections: SECTIONS.camera,
      hint: '决定镜头怎么拍：全身、半身、脸特写，或者多人并排站好。一个人也能选，镜头词会让画面更稳。'
    },
    {
      id: 'action', label: '动作', type: 'list', sections: SECTIONS.action,
      hint: '角色在做什么、是什么表情：站着、坐着、回头看镜头、比个耶……都可以自由叠加。'
    },
    {
      id: 'cloth', label: '服装', type: 'list', sections: SECTIONS.cloth,
      hint: '给角色换衣服、丝袜、配饰。不选就保留角色原本的服装；想画校服、和服、女仆装就在这里挑。'
    },
    {
      id: 'scene', label: '场景', type: 'list', sections: SECTIONS.scene,
      hint: '给角色一个舞台：樱花神社、雨夜霓虹街、雪夜温泉……节日、背景、天气和光影都可以叠加。'
    },
    {
      id: 'nsfw', label: '18+ 成人', type: 'list', sections: SECTIONS.nsfw, nsfwOnly: true,
      hint: '仅限成年角色。这里只列出成年向服饰、身体与互动词条；关掉右上角 18+ 会自动隐藏并移除已选项。'
    },
    { id: 'done', label: '成品', type: 'done' }
  ];

  var NEG_STEPS = [
    {
      id: 'ng_default', label: '基础默认', type: 'list', sections: SECTIONS.ng_default,
      hint: '这 6 条是默认帮你勾好的「防翻车保险」：防黑白、防低画质、防崩手。新手不用改，点一下可以取消或重新勾上。'
    },
    {
      id: 'ng_more', label: '防翻车细目', type: 'list', sections: SECTIONS.ng_more,
      hint: '遇到具体翻车再点：巨乳膨胀、打码、过曝、多头分屏……想压住哪个就点哪个，可以多选。'
    },
    { id: 'ng_done', label: '成品', type: 'done' }
  ];

  POS_STEPS.forEach(function (step) {
    (step.sections || []).forEach(function (sec) {
      sec.itemIds.forEach(function (id) {
        var e = CATALOG.get(id);
        if (e && !e.contextLabel) e.contextLabel = step.label + ' / ' + sec.label;
      });
    });
  });
  NEG_STEPS.forEach(function (step) {
    (step.sections || []).forEach(function (sec) {
      sec.itemIds.forEach(function (id) {
        var e = CATALOG.get(id);
        if (e && !e.contextLabel) e.contextLabel = '负面 / ' + sec.label;
      });
    });
  });

  // Curated popular character list: [work, character]
  var HOT_PAIRS = [
    ['崩坏：星穹铁道', '流萤'], ['崩坏：星穹铁道', '三月七'], ['崩坏：星穹铁道', '卡芙卡'],
    ['崩坏：星穹铁道', '知更鸟'], ['崩坏：星穹铁道', '花火'], ['崩坏：星穹铁道', '黄泉'],
    ['崩坏：星穹铁道', '丹恒'], ['崩坏：星穹铁道', '景元'], ['崩坏：星穹铁道', '砂金'],
    ['崩坏：星穹铁道', '星期日'], ['崩坏：星穹铁道', '白厄'], ['崩坏：星穹铁道', '昔涟'],
    ['原神', '雷电将军 / 影'], ['原神', '芙宁娜 / 水神'], ['原神', '胡桃'], ['原神', '纳西妲'],
    ['原神', '可莉'], ['原神', '派蒙'], ['原神', '钟离'], ['原神', '神里绫华'],
    ['绝区零', '星见雅'], ['绝区零', '艾莲·乔'], ['崩坏3', '爱莉希雅'],
    ['葬送的芙莉莲', '芙莉莲'], ['葬送的芙莉莲', '菲伦'], ['葬送的芙莉莲', '辛美尔'],
    ['咒术回战', '五条悟'], ['咒术回战', '虎杖悠仁'], ['咒术回战', '伏黑惠'], ['咒术回战', '两面宿傩'],
    ['鬼灭之刃', '灶门炭治郎'], ['鬼灭之刃', '灶门祢豆子'], ['鬼灭之刃', '蝴蝶忍 / 虫柱'],
    ['鬼灭之刃', '我妻善逸'], ['鬼灭之刃', '炼狱杏寿郎'],
    ['间谍过家家', '阿尼亚·福杰'], ['间谍过家家', '约尔·福杰 / 荆棘公主'],
    ['链锯人', '玛奇玛'], ['链锯人', '帕瓦'],
    ['我推的孩子', '星野爱'], ['孤独摇滚！', '后藤一里 / 波奇'],
    ['药屋少女的呢喃', '猫猫'], ['药屋少女的呢喃', '壬氏'],
    ['JOJO的奇妙冒险', '空条承太郎'], ['JOJO的奇妙冒险', '迪奥·布兰度'],
    ['排球少年!!', '日向翔阳'], ['蓝色监狱', '洁世一'],
    ['进击的巨人', '三笠·阿克曼'], ['进击的巨人', '艾伦·耶格尔'], ['进击的巨人', '利威尔·阿克曼'],
    ['Fate 系列 / FGO', '阿尔托莉雅 / Saber'], ['Vocaloid / UTAU / SynthV', '初音未来'],
    ['Re:从零开始的异世界生活', '雷姆'], ['东方Project', '博丽灵梦']
  ];
  var HOT_ENTRIES = [];
  HOT_PAIRS.forEach(function (pair) {
    var e = KEY_TO_CHAR[pair[0] + '\u0001' + pair[1]];
    if (e) HOT_ENTRIES.push(e);
    else console.warn('[handbook] hot character not found:', pair[0], pair[1]);
  });

  // ---------------------------------------------------------------- state
  var state = {
    mode: 'pos',
    posStep: 'char',
    negStep: 'ng_default',
    nsfwOn: false,
    charMode: 'ip',
    charCat: 'hot',
    openWorks: {},
    search: '',
    sub: {}
  };
  var posSel = new Map();
  var negSel = new Map();
  var activePresetKey = null;
  var presetEntryIds = [];

  NEG_DEFAULT_IDS.forEach(function (id) { negSel.set(id, CATALOG.get(id)); });

  // ---------------------------------------------------------------- helpers
  function isEntryVisible(e) {
    return !!e && (!e.nsfw || state.nsfwOn);
  }

  function visibleIds(ids) {
    var out = [];
    for (var i = 0; i < ids.length; i++) {
      var e = CATALOG.get(ids[i]);
      if (isEntryVisible(e)) out.push(ids[i]);
    }
    return out;
  }

  function getSteps() {
    if (state.mode === 'neg') return NEG_STEPS;
    return POS_STEPS.filter(function (s) { return !s.nsfwOnly || state.nsfwOn; });
  }

  function currentStep() {
    var steps = getSteps();
    var id = state.mode === 'neg' ? state.negStep : state.posStep;
    for (var i = 0; i < steps.length; i++) if (steps[i].id === id) return steps[i];
    return steps[0];
  }

  function buildOutputs() {
    var posEntries = Array.from(posSel.values());
    var indexed = posEntries.map(function (e, i) { return { e: e, i: i }; });
    indexed.sort(function (a, b) {
      var ra = ROLE_ORDER[a.e.role] || 15;
      var rb = ROLE_ORDER[b.e.role] || 15;
      return ra - rb || a.i - b.i;
    });
    var anyAdult = posEntries.some(function (e) {
      return e.role === 'nsfw' || (e.role === 'rating' && e.nsfw);
    });
    var posTokens = [];
    indexed.forEach(function (x) { posTokens = posTokens.concat(tokenize(x.e.en)); });
    posTokens = dedupeTokenList(posTokens);
    if (anyAdult) {
      posTokens = posTokens.filter(function (t) { return t.toLowerCase() !== 'safe'; });
    } else {
      posTokens = posTokens.filter(function (t) {
        var low = t.toLowerCase();
        return low !== 'nsfw' && low !== 'explicit' && low !== 'uncensored';
      });
    }

    var negEntries = Array.from(negSel.values());
    var negTokens = [];
    negEntries.forEach(function (e) { negTokens = negTokens.concat(tokenize(e.en)); });
    negTokens = dedupeTokenList(negTokens);
    var safetyAdded = [];
    if (anyAdult) {
      var lowSet = {};
      negTokens.forEach(function (t) { lowSet[t.toLowerCase()] = true; });
      ['child', 'loli'].forEach(function (t) {
        if (!lowSet[t]) { negTokens.push(t); safetyAdded.push(t); }
      });
    }

    return {
      posEntries: posEntries,
      negEntries: negEntries,
      posTokens: posTokens,
      negTokens: negTokens,
      pos: posTokens.join(', '),
      neg: negTokens.join(', '),
      anyAdult: anyAdult,
      safetyAdded: safetyAdded
    };
  }

  function searchContext(e) {
    if (e.contextLabel) return e.contextLabel;
    if (e.kind === 'char') return '角色 / ' + e.workZh + (e.l2Zh ? '' : '');
    if (e.kind === 'oc') return '角色 / 原创角色 · ' + e.groupZh;
    if (e.kind === 'look') return '外貌 / ' + e.groupZh;
    if (e.kind === 'artist') return '画风 / @画师';
    if (e.kind === 'neg_default') return '负面 / 基础默认';
    if (e.kind === 'neg') return '负面 / ' + e.groupZh;
    if (e.role === 'nsfw') return '18+ / ' + e.groupZh;
    return e.groupZh || '';
  }

  function rowHtml(e, opts) {
    opts = opts || {};
    var isNeg = e.role === 'negative';
    var selected = isNeg ? negSel.has(e.id) : posSel.has(e.id);
    var note = opts.note !== undefined ? opts.note : e.noteClean;
    return '<button class="row' + (selected ? ' on' : '') + '" type="button" data-item="' + e.id + '" aria-pressed="' + (selected ? 'true' : 'false') + '">' +
      '<span class="mark">' + (selected ? '●' : '○') + '</span>' +
      '<span class="row-body">' +
        '<span class="row-zh">' + escapeHtml(e.zhClean || e.zh) + '</span>' +
        '<span class="row-en">' + escapeHtml(e.enClean) + '</span>' +
        (note ? '<span class="row-note">' + escapeHtml(note) + '</span>' : '') +
      '</span>' +
    '</button>';
  }

  // ---------------------------------------------------------------- rendering
  function renderHeader() {
    var out = buildOutputs();
    var count = $('hbCount');
    if (count) count.textContent = '正面 ' + out.posTokens.length + ' · 负面 ' + out.negTokens.length;
    var toggle = $('nsfwToggle');
    if (toggle) {
      toggle.textContent = state.nsfwOn ? '18+ 开' : '18+ 关';
      toggle.classList.toggle('on', state.nsfwOn);
      toggle.setAttribute('aria-pressed', state.nsfwOn ? 'true' : 'false');
    }
    var tabs = document.querySelectorAll('.mode-tab');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-mode') === state.mode;
      tabs[i].classList.toggle('active', on);
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    var input = $('searchInput');
    if (input && input.value !== state.search) input.value = state.search;
    var clear = $('searchClear');
    if (clear) clear.classList.toggle('hidden', !state.search);
  }

  function renderSteps() {
    var steps = getSteps();
    var cur = currentStep();
    var html = '';
    for (var i = 0; i < steps.length; i++) {
      var s = steps[i];
      var cls = 'step-chip';
      if (s.id === cur.id) cls += ' active';
      if (s.nsfwOnly) cls += ' nsfw-chip';
      if (s.type === 'done') cls += ' done-chip';
      html += '<button class="' + cls + '" type="button" data-step="' + s.id + '">' +
        '<span class="num">' + pad2(i + 1) + '</span><span>' + escapeHtml(s.label) + '</span></button>';
    }
    $('stepsBar').innerHTML = html;
  }

  function renderHint() {
    var q = state.search.trim();
    var hintEl = $('hintText');
    var nextBtn = $('nextBtn');
    var hintRow = $('hintRow');
    if (q) {
      hintRow.classList.remove('hidden');
      hintEl.innerHTML = '<span class="prompt">❯</span>正在「' + (state.mode === 'neg' ? '负面目录' : '正面目录') +
        '」里搜索 <span style="color:var(--text)">' + escapeHtml(q) + '</span>。点结果即可选中或取消；清空搜索回到分步向导。';
      nextBtn.classList.add('hidden');
      return;
    }
    var cur = currentStep();
    var steps = getSteps();
    var idx = steps.indexOf(cur);
    hintEl.innerHTML = '<span class="prompt">❯</span>' + escapeHtml(cur.hint || '');
    if (cur.type === 'done') {
      hintRow.classList.add('hidden');
      nextBtn.classList.add('hidden');
      return;
    }
    hintRow.classList.remove('hidden');
    if (idx < 0 || idx >= steps.length - 1) {
      nextBtn.classList.add('hidden');
    } else {
      nextBtn.classList.remove('hidden');
      nextBtn.textContent = '下一步：' + steps[idx + 1].label + ' →';
    }
  }

  function emptyState(text) {
    return '<div class="empty-state"><span class="prompt">❯</span>' + text + '</div>';
  }

  function presetBoxHtml() {
    var html = '<div class="preset-box"><div class="preset-title"><span class="prompt">❯</span>不想挑？点一个起手预设（自动配好 分级 + 画风 + 画质）</div><div class="preset-btns">';
    Object.keys(PRESETS).forEach(function (key) {
      var on = activePresetKey === key;
      html += '<button class="preset-btn' + (on ? ' active' : '') + '" type="button" data-preset="' + key + '">' +
        (on ? '● ' : '') + escapeHtml(PRESETS[key].label) + '</button>';
    });
    html += '</div><div class="preset-note">再点一次取消；下方仍然可以单独加词，两者会一起进成品。</div></div>';
    return html;
  }

  function renderListStep(step) {
    var sections = step.sections || [];
    if (!sections.length) { panelEl.innerHTML = emptyState('这个步骤还没有词条。'); return; }

    var idx = state.sub[step.id] || 0;
    if (idx < 0 || idx >= sections.length) idx = 0;
    var visibleBySec = sections.map(function (sec) { return visibleIds(sec.itemIds); });

    var html = '';
    if (step.id === 'style') html += presetBoxHtml();
    if (step.id === 'nsfw') {
      html += '<div class="adult-notice">仅限成年角色。这里只显示成年向分类；关掉右上角 18+ 会立即隐藏内容，并移除你已选的 18+ 词条。</div>';
    }

    if (sections.length > 1) {
      html += '<div class="subtabs">';
      for (var i = 0; i < sections.length; i++) {
        html += '<button class="subtab' + (i === idx ? ' active' : '') + '" type="button" data-sub="' + i + '">' +
          escapeHtml(sections[i].label) + '<span class="cnt">' + visibleBySec[i].length + '</span></button>';
      }
      html += '</div>';
    } else {
      html += '<div class="section-title">' + escapeHtml(sections[0].label) + ' · ' + visibleBySec[0].length + ' 项</div>';
    }

    var ids = visibleBySec[idx];
    if (!ids.length) {
      html += emptyState(state.nsfwOn ? '这个分类暂时没有词条。' : '这个分类的内容需要打开 18+ 才会显示。');
    } else {
      html += '<div class="list">';
      for (var j = 0; j < ids.length; j++) {
        var e = CATALOG.get(ids[j]);
        html += rowHtml(e, { note: e.noteClean || '' });
      }
      html += '</div>';
    }
    panelEl.innerHTML = html;
  }

  function renderCharPanel() {
    var html = '';

    // selected character prompt preview (one tap to copy)
    var picked = Array.from(posSel.values()).filter(function (e) {
      return e.kind === 'char' || e.kind === 'oc';
    });
    if (picked.length) {
      html += '<div class="picked-box"><div class="picked-title"><span>已选角色提示词</span><span class="dim">点一下直接复制</span></div>';
      picked.forEach(function (e) {
        html += '<button class="picked-row" type="button" data-copy-text="' + escapeHtml(e.enClean) + '">' +
          '<span class="prompt">❯</span> <span class="zh">' + escapeHtml(e.zhClean) + '</span>' +
          '<span class="en">→ ' + escapeHtml(e.enClean) + '</span></button>';
      });
      html += '</div>';
    }

    html += '<div class="char-modes">' +
      '<button class="char-mode-btn' + (state.charMode === 'ip' ? ' active' : '') + '" type="button" data-charmode="ip">指定角色 · 动漫 / 游戏</button>' +
      '<button class="char-mode-btn' + (state.charMode === 'oc' ? ' active' : '') + '" type="button" data-charmode="oc">自己捏 · 原创角色</button>' +
      '</div>';

    if (state.charMode === 'oc') {
      html += '<div class="inline-note"><span class="prompt">❯</span>先挑一个原创人设身份；想加发色、发型、瞳色、体型或兽耳，就去上面的「外貌」步骤继续捏。</div>';
      var ocIds = CUSTOM['oc_archetype'] ? CUSTOM['oc_archetype'].itemIds : [];
      html += '<div class="section-title">原创人设 · ' + ocIds.length + ' 项</div><div class="list">';
      ocIds.forEach(function (id) {
        var e = CATALOG.get(id);
        html += rowHtml(e, { note: e.noteClean || '' });
      });
      html += '</div>';
      panelEl.innerHTML = html;
      return;
    }

    // category tabs: hot + each main L1 group
    var catKey = state.charCat;
    var catExists = catKey === 'hot' || L1_CATS.some(function (c) { return c.id === catKey; });
    if (!catExists) catKey = 'hot';
    var tabsHtml = '<button class="subtab' + (catKey === 'hot' ? ' active' : '') + '" type="button" data-charcat="hot">热门角色<span class="cnt">' + HOT_ENTRIES.filter(isEntryVisible).length + '</span></button>';
    L1_CATS.forEach(function (c) {
      var n = 0;
      c.works.forEach(function (w) { n += visibleIds(w.itemIds).length; });
      tabsHtml += '<button class="subtab' + (catKey === c.id ? ' active' : '') + '" type="button" data-charcat="' + c.id + '">' +
        escapeHtml(c.label) + '<span class="cnt">' + n + '</span></button>';
    });
    html += '<div class="subtabs">' + tabsHtml + '</div>';

    if (catKey === 'hot') {
      html += '<div class="section-title">大家常点的角色 · 点名字直接选 · 也可以在上面搜</div><div class="list">';
      HOT_ENTRIES.filter(isEntryVisible).forEach(function (e) {
        html += rowHtml(e, { note: e.workZh + (e.noteClean ? ' · ' + e.noteClean : '') });
      });
      html += '</div>';
    } else {
      var cat = L1_CATS.filter(function (c) { return c.id === catKey; })[0];
      html += '<div class="list-meta">共 ' + cat.works.length + ' 部作品 · 点作品名展开角色 · 点角色名选中</div>';
      cat.works.forEach(function (w) {
        var ids = visibleIds(w.itemIds);
        if (!ids.length) return;
        var open = !!state.openWorks[w.id];
        html += '<div class="work' + (open ? ' open' : '') + '">' +
          '<button class="work-head" type="button" data-work="' + w.id + '" aria-expanded="' + (open ? 'true' : 'false') + '">' +
            '<span class="work-arrow">' + (open ? '▾' : '▸') + '</span>' +
            '<span class="work-name">' + escapeHtml(w.zh) + '</span>' +
            '<span class="work-count">' + ids.length + ' 位</span>' +
          '</button>';
        if (open) {
          html += '<div class="work-en-line">' + escapeHtml(w.en) + '</div><div class="work-items">';
          ids.forEach(function (id) {
            var e = CATALOG.get(id);
            html += rowHtml(e, { note: e.noteClean || '' });
          });
          html += '</div>';
        }
        html += '</div>';
      });
    }

    panelEl.innerHTML = html;
  }

  function renderSearch(q) {
    var isNegMode = state.mode === 'neg';
    var results = [];
    CATALOG.forEach(function (e) {
      if (e.kind === 'preset') return;
      var entryIsNeg = e.role === 'negative';
      if (entryIsNeg !== isNegMode) return;
      if (e.nsfw && !state.nsfwOn) return;
      if (e.searchText.indexOf(q) === -1) return;
      results.push(e);
    });

    var MAX = 150;
    var shown = results.slice(0, MAX);
    var modeName = isNegMode ? '负面目录' : '正面目录';
    var html = '<div class="list-meta"><span class="prompt">❯</span>在' + modeName + '中找到 ' + results.length + ' 个结果' +
      (results.length > MAX ? '，只显示前 ' + MAX + ' 个，再输入具体一点' : '') +
      (isNegMode ? '' : '。负面词请切到「负面目录」搜') + '</div>';

    if (!shown.length) {
      html += emptyState('没找到「' + escapeHtml(q) + '」。<br>换个更短的关键词试试，比如只输入名字里的两个字；或者切到' + (isNegMode ? '正面目录' : '负面目录') + '找另一类词。');
    } else {
      html += '<div class="list">';
      shown.forEach(function (e) { html += rowHtml(e, { note: searchContext(e) }); });
      html += '</div>';
    }
    panelEl.innerHTML = html;
  }

  function renderOutputPanel() {
    var out = buildOutputs();
    var html = '<div class="done-lead"><span class="prompt">❯</span> <strong>选好了。</strong>把下面两段分别粘进 ComfyUI：正面 → 正面提示词框，负面 → 负面提示词框。文本框里还能手动微调，改完再复制。</div>';

    html += '<div class="out-block pos"><div class="out-head"><div class="out-title">正面提示词 <span class="out-sub">Positive · ' + out.posTokens.length + ' 个标签</span></div>' +
      '<button class="btn primary sm" type="button" data-action="copy-pos">复制正面</button></div>' +
      '<textarea class="out-area" id="posOut" rows="6" spellcheck="false" placeholder="还没选正面词。回「角色」挑一个人，或者点上面任意步骤继续选。">' + escapeHtml(out.pos) + '</textarea></div>';

    html += '<div class="out-block neg"><div class="out-head"><div class="out-title">负面提示词 <span class="out-sub">Negative · ' + out.negTokens.length + ' 个标签</span></div>' +
      '<button class="btn sm" type="button" data-action="copy-neg">复制负面</button></div>' +
      '<textarea class="out-area" id="negOut" rows="4" spellcheck="false" placeholder="还没有负面词。可以去「负面目录」挑几条。">' + escapeHtml(out.neg) + '</textarea></div>';

    if (out.safetyAdded.length) {
      html += '<div class="safety-note">已为成人向选项自动加上保护性负面词：' + escapeHtml(out.safetyAdded.join(', ')) + '（防止幼态化）。</div>';
    }

    html += '<div class="out-actions"><button class="btn ghost" type="button" data-action="clear-all">清空全部重选</button></div>';
    html += '<div class="out-tip"><span class="prompt">❯</span>想换装或加场景？点上面任意步骤继续挑，成品会自动更新。正面和负面是分开的两段，各自复制对应那一段。</div>';
    panelEl.innerHTML = html;
  }

  function renderCmdbar() {
    var out = buildOutputs();
    var cur = currentStep();
    var done = cur.type === 'done';
    var txt;
    if (state.mode === 'neg') {
      txt = out.negTokens.length ? ('负面 ' + out.negTokens.length + ' 个标签 · 正面 ' + out.posTokens.length + ' 个') : '还没选词 · 点右边看成品';
    } else if (out.posEntries.length) {
      var chars = out.posEntries.filter(function (e) { return e.kind === 'char' || e.kind === 'oc'; });
      if (chars.length) {
        var c = chars[chars.length - 1];
        txt = '已选 ' + c.zhClean + (chars.length > 1 ? ' 等 ' + chars.length + ' 位' : '') + ' · 共 ' + out.posTokens.length + ' 个标签';
      } else {
        txt = '正面 ' + out.posTokens.length + ' 个标签 · 负面 ' + out.negTokens.length + ' 个';
      }
    } else if (out.negTokens.length) {
      txt = '还没选正面词 · 负面 ' + out.negTokens.length + ' 个';
    } else {
      txt = '还没选词 · 点右边看成品';
    }
    $('cmdbarText').textContent = txt;
    $('cmdbarGo').textContent = done ? '继续挑词 ↑' : '查看成品 ⏎';
  }

  function renderPanel() {
    var q = state.search.trim();
    if (q) { renderSearch(q); return; }
    var cur = currentStep();
    if (cur.type === 'char') { renderCharPanel(); return; }
    if (cur.type === 'done') { renderOutputPanel(); return; }
    renderListStep(cur);
  }

  var rolled = new Set();
  var previousMix = null;
  // Limit each slot to compatible, non-adult directory entries.
  var pools = {
    quality: ['masterpiece','best quality','highres','very aesthetic'],
    rating: ['safe'],
    style: ['official art','anime screencap','cel shading','watercolor (medium)','painterly','pastel colors'],
    camera: ['full body','upper body','cowboy shot','from above','wide shot'],
    pose: ['standing','sitting','stretching','arms behind head','hand in own hair'],
    expression: ['gentle smile','looking at viewer','looking away','smirk','expressionless'],
    clothing: ['kimono','yukata','oversized shirt','miko','gothic lolita'],
    bg_places: ['greenhouse','enchanted forest','spaceship interior','ancient ruins','cafe interior','simple background','train interior']
  };

  function rollPrompt() {
    var before = buildOutputs();
    if (before.anyAdult || before.posEntries.some(function(e) { return e.nsfw; })) {
      showToast('请先移除成人词条再随机组合');
      return;
    }
    var next = new Map(posSel);
    rolled.forEach(function(id) { next.delete(id); });
    var fixed = Array.from(next.values());
    var added = new Set();
    function pick(entries) {
      var options = entries.filter(function(e) { return e && !e.nsfw && e.enClean; });
      var fresh = options.filter(function(e) { return !rolled.has(e.id); });
      if (fresh.length) options = fresh;
      if (!options.length) return;
      var e = options[Math.floor(Math.random() * options.length)];
      next.set(e.id,e);
      added.add(e.id);
    }
    if (state.charMode === 'ip' && !fixed.some(function(e) {
      return ['character','subject','appearance'].indexOf(e.role) >= 0 || e.kind === 'oc';
    })) pick(HOT_ENTRIES);
    Object.keys(pools).forEach(function(slot) {
      var id = 'cg_' + slot;
      var role = slot === 'bg_places' ? 'scene' : slot;
      if (!GROUPS[id] || fixed.some(function(e) { return e.groupId === id || e.role === role; })) return;
      pick(GROUPS[id].itemIds.map(function(key) { return CATALOG.get(key); }).filter(function(e) {
        return pools[slot].indexOf(e.enClean.split(',')[0]) >= 0;
      }));
    });
    if (!added.size) { showToast('可随机的分类都已手选'); return; }
    previousMix = { selection: posSel, ids: rolled };
    posSel = next;
    rolled = added;
    clearSearchAndGo('done');
  }

  function mixAction(undo) {
    var pos = $('posOut'), neg = $('negOut');
    var out = buildOutputs();
    if (pos && pos.value !== out.pos) {
      showToast('正面词已手改，请先复制或恢复原文');
      return;
    }
    var negative = neg && neg.value;
    if (undo && previousMix) {
      posSel = previousMix.selection;
      rolled = previousMix.ids;
      previousMix = null;
      clearSearchAndGo('done');
    } else if (!undo) rollPrompt();
    if (neg && $('negOut')) $('negOut').value = negative;
  }
  $('mix').onclick = function() { mixAction(false); };
  $('undoMix').onclick = function() { mixAction(true); };

  function render() {
    $('mixBar').classList.toggle('hidden',state.mode !== 'pos');
    $('mix').textContent = rolled.size ? '换一组' : '随机组合';
    $('undoMix').classList.toggle('hidden', !previousMix);
    $('mixInfo').textContent = rolled.size ? '随机 ' + rolled.size + ' 项 · 保留手选词' : '保留手选词，随机补齐';
    if (!state.nsfwOn && state.posStep === 'nsfw') state.posStep = 'style';
    renderHeader();
    renderSteps();
    renderHint();
    renderPanel();
    renderCmdbar();
  }

  // ---------------------------------------------------------------- interactions
  function applyPreset(key) {
    if (!PRESET_ENTRIES[key]) return;
    previousMix = null;
    presetEntryIds.forEach(function (id) { posSel.delete(id); });
    presetEntryIds = [];
    if (activePresetKey === key) {
      activePresetKey = null;
      showToast('已取消起手预设');
    } else {
      activePresetKey = key;
      PRESET_ENTRIES[key].forEach(function (e) {
        posSel.set(e.id, e);
        presetEntryIds.push(e.id);
      });
      showToast('已套用：' + PRESETS[key].label);
    }
    render();
  }

  function toggleItem(id) {
    var e = CATALOG.get(id);
    if (!e) return;
    if (e.role === 'negative') {
      if (negSel.has(id)) negSel.delete(id); else negSel.set(id, e);
    } else {
      previousMix = null;
      rolled.delete(id);
      if (posSel.has(id)) {
        posSel.delete(id);
      } else {
        if (e.nsfw && !state.nsfwOn) { showToast('请先点右上角打开 18+ 目录'); return; }
        posSel.set(id, e);
        if (e.kind === 'char' || e.kind === 'oc') {
          showToast('已选 ' + e.zhClean + ' → ' + e.enClean);
        }
      }
    }
    render();
  }

  function handleAction(action) {
    if (action === 'copy-pos') {
      var posEl = $('posOut');
      var posText = posEl ? posEl.value.trim() : buildOutputs().pos;
      copyText(posText, '已复制正面提示词');
    } else if (action === 'copy-neg') {
      var negEl = $('negOut');
      var negText = negEl ? negEl.value.trim() : buildOutputs().neg;
      copyText(negText, '已复制负面提示词');
    } else if (action === 'clear-all') {
      previousMix = null;
      rolled.clear();
      posSel.clear();
      negSel.clear();
      presetEntryIds = [];
      activePresetKey = null;
      NEG_DEFAULT_IDS.forEach(function (id) { negSel.set(id, CATALOG.get(id)); });
      state.openWorks = {};
      state.sub = {};
      state.posStep = 'char';
      state.negStep = 'ng_default';
      showToast('已清空，负面词恢复为默认 6 条');
      render();
    }
  }

  function clearSearchAndGo(stepId) {
    state.search = '';
    var input = $('searchInput');
    if (input) { input.value = ''; input.blur(); }
    if (state.mode === 'neg') state.negStep = stepId; else state.posStep = stepId;
    window.scrollTo(0, 0);
    render();
  }

  // --- header ---
  $('nsfwToggle').addEventListener('click', function () {
    state.nsfwOn = !state.nsfwOn;
    if (!state.nsfwOn) {
      Array.from(posSel.entries()).forEach(function (pair) {
        if (pair[1].nsfw) posSel.delete(pair[0]);
      });
      presetEntryIds = presetEntryIds.filter(function (id) { return posSel.has(id); });
      if (state.posStep === 'nsfw') state.posStep = 'style';
    }
    showToast(state.nsfwOn ? '已打开 18+ 目录 · 仅限成年角色' : '已隐藏并移除 18+ 内容');
    render();
  });

  var modeTabs = document.querySelectorAll('.mode-tab');
  for (var mt = 0; mt < modeTabs.length; mt++) {
    modeTabs[mt].addEventListener('click', function () {
      var mode = this.getAttribute('data-mode');
      if (mode === state.mode) return;
      state.mode = mode;
      state.search = '';
      var input = $('searchInput');
      if (input) { input.value = ''; input.blur(); }
      window.scrollTo(0, 0);
      render();
    });
  }

  // --- search ---
  $('searchInput').addEventListener('input', function () {
    state.search = this.value;
    renderHeader();
    renderHint();
    renderPanel();
    renderCmdbar();
  });
  $('searchClear').addEventListener('click', function () {
    state.search = '';
    $('searchInput').value = '';
    render();
    $('searchInput').focus();
  });

  // --- steps bar ---
  $('stepsBar').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-step]');
    if (!btn) return;
    var id = btn.getAttribute('data-step');
    state.search = '';
    var input = $('searchInput');
    if (input) { input.value = ''; input.blur(); }
    if (state.mode === 'neg') state.negStep = id; else state.posStep = id;
    window.scrollTo(0, 0);
    render();
  });

  // --- next button ---
  $('nextBtn').addEventListener('click', function () {
    var steps = getSteps();
    var cur = currentStep();
    var idx = steps.indexOf(cur);
    if (idx < 0 || idx >= steps.length - 1) return;
    var next = steps[idx + 1];
    state.search = '';
    var input = $('searchInput');
    if (input) { input.value = ''; input.blur(); }
    if (state.mode === 'neg') state.negStep = next.id; else state.posStep = next.id;
    window.scrollTo(0, 0);
    render();
  });

  // --- bottom command bar ---
  $('cmdbar').addEventListener('click', function () {
    var cur = currentStep();
    var steps = getSteps();
    if (cur.type === 'done') {
      if (state.mode === 'neg') state.negStep = steps[0].id; else state.posStep = steps[0].id;
    } else {
      if (state.mode === 'neg') state.negStep = 'ng_done'; else state.posStep = 'done';
    }
    state.search = '';
    var input = $('searchInput');
    if (input) { input.value = ''; input.blur(); }
    window.scrollTo(0, 0);
    render();
  });

  // --- panel delegation ---
  panelEl.addEventListener('click', function (e) {
    var t = e.target;
    var copyBtn = t.closest('[data-copy-text]');
    if (copyBtn) { copyText(copyBtn.getAttribute('data-copy-text') || '', '已复制角色提示词'); return; }

    var presetBtn = t.closest('[data-preset]');
    if (presetBtn) { applyPreset(presetBtn.getAttribute('data-preset')); return; }

    var actionBtn = t.closest('[data-action]');
    if (actionBtn) { handleAction(actionBtn.getAttribute('data-action')); return; }

    var workBtn = t.closest('[data-work]');
    if (workBtn) {
      var wid = workBtn.getAttribute('data-work');
      if (state.openWorks[wid]) delete state.openWorks[wid]; else state.openWorks[wid] = true;
      renderPanel();
      return;
    }

    var itemBtn = t.closest('[data-item]');
    if (itemBtn) { toggleItem(itemBtn.getAttribute('data-item')); return; }

    var subBtn = t.closest('[data-sub]');
    if (subBtn) {
      state.sub[currentStep().id] = parseInt(subBtn.getAttribute('data-sub'), 10) || 0;
      renderPanel();
      return;
    }

    var charModeBtn = t.closest('[data-charmode]');
    if (charModeBtn) { state.charMode = charModeBtn.getAttribute('data-charmode'); renderPanel(); return; }

    var charCatBtn = t.closest('[data-charcat]');
    if (charCatBtn) { state.charCat = charCatBtn.getAttribute('data-charcat'); renderPanel(); return; }
  });

  // ---------------------------------------------------------------- boot
  render();
})();
