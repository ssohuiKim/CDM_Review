// /result 화면의 환자 탭. 상태는 { tabs: 환자 번호 목록, active: 보고 있는 환자 번호 | null }.

/** 고른 환자를 새 탭으로 연다. 이미 열린 환자는 그 탭으로 옮겨 간다. */
export function openTab({ tabs }, id) {
  return { tabs: tabs.includes(id) ? tabs : [...tabs, id], active: id };
}

export function closeTab({ tabs, active }, id) {
  const i = tabs.indexOf(id);
  const rest = tabs.filter((t) => t !== id);
  return { tabs: rest, active: active === id ? (rest[i] ?? rest[i - 1] ?? null) : active };
}
