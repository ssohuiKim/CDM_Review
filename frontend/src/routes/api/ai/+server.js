/**
 * "Using AI" 서버 중계 (임시 호스팅용).
 * 브라우저가 보낸 질문을 이 서버의 Ollama(/api/chat)에 그대로 전달한다.
 * 질문에는 환자 자료가 들어 있으므로 내용을 로그에 남기지 않고, 저장하지 않는다.
 * 정식 배포에서 평가자 PC의 Ollama만 쓰려면 src/lib/rucam/llm.js의 DEFAULT_BACKEND를 'local'로 바꾸고 이 폴더를 지운다.
 */
import { json, error } from '@sveltejs/kit';

export const prerender = false;

const isDocker = process.env.NODE_ENV === 'production' || process.env.DOCKER === 'true';
const OLLAMA_ENDPOINT = process.env.OLLAMA_ENDPOINT || (isDocker ? 'http://ollama:11434' : 'http://localhost:11434');
const ALLOWED_OPTIONS = ['temperature', 'num_ctx', 'num_predict', 'top_p', 'seed'];

function failure(err) {
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return error(504, 'The model took too long to answer.');
  if (err?.cause?.code === 'ECONNREFUSED' || err?.cause?.code === 'ENOTFOUND') return error(503, 'Ollama is not available on the server.');
  if (err?.status) return err;
  return error(500, 'AI request failed.');
}

/** @type {import('./$types').RequestHandler} */
export async function POST({ request }) {
  try {
    const body = await request.json();
    if (typeof body?.model !== 'string' || !Array.isArray(body?.messages)) throw error(400, 'model and messages are required');
    const options = Object.fromEntries(Object.entries(body.options ?? {}).filter(([k]) => ALLOWED_OPTIONS.includes(k)));
    const forward = { model: body.model, messages: body.messages, stream: false, options, ...(body.format ? { format: body.format } : {}), ...(body.think === false ? { think: false } : {}) };
    const res = await fetch(`${OLLAMA_ENDPOINT}/api/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(forward), signal: AbortSignal.timeout(300000)
    });
    const text = await res.text();
    return new Response(text, { status: res.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch (err) {
    throw failure(err);
  }
}

/** 이 서버의 Ollama에 설치된 모델 목록 */
export async function GET() {
  try {
    const res = await fetch(`${OLLAMA_ENDPOINT}/api/tags`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw error(503, 'Ollama is not responding.');
    const models = ((await res.json()).models ?? []).map((m) => ({ name: m.name }));
    return json({ models }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    throw failure(err);
  }
}
