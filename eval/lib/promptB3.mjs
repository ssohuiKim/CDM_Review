// B3 프롬프트: 질문 + 원자료 타임라인만 준다. 판정 규칙, 평가 창, 거리 계산, 코드의 결론은 넣지 않는다.
// (평가 전용 — 사이트 프롬프트는 건드리지 않는다)
import { ICI_LIST, computeChartFacts, buildAiPatientData, classifyDrugs } from '../../frontend/src/lib/patientFacts.js';
import { NARANJO_QUESTIONS } from '../../frontend/src/lib/ollama/OllamaClient.js';

const DAY_MS = 86400000;
const SYSTEM = `You are a clinical pharmacology expert assessing drug-induced liver injury (DILI) in a patient treated with immune checkpoint inhibitors (ICI).
Answer each question using ONLY the patient data provided. Do not invent or assume data that is not given.
If the data are not sufficient to answer a question, answer "Unknown".
Show your reasoning step by step in the "reasoning" field, citing the specific days and grades you used.
Output JSON only.`;

export function buildB3Messages(rows) {
  const facts = computeChartFacts(rows);
  const cls = classifyDrugs(rows);
  const ai = buildAiPatientData(rows, facts, cls, 'naranjo');

  // ICI 투여: 약물·투여일·효과 지속 종료일 (원자료 행에서 직접, 중복 제거)
  const doses = new Map();
  for (const r of rows) {
    if (!r.ICI_lasting || !r.drug_name) continue;
    const drug = ICI_LIST.find(d => d.toLowerCase() === r.drug_name.toLowerCase());
    if (!drug) continue;
    const day = Number(r.day_num) || 1;
    const until = day + Math.round((new Date(r.ICI_lasting) - new Date(r.new_drug_exposure_date || r.measurement_date)) / DAY_MS);
    doses.set(`${drug}|${day}`, { drug, day, until });
  }
  const byDrug = {};
  [...doses.values()].sort((a, b) => a.day - b.day).forEach(d => (byDrug[d.drug] ||= []).push(`Day ${d.day} (until Day ${d.until})`));
  const iciText = Object.entries(byDrug).map(([d, v]) => `- ${d}: ${v.join(', ')}`).join('\n') || '- (none recorded)';

  const gradeText = facts.allGradeData.map(g => `Day ${g.day}: ${g.grade}`).join(', ') || '(no grade data)';
  const toxicText = Object.entries(ai.toxicExposurePeriods)
    .map(([d, ps]) => `- ${d}: ${ps.map(p => (Number(p.start) === Number(p.end) ? `Day ${p.start}` : `Day ${p.start}–${p.end}`)).join(', ')}`).join('\n') || '- (none)';

  const qs = [3, 4, 5].map(n => `Q${n}. ${NARANJO_QUESTIONS[n - 1]}`).join('\n');
  const user = `PATIENT DATA (days are counted from the first record, Day 1; total follow-up ${facts.totalDays} days)
Underlying diagnosis: ${rows[0]?.diagnosis_group || 'Unknown'}

ICI ADMINISTRATIONS (day given; "until" = the day up to which the drug is considered to be acting):
${iciText}

HEPATOTOXICITY GRADE (liver function severity measured on that day; 0 = none, higher = more severe, up to 4):
${gradeText}

CONCOMITANT DRUGS KNOWN TO BE HEPATOTOXIC (days administered):
${toxicText}

QUESTIONS (suspected drug: the ICI above; adverse reaction: the hepatotoxicity):
${qs}

Answer each question with "Yes", "No" or "Unknown".
Output JSON ONLY in this exact format:
{"answers":[{"question":3,"reasoning":"...","answer":"Yes/No/Unknown","confidence":"High/Medium/Low"},{"question":4,"reasoning":"...","answer":"Yes/No/Unknown","confidence":"High/Medium/Low"},{"question":5,"reasoning":"...","answer":"Yes/No/Unknown","confidence":"High/Medium/Low"}]}`;
  return [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }];
}
