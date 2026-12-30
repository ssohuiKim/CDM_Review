// B1 변형: 프롬프트에서 "코드가 미리 내린 판정"만 지우고, 숫자(등급·창 길이·거리)와 판정 규칙 설명은 남긴다.
// 모델이 숫자를 직접 비교해 규칙을 적용해야 한다. (평가 전용 — 사이트 프롬프트는 건드리지 않는다)
export function stripVerdicts(text) {
  return text
    // 맨 끝 종합 판정 줄 (Q3/Q4 OVERALL CONCLUSION, Q5 OVERALL SUMMARY)
    .replace(/^- OVERALL (CONCLUSION|SUMMARY):.*\n?/gm, '')
    // Q3 창별 판정: "NOT IMPROVED: Grade worsened from 1 to 2 → NO" 등
    .replace(/^\s+(NOT IMPROVED|IMPROVED|UNEVALUABLE)\b.*\n/gm, '')
    // Q4 약물별 판정: "*** Events in 2 periods (...) → YES ***"
    .replace(/^\s*\*\*\* .*→ (YES|NO|Unknown).*\*\*\*\s*\n/gm, '')
    // Q5 독성 약물별 판정 꼬리표
    .replace(/ ← ALTERNATIVE PLAUSIBLE \([^)]*\)/g, '')
    // 규칙 설명 속 "종합 판정을 확인하라"는 지시 (규칙 자체는 남김)
    .replace(/^- Check the OVERALL (CONCLUSION|SUMMARY) in Q\d HELPER[^\n]*\n/gm, '')
    .replace(/ Check the Q4 HELPER OVERALL CONCLUSION\./g, '')
    .replace(/using the Q3 HELPER data which defines the exact evaluation windows and pre-computed results/gi, 'using the Q3 HELPER data which defines the exact evaluation windows');
}
