// 마스터 파일로 미리 채울 수 있는 항목의 점수와 근거. 규칙은 '미리 채울 값' 시트를 따른다.
// 점수까지 채우는 항목: 1번(시간), 2번(중단 후 경과), 3번 중 나이·임신, 6번, 7번 중 재투여가 없는 경우, 4번 중 병용약이 없는 경우.
// 근거만 보여 주고 평가자가 정하는 항목: 3번 중 음주, 4번 병용약, 5번 대체 원인.
import { VERSIONS, versionForInjury, optionsFor } from './criteria.js';
import { show } from './evidence.js';
import { maskingUse, dechallengeWindow } from './steroids.js';

const num = (v) => typeof v === 'number';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/**
 * @param {{comed?: object[]}} [ctx] 병용약 목록(ranges 포함). 2번에서 스테로이드·UDCA 사용을 찾는 데 쓴다.
 * @returns {Record<string, {optionId: string|null, basis: string[], alerts: string[]}>}
 *   optionId가 null이면 미리 채우지 않는다. basis는 근거, alerts는 평가자가 확인할 점.
 */
export function prefill(fields, versionId, ctx = {}) {
  const v = VERSIONS[versionId];
  const matches = versionForInjury(fields.injury_type) === versionId; // 2번과 7번은 이 환자의 유형과 같은 버전에서만 채울 수 있다
  const f = fields;
  const out = {};

  // ---- 1. 발병까지의 시간 ----
  {
    const onset = f.onset_day, cycleEnd = f.r1_cycle_end_day, lim = v.limitDays;
    const window = onset <= cycleEnd ? 'IN_CYCLE' : onset <= cycleEnd + lim ? 'WITHIN_LIMIT' : 'BEYOND_LIMIT';
    const fromFirst = f.r1_days_from_first_dose;
    let optionId;
    if (window === 'IN_CYCLE') optionId = fromFirst >= 5 && fromFirst <= 90 ? '1_early' : '1_out';
    else if (window === 'WITHIN_LIMIT') optionId = '1_stop';
    else optionId = '1_na';
    out['1'] = {
      optionId,
      basis: [
        `Onset on day ${onset}, ${plural(fromFirst, 'day')} after the first dose`,
        `Last ICI dose before onset: ${f.r1_ici_at_onset}, ${plural(f.r1_days_from_last_dose, 'day')} before onset`,
        `Dosing cycle ${f.r1_cycle_days} days (${f.r1_cycle_basis === 'INTERVAL' ? "the patient's own dosing interval" : 'standard cycle length'}); it ends on day ${cycleEnd}`,
        window === 'IN_CYCLE' ? 'Onset during the dosing cycle'
          : window === 'WITHIN_LIMIT' ? `Onset after the cycle ended, within the ${lim}-day limit (day ${cycleEnd + lim})`
          : `Onset after the ${lim}-day limit (day ${cycleEnd + lim})`
      ],
      alerts: window === 'BEYOND_LIMIT' ? ['RUCAM is not applicable. The other items are still scored.'] : []
    };
  }

  // ---- 2. 중단 후 경과 ----
  {
    const days = f.r2_days_to_fall50;
    const basis = [
      `Test used: ${f.r2_test}. Peak on day ${f.r2_peak_day} (${f.r2_peak_xuln} × ULN)`,
      num(f.r2_fall50_day) ? `Fell by 50% on day ${f.r2_fall50_day} (${plural(days, 'day')} after the peak)` : `Fall by 50%: ${show(days)}`,
      `Largest fall after the peak: ${show(f.r2_fall_pct_8d)}% within 8 days, ${show(f.r2_fall_pct_30d)}% within 30 days, ${show(f.r2_fall_pct_180d)}% within 180 days`
    ];
    const alerts = [];
    if (num(f.r2_next_dose_day)) alerts.push(`ICI was given again on day ${f.r2_next_dose_day}. Decide whether the drug counts as continued (0 points).`);
    let optionId = null;
    if (!matches) {
      alerts.push(`Not filled automatically: the data were prepared with ${f.r2_test} for this ${f.injury_type.toLowerCase()} injury, but this version scores ${v.test}.`);
    } else if (versionId === 'hepatocellular') {
      if (num(days)) optionId = days <= 8 ? '2_h3' : days <= 30 ? '2_h2' : '2_h0b';
      else if (days === '자료없음') optionId = '2_h0';
      else alerts.push('ALT never fell by 50%. Check whether a test 30 days later exists (0 points) and whether ALT rose again (−2 points).');
    } else {
      if (num(days) && days <= 180) optionId = '2_c2';
      else if (num(f.r2_fall_pct_180d) && f.r2_fall_pct_180d > 0) optionId = '2_c1';
      else optionId = '2_c0';
      if (matches) alerts.push('Check whether the level stayed the same or rose, and whether the drug was given again.');
    }
    // 논문 5.3.2: 수치가 떨어진 기간에 스테로이드나 UDCA를 썼다면 자연 경과를 알 수 없어 0점만 줄 수 있다.
    const win = typeof f.r2_peak_day === 'number' ? dechallengeWindow(f, v.test === 'ALT' ? 30 : 180) : null;
    const masking = matches && win ? maskingUse(ctx.comed, win.from, win.to) : [];
    if (masking.length) {
      const list = masking.map((m) => `${m.label} (days ${m.first} to ${m.last})`).join(', ');
      basis.push(`Steroid or UDCA between the peak (day ${win.from}) and day ${win.to}: ${list}`);
      if (optionId) basis.push(`The enzyme fall alone would give: ${optionsFor(versionId)['2'].find((o) => o.id === optionId)?.label}`);
      optionId = versionId === 'hepatocellular' ? '2_h0' : '2_c0';
      alerts.push('Steroid or UDCA was given while the level fell. The RUCAM scoring system allows only 0 points here ("No information"), so 0 was filled. The route (oral, inhaled, topical) is not in the data. If it was not systemic, you can change the answer and give the reason.');
    }
    out['2'] = { optionId, basis, alerts };
  }

  // ---- 3. 위험 요인 ----
  out['3_age'] = { optionId: f.r3_age_ge_55 === 'Y' ? '3_age_1' : f.r3_age_ge_55 === 'N' ? '3_age_0' : null, basis: [`Age ${f.age} at the first ICI dose`], alerts: [] };
  out['3_alcohol'] = {
    optionId: f.r3_alcohol === 'N' ? '3_alc_0' : null,
    basis: [
      f.r3_alcohol === 'N' ? 'Recorded as not drinking' : f.r3_alcohol === 'Y' ? 'Recorded as drinking' : 'No alcohol record',
      ...(num(f.r3_alcohol_bottles) ? [`${f.r3_alcohol_bottles} bottle(s) per occasion`] : [])
    ],
    alerts: f.r3_alcohol === 'N' ? [] : ['Drinks per day are not in the data, so this cannot be calculated. Check the chart.']
  };
  out['3_pregnancy'] = { optionId: '3_preg_0', basis: ['No pregnancy diagnosis code in any patient'], alerts: [] };

  // ---- 4. 병용약 ----
  out['4'] = {
    optionId: f.r4_n_comed === 0 ? '4_0' : null,
    basis: [`${plural(f.r4_n_comed, 'drug')} in the 90 days before onset (plus ${f.r4_n_fluid} fluid/nutrition products, not looked up)`],
    alerts: f.r4_n_comed === 0 ? [] : ['Open the co-medication list (grades and dates of use), then choose the row that fits. Nothing is filled automatically.']
  };

  // ---- 5. 대체 원인 (미리 채우지 않는다. 기록 없음은 배제가 아니다) ----
  out['5'] = { optionId: null, basis: ['Judge each cause below. "No data" is not the same as ruled out.'], alerts: [] };

  // ---- 6. 알려진 간독성 ----
  out['6'] = {
    optionId: '6_2',
    basis: [`${f.r1_ici_at_onset}: immune-mediated hepatitis is in the product label of all five ICIs (atezolizumab, durvalumab, ipilimumab, nivolumab, pembrolizumab)`],
    alerts: ['Confirm which version of the label you used.']
  };

  // ---- 7. 재투여 ----
  {
    const basis = [];
    const alerts = [];
    let optionId = null;
    if (f.r7_redose_day === '해당없음') {
      optionId = '7_0';
      basis.push('No ICI re-exposure after onset');
    } else {
      basis.push(`Re-exposure on day ${f.r7_redose_day}`, `Level before: ${show(f.r7_before_xuln)} × ULN. Level after (30 days): ${show(f.r7_after_xuln)} × ULN. Ratio: ${show(f.r7_ratio)}`);
      if (!matches) alerts.push(`Not filled automatically: these values were measured with ${f.r2_test}.`);
      else if (num(f.r7_ratio) && f.r7_ratio >= 2 && num(f.r7_before_xuln) && f.r7_before_xuln < v.redoseLimit) {
        alerts.push(`Candidate for +3: the level doubled and was below ${v.redoseLimit} × ULN before re-exposure. Check whether the same co-medications were given (+3 or +1).`);
      } else alerts.push('Decide from the values above.');
    }
    out['7'] = { optionId, basis, alerts };
  }

  return out;
}
