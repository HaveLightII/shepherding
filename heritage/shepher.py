import sys
try:name=sys.argv[1]
except:print("沒帶參數欸")
with open(name,'r')as f:raw=f.readlines()
res=f'{raw.pop(0)}\n\n{raw.pop(0)}\n\n'
coms=['、','，','。','；','：','（','）','『','』'];nums=['1','2','3','4','5','6','7','8','9']
for line in raw:
    if not line.strip():pass
    elif "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"in line:res=res
    elif line.startswith("    "):res=res+"\n\n"+line.rstrip()
    elif line.strip()in nums:pass
    elif not any(com in coms for com in line):res=res+"\n\n\n"+line.rstrip()+"\n\n"
    elif not line.startswith("    "):res=res+line.strip()
tmp=res.split("\n")
res=""
for n in range(len(tmp)):
    if not tmp[n]:
        try:
            if tmp[n+1]:res=res+"\n\n"
        except:pass
    else:res=res+tmp[n]
print(res)
