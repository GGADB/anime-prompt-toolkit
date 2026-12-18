# -*- coding: utf-8 -*-
"""Run the ORIGINAL upstream server.py translation logic offline on parity_cases.json
and write normalized reference results to tests/fixtures/python_ref.json."""
import importlib.util
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SERVER_PATH = os.path.join(ROOT, "..", "Anima翻译机", "server.py")
CASES_PATH = os.path.join(HERE, "parity_cases.json")
OUT_PATH = os.path.join(HERE, "fixtures", "python_ref.json")


def normalize(record):
    rec = dict(record)
    for k in ("id", "time", "elapsed_ms", "starred"):
        rec.pop(k, None)
    return rec


def main():
    spec = importlib.util.spec_from_file_location("upstream_anima_server", SERVER_PATH)
    server = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(server)
    # Never touch upstream/Anima翻译机/history.json while testing
    fd, tmp = tempfile.mkstemp(prefix="anima_parity_", suffix=".json")
    os.close(fd)
    try:
        server.HISTORY_PATH = tmp
        if os.path.exists(tmp):
            os.remove(tmp)
        cases = json.load(open(CASES_PATH, encoding="utf-8"))
        results = []
        for case in cases:
            res = server.run_translation(case["payload"])
            if res.get("ok"):
                results.append({"name": case["name"], "ok": True, "result": normalize(res["result"])})
            else:
                results.append({"name": case["name"], "ok": False, "error": res.get("error")})
        os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
        with open(OUT_PATH, "w", encoding="utf-8", newline="\n") as f:
            json.dump(results, f, ensure_ascii=False, indent=2)
        print("python reference: %d cases, %d ok -> %s" % (len(results), sum(1 for r in results if r["ok"]), OUT_PATH))
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
