"""Re-grade the saved synthetic SQL without network calls."""
import importlib.util
import json
import sys
from pathlib import Path

p = Path(__file__).parent
spec = importlib.util.spec_from_file_location("locked", p / "benchmark-sql-effort.py")
b = importlib.util.module_from_spec(spec)
sys.modules["locked"] = b
spec.loader.exec_module(b)
cases = {c.name: c for c in b.CASES}
rows = json.loads((p / "paired-results.json").read_text(encoding="utf-8-sig"))
retry = json.loads((p / "adaptive-results.json").read_text(encoding="utf-8-sig"))
assert len(rows) == len({(r["model"], r["effort"], r["task"]) for r in rows}) == 48
assert len(retry) == len({r["task"] for r in retry}) == 7
for r in rows + retry:
    score = b.evaluate(cases[r["task"]], r.get("sql"))[0] if r["finish"] == "stop" else 0
    assert score == r["passed"], r["task"]
for r in retry:
    assert (r["selected"] == "verified_retry") == (r["dev_passed"] == 3)
print("All 55 saved hidden-set scores reproduce.")
