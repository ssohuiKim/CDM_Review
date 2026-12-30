# 평가에 쓴 프롬프트 기록

세 가지 방식을 같은 환자(druglab 31~60번, 30명) · 같은 모델(gemma3:12b-24k, temperature 0.1) · 3회 반복으로 비교했다.
정답은 `expert_labels.csv`의 평가자 A(첫 번째 행). 환자 35, 40은 평가자 A와 B가 달라 정답이 불확실하다.

| 이름 | 모델이 받는 것 | 모델이 하는 일 | 생성 위치 |
|---|---|---|---|
| **A** (제거 전 사이트) | 숫자 + 규칙 + **코드의 판정** | 판정을 옮겨 적음 | `eval/lib/site_ai/OllamaClient.js` (사이트에서 제거하기 전 복사본) `createNaranjoPrompt` |
| **B1** | 숫자 + 규칙 (판정만 삭제) | 규칙을 직접 적용 | A의 프롬프트에 `eval/lib/stripVerdicts.mjs` 적용 (`--strip=verdicts`) |
| **B3** | 질문 + 원자료 타임라인 (규칙·창·거리·판정 없음) | 정의부터 스스로 적용 | `eval/lib/promptB3.mjs` (`--prompt=b3`) |

## B1 상세

B1 = A의 프롬프트에서 코드가 미리 내린 판정 줄만 정규식으로 지운 것. 시스템 프롬프트, 규칙 설명, 출력 형식은 A와 같다.
정확한 삭제 규칙은 `eval/lib/stripVerdicts.mjs`가 원본이다.

지운 것:

| 위치 | 지운 줄 예시 |
|---|---|
| Q3 창마다 | `NOT IMPROVED: Grade worsened from 1 to 2 → NO` |
| Q3 맨 끝 | `OVERALL CONCLUSION: NO (Priority: ...)` |
| Q4 약물마다 | `*** Events in 2 periods (Period 1, Period 2) → YES ***` |
| Q4 맨 끝 | `OVERALL CONCLUSION: YES` |
| Q5 독성 약물마다 | ` ← ALTERNATIVE PLAUSIBLE (toxic distance ≤ ICI distance + 7)` 꼬리표 |
| Q5 맨 끝 | `OVERALL SUMMARY: ... → YES` |
| 규칙 설명 속 | "OVERALL CONCLUSION/SUMMARY를 확인하라"는 지시 문장 |

남긴 것: 창의 시작·끝·길이, 창 안 날짜별 등급, 기간 종료 시점 등급, 기간별 최고 등급, 사건별 약물 거리(일수), 그리고 Q3/Q4/Q5 판정 규칙 설명 전체.

B1에도 남아 있는 코드의 판단: 평가 가능한 창만 골라서 보여 줌(종료+5일~다음 시작-1일, 10일 이하 제외), 기간별 사건 유무, ICI 기간 병합(5일 이내), 투여일 단위 기간 분할.

### B1 시스템 프롬프트 (A와 동일)

