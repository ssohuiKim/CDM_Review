import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readXlsx } from '../cohort/xlsx.js';
import { parseMaster, isMasterRows } from '../cohort/master.js';
import { categoryOf, injuryFromR, versionForInjury, optionsFor, itemsFor, suggestAlternativeCauses, CAUSES, VERSION_IDS } from './criteria.js';
import { prefill } from './prefill.js';
import { scoreOf, item3Score, totalScore, confirmBlocker, optionScore } from './scoring.js';
import { parseTests, nearestToOnset, relativeToOnset, evidenceTables, causeEvidence, show } from './evidence.js';

const XLSX_PATH = process.env.RUCAM_XLSX ?? fileURLToPath(new URL('../../../static/update/RUCAM_마스터파일_간독성162명.xlsx', import.meta.url));
const haveData = fs.existsSync(XLSX_PATH);
const needData = { skip: !haveData && `RUCAM xlsx not found: ${XLSX_PATH}` };
let patients = [];
if (haveData) patients = parseMaster((await readXlsx(fs.readFileSync(XLSX_PATH))).find((s) => isMasterRows(s.rows)).rows);
const HAN = /[가-힣]/;

test('판정 구간 (0 이하 배제, 1~2, 3~5, 6~8, 9 이상)', () => {
  const m = [[-3, 'Excluded'], [0, 'Excluded'], [1, 'Unlikely'], [2, 'Unlikely'], [3, 'Possible'], [5, 'Possible'], [6, 'Probable'], [8, 'Probable'], [9, 'Highly probable'], [14, 'Highly probable']];
  for (const [t, c] of m) assert.equal(categoryOf(t), c, `total ${t}`);
  assert.equal(categoryOf('NA'), 'Not applicable');
  assert.equal(categoryOf(null), null);
});

test('손상 유형: R 5 이상 간세포형, 2 초과 5 미만 혼합형, 2 이하 담즙정체형', () => {
  assert.equal(injuryFromR(5), 'HEPATOCELLULAR');
  assert.equal(injuryFromR(4.99), 'MIXED');
  assert.equal(injuryFromR(2.01), 'MIXED');
  assert.equal(injuryFromR(2), 'CHOLESTATIC');
  assert.equal(versionForInjury('MIXED'), 'cholestatic');
  assert.equal(versionForInjury('HEPATOCELLULAR'), 'hepatocellular');
});

test('선택지: 두 버전의 배점이 채점 기준 시트와 같다', () => {
  const h = optionsFor('hepatocellular'), c = optionsFor('cholestatic');
  assert.deepEqual(h['2'].map((o) => o.score), [3, 2, 0, -2]);
  assert.deepEqual(c['2'].map((o) => o.score), [2, 1, 0]);
  assert.deepEqual(h['7'].map((o) => o.score), [3, 1, -2, 0]);
  assert.deepEqual(h['1'].map((o) => o.score), [2, 1, 1, 'NA']);
  assert.match(h['1'][2].label, /15 days/); assert.match(c['1'][2].label, /30 days/);
  assert.deepEqual(h['4'].map((o) => o.score), [0, -1, -2, -3]);
  assert.deepEqual(h['5'].map((o) => o.score), [2, 1, 0, -2, -3]);
  assert.deepEqual(h['6'].map((o) => o.score), [2, 1, 0]);
  assert.equal(itemsFor('hepatocellular').find((i) => i.id === '3').parts.includes('3_pregnancy'), false, '임신은 간세포형에 없다');
  assert.equal(itemsFor('cholestatic').find((i) => i.id === '3').parts.includes('3_pregnancy'), true);
});

test('합계: 손으로 계산한 사례', () => {
  const V = 'hepatocellular';
  const done = (extra = {}) => ({ confirmed: true, ...extra });
  const items = {
    '1': done({ optionId: '1_early' }),                                // +2
    '2': done({ optionId: '2_h3' }),                                   // +3
    '3_alcohol': { optionId: '3_alc_0' }, '3_age': { optionId: '3_age_1' }, '3': done(), // 0 + 1
    '4': done({ touched: true, drugs: { a: -1, b: -2, c: 0 } }),       // 가장 낮은 -2
    '5': done({ optionId: '5_1' }),                                    // +1
    '6': done({ optionId: '6_2' }),                                    // +2
    '7': done({ optionId: '7_0' })                                     // 0
  };
  const t = totalScore(V, items);
  assert.equal(item3Score(V, items), 1);
  assert.equal(scoreOf(V, '4', items['4']), -2);
  assert.equal(t.total, 7);                       // 2+3+1-2+1+2+0
  assert.equal(t.category, 'Probable');
  assert.equal(t.complete, true);
  // 1번이 적용 불가이면 합계도 적용 불가, 나머지 항목은 계속 채점
  const na = totalScore(V, { ...items, '1': done({ optionId: '1_na' }) });
  assert.equal(na.total, 'NA'); assert.equal(na.category, 'Not applicable'); assert.equal(na.scores[1], 3);
  // 확정하지 않은 항목이 있으면 합계를 내지 않는다
  const part = totalScore(V, { ...items, '6': { optionId: '6_2' } });
  assert.equal(part.total, null); assert.equal(part.complete, false); assert.equal(part.confirmed, 6);
  // 판단 불가는 0점
  assert.equal(scoreOf(V, '2', { optionId: '2_h3', cannotJudge: true }), 0);
});

