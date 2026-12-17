# -*- coding: utf-8 -*-
"""
Anima Aesthetic v1.1 自然语言提示词翻译机 (独立桌面网页工具后端)
- 免 API Key、免本地大模型、零显存占用
- 双引擎：
  1) 混合联网引擎：内置 1,500+ 二次元角色/画师/专词保护替换 + Google/MyMemory 免费在线自然语言翻译（自动容灾）
  2) 纯离线词典引擎：断网秒出 Anima 标准英文标签
- 自动生成配套负面提示词 + 本地持久化历史记录 (history.json)
"""

import json
import os
import re
import socket
import sys
import threading
import time
import urllib.parse
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    import requests
except ImportError:
    requests = None

APP_DIR = os.path.dirname(os.path.abspath(__file__))
DICT_PATH = os.path.join(APP_DIR, "anima_dict.json")
HISTORY_PATH = os.path.join(APP_DIR, "history.json")
INDEX_PATH = os.path.join(APP_DIR, "index.html")

HISTORY_LOCK = threading.Lock()

ROLE_ORDER = {
    "quality": 1,
    "rating": 2,
    "subject": 3,
    "character": 4,
    "series": 5,
    "artist": 6,
    "style": 7,
    "camera": 8,
    "appearance": 9,
    "expression": 10,
    "clothing": 11,
    "pose": 12,
    "nsfw": 13,
    "scene": 14,
    "general": 15,
}

# Post-processing fixes for common Chinese->English machine translation pitfalls in anime prompts
MT_FIXUPS = [
    (r"\bblack silk stockings\b", "black pantyhose"),
    (r"\bblack silk\b", "black pantyhose"),
    (r"\bwhite silk stockings\b", "white pantyhose"),
    (r"\bwhite silk\b", "white pantyhose"),
    (r"\bdouble ponytails\b", "twintails"),
    (r"\btwin ponytails\b", "twintails"),
    (r"\bcelluloid\b", "cel shading"),
    (r"\barmor[- ]piercing\b", "torn clothes, battle damage"),
    (r"\barmor breaking\b", "torn clothes, battle damage"),
    (r"\blooking at the camera\b", "looking at viewer"),
    (r"\blooking into the camera\b", "looking at viewer"),
    (r"\blooking at the lens\b", "looking at viewer"),
    (r"\bflat[- ]chested\b", "flat chest"),
    (r"\bA[- ]cup\b", "flat chest, very small breasts"),
    (r"\bB[- ]cup\b", "small breasts, modest breasts"),
    (r"\bdumb hair\b", "ahoge"),
    (r"\bpassers[- ]by\b", "passersby"),
]

# Detect Chinese numeric subject counts without hardcoding
CN_NUM_MAP = {
    "一": 1, "1": 1, "单": 1,
    "两": 2, "二": 2, "双": 2, "2": 2,
    "三": 3, "3": 3,
    "四": 4, "4": 4,
    "五": 5, "5": 5,
    "六": 6, "6": 6,
    "七": 7, "7": 7,
    "八": 8, "8": 8,
}

# Underage / minor safety safeguard terms (never combine with NSFW)
MINOR_GUARD_PATTERNS = [
    r"萝莉", r"幼女", r"小学生", r"儿童", r"小孩", r"正太", r"\bloli\b", r"\bshota\b", r"\bchild\b",
]

