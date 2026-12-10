/** 개인별 카드 한 번에 보이는 수 / "더 보기" 한 번에 늘어나는 수 — 4열 화면에서 두 줄 */
export const CARD_PAGE = 8;

/**
 * 개인별 카드 중 지금 보일 것 — 앞에서 count개(담당 매출 큰 순 그대로).
 * 담당자를 골랐는데 그 사람이 count개 밖이면 **맨 앞에 끼워 넣음** — 더 보기를 누르지 않아도 강조된 카드가 보이게
 * (검색으로 고른 사람이 안 보이면 골랐는지 알 수 없음). 끼워 넣은 만큼 뒤쪽은 그대로 count개를 채움.
 */
export const pickVisibleCards = <T extends { person: string }>(cards: T[], focus: string, count: number): T[] => {
  const head = cards.slice(0, count);
  if (!focus || head.some(c => c.person === focus)) return head;
  const picked = cards.find(c => c.person === focus);
  return picked ? [picked, ...head] : head;
};

/** 개인별 카드 한 장에 처음 보이는 프로젝트 막대 수 — 나머지는 카드 안 "외 N건 더 보기"로 펼침 */
export const BAR_LIMIT = 5;

/**
 * 카드 하나의 프로젝트 막대 — 매출 목록은 담당 매출 큰 순, 경상손익 목록은 담당 경상손익 큰 순으로 **각각** 정렬해 자름.
 * (예전엔 둘 다 매출 순이라 5개로 자르면 손익이 큰데 매출은 작은 프로젝트가 가려질 수 있음. 같은 값이면 원래 순서 유지)
 * 경상손익은 음수일 수 있어 **부호 있는 값(profitV)** 으로 정렬 — 이익이 큰 순, 손실은 뒤(폭 profitW는 절대값 기준이라 정렬에 안 씀).
 * expanded면 전부. hidden = 접혔을 때 안 보이는 프로젝트 수(두 목록 같음)
 * 직접원가 주석 처리(2026-12-10): 예전엔 dcW(직접원가 폭)로 정렬하던 `dc` 목록이었음.
 */
export const splitBars = <B extends { revW: number; profitV: number }>(bars: B[], expanded: boolean, limit = BAR_LIMIT) => {
  const byRev    = [...bars].sort((a, b) => b.revW - a.revW);
  const byProfit = [...bars].sort((a, b) => b.profitV - a.profitV);
  const hidden = Math.max(0, bars.length - limit);
  return expanded || hidden === 0
    ? { rev: byRev, profit: byProfit, hidden }
    : { rev: byRev.slice(0, limit), profit: byProfit.slice(0, limit), hidden };
};
