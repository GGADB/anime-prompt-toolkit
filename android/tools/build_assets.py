# -*- coding: utf-8 -*-
"""
Rebuild the Android app data files from the repository root.

Reads : ../Anima_Prompt_Lookup.html, ../Anima翻译机/anima_dict.json,
        tools/extra_characters.json
Writes: app/src/main/assets/app/data/lookup-data.js   (目录数据 + 新增常见角色)
        app/src/main/assets/app/data/anima_dict.js    (翻译机离线词典 + 新增角色/别名)

Run from the project root:
    python tools/build_assets.py
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UPSTREAM = os.path.dirname(ROOT)
OUT_DATA = os.path.join(ROOT, "app", "src", "main", "assets", "app", "data")
# Include only distributable files. Never package local history or credentials.
from pathlib import Path
import shutil

def bundle_sources():
    assets = Path(OUT_DATA).parents[1] / "upstream"
    for rel in ['Anima_Anime_NSFW_T2I.json', 'Anima_Anime_Ref.json', 'Anima_Prompt_Lookup.html', 'Anima翻译机/anima_dict.json', 'Anima翻译机/index.html', 'Anima翻译机/server.py', 'LICENSE', 'README_Anima_Uncensor.md', 'anime_prompt_toolkit_readme.md', '启动Anima自然语言翻译机.bat']:
        target = assets / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(Path(UPSTREAM) / rel, target)

EXTRA_PATH = os.path.join(ROOT, "tools", "extra_characters.json")


def read_json(path):
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def write_js_object(path, var_name, obj):
    body = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write("/* 由 tools/build_assets.py 自动生成，请勿手改 */\n")
        f.write("window.%s = %s;\n" % (var_name, body))


def extract_lookup_data():
    html_path = os.path.join(UPSTREAM, "Anima_Prompt_Lookup.html")
    with open(html_path, "r", encoding="utf-8") as f:
        lines = f.read().split("\n")

    def extract_json_array(name):
        start = None
        for i, line in enumerate(lines):
            if line.startswith("const %s = [" % name):
                start = i
                break
        if start is None:
            raise RuntimeError("array not found: " + name)
        buf = []
        for i in range(start, len(lines)):
            buf.append(lines[i])
            if lines[i].rstrip().endswith("];"):
                break
        text = "\n".join(buf)
        text = text[text.index("["):text.rindex("]") + 1]
        # 上游这两个数组是双引号 JS 字符串数组，本身也是合法 JSON。
        return json.loads(text)

    data = None
    for line in lines:
        if line.startswith("const DATA = "):
            data = json.loads(line[len("const DATA = "):].rstrip().rstrip(";"))
            break
    if data is None:
        raise RuntimeError("DATA not found in upstream lookup html")
    return data, extract_json_array("DEFAULT_NEG_ITEMS"), extract_json_array("SFW_NEG_ITEMS")


def merge_extras(data):
    extra = read_json(EXTRA_PATH)
    added_to_existing = 0
    added_to_new = 0
    skipped = []

    # index works by zh
    work_map = {}
    for l1 in data["targetTree"]:
        for l2 in l1["children"]:
            for w in l2["works"]:
                work_map[w["zh"]] = w

    for work_zh, items in extra.get("addToWorks", {}).items():
        w = work_map.get(work_zh)
        if w is None:
            raise RuntimeError("extra target work not found: " + work_zh)
        existing = {it["zh"] for it in w["items"]}
        for it in items:
            if it["zh"] in existing:
                skipped.append(it["zh"])
                continue
            item = dict(it)
            item.setdefault("role", "character")
            item.setdefault("nsfw", False)
            item.setdefault("note", "")
            w["items"].append(item)
            existing.add(it["zh"])
            added_to_existing += 1

    for nw in extra.get("newWorks", []):
        l1 = next((x for x in data["targetTree"] if x["id"] == nw["l1"]), None)
        if l1 is None:
            raise RuntimeError("newWorks l1 not found: " + nw["l1"])
        l2_id = nw["l2"]
        l2 = next((x for x in l1["children"] if x["id"] == l2_id), None)
        if l2 is None:
            meta = nw.get("newL2") or {"id": l2_id, "zh": l2_id, "nsfw": False}
            l2 = {"id": meta["id"], "zh": meta["zh"], "nsfw": bool(meta.get("nsfw", False)), "works": []}
            l1["children"].append(l2)
        work = dict(nw["work"])
        work.setdefault("nsfw", False)
        for it in work["items"]:
            it.setdefault("role", "character")
            it.setdefault("nsfw", False)
            it.setdefault("note", "")
        l2["works"].append(work)
        added_to_new += len(work["items"])
        work_map[work["zh"]] = work

    return added_to_existing + added_to_new, added_to_new, skipped


def build_lookup():
    data, default_neg, sfw_neg = extract_lookup_data()
    before_chars = sum(1 for l1 in data["targetTree"] for l2 in l1["children"] for w in l2["works"] for it in w["items"] if it.get("role") == "character")
    before_works = sum(1 for l1 in data["targetTree"] for l2 in l1["children"] for w in l2["works"] if any(it.get("role") == "character" for it in w["items"]))
    added, added_new, skipped = merge_extras(data)
    after_chars = sum(1 for l1 in data["targetTree"] for l2 in l1["children"] for w in l2["works"] for it in w["items"] if it.get("role") == "character")
    after_works = sum(1 for l1 in data["targetTree"] for l2 in l1["children"] for w in l2["works"] if any(it.get("role") == "character" for it in w["items"]))

    out = {
        "meta": {
            "upstream": "xiaolanxiaobai945/anime-prompt-toolkit",
            "upstreamCommit": "092abd42088e18edac60398c8eb6c82e577b913b",
            "license": "MIT",
            "beforeCharacters": before_chars,
            "beforeCharacterWorks": before_works,
            "addedCharacters": added,
            "characters": after_chars,
            "characterWorks": after_works,
        },
        "targetTree": data["targetTree"],
        "customGroups": data["customGroups"],
        "commandTree": data["commandTree"],
        "defaultNegItems": default_neg,
        "sfwNegItems": sfw_neg,
    }
    path = os.path.join(OUT_DATA, "lookup-data.js")
    write_js_object(path, "LOOKUP_DATA", out)
    print("[lookup] character entries: %d -> %d (+%d), works with characters: %d -> %d"
          % (before_chars, after_chars, added, before_works, after_works))
    if skipped:
        print("[lookup] already existed, skipped: %s" % ", ".join(skipped))
    print("[lookup] wrote %s (%.1f KB)" % (path, os.path.getsize(path) / 1024.0))
    return after_chars, after_works, added


def build_dictionary():
    original = read_json(os.path.join(UPSTREAM, "Anima翻译机", "anima_dict.json"))
    extra = read_json(EXTRA_PATH)
    seen_zh = {e["zh"] for e in original}
    added_entries = []
    aliases_added = 0

    def add_entry(zh, en, sfw_only=False):
        nonlocal aliases_added
        if len(zh) < 2 or zh in seen_zh:
            return False
        seen_zh.add(zh)
        added_entries.append({"zh": zh, "en": en, "role": "character", "sfw_only": sfw_only})
        return True

    # Existing works additions
    base_additions = []
    for work_zh, items in extra.get("addToWorks", {}).items():
        base_additions.extend(items)
    for nw in extra.get("newWorks", []):
        base_additions.extend(nw["work"]["items"])
    for it in base_additions:
        if add_entry(it["zh"], it["en"]):
            aliases_added += 1
        for alias in it.get("aliases", []):
            if add_entry(alias, it["en"]):
                aliases_added += 1

    merged = list(original) + added_entries
    # server.py's extract_entities relies on the dictionary being sorted by len(zh) descending.
    merged.sort(key=lambda e: -len(e["zh"]))
    path = os.path.join(OUT_DATA, "anima_dict.js")
    write_js_object(path, "ANIMA_DICT", merged)
    print("[dict] entries: %d -> %d (+%d, incl. aliases)" % (len(original), len(merged), len(merged) - len(original)))
    print("[dict] wrote %s (%.1f KB)" % (path, os.path.getsize(path) / 1024.0))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    build_lookup()
    build_dictionary()

if __name__ == "__main__":
    bundle_sources()
