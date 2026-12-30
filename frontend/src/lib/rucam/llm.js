// "Using AI": 4번(병용약), 5번(대체 원인), 7번(재투여) 답을 평가자 PC의 Ollama에게 묻는다.
//
// 보내는 곳은 이 컴퓨터의 Ollama(localhost)뿐이다. 서버로는 아무것도 보내지 않는다.
// 그래서 주소가 loopback(localhost, 127.0.0.1, ::1)이 아니면 호출하지 않는다.
// 답은 Ollama의 JSON schema 형식 출력으로 받고, 허용된 값인지 다시 검사한다.
import { optionsFor, CAUSES, JUDGEMENTS, VERSIONS } from './criteria.js';
import { causeEvidence, show } from './evidence.js';

export const DEFAULT_ENDPOINT = 'http://localhost:11434';
// 어디서 AI를 돌릴지.
//   'server' = 이 웹툴을 호스팅하는 서버의 Ollama (/api/ai 중계). 임시 호스팅 기간에만 쓴다. 질문에 환자 자료가 들어 있어 서버를 거친다.
//   'local'  = 평가자 컴퓨터의 Ollama. 서버로 아무것도 가지 않는다. 정식 배포에서는 이쪽을 기본으로 한다.
export const DEFAULT_BACKEND = 'server';
export const BACKENDS = { server: 'Lab server (temporary hosting)', local: 'This computer (Ollama)' };
const SERVER_PATH = '/api/ai';
export const CONFIDENCE = ['High', 'Medium', 'Low'];
const SETTINGS_KEY = 'dili_assist_ai';

// ---------- 설정 (이 브라우저에만 저장하는 편의 값) ----------
const str = (v) => (typeof v === 'string' ? v : '');
export function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return {
      backend: s.backend in BACKENDS ? s.backend : DEFAULT_BACKEND,
      endpoint: str(s.endpoint) || DEFAULT_ENDPOINT,
      serverModel: str(s.serverModel), localModel: str(s.localModel ?? s.model) // 예전 설정(model)은 이 컴퓨터용 모델로
    };
  } catch { return { backend: DEFAULT_BACKEND, endpoint: DEFAULT_ENDPOINT, serverModel: '', localModel: '' }; }
}
export function saveSettings(s) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ backend: s.backend, endpoint: s.endpoint, serverModel: s.serverModel, localModel: s.localModel })); } catch { /* 저장 못 해도 동작에는 지장 없다 */ }
}
/** 지금 고른 곳에서 쓸 모델 이름 */
export const modelOf = (s) => (s.backend === 'server' ? s.serverModel : s.localModel);
export const withModel = (s, model) => ({ ...s, [s.backend === 'server' ? 'serverModel' : 'localModel']: model });

/** 이 컴퓨터 안의 주소인지. 환자 정보가 다른 컴퓨터로 나가지 않게 막는 안전장치다. */
export function isLoopback(endpoint) {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || /^127\.\d+\.\d+\.\d+$/.test(u.hostname);
  } catch { return false; }
}

const base = (endpoint) => endpoint.replace(/\/+$/, '');

const unreachable = (backend, where) => backend === 'server'
  ? `Could not reach ${where}. Try again, or switch to "This computer" in the AI settings.`
  : `Could not reach Ollama at ${where}. Check that Ollama is running on this computer. If this page is not opened from localhost, start Ollama with OLLAMA_ORIGINS set to this page's address.`;

/** 호출할 주소. 'server'는 같은 서버의 /api/ai, 'local'은 이 컴퓨터의 Ollama (loopback만 허용). */
function urls(backend, endpoint) {
  if (backend === 'server') return { chat: SERVER_PATH, tags: SERVER_PATH, where: 'the lab server' };
  if (!isLoopback(endpoint)) throw new Error('AI only runs on this computer. Use a localhost address.');
  return { chat: `${base(endpoint)}/api/chat`, tags: `${base(endpoint)}/api/tags`, where: endpoint };
}

export async function listModels(backend, endpoint, signal) {
  const u = urls(backend, endpoint);
  let res;
  try { res = await fetch(u.tags, { signal }); } catch { throw new Error(unreachable(backend, u.where)); }
  if (!res.ok) throw new Error(backend === 'server' ? 'The lab server could not list its AI models. Is Ollama running there?' : `Ollama answered ${res.status} when listing models.`);
  return ((await res.json()).models ?? []).map((m) => m.name).sort();
}

