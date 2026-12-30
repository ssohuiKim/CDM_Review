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

/**
 * 버전별 선택지. 문구는 논문(Danan & Teschke 2016, Table 2·3)의 행을 그대로 쓴다.
 * 논문에 없는 것: 1번 'Not applicable'(마스터 파일 규칙), 3번 'Not pregnant'(논문은 해당 없음을 표로 두지 않음).
 * 담즙정체·혼합형 1번의 '중단 후' 행은 논문 페이지에 일수가 빠져 있어, 간세포형 행과 같은 구조로 30일을 넣었다.
 */
export function optionsFor(versionId) {
  const v = VERSIONS[versionId];
  const hep = versionId === 'hepatocellular';
  return {
    '1': [
      opt('1_early', 2, hep ? '5–90 days (rechallenge: 1–15 days)' : '5–90 days (rechallenge: 1–90 days)'),
      opt('1_out', 1, hep ? '<5 or >90 days (rechallenge: >15 days)' : '<5 or >90 days (rechallenge: >90 days)'),
      opt('1_stop', 1, `Alternative, from cessation of the drug/herb: ≤${v.limitDays} days (except for slowly metabolized chemicals: >${v.limitDays} days)`),
      opt('1_na', 'NA', `Not applicable: onset more than ${v.limitDays} days after the end of the dosing cycle`)
    ],
    '2': hep
      ? [
          opt('2_h3', 3, 'Decrease ≥ 50% within 8 days'),
          opt('2_h2', 2, 'Decrease ≥ 50% within 30 days'),
          opt('2_h0', 0, 'No information or continued drug use'),
          opt('2_h0b', 0, 'Decrease ≥ 50% after the 30th day'),
          opt('2_hm2', -2, 'Decrease < 50% after the 30th day or recurrent increase')
        ]
      : [
          opt('2_c2', 2, 'Decrease ≥ 50% within 180 days'),
          opt('2_c1', 1, 'Decrease < 50% within 180 days'),
          opt('2_c0', 0, 'No information, persistence, increase, or continued drug/herb use')
        ],
    '3_alcohol': [opt('3_alc_1', 1, 'Alcohol use (current drinks/d: >2 for women, >3 for men)'), opt('3_alc_0', 0, 'Alcohol use (current drinks/d: ≤2 for women, ≤3 for men)')],
    '3_age': [opt('3_age_1', 1, 'Age ≥ 55 years'), opt('3_age_0', 0, 'Age < 55 years')],
    '3_pregnancy': [opt('3_preg_1', 1, 'Pregnancy'), opt('3_preg_0', 0, 'Not pregnant')],
    '4': [
      opt('4_0', 0, 'None or no information'),
      opt('4_inc', 0, 'Concomitant drug/herb with incompatible time to onset'),
      opt('4_m1', -1, 'Concomitant drug/herb with compatible or suggestive time to onset'),
      opt('4_m2', -2, 'Concomitant drug/herb known as hepatotoxin and with compatible or suggestive time to onset'),
      opt('4_m3', -3, 'Concomitant drug/herb with evidence for its role in this case (positive rechallenge or validated test)')
    ],
    '5': [
      opt('5_2', 2, 'All causes—groups I and II—reasonably ruled out'),
      opt('5_1', 1, 'The 7 causes of group I ruled out'),
      opt('5_0', 0, '6 or 5 causes of group I ruled out'),
      opt('5_m2', -2, 'Less than 5 causes of group I ruled out'),
      opt('5_m3', -3, 'Alternative cause highly probable')
    ],
    '6': [
      opt('6_2', 2, 'Reaction labelled in the product characteristics'),
      opt('6_1', 1, 'Reaction published but unlabelled'),
      opt('6_0', 0, 'Reaction unknown')
    ],
    '7': (() => {
      const t = v.test, n = v.redoseLimit;
      return [
        opt('7_3', 3, `Doubling of ${t} with the drug/herb alone, provided ${t} below ${n}N before reexposure`),
        opt('7_1', 1, `Doubling of ${t} with the drug(s)/herb(s) already given at the time of first reaction`),
        opt('7_m2', -2, `Increase of ${t} but less than N in the same conditions as for the first administration`),
        opt('7_0', 0, 'Other situations')
      ];
    })()
  };
}

