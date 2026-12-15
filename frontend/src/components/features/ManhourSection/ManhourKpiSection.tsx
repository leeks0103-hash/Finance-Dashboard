import { KpiCard } from '@/components/ui';
import { useCountUp } from '@/hooks/useCountUp';
import type { ManhourKpiCard } from '@/hooks/viewmodels/useManhourViewModel';
import styles from './Manhour.module.css';

interface Props { cards: ManhourKpiCard[]; /** 경상손익 출처·배분 가정 안내(늘 보임) */ note?: string }

/** 보조 문구는 이 줄 수까지만(넘으면 …, 전체는 마우스오버) — 담당자를 고르면 "비율 검증" 문구가 5줄로 늘어 카드와 아래 화면이 밀리던 것(2026-12-15) */
const SUB_LINES = 2;

/** 카드 한 장 — 숫자는 지금 값에서 새 값으로 이어 가며 바뀜(실적 탭 카드와 같은 useCountUp), 숫자가 아닌 값("7/15 정상")은 그대로 */
const Cell = ({ c }: { c: ManhourKpiCard }) => {
  const n = useCountUp(c.num ?? 0, 700);
  const value = c.num != null && c.fmt ? c.fmt(n) : c.value;
  return (
    <div title={c.title} className={styles.kpiCell}>
      <KpiCard label={c.label} value={value} sub={c.sub} subLines={SUB_LINES} accent={c.accent} />
    </div>
  );
};

/** 맨아워 KPI 카드 5개 — 자리는 고정, 내용만 바뀜(담당자를 고르면 사람 기준). 마우스오버하면 정확한 원 단위 */
const ManhourKpiSection = ({ cards, note }: Props) => (
  <>
    <div className={styles.kpiGrid}>
      {cards.map(c => <Cell key={c.id} c={c} />)}
    </div>
    {note && <p className={styles.profitNote} role="note">{note}</p>}
  </>
);

export default ManhourKpiSection;
