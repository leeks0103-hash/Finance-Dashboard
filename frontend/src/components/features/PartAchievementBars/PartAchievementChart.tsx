import type { PerfPartRow } from '@/hooks/viewmodels/usePerformanceViewModel';
import { useTheme } from '@/hooks';
import { useIsOwner } from '@/hooks/useIsOwner';
import { useUiStore } from '@/store';
import PartAchievementBars from './PartAchievementBars';
import PartAchievementRose from './PartAchievementRose';
import styles from './PartAchievementBars.module.css';

interface Props {
  rows:  PerfPartRow[];
  month: string;
  onPartClick?: (part: string) => void;
}

/**
 * 차트 카드 안의 "파트별 매출 실적 진행 현황" 본문 — 기존 막대 / 장미(폴라) 차트 중 하나를 그림(2026-11-06 요청).
 * **장미는 소유자(`useIsOwner`: 관리자 중 .env.local의 VITE_OWNER_EMP_NO 사번 한 명)가 골랐을 때만**(2026-12-07 — 관리자가 둘이라 책임님에게도 보였음).
 * 그 밖의 사람은 저장된 값과 상관없이 항상 기존 막대.
 * 고르는 곳은 관리자 기능 > 그래픽 탭(2026-12-16 — 예전엔 카드 왼쪽 아래 토글 칩이었으나 메인 탭에서 뺌). 선택은 이 브라우저에 기억(ui.store achieveView, 기본 막대). 장미는 주간·야간 둘 다 지원.
 */
const PartAchievementChart = ({ rows, month, onPartClick }: Props) => {
  const { theme } = useTheme();
  const isOwner = useIsOwner();
  const stored = useUiStore(s => s.achieveView);
  const view = isOwner ? stored : 'bars';

  return (
    <div className={styles.chartWrap}>
      <div className={styles.chartMain}>
        {view === 'rose'
          ? <PartAchievementRose rows={rows} dark={theme === 'dark'} onPartClick={onPartClick} />
          : <PartAchievementBars bare rows={rows} month={month} onPartClick={onPartClick} />}
      </div>
    </div>
  );
};

export default PartAchievementChart;
