import type { ReactNode } from 'react';
// 덤벨 토글 숨김(2026-12-07) — 복구하려면 아래 주석(import·VIEWS·본문)을 되살리고 이 파일의 임시 본문을 지울 것
// import { useUiStore } from '@/store';
// import { Button } from '@/components/ui';
import styles from './CostChartSwitch.module.css';

interface Props {
  /** 기존 막대 차트 */
  bars:     ReactNode;
  /** 덤벨 차트 — 지금은 숨김(2026-12-07)이라 쓰이지 않음 */
  dumbbell: ReactNode;
  /** 차트 위에 놓을 줄(예: 숨긴 파트 되돌리기) — 비우면 없음. 높이는 차트가 나머지를 채움 */
  top?: ReactNode;
}

// const VIEWS = [
//   { id: 'bars', label: '막대' },
//   { id: 'dumbbell', label: '덤벨' },
// ] as const;

/**
 * "원가분석(파트별 추정 매출/원가)" 카드 본문 — 막대/덤벨 토글은 **2026-12-07에 숨김(주석 처리)**, 모두 막대만 보임.
 * (원래: 왼쪽 아래 토글로 막대 / 덤벨을 고름, 관리자에게만 보임, 고른 보기는 ui.store costView에 기억 — 아래 주석 참고)
 */
const CostChartSwitch = ({ bars, top }: Props) => (
  <div className={styles.chartWrap}>
    {top}
    <div className={styles.chartMain}>{bars}</div>
  </div>
);

// const CostChartSwitch = ({ bars, dumbbell, top }: Props) => {
//   const isAdmin = useUiStore(s => s.adminAuthed);
//   const stored = useUiStore(s => s.costView);
//   const setView = useUiStore(s => s.setCostView);
//   const view = isAdmin && stored === 'dumbbell' ? 'dumbbell' : 'bars';
//
//   return (
//     <div className={styles.chartWrap}>
//       {top}
//       <div className={styles.chartMain}>{view === 'dumbbell' ? dumbbell : bars}</div>
//       {isAdmin && (
//         <div className={styles.viewToggle} role="group" aria-label="원가분석 보기 방식">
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

export default CostChartSwitch;
