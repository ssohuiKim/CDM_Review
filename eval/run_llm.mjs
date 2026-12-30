// 평가용 실행기: 사이트에 있던 코드(patientFacts.js + OllamaClient/WhoUmcClient)로 환자별 AI 답변을 받는다.
// OllamaClient/WhoUmcClient는 사이트에서 제거되어 eval/lib/site_ai/ 에 복사본이 있다 (README 참고).
// 사용: node run_llm.mjs --survey=naranjo --patients=31-60 --repeats=3 --out=outputs/base_naranjo.jsonl [--dry]
//  --dry: LLM을 호출하지 않고 프롬프트만 저장한다(코드가 미리 계산한 결론을 읽어 내는 용도).
import fs from 'node:fs';
import path from 'node:path';
import { loadPatients } from './lib/loadPatients.mjs';
import { stripVerdicts } from './lib/stripVerdicts.mjs';
import { buildB3Messages } from './lib/promptB3.mjs';
import { classifyDrugs, computeChartFacts, buildAiPatientData } from '../frontend/src/lib/patientFacts.js';

const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.length ? v.join('=') : true]; }));
const survey = args.survey || 'naranjo';
const [lo, hi] = (args.patients || '31-60').split('-').map(Number);
const repeats = Number(args.repeats || 1);
const endpoint = args.endpoint || 'http://192.168.100.30:15465/api/ollama';
const outFile = args.out || `outputs/${survey}.jsonl`;
const dry = !!args.dry;
const b3 = args.prompt === 'b3';          // B3: 질문 + 타임라인만
const strip = args.strip === 'verdicts';   // B1: 코드의 판정 줄을 프롬프트에서 제거
const data = args.data || `${process.env.HOME}/Downloads/druglab_diagnosis_260407_tsv.tsv`;

// 클라이언트 코드는 상대 경로('/api/ollama')로 호출하므로 실제 주소로 바꿔 준다. 요청 본문은 저장용으로 가로챈다.
const realFetch = globalThis.fetch; let lastBody = null;
globalThis.fetch = async (url, opts) => {
  if (String(url) === '/api/ollama') {
    const body = JSON.parse(opts.body);
    if (strip) for (const m of body.messages) if (m.role === 'user') m.content = stripVerdicts(m.content);
    lastBody = body;
    opts = { ...opts, body: JSON.stringify(body) };
    if (dry) return new Response(JSON.stringify({ choices: [{ message: { content: '{"answers":[]}' } }] }), { status: 200 });
    url = endpoint;
  }
  return realFetch(url, opts);
};
const realLog = console.log; console.log = () => {}; console.error = () => {}; console.warn = () => {};
const say = s => process.stdout.write(s + '\n');

const { getNaranjoReasoning } = await import('./lib/site_ai/OllamaClient.js');
const { getWhoUmcReasoning } = await import('./lib/site_ai/WhoUmcClient.js');
const { OLLAMA_CONFIG } = await import('./lib/site_ai/config.js');
// B3는 클라이언트의 프롬프트 생성기를 쓰지 않고, 같은 요청 형식(모델·온도·top_p)으로 직접 호출한다
async function callB3(rows) {
  const messages = buildB3Messages(rows); lastBody = { messages };
  const native = args.api === 'native';   // ollama 기본 API(/api/chat): 컨텍스트 길이·추론(thinking) 지정 가능
  try {
    const body = native
      ? { model: args.model, messages, stream: false, think: args.think === 'true', keep_alive: args.keep_alive || '2m',
          options: { num_ctx: Number(args.num_ctx || 16384), temperature: 0.1, top_p: 0.9, num_predict: Number(args.num_predict || 4096) } }
      : { model: args.model || OLLAMA_CONFIG.model, messages, temperature: 0.1, max_tokens: OLLAMA_CONFIG.maxTokens, top_p: 0.9 };
    const r = await realFetch(native ? `${endpoint}/api/chat` : endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(OLLAMA_CONFIG.timeout), body: JSON.stringify(body) });
    if (!r.ok) return { success: false, error: `HTTP ${r.status}` };
    const j = await r.json();
    const raw = (native ? j.message?.content : j.choices?.[0]?.message?.content) ?? '';
    const m = raw.replace(/```json|```/g, '').match(/\{[\s\S]*\}/);
    const extra = native ? { thinkingChars: (j.message?.thinking || '').length, evalCount: j.eval_count, tokPerSec: j.eval_count / (j.eval_duration / 1e9) } : {};
    try { return { success: true, data: JSON.parse(m[0]), rawResponse: raw, ...extra }; } catch { return { success: true, data: { parseError: true, answers: [] }, rawResponse: raw, ...extra }; }
  } catch (e) { return { success: false, error: e.message }; }
}
const call = b3 ? null : (survey === 'naranjo' ? getNaranjoReasoning : getWhoUmcReasoning);

