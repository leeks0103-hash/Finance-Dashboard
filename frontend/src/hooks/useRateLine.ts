import { useUiStore } from '@/store';
import { useIsOwner } from '@/hooks/useIsOwner';

/**
 * 진도율(월별 실적 추이) 차트가 지금 원가율을 꺾은선(차트 안 맨 위쪽 띠, costRateLine.ts)으로 그리는지 — **소유자**(`useIsOwner`)가 꺾은선을 골랐을 때만.
 * 다른 사람은 저장된 값과 상관없이 항상 막대 위 수치. 고르는 곳은 관리자 기능 > 그래픽 탭(2026-12-16 — 예전엔 차트 카드 왼쪽 아래 토글 칩이었으나 메인 탭에서 뺌).
 * 선택은 이 브라우저에 기억(ui.store costRateView, 기본 막대 위 수치)
 */
export const useRateLine = (): boolean => {
  const isOwner = useIsOwner();
  const stored = useUiStore(s => s.costRateView);
  return isOwner && stored === 'line';
};
