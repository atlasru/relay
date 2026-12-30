
PLAN=json.loads(PLAN_JSON)
def continuation_main():
    byname={c.name:c for c in CASES}
    amount=D(PLAN["already_peak"])+D(PLAN["unknown_reserve"])
    for j in PLAN["plan"]:
        assert reserve(j["model"],byname[j["task"]])==D(j["reserve_peak_usd"])
        amount+=D(j["reserve_peak_usd"])
    assert amount<=D("0.90")
    print(json.dumps({"continuation_preflight":{"requested":len(PLAN["plan"]),"unknown_skipped":len(PLAN["unknown_jobs"]),"combined_peak_ceiling":str(amount)}}),flush=True)
    if not PLAN["plan"]:return
    args=argparse.ArgumentParser()
    args.add_argument("--live",action="store_true")
    args.add_argument("--budget-usd",type=D,default=D("0"))
    opts=args.parse_args()
    if not opts.live:return
    if opts.budget_usd<amount or opts.budget_usd>D("1"):raise RuntimeError("Explicit budget insufficient or above $1")
    key=os.environ.get("DEEPSEEK_API_KEY","")
    if not isinstance(key,str) or not re.fullmatch(r"sk-[A-Za-z0-9_-]{20,128}",key):raise RuntimeError("credential unavailable")
    start=time.monotonic();rows=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for i in range(0,len(PLAN["plan"]),4):
            if time.monotonic()-start>600:break
            batch=PLAN["plan"][i:i+4]
            out=list(pool.map(lambda j:run_one(key,j["model"],j["effort"],byname[j["task"]]),batch))
            for r in out:rows.append(r);print(json.dumps({"result":r},ensure_ascii=True),flush=True)
            if any(r.get("error") for r in out):break
    print(json.dumps({"summary":{"requests":len(rows),"planned":len(PLAN["plan"]),"elapsed_seconds":round(time.monotonic()-start,1),"peak_cost_for_reported_usage":str(sum((D(r.get("estimated_peak_usd","0")) for r in rows),D(0))),"offpeak_cost_for_reported_usage":str(sum((D(r.get("estimated_offpeak_usd","0")) for r in rows),D(0))),"worst_case_sent_reservation":str(sum((D(r["reserve_peak_usd"]) for r in rows),D(0)))}}),flush=True)
if __name__=="__main__":continuation_main()
