// xlsx 읽기와 "서버로 아무것도 보내지 않는다"는 조건을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { readXlsx, rowsToTsv, excelSerialToString } from './xlsx.js';
import { isMasterRows, parseMaster } from './master.js';

/** 작은 xlsx를 직접 만든다 (공유 문자열, 인라인 문자열, 날짜 서식, XML 이스케이프 포함) */
async function makeXlsx() {
  const z = new JSZip();
  z.file('xl/workbook.xml', '<workbook xmlns:r="x"><sheets><sheet name="표 1" sheetId="1" r:id="rId1"/><sheet name="두번째" sheetId="2" r:id="rId2"/></sheets></workbook>');
  z.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Type="t" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="t" Target="/xl/worksheets/sheet2.xml"/></Relationships>');
  z.file('xl/sharedStrings.xml', '<sst><si><t>patient_no</t></si><si><t>drug &amp; dose</t></si><si><r><t>re</t></r><r><t xml:space="preserve">d </t></r><rPh><t>ㄱ</t></rPh></si><si><t/></si></sst>');
  z.file('xl/styles.xml', '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>');
  z.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>when</t></is></c><c r="E1" t="s"><v>2</v></c></row>' +
    '<row r="2"><c r="A2"><v>7</v></c><c r="B2" t="s"><v>3</v></c><c r="C2" s="1"><v>43831</v></c><c r="D2" s="2"><v>44197.5</v></c><c r="E2" t="b"><v>1</v></c></row>' +
    '</sheetData></worksheet>');
  z.file('xl/worksheets/sheet2.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c></row></sheetData></worksheet>');
  return z.generateAsync({ type: 'uint8array' });
}

test('xlsx: 시트 이름, 공유 문자열(이스케이프, 서식 조각, 발음 표기 제외), 날짜, 열 건너뜀', async () => {
  const sheets = await readXlsx(await makeXlsx());
  assert.deepEqual(sheets.map((s) => s.name), ['표 1', '두번째']);
  const [r1, r2] = sheets[0].rows;
  assert.equal(r1[0], 'patient_no');
  assert.equal(r1[1], 'drug & dose');
  assert.equal(r1[2], 'when');
  assert.equal(r1[4], 'red ', '서식 조각을 이어 붙이고 발음 표기(rPh)는 뺀다');
  assert.equal(r1[3], undefined, '건너뛴 열은 비어 있음');
  assert.equal(r2[0], '7');
  assert.equal(r2[1], '', '빈 공유 문자열');
  assert.equal(r2[2], '2020-01-01', '날짜 서식(14)은 날짜로');
  assert.equal(r2[3], '2021-01-01 12:00:00', '사용자 정의 날짜 서식도 날짜로');
  assert.equal(r2[4], 'TRUE');
  assert.equal(sheets[1].rows[0][0], 'x', '절대 경로 Target');
});

test('xlsx: 날짜 일련번호와 TSV 변환', () => {
  assert.equal(excelSerialToString(25569), '1970-01-01');
  assert.equal(excelSerialToString(43831), '2020-01-01');
  assert.equal(rowsToTsv([['a', 'b'], ['1', null, 'x\ty']]), 'a\tb\t\n1\t\tx y');
});

test('xlsx: xlsx가 아닌 파일은 알아듣게 거절', async () => {
  await assert.rejects(() => readXlsx(new TextEncoder().encode('patient_no\tdrug\n1\tA')));
  const z = new JSZip(); z.file('hello.txt', 'x');
  await assert.rejects(() => readXlsx(await_(z)), /xlsx/);
});
async function await_(z) { return z.generateAsync({ type: 'uint8array' }); }

test('마스터 형식 판별과 시계열 파싱', () => {
  const header = ['study_id', 'onset_day', 'ici_series', 'alt_series', 'comed_series', 'fluid_series', 'dx_series', 'death_day', 'age'];
  const rows = [header, ['P0002', '52', 'Nivolumab:0,14|Ipilimumab:0', '-3=0.5;5=2.25', 'a + b:-5~-1,10|[X] 2 ingredients:7', '', 'VZV:-4,-2', '해당없음', '71']];
  assert.equal(isMasterRows(rows), true);
  assert.equal(isMasterRows([['patient_no', 'drug_name']]), false, 'CDM 업로드 파일은 마스터가 아님');
  const [p] = parseMaster(rows);
  assert.deepEqual(p.series.alt, [[-3, 0.5], [5, 2.25]]);
  assert.deepEqual(p.series.ici, [{ name: 'Nivolumab', days: [0, 14] }, { name: 'Ipilimumab', days: [0] }]);
  assert.deepEqual(p.series.comed, [{ name: 'a + b', ranges: [[-5, -1], [10, 10]] }, { name: '[X] 2 ingredients', ranges: [[7, 7]] }]);
  assert.deepEqual(p.series.dx, [{ name: 'VZV', days: [-4, -2] }]);
  assert.equal(p.fields.onset_day, 52);
  assert.equal(p.fields.age, 71);
  assert.equal(p.fields.death_day, '해당없음', '"해당없음"은 숫자로 바꾸지 않고 그대로 둔다');
  assert.equal('alt_series' in p.fields, false);
  assert.throws(() => parseMaster([['a', 'b']]), /not a RUCAM master file/);
});

// ---- 서버로 아무것도 보내지 않는다 ----
// 환자 자료를 다루는 코드(cohort/, /result 화면, 업로드 화면)에는 네트워크 호출이 없어야 한다.
// 예외는 환자와 무관한 공개 파일 livertox_grades.json을 "받아오는" fetch 한 곳뿐이다.
const SRC = fileURLToPath(new URL('../../', import.meta.url));
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}
test('환자 자료 코드에 서버 전송(fetch, XHR, sendBeacon, WebSocket, form 전송)이 없다', () => {
  const files = [
    ...walk(path.join(SRC, 'lib/cohort')),
    path.join(SRC, 'routes/result/+page.svelte'),
    path.join(SRC, 'routes/+page.svelte')
  ].filter((f) => /\.(js|svelte)$/.test(f) && !f.endsWith('.test.js'));
  assert.ok(files.length >= 10, '검사 대상 파일이 너무 적음');
  const FORBIDDEN = /\b(fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource)\b|<form\b|method=["']post/i;
  const hits = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (FORBIDDEN.test(line.replace(/\/\/.*$/, ''))) hits.push(`${path.relative(SRC, f)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.equal(hits.length, 1, `허용된 fetch 1곳 외에 네트워크 호출이 있음:\n${hits.join('\n')}`);
  assert.match(hits[0], /routes\/result\/\+page\.svelte.*fetch\('\/livertox_grades\.json'\)/, '유일한 호출은 LiverTox 등급표 받기여야 함');
});

test('환자 번호가 주소(서버로 전송됨)에 들어가지 않는다: 동적 경로와 서버 로드가 없다', () => {
  const routes = path.join(SRC, 'routes');
  const dynamic = walk(routes).filter((f) => /[\\/]\[[^\]]+\][\\/]/.test(f));
  assert.deepEqual(dynamic, [], '[id] 같은 동적 경로가 있으면 환자 번호가 서버로 전달된다');
  const serverFiles = walk(path.join(routes, 'result')).filter((f) => /\+(page|layout)?\.?server\.js$/.test(f));
  assert.deepEqual(serverFiles, []);
  assert.equal(fs.existsSync(path.join(SRC, 'lib/server')), false, '서버 전용 환자 자료 폴더가 없어야 함');
});