MODE_PRESETS = {
    "official_sfw": {
        "pos_prefix": ["masterpiece, best quality, safe", "official art, official style, anime key visual, anime coloring, clean lineart, studio quality, colored, vivid colors"],
        "neg": [
            "monochrome, greyscale, sketch, lineart",
            "lowres, worst quality, low quality, blurry, jpeg artifacts",
            "bad anatomy, bad hands, extra digits, missing fingers",
            "score_1, score_2, score_3",
            "realistic, photorealistic, 3d, oil painting",
            "text, gibberish text, watermark, signature, artist name",
        ],
        "is_nsfw": False,
    },
    "anime_sfw": {
        "pos_prefix": ["masterpiece, best quality, very aesthetic, absurdres, safe", "colored, vivid colors, anime screencap, cel shading, clean lineart"],
        "neg": [
            "monochrome, greyscale, sketch, lineart",
            "lowres, worst quality, low quality, blurry, jpeg artifacts",
            "bad anatomy, bad hands, extra digits, missing fingers",
            "score_1, score_2, score_3",
            "realistic, photorealistic, 3d, oil painting",
            "text, watermark, signature, artist name",
        ],
        "is_nsfw": False,
    },
    "nsfw_adult": {
        "pos_prefix": ["masterpiece, best quality, very aesthetic, absurdres", "uncensored, nsfw, mature female", "colored, vivid colors, anime screencap, cel shading, clean lineart"],
        "neg": [
            "censored, bar censor, mosaic censoring",
            "monochrome, greyscale, sketch, lineart",
            "lowres, worst quality, low quality, blurry, jpeg artifacts",
            "bad anatomy, bad hands, extra digits, missing fingers",
            "score_1, score_2, score_3",
            "realistic, photorealistic, 3d, oil painting",
            "child, loli",
        ],
        "is_nsfw": True,
    },
    "nsfw_yuri": {
        "pos_prefix": ["masterpiece, best quality, very aesthetic, absurdres", "uncensored, nsfw, explicit, 2girls, yuri, girls love, mature female", "colored, vivid colors, anime screencap, cel shading, clean lineart"],
        "neg": [
            "censored, bar censor, mosaic censoring",
            "monochrome, greyscale, sketch, lineart",
            "lowres, worst quality, low quality, blurry, jpeg artifacts",
            "bad anatomy, bad hands, extra digits, missing fingers",
            "score_1, score_2, score_3",
            "realistic, photorealistic, 3d, oil painting",
            "child, loli",
        ],
        "is_nsfw": True,
    },
    "raw_only": {
        "pos_prefix": [],
        "neg": [
            "monochrome, greyscale, sketch, lineart",
            "lowres, worst quality, low quality, blurry, jpeg artifacts",
            "bad anatomy, bad hands, score_1, score_2, score_3",
            "realistic, photorealistic, 3d, oil painting",
        ],
        "is_nsfw": False,
    },
}

ANTI_HUGE_BREASTS_NEG = "huge breasts, gigantic breasts, large breasts, big breasts, massive breasts, cleavage"


