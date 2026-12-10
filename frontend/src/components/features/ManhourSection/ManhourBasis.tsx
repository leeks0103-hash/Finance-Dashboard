import { useUiStore } from '@/store';
import { formatBillionOrRaw, wonTitle } from '@/utils/format';
import type { ManhourProjectRow } from '@/types/manhour.types';
import styles from './ManhourTable.module.css';

const num = (v: number | null) => (v == null ? '-' : String(Math.round(v * 100) / 100));

/** 산출 근거 — 이 담당 매출·경상손익이 어디서 어떻게 나왔는지(출처 = 실적현황 당월 추정, 프로젝트코드 매칭). 계산식은 서버가 계산한 값을 그대로 풀어 보여 줌 */
const ManhourBasis = ({ row }: { row: ManhourProjectRow }) => {
  const b = row.basis;
  const raw = useUiStore(s => s.showRawValues);   // W 단축키 — 표 금액 원 단위
  const won = (v: number | null) => (v == null ? '-' : formatBillionOrRaw(v, raw));
  const mmOk = !row.share_diff;
  return (
    <div className={styles.basis}>
      {b.issue && (
        <div><span className={styles.k}>확인 필요</span>
          <span className={`${styles.pill} ${b.status === 'share_diff' || b.status === 'pct_sum' ? styles.pillWarn : styles.pillBad}`}>{b.status_label}</span>
          <span>{b.issue}</span></div>
      )}
      <div><span className={styles.k}>담당 매출</span>
        <span className={styles.formula} title={wonTitle(row.rev)}>{won(b.total_revenue)} × {num(b.pct)}% = {won(row.rev)}</span></div>
      {/* 직접원가 주석 처리(2026-12-10) — 실적 기준으로 전환
      <div><span className={styles.k}>담당 직접원가</span>
        <span className={styles.formula} title={wonTitle(row.dc)}>{won(b.direct_cost)} × {num(b.pct)}% = {won(row.dc)}</span>
        {b.direct_cost_zero && <span className={`${styles.pill} ${styles.pillWarn}`}>직접원가 0원 — 보고서에 아직 입력되지 않았을 수 있습니다</span>}</div> */}
      <div><span className={styles.k}>담당 경상손익</span>
        <span className={styles.formula} title={wonTitle(row.profit)}>{won(b.total_profit)} × {num(b.pct)}% = {won(row.profit)}</span>
        <span className={styles.muted}>프로젝트 경상손익을 참여비율로 배분한 값(인건비·공통원가·관리비도 같은 비율로 배분하는 가정)</span></div>
      <div><span className={styles.k}>손익률</span>
        <span className={styles.formula}>경상손익 ÷ 매출 = {b.profit_rate == null ? '-' : `${Math.round(b.profit_rate * 10) / 10}%`}</span></div>
      <div><span className={styles.k}>참여비율 합</span>
        <span className={styles.formula}>{num(b.pct_sum)}%</span>
        <span className={`${styles.pill} ${b.pct_ok ? styles.pillOk : styles.pillBad}`}>{b.pct_ok ? '100% 일치' : '100%가 아님'}</span></div>
      <div><span className={styles.k}>맨아워 비중</span>
        <span className={styles.formula}>{num(b.mm)} ÷ {num(b.mm_sum)} = {num(b.share)}%</span>
        <span className={`${styles.pill} ${mmOk ? styles.pillOk : styles.pillBad}`}>{mmOk ? `참여비율 ${num(b.pct)}%와 일치` : `참여비율 ${num(b.pct)}%와 상이`}</span></div>
      <div><span className={styles.k}>Σ참여자 매출</span>
        <span className={styles.formula} title={wonTitle(b.total_revenue)}>{won(b.rev_sum)} {b.rev_ok ? '=' : '≠'} 총매출 {won(b.total_revenue)}</span>
        <span className={`${styles.pill} ${b.rev_ok ? styles.pillOk : styles.pillBad}`}>{b.rev_ok ? '일치' : '불일치'}</span></div>
      {/* 재무 PPT 출처 주석 처리(2026-12-10) — 실적 기준으로 전환
      <div><span className={styles.k}>재무 출처</span>
        {b.finance_stage
          ? <span>재무 표 <b>{b.finance_stage}</b> 행(최종 단계) · 재무 이력 {b.finance_history_count}건 중 1건 사용
            {b.finance_history.length > 1 && <span className={styles.muted}> ({b.finance_history.join(' → ')})</span>}
            {b.finance_file && <span className={styles.muted}> · {b.finance_file}</span>}</span>
          : <span className={`${styles.pill} ${styles.pillBad}`}>재무 보고 없음 — 금액을 계산할 수 없습니다</span>}</div> */}
      <div><span className={styles.k}>실적 출처</span>
        {b.perf_rows > 0
          ? <span>실적현황{b.perf_year && b.perf_month ? ` ${b.perf_year}년 ${b.perf_month}월` : ''} · 프로젝트코드 매칭 · 매출행 {b.perf_rows}건 합 · 진행 <b>{b.perf_progress || '-'}</b>
            {b.perf_name && <span className={styles.muted}> · {b.perf_name}</span>}</span>
          : <span className={`${styles.pill} ${styles.pillBad}`}>실적 없음 — 실적현황에서 이 프로젝트코드를 찾지 못해 금액을 계산할 수 없습니다</span>}</div>
      {b.perf_rows > 0 && b.name_sim != null && (
        <div><span className={styles.k}>프로젝트명 대조</span>
          <span>PPT <b>{b.ppt_name || '-'}</b> <span className={styles.muted}>↔</span> 실적 <b>{b.perf_name || '-'}</b></span>
          <span className={`${styles.pill} ${b.status === 'name_mismatch' ? styles.pillBad : b.name_hint ? styles.pillWarn : styles.pillOk}`} title="두 이름을 정규화해서 비교한 유사도(0~1)">
            {b.status === 'name_mismatch' ? '거의 다름' : b.name_hint ? '많이 다름' : '비슷함'} · 유사도 {num(b.name_sim)}</span>
          {b.name_hint && b.status !== 'name_mismatch' && <span className={styles.muted}>이름 표기만 다를 수 있습니다 — 프로젝트코드가 맞는지 한 번 확인하세요</span>}</div>
      )}
      {b.perf_rows > 1 && (
        <div><span className={styles.k}>실적 합산</span>
          <span className={`${styles.pill} ${styles.pillWarn}`}>같은 프로젝트코드의 실적 매출행 {b.perf_rows}건을 합친 값</span>
          <span className={styles.muted}>맨아워 PPT가 그중 일부만 다룬다면 총매출이 부풀 수 있습니다</span></div>
      )}
      <div><span className={styles.k}>맨아워 출처</span>
        <span>{b.manhour_file} <span className={styles.muted}>({b.manhour_stage} 보고{b.manhour_other_files > 0 ? ` · 다른 단계 파일 ${b.manhour_other_files}개는 쓰지 않음` : ''})</span></span></div>
    </div>
  );
};

export default ManhourBasis;
