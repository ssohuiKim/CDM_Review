// 검사일별 간독성 등급 (CTCAE v6.0). 값은 모두 정상 상한(ULN)의 배수.
//
// 원래 계산식(upload_db/hepatotoxicity.py)이 받은 자료에 없어서, 마스터 파일의 ctcae_onset / ctcae_peak에
// 162명 전원이 일치하도록 구간을 역으로 맞췄다 (cohort.test.js가 매번 대조). 원본 스크립트를 받으면
// 이 파일의 구간을 그것과 비교해 확정할 것.
//
//   검사        기저치 정상(≤1×ULN)일 때 (ULN 배수)             기저치가 ULN을 넘을 때 (기저치 배수)
//   ALT, AST    >1~3 → 1, >3~5 → 2, >5~20 → 3, >20 → 4         >1~1.5 → 1, >1.5~2 → 2, >2~4 → 3, >4 → 4
//   ALP         >1 → 1 (2등급 이상 없음)                          >1(ULN) → 1  (기저치와 무관하게 ULN 기준)
//   총빌리루빈   >1~1.5 → 1, >1.5~3 → 2, >3~10 → 3, >10 → 4      같은 구간을 기저치 배수로 적용 (자료에 해당 사례가 없어 확인 안 됨)
//
// 알려진 한계: ALT/AST 기저치 상태의 4등급 경계는 기저치의 3.5배와 4배를 자료로 구분할 수 없다 (둘 다 162/162).

const TESTS = ['alt', 'ast', 'alp', 'tbil'];

// [2등급 시작, 3등급 시작, 4등급 시작]을 넘으면 해당 등급. 그 아래는 1등급(1 초과일 때).
const NORMAL_BASE_CUTS = { alt: [3, 5, 20], ast: [3, 5, 20], tbil: [1.5, 3, 10] };
const ABNORMAL_BASE_CUTS = { alt: [1.5, 2, 4], ast: [1.5, 2, 4], tbil: [1.5, 3, 10] };

function gradeByCuts(m, cuts) {
  if (m <= 1) return 0;
  if (m > cuts[2]) return 4;
  if (m > cuts[1]) return 3;
  if (m > cuts[0]) return 2;
  return 1;
}

/** 검사 하나의 등급. value와 base는 ULN의 배수. base가 숫자가 아니면(자료없음) 정상으로 본다. */
export function gradeTest(test, value, base) {
  if (test === 'alp') return value > 1 ? 1 : 0;
  const abnormalBase = typeof base === 'number' && base > 1;
  if (!abnormalBase) return gradeByCuts(value, NORMAL_BASE_CUTS[test]);
  return gradeByCuts(value / base, ABNORMAL_BASE_CUTS[test]);
}

/**
 * 검사일마다 네 검사 중 가장 높은 등급.
 * @param {{alt, ast, alp, tbil: number[][]}} series  [[day, value], ...]
 * @param {{alt?, ast?, alp?, tbil?: number|string}} base  기저치 (ULN 배수)
 * @returns {{day: number, grade: number, byTest: object}[]} 날짜순
 */
export function gradeByDay(series, base = {}) {
  const days = new Map();
  for (const t of TESTS) {
    for (const [day, value] of series[t] || []) {
      if (!days.has(day)) days.set(day, {});
      days.get(day)[t] = gradeTest(t, value, base[t]);
    }
  }
  return [...days.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([day, byTest]) => ({ day, grade: Math.max(...Object.values(byTest)), byTest }));
}

/** 마스터 파일 필드에서 기저치 객체를 만든다. */
export function baselineFrom(fields) {
  return { alt: fields.base_alt_xuln, ast: fields.base_ast_xuln, alp: fields.base_alp_xuln, tbil: fields.base_tbil_xuln };
}

/**
 * 마스터 파일의 등급 열 'day=grade/day=grade/...'을 읽는다.
 * 값: '0'~'4' | '등급없음(...)' → 0 | '최소 Grade 3 (...)' → 3 이상 | '판정불가(...)' → grade null
 * @returns {{day: number, grade: number|null, atLeast: boolean}[]} 날짜순
 */
export function parseGradeColumn(text) {
  const out = [];
  // 설명 글 안에 '/'가 있어도 깨지지 않게 '날짜=' 앞에서만 나눈다
  for (const part of String(text ?? '').split(/\/(?=\s*-?\d+\s*=)/)) {
    const m = part.match(/^\s*(-?\d+)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    const v = m[2];
    const min = v.match(/^최소\s*Grade\s*([1-4])/);
    const grade = /^[0-4]$/.test(v) ? Number(v) : min ? Number(min[1]) : v.startsWith('등급없음') ? 0 : null;
    out.push({ day: Number(m[1]), grade, atLeast: !!min });
  }
  return out.sort((a, b) => a.day - b.day);
}
