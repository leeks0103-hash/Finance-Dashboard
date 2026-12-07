/**
 * 상단 바 경고 배지(빨간 "!"·노란 업데이트 요청)의 느낌표 — 글자 "!" 대신 SVG(2026-12-07).
 * 글자 글리프는 글꼴마다 em 박스 안 위치가 달라 원 중앙에서 오른쪽 위로 삐져나가 보였음(⚙ 글리프와 같은 문제, GearIcon 참고)
 * → 막대 + 점을 viewBox(24×24) 가운데에 정확히 그림. 글자색(currentColor)을 따라 hover 때 흰색으로 바뀜
 */
const AlertMark = () => (
  <svg viewBox="0 0 24 24" aria-hidden>
    <line x1="12" y1="5.5" x2="12" y2="13.2" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    <circle cx="12" cy="18.6" r="1.7" fill="currentColor" />
  </svg>
);

export default AlertMark;
