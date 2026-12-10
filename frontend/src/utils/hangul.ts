// 한글 부분 일치 검색 — 입력 중간 단계('소')에서도 '손호성'이 걸리게 글자를 자모로 풀어 비교한다.
// 겹받침·겹모음은 단순 자모로 풀어서(예: 'ㄳ' → 'ㄱㅅ') 타이핑 도중의 글자와도 이어지게 함.

const CHO  = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
const JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];

const SPLIT: Record<string, string> = {
  ㅘ: 'ㅗㅏ', ㅙ: 'ㅗㅐ', ㅚ: 'ㅗㅣ', ㅝ: 'ㅜㅓ', ㅞ: 'ㅜㅔ', ㅟ: 'ㅜㅣ', ㅢ: 'ㅡㅣ',
  ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ',
};

const expand = (j: string) => SPLIT[j] ?? j;

/** 문자열을 자모 나열로 — 한글 음절은 초·중·종성으로, 겹자모는 단순 자모로, 그 밖의 글자는 소문자로 */
export const toJamo = (s: string): string => {
  let out = '';
  for (const ch of s) {
    const code = ch.charCodeAt(0) - 0xac00;
    if (code >= 0 && code <= 11171) {
      out += CHO[Math.floor(code / 588)] + expand(JUNG[Math.floor((code % 588) / 28)]) + expand(JONG[code % 28]);
    } else {
      out += expand(ch.toLowerCase());
    }
  }
  return out;
};

/** query가 text 안에 들어 있는지(자모 기준). query가 비면 true */
export const hangulIncludes = (text: string, query: string): boolean => {
  const q = query.trim();
  return !q || toJamo(text).includes(toJamo(q));
};
