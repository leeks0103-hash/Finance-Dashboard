import type { ReactNode } from 'react';
import { useUiStore } from '@/store';
import { useIsOwner } from '@/hooks/useIsOwner';
import styles from './CostChartSwitch.module.css';

interface Props {
  /** 기존 막대 차트 */
  bars:     ReactNode;
  /** 덤벨 차트 */
  dumbbell: ReactNode;
  /** 차트 위에 놓을 줄(예: 숨긴 파트 되돌리기) — 비우면 없음. 높이는 차트가 나머지를 채움 */
  top?: ReactNode;
}

/**
 * "원가분석(파트별 추정 매출/원가)" 카드 본문 — 기존 막대 / 덤벨 중 하나를 그림(2026-11-10 요청).
 * **덤벨은 소유자(`useIsOwner`: 관리자 중 .env.local의 VITE_OWNER_EMP_NO 사번 한 명)가 골랐을 때만**(2026-12-07 — 관리자가 둘이라 책임님에게도 보였음).
 * 그 밖의 사람은 저장된 값과 상관없이 항상 기존 막대(모두에게 열려면 isOwner 조건만 빼면 됨).
 * 고르는 곳은 관리자 기능 > 그래픽 탭(2026-12-16 — 예전엔 카드 왼쪽 아래 토글 칩이었으나 메인 탭에서 뺌). 선택은 이 브라우저에 기억(ui.store costView, 기본 막대)
 */
const CostChartSwitch = ({ bars, dumbbell, top }: Props) => {
  const isOwner = useIsOwner();
  const stored = useUiStore(s => s.costView);
  const view = isOwner && stored === 'dumbbell' ? 'dumbbell' : 'bars';

  return (
    <div className={styles.chartWrap}>
      {top}
      <div className={styles.chartMain}>{view === 'dumbbell' ? dumbbell : bars}</div>
    </div>
  );
};

export default CostChartSwitch;
