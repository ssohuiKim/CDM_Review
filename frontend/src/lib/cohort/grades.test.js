// 마스터 파일의 CTCAE 등급 열과 RUCAM 충족일 열을 화면 값으로 바꾸는 부분을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readXlsx } from './xlsx.js';
import { parseMaster, isMasterRows } from './master.js';
import { createLookup } from './livertox.js';
import { buildTimeline } from './timeline.js';

const lookup = createLookup(JSON.parse(fs.readFileSync(new URL('../../../static/livertox_grades.json', import.meta.url), 'utf8')));
const patient = (fields) => ({
  study_id: 'T1',
  fields: { onset_day: 10, followup_end_day: 40, base_alt_xuln: 0.5, base_alp_xuln: 0.5, ...fields },
  series: { alt: [[0, 0.5], [10, 6], [20, 4], [30, 0.8]], ast: [], alp: [[20, 1.5]], tbil: [[35, 0.5]], ici: [], comed: [], fluid: [], dx: [], lipase: [], amylase: [] }
});

test('등급 열: 값 종류별 해석, 파일 값을 우선', () => {
  const t = buildTimeline(patient({
    'ctcae_v6_max grade_(day=grade)': '10=3/20=판정불가(기저치 결측, CTCAE v6.0 pp.162–164)/30=등급없음(grade 1 미충족)/35=최소 Grade 3 (AST 기저치>5×ULN, Grade 3 적용 기준 미명시, CTCAE v6.0 p.163)',
    rucam_criteria_met_days: 10
  }), lookup);
  assert.deepEqual(t.grades.map((g) => [g.day, g.grade, g.atLeast]), [[10, 3, false], [20, null, false], [30, 0, false], [35, 3, true]]);
  assert.deepEqual(t.rucam, [{ day: 10, met: true }, { day: 20, met: false }, { day: 30, met: false }], 'ALT/ALP 검사가 없는 35일은 빈 곳');
  assert.deepEqual(t.header.peak, { day: 10, grade: 3 });
});

test('두 열이 없는 예전 파일: 발생일부터 계산', () => {
  const t = buildTimeline(patient({}), lookup);
  assert.deepEqual(t.grades.map((g) => [g.day, g.grade]), [[10, 3], [20, 2], [30, 0], [35, 0]]);
  assert.deepEqual(t.rucam.map((r) => [r.day, r.met]), [[10, true], [20, false], [30, false]]);
});

const XLSX = fileURLToPath(new URL('../../../static/update/RUCAM_마스터파일_간독성162명_충족일_ctcae등급 추가 버전_sm 최종.xlsx', import.meta.url));
test('새 마스터 파일: 162명의 모든 항목이 빠짐없이 화면 값이 된다', { skip: !fs.existsSync(XLSX) }, async () => {
  const sheets = await readXlsx(fs.readFileSync(XLSX));
  const patients = parseMaster(sheets.find((s) => isMasterRows(s.rows)).rows);
  let undeterminable = 0, met = 0, wantMet = 0;
  for (const p of patients) {
    const t = buildTimeline(p, lookup);
    assert.equal(t.grades.length, String(p.fields['ctcae_v6_max grade_(day=grade)']).split('/').length, p.study_id);
    undeterminable += t.grades.filter((g) => g.grade === null).length;
    met += t.rucam.filter((r) => r.met).length;
    wantMet += String(p.fields.rucam_criteria_met_days ?? '').split('/').filter(Boolean).length;
  }
  assert.equal(undeterminable, 18);
  assert.equal(met, wantMet);
});
