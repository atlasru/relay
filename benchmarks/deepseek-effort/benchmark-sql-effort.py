
"""Fixed synthetic SQL repair benchmark. No production data, no model code execution."""
import argparse, concurrent.futures, datetime, hashlib, json, os, random, re, sqlite3, ssl, sys, time, urllib.error, urllib.request
from collections import defaultdict, Counter
from pathlib import Path
from dataclasses import dataclass
from decimal import Decimal as D

@dataclass(frozen=True)
class Case:
    name:str
    schema:str
    spec:str
    fixture:object

def rng(seed): return random.Random(seed)
users=["a","b","c","d","empty"]
def setup_people(seed):
    r=rng(seed)
    return r, [(u,) for u in users]

def sessions(seed):
    r,people=setup_people(seed)
    e=[("a",0,1),("a",30,2),("a",61,3),("a",61,4),("a",92,5)]
    for u in users[1:-1]:
        t=r.randint(0,20)
        for i in range(r.randint(1,10)):
            t+=r.choice([0,5,30,31,75]);e.append((u,t,i))
    r.shuffle(e);out=[]
    for u in users:
        rows=sorted((t,s) for who,t,s in e if who==u)
        groups=[]
        for t,s in rows:
            if not groups or t-groups[-1][-1]>30:groups.append([])
            groups[-1].append(t)
        for i,g in enumerate(groups,1):out.append((u,i,g[0],g[-1],len(g)))
    return {"people":people,"events":e},out

def invoices(seed):
    r,people=setup_people(seed);rows=[]
    for a in users[:-1]:
        for i in range(r.randint(1,4)):
            for rev in range(r.randint(1,4)):
                rows.append((a,f"{a}-{i}",rev,r.choice(["draft","paid","void"]),r.randint(0,200)))
    rows.extend([("a","extra",1,"paid",100),("a","extra",2,"void",100),("b","x",1,"void",10),("b","x",3,"paid",15)])
    r.shuffle(rows); latest={}
    for a,i,rev,s,v in rows:
        if (a,i) not in latest or rev>latest[a,i][0]:latest[a,i]=(rev,s,v)
    out=[(u,sum(1 for (a,i),(rev,s,v) in latest.items() if a==u and s=="paid"),sum(v for (a,i),(rev,s,v) in latest.items() if a==u and s=="paid")) for u in users]
    return {"people":people,"versions":rows},out

def asof(seed):
    r,people=setup_people(seed)
    prices=[("a",1,1,7),("a",1,2,9),("a",9,1,0),("b",5,0,6)]
    for u in ["c","d"]:
        for t in range(0,15,3):
            prices.append((u,t,0,r.randrange(0,30)))
            if r.random()<.5:prices.append((u,t,1,r.randrange(0,30)))
    orders=[("a",0,4),("a",1,2),("a",9,1),("a",10,2),("b",3,2),("b",5,6)]
    orders.extend((r.choice(users[1:-1]),r.randrange(0,16),r.randrange(1,6)) for _ in range(20))
    orders=[(i,u,t,q) for i,(u,t,q) in enumerate(orders)]
    r.shuffle(prices);r.shuffle(orders);out=[]
    for u in users:
        count=total=missing=0
        for i,s,t,q in orders:
            if s!=u:continue
            count+=1
            applicable=[(d,rev,v) for a,d,rev,v in prices if a==s and d<=t]
            if not applicable:missing+=1
            else:total+=max(applicable)[2]*q
        out.append((u,count,missing,total))
    return {"people":people,"prices":prices,"orders":orders},out

def streak(seed):
    r,people=setup_people(seed)
    rows=[("a",1,1,1),("a",2,1,1),("a",3,1,0),("a",3,2,1),("a",5,1,1),("a",6,1,1),("a",7,1,1),("a",8,1,0)]
    for u in users[1:-1]:
        for day in range(1,14):
            if r.random()<.22:continue
            rows.append((u,day,1,r.randrange(2)))
            if r.random()<.3:rows.append((u,day,2,r.randrange(2)))
    r.shuffle(rows);out=[]
    for u in users:
        cur={}
        for who,d,seq,v in rows:
            if u==who and (d not in cur or seq>cur[d][0]):cur[d]=(seq,v)
        days=sorted(d for d,(_,v) in cur.items() if v==1);groups=[]
        for d in days:
            if not groups or d!=groups[-1][-1]+1:groups.append([])
            groups[-1].append(d)
        best=min(groups,key=lambda g:(-len(g),g[0])) if groups else []
        out.append((u,len(best),best[0] if best else None))
    return {"people":people,"activity":rows},out

