import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readXlsx } from '../cohort/xlsx.js';
import { parseMaster, isMasterRows } from '../cohort/master.js';
import { categoryOf, injuryFromR, versionForInjury, optionsFor, itemsFor, suggestAlternativeCauses, CAUSES, VERSION_IDS } from './criteria.js';
import { prefill } from './prefill.js';
import { scoreOf, item3Score, totalScore, confirmBlocker, optionScore, cardScore, migrateItem3 } from './scoring.js';
import { isLoopback, buildItem4Request, parseItem4, buildItem5Request, parseItem5, buildItem7Request, parseItem7 } from './llm.js';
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
  assert.deepEqual(h['2'].map((o) => o.score), [3, 2, 0, 0, -2], '논문 Table 2는 0점 행이 둘이다');
  assert.deepEqual(c['2'].map((o) => o.score), [2, 1, 0]);
  assert.deepEqual(h['7'].map((o) => o.score), [3, 1, -2, 0]);
  assert.deepEqual(h['1'].map((o) => o.score), [2, 1, 1, 'NA']);
  assert.match(h['1'][2].label, /15 days/); assert.match(c['1'][2].label, /30 days/);
  assert.deepEqual(h['4'].map((o) => o.score), [0, 0, -1, -2, -3], '논문 4번은 5개 행 (0, 0, -1, -2, -3)');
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
    '4': done({ optionId: '4_m2' }),                                   // -2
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

