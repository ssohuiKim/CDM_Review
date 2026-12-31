// 실행: npm test  (node 내장 테스트 러너)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readXlsx } from './xlsx.js';
import { parseMaster, isMasterRows } from './master.js';
import { createLookup, classifyDrug, splitIngredients, NOT_IN_LIST } from './livertox.js';
import { gradeTest, gradeByDay, baselineFrom } from './ctcae.js';
import { dailyRatios, preOnsetRatio, buildTimeline, shortDrugLabel, givenOn } from './timeline.js';
import { logAxis, pickLabelPoints, dayTicks } from './scale.js';
import { inferCodeIngredients } from './codeProducts.js';

const read = (rel) => JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'));
const lookup = createLookup(read('../../../static/livertox_grades.json'));

// 환자 자료는 RUCAM 마스터 xlsx를 브라우저와 같은 코드(xlsx.js, master.js)로 읽어 쓴다.
const XLSX_PATH = process.env.RUCAM_XLSX ?? fileURLToPath(new URL('../../../static/update/RUCAM_마스터파일_간독성162명.xlsx', import.meta.url));
const haveData = fs.existsSync(XLSX_PATH);
const needData = { skip: !haveData && `RUCAM xlsx를 찾을 수 없음 (RUCAM_XLSX 환경변수로 경로 지정): ${XLSX_PATH}` };
let patients = [];
if (haveData) {
  const sheets = await readXlsx(fs.readFileSync(XLSX_PATH));
  patients = parseMaster(sheets.find((sh) => isMasterRows(sh.rows)).rows);
}

test('LiverTox: 이름, 별칭, 목록에 없음', () => {
  assert.equal(lookup('Atorvastatin ').grade, 'A');
  assert.equal(lookup('acetaminophen').highDose, true);
  assert.equal(lookup('ursodeoxycholate').grade, 'D', '별칭 ursodeoxycholate -> ursodiol');
  assert.equal(lookup('propacetamol').grade, NOT_IN_LIST, '결정: propacetamol은 목록에 없음으로 둔다');
  assert.equal(lookup('diazepam').grade, 'D', '결정: 경로를 모르는 diazepam은 D');
});

test('약 분류: 단일 성분과 기준(A,B / A,B,C)', () => {
  assert.equal(classifyDrug('atorvastatin', lookup).category, 'hepatotoxic');
  assert.equal(classifyDrug('lactulose', lookup).category, 'unknown', '목록에 없으면 확인 불가');
  // pregabalin은 C: 주 분석에서는 간독성 아님, 민감도 분석(C 이상)에서는 간독성
  assert.equal(lookup('pregabalin').grade, 'C');
  assert.equal(classifyDrug('pregabalin', lookup, 'main').category, 'not');
  assert.equal(classifyDrug('pregabalin', lookup, 'sensitivity').category, 'hepatotoxic');
});

test('약 분류: 복합제는 가장 높은 등급을 따르고, 간독성이 없는데 모르는 성분이 있으면 확인 불가', () => {
  const c = classifyDrug('acetaminophen + tramadol', lookup);
  assert.equal(c.category, 'hepatotoxic');
  assert.equal(c.grade, 'A');
  assert.equal(classifyDrug('ceftriaxone + sodium chloride', lookup).category, 'hepatotoxic', 'B 성분이 있으면 모르는 성분이 있어도 간독성');
  // 성분이 모두 E인 복합제는 아님, E 하나 + 모르는 성분은 확인 불가
  assert.equal(classifyDrug('furosemide', lookup).category, 'not');
  assert.equal(classifyDrug('furosemide + lactulose', lookup).category, 'unknown');
});

test('약 분류: 병원 약품 코드는 성분을 알 수 없어 확인 불가', () => {
  assert.deepEqual(splitIngredients('[GODE-C] 7 ingredients'), { isCode: true, ingredients: [] });
  assert.equal(classifyDrug('[GODE-C] 7 ingredients', lookup).category, 'unknown');
  assert.equal(shortDrugLabel('[GODE-C] 7 ingredients'), 'GODE-C (7 ingredients)');
  assert.equal(shortDrugLabel('a + b + c + d'), 'a + b +2 more');
});