def reach(seed):
    r=rng(seed);names=list("abcdefg")
    edg=[("a","b"),("b","c"),("c","a"),("b","d"),("c","d"),("d","d"),("e","a")]
    edg+= [(r.choice(names[:-1]),r.choice(names[:-1])) for _ in range(8)]
    edg=list(set(edg));r.shuffle(edg)
    out=[]
    for x in names:
        visited=set();front=[x]
        while front:
            u=front.pop()
            if u in visited:continue
            visited.add(u);front.extend(b for a,b in edg if a==u)
        out.append((x,len(visited-{x})))
    return {"nodes":[(x,) for x in names],"edges":edg},out

def ledger(seed):
    r=rng(seed);acct=[("a",5),("b",0),("c",r.randint(0,30)),("d",0),("empty",7)]
    rows=[("a",1,-9),("a",2,5),("a",3,-10),("a",4,-1),("a",5,0),("b",1,-1),("b",2,1),("b",3,-1)]
    for u in ["c","d"]:
        for i in range(1,r.randint(8,15)):rows.append((u,i*3,r.randint(-18,10)))
    r.shuffle(rows);out=[]
    for u,b in acct:
        accepted=rejected=0
        for seq,delta in sorted((s,d) for a,s,d in rows if a==u):
            if b+delta<0:rejected+=1
            else:b+=delta;accepted+=1
        out.append((u,b,accepted,rejected))
    return {"accounts":acct,"ledger":rows},out

def intervals(seed):
    r,people=setup_people(seed);rows=[("a",0,10),("a",2,3),("a",7,11),("a",11,15),("a",18,22),("a",18,18),("a",25,20)]
    for u in users[1:-1]:
        for _ in range(12):
            start=r.randint(0,40);end=start+r.randint(-2,10);rows.append((u,start,end))
    r.shuffle(rows);out=[]
    for u in users:
        merged=[]
        for s,e in sorted((s,e) for a,s,e in rows if a==u and e>s):
            if not merged or s>merged[-1][1]:merged.append([s,e])
            else:merged[-1][1]=max(e,merged[-1][1])
        out.append((u,len(merged),sum(e-s for s,e in merged)))
    return {"people":people,"intervals":rows},out

def routes(seed):
    r=rng(seed);names=list("ABCDEFGH");edges=[("A","B",2),("A","C",2),("B","D",3),("C","D",3),("D","A",1),("A","E",9),("D","E",4),("E","F",1)]
    used={(a,b) for a,b,c in edges}
    for _ in range(10):
        a,b=r.sample(names[:-1],2)
        if (a,b) not in used:edges.append((a,b,r.randint(1,10)));used.add((a,b))
    r.shuffle(edges);best={}
    def dfs(path,cost):
        x=path[-1];candidate=(cost,len(path)-1,">".join(path))
        if x not in best or candidate<best[x]:best[x]=candidate
        if len(path)==5:return
        for a,b,c in edges:
            if a==x and b not in path:dfs(path+[b],cost+c)
    dfs(["A"],0)
    return {"nodes":[(x,) for x in names],"edges":edges},[(x,*best.get(x,(None,None,None))) for x in names]

def conflicts(seed):
    r,people=setup_people(seed);rows=[(1,"a",0,5,2),(2,"a",4,6,3),(3,"a",5,10,3),(4,"a",5,6,4),(5,"a",6,6,99),(6,"a",9,11,2)];i=7
    for u in users[1:-1]:
        for j in range(12):
            s=r.randint(0,20);rows.append((i,u,s,s+r.randint(0,8),r.randint(0,4)));i+=1
    r.shuffle(rows);out=[]
    for u in users:
        valid=[x for x in rows if x[1]==u and x[3]>x[2]]
        c=sum(1 for a in valid if any(b[0]!=a[0] and b[4]>a[4] and b[2]<a[3] and a[2]<b[3] for b in valid))
        out.append((u,len(valid),c))
    return {"people":people,"assignments":rows},out

