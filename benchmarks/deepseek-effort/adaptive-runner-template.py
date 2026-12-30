
import json
from pathlib import Path
from decimal import Decimal as D
PLAN = json.loads(PLAN_JSON)
def dev_pass(case,sql):
    if not isinstance(sql,str) or len(sql)>12000 or not re.match(r"^\s*(SELECT|WITH)\b",sql,re.I):return 0
    count=0
    for seed in PLAN["dev_seeds"]:
        db,expect=fixture_db(case,seed)
        try:
            if db.execute(sql).fetchmany(len(expect)+2)==expect:count+=1
        except sqlite3.Error:pass
        finally:db.close()
    return count
def retry_one(key,j,case):
    model=j["model"];p=MODELS[model]
    data={"model":model,"messages":j["messages"],"reasoning_effort":"max","thinking":{"type":"enabled"},"max_tokens":p["limit"],"stream":False,"response_format":{"type":"json_object"}}
    request=urllib.request.Request("https://api.deepseek.com/chat/completions",data=json.dumps(data,ensure_ascii=True).encode(),headers={"Content-Type":"application/json","Authorization":"Bearer "+key},method="POST")
    start=time.monotonic();row={"model":model,"effort":"max (verified retry)","task":case.name,"reserve_peak_usd":j["reserve_peak_usd"]}
    try:
        with OPENER.open(request,timeout=125) as resp:
            body=resp.read(2500000)
            if len(body)>=2500000:raise ValueError("response bound")
            result=json.loads(body)
        u=result.get("usage") or {}
        peak,off,prompt,comp,hit=usage_cost(model,u)
        choice=result["choices"][0];finish=choice.get("finish_reason")
        content=choice["message"].get("content") or ""
        row.update(seconds=round(time.monotonic()-start,3),model_returned=result.get("model"),finish=finish,usage={"prompt":prompt,"completion":comp,"cache_hit":hit,"reasoning":(u.get("completion_tokens_details") or {}).get("reasoning_tokens")},estimated_peak_usd=peak,estimated_offpeak_usd=off)
        try:
            ans=json.loads(content);sql=ans.get("sql") if isinstance(ans,dict) else None
        except (ValueError,TypeError):sql=None
        if finish!="stop":row.update(dev_passed=0,passed=0,grade="incomplete "+str(finish),selected="unresolved")
        else:
            d=dev_pass(case,sql);passed,grade=evaluate(case,sql)
            row.update(dev_passed=d,passed=passed,grade=grade,selected="verified_retry" if d==len(PLAN["dev_seeds"]) else "unresolved",sql=sql[:12000] if isinstance(sql,str) else None)
        if not u or prompt<=0 or comp<0:row["error"]="usage missing"
    except urllib.error.HTTPError as e:
        row.update(seconds=round(time.monotonic()-start,3),error="HTTP "+str(e.code),dev_passed=0,passed=0,selected="unresolved");e.close()
    except Exception as e:
        row.update(seconds=round(time.monotonic()-start,3),error=type(e).__name__,dev_passed=0,passed=0,selected="unresolved")
    return row

def adaptive_main():
    assert PLAN["dev_seeds"]==[19,37,59]
    assert set(PLAN["dev_seeds"]).isdisjoint(SEEDS)
    initial=D(PLAN["initial_peak_ledger"]);reserve_total=D(0)
    for j in PLAN["plan"]:
        p=MODELS[j["model"]];cost=(D(len(json.dumps(j["messages"],ensure_ascii=True).encode("ascii"))+256)*p["in_peak"]+D(p["limit"])*p["out_peak"])/D(1000000)
        if cost!=D(j["reserve_peak_usd"]):raise RuntimeError("reservation mismatch")
        reserve_total+=cost
    assert reserve_total==D(PLAN["additional_reserve"])
    assert initial+reserve_total<=D("0.90")
    print(json.dumps({"preflight":{"initial_peak_ledger":str(initial),"retry_reserve":str(reserve_total),"combined_conservative_max":str(initial+reserve_total),"planned_calls":len(PLAN["plan"]),"dev_seeds":PLAN["dev_seeds"]}}),flush=True)
    if not PLAN["plan"]:return
    args=argparse.ArgumentParser()
    args.add_argument("--live",action="store_true")
    args.add_argument("--budget-usd",type=D,default=D("0"))
    opts=args.parse_args()
    if not opts.live:return
    if opts.budget_usd<initial+reserve_total or opts.budget_usd>D("1"):raise RuntimeError("Explicit budget insufficient or above $1")
    key=os.environ.get("DEEPSEEK_API_KEY","")
    if not isinstance(key,str) or not re.fullmatch(r"sk-[A-Za-z0-9_-]{20,128}",key):raise RuntimeError("credential unavailable")
    byname={c.name:c for c in CASES};rows=[];start=time.monotonic()
    for i in range(0,len(PLAN["plan"]),4):
        if time.monotonic()-start>600:break
        j=PLAN["plan"][i:i+4]
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            got=list(pool.map(lambda x:retry_one(key,x,byname[x["task"]]),j))
        for row in got:
            rows.append(row);print(json.dumps({"retry":row},ensure_ascii=True),flush=True)
        if any(r.get("error") for r in got):break
    print(json.dumps({"summary":{"requests":len(rows),"planned":len(PLAN["plan"]),"elapsed_seconds":round(time.monotonic()-start,1),"peak_cost_for_reported_usage":str(sum((D(r.get("estimated_peak_usd","0")) for r in rows),D(0))),"offpeak_cost_for_reported_usage":str(sum((D(r.get("estimated_offpeak_usd","0")) for r in rows),D(0))),"worst_case_sent_reservation":str(sum((D(r["reserve_peak_usd"]) for r in rows),D(0)))}}),flush=True)
if __name__=="__main__":adaptive_main()
