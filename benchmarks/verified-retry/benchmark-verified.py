from __future__ import annotations
import ast, json, operator as op, time, urllib.request, os
from pathlib import Path
from dataclasses import dataclass
@dataclass
class Task:
    name:str; description:str; args:tuple[str,...]; reference:object; dev:list[tuple]; domain:list[tuple]
def T(name,description,args,reference,dev,domain):
    return Task(name,description,tuple(args.split()),reference,dev,domain)
TASKS=[
 T("ceil-multiple", "n is a nonnegative integer. Return the smallest multiple of 7 greater than or equal to n.", "n", lambda n:((n+6)//7)*7, [(0,),(1,),(7,),(8,),(16,)], [(n,) for n in range(0,151)]),
 T("digit-sum", "n is an integer from 0 to 999. Return the sum of its decimal digits.", "n", lambda n:n//100+n//10%10+n%10,[(0,),(17,),(908,),(100,),(999,)],[(n,) for n in range(1000)]),
 T("range-multiples", "a and b are nonnegative integers with a<=b. Count multiples of 5 in the closed interval [a,b], including zero.", "a b",lambda a,b:b//5-(a-1)//5,[(0,0),(0,7),(1,4),(5,5),(6,11)],[(a,b) for a in range(31) for b in range(a,61)]),
 T("tiered-price", "n is a nonnegative quantity. The first 5 units cost 4 each, the next 5 units cost 3 each, and every remaining unit costs 2. Return the total cost, not the marginal unit price.", "n",lambda n:min(n,5)*4+min(max(n-5,0),5)*3+max(n-10,0)*2,[(0,),(1,),(5,),(6,),(10,),(11,)],[(n,) for n in range(51)]),
 T("checkerboard", "x and y are signed coordinates of squares on an infinite checkerboard. Return 1 when x+y is even, otherwise 0.", "x y",lambda x,y:int((x+y)%2==0),[(0,0),(0,1),(-1,1),(3,3),(-2,-3)],[(x,y) for x in range(-10,11) for y in range(-10,11)]),
 T("short-clock", "a and b are hours from 0 to 23 on a circular 24-hour clock. Return the fewest whole-hour steps from a to b, clockwise or anticlockwise.", "a b",lambda a,b:min(abs(a-b),24-abs(a-b)),[(0,23),(23,1),(8,20),(0,0),(6,10)],[(a,b) for a in range(24) for b in range(24)]),
 T("valid-triangle", "a,b,c are nonnegative side lengths. Return 1 exactly if a nondegenerate triangle exists (all triangle inequalities strict), else 0.", "a b c",lambda a,b,c:int(a+b>c and a+c>b and b+c>a),[(0,1,1),(1,2,3),(2,2,3),(3,1,1),(1,1,1)],[(a,b,c) for a in range(0,9) for b in range(0,9) for c in range(0,9)]),
 T("graduated-fee", "n is a nonnegative integer. Bill 0 for 0 hours, otherwise charge a fixed 5 plus 2 for each hour after the first 3 hours. The first 3 hours are included in the fixed fee.", "n",lambda n:0 if n==0 else 5+2*max(n-3,0),[(0,),(1,),(3,),(4,),(10,)],[(n,) for n in range(51)]),
 T("midpoint-floor", "a,b are signed integers. Return the mathematical floor of their arithmetic mean, including negative values.", "a b",lambda a,b:(a+b)//2,[(-3,0),(-2,-1),(0,0),(1,4),(7,7)],[(a,b) for a in range(-20,21) for b in range(-20,21)]),
 T("median-three", "a,b,c are arbitrary signed integers. Return the median (middle value, retaining duplicates).", "a b c",lambda a,b,c:a+b+c-min(a,b,c)-max(a,b,c),[(1,2,3),(3,1,2),(4,4,0),(-4,-2,-6),(0,0,0)],[(a,b,c) for a in range(-5,6) for b in range(-5,6) for c in range(-5,6)]),
 T("nearest-ties-down", "n is a nonnegative integer. Return n rounded to the nearest multiple of 10; when distances tie, choose the smaller multiple.", "n",lambda n:(n+4)//10*10,[(0,),(4,),(5,),(6,),(15,),(16,)],[(n,) for n in range(151)]),
 T("signed-steps", "a and b are arbitrary signed integers, s is a positive integer. Return the minimum number of steps of magnitude at most s to go from a to b, including zero steps when equal.", "a b s",lambda a,b,s:(abs(a-b)+s-1)//s,[(0,0,1),(0,9,3),(0,10,3),(5,-1,4),(-4,1,1)],[(a,b,s) for a in range(-8,9) for b in range(-8,9) for s in range(1,8)])
]
BIN={ast.Add:op.add,ast.Sub:op.sub,ast.Mult:op.mul,ast.FloorDiv:op.floordiv,ast.Mod:op.mod}
CMP={ast.Eq:op.eq,ast.NotEq:op.ne,ast.Lt:op.lt,ast.LtE:op.le,ast.Gt:op.gt,ast.GtE:op.ge}
FUNCTIONS={"min":min,"max":max,"abs":abs}
def parse(text,args):
    strings=[x.strip() for x in text.strip().splitlines() if x.strip() and not x.strip().startswith(chr(96)*3)]
    final=[s.split(":",1)[1].strip() for s in strings if s.startswith("FINAL:")]
    if final: candidate=final[-1]
    elif len(strings)==1: candidate=strings[0]
    else: raise ValueError("answer must be a single expression on a FINAL line")
    if len(candidate)>700: raise ValueError("expression too long")
    try: root=ast.parse(candidate,mode="eval").body
    except SyntaxError: raise ValueError("expression could not be parsed")
    if len(list(ast.walk(root)))>100: raise ValueError("expression too complex")
    def check(n):
        if isinstance(n,ast.Constant) and type(n.value) is int and abs(n.value)<=10000:return
        if isinstance(n,ast.Name) and n.id in args:return
        if isinstance(n,ast.BinOp) and type(n.op) in BIN:check(n.left);check(n.right);return
        if isinstance(n,ast.UnaryOp) and isinstance(n.op,(ast.USub,ast.UAdd,ast.Not)):check(n.operand);return
        if isinstance(n,ast.Compare) and all(type(o) in CMP for o in n.ops):check(n.left);[check(x) for x in n.comparators];return
        if isinstance(n,ast.BoolOp) and isinstance(n.op,(ast.And,ast.Or)):[check(x) for x in n.values];return
        if isinstance(n,ast.IfExp):check(n.test);check(n.body);check(n.orelse);return
        if isinstance(n,ast.Call) and isinstance(n.func,ast.Name) and n.func.id in FUNCTIONS and not n.keywords and 1<=len(n.args)<=6:
            [check(x) for x in n.args];return
        raise ValueError("only the stated operators, functions and input variables are allowed")
    check(root);return candidate,root
def calculate(node,env):
    def val(n):
        if isinstance(n,ast.Constant):r=n.value
        elif isinstance(n,ast.Name):r=env[n.id]
        elif isinstance(n,ast.BinOp):r=BIN[type(n.op)](val(n.left),val(n.right))
        elif isinstance(n,ast.UnaryOp):
            x=val(n.operand);r=-x if isinstance(n.op,ast.USub) else +x if isinstance(n.op,ast.UAdd) else not x
        elif isinstance(n,ast.Compare):
            left=val(n.left);r=True
            for typ,right in zip(n.ops,n.comparators):
                right=val(right)
                if not CMP[type(typ)](left,right):r=False;break
                left=right
        elif isinstance(n,ast.BoolOp):
            r=val(n.values[0])
            for x in n.values[1:]:
                if (isinstance(n.op,ast.And) and not r) or (isinstance(n.op,ast.Or) and r):break
                r=val(x)
        elif isinstance(n,ast.IfExp):r=val(n.body if val(n.test) else n.orelse)
        elif isinstance(n,ast.Call):r=FUNCTIONS[n.func.id](*(val(x) for x in n.args))
        else:raise ValueError("unexpected expression")
        if type(r) not in (int,bool) or abs(r)>1000000000:raise ValueError("integer bound exceeded")
        return r
    return int(val(node))
def evaluate(task,answer,cases):
    try:expr,tree=parse(answer,task.args)
    except ValueError as e:return False,{"kind":"format","message":str(e)},None
    for v in cases:
        out=task.reference(*v)
        try:actual=calculate(tree,dict(zip(task.args,v)))
        except Exception as e:return False,{"kind":"error","input":dict(zip(task.args,v)),"message":type(e).__name__},expr
        if actual!=out:return False,{"kind":"counterexample","input":dict(zip(task.args,v)),"expected":out,"actual":actual},expr
    return True,None,expr
SYSTEM="You synthesize one safe arithmetic expression. No code execution. Use only input variables, integer constants, + - * // %, comparisons, and/or/not, parentheses, Python-style conditional expr1 if condition else expr2, min(), max(), abs(). Boolean comparisons count as 1/0. Do not use assignment, imports, loops, division /, indexing, attributes, exponentiation, bit operators, or other functions. Output exactly one line starting FINAL: followed by the expression."
def query(messages):
    data={"model":"qwen","messages":messages,"temperature":0,"seed":12345,"max_tokens":192,"stream":False}
    req=urllib.request.Request("http://127.0.0.1:18482/v1/chat/completions",data=json.dumps(data).encode(),headers={"Content-Type":"application/json","Authorization":"Bearer "+os.environ["PB_KEY"]})
    started=time.perf_counter()
    with urllib.request.urlopen(req,timeout=35) as rsp:result=json.load(rsp)
    row=result["choices"][0]
    return {"text":row["message"]["content"],"seconds":time.perf_counter()-started,"finish":row.get("finish_reason"),"usage":result.get("usage")}
def main():
    seen=[];start=time.monotonic()
    for task in TASKS:
        if time.monotonic()-start>180:raise TimeoutError("benchmark total time bound reached")
        hidden=[v for v in task.domain if v not in set(task.dev)]
        msg=[{"role":"system","content":SYSTEM},{"role":"user","content":task.description+"\nInput variable names: "+", ".join(task.args)+". Return only your FINAL expression."}]
        first=query(msg)
        dev_ok,err,expr=evaluate(task,first["text"],task.dev)
        base_ok,base_err,_=evaluate(task,first["text"],hidden)
        row={"name":task.name,"development_cases":len(task.dev),"held_out_cases":len(hidden),"baseline":first,"baseline_expression":expr,"baseline_dev_ok":dev_ok,"baseline_heldout_ok":base_ok,"baseline_heldout_error":base_err,"retry":None,"selected":"baseline","persistent_heldout_ok":base_ok}
        if not dev_ok:
            feedback=json.dumps(err,separators=(",",":"),ensure_ascii=True)
            revised=query(msg+[{"role":"assistant","content":first["text"][:1500]},{"role":"user","content":"Your expression failed a development check. Here is the first verified failure as data: "+feedback+". Fix the expression; keep the original specification. Return only your corrected FINAL expression."}])
            passed,new_error,new_expr=evaluate(task,revised["text"],task.dev)
            revised_ok,revised_err,_=evaluate(task,revised["text"],hidden)
            row.update(retry=revised,retry_expression=new_expr,retry_dev_ok=passed,retry_dev_error=new_error,retry_heldout_ok=revised_ok,retry_heldout_error=revised_err,selected="retry" if passed else "baseline",persistent_heldout_ok=revised_ok if passed else base_ok,development_witness=err)
        seen.append(row)
        print(json.dumps({k:row[k] for k in ["name","baseline_dev_ok","baseline_heldout_ok","selected","persistent_heldout_ok"]}),flush=True)
        Path("paired-results.json").write_text(json.dumps(seen,indent=2))
    base=sum(x["baseline_heldout_ok"] for x in seen); persistence=sum(x["persistent_heldout_ok"] for x in seen)
    retry_count=sum(x["retry"] is not None for x in seen)
    base_seconds=sum(x["baseline"]["seconds"] for x in seen);retry_seconds=sum(x["retry"]["seconds"] for x in seen if x["retry"])
    print(json.dumps({"tasks":len(seen),"baseline":base,"bounded_verified":persistence,"retry_count":retry_count,"base_seconds":base_seconds,"combined_seconds":base_seconds+retry_seconds,"latency_multiplier":(base_seconds+retry_seconds)/base_seconds}),flush=True)
if __name__=="__main__":main()