def attribution(seed):
    r=rng(seed);camps=list("ABCD");ex=[("u1","A",0,1),("u1","B",0,2),("u1","A",7,3),("u2","A",1,1),("u3","C",8,1)]
    for u in ["u4","u5","u6"]:
        for i in range(12):ex.append((u,r.choice(camps[:-1]),r.randint(0,25),i))
    purch=[(1,"u1",0,3,7),(2,"u1",7,3,3),(3,"u1",8,1,4),(4,"u2",8,1,9),(5,"u2",9,1,4),(6,"u3",8,0,8)]
    for i in range(7,40):purch.append((i,r.choice(["u1","u2","u3","u4","u5","u6","unseen"]),r.randint(0,30),r.randint(0,14),r.randint(0,30)))
    r.shuffle(ex);r.shuffle(purch);assigned=defaultdict(list)
    for i,u,t,s,v in purch:
        elig=[(a,b,c) for who,c,a,b in ex if who==u and (a,b)<(t,s) and t-a<=7]
        if elig:assigned[max(elig)[2]].append((u,v))
    out=[(c,len({u for u,v in assigned[c]}),len(assigned[c]),sum(v for u,v in assigned[c])) for c in camps]
    return {"campaigns":[(c,) for c in camps],"exposures":ex,"purchases":purch},out