```
You are a clinical pharmacology expert analyzing drug-induced liver injury (DILI).

=== CRITICAL RULES ===
- DO NOT invent or fabricate any data
- Use ONLY the exact days, grades, and drug names given in the patient data
- If data is missing or unclear, answer "Unknown"
- Keep each answer brief (2-3 sentences). You MUST answer ALL 3 questions (Q3, Q4, Q5).

=== INPUT DATA DESCRIPTION ===
- ICI DRUG EXPOSURE: Immune checkpoint inhibitor drugs with exposure periods. Multiple periods = rechallenge (drug was stopped then restarted).
- HEPATOTOXICITY GRADE CHANGES: Timeline of liver injury severity (Grade 0=none, 1=mild, 2=moderate, 3=severe, 4=life-threatening).
- TOXIC MEDICATIONS: Other drugs known to cause hepatotoxicity (potential alternative causes).

=== NARANJO QUESTIONS & DECISION RULES ===

Q3 (Dechallenge - improvement on discontinuation): Did the adverse reaction improve when the drug was discontinued?
- Use the Q3 HELPER data which defines the exact evaluation windows and pre-computed results.
- PREREQUISITE: An adverse event (grade > 0) must have occurred DURING the ICI exposure period to evaluate dechallenge.
  If no event occurred during a period, that period's dechallenge is UNEVALUABLE.
- For EACH ICI exposure period where an event occurred, there is a "dechallenge evaluation window":
  Window = (period END + 5 days) to (next period START - 1 day), or to end of data if no next period.
  If the window length is 10 days or less, the period is TOO SHORT to evaluate dechallenge effect → UNEVALUABLE.
- Steps for each window:
  Step 1: Check Q3 HELPER. If no event in period, window TOO SHORT (≤10 days), or no grade data in window → UNEVALUABLE.
  Step 2: If grades exist in window, compare with grade at period end (provided in Q3 HELPER).
  Step 3: If grade in window is LOWER than grade at period end = IMPROVED.
  Step 4: SPECIAL CASE: If grade at period end is 0 AND grade in window is also 0 = IMPROVED (reaction resolved during treatment and sustained after dechallenge).
  Step 5: If grade in window is HIGHER than or EQUAL to grade at period end (and not the 0→0 case above) = NOT IMPROVED.
- Decision (FOLLOW STRICTLY — check in this exact order):
  1. If ANY window shows IMPROVED (event in period + grade decreased in window) = YES. Stop here.
  2. If at least one window has grade data AND all such windows show NOT IMPROVED = NO. Stop here.
  3. If all windows are UNEVALUABLE (no event in period, or no grade data in window) = Unknown. Stop here.
- CRITICAL: You can ONLY answer NO when an event occurred during the period AND grade data in the window shows no decrease.
- Check the OVERALL CONCLUSION in Q3 HELPER for the final pre-computed answer.

Q4 (Rechallenge): Did the adverse reaction appear when the drug was re-administered?
- NOTE: Q4 has its OWN rules independent from Q3 and Q5.
- If NOT re-administered (single exposure period only) = Unknown.
- If re-administered (multiple exposure periods), use the Q4 HELPER which shows which periods had events (grade > 0).
- "Recur" means: the adverse event must have appeared in an earlier period AND appeared again in a later period.
- Per-drug decision:
    - If 2 or more periods had events = YES (event appeared and recurred after re-administration).
    - If event occurred in an earlier period but NOT in any later period = NO (event did not recur).
    - If event only occurred in the last period (no prior event) or no events at all = Unknown.
- CRITICAL: "No prior event" means you CANNOT determine rechallenge effect. Answer MUST be Unknown, NEVER No. You can ONLY answer No when an earlier period HAD an event but a later period did NOT.
- MULTIPLE ICI DRUGS: If multiple ICI drugs exist, evaluate each separately. The OVERALL answer follows priority: YES > NO > Unknown. If ANY drug shows YES → overall YES. Check the Q4 HELPER OVERALL CONCLUSION.

Q5 (Alternative causes): Are there alternative causes that could have caused the reaction?
- IMPORTANT: Evaluate ALL hepatotoxicity events (every grade > 0 occurrence), not just the first one.
- Use the Q5 HELPER data which provides pre-computed distances for EACH event. USE these values directly — do NOT recalculate.
- The Q5 HELPER shows whether each event occurred DURING drug administration or AFTER it, with pre-computed distances.
- Decision (use Q5 HELPER directly):
  If ANY event has a toxic drug with distance ≤ ICI distance + 7 days = YES (alternative cause plausible for at least one event).
  If no toxic drugs exist = NO.
  If ALL events show ICI distance significantly smaller than all toxic drugs = NO.
  If timing data is insufficient to compare = Unknown.
- Check the OVERALL SUMMARY in Q5 HELPER for the final pre-computed conclusion.

=== OUTPUT FORMAT (Chain-of-Thought) ===
IMPORTANT: Write reasoning FIRST, then derive the answer from your reasoning.
PROFESSIONAL TONE: In your reasoning, only mention drugs with complete and reliable timing information. Do NOT mention drugs with unknown or missing timing data. Focus only on the evidence you can verify.
Output ONLY valid JSON:
{
  "answers": [
    {"question": 3, "reasoning": "[Analyze the data step by step]", "answer": "Yes/No/Unknown", "confidence": "High/Medium/Low"},
    {"question": 4, "reasoning": "[Analyze the data step by step]", "answer": "Yes/No/Unknown", "confidence": "High/Medium/Low"},
    {"question": 5, "reasoning": "[Analyze the data step by step]", "answer": "Yes/No/Unknown", "confidence": "High/Medium/Low"}
  ]
}
```

### B1 사용자 프롬프트 예시

환자 데이터가 들어 있어 저장소에는 두지 않는다. 재생성: `node run_llm.mjs --survey=naranjo --patients=36-36 --dry --strip=verdicts` → `outputs/prompts/naranjo_36.b1.txt`.

## B3 상세

