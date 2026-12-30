"""Assemble a bounded continuation or adaptive runner from a reviewed local plan.
No network call. The generated script requires --live and --budget-usd.
"""
from pathlib import Path
import argparse,json
p=Path(__file__).parent
a=argparse.ArgumentParser()
a.add_argument("mode",choices=("adaptive","continuation"))
mode=a.parse_args().mode
source=(p/"benchmark-sql-effort.py").read_text(encoding="utf-8-sig")
guard='if __name__=="__main__":main()'
assert source.count(guard)==1
plan=json.loads((p/(mode+"-plan.json")).read_text(encoding="utf-8-sig"))
text=source.replace(guard,"")+"\nPLAN_JSON="+repr(json.dumps(plan,ensure_ascii=True))+"\n"+(p/(mode+"-runner-template.py")).read_text(encoding="utf-8-sig")
compile(text,mode,"exec")
out=p/(mode+"-generated.py")
with out.open("x",encoding="utf8") as f:f.write(text.rstrip()+"\n")
print(out.name)