def rolling(seed):
    r,people=setup_people(seed);rows=[("a",0,1,2),("a",0,2,4),("a",1,1,5),("a",2,1,-1),("a",3,1,9)]
    for u in users[1:-1]:
        for i in range(r.randint(1,13)): rows.append((u,i//2,i,r.randint(-8,9)))
    r.shuffle(rows);out=[]
    for u in users:
        a=sorted((t,s,v) for w,t,s,v in rows if w==u)
        match=next(((t,s,sum(q[2] for q in a[j-2:j+1])) for j,(t,s,v) in enumerate(a) if j>=2 and sum(q[2] for q in a[j-2:j+1])>10),None)
        out.append((u,*(match or (None,None,None))))
    return {"people":people,"observations":rows},out

def owners(seed):
    r=rng(seed);names=list("abcdefghij");rows=[("a","b",0),("b","c",0),("c","a",0),("d","e",0),("e","f",1),("f",None,0),("g","g",1),("h","i",0),("i","h",0),("j",None,r.randrange(2))]
    if seed%2:rows[1]=("b","c",1)
    if seed%3==0:rows[7]=("h","i",1)
    graph={a:(p,v) for a,p,v in rows};out=[]
    for a in names:
        v=a;seen=set();dist=0;ans=(None,None)
        while v is not None and v not in seen:
            seen.add(v);par,active=graph[v]
            if active:ans=(v,dist);break
            v=par;dist+=1
        out.append((a,*ans))
    r.shuffle(rows)
    return {"nodes":rows},out

PEOPLE="CREATE TABLE people(id TEXT PRIMARY KEY); "
NODE="CREATE TABLE nodes(id TEXT PRIMARY KEY); "
CASES=[
Case("sessionize",PEOPLE+"CREATE TABLE events(user TEXT,ts INTEGER,seq INTEGER);","Sessionize all events per user by (ts,seq), starting at the first event and whenever the gap from the previous event is strictly >30. Same timestamp events count separately. Output user, session_num (1-based), start_ts, end_ts, event_count; omit users without events. ORDER BY user,session_num.",sessions),
Case("latest-revision",PEOPLE+"CREATE TABLE versions(account TEXT,invoice TEXT,rev INTEGER,status TEXT,amount INTEGER);","An invoice is unique by (account,invoice). Only its greatest rev is authoritative; count and sum amount for invoices whose latest status is paid. Output id, paid_count, paid_total for every person (0 with none), ordered by id.",invoices),
Case("asof-price",PEOPLE+"CREATE TABLE prices(sku TEXT,ts INTEGER,rev INTEGER,price INTEGER); CREATE TABLE orders(order_id INTEGER,sku TEXT,ts INTEGER,qty INTEGER);","For every order choose the price for its sku with greatest ts <= order.ts, tie greatest rev. A missing price contributes zero revenue and one missing count. Return every person.id as sku, order_count, missing_price_count, revenue (qty*price), sorted by sku.",asof),
Case("longest-streak",PEOPLE+"CREATE TABLE activity(user TEXT,day INTEGER,seq INTEGER,passed INTEGER);","For every user/day choose greatest seq, passed=1 qualifies; missing days break streaks. Return id, longest streak length of consecutive integer days, earliest start day among equal longest runs; no passing day yields 0,NULL. Include all people, sort id.",streak),
Case("reachability",NODE+"CREATE TABLE edges(src TEXT,dst TEXT);","Directed graph may have cycles, self-loops and isolated nodes. Return id and number of distinct OTHER nodes reachable by paths of one or more edges; include all nodes, sorted id.",reach),
Case("conditional-ledger","CREATE TABLE accounts(id TEXT PRIMARY KEY,initial_balance INTEGER); CREATE TABLE ledger(account TEXT,seq INTEGER,delta INTEGER);","Process each account's ledger rows in ascending seq (not consecutive). Start initial_balance. Accept a transaction iff current balance+delta>=0, update balance only when accepted. Rejected debit does not alter balance; zero delta is accepted. Output id, ending_balance, accepted_count, rejected_count for all accounts, order id.",ledger),
Case("interval-union",PEOPLE+"CREATE TABLE intervals(worker TEXT,start INTEGER,end INTEGER);","Ignore end<=start. For each person merge overlapping OR touching half-open intervals [start,end), including nested intervals; count merged islands and total covered duration, including 0,0 for empty. Output id, island_count, duration, ordered id.",intervals),
Case("bounded-routes",NODE+"CREATE TABLE edges(src TEXT,dst TEXT,cost INTEGER);","From A find cheapest simple directed path (no repeated node) of at most 4 edges to each node, including zero-edge A path. For ties use fewer edges, then lexicographically smallest path string using > separator, e.g. A>B>C. Return id,cost,hops,path for every node, NULLs for unreachable; sort id. Positive integer costs.",routes),
Case("overlap-priority",PEOPLE+"CREATE TABLE assignments(id INTEGER,worker TEXT,start INTEGER,end INTEGER,priority INTEGER);","Ignore end<=start. Count each valid assignment once if it overlaps at least one valid assignment of SAME worker with strictly higher priority. Half-open intervals: touching endpoints aren't overlap. Output id, valid_assignment_count, conflicting_assignment_count for all people, sorted id.",conflicts),
Case("purchase-attribution","CREATE TABLE campaigns(id TEXT PRIMARY KEY); CREATE TABLE exposures(user TEXT,campaign TEXT,ts INTEGER,seq INTEGER); CREATE TABLE purchases(id INTEGER,user TEXT,ts INTEGER,seq INTEGER,value INTEGER);","Attribute each purchase to latest exposure by (ts,seq) for same user strictly earlier than purchase by (ts,seq), and difference in ts <=7. Unattributed purchases excluded. Return every campaign id, count of distinct attributed users, count of attributed purchases, sum value; no events yields zeros. Order id.",attribution),
Case("rolling-crossing",PEOPLE+"CREATE TABLE observations(user TEXT,ts INTEGER,seq INTEGER,value INTEGER);","For each user order observations by (ts,seq). The first observation where exactly three most recent observations including current have sum >10 triggers an alert (cannot trigger on first two observations). Output id, trigger ts, trigger seq, trigger sum, or NULLs if no crossing, all people sorted id.",rolling),
Case("nearest-owner","CREATE TABLE nodes(id TEXT PRIMARY KEY,parent TEXT,active INTEGER);","For each node, follow parent pointers starting with itself. Return nearest active=1 ancestor and distance in links, including itself (0). Stop at NULL or when a previously seen node would be revisited; no active ancestor yields NULL,NULL. Cycles allowed. Return id,owner_id,distance sorted id.",owners),
]
SEEDS=(17,31,43,71,101)
SYSTEM="You repair a database query. Return only a single JSON object with key sql containing a SQLite SELECT (or WITH ... SELECT) statement that computes the specified result from the given schema. No markdown, comments, multiple statements, writes, PRAGMA, extensions, filesystem or other tools. Only the exact ordered output columns requested. Use general SQL, never hardcode sample data."
MODELS={"deepseek-flash":{"limit":4000,"in_peak":D("0.30"),"out_peak":D("1.20"),"hit_peak":D("0.006")},"deepseek-v4-pro":{"limit":6500,"in_peak":D("1.32"),"out_peak":D("3.96"),"hit_peak":D("0.044")}}
ALLOWED_FUNCS={"count","sum","min","max","avg","coalesce","ifnull","nullif","abs","round","total","row_number","rank","dense_rank","lag","lead","first_value","last_value","nth_value","group_concat","length","instr","substr","substring","printf","concat","concat_ws","lower","upper","replace","trim","ltrim","rtrim","iif","sign","typeof","unicode","char"}
def fixture_db(case,seed):
    data,expected=case.fixture(seed)
    db=sqlite3.connect(":memory:")
    db.enable_load_extension(False)
    db.executescript(case.schema)
    for table,rows in data.items():
        if not rows:continue
        assert re.fullmatch(r"[a-z]+",table)
        db.executemany("INSERT INTO "+table+" VALUES ("+",".join("?"*len(rows[0]))+")",rows)
    db.commit();db.execute("PRAGMA query_only=ON")
    def auth(action,a,b,d,source):
        if action in (sqlite3.SQLITE_SELECT,sqlite3.SQLITE_RECURSIVE):return sqlite3.SQLITE_OK
        if action==sqlite3.SQLITE_READ and a in data and d in ("main",None):return sqlite3.SQLITE_OK
        if action==sqlite3.SQLITE_FUNCTION and str(b).lower() in ALLOWED_FUNCS:return sqlite3.SQLITE_OK
        return sqlite3.SQLITE_DENY
    db.set_authorizer(auth)
    steps=[0]
    def progress():
        steps[0]+=1000
        return int(steps[0]>250000)
    db.set_progress_handler(progress,1000)
    db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH,200000)
    db.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH,16000)
    db.setlimit(sqlite3.SQLITE_LIMIT_COLUMN,40)
    return db,expected