/** Ollama에 질문 하나를 보내고 JSON 객체를 돌려준다. */
export async function chatJson({ backend = DEFAULT_BACKEND, endpoint, model, system, user, schema, signal, timeoutMs = 300000 }) {
  const u = urls(backend, endpoint);
  if (!model) throw new Error('Choose a model in the AI settings.');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error('timeout')), timeoutMs);
  signal?.addEventListener('abort', () => ctl.abort(signal.reason));
  const body = (think) => JSON.stringify({
    model, stream: false, format: schema, ...(think ? {} : { think: false }),
    options: { temperature: 0, num_ctx: 8192 },
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }]
  });
  try {
    let res;
    try { res = await fetch(u.chat, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body(false), signal: ctl.signal }); }
    catch (e) { if (ctl.signal.aborted) throw new Error(ctl.signal.reason?.message === 'timeout' ? 'The model took too long to answer.' : 'Stopped.'); throw new Error(unreachable(backend, u.where)); }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (/think/i.test(text)) { // 생각 끄기를 모르는 모델이면 그 옵션 없이 다시
        res = await fetch(u.chat, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body(true), signal: ctl.signal });
        if (!res.ok) throw new Error(`Ollama error ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
      } else throw new Error(`Ollama error ${res.status}: ${text.slice(0, 200)}`);
    }
    const content = (await res.json())?.message?.content ?? '';
    try { return JSON.parse(content); } catch { throw new Error('The model did not return valid JSON.'); }
  } finally { clearTimeout(timer); }
}

// ---------- 공통 ----------
const confidenceOf = (c) => CONFIDENCE.find((x) => x.toLowerCase() === String(c ?? '').toLowerCase()) ?? 'Low';
const reasonOf = (r) => String(r ?? '').trim().slice(0, 600);
const SHARED_RULES =
  'Use only the data given below. A missing record is not a negative result. Days are counted from the first ICI dose, and onset is the day liver injury began. ' +
  'Answer with JSON only. Keep every reason to one or two short sentences, and set confidence to High, Medium or Low (use Low when the data are thin).';
/** 모델이 schema와 다르게 {id: {...}} 모양으로 답하는 경우도 받아 준다. */
function rowsOf(json, key) {
  if (Array.isArray(json?.[key])) return json[key];
  if (Array.isArray(json)) return json;
  const map = json?.[key] && typeof json[key] === 'object' ? json[key] : json;
  return map && typeof map === 'object' ? Object.entries(map).filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v)).map(([id, v]) => ({ id, ...v })) : [];
}
const CONF_SCHEMA = { type: 'string', enum: CONFIDENCE };

// ---------- 4번: 병용약 ----------
// 논문의 4번 행 하나를 고른다: 병용약 전체를 보고 "가장 심각하게 해당하는 행".
const ROW_RANK = { '4_inc': 0, '4_m1': 1, '4_m2': 2 };
const ROW_NAME = { '4_inc': 'Incompatible time to onset (0)', '4_m1': 'Compatible or suggestive time to onset (−1)', '4_m2': 'Known hepatotoxin with compatible time to onset (−2)' };

export function buildItem4Request({ versionId, onset, drugs }) {
  const limit = VERSIONS[versionId].limitDays;
  const ids = new Map(), facts = new Map();
  const list = drugs.map((d, i) => {
    const id = `d${i + 1}`;
    ids.set(id, d.name);
    // 일수 계산은 모델에게 맡기지 않고 여기서 정해 알려 준다 (작은 모델은 날짜 비교를 자주 틀린다)
    const compatible = onset - d.last <= limit;
    facts.set(d.name, { compatible, category: d.category, since: onset - d.last, label: d.label ?? d.name });
    return {
      id, drug: d.label ?? d.name,
      time_to_onset: compatible ? 'compatible' : 'incompatible',
      livertox_grade: d.grade ?? 'Not in list', livertox_class: d.category,
      first_use_day: d.first, last_use_day_up_to_onset: d.last,
      days_from_last_use_to_onset: onset - d.last
    };
  });
  const system =
    'You help a clinician fill in item 4 (concomitant drugs) of the updated RUCAM (Danan and Teschke, 2016) for liver injury after immune checkpoint inhibitor (ICI) therapy. ' +
    'Look at all co-medications together and choose ONE row, the most severe row that applies to at least one drug:\n' +
    '  4_inc (0) = every drug has an incompatible time to onset: it started after onset, or its last use was more than ' + limit + ' days before onset.\n' +
    '  4_m1 (-1) = at least one drug has a compatible or suggestive time to onset, but none of those is a known hepatotoxin.\n' +
    '  4_m2 (-2) = at least one drug with a compatible or suggestive time to onset is a known hepatotoxin (LiverTox class "hepatotoxic", grades A or B).\n' +
    '  -3 (evidence for its role, e.g. positive re-exposure or a validated test) is never in the data, so never choose it.\n' +
    'Return {"option":"4_m2","drug_ids":["d1","d4"],"reason":"...","confidence":"High"}; drug_ids are the (at most 5) drugs that decide your answer.\n' +
    'Use the time_to_onset, LiverTox grade and class given. If a class is "unknown", say so in the reason and do not assume hepatotoxicity unless you are certain. ' + SHARED_RULES;
  const user = `Onset: day ${onset}. Co-medications in the 90 days before onset (${list.length}):\n${JSON.stringify(list)}\nChoose the row.`;
  const schema = {
    type: 'object', required: ['option', 'drug_ids', 'reason', 'confidence'],
    properties: {
      option: { type: 'string', enum: ['4_inc', '4_m1', '4_m2'] },
      drug_ids: { type: 'array', items: { type: 'string', enum: [...ids.keys()] } },
      reason: { type: 'string' }, confidence: CONF_SCHEMA
    }
  };
  return { system, user, schema, ids, facts };
}

/** @returns {{optionId: string, reason: string, confidence: string, keyDrugs: string[]}} 규칙과 어긋난 답은 규칙대로 고치고 이유에 적는다 */
export function parseItem4(json, ids, facts = new Map()) {
  let option = json?.option === '4_m3' ? '4_m2' : json?.option; // 자료에 -3의 근거가 없다
  if (!(option in ROW_RANK)) throw new Error('The model did not choose a valid row.');
  const keyNames = (Array.isArray(json.drug_ids) ? json.drug_ids : []).map((id) => ids.get(id)).filter(Boolean).slice(0, 5);
  let reason = reasonOf(json.reason);
  if (facts.size) {
    const all = [...facts.values()];
    const compat = all.some((f) => f.compatible);
    const compatHep = all.some((f) => f.compatible && f.category === 'hepatotoxic');
    const rule = compatHep ? '4_m2' : compat ? '4_m1' : '4_inc';
    // -2는 LiverTox에 없는 약이라도 모델이 시간이 맞는 약을 근거로 들면 인정한다 (모델 지식). 그 밖에 규칙과 어긋나면 규칙대로.
    const citedUnknown = keyNames.some((n) => facts.get(n)?.compatible && facts.get(n)?.category === 'unknown');
    if (ROW_RANK[option] < ROW_RANK[rule] || (ROW_RANK[option] > ROW_RANK[rule] && !(option === '4_m2' && citedUnknown))) {
      const why = rule === '4_inc' ? 'no drug has a compatible time to onset' : rule === '4_m2' ? 'a hepatotoxic drug (LiverTox A/B) has a compatible time to onset' : 'a drug has a compatible time to onset';
      reason += ` [Set to "${ROW_NAME[rule]}" by rule: ${why}.]`;
      option = rule;
    }
  }
  // 근거 약은 모델이 든 것 중 그 답에 실제로 맞는 약만 남긴다. 하나도 안 남으면 규칙으로 찾은 약 3개를 쓴다.
  const fits = (n) => { const f = facts.get(n); if (!f) return true; return option === '4_m2' ? f.compatible && (f.category === 'hepatotoxic' || f.category === 'unknown') : option === '4_m1' ? f.compatible : true; };
  let keyDrugs = keyNames.filter(fits);
  const dropped = keyNames.length - keyDrugs.length;
  if (!keyDrugs.length && option !== '4_inc') keyDrugs = [...facts.entries()].filter(([n]) => fits(n) && (option !== '4_m2' || facts.get(n).category === 'hepatotoxic')).slice(0, 3).map(([n]) => n);
  if (dropped) reason += ' [Some drugs named in this reason do not fit the timing or LiverTox rule. Check the list.]';
  return { optionId: option, reason, confidence: confidenceOf(json.confidence), keyDrugs: keyDrugs.map((n) => facts.get(n)?.label ?? n) };
}

// ---------- 5번: 대체 원인 ----------
export function buildItem5Request({ fields, causes }) {
  const list = causes.map((c) => {
    const ev = causeEvidence(c, fields);
    return { id: c.id, group: c.group, cause: c.label, evidence: ev.lines.map((l) => `${l.label}: ${l.text}`) };
  });
  const system =
    'You help a clinician fill in item 5 (search for alternative causes) of the updated RUCAM for liver injury after immune checkpoint inhibitor (ICI) therapy. ' +
    'Judge each cause as one of:\n' +
    '  ruled_out = at least one relevant negative result close to onset is recorded, and no diagnosis of that cause is recorded.\n' +
    '  suspected = a positive result, or a diagnosis of that cause recorded up to onset.\n' +
    '  not_ruled_out = some records exist but they cannot exclude the cause (old, partial, or conflicting).\n' +
    '  no_data = nothing relevant is recorded.\n' +
    'Return {"causes":[{"id":"hav","judgement":"no_data","reason":"...","confidence":"Low"}, ...],"alternative_highly_probable":false} with one entry per cause id.\n' +
    'Hepatobiliary imaging is never in the data, so never answer ruled_out for it. ' +
    'Set alternative_highly_probable to true only if one cause is so well supported that it very likely explains the injury instead of the drug. ' + SHARED_RULES;
  const user = `Causes to judge (${list.length}):\n${JSON.stringify(list, null, 1)}\nJudge every cause id.`;
  const schema = {
    type: 'object', required: ['causes', 'alternative_highly_probable'],
    properties: {
      causes: { type: 'array', items: { type: 'object', required: ['id', 'judgement', 'reason', 'confidence'], properties: { id: { type: 'string', enum: causes.map((c) => c.id) }, judgement: { type: 'string', enum: JUDGEMENTS.map((j) => j.id) }, reason: { type: 'string' }, confidence: CONF_SCHEMA } } },
      alternative_highly_probable: { type: 'boolean' }
    }
  };
  return { system, user, schema };
}

export function parseItem5(json, causeIds) {
  const judgements = {}, reasons = {};
  for (const r of rowsOf(json, 'causes')) {
    if (!causeIds.includes(r?.id) || !JUDGEMENTS.some((j) => j.id === r.judgement)) continue;
    let judgement = r.judgement;
    if (r.id === 'imaging' && judgement === 'ruled_out') judgement = 'no_data'; // 영상은 차트에서 사람이 확인해야 배제할 수 있다
    judgements[r.id] = judgement;
    reasons[r.id] = { reason: reasonOf(r.reason), confidence: confidenceOf(r.confidence) };
  }
  if (!Object.keys(judgements).length) throw new Error('The model did not judge any cause.');
  return { judgements, reasons, highlyProbable: json?.alternative_highly_probable === true };
}

// ---------- 7번: 재투여 ----------
export function buildItem7Request({ versionId, fields, drugsBefore, drugsAtRedose }) {
  const v = VERSIONS[versionId];
  const opts = optionsFor(versionId)['7'];
  const f = fields;
  const names = (ds) => ds.map((d) => `${d.label ?? d.name} (${d.grade && d.grade !== 'Not in list' ? `LiverTox ${d.grade}` : 'not graded'})`);
  const system =
    `You help a clinician fill in item 7 (response to re-exposure) of the updated RUCAM, ${v.heading.toLowerCase()} version, for liver injury after immune checkpoint inhibitor (ICI) therapy. ` +
    `The test is ${v.test}. Choose exactly one option:\n${opts.map((o) => `  ${o.id} (${o.score > 0 ? '+' : ''}${o.score}) = ${o.label}`).join('\n')}\n` +
    `"Doubled" means the level after re-exposure is at least 2 times the level before. Ratio and levels are given as multiples of the upper limit of normal (ULN). ` +
    'Return {"option":"7_0","reason":"...","confidence":"High"}.\n' +
    'The +1 option applies only if the same co-medications were given at the first reaction and at re-exposure. ' + SHARED_RULES;
  const user = JSON.stringify({
    ici_at_onset: f.r1_ici_at_onset, reexposure_day: show(f.r7_redose_day),
    [`${v.test}_before_reexposure_x_ULN`]: show(f.r7_before_xuln), [`${v.test}_after_reexposure_30d_x_ULN`]: show(f.r7_after_xuln), ratio_after_over_before: show(f.r7_ratio),
    limit_before_reexposure_x_ULN: v.redoseLimit,
    co_medications_before_onset: names(drugsBefore), co_medications_around_reexposure: names(drugsAtRedose)
  }, null, 1);
  const schema = {
    type: 'object', required: ['option', 'reason', 'confidence'],
    properties: { option: { type: 'string', enum: opts.map((o) => o.id) }, reason: { type: 'string' }, confidence: CONF_SCHEMA }
  };
  return { system, user: `Data (${v.test} values are multiples of ULN; "No data" means not recorded):\n${user}`, schema };
}

export function parseItem7(json, versionId) {
  const opt = optionsFor(versionId)['7'].find((o) => o.id === json?.option);
  if (!opt) throw new Error('The model did not choose a valid option.');
  return { optionId: opt.id, reason: reasonOf(json.reason), confidence: confidenceOf(json.confidence) };
}
