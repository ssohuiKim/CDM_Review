// updated RUCAM (Danan G, Teschke R. Int J Mol Sci 2016;17:14)의 문항과 점수.
// 출처: 마스터 파일의 '채점 기준' 시트. 화면에 보이는 문구는 영어, 주석은 한국어.

/** 두 가지 버전. 손상 유형(R값)으로 어느 쪽을 쓰는지 정한다. */
export const VERSIONS = {
  hepatocellular: {
    id: 'hepatocellular', tab: 'Hepatocellular', heading: 'Hepatocellular injury', rule: 'R ≥ 5',
    limitDays: 15, test: 'ALT', redoseLimit: 5
  },
  cholestatic: {
    id: 'cholestatic', tab: 'Cholestatic / mixed', heading: 'Cholestatic or mixed injury', rule: 'R < 5',
    limitDays: 30, test: 'ALP', redoseLimit: 2
  }
};
export const VERSION_IDS = ['hepatocellular', 'cholestatic'];

/** 마스터 파일의 injury_type -> 버전. 혼합형은 담즙정체형과 같은 배점을 쓴다. */
export const versionForInjury = (injuryType) => (injuryType === 'HEPATOCELLULAR' ? 'hepatocellular' : 'cholestatic');

/** R = (ALT ÷ 상한) ÷ (ALP ÷ 상한). 5 이상 간세포형, 2 이하 담즙정체형, 그 사이 혼합형. */
export function injuryFromR(r) {
  if (typeof r !== 'number' || !(r >= 0)) return null;
  return r >= 5 ? 'HEPATOCELLULAR' : r > 2 ? 'MIXED' : 'CHOLESTATIC';
}

export const INJURY_LABEL = { HEPATOCELLULAR: 'Hepatocellular', MIXED: 'Mixed', CHOLESTATIC: 'Cholestatic' };

/** 합계 -> 판정 (0 이하 배제, 1~2 가능성 낮음, 3~5 가능, 6~8 가능성 높음, 9 이상 매우 높음) */
export function categoryOf(total) {
  if (total === 'NA') return 'Not applicable';
  if (typeof total !== 'number') return null;
  if (total <= 0) return 'Excluded';
  if (total <= 2) return 'Unlikely';
  if (total <= 5) return 'Possible';
  if (total <= 8) return 'Probable';
  return 'Highly probable';
}

const opt = (id, score, label) => ({ id, score, label });

/** 버전별 선택지. 화면의 질문 카드는 이 목록으로 그린다. */
export function optionsFor(versionId) {
  const v = VERSIONS[versionId];
  const hep = versionId === 'hepatocellular';
  return {
    '1': [
      opt('1_early', 2, '5 to 90 days from the start of the drug'),
      opt('1_out', 1, 'Less than 5 days or more than 90 days from the start of the drug'),
      opt('1_stop', 1, `Onset after stopping: within ${v.limitDays} days of the end of the dosing cycle`),
      opt('1_na', 'NA', `Onset more than ${v.limitDays} days after the end of the dosing cycle: RUCAM is not applicable`)
    ],
    '2': hep
      ? [
          opt('2_h3', 3, 'ALT fell by at least 50% of the difference between its peak and the upper limit of normal within 8 days'),
          opt('2_h2', 2, '…within 30 days'),
          opt('2_h0', 0, 'No information, the drug was continued, or the 50% fall took more than 30 days'),
          opt('2_hm2', -2, 'ALT fell by less than 50% after 30 days, or it rose again')
        ]
      : [
          opt('2_c2', 2, 'ALP (or bilirubin) fell by at least 50% of the difference between its peak and the upper limit within 180 days'),
          opt('2_c1', 1, 'ALP fell by less than 50% within 180 days'),
          opt('2_c0', 0, 'No information, persistence, increase, or the drug was continued')
        ],
    '3_alcohol': [opt('3_alc_1', 1, 'Yes: more than 2 drinks/day (women) or 3 drinks/day (men)'), opt('3_alc_0', 0, 'No')],
    '3_age': [opt('3_age_1', 1, 'Age 55 years or older'), opt('3_age_0', 0, 'Younger than 55 years')],
    '3_pregnancy': [opt('3_preg_1', 1, 'Pregnancy'), opt('3_preg_0', 0, 'Not pregnant')],
    '4': [
      opt('4_0', 0, 'No co-medication, or no information'),
      opt('4_m1', -1, 'Co-medication with a compatible time to onset'),
      opt('4_m2', -2, 'Co-medication with known hepatotoxicity and a compatible time to onset'),
      opt('4_m3', -3, 'Co-medication with evidence for its role (positive re-exposure or a validated test)')
    ],
    '5': [
      opt('5_2', 2, 'Groups I and II: all causes ruled out'),
      opt('5_1', 1, 'Group I: all 7 causes ruled out'),
      opt('5_0', 0, 'Group I: 5 or 6 causes ruled out'),
      opt('5_m2', -2, 'Group I: fewer than 5 causes ruled out'),
      opt('5_m3', -3, 'An alternative cause is highly probable')
    ],
    '6': [
      opt('6_2', 2, 'Hepatotoxicity is listed in the product label'),
      opt('6_1', 1, 'Published in the literature only (not in the label)'),
      opt('6_0', 0, 'Not known')
    ],
    '7': hep
      ? [
          opt('7_3', 3, `ALT doubled with this drug alone (ALT before re-exposure below ${v.redoseLimit} × ULN)`),
          opt('7_1', 1, 'ALT doubled with the same co-medication given as at the first reaction'),
          opt('7_m2', -2, 'ALT rose but stayed within the normal range'),
          opt('7_0', 0, 'No re-exposure, or none of the above')
        ]
      : [
          opt('7_3', 3, `ALP doubled with this drug alone (ALP before re-exposure below ${v.redoseLimit} × ULN)`),
          opt('7_1', 1, 'ALP doubled with the same co-medication given as at the first reaction'),
          opt('7_m2', -2, 'ALP rose but stayed within the normal range'),
          opt('7_0', 0, 'No re-exposure, or none of the above')
        ]
  };
}