const { grouped } = await loadPatients(data);
fs.mkdirSync(path.dirname(outFile), { recursive: true });
const done = new Set(fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8').split('\n').filter(Boolean).map(l => { const r = JSON.parse(l); return `${r.patient}:${r.repeat}`; }) : []);

const code = { yes: 'Y', no: 'N', unknown: 'D' };
const letter = a => code[String(a ?? '').toLowerCase().trim()] ?? '?';
// 프롬프트에 들어 있는 "코드가 미리 계산한 결론"을 읽는다 (Q5는 한 문장 요약)
function codeVerdict(prompt) {
  const seg = n => { const i = prompt.indexOf(`Q${n} HELPER (pre-computed`); return i < 0 ? '' : prompt.slice(i, (prompt.indexOf('HELPER (pre-computed', i + 20) + 1 || prompt.length + 1) - 1); };
  const concl = n => (seg(n).match(/OVERALL CONCLUSION: (YES|NO|Unknown)/) || [])[1];
  const q5 = seg(5);
  const orD = x => (x === '?' ? 'D' : x);   // 해당 helper 블록이 없으면(재투여 없음 등) 프롬프트 규칙상 Unknown
  return {
    q3: orD(letter(concl(3))), q4: orD(letter(concl(4))),
    q5: /OVERALL SUMMARY:.*→ YES/.test(q5) ? 'Y' : /OVERALL SUMMARY:.*→ NO/.test(q5) || /No toxic drugs exist/.test(q5) ? 'N' : 'D',
  };
}

for (let pt = lo; pt <= hi; pt++) {
  const rows = grouped[String(pt)];
  const aiData = buildAiPatientData(rows, computeChartFacts(rows), classifyDrugs(rows), survey === 'naranjo' ? 'naranjo' : 'whoUmc');
  for (let rep = 0; rep < repeats; rep++) {
    if (done.has(`${pt}:${rep}`)) continue;
    const t0 = Date.now();
    const res = b3 ? await callB3(rows) : await call(aiData);
    const body = lastBody; const user = body?.messages?.find(m => m.role === 'user')?.content || '';
    if (rep === 0) fs.writeFileSync(`outputs/prompts/${survey}_${pt}${b3 ? ".b3" : strip ? ".b1" : ""}.txt`, `# system\n${body?.messages?.[0]?.content}\n\n# user\n${user}\n`);
    const answers = {}; for (const a of res.data?.answers || []) answers[`q${a.question}`] = { a: letter(a.answer), conf: a.confidence };
    const rec = { survey, patient: pt, repeat: rep, success: res.success, error: res.error, parseError: res.data?.parseError, answers, codeVerdict: survey === 'naranjo' ? codeVerdict(user) : undefined, sec: (Date.now() - t0) / 1000, tokPerSec: res.tokPerSec, evalCount: res.evalCount, thinkingChars: res.thinkingChars, raw: dry ? undefined : res.rawResponse };
    fs.appendFileSync(outFile, JSON.stringify(rec) + '\n');
    say(`환자 ${pt} #${rep} ${res.success ? 'ok' : 'FAIL ' + res.error} ${rec.sec.toFixed(1)}s ` + (dry ? JSON.stringify(rec.codeVerdict) : ['q3', 'q4', 'q5'].map(q => answers[q]?.a ?? '-').join('')));
  }
}
say('완료');
