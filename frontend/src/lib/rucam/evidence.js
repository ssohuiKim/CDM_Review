// 평가자가 근거를 볼 수 있게 마스터 파일의 검사, 진단, 음주 기록을 읽기 쉬운 형태로 바꾼다.
// 마스터 파일은 빈칸 대신 '자료없음', '해당없음', '진단없음', '감소없음'을 쓴다. 이 값들은 음성이나 배제가 아니라
// "기록이 없음"이라는 뜻이므로, 화면에는 영어로 풀어 쓰고 음성과 구분한다.

const SENTINEL = { '자료없음': 'No data', '해당없음': 'Not applicable', '진단없음': 'No diagnosis record', '감소없음': 'No decrease' };

/** 화면에 보일 값 (마스터 파일의 한국어 표식을 영어로) */
export const show = (v) => (typeof v === 'string' && v in SENTINEL ? SENTINEL[v] : v);
export const isNoData = (v) => v == null || v === '자료없음' || v === '진단없음' || v === '해당없음';

// 검사 결과 원문에 섞여 있는 한국어 표현 (예: 'Positive(60.0 이상)'). 화면은 영어만 쓰므로 바꿔 준다.
const PHRASES = [[/이상/g, 'or above'], [/이하/g, 'or below'], [/미만/g, 'below'], [/양성/g, 'positive'], [/음성/g, 'negative']];
export const englishify = (t) => PHRASES.reduce((x, [re, en]) => x.replace(re, ` ${en}`).replace(/\s+/g, ' ').replace(/\( /g, '('), t).trim();

/** '92=Negative(0.1);93=...' -> [{day, text}] */
export function parseTests(str) {
  if (typeof str !== 'string' || !str.includes('=')) return [];
  const out = [];
  for (const part of str.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const day = Number.parseInt(part.slice(0, i), 10);
    if (Number.isFinite(day)) out.push({ day, text: englishify(part.slice(i + 1).trim()) });
  }
  return out;
}

/** 발생일에 가장 가까운 날의 결과들 (같은 날 여러 검사면 모두) */
export function nearestToOnset(entries, onset) {
  if (!entries.length) return null;
  const best = entries.reduce((b, e) => (Math.abs(e.day - onset) < Math.abs(b.day - onset) ? e : b));
  return { day: best.day, delta: best.day - onset, texts: entries.filter((e) => e.day === best.day).map((e) => e.text) };
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** 발생일 기준으로 며칠 전/후인지 */
export function relativeToOnset(delta) {
  if (delta === 0) return 'on the onset day';
  return delta < 0 ? `${plural(-delta, 'day')} before onset` : `${plural(delta, 'day')} after onset`;
}

export const VIRUS_TESTS = [
  ['HAV IgM', 'r5_hav_igm'], ['Anti-HAV IgG', 'r5_anti_hav'], ['HBsAg', 'r5_hbsag'], ['Anti-HBc', 'r5_anti_hbc'],
  ['Anti-HBs', 'r5_anti_hbs'], ['HBeAg', 'r5_hbeag'], ['Anti-HBe', 'r5_anti_hbe'], ['HBV DNA', 'r5_hbv_dna'],
  ['Anti-HCV', 'r5_anti_hcv'], ['HCV RNA', 'r5_hcv_rna'], ['HEV', 'r5_hev'], ['CMV', 'r5_cmv'],
  ['EBV', 'r5_ebv'], ['HSV', 'r5_hsv'], ['VZV', 'r5_vzv']
];

export const DIAGNOSES = [
  ['Viral hepatitis', 'r5_viral_hepatitis_day'], ['Herpes viruses (CMV, EBV, HSV, VZV)', 'r5_herpes_virus_day'],
  ['Biliary disease', 'r5_biliary_day'], ['Alcoholic liver disease', 'r5_alcoholic_liver_day'],
  ['Hypotension or shock', 'r5_hypotension_day'], ['Heart disease', 'r5_heart_disease_day'], ['Sepsis', 'r5_sepsis_day'],
  ['Liver metastasis', 'r5_liver_metastasis_day'], ['Liver cancer', 'r5_liver_cancer_day'], ['Bone metastasis', 'r5_bone_metastasis_day'],
  ['Autoimmune hepatitis', 'r5_autoimmune_hepatitis_day'], ['Other liver disease', 'r5_other_liver_day']
];

/** 검사 하나의 한 줄 요약. recorded=false면 기록이 없다는 뜻이다. */
export function testSummary(fields, key, onset) {
  const near = nearestToOnset(parseTests(fields[key]), onset);
  if (!near) return { recorded: false, text: 'No test record' };
  return { recorded: true, text: `${near.texts.join('; ')}, ${relativeToOnset(near.delta)}` };
}

/** 진단 하나의 한 줄 요약 (값은 발생일까지 가장 최근 진단일) */
export function diagnosisSummary(fields, key, onset) {
  const v = fields[key];
  if (typeof v !== 'number') return { recorded: false, text: v === '자료없음' ? 'Not in the received data' : 'No diagnosis record' };
  return { recorded: true, text: `Diagnosed ${relativeToOnset(v - onset)}` };
}

/** 음주 기록 한 줄 요약 */
export function alcoholSummary(fields, onset) {
  const a = fields.r3_alcohol;
  const when = typeof fields.r3_alcohol_day === 'number' ? ` (asked ${relativeToOnset(fields.r3_alcohol_day - onset)})` : '';
  const bottles = typeof fields.r3_alcohol_bottles === 'number' ? `, ${fields.r3_alcohol_bottles} bottle${fields.r3_alcohol_bottles === 1 ? '' : 's'} per occasion` : '';
  if (a === 'N') return { recorded: true, text: `Does not drink${when}` };
  if (a === 'Y') return { recorded: true, text: `Drinks alcohol${bottles}${when}` };
  return { recorded: false, text: 'No data' };
}

/** 마스터 파일 필드 전체에서 표 두 개에 쓸 행을 만든다 */
export function evidenceTables(fields) {
  const onset = fields.onset_day;
  return {
    tests: [
      { label: 'Alcohol', ...alcoholSummary(fields, onset) },
      ...VIRUS_TESTS.map(([label, key]) => ({ label, ...testSummary(fields, key, onset) }))
    ],
    diagnoses: [
      ...DIAGNOSES.map(([label, key]) => ({ label, ...diagnosisSummary(fields, key, onset) })),
      { label: 'Hepatobiliary imaging', recorded: false, text: 'Not in the received data' }
    ]
  };
}

/** 5번 항목의 원인 하나에 대해 보여 줄 근거 줄들과, 기록이 하나라도 있는지 */
export function causeEvidence(cause, fields) {
  const onset = fields.onset_day;
  const lines = [];
  let anyData = false;
  const label = (key) => [...VIRUS_TESTS, ...DIAGNOSES].find(([, k]) => k === key)?.[0] ?? key;
  for (const key of cause.tests) {
    if (key === 'r5_liver_imaging') { lines.push({ label: 'Imaging', recorded: false, text: 'Not in the received data. Check the chart.' }); continue; }
    const t = testSummary(fields, key, onset);
    lines.push({ label: label(key), ...t });
    anyData ||= t.recorded;
  }
  for (const key of cause.dx) {
    const d = diagnosisSummary(fields, key, onset);
    lines.push({ label: label(key), ...d });
    anyData ||= d.recorded;
  }
  if (cause.ratio) {
    const r = fields.r5_ast_alt_ratio;
    if (typeof r === 'number') { lines.push({ label: 'AST/ALT at onset', recorded: true, text: r.toFixed(2) }); anyData = true; }
  }
  return { lines, anyData };
}
