"""평가 분석. 사용: python3 -I analyze.py outputs/<run>.jsonl [--patients 31-60]
정답은 expert 첫 번째 행(평가자 A)이다. 환자 1~45는 [최종] 표, 46~60은 원본 표 값을 쓴다(최종 표가 45번까지만 있음).
평가자 A와 B가 서로 다른 환자는 '정답이 불확실'로 표시해 따로 집계한다."""
import csv, json, sys, collections
S3={"Y":1,"N":0,"D":0}; S4={"Y":2,"N":-1,"D":0}; S5={"Y":-1,"N":2,"D":0}
def total(q3,q4,q5): return 4+S3[q3]+S4[q4]+S5[q5]      # Q1,Q2,Q10 = Yes 고정분 (expert 표의 총점에서 역산)
def cat(t): return "Definite" if t>=9 else "Probable" if t>=5 else "Possible" if t>=1 else "Doubtful"
def kappa(x,y):
    n=len(x); po=sum(a==b for a,b in zip(x,y))/n
    cx,cy=collections.Counter(x),collections.Counter(y); pe=sum(cx[k]*cy[k] for k in set(cx)|set(cy))/n**2
    return (po-pe)/(1-pe) if pe<1 else float("nan")

lab=collections.defaultdict(dict)
for r in csv.DictReader(open("expert_labels.csv")):
    pt=int(r["patient_no"]); use="final" if pt<=45 else "original"
    if r["source"]==use: lab[pt][r["rater"]]={q:r[q] for q in("q3","q4","q5")}
disputed={p for p,v in lab.items() if any(v["A"][q]!=v["B"][q] for q in("q3","q4","q5"))}

recs=[json.loads(l) for l in open(sys.argv[1])]
pts=sorted({r["patient"] for r in recs})
Q=("q3","q4","q5")
def block(title, pred):   # pred: patient -> {q: letter or None}
    print(f"\n── {title} ──")
    for q in Q:
        pairs=[(lab[p]["A"][q],pred[p][q]) for p in pts if pred.get(p,{}).get(q) in "YND"]
        if not pairs: print(f"{q}: (예측 없음)"); continue
        a=[x for x,_ in pairs]; b=[y for _,y in pairs]
        wrong=[p for p in pts if pred.get(p,{}).get(q) in("Y","N","D") and pred[p][q]!=lab[p]["A"][q]]
        base=collections.Counter(a).most_common(1)[0]
        print(f"{q}: 일치 {sum(x==y for x,y in pairs)}/{len(pairs)} kappa={kappa(a,b):.2f} (항상 '{base[0]}'이라 답하면 {base[1]}/{len(pairs)}) | 불일치 환자 {wrong}"
              + (f" (그중 평가자 불일치 환자 {sorted(set(wrong)&disputed)})" if set(wrong)&disputed else ""))
    ok=sum(all(pred[p].get(q) in "YND" for q in Q) for p in pts)
    if ok:
        exp_cat={p:cat(total(*[lab[p]["A"][q] for q in Q])) for p in pts}
        got_cat={p:cat(total(*[pred[p][q] for q in Q])) for p in pts if all(pred[p].get(q) in "YND" for q in Q)}
        exp_tot={p:total(*[lab[p]["A"][q] for q in Q]) for p in pts}
        got_tot={p:total(*[pred[p][q] for q in Q]) for p in got_cat}
        print(f"총점 일치 {sum(exp_tot[p]==got_tot[p] for p in got_tot)}/{len(got_tot)} | 카테고리 일치 {sum(exp_cat[p]==got_cat[p] for p in got_cat)}/{len(got_cat)}")
print(f"대상 환자 {pts[0]}~{pts[-1]} ({len(pts)}명) | 평가자 A≠B로 정답이 불확실한 환자: {sorted(disputed & set(pts))}")

# 코드 결론은 판정을 지우지 않은 프롬프트(dry 실행)에서 읽는다. --strip 실행의 프롬프트에는 결론이 없다.
code={r["patient"]:r["codeVerdict"] for r in map(json.loads,open("outputs/dry_naranjo.jsonl")) if r.get("codeVerdict")}
if code: block("코드가 프롬프트에 미리 계산해 넣은 결론 vs expert", code)

llm=[r for r in recs if r.get("raw")]   # --dry 기록(raw 없음)은 LLM 결과가 아니다
if llm:
    by=collections.defaultdict(list)
    for r in llm:
        if r["success"]: by[r["patient"]].append({q:r["answers"].get(q,{}).get("a","?") for q in Q})
    nrep=max(len(v) for v in by.values())
    # 다수결(최빈값) 예측
    maj={p:{q:collections.Counter(x[q] for x in v).most_common(1)[0][0] for q in Q} for p,v in by.items()}
    block(f"LLM 다수결({nrep}회 반복) vs expert", maj)
    if code:
        print("\n── LLM 다수결 vs 코드 결론 (코드가 맞게 계산한 값을 LLM이 그대로 옮기는지) ──")
        for q in Q:
            diff=[(p,code[p][q],maj[p][q]) for p in pts if p in maj and p in code and code[p][q]!=maj[p][q]]
            print(f"{q}: 다름 {len(diff)}/{len(maj)} {[(p,f'코드{c}→LLM{l}') for p,c,l in diff]}")
    print("\n── 흔들림(같은 환자를 반복 실행했을 때 답이 바뀌는 비율) ──")
    for q in Q:
        multi=[p for p,v in by.items() if len(v)>1]
        flip=[p for p in multi if len({x[q] for x in by[p]})>1]
        print(f"{q}: {len(flip)}/{len(multi)}명에서 답이 바뀜 {flip}")
    fails=[r for r in recs if not r["success"] or r.get("parseError")]
    print(f"\n실행 실패/파싱 오류: {len(fails)}건 / 평균 {sum(r['sec'] for r in llm)/len(llm):.0f}초")