test('CTCAE: 정상 기저치와 높은 기저치', () => {
  assert.equal(gradeTest('alt', 1, 0.5), 0);
  assert.equal(gradeTest('alt', 6.6, 0.5), 3);
  assert.equal(gradeTest('alt', 25, 0.5), 4);
  assert.equal(gradeTest('alp', 6.64, 0.5), 1, 'ALP는 2등급 이상이 없다');
  assert.equal(gradeTest('tbil', 3.07, 0.5), 3);
  // 기저치 1.2: 값 3.0은 기저치의 2.5배 -> 3등급 (ULN 기준이면 1등급)
  assert.equal(gradeTest('ast', 3.0, 1.2), 3);
  assert.equal(gradeTest('ast', 3.0, '자료없음'), 1, '기저치가 숫자가 아니면 정상으로 본다');
});

test('CTCAE: 검사일마다 네 검사 중 가장 높은 등급', () => {
  const g = gradeByDay({ alt: [[10, 6]], ast: [[10, 1.5], [11, 0.5]], alp: [[11, 1.2]], tbil: [] }, {});
  assert.deepEqual(g.map((x) => [x.day, x.grade]), [[10, 3], [11, 1]]);
});

test('CTCAE: 마스터 파일의 ctcae_onset과 ctcae_peak에 162명 모두 일치', needData, () => {
  let onsetOk = 0, peakOk = 0;
  const bad = [];
  for (const p of patients) {
    const f = p.fields;
    const g = gradeByDay(p.series, baselineFrom(f));
    const on = g.filter((x) => x.day === f.onset_day).map((x) => x.grade);
    const pk = g.filter((x) => x.day >= f.onset_day && x.day <= f.onset_day + 30).map((x) => x.grade);
    if (on.length && Math.max(...on) === f.ctcae_onset) onsetOk++;
    if (pk.length && Math.max(...pk) === f.ctcae_peak) peakOk++;
    else bad.push(p.study_id);
  }
  assert.equal(patients.length, 162);
  assert.equal(onsetOk, 162);
  assert.equal(peakOk, 162, `peak 불일치: ${bad.join(', ')}`);
});

test('일별 비율과 7일 누적 비율 (손 계산)', () => {
  // 0~3일: A(간독성) 0~3, B(아님) 2~3, F(수액) 3~3
  const drugs = [
    { name: 'A', ranges: [[0, 3]], category: 'hepatotoxic' },
    { name: 'B', ranges: [[2, 3]], category: 'not' },
    { name: 'U', ranges: [[2, 2]], category: 'unknown' },
    { name: 'F', ranges: [[3, 3]], category: 'fluid' }
  ];
  const r = dailyRatios(drugs, 0, 5);
  const by = Object.fromEntries(r.map((x) => [x.day, x]));
  assert.equal(by[0].ratio, 1, '0일: A만 -> 1/1');
  assert.equal(by[2].ratio, 1 / 3, '2일: A, B, U -> 1/3');
  assert.equal(by[2].unknown, 1);
  assert.equal(by[3].den, 3, '수액은 분모에 포함');
  assert.equal(by[3].ratio, 1 / 3);
  assert.equal(by[4].ratio, null, '병용약이 없는 날은 계산 불가');
  // 누적: 3일까지 날짜별 합 = 간독성 4 / 전체 (1+1+3+3=8) = 0.5
  assert.equal(by[3].cumRatio, 0.5);
  // 5일: 앞 6일(-1~5) 합은 3일 때와 같다
  assert.equal(by[5].cumRatio, 0.5);
});

