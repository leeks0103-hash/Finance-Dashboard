import { describe, expect, it } from 'vitest';
import { CARD_PAGE, pickVisibleCards, splitBars } from './manhourCards';

const people = (n: number) => Array.from({ length: n }, (_, i) => ({ person: `p${i + 1}` }));
const names = (cs: { person: string }[]) => cs.map(c => c.person);

describe('pickVisibleCards', () => {
  it('앞에서 count명만(담당 매출 큰 순 그대로), 모자라면 전부', () => {
    expect(names(pickVisibleCards(people(20), '', CARD_PAGE))).toHaveLength(CARD_PAGE);
    expect(names(pickVisibleCards(people(20), '', 3))).toEqual(['p1', 'p2', 'p3']);
    expect(names(pickVisibleCards(people(2), '', 8))).toEqual(['p1', 'p2']);
  });

  it('고른 담당자가 보이는 범위 안이면 순서 그대로', () => {
    expect(names(pickVisibleCards(people(20), 'p2', 3))).toEqual(['p1', 'p2', 'p3']);
  });

  it('고른 담당자가 범위 밖이면 맨 앞에 끼워 넣어 더 보기 없이도 보인다', () => {
    expect(names(pickVisibleCards(people(20), 'p15', 3))).toEqual(['p15', 'p1', 'p2', 'p3']);
  });

  it('목록에 없는 이름(범위 밖 사람 등)을 골랐으면 아무것도 끼워 넣지 않는다', () => {
    expect(names(pickVisibleCards(people(20), '없는사람', 3))).toEqual(['p1', 'p2', 'p3']);
  });
});

describe('splitBars — 카드 한 장의 프로젝트 막대', () => {
  // profitV = 부호 있는 경상손익(정렬용). 폭은 절대값이라 정렬에 안 씀
  const bar = (key: string, revW: number, profitV: number) => ({ key, revW, profitV });
  const bars = [bar('a', 90, 5), bar('b', 80, 70), bar('c', 70, 60), bar('d', 60, 50), bar('e', 50, 40), bar('f', 40, 95), bar('g', 30, 30)];

  it('접혔을 땐 매출 목록·경상손익 목록을 각각 자기 값 큰 순으로 5개씩 — 경상손익이 큰 프로젝트가 가려지지 않는다', () => {
    const s = splitBars(bars, false);
    expect(s.rev.map(b => b.key)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(s.profit.map(b => b.key)).toEqual(['f', 'b', 'c', 'd', 'e']);   // f는 매출 6등이지만 경상손익 1등
    expect(s.hidden).toBe(2);
  });

  it('펼치면 전부(각자 정렬 순서 그대로)', () => {
    const s = splitBars(bars, true);
    expect(s.rev).toHaveLength(7);
    expect(s.profit.map(b => b.key)).toEqual(['f', 'b', 'c', 'd', 'e', 'g', 'a']);
    expect(s.hidden).toBe(2);
  });

  it('경상손익이 음수(손실)인 프로젝트는 이익이 큰 순의 맨 뒤로 간다 — 절대값이 커도 앞서지 않는다', () => {
    const s = splitBars([bar('loss', 10, -500), bar('small', 20, 1), bar('big', 30, 300), bar('zero', 5, 0)], true);
    expect(s.profit.map(b => b.key)).toEqual(['big', 'small', 'zero', 'loss']);
  });

  it('5개 이하면 숨길 게 없다 · 원본 배열을 바꾸지 않는다', () => {
    const few = [bar('x', 1, 2), bar('y', 3, 1)];
    const s = splitBars(few, false);
    expect(s.hidden).toBe(0);
    expect(s.rev.map(b => b.key)).toEqual(['y', 'x']);
    expect(few.map(b => b.key)).toEqual(['x', 'y']);
  });
});
