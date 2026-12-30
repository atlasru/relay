"""Offline recorded-output replay of Relay's verifier-first policy.
No API requests; dev witnesses and held-out grades are separate.
"""
import importlib.util
import json
import sys
from pathlib import Path

p = Path(__file__).resolve().parent.parent / "deepseek-effort"
spec = importlib.util.spec_from_file_location("adaptive", p / "prepare-adaptive.py")
a = importlib.util.module_from_spec(spec)
sys.modules["adaptive"] = a
spec.loader.exec_module(a)
baseline = json.loads((p / "paired-results.json").read_text(encoding="utf-8-sig"))
retry = json.loads((p / "adaptive-results.json").read_text(encoding="utf-8-sig"))
cases = {c.name: c for c in a.b.CASES}
retries = {(r["model"], r["task"]): r for r in retry}
assert len(baseline) == 48 and len(retries) == 7

def candidate(r):
    sql = r.get("sql") if r.get("finish") == "stop" else None
    text = sql if isinstance(sql, str) and sql.strip() else "[no complete SQL: " + r.get("finish", "unknown") + "]"
    case = cases[r["task"]]
    dev = a.witness(case, sql)
    # The generator never sees the held-out grade. It gets an actionable fixed developer
    # witness only; original case data is included first in the actual earlier API test.
    if dev:
        detail = {k: dev[k] for k in ("kind", "seed", "row_index", "expected", "actual", "expected_first_rows", "message") if k in dev}
        witness = json.dumps(detail, ensure_ascii=True, separators=(",", ":"))[:450]
    else:
        witness = None
    hidden = a.b.evaluate(case, sql)[0] if sql else 0
    assert hidden == r["passed"]
    return {"text": text, "usedTokens": r["usage"]["completion"], "devVerified": not dev, "witness": witness, "hiddenPassed": hidden}

tasks = []
for r in baseline:
    if r["effort"] != "high":
        continue
    first = candidate(r)
    rr = retries.get((r["model"], r["task"]))
    # The recorded adaptive experiment made a second call only after a dev failure.
    assert (not first["devVerified"]) == (rr is not None)
    candidates = [first] + ([candidate(rr)] if rr else [])
    tasks.append({"model": r["model"], "task": r["task"], "cap": 4000 if r["model"] == "deepseek-flash" else 6500, "candidates": candidates})
assert len(tasks) == 24
print(json.dumps(tasks, ensure_ascii=True))