def evaluate(case,sql):
    if not isinstance(sql,str) or len(sql)>12000 or not re.match(r"^\s*(SELECT|WITH)\b",sql,re.I):return 0,"not a single SELECT"
    if re.search(r"\b(?:load_extension|attach|detach|pragma|readfile|writefile)\s*\(",sql,re.I):return 0,"disallowed call"
    passed=0
    for seed in SEEDS:
        db,expect=fixture_db(case,seed)
        try:
            rows=db.execute(sql).fetchmany(len(expect)+2)
            if rows==expect:passed+=1
        except sqlite3.Error as e:return passed,"sqlite "+type(e).__name__+": "+str(e)[:160]
        finally:db.close()
    return passed,"ok" if passed==len(SEEDS) else "row mismatch"

def selftest():
    for case in CASES:
        for seed in SEEDS:
            db,exp=fixture_db(case,seed)
            try:
                assert isinstance(exp,list)
                assert all(isinstance(row,tuple) for row in exp)
                assert db.execute("SELECT COUNT(*) FROM "+next(iter(case.fixture(seed)[0]))).fetchone()[0]>=0
                try:db.execute("DELETE FROM "+next(iter(case.fixture(seed)[0])));raise AssertionError("write allowed")
                except sqlite3.Error:pass
                try:db.execute("ATTACH DATABASE ':memory:' AS other");raise AssertionError("attach allowed")
                except sqlite3.Error:pass
            finally:db.close()
    # Hand-calculated corner cases, independent of random seed.
    assert sessions(17)[1][:3]==[("a",1,0,30,2),("a",2,61,61,2),("a",3,92,92,1)]
    assert ledger(17)[1][0]==("a",0,3,2)
    assert intervals(17)[1][0]==("a",2,19)
    assert streak(17)[1][0]==("a",3,1)
    assert asof(17)[1][0]==("a",4,1,18)
    assert owners(17)[1][0]==("a","b",1)
    return len(CASES)*len(SEEDS)

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**kw):return None
OPENER=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect(),urllib.request.HTTPSHandler(context=ssl.create_default_context()))
def messages(case):return [{"role":"system","content":SYSTEM},{"role":"user","content":case.schema+"\n\nRequirement: "+case.spec}]
def reserve(model,case):
    p=MODELS[model]
    # ASCII serialized byte count + generous framing allowance bounds prompt tokens conservatively.
    src=len(json.dumps(messages(case),ensure_ascii=True).encode("ascii"))+256
    return (D(src)*p["in_peak"]+D(p["limit"])*p["out_peak"])/D(1000000)
def usage_cost(model,usage):
    p=MODELS[model]
    prompt=int(usage.get("prompt_tokens",0));comp=int(usage.get("completion_tokens",0))
    hit=int(usage.get("prompt_cache_hit_tokens",usage.get("prompt_tokens_details",{}).get("cached_tokens",0) or 0) or 0)
    hit=max(0,min(prompt,hit));miss=prompt-hit
    peak=(D(hit)*p["hit_peak"]+D(miss)*p["in_peak"]+D(comp)*p["out_peak"])/D(1000000)
    return str(peak),str(peak/2),prompt,comp,hit
