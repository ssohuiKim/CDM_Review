// 평가 상태에서 문항별 점수, 합계, 판정을 계산하고 확정할 수 있는지 검사한다.
//
// 한 문항의 상태(state):
//   { optionId, auto, confirmed, cannotJudge, reason }            (1, 2, 3_*, 4, 6, 7)
//   { causes: {원인 id: 판단}, optionId, ... }                    (5)
// auto는 "웹툴이 미리 채운 값 그대로"라는 뜻이고, 사람이 바꾸면 false가 된다.
import { itemsFor, optionsFor, categoryOf, CAUSES } from './criteria.js';

export function optionScore(versionId, itemKey, optionId) {
  const o = optionsFor(versionId)[itemKey]?.find((x) => x.id === optionId);
  return o ? o.score : null;
}

/** 문항 하나의 점수. 아직 정해지지 않았으면 null, 적용 불가는 'NA'. */
export function scoreOf(versionId, itemKey, st) {
  if (!st) return null;
  if (st.cannotJudge) return 0; // 판단할 수 없는 항목은 0점 + 판단 불가 표시 + 이유
  return optionScore(versionId, itemKey, st.optionId);
}

/** 3번 문항의 점수 = 요인 점수의 합. 하나라도 정해지지 않았으면 null. */
export function item3Score(versionId, items) {
  const parts = itemsFor(versionId).find((i) => i.id === '3').parts;
  const sc = parts.map((p) => scoreOf(versionId, p, items[p]));
  return sc.some((s) => s == null) ? null : sc.reduce((a, b) => a + b, 0);
}

const FACTOR_NAME = { '3_alcohol': 'Alcohol use', '3_age': 'Age', '3_pregnancy': 'Pregnancy' };

/** 예전에는 3번 전체에 판단 불가가 하나였다. 그렇게 저장한 평가는 모든 요인에 표시한 것으로 옮긴다. */
export function migrateItem3(versionId, items) {
  if (!items['3']?.cannotJudge) return items;
  const out = { ...items, 3: { ...items['3'], cannotJudge: false, reason: '' } };
  for (const p of itemsFor(versionId).find((i) => i.id === '3').parts) out[p] = { ...items[p], cannotJudge: true, reason: items['3'].reason ?? '' };
  return out;
}

/** 확정 단위(카드) 하나의 점수 */
export function cardScore(versionId, itemId, items) {
  if (itemId === '3') return item3Score(versionId, items); // 판단 불가는 요인마다 표시한다
  return scoreOf(versionId, itemId, items[itemId]);
}

export function totalScore(versionId, items) {
  const ids = itemsFor(versionId).map((i) => i.id);
  const confirmed = ids.filter((id) => items[id]?.confirmed).length;
  const complete = confirmed === ids.length;
  const scores = ids.map((id) => cardScore(versionId, id, items));
  let total = null;
  if (complete) total = scores[0] === 'NA' ? 'NA' : scores.reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0);
  return { total, category: categoryOf(total), complete, confirmed, count: ids.length, scores };
}

/** 확정 단추를 눌렀을 때 막아야 하는 이유. 문제가 없으면 null. */
export function confirmBlocker(versionId, itemId, items, prefilled) {
  const st = items[itemId];
  if (!st) return 'Nothing selected yet.';
  const parts = itemId === '3' ? itemsFor(versionId).find((i) => i.id === '3').parts : [itemId];
  if (st.cannotJudge && !(st.reason || '').trim()) return 'Write the reason you cannot judge this item.';
  if (itemId === '5' && !st.cannotJudge) {
    const unjudged = CAUSES.filter((c) => !st.causes?.[c.id]);
    if (unjudged.length) return `Judge all ${CAUSES.length} causes (${unjudged.length} left).`;
  }
  if (itemId === '3') {
    const noReason = parts.find((p) => items[p]?.cannotJudge && !(items[p].reason || '').trim());
    if (noReason) return `Write the reason you cannot judge: ${FACTOR_NAME[noReason]}.`;
  }
  if (!st.cannotJudge) {
    for (const p of parts) {
      const s = items[p];
      if (!s?.optionId && !s?.cannotJudge) return itemId === '3' ? 'Answer all risk factors.' : 'Select an answer.';
    }
  }
  // 미리 채운 값을 사람이 바꿨다면 이유가 필요하다
  const changed = parts.some((p) => !items[p]?.cannotJudge && prefilled[p]?.optionId && items[p]?.optionId && items[p].optionId !== prefilled[p].optionId);
  if (changed && !st.cannotJudge && !(st.reason || '').trim()) return 'You changed the auto-filled answer. Write the reason.';
  if (itemId === '5' && !st.cannotJudge) {
    const score = scoreOf(versionId, '5', st);
    if (typeof score === 'number' && score >= 1 && st.causes?.imaging !== 'ruled_out') {
      return 'Hepatobiliary imaging is not in the data. It must be ruled out from the chart before you can give +1 or more.';
    }
    if (typeof score === 'number' && score >= 1) {
      const need = CAUSES.filter((c) => c.group === 'I' && st.causes?.[c.id] !== 'ruled_out');
      if (need.length) return `+1 or more needs all 7 group I causes ruled out (${need.length} not ruled out).`;
    }
  }
  return null;
}
