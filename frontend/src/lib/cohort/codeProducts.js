// 병원 약품 코드('[GODE-C] 7 ingredients')의 성분을 환자 자료에서 추정한다.
//
// 마스터 파일에는 코드별 성분표가 없다 ("코드별 이름은 데이터 사전의 병용약 코드 시트"에 있으나 받은 자료에 없음).
// 그러나 r4_ingredients(발생 전 90일~발생일에 쓴 약의 성분 목록)에는 코드 약의 성분도 들어 있다.
// 어떤 환자의 그 기간에 코드 약이 딱 하나뿐이면:
//     (r4_ingredients) - (이름으로 알 수 있는 약의 성분) = 그 코드 약의 성분
// 같은 코드를 이렇게 추정한 모든 환자의 결과가 완전히 같을 때만 채택한다.
// 실제 자료에서 GODE-C(51명)와 BEARSE(2명)는 환자마다 같은 7개 성분이 나오고 이름의 "7"과 개수도 일치한다.
//
// 이 값은 "추정"이다. 화면에서도 추정이라고 표시하고, 약 분류(간독성/확인 불가) 계산에는 쓰지 않는다.

const norm = (s) => s.trim().toLowerCase();

/** 환자의 발생 전 90일~발생일에 쓴 약 이름 */
function drugsInWindow(patient) {
  const onset = patient.fields.onset_day;
  if (typeof onset !== 'number') return [];
  return patient.series.comed
    .filter((d) => d.ranges.some(([a, b]) => b >= onset - 90 && a <= onset))
    .map((d) => d.name);
}

/**
 * @param {object[]} patients master.js가 만든 환자들
 * @returns {Map<string, {ingredients: string[], patients: number, declaredCount: number|null}>}
 */
export function inferCodeIngredients(patients) {
  const seen = new Map(); // 코드 -> [성분 집합(정렬된 문자열 배열), ...] (환자마다 하나)
  for (const p of patients) {
    const names = drugsInWindow(p);
    const codes = names.filter((n) => n.startsWith('['));
    if (codes.length !== 1) continue; // 코드 약이 하나뿐인 환자만 쓴다
    const known = new Set(names.filter((n) => !n.startsWith('[')).flatMap((n) => n.split(' + ').map(norm)));
    const all = String(p.fields.r4_ingredients ?? '').split(';').map(norm).filter(Boolean);
    const extra = [...new Set(all.filter((i) => !known.has(i)))].sort();
    if (!extra.length) continue;
    if (!seen.has(codes[0])) seen.set(codes[0], []);
    seen.get(codes[0]).push(extra);
  }
  const out = new Map();
  for (const [code, sets] of seen) {
    const first = JSON.stringify(sets[0]);
    if (!sets.every((s) => JSON.stringify(s) === first)) continue; // 환자마다 다르면 믿지 않는다
    const m = code.match(/(\d+)\s*ingredients/i);
    out.set(code, { ingredients: sets[0], patients: sets.length, declaredCount: m ? Number(m[1]) : null });
  }
  return out;
}
