import { ErrorBoundary } from '@/components/ErrorBoundary';
import { FadeInSection } from '@/components/FadeInSection';
import { Button, EmptyState, ErrorFallback, LineIcon, RefreshSpinner, Spinner } from '@/components/ui';
import ManhourKpiSection from '@/components/features/ManhourSection/ManhourKpiSection';
import ManhourChartSection from '@/components/features/ManhourSection/ManhourChartSection';
import ManhourPersonCards from '@/components/features/ManhourSection/ManhourPersonCards';
import ManhourTable from '@/components/features/ManhourSection/ManhourTable';
import { useManhourViewModel } from '@/hooks/viewmodels/useManhourViewModel';
import styles from './ManhourPage.module.css';

/**
 * 맨아워 탭 — 담당자별 매출·경상손익(실적현황 당월 추정 매출·경상손익 × 참여비율, 프로젝트코드로 매칭). 직접원가는 안 씀(2026-12-10). 필터바는 TabLayout이 그림.
 * 순서: KPI 카드 5 → 집계 차트(팀 → 파트 → 개인) → 개인별 카드 → 프로젝트 상세 표(1뎁스 담당자 → 2뎁스 프로젝트 → 산출 근거)
 */
const ManhourPage = () => {
  const vm = useManhourViewModel();

  if (vm.isLoading) return <main className={styles.main}><Spinner label="맨아워 데이터를 불러오는 중…" /></main>;
  if (vm.isError) {
    return (
      <main className={styles.main}>
        <ErrorFallback title="맨아워 데이터를 불러오지 못했습니다" message="서버 응답이 없습니다. 잠시 뒤 다시 시도해 주세요." onRetry={() => { void vm.refetch(); }} />
      </main>
    );
  }
  if (vm.isEmpty) {
    return (
      <main className={styles.main}>
        <EmptyState icon={<LineIcon kind="note" size={36} />} title="맨아워 데이터가 아직 없습니다"
          description="관리자가 맨아워 PPT 추출을 실행하면 이 탭에 담당자별 매출·경상손익이 표시됩니다." />
      </main>
    );
  }

  return (
    <main className={styles.main}>
      {vm.demo && (
        <div className={styles.demoNote} role="note">
          <b>시험 데이터</b> — 실제 맨아워 추출 파일이 아직 없어서, 시험용 PPT 5개(테스트 폴더)의 값으로 화면을 보여 주고 있습니다.
          실제 파일이 만들어지면 자동으로 실제 데이터로 바뀝니다.
        </div>
      )}

      <FadeInSection delay={0} refreshing={vm.isFetching}>
        <ErrorBoundary><ManhourKpiSection cards={vm.kpiCards} note={vm.profitNote} /></ErrorBoundary>
      </FadeInSection>

      {vm.chart && (
        <FadeInSection delay={100} refreshing={vm.isFetching}>
          <ErrorBoundary>
            <ManhourChartSection title={vm.chart.title} hint={vm.chart.hint} labels={vm.chart.labels} datasets={vm.chart.datasets}
              options={vm.chart.options} height={vm.chart.height} recon={vm.chart.recon} empty={vm.chart.rows.length === 0}
              onPick={vm.pickChartRow} />
          </ErrorBoundary>
        </FadeInSection>
      )}

      <FadeInSection delay={200} refreshing={vm.isFetching}>
        <section className={styles.section}>
          <div className={styles.sectionHead}>
            <h3 className={styles.sectionTitle}>개인별 그래프</h3>
            {vm.who && <Button size="sm" onClick={vm.clearWho}>{vm.who} 선택 풀기</Button>}
          </div>
          <ErrorBoundary><ManhourPersonCards cards={vm.cards} focus={vm.who} onPick={vm.pickCard} /></ErrorBoundary>
        </section>
      </FadeInSection>

      <FadeInSection delay={300}>
        <ErrorBoundary>
          <ManhourTable {...vm.table} year={vm.year} />
        </ErrorBoundary>
      </FadeInSection>

      <RefreshSpinner active={vm.isFetching} />
    </main>
  );
};

export default ManhourPage;
