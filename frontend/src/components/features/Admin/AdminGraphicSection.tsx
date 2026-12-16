import { Button } from '@/components/ui';
import { useUiStore } from '@/store';
import styles from './AdminSections.module.css';

const VIEWS = [
  { id: 'floating', label: '막대 위 수치', hint: '원가 막대 위에 "(54.8%)"처럼 원가율을 따로 표시합니다(기본)' },
  { id: 'line',     label: '꺾은선',       hint: '차트 안 맨 위쪽 띠에 월별 원가율 꺾은선과 수치를 그립니다. 막대 위에는 원가율이 안 나옵니다' },
] as const;

/**
 * 관리자 기능 > 그래픽 탭(2026-12-16 요청) — 소유자(`useIsOwner`)에게만 탭이 보임.
 * 실적 탭 "진도율(월별 실적 추이)"의 원가율 표시 방식을 고른다 — 예전엔 차트 카드 왼쪽 아래 토글 칩(CostRateSwitch)이었으나 메인 탭에서 뺌.
 * 고른 값은 이 브라우저에만 저장(ui.store costRateView) — 다른 사람 화면에는 적용되지 않음
 */
const AdminGraphicSection = () => {
  const view = useUiStore(s => s.costRateView);
  const setView = useUiStore(s => s.setCostRateView);
  const current = VIEWS.find(v => v.id === view) ?? VIEWS[0];
  return (
    <section className={styles.group}>
      <span className={styles.label}>진도율 차트 원가율 표시</span>
      <div className={styles.segment} role="group" aria-label="원가율 표시 방식">
        {VIEWS.map(v => (
          <Button key={v.id} variant="ghost" size="sm"
            className={`${styles.segBtn} ${view === v.id ? styles.segActive : ''}`}
            aria-pressed={view === v.id}
            onClick={() => setView(v.id)}>
            {v.label}
          </Button>
        ))}
      </div>
      <span className={styles.hint}>{current.hint}. 이 브라우저에만 저장되며 다른 사람 화면에는 적용되지 않습니다</span>
    </section>
  );
};

export default AdminGraphicSection;