/** 문항 카드 순서와 질문. 제목은 논문 표의 문항 제목이다. item 3은 세 요인의 합이고 임신은 담즙정체·혼합형 버전에만 있다. */
export function itemsFor(versionId) {
  const hep = versionId === 'hepatocellular';
  const test = hep ? 'ALT' : 'ALP';
  return [
    { id: '1', title: 'Time to onset from the beginning of the drug/herb' },
    { id: '2', title: `Course of ${test} after cessation of the drug/herb`, sub: `Percentage difference between ${test} peak and N` },
    { id: '3', title: 'Risk factors', parts: hep ? ['3_alcohol', '3_age'] : ['3_alcohol', '3_age', '3_pregnancy'] },
    { id: '4', title: hep ? 'Concomitant drug(s)/herb(s)' : 'Concomitant use of drug(s)/herb(s)' },
    { id: '5', title: 'Search for alternative causes' },
    { id: '6', title: 'Previous hepatotoxicity of the drug/herb' },
    { id: '7', title: 'Response to unintentional reexposure' }
  ];
}

/** 5번 항목의 원인 12가지 (1군 7가지, 2군 5가지). 이름은 논문 표 그대로. tests/dx는 화면에 보여 줄 마스터 파일 열. */
export const CAUSES = [
  { id: 'hav', group: 'I', label: 'HAV: Anti-HAV-IgM', tests: ['r5_hav_igm', 'r5_anti_hav'], dx: [] },
  { id: 'hbv', group: 'I', label: 'HBV: HBsAg, anti-HBc-IgM, HBV-DNA', tests: ['r5_hbsag', 'r5_anti_hbc', 'r5_hbv_dna'], dx: ['r5_viral_hepatitis_day'] },
  { id: 'hcv', group: 'I', label: 'HCV: Anti-HCV, HCV-RNA', tests: ['r5_anti_hcv', 'r5_hcv_rna'], dx: [] },
  { id: 'hev', group: 'I', label: 'HEV: Anti-HEV-IgM, anti-HEV-IgG, HEV-RNA', tests: ['r5_hev'], dx: [] },
  { id: 'imaging', group: 'I', label: 'Hepatobiliary sonography/colour Doppler sonography of liver vessels/endosonography/CT/MRC', tests: ['r5_liver_imaging'], dx: ['r5_biliary_day'], needsChart: true },
  { id: 'alcohol', group: 'I', label: 'Alcoholism (AST/ALT ≥ 2)', tests: [], dx: ['r5_alcoholic_liver_day'], ratio: true },
  { id: 'cardio', group: 'I', label: 'Acute recent hypotension history (particularly if underlying heart disease)', tests: [], dx: ['r5_hypotension_day', 'r5_heart_disease_day'] },
  { id: 'disease', group: 'II', label: 'Complications of underlying disease(s) such as sepsis, metastatic malignancy, autoimmune hepatitis, chronic hepatitis B or C, primary biliary cholangitis or sclerosing cholangitis, genetic liver diseases', tests: [], dx: ['r5_sepsis_day', 'r5_liver_metastasis_day', 'r5_liver_cancer_day', 'r5_autoimmune_hepatitis_day', 'r5_other_liver_day'] },
  { id: 'cmv', group: 'II', lead: 'Infection suggested by PCR and titer change for', label: 'CMV (anti-CMV-IgM, anti-CMV-IgG)', tests: ['r5_cmv'], dx: [] },
  { id: 'ebv', group: 'II', label: 'EBV (anti-EBV-IgM, anti-EBV-IgG)', tests: ['r5_ebv'], dx: [] },
  { id: 'hsv', group: 'II', label: 'HSV (anti-HSV-IgM, anti-HSV-IgG)', tests: ['r5_hsv'], dx: ['r5_herpes_virus_day'] },
  { id: 'vzv', group: 'II', label: 'VZV (anti-VZV-IgM, anti-VZV-IgG)', tests: ['r5_vzv'], dx: [] }
];

// 논문 표는 원인마다 "Tick if negative / Tick if not done" 둘뿐이다. 아래 둘(not_ruled_out, suspected)은 이 도구가 더한 것.
export const JUDGEMENTS = [
  { id: 'ruled_out', label: 'Negative (ruled out)' },
  { id: 'not_ruled_out', label: 'Not ruled out' },
  { id: 'suspected', label: 'Suspected (positive result or diagnosis)' },
  { id: 'no_data', label: 'Not done / no data' }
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