test('발생 전 7일 누적 비율: onset-7 ~ onset-1, 발생일 당일 시작한 약은 제외', () => {
  const drugs = [
    { name: 'steroid', ranges: [[10, 20]], category: 'hepatotoxic' }, // 발생일(10)에 시작
    { name: 'x', ranges: [[0, 9]], category: 'not' },
    { name: 'g', ranges: [[0, 9]], category: 'unknown' }
  ];
  const r = preOnsetRatio(drugs, 10);
  assert.deepEqual([r.from, r.to], [3, 9]);
  assert.equal(r.ratio, 0, '발생일에 시작한 약은 세지 않는다');
  assert.equal(r.unknownCount, 1);
  assert.equal(preOnsetRatio([], 10).ratio, null);
});

test('눈금과 값 표시 선택', () => {
  const ax = logAxis([0.3, 6.6]);
  assert.deepEqual(ax.domain, [0.2, 10]);
  assert.ok(ax.ticks.includes(1));
  const pts = [[0, 1], [1, 5], [2, 1], [30, 2], [31, 9]];
  const chosen = pickLabelPoints(pts, (d) => d * 10, 38);
  const xs = chosen.map((p) => p[0] * 10);
  for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) assert.ok(Math.abs(xs[i] - xs[j]) >= 38);
});

test('162명 모두 그림용 값 계산이 끝나고 값이 정상 범위', needData, () => {
  for (const p of patients) {
    const t = buildTimeline(p, lookup);
    assert.ok(t.grades.length > 0, `${t.id}: 검사 없음`);
    assert.ok(t.domain.max > 0, `${t.id}: 시간축`);
    assert.ok(t.domain.min >= -90 && t.domain.min <= -5, `${t.id}: 시작은 -90 이상, 기록보다 앞 (${t.domain.min})`);
    assert.ok(t.domain.fullMin <= t.domain.min, `${t.id}: fullMin`);
    const labDays = Object.values(t.labs).flat().map((p) => p[0]).filter((d) => d >= t.domain.min);
    assert.ok(t.grades.every((g) => g.day >= t.domain.fullMin), `${t.id}: 등급 날짜가 시간축 안`);
    assert.ok(labDays.every((d) => d <= t.domain.max), `${t.id}: 검사일이 끝 이전`);
    assert.ok(t.ratios.every((r) => r.ratio === null || (r.ratio >= 0 && r.ratio <= 1)), `${t.id}: 비율 범위`);
    assert.equal(t.counts.hepatotoxic + t.counts.unknown + t.counts.not, t.comed.length);
    assert.equal(typeof t.onsetDay, 'number', `${t.id}: 발생일`);
  }
});

test('병원 약품 코드의 성분 추정: 합성 자료', () => {
  const mk = (id, onset, comed, r4) => ({ study_id: id, fields: { onset_day: onset, r4_ingredients: r4 }, series: { comed: comed.map((name) => ({ name, ranges: [[0, 20]] })) } });
  const ps = [
    mk('A', 10, ['[X] 2 ingredients', 'a + b'], 'a;b;i1;i2'),
    mk('B', 10, ['[X] 2 ingredients', 'c'], 'c;i1;i2'),
    mk('C', 10, ['[X] 2 ingredients', '[Y] 3 ingredients', 'd'], 'd;i1;i2;j1;j2;j3'), // 코드 약이 둘이면 쓰지 않는다
    mk('D', 10, ['[Z] 1 ingredients'], 'z1'),
    mk('E', 10, ['[Z] 1 ingredients'], 'z2') // 같은 코드인데 환자마다 달라서 채택하지 않는다
  ];
  const m = inferCodeIngredients(ps);
  assert.deepEqual(m.get('[X] 2 ingredients'), { ingredients: ['i1', 'i2'], patients: 2, declaredCount: 2 });
  assert.equal(m.has('[Y] 3 ingredients'), false, '코드 약이 하나뿐인 환자가 없으면 추정 불가');
  assert.equal(m.has('[Z] 1 ingredients'), false, '환자마다 결과가 다르면 믿지 않는다');
});

