import type { ChartData, ChartOptions } from 'chart.js';
import { BarChart, ChartCard } from '@/components/ui';
import styles from './Manhour.module.css';

interface Props {
  title: string;
  hint: string;
  labels: string[];
  datasets: ChartData<'bar'>['datasets'];
  options: ChartOptions<'bar'>;
  height: number;
  recon: { state: 'ok' | 'bad' | 'partial'; text: string };
  empty: boolean;
  onPick: (label: string) => void;
}

/** 집계 차트 영역의 **고정** 높이(px) — 막대를 눌러 팀 → 파트 → 개인 → 프로젝트로 내려갈 때마다 막대 수가 달라져도 아래 카드·표가 위아래로 밀리지 않게(2026-12-10 요청).
 *  막대가 적으면 이 높이를 꽉 채우고(막대 굵기는 maxBarThickness로 제한), 많으면 이 안에서 스크롤 */
export const CHART_H = 400;

const RECON_BADGE = { ok: '일치', bad: '불일치', partial: '범위 합계' } as const;

/** 집계 차트 — 단위는 위 팀·파트 칩을 따라감(팀 → 파트 → 개인), 막대를 누르면 칩이 그 선택으로 내려감. 아래 합계 검증 띠 */
const ManhourChartSection = ({ title, hint, labels, datasets, options, height, recon, empty, onPick }: Props) => (
  <ChartCard>
    {/* 안내 문구는 제목 바로 옆(같은 줄) — 예전엔 제목 아래 별도 줄(2026-12-10 요청). 좁으면 제목 아래로 줄바꿈 */}
    <ChartCard.Title>
      <span className={styles.titleGroup}>
        <span className={styles.cardTitle}>{title}</span>
        <span className={styles.titleHint}>{hint}</span>
      </span>
    </ChartCard.Title>
    <ChartCard.Body>
      <div className={styles.chartBody}>
        {empty ? (
          <p className={styles.emptyText}>이 범위에 해당하는 데이터가 없습니다.</p>
        ) : (
          // 영역 높이는 늘 CHART_H — 막대가 많으면(프로젝트 30·100개) 이 안에서 스크롤(위가 담당 매출 큰 순), 적으면 영역을 채움
          <div className={`${styles.chartScroll} ${height > CHART_H ? styles.chartScrollOn : ''}`} style={{ height: CHART_H }} tabIndex={height > CHART_H ? 0 : undefined}
            aria-label={height > CHART_H ? `${title} — 스크롤 영역` : undefined}>
            <div style={{ height: Math.max(height, CHART_H) }}>
              <BarChart labels={labels} datasets={datasets} horizontal options={options} onClick={label => onPick(label)} />
            </div>
          </div>
        )}
        <div className={`${styles.recon} ${styles[`recon_${recon.state}`]}`} role="status">
          <span className={styles.reconBadge}>{RECON_BADGE[recon.state]}</span>
          <span className={styles.reconText}>{recon.text}</span>
        </div>
      </div>
    </ChartCard.Body>
  </ChartCard>
);

export default ManhourChartSection;
