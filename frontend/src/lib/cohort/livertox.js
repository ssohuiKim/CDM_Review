// LiverTox 등급 조회와 약 분류. 데이터는 static/livertox_grades.json (scripts/build_livertox_json.py가 생성).
//
// 분류 규칙 ("화면 지표" 시트):
//   - A, B는 간독성 약 (민감도 분석은 A, B, C). 그 아래 등급은 '아님'.
//   - X이거나 목록에 없으면 '확인 불가'. 간독성이 없다는 뜻이 아니다.
//   - 복합제는 성분 중 가장 높은 등급을 따르고, 간독성 성분이 없는데 확인 불가 성분이 있으면 확인 불가.

export const NOT_IN_LIST = 'Not in list';

// 위험도 순서 (앞쪽이 높음). X는 알 수 없음이라 순위에 넣지 않는다.
const RISK_ORDER = ['A', 'B', 'C', 'D', 'E*', 'E'];

export const THRESHOLDS = {
  main: { label: 'A, B', hepatotoxic: ['A', 'B'] },
  sensitivity: { label: 'A, B, C', hepatotoxic: ['A', 'B', 'C'] }
};

export function normalizeName(name) {
  return String(name).trim().toLowerCase().replace(/\s+/g, ' ');
}

/** livertox_grades.json 내용으로 조회 함수를 만든다. */
export function createLookup(json) {
  const drugs = json.drugs;
  const aliases = json.aliases || {};
  return function lookup(ingredient) {
    const key = normalizeName(ingredient);
    const target = key in drugs ? key : aliases[key];
    if (!target || !(target in drugs)) {
      return { found: false, key, grade: NOT_IN_LIST, highDose: false };
    }
    const e = drugs[target];
    return { found: true, key: target, grade: e.grade, highDose: !!e.high_dose, ambiguous: !!e.grade_ambiguous };
  };
}

/** 약 이름을 성분으로 나눈다. '[GODE-C] 7 ingredients'처럼 병원 약품 코드는 성분을 알 수 없다. */
export function splitIngredients(drugName) {
  const name = String(drugName).trim();
  if (name.startsWith('[')) return { isCode: true, ingredients: [] };
  return { isCode: false, ingredients: name.split(' + ').map((s) => s.trim()).filter(Boolean) };
}

/**
 * 약 하나를 분류한다.
 * @returns {{category: 'hepatotoxic'|'unknown'|'not', grade: string, highDose: boolean, parts: object[]}}
 *   grade는 알려진 성분 중 가장 높은 등급. 알려진 등급이 없으면 X 또는 'Not in list'.
 */
export function classifyDrug(drugName, lookup, thresholdKey = 'main') {
  const hep = THRESHOLDS[thresholdKey].hepatotoxic;
  const { isCode, ingredients } = splitIngredients(drugName);
  if (isCode || ingredients.length === 0) {
    return { category: 'unknown', grade: NOT_IN_LIST, highDose: false, parts: [], hospitalCode: isCode };
  }
  const parts = ingredients.map((ing) => ({ ingredient: ing, ...lookup(ing) }));
  const ranked = parts.filter((p) => RISK_ORDER.includes(p.grade));
  ranked.sort((a, b) => RISK_ORDER.indexOf(a.grade) - RISK_ORDER.indexOf(b.grade));
  const top = ranked[0];
  const hasUnknown = parts.some((p) => !RISK_ORDER.includes(p.grade)); // X 또는 목록에 없음

  let category;
  if (top && hep.includes(top.grade)) category = 'hepatotoxic';
  else if (hasUnknown) category = 'unknown';
  else category = 'not';

  let grade = top ? top.grade : parts.some((p) => p.grade === 'X') ? 'X' : NOT_IN_LIST;
  return { category, grade, highDose: !!top?.highDose, parts };
}