test('4번: 논문의 행 하나를 고르는 문항 (약마다 고르지 않는다)', () => {
  assert.equal(scoreOf('hepatocellular', '4', { optionId: null }), null);
  assert.equal(scoreOf('hepatocellular', '4', { optionId: '4_inc' }), 0);
  assert.equal(scoreOf('hepatocellular', '4', { optionId: '4_m1' }), -1);
  assert.equal(scoreOf('hepatocellular', '4', { optionId: '4_m3' }), -3);
  assert.match(confirmBlocker('hepatocellular', '4', { '4': { optionId: null } }, {}), /Select an answer/);
  assert.equal(confirmBlocker('hepatocellular', '4', { '4': { optionId: '4_m2' } }, {}), null);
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

// ---------- Using AI (llm.js) ----------
test('AI 주소는 이 컴퓨터(loopback)만 허용한다', () => {
  for (const ok of ['http://localhost:11434', 'http://127.0.0.1:11434', 'http://127.0.0.5:1', 'http://[::1]:11434']) assert.equal(isLoopback(ok), true, ok);
  for (const bad of ['http://10.0.0.5:11434', 'http://ollama:11434', 'https://example.com', 'http://localhost.evil.com', 'ftp://localhost', 'not a url', '']) assert.equal(isLoopback(bad), false, bad);
});

test('4번 AI 질문과 답 읽기: 행 하나를 고르고, -3은 -2로, 근거 약 id만 받는다', () => {
  const drugs = [{ name: 'Drug A', label: 'Drug A', category: 'hepatotoxic', grade: 'B', first: 10, last: 30 }, { name: 'Drug B', label: 'Drug B', category: 'unknown', grade: 'Not in list', first: 5, last: 8 }];
  const req = buildItem4Request({ versionId: 'hepatocellular', onset: 35, drugs });
  assert.deepEqual([...req.ids.keys()], ['d1', 'd2']);
  assert.match(req.user, /"days_from_last_use_to_onset":5/);
  assert.match(req.system, /more than 15 days before onset/);
  assert.match(buildItem4Request({ versionId: 'cholestatic', onset: 35, drugs }).system, /more than 30 days before onset/);
  assert.deepEqual(req.schema.properties.option.enum, ['4_inc', '4_m1', '4_m2']);
  assert.deepEqual(req.schema.properties.drug_ids.items.enum, ['d1', 'd2']);
  const p = parseItem4({ option: '4_m3', drug_ids: ['d1', 'd9', 'd2'], reason: ' known ', confidence: 'high' }, req.ids, req.facts);
  assert.equal(p.optionId, '4_m2', '-3은 줄 수 없다');
  assert.deepEqual(p.keyDrugs, ['Drug A'], '모르는 id와, 시간이 맞지 않는 Drug B는 근거에서 뺀다');
  assert.equal(p.confidence, 'High');
  assert.match(p.reason, /^known \[Some drugs named/, '근거에서 뺀 약이 있으면 이유에 알린다');
  assert.equal(parseItem4({ option: '4_m2', drug_ids: ['d1'], reason: 'known', confidence: 'High' }, req.ids, req.facts).reason, 'known', '규칙과 맞으면 이유를 그대로 둔다');
  assert.throws(() => parseItem4({ option: '4_x' }, req.ids, req.facts), /valid row/);
  assert.equal(parseItem4({ option: '4_m1', reason: 'r', confidence: 'weird' }, req.ids).confidence, 'Low');
});

test('4번 AI 답은 시간·등급 규칙에 어긋나면 규칙대로 고치고 이유에 적는다', () => {
  const mk = (arr) => buildItem4Request({ versionId: 'cholestatic', onset: 13, drugs: arr.map(([name, category, last]) => ({ name, label: name, category, grade: 'A', first: 1, last })) });
  // 시간이 맞는 약이 없다 -> 0
  let r = mk([['Old', 'hepatotoxic', -29], ['Old2', 'unknown', -30]]);
  assert.match(r.user, /"time_to_onset":"incompatible"/);
  let p = parseItem4({ option: '4_m2', drug_ids: ['d1'], reason: 'tox', confidence: 'High' }, r.ids, r.facts);
  assert.equal(p.optionId, '4_inc'); assert.match(p.reason, /Set to "Incompatible time to onset \(0\)" by rule/);
  // 시간이 맞는 약이 있고 그중 간독성 약이 있다 -> -2 이상 (모델이 -1이라 해도 올린다)
  r = mk([['Tox', 'hepatotoxic', 13], ['Safe', 'not', 13]]);
  p = parseItem4({ option: '4_m1', drug_ids: ['d1'], reason: 'r', confidence: 'Medium' }, r.ids, r.facts);
  assert.equal(p.optionId, '4_m2'); assert.match(p.reason, /by rule/);
  // 시간이 맞지만 간독성 약이 아니다 -> -1 (모델이 -2라 해도 내린다)
  r = mk([['Safe', 'not', 13], ['Old', 'hepatotoxic', -40]]);
  p = parseItem4({ option: '4_m2', drug_ids: ['d1'], reason: 'r', confidence: 'High' }, r.ids, r.facts);
  assert.equal(p.optionId, '4_m1');
  // LiverTox에 없는 약이라도 모델이 시간이 맞는 그 약을 근거로 들면 -2를 인정한다
  r = mk([['Mystery', 'unknown', 13]]);
  p = parseItem4({ option: '4_m2', drug_ids: ['d1'], reason: 'known hepatotoxin', confidence: 'Medium' }, r.ids, r.facts);
  assert.equal(p.optionId, '4_m2'); assert.doesNotMatch(p.reason, /by rule/);
  // 모델이 시간이 맞지 않는 약을 근거로 들면 근거 목록에서 빼고 이유에 알린다
  r = mk([['Good', 'hepatotoxic', 13], ['Old', 'hepatotoxic', -40]]);
  p = parseItem4({ option: '4_m2', drug_ids: ['d2', 'd1'], reason: 'both fit', confidence: 'High' }, r.ids, r.facts);
  assert.deepEqual(p.keyDrugs, ['Good']); assert.match(p.reason, /do not fit the timing or LiverTox rule/);
  // 근거 약을 하나도 안 들면 규칙으로 찾은 약을 쓴다
  p = parseItem4({ option: '4_m2', drug_ids: [], reason: 'x', confidence: 'Low' }, r.ids, r.facts);
  assert.deepEqual(p.keyDrugs, ['Good']);
  // 한 버전은 15일, 다른 버전은 30일 기준
  const d20 = [{ name: 'D', label: 'D', category: 'unknown', grade: 'Not in list', first: -20, last: -10 }]; // onset 13 -> 23일 전
  assert.equal(buildItem4Request({ versionId: 'hepatocellular', onset: 13, drugs: d20 }).facts.get('D').compatible, false);
  assert.equal(buildItem4Request({ versionId: 'cholestatic', onset: 13, drugs: d20 }).facts.get('D').compatible, true);
});

test('5번 AI: 영상은 배제로 답해도 No data, 형식이 틀린 항목은 버린다', () => {
  const ids = CAUSES.map((c) => c.id);
  const p = parseItem5({ alternative_highly_probable: false, causes: [{ id: 'imaging', judgement: 'ruled_out', reason: 'r', confidence: 'High' }, { id: 'hav', judgement: 'ruled_out', reason: 'neg', confidence: 'Medium' }, { id: 'hbv', judgement: 'maybe', reason: '', confidence: 'High' }, { id: 'zzz', judgement: 'ruled_out' }] }, ids);
  assert.deepEqual(p.judgements, { imaging: 'no_data', hav: 'ruled_out' });
  assert.equal(p.highlyProbable, false);
  assert.throws(() => parseItem5({ causes: [] }, ids), /did not judge/);
});

test('7번 AI: 선택지 id만 받는다', () => {
  assert.equal(parseItem7({ option: '7_3', reason: 'doubled', confidence: 'high' }, 'hepatocellular').optionId, '7_3');
  assert.throws(() => parseItem7({ option: '7_9' }, 'hepatocellular'), /valid option/);
});

test('AI 질문 글에 한글이 없고, 환자 번호가 들어가지 않는다', needData, () => {
  const h = patients.find((p) => typeof p.fields.r7_redose_day === 'number') ?? patients[0];
  const f = h.fields;
  const dr = [{ name: 'Drug A', label: 'Drug A', category: 'hepatotoxic', grade: 'A', first: 1, last: 2 }];
  const reqs = [
    buildItem4Request({ versionId: 'hepatocellular', onset: f.onset_day, drugs: dr }),
    buildItem5Request({ fields: f, causes: CAUSES }),
    buildItem7Request({ versionId: versionForInjury(f.injury_type), fields: f, drugsBefore: dr, drugsAtRedose: dr })
  ];
  for (const r of reqs) {
    const text = `${r.system}\n${r.user}\n${JSON.stringify(r.schema)}`;
    assert.ok(!HAN.test(text), '한글 없음');
    assert.ok(!text.includes(h.study_id), '환자 번호 없음');
  }
  assert.equal(reqs[1].schema.properties.causes.items.properties.id.enum.length, 12);
});

test('AI 답이 {id: {...}} 모양이어도 읽는다 (schema를 지키지 않는 모델 대비)', () => {
  const q = parseItem5({ causes: { hav: { judgement: 'ruled_out', reason: 'neg', confidence: 'High' } } }, ['hav', 'hbv']);
  assert.deepEqual(q.judgements, { hav: 'ruled_out' });
});

// 논문(Danan & Teschke 2016, Table 2·3)의 문구를 그대로 쓰는지. 의도한 차이는 아래 주석에 적었다.
test('선택지 문구가 논문 표와 같다 (논문 행 문구 그대로)', () => {
  const h = optionsFor('hepatocellular'), c = optionsFor('cholestatic');
  const labels = (o, k) => o[k].map((x) => x.label);
  // 1번: 논문에 없는 마지막 'Not applicable'(마스터 파일 규칙)은 제외하고 비교. 담즙정체형의 '중단 후' 행은 논문 페이지에 일수가 빠져 있어 간세포형과 같은 구조로 썼다.
  assert.deepEqual(labels(h, '1').slice(0, 2), ['5–90 days (rechallenge: 1–15 days)', '<5 or >90 days (rechallenge: >15 days)']);
  assert.deepEqual(labels(c, '1').slice(0, 2), ['5–90 days (rechallenge: 1–90 days)', '<5 or >90 days (rechallenge: >90 days)']);
  assert.match(labels(h, '1')[2], /≤15 days \(except for slowly metabolized chemicals: >15 days\)/);
  assert.deepEqual(labels(h, '2'), ['Decrease ≥ 50% within 8 days', 'Decrease ≥ 50% within 30 days', 'No information or continued drug use', 'Decrease ≥ 50% after the 30th day', 'Decrease < 50% after the 30th day or recurrent increase']);
  assert.deepEqual(labels(c, '2'), ['Decrease ≥ 50% within 180 days', 'Decrease < 50% within 180 days', 'No information, persistence, increase, or continued drug/herb use']);
  assert.deepEqual(labels(h, '3_alcohol'), ['Alcohol use (current drinks/d: >2 for women, >3 for men)', 'Alcohol use (current drinks/d: ≤2 for women, ≤3 for men)']);
  assert.deepEqual(labels(h, '3_age'), ['Age ≥ 55 years', 'Age < 55 years']);
  assert.equal(labels(c, '3_pregnancy')[0], 'Pregnancy');
  assert.deepEqual(labels(h, '4'), ['None or no information', 'Concomitant drug/herb with incompatible time to onset', 'Concomitant drug/herb with compatible or suggestive time to onset', 'Concomitant drug/herb known as hepatotoxin and with compatible or suggestive time to onset', 'Concomitant drug/herb with evidence for its role in this case (positive rechallenge or validated test)']);
  assert.deepEqual(labels(h, '5'), ['All causes—groups I and II—reasonably ruled out', 'The 7 causes of group I ruled out', '6 or 5 causes of group I ruled out', 'Less than 5 causes of group I ruled out', 'Alternative cause highly probable']);
  assert.deepEqual(labels(h, '6'), ['Reaction labelled in the product characteristics', 'Reaction published but unlabelled', 'Reaction unknown']);
  assert.deepEqual(labels(h, '7'), ['Doubling of ALT with the drug/herb alone, provided ALT below 5N before reexposure', 'Doubling of ALT with the drug(s)/herb(s) already given at the time of first reaction', 'Increase of ALT but less than N in the same conditions as for the first administration', 'Other situations']);
  assert.equal(labels(c, '7')[0], 'Doubling of ALP with the drug/herb alone, provided ALP below 2N before reexposure');
  // 문항 제목
  const t = (v) => Object.fromEntries(itemsFor(v).map((i) => [i.id, i.title]));
  assert.equal(t('hepatocellular')['2'], 'Course of ALT after cessation of the drug/herb');
  assert.equal(t('cholestatic')['2'], 'Course of ALP after cessation of the drug/herb');
  assert.equal(t('hepatocellular')['4'], 'Concomitant drug(s)/herb(s)');
  assert.equal(t('cholestatic')['4'], 'Concomitant use of drug(s)/herb(s)');
  assert.equal(CAUSES.length, 12);
  assert.equal(CAUSES.find((x) => x.id === 'alcohol').label, 'Alcoholism (AST/ALT ≥ 2)');
});

test('2번 간세포형: 30일 뒤에 50% 줄었으면 논문의 "after the 30th day" 행, 자료가 없으면 "No information" 행', needData, () => {
  const base = patients.find((p) => p.fields.injury_type === 'HEPATOCELLULAR').fields;
  assert.equal(prefill({ ...base, r2_days_to_fall50: 45 }, 'hepatocellular')['2'].optionId, '2_h0b');
  assert.equal(prefill({ ...base, r2_days_to_fall50: '자료없음' }, 'hepatocellular')['2'].optionId, '2_h0');
  assert.equal(prefill({ ...base, r2_days_to_fall50: 8 }, 'hepatocellular')['2'].optionId, '2_h3');
});

// ---------- 2번: 스테로이드·UDCA (논문 5.3.2) ----------
import { maskingKind, maskingUse, dechallengeWindow } from './steroids.js';

test('스테로이드·UDCA 이름 찾기: 전신 약만, 흡입·바르는 약과 무기질 코르티코이드는 제외', () => {
  for (const n of ['dexamethasone', 'methylprednisolone', 'prednisolone', 'hydrocortisone', 'triamcinolone', 'budesonide', 'betamethasone']) assert.equal(maskingKind(n), 'steroid', n);
  for (const n of ['ursodeoxycholate', 'pancreatin + simethicone + ursodeoxycholate', 'ursodiol']) assert.equal(maskingKind(n), 'udca', n);
  for (const n of ['fluticasone + formoterol', 'mometasone', 'clobetasol', 'fludrocortisone', 'atorvastatin', '[GODE-C] 7 ingredients']) assert.equal(maskingKind(n), null, n);
});

test('수치가 떨어진 기간 안에 쓴 스테로이드·UDCA만 센다', () => {
  const comed = [
    { name: 'methylprednisolone', label: 'methylprednisolone', ranges: [[92, 105], [113, 177]] },
    { name: 'prednisolone', label: 'prednisolone', ranges: [[42, 57]] }, // 최고일 전에 끝남
    { name: 'dexamethasone', label: 'dexamethasone', ranges: [[168, 168]] }, // 한참 뒤
    { name: 'atorvastatin', label: 'atorvastatin', ranges: [[0, 200]] }
  ];
  const win = dechallengeWindow({ r2_peak_day: 92, r2_fall50_day: 103 }, 30);
  assert.deepEqual(win, { from: 92, to: 103 });
  const m = maskingUse(comed, win.from, win.to);
  assert.deepEqual(m.map((x) => [x.name, x.first, x.last]), [['methylprednisolone', 92, 103]]);
  assert.deepEqual(dechallengeWindow({ r2_peak_day: 92, r2_fall50_day: '감소없음' }, 30), { from: 92, to: 122 }, '줄지 않았으면 점수를 주는 기간(30일)까지');
  assert.deepEqual(dechallengeWindow({ r2_peak_day: 10, r2_fall50_day: 400 }, 180), { from: 10, to: 190 });
});

test('2번 자동 채움: 수치가 떨어진 기간에 스테로이드를 썼으면 +3·+2 대신 0점("No information")', needData, () => {
  const p = patients.find((x) => x.study_id === 'P0563');
  const f = p.fields; // 간세포형, 최고일 92, 50% 감소 103(11일 뒤) -> 스테로이드 없이는 +2
  const without = prefill(f, 'hepatocellular', { comed: [] })['2'];
  assert.equal(without.optionId, '2_h2');
  const comed = [{ name: 'methylprednisolone', label: 'methylprednisolone', ranges: [[92, 105]] }];
  const withSteroid = prefill(f, 'hepatocellular', { comed })['2'];
  assert.equal(withSteroid.optionId, '2_h0');
  assert.ok(withSteroid.basis.some((b) => /methylprednisolone \(days 92 to 103\)/.test(b)));
  assert.ok(withSteroid.basis.some((b) => /fall alone would give: Decrease ≥ 50% within 30 days/.test(b)));
  assert.ok(withSteroid.alerts.some((a) => /only 0 points/.test(a)));
  // 다른 탭(이 환자의 유형이 아닌 버전)에서는 채우지 않으므로 건드리지 않는다
  assert.equal(prefill(f, 'cholestatic', { comed })['2'].optionId, null);
  // 기간 밖의 스테로이드는 영향이 없다
  assert.equal(prefill(f, 'hepatocellular', { comed: [{ name: 'dexamethasone', label: 'dexamethasone', ranges: [[168, 168]] }] })['2'].optionId, '2_h2');
  // 확정할 때: +2로 바꾸려면 이유가 필요하다
  const prefilled = { '2': withSteroid };
  assert.match(confirmBlocker('hepatocellular', '2', { '2': { optionId: '2_h2' } }, prefilled), /Write the reason/);
});

test('3번: 판단 불가는 요인마다. 그 요인만 0점이고 나머지는 합산한다', () => {
  const V = 'cholestatic';
  const items = {
    '3_alcohol': { optionId: null, cannotJudge: true, reason: 'drinks per day unknown' },
    '3_age': { optionId: '3_age_1' }, '3_pregnancy': { optionId: '3_preg_0' }, '3': {}
  };
  assert.equal(cardScore(V, '3', items), 1);
  assert.equal(confirmBlocker(V, '3', items, {}), null);
  // 판단 불가로 표시한 요인에는 이유가 필요하다
  assert.match(confirmBlocker(V, '3', { ...items, '3_alcohol': { cannotJudge: true } }, {}), /reason.*Alcohol use/);
  // 표시하지 않은 빈 요인이 있으면 확정할 수 없다
  assert.match(confirmBlocker(V, '3', { ...items, '3_alcohol': { optionId: null } }, {}), /Answer all risk factors/);
  // 미리 채운 값을 바꾼 요인은 이유가 필요하고, 판단 불가 요인은 바꾼 것으로 보지 않는다
  assert.match(confirmBlocker(V, '3', items, { '3_age': { optionId: '3_age_0' } }), /changed/);
  assert.equal(confirmBlocker(V, '3', items, { '3_alcohol': { optionId: '3_alc_0' } }), null);
});

test('3번: 예전에 문항 전체를 판단 불가로 저장한 평가는 요인마다 표시한 것으로 옮긴다', () => {
  const old = {
    '3_alcohol': { optionId: null }, '3_age': { optionId: '3_age_1' }, '3_pregnancy': { optionId: '3_preg_0' },
    '3': { confirmed: true, cannotJudge: true, reason: 'no chart' }
  };
  const items = migrateItem3('cholestatic', old);
  assert.equal(cardScore('cholestatic', '3', items), 0);
  for (const p of ['3_alcohol', '3_age', '3_pregnancy']) assert.deepEqual([items[p].cannotJudge, items[p].reason], [true, 'no chart']);
  assert.deepEqual(items['3'], { confirmed: true, cannotJudge: false, reason: '' });
  assert.equal(migrateItem3('cholestatic', items), items, '이미 옮긴 것은 그대로');
});
