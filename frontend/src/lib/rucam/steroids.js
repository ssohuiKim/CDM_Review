// 논문 5.3.2: "Treatment during the dechallenge phase with drugs such as steroids or ursodesoxycholic acid may mask
// the natural course and allows only a score of 0 reflecting no information."
// 2번(중단 후 경과)에서 수치가 떨어진 기간에 스테로이드나 UDCA를 썼다면 +점수를 줄 수 없다.
//
// 자료에는 투여 경로(먹는 약, 흡입, 바르는 약)가 없다. 그래서 전신 코르티코스테로이드와 UDCA로 보이는 이름만 찾고,
// 흡입·비강·바르는 약으로 흔한 이름(fluticasone, mometasone, beclomethasone, clobetasol)은 처음부터 뺀다.
// 병원 약품 코드('[GODE-C] 7 ingredients')는 성분을 알 수 없어 찾지 못한다.

const SYSTEMIC_STEROID = /prednis|dexameth|hydrocortis|betameth|(?<![a-z])cortison|deflazacort|triamcinolone|budesonide/i; // fludrocortisone(무기질 코르티코이드)은 'cortison' 앞에 글자가 있어 걸리지 않는다
const UDCA = /ursodeoxycholate|ursodeoxycholic|ursodiol|udca/i;

/** 'steroid' | 'udca' | null */
export function maskingKind(drugName) {
  const n = String(drugName);
  if (SYSTEMIC_STEROID.test(n)) return 'steroid';
  if (UDCA.test(n)) return 'udca';
  return null;
}

/**
 * 구간 [from, to] 안에 쓴 스테로이드·UDCA.
 * @param {{name: string, label?: string, ranges: number[][]}[]} comed 병용약 (ranges는 첫 ICI 투약일부터 센 날짜 구간)
 * @returns {{name: string, label: string, kind: string, first: number, last: number}[]}
 */
export function maskingUse(comed, from, to) {
  const out = [];
  for (const d of comed ?? []) {
    const kind = maskingKind(d.name);
    if (!kind) continue;
    const hit = d.ranges.filter(([a, b]) => b >= from && a <= to);
    if (!hit.length) continue;
    out.push({ name: d.name, label: d.label ?? d.name, kind, first: Math.max(from, Math.min(...hit.map((r) => r[0]))), last: Math.min(to, Math.max(...hit.map((r) => r[1]))) });
  }
  return out;
}

/** 수치가 떨어진 기간: 최고일부터 50% 감소일까지. 줄지 않았거나 늦게 줄었으면 점수를 주는 기간(간세포형 30일, 담즙정체·혼합형 180일)까지. */
export function dechallengeWindow(fields, horizonDays) {
  const peak = fields.r2_peak_day;
  const fell = typeof fields.r2_fall50_day === 'number' ? fields.r2_fall50_day : null;
  const end = fell != null ? Math.min(fell, peak + horizonDays) : peak + horizonDays;
  return { from: peak, to: Math.max(peak, end) };
}
