import { KpiCard } from '@/components/ui';
import type { ManhourKpiCard } from '@/hooks/viewmodels/useManhourViewModel';
import styles from './Manhour.module.css';

interface Props { cards: ManhourKpiCard[]; /** 경상손익 출처·배분 가정 안내(늘 보임) */ note?: string }

/** 맨아워 KPI 카드 5개 — 자리는 고정, 내용만 바뀜(담당자를 고르면 사람 기준). 마우스오버하면 정확한 원 단위 */
const ManhourKpiSection = ({ cards, note }: Props) => (
  <>
    <div className={styles.kpiGrid}>
      {cards.map(c => (
        <div key={c.id} title={c.title} className={styles.kpiCell}>
          <KpiCard label={c.label} value={c.value} sub={c.sub} accent={c.accent} />
        </div>
      ))}
    </div>
    {note && <p className={styles.profitNote} role="note">{note}</p>}
  </>
);

export default ManhourKpiSection;
