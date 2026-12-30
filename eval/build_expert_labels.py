"""Supplementary information.pdf의 expert 답변(Naranjo Q3/Q4/Q5)을 CSV로 만든다.

표에는 환자마다 2행이 있다(첫 행 'Expert', 둘째 행은 라벨 없음). 표 하단의
'mismatch/all 5/60 3/60 0/60'이 두 행 사이의 불일치 수라서, 두 평가자(A, B)로 취급한다.
Y=Yes, N=No, D=Do not know. 값 형식: "<Q3><Q4><Q5> <보고된 총점>".
"""
import csv, sys

# 원본 표(PDF 1~4쪽, 환자 1~60)
ORIGINAL = """
1 DDY 3 DDY 3|2 YYY 6 YYY 6|3 DNY 2 DNY 2|4 DYY 5 DYY 5|5 DDN 6 DDN 6|6 DNY 2 YNY 2
7 DDY 3 NDY 3|8 YNY 3 DYY 5|9 DYY 5 DYY 5|10 YNY 3 YYY 5|11 DYY 5 DYY 5|12 DDY 3 DDY 3
13 DDY 3 DDY 3|14 YYY 6 YYY 6|15 DDY 3 DDY 3|16 YYY 6 YYY 5|17 DDY 3 DYY 5|18 DNY 3 DNY 2
19 DDY 3 DDY 3|20 YDY 4 YDY 4|21 DDY 3 DDY 3|22 YDY 4 YDY 4|23 DYY 5 DYY 5|24 DNY 2 DNY 2
25 NYY 5 NYY 5|26 DYY 5 DYY 5|27 YYY 6 YYY 5|28 YYY 6 NYY 5|29 NDY 3 NDY 3|30 NYY 5 NYY 5
31 DDY 3 DDY 3|32 YDY 4 YDY 4|33 DYY 5 DYY 5|34 DYY 5 DYY 5|35 YYY 6 NYY 5|36 NYY 5 NYY 5
37 DDY 3 DDY 3|38 YDY 4 YDY 4|39 NYY 5 NYY 5|40 DNY 2 DNY 2|41 YDY 4 YDY 3|42 NDY 3 NDY 3
43 DYY 5 DYY 5|44 NYY 5 NYY 5|45 NYY 5 NYY 5|46 DYY 5 DYY 5|47 NDY 3 NDY 3|48 DDY 3 DDY 3
49 NDY 3 NDY 3|50 DDY 3 DDY 3|51 DDY 3 DDY 3|52 NDY 3 NDY 3|53 NDY 3 NDY 3|54 DDY 3 DDY 3
55 DDY 3 DDY 3|56 DDY 3 DDY 3|57 YNY 3 YNY 2|58 NYY 5 NYY 5|59 DYY 5 DYY 5|60 DDY 3 DDY 3
"""
# [최종] 표(PDF 10~13쪽)에서 원본과 달라진 환자. 최종 표는 환자 45번까지만 보인다(14쪽은 빈 페이지).
FINAL_CHANGES = """
8 DYY 5 DYY 5|10 YNY 3 YYY 6|16 YYY 6 YYY 6|17 DYY 5 DYY 5|18 DNY 2 DNY 2
27 YYY 6 YYY 6|40 DDY 3 DNY 2|41 YDY 4 YDY 4
"""
def parse(block):
    out = {}
    for cell in block.replace("\n", "|").split("|"):
        cell = cell.strip()
        if not cell: continue
        pt, a, ta, b, tb = cell.split()
        out[int(pt)] = (a, int(ta), b, int(tb))
    return out

orig, chg = parse(ORIGINAL), parse(FINAL_CHANGES)
assert sorted(orig) == list(range(1, 61)), "환자 1~60이 모두 있어야 한다"
rows = []
for pt in range(1, 61):
    for source, tbl in (("original", orig), ("final", {**orig, **chg} if pt <= 45 else None)):
        if tbl is None: continue          # 최종 표에 없는 46~60은 final 행을 만들지 않는다
        a, ta, b, tb = tbl[pt]
        rows.append([pt, source, "A", a[0], a[1], a[2], ta])
        rows.append([pt, source, "B", b[0], b[1], b[2], tb])
with open(sys.argv[1] if len(sys.argv) > 1 else "expert_labels.csv", "w", newline="") as f:
    w = csv.writer(f); w.writerow(["patient_no", "source", "rater", "q3", "q4", "q5", "reported_total"]); w.writerows(rows)
print(len(rows), "rows")