test('4번: 약을 살펴보지 않았으면 점수가 없고, 의심 약이 없다고 확인하면 0점', () => {
  assert.equal(scoreOf('hepatocellular', '4', { drugs: {} }), null);
  assert.equal(scoreOf('hepatocellular', '4', { touched: true, drugs: {} }), 0);
  assert.equal(scoreOf('hepatocellular', '4', { touched: true, drugs: { x: -3, y: -1 } }), -3);
});

test('확정 단추를 막는 경우', () => {
  const V = 'hepatocellular';
  const pre = prefill(patients[0]?.fields ?? { injury_type: 'HEPATOCELLULAR' }, V);
  assert.match(confirmBlocker(V, '6', { '6': { optionId: null } }, {}), /Select an answer/);
  // 미리 채운 값을 바꾸면 이유가 필요하다
  const prefilled = { '6': { optionId: '6_2' } };
  assert.match(confirmBlocker(V, '6', { '6': { optionId: '6_0' } }, prefilled), /Write the reason/);
  assert.equal(confirmBlocker(V, '6', { '6': { optionId: '6_0', reason: 'label version 2019' } }, prefilled), null);
  assert.equal(confirmBlocker(V, '6', { '6': { optionId: '6_2' } }, prefilled), null, '그대로 확정은 이유가 필요 없다');
  // 판단 불가는 이유가 필요하다
  assert.match(confirmBlocker(V, '2', { '2': { cannotJudge: true } }, {}), /reason/);
  // 5번: 영상이 배제되지 않으면 +1 이상을 줄 수 없다
  const all = Object.fromEntries(CAUSES.map((c) => [c.id, 'ruled_out']));
  assert.equal(confirmBlocker(V, '5', { '5': { optionId: '5_2', causes: all } }, {}), null);
  assert.match(confirmBlocker(V, '5', { '5': { optionId: '5_1', causes: { ...all, imaging: 'no_data' } } }, {}), /imaging/i);
  assert.match(confirmBlocker(V, '5', { '5': { optionId: '5_2', causes: { ...all, hav: 'no_data' } } }, {}), /group I/);
  assert.equal(confirmBlocker(V, '5', { '5': { optionId: '5_0', causes: { ...all, imaging: 'no_data' } } }, {}), null, '0점 이하는 영상 없이도 가능');
  void pre;
});

test('5번 점수 제안: 1군 7가지와 2군 5가지 배제 수로', () => {
  const ruled = (ids) => Object.fromEntries(ids.map((i) => [i, 'ruled_out']));
  const g1 = CAUSES.filter((c) => c.group === 'I').map((c) => c.id), g2 = CAUSES.filter((c) => c.group === 'II').map((c) => c.id);
  assert.equal(g1.length, 7); assert.equal(g2.length, 5);
  assert.equal(suggestAlternativeCauses(ruled([...g1, ...g2])).optionId, '5_2');
  assert.equal(suggestAlternativeCauses(ruled(g1)).optionId, '5_1');
  assert.equal(suggestAlternativeCauses(ruled(g1.slice(0, 6))).optionId, '5_0');
  assert.equal(suggestAlternativeCauses(ruled(g1.slice(0, 5))).optionId, '5_0');
  assert.equal(suggestAlternativeCauses(ruled(g1.slice(0, 4))).optionId, '5_m2');
  assert.equal(suggestAlternativeCauses({ ...ruled(g1), hbv: 'suspected' }).suspected, true);
});

test('검사 문자열 읽기와 발생일에 가장 가까운 결과', () => {
  const e = parseTests('106=Negative(0.33);311=Negative(0.31);311=IgG:Positive');
  assert.equal(e.length, 3);
  const near = nearestToOnset(e, 120);
  assert.equal(near.day, 106); assert.equal(near.delta, -14);
  assert.deepEqual(nearestToOnset(e, 300).texts, ['Negative(0.31)', 'IgG:Positive'], '같은 날 결과는 모두');
  assert.equal(nearestToOnset([], 10), null);
  assert.equal(relativeToOnset(0), 'on the onset day');
  assert.equal(relativeToOnset(-1), '1 day before onset');
  assert.equal(relativeToOnset(11), '11 days after onset');
  assert.equal(show('자료없음'), 'No data'); assert.equal(show('감소없음'), 'No decrease'); assert.equal(show(3), 3);
});

