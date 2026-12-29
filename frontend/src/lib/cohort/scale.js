// 그림에서 쓰는 눈금 계산.

export function linear([d0, d1], [r0, r1]) {
  const k = (r1 - r0) / (d1 - d0);
  return (v) => r0 + (v - d0) * k;
}

export function logScale([d0, d1], [r0, r1]) {
  const l0 = Math.log10(d0), l1 = Math.log10(d1);
  const k = (r1 - r0) / (l1 - l0);
  return (v) => r0 + (Math.log10(Math.max(v, d0)) - l0) * k;
}

const LOG_TICKS = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200];

/** 데이터 범위를 덮는 로그 눈금의 범위와 눈금 목록. 1(정상 상한)은 항상 포함한다. */
export function logAxis(values, minSpan = [0.5, 2]) {
  const vs = values.filter((v) => v > 0).concat(1);
  let lo = Math.min(...vs, minSpan[0]);
  let hi = Math.max(...vs, minSpan[1]);
  const lower = [...LOG_TICKS].reverse().find((t) => t <= lo) ?? LOG_TICKS[0];
  const upper = LOG_TICKS.find((t) => t >= hi) ?? LOG_TICKS[LOG_TICKS.length - 1];
  return { domain: [lower, upper], ticks: LOG_TICKS.filter((t) => t >= lower && t <= upper) };
}

/** 보기 좋은 정수 눈금 (일수 축) */
export function dayTicks(min, max, target = 12) {
  const span = max - min;
  const steps = [1, 2, 5, 10, 20, 25, 30, 50, 100, 200]; // 확대했을 때 며칠 단위 눈금도 나오도록 1, 2, 5를 둔다
  const step = steps.find((s) => span / s <= target) ?? 500;
  const out = [];
  for (let t = Math.ceil(min / step) * step; t <= max; t += step) out.push(t);
  return out;
}

/** 값 표시가 겹치지 않게 점을 고른다. 화면 x 좌표가 minGap 이상 떨어진 점만 남기고, 극값(국소 최대/최소)을 우선한다. */
export function pickLabelPoints(points, xOf, minGap = 38) {
  const scored = points.map((p, i) => {
    const prev = points[i - 1]?.[1], next = points[i + 1]?.[1];
    const extreme = prev !== undefined && next !== undefined && ((p[1] >= prev && p[1] >= next) || (p[1] <= prev && p[1] <= next));
    return { p, i, extreme };
  });
  const order = [...scored.filter((s) => s.extreme), ...scored.filter((s) => !s.extreme)];
  const chosen = [];
  for (const s of order) {
    const x = xOf(s.p[0]);
    if (chosen.every((c) => Math.abs(xOf(c.p[0]) - x) >= minGap)) chosen.push(s);
  }
  return chosen.map((s) => s.p);
}
