import type { PerfPartRow } from '@/hooks/viewmodels/usePerformanceViewModel';
// 장미 토글 숨김(2026-12-07) — 복구하려면 아래 주석(import·VIEWS·본문)을 되살리고 이 파일의 임시 본문을 지울 것
// import { useTheme } from '@/hooks';
// import { useUiStore } from '@/store';
// import { Button } from '@/components/ui';
import PartAchievementBars from './PartAchievementBars';
// import PartAchievementRose from './PartAchievementRose';
import styles from './PartAchievementBars.module.css';

interface Props {
  rows:  PerfPartRow[];
  month: string;
  onPartClick?: (part: string) => void;
}

// const VIEWS = [
//   { id: 'bars', label: '막대' },
//   { id: 'rose', label: '장미' },
// ] as const;

/**
 * 차트 카드 안의 "파트별 매출 실적 진행 현황" 본문 — 막대/장미 토글은 **2026-12-07에 숨김(주석 처리)**, 모두 막대만 보임.
 * (원래: 왼쪽 아래 토글로 막대 / 장미(폴라)를 고름, 관리자에게만 보임, 고른 보기는 ui.store achieveView에 기억 — 아래 주석 참고)
 */
const PartAchievementChart = ({ rows, month, onPartClick }: Props) => (
  <div className={styles.chartWrap}>
    <div className={styles.chartMain}>
      <PartAchievementBars bare rows={rows} month={month} onPartClick={onPartClick} />
    </div>
  </div>
);

// const PartAchievementChart = ({ rows, month, onPartClick }: Props) => {
//   const { theme } = useTheme();
//   const isAdmin = useUiStore(s => s.adminAuthed);
//   const stored = useUiStore(s => s.achieveView);
//   const setView = useUiStore(s => s.setAchieveView);
//   const view = isAdmin ? stored : 'bars';
//
//   return (
//     <div className={styles.chartWrap}>
//       <div className={styles.chartMain}>
//         {view === 'rose'
//           ? <PartAchievementRose rows={rows} dark={theme === 'dark'} onPartClick={onPartClick} />
//           : <PartAchievementBars bare rows={rows} month={month} onPartClick={onPartClick} />}
//       </div>
//       {isAdmin && (
//         <div className={styles.viewToggle} role="group" aria-label="파트별 매출 실적 진행 현황 보기 방식">
//           {VIEWS.map(v => (
//             <Button
//               key={v.id}
//               variant="ghost"
//               size="sm"
//               className={`${styles.viewBtn} ${view === v.id ? styles.viewBtnActive : ''}`}
//               aria-pressed={view === v.id}
//               onClick={() => setView(v.id)}
//             >
//               {v.label}
//             </Button>
//           ))}
//         </div>
//       )}
//     </div>
//   );
// };

export default PartAchievementChart;
