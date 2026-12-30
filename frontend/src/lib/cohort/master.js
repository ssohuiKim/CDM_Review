// RUCAM 마스터 파일(환자 1명 = 1행)을 환자 객체로 바꾼다. 브라우저 안에서만 실행된다.
//
// 환자 1명당 구조:
//   { study_id, fields: {열 이름: 값 (숫자처럼 보이면 숫자)}, series: {파싱한 시계열} }
// 시계열 문자열 형식은 마스터 파일 '설명' 시트 참고.
//   검사   '92=6.6;93=5.9'            -> [[92, 6.6], [93, 5.9]]
//   ICI    'Nivolumab:0,14|Ipi:0'    -> [{name, days}]
//   약     'furosemide:3~5,10|...'   -> [{name, ranges: [[3,5],[10,10]]}]
//   진단   'VZV:-476,-434|...'       -> [{name, days}]
// "자료없음", "해당없음" 같은 값은 문자열 그대로 둔다 (음성이 아니라 기록 없음을 뜻하므로 구분해야 함).

const LAB_SERIES = ['alt', 'ast', 'alp', 'tbil', 'dbil', 'ggt', 'lipase', 'amylase', 'inr'];
const SERIES_COLS = new Set([...LAB_SERIES.map((k) => `${k}_series`), 'ici_series', 'comed_series', 'fluid_series', 'dx_series']);
const REQUIRED = ['study_id', 'onset_day', 'ici_series', 'alt_series', 'comed_series'];
const NUM_RE = /^-?\d+(\.\d+)?$/;

/** 이 시트가 RUCAM 마스터 파일 형식인가 (헤더에 필수 열이 모두 있는가) */
export function isMasterRows(rows) {
  const header = new Set((rows[0] || []).map((h) => (h ?? '').toString().trim()));
  return REQUIRED.every((c) => header.has(c));
}

function num(s) {
  return typeof s === 'string' && NUM_RE.test(s.trim()) ? Number(s) : s;
}

function parseLab(s) {
  const out = [];
  if (!s || !s.includes('=')) return out;
  for (const part of s.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const d = Number.parseInt(part.slice(0, i), 10);
    const v = Number.parseFloat(part.slice(i + 1));
    if (Number.isFinite(d) && Number.isFinite(v)) out.push([d, v]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

const parseDays = (s) => (s.match(/-?\d+/g) || []).map(Number);

function splitNamed(s) {
  const out = [];
  if (!s || !s.includes(':')) return out;
  for (const part of s.split('|')) {
    const i = part.lastIndexOf(':');
    if (i < 0) continue;
    out.push([part.slice(0, i).trim(), part.slice(i + 1)]);
  }
  return out;
}

const parseNamedDays = (s) => splitNamed(s).map(([name, days]) => ({ name, days: parseDays(days) }));

function parseRanges(s) {
  return splitNamed(s).map(([name, spans]) => {
    const ranges = [];
    for (let tok of spans.split(',')) {
      tok = tok.trim();
      if (tok.includes('~')) {
        const [a, b] = tok.split('~');
        ranges.push([Number.parseInt(a, 10), Number.parseInt(b, 10)]);
      } else if (/^-?\d+$/.test(tok)) {
        ranges.push([Number(tok), Number(tok)]);
      }
    }
    return { name, ranges };
  });
}

/**
 * @param {(string|null)[][]} rows  첫 행이 헤더인 시트
 * @returns {{study_id: string, fields: object, series: object}[]}
 */
export function parseMaster(rows) {
  if (!isMasterRows(rows)) throw new Error('This is not a RUCAM master file (columns such as study_id, onset_day and ici_series are required).');
  const header = rows[0].map((h) => (h ?? '').toString().trim());
  const patients = [];
  for (const row of rows.slice(1)) {
    const f = {};
    header.forEach((name, i) => { if (name) f[name] = row[i] ?? null; });
    if (!f.study_id) continue;
    const series = {};
    for (const k of LAB_SERIES) series[k] = parseLab(f[`${k}_series`]);
    series.ici = parseNamedDays(f.ici_series);
    series.comed = parseRanges(f.comed_series);
    series.fluid = parseRanges(f.fluid_series);
    series.dx = parseNamedDays(f.dx_series);
    const fields = {};
    for (const [k, v] of Object.entries(f)) if (!SERIES_COLS.has(k)) fields[k] = num(v);
    patients.push({ study_id: f.study_id, fields, series });
  }
  patients.sort((a, b) => (a.study_id < b.study_id ? -1 : a.study_id > b.study_id ? 1 : 0));
  return patients;
}
