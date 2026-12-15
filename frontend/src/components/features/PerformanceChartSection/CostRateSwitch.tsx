import type { ReactNode } from 'react';
import { useUiStore } from '@/store';
import { useIsOwner } from '@/hooks/useIsOwner';
import { Button } from '@/components/ui';
import styles from './CostChartSwitch.module.css';

interface Props { children: ReactNode }

const VIEWS = [
  { id: 'floating', label: '막대 위 수치' },
  { id: 'line', label: '꺾은선' },
] as const;

/** 진도율 차트가 지금 원가율을 꺾은선으로 그리는지 — **소유자**가 꺾은선을 골랐을 때만. 다른 사람은 저장된 값과 상관없이 항상 막대 위 수치 */
export const useRateLine = (): boolean => {
  const isOwner = useIsOwner();
  const stored = useUiStore(s => s.costRateView);
  return isOwner && stored === 'line';
};

/**
 * "진도율(월별 실적 추이)" 카드 본문 — 왼쪽 아래 토글로 원가율 표시를 막대 위 수치 / 꺾은선(차트 위쪽 띠, costRateLine.ts)으로 고름(2026-12-15 요청).
 * **토글도 꺾은선 보기도 소유자(`useIsOwner`: 관리자 중 .env.local의 VITE_OWNER_EMP_NO 사번 한 명)에게만**(덤벨·장미와 같은 규칙) — 그 밖의 사람은 토글이 안 보이고 늘 막대 위 수치.
 * 차트 영역은 카드가 주는 남은 높이로 정해지는 상자(CostChartSwitch와 같은 CSS)라 토글이 있어도 보기를 바꿀 때 카드 높이가 안 변함.
 * 고른 보기는 이 브라우저에 기억(ui.store costRateView, 기본 막대 위 수치)
 */
const CostRateSwitch = ({ children }: Props) => {
  const isOwner = useIsOwner();
  const view = useRateLine() ? 'line' : 'floating';
  const setView = useUiStore(s => s.setCostRateView);
  if (!isOwner) return <>{children}</>;   // 소유자가 아니면 기존 모양 그대로(감싸는 상자도 없음)
  return (
    <div className={styles.chartWrap}>
      <div className={styles.chartMain}>{children}</div>
      <div className={styles.viewToggle} role="group" aria-label="원가율 표시 방식">
        {VIEWS.map(v => (
          <Button key={v.id} variant="ghost" size="sm"
            className={`${styles.viewBtn} ${view === v.id ? styles.viewBtnActive : ''}`}
            aria-pressed={view === v.id}
            onClick={() => setView(v.id)}>
            {v.label}
          </Button>
        ))}
      </div>
    </div>
  );
};

export default CostRateSwitch;
