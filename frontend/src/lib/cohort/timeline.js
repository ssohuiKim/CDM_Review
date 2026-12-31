// 환자 한 명의 경과 그림에 필요한 값을 계산한다. 화면(Svelte)은 이 결과를 그리기만 한다.
import { baselineFrom, gradeByDay } from './ctcae.js';
import { classifyDrug } from './livertox.js';

export const ICI_NAMES = ['atezolizumab', 'nivolumab', 'pembrolizumab', 'ipilimumab', 'durvalumab'];

/** [[start, end], ...] 안에 day가 들어가는가 */
function inRanges(ranges, day) {
  for (const [a, b] of ranges) if (day >= a && day <= b) return true;
  return false;
}

/** 그 날 투여 기록이 있는 약만 고른다. */
export function givenOn(drugs, day) {
  return drugs.filter((d) => inRanges(d.ranges, day));
}

/**
 * 일별 간독성 약 비율과 7일 누적 비율.
 *   일별   = 그날의 간독성 약 수 ÷ 그날의 전체 병용약 수 (수액·영양제는 분모에만 포함). 병용약이 없는 날은 null (계산 불가).
 *   7일 누적 = 그날과 앞 6일의 날짜별 간독성 약 수 합 ÷ 같은 7일의 날짜별 전체 병용약 수 합. 합이 0이면 null.
 * ICI는 평가할 약이라 세지 않는다 (comed_series에 들어 있지 않음).
 * @param {{ranges: number[][], category: string}[]} drugs  병용약 (수액 포함, 수액은 category 'fluid')
 */
export function dailyRatios(drugs, fromDay, toDay) {
  const days = [];
  for (let d = fromDay; d <= toDay; d++) {
    let den = 0, num = 0, unknown = 0;
    for (const drug of drugs) {
      if (!inRanges(drug.ranges, d)) continue;
      den++;
      if (drug.category === 'hepatotoxic') num++;
      else if (drug.category === 'unknown') unknown++;
    }
    days.push({ day: d, num, den, unknown, ratio: den > 0 ? num / den : null });
  }
  // 누적은 날짜별 num/den을 7일 합산 (범위 앞쪽은 계산 가능한 만큼만 앞 6일을 본다)
  const byDay = new Map(days.map((x) => [x.day, x]));
  for (const x of days) {
    let n = 0, dd = 0;
    for (let k = 0; k < 7; k++) {
      const y = byDay.get(x.day - k);
      if (y) { n += y.num; dd += y.den; }
    }
    x.cumRatio = dd > 0 ? n / dd : null;
  }
  return days;
}

/** 간독성 발생 전 7일 (onset-7 ~ onset-1)의 누적 비율. 평가에 쓰는 값. */
export function preOnsetRatio(drugs, onsetDay) {
  const from = onsetDay - 7, to = onsetDay - 1;
  let n = 0, d = 0;
  const unknownNames = new Set();
  for (let day = from; day <= to; day++) {
    for (const drug of drugs) {
      if (!inRanges(drug.ranges, day)) continue;
      d++;
      if (drug.category === 'hepatotoxic') n++;
      if (drug.category === 'unknown') unknownNames.add(drug.name);
    }
  }
  return { from, to, ratio: d > 0 ? n / d : null, unknownCount: unknownNames.size };
}

const CATEGORY_ORDER = { hepatotoxic: 0, unknown: 1, not: 2 };

function firstDay(ranges) {
  return Math.min(...ranges.map((r) => r[0]));
}

/** 약 이름이 길면 화면용으로 줄인다. 'a + b + c + d' -> 'a + b +2 more' */
export function shortDrugLabel(name) {
  const code = name.match(/^\[(.+?)\]\s*(\d+)\s*ingredients$/);
  if (code) return `${code[1]} (${code[2]} ingredients)`;
  const parts = name.split(' + ');
  if (parts.length <= 2) return name;
  return `${parts[0]} + ${parts[1]} +${parts.length - 2} more`;
}