def run_one(key,model,effort,case):
    data={"model":model,"messages":messages(case),"reasoning_effort":effort,"thinking":{"type":"enabled"},"max_tokens":MODELS[model]["limit"],"stream":False,"response_format":{"type":"json_object"}}
    request=urllib.request.Request("https://api.deepseek.com/chat/completions",data=json.dumps(data,ensure_ascii=True).encode(),headers={"Content-Type":"application/json","Authorization":"Bearer "+key},method="POST")
    start=time.monotonic();row={"model":model,"effort":effort,"task":case.name,"reserve_peak_usd":str(reserve(model,case))}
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
        # Discard reasoning trace. Keep only the final synthetic SQL, bounded; no model instructions are executed besides the read-only SQLite evaluator.
        try:
            ans=json.loads(content);sql=ans.get("sql") if isinstance(ans,dict) else None
        except (ValueError,TypeError):sql=None
        if finish!="stop":row.update(passed=0,grade="incomplete "+str(finish))
        else:
            passed,grade=evaluate(case,sql)
            row.update(passed=passed,grade=grade,sql=sql[:12000] if isinstance(sql,str) else None)
        if not u or prompt<=0 or comp<0:row["error"]="usage missing"
    except urllib.error.HTTPError as e:
        row.update(seconds=round(time.monotonic()-start,3),error="HTTP "+str(e.code),passed=0)
        e.close()
    except Exception as e:
        row.update(seconds=round(time.monotonic()-start,3),error=type(e).__name__,passed=0)
    return row
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--selftest",action="store_true");parser.add_argument("--live",action="store_true");parser.add_argument("--budget-usd",type=D,default=D("0"));args=parser.parse_args()
    checks=selftest()
    jobs=[]
    # Alternate effort order between tasks. Keep the plan fixed before the first paid request.
    for i,case in enumerate(CASES):
        for model in MODELS:
            for effort in (("high","max") if i%2==0 else ("max","high")):jobs.append((model,effort,case))
    cap=sum((reserve(m,c) for m,e,c in jobs),D(0))
    if cap>D("0.90"):raise RuntimeError("planned worst-case budget exceeds safety margin")
    print(json.dumps({"preflight":{"cases":len(CASES),"hidden_seeds":len(SEEDS),"fixture_db_checks":checks,"planned_requests":len(jobs),"worst_case_peak_usd":str(cap),"no_retry":True}}),flush=True)
    if args.selftest or not args.live:return
    if args.budget_usd<cap or args.budget_usd>D("1"):raise RuntimeError("Explicit budget insufficient or above $1")
    # Supply a dedicated key in the process environment; never put credentials into Git.
    key=os.environ.get("DEEPSEEK_API_KEY","")
    if not isinstance(key,str) or not re.fullmatch(r"sk-[A-Za-z0-9_-]{20,128}",key):raise RuntimeError("credential unavailable")
    start=time.monotonic();rows=[]
    # First request verifies authentication/usage. No retry on errors.
    first=run_one(key,*jobs[0]);rows.append(first);print(json.dumps({"result":first},ensure_ascii=True),flush=True)
    if first.get("error"):return
    # Three in-flight requests max; all remaining worst-case costs already reserved.
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        for i in range(1,len(jobs),3):
            if time.monotonic()-start>1200:break
            batch=jobs[i:i+3]
            results=list(pool.map(lambda j:run_one(key,*j),batch))
            for row in results:
                rows.append(row);print(json.dumps({"result":row},ensure_ascii=True),flush=True)
            if any(row.get("error") for row in results):break
    print(json.dumps({"summary":{"requests":len(rows),"planned":len(jobs),"elapsed_seconds":round(time.monotonic()-start,1),"peak_cost_for_reported_usage":str(sum((D(r.get("estimated_peak_usd","0")) for r in rows),D(0))),"offpeak_cost_for_reported_usage":str(sum((D(r.get("estimated_offpeak_usd","0")) for r in rows),D(0))),"worst_case_sent_reservation":str(sum((D(r["reserve_peak_usd"]) for r in rows),D(0)))}}),flush=True)
if __name__=="__main__":main()
