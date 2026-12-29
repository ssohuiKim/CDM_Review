// 리팩터 검증: git HEAD에 있던 "원래" 화면 코드를 그대로 잘라 실행한 결과와,
// 새 모듈(patientFacts.js)의 결과가 환자 60명 전원에서 완전히 같은지 비교한다.
import { execSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPatients } from '../lib/loadPatients.mjs';
import { ICI_LIST, classifyDrugs, computeChartFacts, buildAiPatientData } from '../../frontend/src/lib/patientFacts.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ref = process.env.BASE_REF || 'HEAD';
const show = f => execSync(`git -C ${root} show ${ref}:${f}`, { encoding: 'utf8', maxBuffer: 1 << 26 });
const between = (src, start, end, what) => {
  const a = src.indexOf(start); const b = src.indexOf(end, a + 1);
  if (a < 0 || b < 0) throw new Error(`원본에서 구간을 못 찾음: ${what}`);
  return src.slice(a, b);
};
const quiet = { log() {}, warn() {}, error() {} };

const drugChart = show('frontend/src/lib/DrugChart.svelte');
const survey = show('frontend/src/lib/survey.svelte');
const whoSurvey = show('frontend/src/lib/WhoUmcSurvey.svelte');

// ── 원본에서 코드 조각 추출 ──
const initText = between(drugChart, 'newDrugExposureDates = data.map', 'const cellWidth = boxWidth + spacingX;', 'initializeData');
const colorIciText = between(drugChart, 'const colorICI = () => {', '// 이름 기준 고유 집계로 비율 그리기', 'colorICI');
const classifyText = between(drugChart, 'function classifyDrugs(data) {', '// 약물명의 최대 길이를 기준으로 동적 margin 계산', 'classifyDrugs');
const fallbackText = between(survey, 'function extractGradeChanges(records) {', '/**\n     * Toggle reasoning modal', 'fallbacks');
// 원본의 마지막 줄(worker에 요청하는 호출)은 잘려 나가므로, 그 자리에서 aiPatientData를 받아 낸다
const prepBody = (src, endCall) => between(src, 'const records = patientData[selectedPatient];', endCall, 'prep')
  .replace(/\$chartComputedData/g, 'CHART').replace(/\$drugClassification/g, 'CLASS') + 'capture(aiPatientData);';

const oldChart = new Function('data', 'ICI_LIST', 'ctx', 'console', 'chartComputedData', `
  let newDrugExposureDates=[], days=[], dayNums=[], drugConceptIds=[], uniqDrugIds=[], drugNames=[], ICI_lasting=[],
      measurementDates=[], grades=[], diagnosisGroup='', gender='', age=null, firstDate, lastDate, totalDays=0,
      ICI_lasting_end, drugExposureDateEnd;
  const dynamicMarginRight=120, boxWidth=5, boxHeight=14, spacingY=1, ICI_start=137, cellWidth=7;
  ${initText}
  ${colorIciText}
  colorICI();
`);
const oldClassify = new Function('data', 'ICI_LIST', 'drugClassification', 'console', `
  let toxic=[], toxicIds=[], safeDrugs=[], safeDrugIds=[], toxicIndexMap=new Map();
  function calculateDynamicMargin() {}
  ${classifyText}
  classifyDrugs(data);
`);
const oldPrep = (src, endCall, withFallbacks) => new Function('patientData', 'selectedPatient', 'CHART', 'CLASS', 'console', 'alert', 'capture', `
  ${withFallbacks ? fallbackText : ''}
  return (async () => { ${prepBody(src, endCall)} })();
`);
const oldNaranjoPrep = oldPrep(survey, 'await naranjoWorkerManager.requestReasoning(selectedPatient, aiPatientData);', true);
const oldWhoPrep = oldPrep(whoSurvey, 'await whoUmcWorkerManager.requestReasoning(selectedPatient, aiPatientData);', false);

// ── 비교 ──
const { grouped } = await loadPatients(process.env.DATA || `${process.env.HOME}/Downloads/druglab_diagnosis_260407_tsv.tsv`);
const ctxStub = new Proxy({}, { get: () => () => {}, set: () => true });
const emptyChart = { totalDays: 0, iciExposurePeriods: {}, gradeChanges: [], allGradeData: [], iciDrugs: [] };   // duckdb.js 스토어 기본값
const emptyClass = { toxic: [], toxicIds: [], safe: [], safeIds: [], toxicIdToIngredient: {} };

let failures = 0, checks = 0;
const eq = (label, a, b) => {
  checks++;
  if (!isDeepStrictEqual(a, b) || JSON.stringify(a) !== JSON.stringify(b)) {
    failures++; if (failures <= 5) console.log(`✗ 불일치: ${label}\n  원본: ${JSON.stringify(a).slice(0, 300)}\n  신규: ${JSON.stringify(b).slice(0, 300)}`);
  }
};
for (const pt of Object.keys(grouped).sort((a, b) => a - b)) {
  const rows = grouped[pt];
  let oc; oldChart(rows, ICI_LIST, ctxStub, quiet, { set: v => { oc = v; } });
  let ocl; oldClassify(rows, ICI_LIST, { set: v => { ocl = v; } }, quiet);
  const nc = computeChartFacts(rows);
  const { toxicIndexMap, ...ncl } = classifyDrugs(rows);
  eq(`환자 ${pt} chartFacts`, oc, nc);
  eq(`환자 ${pt} classifyDrugs`, { toxic: ocl.toxic, toxicIds: ocl.toxicIds, safe: ocl.safe, safeIds: ocl.safeIds, toxicIdToIngredient: ocl.toxicIdToIngredient }, ncl);
  for (const [name, chart, cls] of [['정상경로', oc, ocl], ['fallback경로', emptyChart, emptyClass]]) {
    for (const [variant, oldFn] of [['naranjo', oldNaranjoPrep], ['whoUmc', oldWhoPrep]]) {
      let got; await oldFn({ [pt]: rows }, pt, chart, cls, quiet, () => {}, v => { got = v; });
      eq(`환자 ${pt} ${variant} ${name}`, got, buildAiPatientData(rows, chart, cls, variant));
    }
  }
}
console.log(failures ? `✗ ${failures}/${checks} 불일치` : `✓ 전부 일치 (환자 ${Object.keys(grouped).length}명, 비교 ${checks}건, 기준: git ${ref})`);
process.exit(failures ? 1 : 0);