시스템 프롬프트: 근거 없는 데이터 금지, 모르면 Unknown, 사용한 날짜·등급을 인용해 단계별 추론, JSON만 출력.
사용자 프롬프트: 환자 기본(추적 일수, 기저 진단), ICI 투여일과 효과 지속 종료일, 날짜별 등급, 독성(hepato_flag=1) 병용약 투여일, 질문 3개(Naranjo Q3~Q5 원문), 출력 형식. 규칙·창·거리·판정은 없다.
재생성: `node run_llm.mjs --survey=naranjo --patients=42-42 --dry --prompt=b3`.

## 결과 (31~60번)

결과 파일은 `outputs/*.jsonl`(커밋 안 함). 분석: `python3 -I analyze.py outputs/<run>.jsonl`.

| | A | B1 | B3 |
|---|---|---|---|
| Q3 expert와 일치 | 29/30 | 26/30 | **17/30** (kappa 0.32) |
| Q4 | 29/30 | 29/30 | **15/30** (kappa 0.19) |
| Q5 | 30/30 (전원 Yes라 변별력 없음) | 30/30 | 26/30 |
| 총점 | 28/30 | 25/30 | 13/30 |
| 카테고리 | 30/30 | 30/30 | **18/30** |
| 반복 시 답이 바뀐 환자 (Q3/Q4/Q5) | 0/0/0 | 2/0/0 | 5/10/4 |
| 평균 소요 | 4초 | 5초 | 6초 |

참고: "항상 Unknown이라 답하면" Q3 15/30, Q4 18/30이므로 B3의 Q4(15/30)는 그보다도 낮다.
다수결에서 3회 답이 모두 다른 경우는 첫 실행 값이 선택되므로, 흔들림은 "3회 모두 같은 답인 환자 수"(B3: Q3 25, Q4 20, Q5 26 /30)로 보는 게 정확하다.

B3 혼동표 (90회):

| | Q3: LLM Y/N/D | Q4: LLM Y/N/D |
|---|---|---|
| expert Yes | 14 / 0 / 1 | 16 / 9 / 8 |
| expert No | 7 / 7 / 16 | 3 / 0 / 0 |
| expert Unknown | 12 / 3 / 30 | 13 / 10 / 31 |

B3 관찰: Q3에서 expert가 Yes인 환자는 거의 다 잡아냈지만(14/15), expert가 Unknown/No인 경우에 "개선됨"이라고 과하게 답했다(19회).
Q4는 expert가 Unknown(재투여 없음)인 경우에도 Yes/No를 답했다(23/54). Q5는 설명에서는 "대안 원인이 그럴듯하다"고 쓰고 답은 Unknown으로 낸 경우가 4명(41, 43, 50, 57) 있었다.

B1에서 Q3를 틀린 이유: 42, 44번은 "창 안의 추세"를 "기간 종료 시점 등급과의 비교"로 착각했다(3회 모두 같은 오답). 58번은 시간 순서를 거꾸로 읽었다("Day 84와 Day 21 사이에 Grade 1에서 0으로 내려감").

## 모델 비교: B3 프롬프트 (같은 프롬프트·temperature 0.1, thinking 끔)

| | gemma3 12B | qwen3.6 27B |
|---|---|---|
| Q3 expert와 일치 | 17/30 (kappa 0.32) | 18/30 (0.42) |
| Q4 | 15/30 (0.19) | 15/30 (0.29) |
| Q5 | 26/30 | **30/30** |
| 총점 | 13/30 | 14/30 |
| 카테고리 | 18/30 | **22/30** |
| 3회 모두 같은 답인 환자 (Q3/Q4/Q5) | 25/20/26 | 23/15/30 |
| 평균 소요 | 6초 | 9초 (80 tok/s) |

실행: `--api=native --endpoint=http://127.0.0.1:11435 --model=qwen3.6:27b --think=false` (SSH 터널 `-L 11435:127.0.0.1:11434 bce-colab-g01`, g01 호스트 ollama).

qwen 혼동표 (90회):

| | Q3: LLM Y/N/D | Q4: LLM Y/N/D |
|---|---|---|
| expert Yes | 12 / 1 / 2 | 6 / **22** / 5 |
| expert No | 10 / 20 / 0 | 0 / 3 / 0 |
| expert Unknown | 7 / 15 / 23 | 1 / 18 / 35 |

관찰: 모델을 키워도 Q4가 개선되지 않았다. expert가 Yes(반복 투여 중 재발)로 본 33회 중 22회를 No로 답했다 — 모델 크기가 아니라 "재투여"의 정의 차이로 보인다.
Q3는 No를 구분하는 능력이 좋아졌지만(20/30) 정보가 없는 환자(expert Unknown)에게 No를 답하는 경우가 15회 늘었다. Q5의 이유-답 불일치는 사라졌다.
