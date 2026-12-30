
"""Continue only distinct originally planned requests after the first run stops.
Never repeat a paid or possibly paid request. No API in this plan generator.
"""
import importlib.util,sys,json,hashlib
from pathlib import Path
from decimal import Decimal as D
P=Path(__file__).parent
SOURCE=P/"benchmark-sql-effort.py"
assert hashlib.file_digest(SOURCE.open("rb"),"sha256").hexdigest()=="798a8103c32c94f8591b83c0f39ac07e11eddec28d163ff9fcd71ddac5081fc9"
spec=importlib.util.spec_from_file_location("locked",SOURCE);b=importlib.util.module_from_spec(spec);sys.modules["locked"]=b;spec.loader.exec_module(b)
rows=[];summary=None
for line in (P/"live-results.jsonl").read_text(encoding="utf-8-sig").splitlines():
    try:r=json.loads(line)
    except ValueError:continue
    if "result" in r:rows.append(r["result"])
    if "summary" in r:summary=r["summary"]
jobs=[]
for i,c in enumerate(b.CASES):
    for model in b.MODELS:
        for effort in (("high","max") if i%2==0 else ("max","high")):jobs.append({"model":model,"effort":effort,"task":c.name,"reserve_peak_usd":str(b.reserve(model,c))})
assert [(x["model"],x["effort"],x["task"]) for x in rows]==[(x["model"],x["effort"],x["task"]) for x in jobs[:len(rows)]]
if len(rows)==48:print("All planned requests already completed.");sys.exit(0)
if any(r.get("error","").startswith(("HTTP 401","HTTP 402","HTTP 403","HTTP 429")) for r in rows):
    raise RuntimeError("Authorization, quota or rate limit error; stop.")
if summary is not None:
    assert summary["requests"]==len(rows)
    unknown=[]
else:
    # First run emits only after a batch is finished; missing final record means
    # the next entire batch could have been billed. Exclude it and account for its full reservation.
    unknown=jobs[len(rows):len(rows)+(1 if not rows else 3)]
completed_cost=sum((D(r.get("estimated_peak_usd") or r["reserve_peak_usd"]) for r in rows),D(0))
unknown_reserve=sum((D(x["reserve_peak_usd"]) for x in unknown),D(0))
remaining=jobs[len(rows)+len(unknown):]
reserve=sum((D(x["reserve_peak_usd"]) for x in remaining),D(0))
assert completed_cost+unknown_reserve+reserve<=D("0.90")
out={"completed":len(rows),"already_peak":str(completed_cost),"unknown_jobs":unknown,"unknown_reserve":str(unknown_reserve),"remaining_reserve":str(reserve),"plan":remaining}
(P/"continuation-plan.json").write_text(json.dumps(out,indent=2),encoding="utf8")
print(json.dumps({k:v for k,v in out.items() if k!="plan"}))
print("Distinct remaining jobs",len(remaining))