def load_dictionary():
    if not os.path.exists(DICT_PATH):
        return []
    with open(DICT_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


ANIMA_DICT = load_dictionary()


def load_history():
    with HISTORY_LOCK:
        if not os.path.exists(HISTORY_PATH):
            return []
        try:
            with open(HISTORY_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
                return data if isinstance(data, list) else []
        except Exception:
            return []


def save_history(items):
    with HISTORY_LOCK:
        with open(HISTORY_PATH, "w", encoding="utf-8") as f:
            json.dump(items[:200], f, ensure_ascii=False, indent=2)


def add_history_record(rec):
    items = load_history()
    items.insert(0, rec)
    save_history(items)


def dedupe_tokens(tag_chunks):
    seen = set()
    out = []
    for chunk in tag_chunks:
        for part in str(chunk).split(","):
            t = part.strip()
            if not t:
                continue
            k = t.lower()
            if k not in seen:
                seen.add(k)
                out.append(t)
    return out


def extract_entities(text):
    """
    Greedy longest-match scan of Chinese text against ANIMA_DICT.
    Also prepares a 'replaced_text' where matched characters/terms become clean English anchors
    for natural-language MT, plus tracks matched tags and any sfw_only trigger.
    """
    lower_text = text.lower()
    n = len(text)
    used = [False] * n
    matches = []  # (start, end, entry)

    # First detect explicit @artist mentions written directly by user
    for m in re.finditer(r"@[a-zA-Z0-9_\-\(\)\s\.]{2,32}", text):
        s, e = m.start(), m.end()
        # Trim trailing spaces/punctuation
        raw = text[s:e].strip().rstrip(",，。、 ")
        if len(raw) >= 3:
            e = s + len(raw)
            for i in range(s, e):
                used[i] = True
            matches.append((s, e, {"zh": raw, "en": raw.lower(), "role": "artist", "sfw_only": False}))

    # Greedy longest-match over ANIMA_DICT (already sorted by len desc)
    for entry in ANIMA_DICT:
        key = entry["zh"].lower()
        klen = len(key)
        if klen < 2:
            continue
        start_pos = 0
        while True:
            idx = lower_text.find(key, start_pos)
            if idx == -1:
                break
            end_idx = idx + klen
            if not any(used[idx:end_idx]):
                for i in range(idx, end_idx):
                    used[i] = True
                matches.append((idx, end_idx, entry))
            start_pos = end_idx

    matches.sort(key=lambda x: x[0])

    # Build text with short English anchor names for MT (so grammar stays smooth!)
    # and also collect unmatched Chinese fragments for offline mode visibility
    pieces_for_mt = []
    unmatched_chunks = []
    cursor = 0
    for s, e, entry in matches:
        if s > cursor:
            seg = text[cursor:s]
            pieces_for_mt.append(seg)
            cleaned_seg = re.sub(r"[\s,，。、！!？?；;：:（）\(\)的了在和与着把给]+", " ", seg).strip()
            if cleaned_seg:
                unmatched_chunks.append(cleaned_seg)
        # Choose a clean short anchor for MT sentence continuity
        first_en = entry["en"].split(",")[0].strip()
        if first_en == "safe" and len(entry["en"].split(",")) > 1:
            first_en = entry["en"].split(",")[1].strip()
        # Strip parenthetical disambiguator like "(genshin impact)" inside prose so MT reads naturally
        anchor = re.sub(r"\s*\([^)]*\)", "", first_en).strip()
        if entry["role"] in ("character", "series"):
            pieces_for_mt.append(f" {anchor} ")
        elif entry["role"] in ("clothing", "appearance", "scene", "pose"):
            pieces_for_mt.append(f" {anchor} ")
        else:
            # Pure style/artist/rating tags don't need to clutter the narrative sentence
            pieces_for_mt.append(" ")
        cursor = e

    if cursor < n:
        tail = text[cursor:]
        pieces_for_mt.append(tail)
        cleaned_tail = re.sub(r"[\s,，。、！!？?；;：:（）\(\)的了在和与着把给]+", " ", tail).strip()
        if cleaned_tail:
            unmatched_chunks.append(cleaned_tail)

    mt_input = re.sub(r"\s+", " ", "".join(pieces_for_mt)).strip()
    return matches, mt_input, unmatched_chunks


def detect_count_tags(text):
    """Detect explicit Chinese count mentions like '3个女生', '两名少女', '一个人' without forcing character count."""
    found = []
    # Girls count
    m_g = re.search(r"([一二两三四五六七八1-8])\s*(?:个|名|位)?\s*(?:女生|女孩|少女|妹子|美少女|女角色|姐妹|人)", text)
    if m_g:
        num = CN_NUM_MAP.get(m_g.group(1))
        if num == 1:
            found.append("1girl")
        elif num and 2 <= num <= 5:
            found.append(f"{num}girls")
        elif num and num >= 6:
            found.append("6+girls")
    m_b = re.search(r"([一二两三四五1-5])\s*(?:个|名|位)?\s*(?:男生|男孩|少年|男主|男性)", text)
    if m_b:
        num = CN_NUM_MAP.get(m_b.group(1))
        if num == 1:
            found.append("1boy")
        elif num and num >= 2:
            found.append(f"{num}boys")
    return found


def translate_google_web(text):
    if not requests:
        raise RuntimeError("requests 库不可用")
    url = "https://translate.googleapis.com/translate_a/single"
    params = {"client": "gtx", "sl": "zh-CN", "tl": "en", "dt": "t", "q": text}
    r = requests.get(url, params=params, timeout=7, headers={"User-Agent": "Mozilla/5.0"})
    r.raise_for_status()
    data = r.json()
    translated = "".join(seg[0] for seg in data[0] if seg and seg[0])
    return translated.strip()


def translate_mymemory(text):
    if not requests:
        raise RuntimeError("requests 库不可用")
    url = "https://api.mymemory.translated.net/get"
    params = {"q": text, "langpair": "zh-CN|en"}
    r = requests.get(url, params=params, timeout=8, headers={"User-Agent": "Mozilla/5.0"})
    r.raise_for_status()
    data = r.json()
    translated = (data.get("responseData") or {}).get("translatedText") or ""
    if not translated or "MYMEMORY WARNING" in translated.upper():
        raise RuntimeError("MyMemory 临时限流")
    return translated.strip()


def polish_mt_english(en_text):
    if not en_text:
        return ""
    s = en_text.strip()
    for pat, rep in MT_FIXUPS:
        s = re.sub(pat, rep, s, flags=re.IGNORECASE)
    # Collapse weird spaces around punctuation
    s = re.sub(r"\s+([,\.!?;:])", r"\1", s)
    s = re.sub(r"\s{2,}", " ", s)
    # Lowercase leading capital for smooth Anima hybrid prompting while keeping proper readability
    s = s.strip(" ,.")
    return s


def has_chinese(s):
    return bool(re.search(r"[\u4e00-\u9fff]", s))


def run_translation(payload):
    t0 = time.time()
    zh_text = (payload.get("text") or "").strip()
    mode = payload.get("mode") or "official_sfw"
    engine = payload.get("engine") or "auto"  # auto | google | mymemory | offline
    bust_ctrl = payload.get("bust_ctrl") or "auto"  # auto | anti_huge | ab_cup
    crowd_ctrl = payload.get("crowd_ctrl") or "auto"  # auto | no_crowd | allow_crowd
    include_prose = payload.get("include_prose", True)

    if not zh_text:
        return {"ok": False, "error": "请输入中文自然语言描述"}

    preset = MODE_PRESETS.get(mode, MODE_PRESETS["official_sfw"])
    warnings = []

    # 1. Extract entities & specialist terms from our Anima dictionary
    matches, mt_input, unmatched_chunks = extract_entities(zh_text)
    matched_tags = []
    sfw_locked_hit = False
    char_count = 0
    has_small_bust_intent = False

    for _s, _e, ent in matches:
        matched_tags.append({
            "zh": ent["zh"],
            "en": ent["en"],
            "role": ent["role"],
            "sfw_only": ent["sfw_only"],
        })
        if ent["sfw_only"]:
            sfw_locked_hit = True
        if ent["role"] == "character":
            char_count += 1
        if any(k in ent["en"].lower() for k in ("flat chest", "small breasts", "modest breasts")):
            has_small_bust_intent = True

    # Underage / minor safety safeguard
    minor_text_hit = any(re.search(p, zh_text, flags=re.IGNORECASE) for p in MINOR_GUARD_PATTERNS)
    effective_nsfw = preset["is_nsfw"]
    if (sfw_locked_hit or minor_text_hit) and effective_nsfw:
        effective_nsfw = False
        warnings.append("检测到未成年/仅限 SFW 角色或词汇，已自动切换为全年龄 safe 模式并过滤 NSFW 标签。")

    # 2. Online Natural Language Translation (if not offline and there is meaningful Chinese left)
    prose_en = ""
    engine_used = "⚡ 纯离线词典引擎"

    if engine != "offline" and include_prose and has_chinese(mt_input):
        providers = []
        if engine == "google":
            providers = [("Google 免费翻译", translate_google_web)]
        elif engine == "mymemory":
            providers = [("MyMemory 免费翻译", translate_mymemory)]
        else:
            providers = [("Google 免费翻译", translate_google_web), ("MyMemory 免费翻译", translate_mymemory)]

        last_err = None
        for pname, pfn in providers:
            try:
                raw_en = pfn(mt_input)
                prose_en = polish_mt_english(raw_en)
                engine_used = f"🌐 Anima词库 + {pname}"
                last_err = None
                break
            except Exception as e:
                last_err = str(e)
        if last_err:
            engine_used = "⚡ 离线词典降级（联网暂不可用）"
            warnings.append(f"在线翻译暂时不可用（{last_err}），已自动降级为纯离线词典引擎。")
    elif engine != "offline" and not has_chinese(mt_input):
        engine_used = "⚡ Anima词库全命中（无需额外机翻）"

    # 3. Assemble Positive Prompt in Anima official recommended order
    pos_buckets = []  # (order_num, en_str)

    # Prefix from mode
    if effective_nsfw:
        for p in preset["pos_prefix"]:
            r = "rating" if ("nsfw" in p or "safe" in p) else ("style" if "colored" in p else "quality")
            pos_buckets.append((ROLE_ORDER[r], p))
    else:
        safe_preset = MODE_PRESETS["anime_sfw"] if (preset["is_nsfw"] and not effective_nsfw) else preset
        for p in safe_preset["pos_prefix"]:
            r = "rating" if "safe" in p else ("style" if "colored" in p else "quality")
            pos_buckets.append((ROLE_ORDER[r], p))

    # Count tags explicitly mentioned in Chinese (never hardcoded to char_count!)
    detected_counts = detect_count_tags(zh_text)
    for ctag in detected_counts:
        pos_buckets.append((ROLE_ORDER["subject"], ctag))

    # Crowd override
    if crowd_ctrl == "no_crowd":
        pos_buckets.append((ROLE_ORDER["subject"], "no other people"))
    elif crowd_ctrl == "allow_crowd":
        pos_buckets.append((ROLE_ORDER["subject"], "crowd, background people"))

    # Bust control override
    if bust_ctrl == "ab_cup":
        pos_buckets.append((ROLE_ORDER["appearance"], "small breasts, modest breasts, natural proportions, slender"))
        has_small_bust_intent = True

    # Matched dictionary tags
    for mt in matched_tags:
        if not effective_nsfw and mt["role"] == "nsfw":
            continue
        pos_buckets.append((ROLE_ORDER.get(mt["role"], 15), mt["en"]))

    pos_buckets.sort(key=lambda x: x[0])
    ordered_tags = dedupe_tokens([b[1] for b in pos_buckets])

    # Avoid 'safe' and 'nsfw' coexisting
    if effective_nsfw:
        ordered_tags = [t for t in ordered_tags if t.lower() != "safe"]
    else:
        ordered_tags = [t for t in ordered_tags if t.lower() not in ("nsfw", "explicit", "uncensored")]

    # Combine hybrid: Danbooru tags + natural language English prose
    positive = ", ".join(ordered_tags)
    if prose_en:
        # Don't duplicate prose if it's basically empty or just 1-2 already-present words
        if len(prose_en) >= 6:
            positive = f"{positive}, {prose_en}" if positive else prose_en

    # 4. Assemble Auto-Matched Negative Prompt
    neg_base = list(preset["neg"] if effective_nsfw else (MODE_PRESETS["anime_sfw"]["neg"] if preset["is_nsfw"] else preset["neg"]))
    if bust_ctrl in ("anti_huge", "ab_cup") or has_small_bust_intent:
        neg_base.append(ANTI_HUGE_BREASTS_NEG)
    if crowd_ctrl == "no_crowd" or any("no other people" in t.lower() for t in ordered_tags):
        neg_base.append("extra people, crowd")
    if char_count >= 3 or any(t in ("3girls", "4girls", "5girls", "6+girls") for t in ordered_tags):
        neg_base.append("duplicate character, clone, fused bodies")
        warnings.append(f"检测到多人构图（识别到 {char_count} 个角色）：建议 ComfyUI 里把 CFG 调到 4.5~5.0、步数 32~36，并尽量用 cowboy shot 或分左右站位防串色。")

    negative = ", ".join(dedupe_tokens(neg_base))
    elapsed_ms = int((time.time() - t0) * 1000)

    record = {
        "id": uuid.uuid4().hex[:10],
        "time": time.strftime("%Y-%m-%d %H:%M:%S"),
        "zh": zh_text,
        "mode": mode,
        "engine_used": engine_used,
        "elapsed_ms": elapsed_ms,
        "positive": positive,
        "negative": negative,
        "prose_en": prose_en,
        "matched_tags": matched_tags,
        "unmatched_chunks": unmatched_chunks,
        "warnings": warnings,
        "starred": False,
    }
    add_history_record(record)
    return {"ok": True, "result": record}


class TranslatorHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass  # Keep console clean

    def _send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def _read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path in ("/", "/index.html"):
            if not os.path.exists(INDEX_PATH):
                self.send_error(404, "index.html not found")
                return
            with open(INDEX_PATH, "rb") as f:
                data = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return

        if path == "/api/stats":
            self._send_json({
                "ok": True,
                "dict_count": len(ANIMA_DICT),
                "history_count": len(load_history()),
            })
            return

        if path == "/api/history":
            self._send_json({"ok": True, "items": load_history()})
            return

        self.send_error(404)

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        try:
            body = self._read_json()
        except Exception:
            self._send_json({"ok": False, "error": "Invalid JSON"}, 400)
            return

        if path == "/api/translate":
            res = run_translation(body)
            self._send_json(res, 200 if res.get("ok") else 400)
            return

        if path == "/api/history/star":
            item_id = body.get("id")
            items = load_history()
            for it in items:
                if it.get("id") == item_id:
                    it["starred"] = not bool(it.get("starred"))
                    break
            save_history(items)
            self._send_json({"ok": True, "items": items})
            return

        if path == "/api/history/delete":
            item_id = body.get("id")
            items = [it for it in load_history() if it.get("id") != item_id]
            save_history(items)
            self._send_json({"ok": True, "items": items})
            return

        if path == "/api/history/clear":
            keep_starred = bool(body.get("keep_starred", True))
            items = [it for it in load_history() if keep_starred and it.get("starred")]
            save_history(items)
            self._send_json({"ok": True, "items": items})
            return

        self.send_error(404)


def pick_port(preferred=8765):
    for p in range(preferred, preferred + 20):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    return 0


def main():
    port = int(os.environ.get("ANIMA_TRANSLATOR_PORT", "8765"))
    # If already running on 8765, just open browser and exit cleanly
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if s.connect_ex(("127.0.0.1", port)) == 0:
            url = f"http://127.0.0.1:{port}/"
            print(f"Anima 翻译机已在运行：{url}")
            if "--no-browser" not in sys.argv:
                webbrowser.open(url)
            return

    server = ThreadingHTTPServer(("127.0.0.1", port), TranslatorHandler)
    url = f"http://127.0.0.1:{port}/"
    print("=" * 56)
    print(f"  Anima 自然语言提示词翻译机 已启动！")
    print(f"  访问地址: {url}")
    print(f"  已加载二次元专词库: {len(ANIMA_DICT)} 条（免API / 零显存）")
    print(f"  关闭此窗口即可退出服务")
    print("=" * 56)

    if "--no-browser" not in sys.argv:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止服务。")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