/**
 * 화면에 그릴 모든 값을 만든다.
 * @param patient  patients.json의 환자 한 명
 * @param lookup   livertox.createLookup()의 결과
 * @param thresholdKey 'main' (A, B) | 'sensitivity' (A, B, C)
 */
export function buildTimeline(patient, lookup, thresholdKey = 'main', codeIngredients = new Map()) {
  const f = patient.fields;
  const s = patient.series;
  const toNum = (v) => (typeof v === 'number' ? v : null);

  const onsetDay = toNum(f.onset_day);
  const deathDay = toNum(f.death_day);
  const endDay = toNum(f.followup_end_day);

  const comed = s.comed.map((d) => {
    const c = classifyDrug(d.name, lookup, thresholdKey);
    // 병원 약품 코드 약은 성분표가 없다. 다른 환자 자료에서 추정한 성분이 있으면 참고용으로만 붙인다 (분류에는 쓰지 않음)
    const inf = d.name.startsWith('[') ? codeIngredients.get(d.name) : null;
    const inferred = inf ? { patients: inf.patients, declaredCount: inf.declaredCount, parts: inf.ingredients.map((ing) => ({ ingredient: ing, ...lookup(ing) })) } : null;
    return { name: d.name, label: shortDrugLabel(d.name), ranges: d.ranges, category: c.category, grade: c.grade, highDose: c.highDose, parts: c.parts, inferred };
  });
  comed.sort((a, b) => CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category] || firstDay(a.ranges) - firstDay(b.ranges));

  // 수액·전해질·영양제·비타민은 LiverTox를 조회하지 않고 한 줄로 묶는다
  const fluids = s.fluid.map((d) => ({ name: d.name, label: shortDrugLabel(d.name), ranges: d.ranges, category: 'fluid' }));

  const allForRatio = [...comed, ...fluids];
  const allDays = allForRatio.flatMap((d) => d.ranges.flat());
  const firstData = Math.min(0, ...allDays, ...s.alt.map((x) => x[0]));
  const labDays = [s.alt, s.ast, s.alp, s.tbil].flatMap((a) => a.map((p) => p[0]));
  const earliest = Math.min(0, ...labDays, ...s.ici.flatMap((t) => t.days), ...allDays);
  const startFloor = Math.floor((earliest - 5) / 10) * 10;
  const lastData = endDay ?? Math.max(0, ...allDays);
  const ratios = dailyRatios(allForRatio, firstData, lastData);

  const grades = gradeByDay(s, baselineFrom(f));

  return {
    id: patient.study_id,
    header: {
      age: f.age, sex: f.sex,
      targetIci: f.r1_ici_at_onset, cycleDays: f.r1_cycle_days,
      onsetDay, ctcaeOnset: f.ctcae_onset,
      endDay, endReason: f.followup_end_reason, deathDay
    },
    onsetDay, deathDay, endDay,
    grades,
    ici: s.ici,
    labs: { alt: s.alt, ast: s.ast, alp: s.alp, tbil: s.tbil },
    comed,
    fluids,
    ratios,
    preOnset: onsetDay != null ? preOnsetRatio(allForRatio, onsetDay) : null,
    pancreas: {
      lipase: s.lipase, amylase: s.amylase,
      pancreatitisDay: f.co_pancreatitis_day, cholangitisDay: f.co_cholangitis_day
    },
    // 그림의 시간축. 시작은 기록이 있는 가장 이른 날보다 조금 앞 (최대 90일 전), 끝은 추적 종료 직후.
    // fullMin은 90일보다 더 이른 기록까지 보는 경우의 시작
    domain: { min: Math.max(-90, startFloor), max: (endDay ?? lastData) + 5, fullMin: Math.min(startFloor, Math.max(-90, startFloor)) },
    counts: {
      hepatotoxic: comed.filter((d) => d.category === 'hepatotoxic').length,
      unknown: comed.filter((d) => d.category === 'unknown').length,
      not: comed.filter((d) => d.category === 'not').length,
      fluid: fluids.length
    }
  };
}