test('미리 채운 값: 1번은 두 버전 모두 마스터 파일의 r1_time_window와 같은 결과', needData, () => {
  const exp = { IN_CYCLE: ['1_early', '1_out'], WITHIN_LIMIT: ['1_stop'], BEYOND_LIMIT: ['1_na'] };
  let n = 0;
  for (const p of patients) {
    const own = prefill(p.fields, versionForInjury(p.fields.injury_type))['1'].optionId;
    assert.ok(exp[p.fields.r1_time_window].includes(own), `${p.study_id}: ${p.fields.r1_time_window} -> ${own}`);
    for (const v of VERSION_IDS) assert.ok(optionsFor(v)['1'].some((o) => o.id === prefill(p.fields, v)['1'].optionId));
    n++;
  }
  assert.equal(n, 162);
});

test('미리 채운 값: 2번과 7번은 이 환자의 유형과 같은 버전에서만, 모두 그 버전의 선택지 안에서', needData, () => {
  for (const p of patients) {
    const own = versionForInjury(p.fields.injury_type), other = VERSION_IDS.find((v) => v !== own);
    const a = prefill(p.fields, own), b = prefill(p.fields, other);
    if (a['2'].optionId) assert.ok(optionsFor(own)['2'].some((o) => o.id === a['2'].optionId), p.study_id);
    assert.equal(b['2'].optionId, null, `${p.study_id}: 다른 버전의 2번은 비워 둔다`);
    if (p.fields.r7_redose_day !== '해당없음') assert.equal(b['7'].optionId, null);
    else assert.equal(b['7'].optionId, '7_0', '재투여가 없으면 어느 버전이든 0점');
    // 3번 나이와 6번은 모두 자동, 음주는 N일 때만 자동
    assert.ok(a['3_age'].optionId && a['6'].optionId === '6_2');
    assert.equal(a['3_alcohol'].optionId, p.fields.r3_alcohol === 'N' ? '3_alc_0' : null);
    assert.equal(a['4'].optionId, p.fields.r4_n_comed === 0 ? '4_0' : null);
    assert.equal(a['5'].optionId, null, '5번은 미리 채우지 않는다');
  }
});

test('미리 채운 값 분포 (손으로 확인한 규칙의 결과)', needData, () => {
  const c = {};
  for (const p of patients) {
    const v = versionForInjury(p.fields.injury_type);
    const o = prefill(p.fields, v)['2'].optionId ?? 'blank';
    c[o] = (c[o] || 0) + 1;
  }
  // 간세포형 14명 + 담즙정체형·혼합형 148명. 값이 하나로 쏠려 있지 않아야 한다
  assert.ok(Object.keys(c).length >= 4, JSON.stringify(c));
  console.log('2번 미리 채운 값 분포:', JSON.stringify(c));
});

test('화면에 나갈 문구에 한글이 없다 (미리 채운 값, 근거, 표) - 162명 x 두 버전', needData, () => {
  for (const p of patients) {
    const bad = [];
    const scan = (x, path) => {
      if (typeof x === 'string') { if (HAN.test(x)) bad.push(`${path}: ${x}`); }
      else if (Array.isArray(x)) x.forEach((y, i) => scan(y, `${path}[${i}]`));
      else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) scan(y, `${path}.${k}`);
    };
    for (const v of VERSION_IDS) scan(prefill(p.fields, v), `${p.study_id}/${v}`);
    const ev = evidenceTables(p.fields); scan(ev, `${p.study_id}/tables`);
    for (const c of CAUSES) scan(causeEvidence(c, p.fields), `${p.study_id}/${c.id}`);
    assert.deepEqual(bad.slice(0, 3), [], `한글이 화면에 나감`);
  }
});

test('근거 표: 이미지 예시와 같은 행이 있다', needData, () => {
  const p = patients.find((x) => x.study_id === 'P0563') ?? patients[0];
  const t = evidenceTables(p.fields);
  assert.ok(t.tests.some((r) => r.label === 'Alcohol') && t.tests.some((r) => r.label === 'HBsAg') && t.tests.some((r) => r.label === 'HCV RNA'));
  assert.ok(t.diagnoses.some((r) => r.label === 'Heart disease') && t.diagnoses.some((r) => r.label === 'Hepatobiliary imaging'));
  assert.equal(t.diagnoses.find((r) => r.label === 'Hepatobiliary imaging').recorded, false);
  // 기록 없음이 음성처럼 보이지 않는다
  for (const r of [...t.tests, ...t.diagnoses]) if (!r.recorded) assert.match(r.text, /No |Not /, `${r.label}: ${r.text}`);
});

test('검사 결과 원문의 한국어 표현을 영어로 바꾼다', () => {
  assert.equal(parseTests('-3215=Positive(60.0 이상)')[0].text, 'Positive(60.0 or above)');
  assert.equal(parseTests('1=Negative(0.1)')[0].text, 'Negative(0.1)', '영어 원문은 그대로');
});

test('5번: 답을 고르기 전에 원인 12가지를 먼저 판단하라고 안내한다', () => {
  assert.match(confirmBlocker('hepatocellular', '5', { '5': { causes: {}, optionId: null } }, {}), /Judge all 12 causes \(12 left\)/);
});