test('병원 약품 코드의 성분 추정: 실제 자료 (GODE-C, BEARSE는 이름의 성분 개수와 일치)', needData, () => {
  const m = inferCodeIngredients(patients);
  const gode = m.get('[GODE-C] 7 ingredients');
  assert.ok(gode, 'GODE-C 추정됨');
  assert.equal(gode.ingredients.length, gode.declaredCount);
  assert.ok(gode.ingredients.includes('biphenyl dimethyl dicarboxylate'), '예시 그림의 DDB');
  assert.ok(gode.patients >= 20);
  const bearse = m.get('[BEARSE] 7 ingredients');
  assert.equal(bearse.ingredients.length, bearse.declaredCount);
  // 추정할 수 없는 코드는 빠져 있어야 한다 (환자마다 코드 약이 여러 개인 MAROBA-I 등)
  for (const [code, v] of m) assert.ok(v.ingredients.length > 0, code);
});

test('buildTimeline: 추정 성분은 참고로만 붙고 분류는 그대로 확인 불가', needData, () => {
  const codeIngredients = inferCodeIngredients(patients);
  const p = patients.find((x) => x.series.comed.some((d) => d.name === '[GODE-C] 7 ingredients'));
  const withInf = buildTimeline(p, lookup, 'main', codeIngredients).comed.find((d) => d.name === '[GODE-C] 7 ingredients');
  const without = buildTimeline(p, lookup, 'main').comed.find((d) => d.name === '[GODE-C] 7 ingredients');
  assert.equal(withInf.category, 'unknown');
  assert.equal(without.category, 'unknown');
  assert.equal(without.inferred, null);
  assert.equal(withInf.inferred.parts.length, 7);
  assert.deepEqual(withInf.inferred.parts.find((x) => x.ingredient === 'vitamin b 12').key, 'cyanocobalamin', '별칭으로 등급 조회');
});

test('추정 성분 개수가 이름의 성분 수와 다르면 팝업이 "일부만 추정"이라고 알릴 수 있도록 개수를 넘긴다', needData, () => {
  const codeIngredients = inferCodeIngredients(patients);
  const partialCodes = [...codeIngredients].filter(([, v]) => v.declaredCount !== v.ingredients.length).map(([c]) => c);
  assert.ok(partialCodes.length >= 1, '실제 자료에 일부만 추정되는 코드가 있다 (예: MAROBA-I 14개 중 7개)');
  const p = patients.find((x) => x.series.comed.some((d) => partialCodes.includes(d.name)));
  const d = buildTimeline(p, lookup, 'main', codeIngredients).comed.find((x) => partialCodes.includes(x.name));
  assert.ok(d.inferred.declaredCount > d.inferred.parts.length);
});

test('일수 눈금: 확대한 좁은 구간에서도 1, 2, 5일 단위 눈금이 나온다', () => {
  const narrow = dayTicks(85, 99.5);
  assert.ok(narrow.length >= 5 && narrow.length <= 12, `눈금 수 ${narrow.length}`);
  assert.ok(narrow.every(Number.isInteger));
  const step = narrow[1] - narrow[0];
  assert.ok([1, 2, 5].includes(step), `간격 ${step}`);
  assert.ok(narrow.every((t, i) => i === 0 || t - narrow[i - 1] === step), '일정한 간격');
  assert.deepEqual(dayTicks(10, 14), [10, 11, 12, 13, 14]);
  assert.equal(dayTicks(-90, 520)[1] - dayTicks(-90, 520)[0], 100, '넓은 구간은 예전처럼 굵은 눈금');
});

test('발생일 투여 약 고르기: 구간의 첫날·마지막 날 포함', () => {
  const drugs = [
    { name: 'starts', ranges: [[10, 12]] },
    { name: 'ends', ranges: [[1, 2], [8, 10]] },
    { name: 'before', ranges: [[1, 9]] },
    { name: 'after', ranges: [[11, 20]] }
  ];
  assert.deepEqual(givenOn(drugs, 10).map((d) => d.name), ['starts', 'ends']);
});
