
import importlib.util
import sys
from pathlib import Path
p=Path(__file__).with_name("benchmark-sql-effort.py")
spec=importlib.util.spec_from_file_location("bench",p);b=importlib.util.module_from_spec(spec);sys.modules["bench"]=b;spec.loader.exec_module(b)
queries={
"sessionize":"""WITH a AS (SELECT *,LAG(ts) OVER(PARTITION BY user ORDER BY ts,seq) prev FROM events),
b AS(SELECT *,SUM(CASE WHEN prev IS NULL OR ts-prev>30 THEN 1 ELSE 0 END) OVER(PARTITION BY user ORDER BY ts,seq ROWS UNBOUNDED PRECEDING) sn FROM a)
SELECT user,sn,MIN(ts),MAX(ts),COUNT(*) FROM b GROUP BY user,sn ORDER BY user,sn""",
"latest-revision":"""WITH v AS(SELECT *,ROW_NUMBER() OVER(PARTITION BY account,invoice ORDER BY rev DESC) rn FROM versions)
SELECT p.id,SUM(CASE WHEN v.status='paid' THEN 1 ELSE 0 END),SUM(CASE WHEN v.status='paid' THEN v.amount ELSE 0 END)
FROM people p LEFT JOIN v ON v.account=p.id AND v.rn=1 GROUP BY p.id ORDER BY p.id""",
"asof-price":"""WITH priced AS(SELECT o.*,(SELECT p.price FROM prices p WHERE p.sku=o.sku AND p.ts<=o.ts ORDER BY p.ts DESC,p.rev DESC LIMIT 1) v FROM orders o)
SELECT person.id,COUNT(priced.order_id),SUM(CASE WHEN priced.order_id IS NOT NULL AND priced.v IS NULL THEN 1 ELSE 0 END),COALESCE(SUM(priced.qty*priced.v),0)
FROM people person LEFT JOIN priced ON priced.sku=person.id GROUP BY person.id ORDER BY person.id""",
"longest-streak":"""WITH ranked AS(SELECT *,ROW_NUMBER() OVER(PARTITION BY user,day ORDER BY seq DESC) r FROM activity),
isles AS(SELECT user,day,day-ROW_NUMBER() OVER(PARTITION BY user ORDER BY day) gr FROM ranked WHERE r=1 AND passed=1),
runs AS(SELECT user,COUNT(*) n,MIN(day) start FROM isles GROUP BY user,gr),
best AS(SELECT *,ROW_NUMBER() OVER(PARTITION BY user ORDER BY n DESC,start) r FROM runs)
SELECT p.id,COALESCE(b.n,0),b.start FROM people p LEFT JOIN best b ON b.user=p.id AND b.r=1 ORDER BY p.id""",
"reachability":"""WITH RECURSIVE reach(src,dst) AS (SELECT src,dst FROM edges UNION SELECT r.src,e.dst FROM reach r JOIN edges e ON e.src=r.dst)
SELECT n.id,COUNT(DISTINCT r.dst) FROM nodes n LEFT JOIN reach r ON r.src=n.id AND r.dst<>n.id GROUP BY n.id ORDER BY n.id""",
"conditional-ledger":"""WITH RECURSIVE l AS(SELECT *,ROW_NUMBER() OVER(PARTITION BY account ORDER BY seq) rn FROM ledger),
walk(id,rn,balance,a,r) AS(SELECT id,0,initial_balance,0,0 FROM accounts UNION ALL
SELECT w.id,w.rn+1,CASE WHEN w.balance+l.delta>=0 THEN w.balance+l.delta ELSE w.balance END,
w.a+(w.balance+l.delta>=0),w.r+(w.balance+l.delta<0)
FROM walk w JOIN l ON l.account=w.id AND l.rn=w.rn+1),
last AS(SELECT *,ROW_NUMBER() OVER(PARTITION BY id ORDER BY rn DESC) z FROM walk)
SELECT id,balance,a,r FROM last WHERE z=1 ORDER BY id""",
"interval-union":"""WITH a AS(SELECT worker,start,end,MAX(end) OVER(PARTITION BY worker ORDER BY start,end ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) prev FROM intervals WHERE end>start),
b AS(SELECT *,SUM(CASE WHEN prev IS NULL OR start>prev THEN 1 ELSE 0 END) OVER(PARTITION BY worker ORDER BY start,end ROWS UNBOUNDED PRECEDING) gr FROM a),
g AS(SELECT worker,gr,MIN(start) s,MAX(end) e FROM b GROUP BY worker,gr)
SELECT p.id,COUNT(g.gr),COALESCE(SUM(g.e-g.s),0) FROM people p LEFT JOIN g ON g.worker=p.id GROUP BY p.id ORDER BY p.id""",
"bounded-routes":"""WITH RECURSIVE paths(id,cost,hops,path) AS(SELECT 'A',0,0,'A' UNION ALL
SELECT e.dst,p.cost+e.cost,p.hops+1,p.path||'>'||e.dst FROM paths p JOIN edges e ON e.src=p.id
WHERE p.hops<4 AND INSTR('>'||p.path||'>','>'||e.dst||'>')=0),
best AS(SELECT *,ROW_NUMBER() OVER(PARTITION BY id ORDER BY cost,hops,path) rn FROM paths)
SELECT n.id,b.cost,b.hops,b.path FROM nodes n LEFT JOIN best b ON b.id=n.id AND rn=1 ORDER BY n.id""",
"overlap-priority":"""WITH valid AS (SELECT * FROM assignments WHERE end>start),
marked AS(SELECT a.*,EXISTS(SELECT 1 FROM valid b WHERE b.worker=a.worker AND b.priority>a.priority AND b.start<a.end AND a.start<b.end) c FROM valid a)
SELECT p.id,COUNT(m.id),COALESCE(SUM(m.c),0) FROM people p LEFT JOIN marked m ON m.worker=p.id GROUP BY p.id ORDER BY p.id""",
"purchase-attribution":"""WITH a AS(SELECT p.*,(SELECT e.campaign FROM exposures e WHERE e.user=p.user AND (e.ts<p.ts OR (e.ts=p.ts AND e.seq<p.seq)) AND p.ts-e.ts<=7
ORDER BY e.ts DESC,e.seq DESC LIMIT 1) campaign FROM purchases p)
SELECT c.id,COUNT(DISTINCT a.user),COUNT(a.id),COALESCE(SUM(a.value),0) FROM campaigns c LEFT JOIN a ON a.campaign=c.id GROUP BY c.id ORDER BY c.id""",
"rolling-crossing":"""WITH a AS(SELECT *,COUNT(*) OVER(PARTITION BY user ORDER BY ts,seq ROWS 2 PRECEDING) n,SUM(value) OVER(PARTITION BY user ORDER BY ts,seq ROWS 2 PRECEDING) total FROM observations),
ranked AS(SELECT *,ROW_NUMBER() OVER(PARTITION BY user ORDER BY ts,seq) rn FROM a WHERE n=3 AND total>10)
SELECT p.id,r.ts,r.seq,r.total FROM people p LEFT JOIN ranked r ON r.user=p.id AND rn=1 ORDER BY p.id""",
"nearest-owner":"""WITH RECURSIVE w(origin,id,dist,path) AS(SELECT id,id,0,'>'||id||'>' FROM nodes UNION ALL
SELECT w.origin,n.parent,w.dist+1,w.path||n.parent||'>' FROM w JOIN nodes n ON n.id=w.id
WHERE n.parent IS NOT NULL AND INSTR(w.path,'>'||n.parent||'>')=0),
a AS(SELECT w.*,ROW_NUMBER() OVER(PARTITION BY w.origin ORDER BY w.dist) rn FROM w JOIN nodes n ON n.id=w.id WHERE n.active=1)
SELECT n.id,a.id,a.dist FROM nodes n LEFT JOIN a ON a.origin=n.id AND rn=1 ORDER BY n.id"""
}
for c in b.CASES:
    passed,reason=b.evaluate(c,queries[c.name]);print(c.name,passed,reason)
    assert passed==len(b.SEEDS),c.name
print("All 60 independent SQL reference checks passed.")

# Separate development seeds for the adaptive experiment; not used in held-out scoring.
b.SEEDS=(19,37,59)
for c in b.CASES:
    passed,reason=b.evaluate(c,queries[c.name]);assert passed==len(b.SEEDS),(c.name,reason)
print("All 36 separate development reference checks passed.")
