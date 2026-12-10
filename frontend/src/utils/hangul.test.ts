import { describe, expect, it } from 'vitest';
import { hangulIncludes, toJamo } from './hangul';

describe('hangulIncludes', () => {
  it('입력 중간 단계 글자도 이름에 걸린다', () => {
    expect(hangulIncludes('손호성', '소')).toBe(true);     // '소' = ㅅㅗ → 손(ㅅㅗㄴ)의 앞부분
    expect(hangulIncludes('손호성', 'ㅅ')).toBe(true);
    expect(hangulIncludes('손호성', '손ㅎ')).toBe(true);
    expect(hangulIncludes('손호성', '손호')).toBe(true);
    expect(hangulIncludes('손호성', '호성')).toBe(true);
  });

  it('다른 이름은 안 걸린다', () => {
    expect(hangulIncludes('손호성', '김')).toBe(false);
    expect(hangulIncludes('손호성', '성호')).toBe(false);
    expect(hangulIncludes('최성현', '손')).toBe(false);
  });

  it('겹받침·겹모음도 타이핑 도중 글자와 이어진다', () => {
    expect(hangulIncludes('관우', '고')).toBe(true);        // 관 = ㄱㅗㅏㄴ — 'ㄱㅗ'까지 친 상태
    expect(hangulIncludes('값진', '갑')).toBe(true);        // 값 = ㄱㅏㅂㅅ
  });

  it('빈 검색어는 전부 통과, 영문은 대소문자 무시', () => {
    expect(hangulIncludes('손호성', '  ')).toBe(true);
    expect(hangulIncludes('Kim 철수', 'kim')).toBe(true);
  });

  it('toJamo는 음절을 초·중·종성으로 푼다', () => {
    expect(toJamo('손')).toBe('ㅅㅗㄴ');
    expect(toJamo('과')).toBe('ㄱㅗㅏ');
  });
});