/** 문항 카드 순서와 제목. item 3은 세 요인의 합이고 임신은 담즙정체·혼합형 버전에만 있다. */
export function itemsFor(versionId) {
  const hep = versionId === 'hepatocellular';
  return [
    { id: '1', title: 'Time to onset' },
    { id: '2', title: hep ? 'Course of ALT after stopping the drug' : 'Course of ALP after stopping the drug' },
    { id: '3', title: 'Risk factors', parts: hep ? ['3_alcohol', '3_age'] : ['3_alcohol', '3_age', '3_pregnancy'] },
    { id: '4', title: 'Concomitant drugs' },
    { id: '5', title: 'Search for alternative causes' },
    { id: '6', title: 'Previous hepatotoxicity of the drug' },
    { id: '7', title: 'Response to re-exposure' }
  ];
}

/** 5번 항목의 원인 12가지 (1군 7가지, 2군 5가지). evidence는 화면에 보여 줄 마스터 파일 열. */
export const CAUSES = [
  { id: 'hav', group: 'I', label: 'Hepatitis A (HAV)', tests: ['r5_hav_igm', 'r5_anti_hav'], dx: [] },
  { id: 'hbv', group: 'I', label: 'Hepatitis B (HBV)', tests: ['r5_hbsag', 'r5_anti_hbc', 'r5_hbv_dna'], dx: ['r5_viral_hepatitis_day'] },
  { id: 'hcv', group: 'I', label: 'Hepatitis C (HCV)', tests: ['r5_anti_hcv', 'r5_hcv_rna'], dx: [] },
  { id: 'hev', group: 'I', label: 'Hepatitis E (HEV)', tests: ['r5_hev'], dx: [] },
  { id: 'imaging', group: 'I', label: 'Hepatobiliary imaging (ultrasound, CT, MRC)', tests: ['r5_liver_imaging'], dx: ['r5_biliary_day'], needsChart: true },
  { id: 'alcohol', group: 'I', label: 'Alcoholic hepatitis (AST/ALT ≥ 2)', tests: [], dx: ['r5_alcoholic_liver_day'], ratio: true },
  { id: 'cardio', group: 'I', label: 'Recent hypotension, shock, or heart disease', tests: [], dx: ['r5_hypotension_day', 'r5_heart_disease_day'] },
  { id: 'disease', group: 'II', label: 'Complications of underlying disease (sepsis, liver metastasis, autoimmune hepatitis, …)', tests: [], dx: ['r5_sepsis_day', 'r5_liver_metastasis_day', 'r5_liver_cancer_day', 'r5_autoimmune_hepatitis_day', 'r5_other_liver_day'] },
  { id: 'cmv', group: 'II', label: 'Cytomegalovirus (CMV)', tests: ['r5_cmv'], dx: [] },
  { id: 'ebv', group: 'II', label: 'Epstein-Barr virus (EBV)', tests: ['r5_ebv'], dx: [] },
  { id: 'hsv', group: 'II', label: 'Herpes simplex virus (HSV)', tests: ['r5_hsv'], dx: ['r5_herpes_virus_day'] },
  { id: 'vzv', group: 'II', label: 'Varicella zoster virus (VZV)', tests: ['r5_vzv'], dx: [] }
];

export const JUDGEMENTS = [
  { id: 'ruled_out', label: 'Ruled out' },
  { id: 'not_ruled_out', label: 'Not ruled out' },
  { id: 'suspected', label: 'Suspected' },
  { id: 'no_data', label: 'No data' }
];

/** 5번 항목: 원인 판단으로부터 점수를 "제안"한다 (자동으로 채우지는 않는다). */
export function suggestAlternativeCauses(judgements) {
  const ruled = (group) => CAUSES.filter((c) => c.group === group && judgements[c.id] === 'ruled_out').length;
  const g1 = ruled('I'), g2 = ruled('II');
  const n1 = CAUSES.filter((c) => c.group === 'I').length, n2 = CAUSES.filter((c) => c.group === 'II').length;
  const suspected = CAUSES.some((c) => judgements[c.id] === 'suspected');
  let optionId;
  if (g1 === n1 && g2 === n2) optionId = '5_2';
  else if (g1 === n1) optionId = '5_1';
  else if (g1 >= 5) optionId = '5_0';
  else optionId = '5_m2';
  return { optionId, g1, g2, n1, n2, suspected };
}
