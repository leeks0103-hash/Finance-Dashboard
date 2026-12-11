import { lazy, Suspense, useState, useEffect, useMemo } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useChartTheme } from '@/hooks';
import { pathToTab } from '@/utils/routing';
import { useBackgroundPrefetch } from '@/hooks/useBackgroundPrefetch';
import { useUiStore } from '@/store';
import FilterPanel  from '@/components/features/FilterPanel';
import ActionBar    from '@/components/features/ActionBar';
import PerfFilter   from '@/layouts/PerformanceFilterBar/PerformanceFilterBar';
import PerfUpdateNote from '@/components/features/PerfUpdateNote';
import ManhourFilter from '@/layouts/ManhourFilterBar';
import styles from './TabLayout.module.css';

import type { TabId } from '@/components/ui/TabNav/TabNav';

const FinancePage      = lazy(() => import('@/pages/Finance'));
const KpiPage          = lazy(() => import('@/pages/Kpi'));
const PerformancePage  = lazy(() => import('@/pages/Performance'));
const SatisfactionPage = lazy(() => import('@/pages/Satisfaction'));
const ManhourPage      = lazy(() => import('@/pages/Manhour'));

/** authChecking — 저장된 로그인을 서버에 확인하는 중(그동안 관리자 여부를 모르니 맨아워에서 쫓아내지 않고 기다림) */
const TabLayout = ({ authChecking = false }: { authChecking?: boolean }) => {
  useChartTheme();
  useBackgroundPrefetch();

  const location = useLocation();

  const activeTab    = useMemo(() => pathToTab(location.pathname), [location.pathname]);
  const isFinance    = activeTab === 'finance';
  const isKpi        = activeTab === 'kpi';
  const isPerformance = activeTab === 'performance';
  const isAdmin      = useUiStore(s => s.adminAuthed);   // 맨아워는 관리자만(2026-12-11) — 서버도 403
  const manhourBlocked = activeTab === 'manhour' && !isAdmin;
  const isManhour    = activeTab === 'manhour' && isAdmin;

  const [mounted, setMounted] = useState<Set<TabId>>(() => new Set([pathToTab(location.pathname)]));
  useEffect(() => {
    setMounted(prev => {
      if (prev.has(activeTab)) return prev;
      return new Set([...prev, activeTab]);
    });
  }, [activeTab]);

  const show = (tab: TabId): React.CSSProperties =>
    ({ display: activeTab === tab ? undefined : 'none' });

  // 관리자가 아닌 사람이 /manhour 주소로 들어오면 첫 화면으로(로그인 확인 중엔 기다림). 모든 훅 호출 뒤에 둠
  if (manhourBlocked && !authChecking) return <Navigate to="/performance" replace />;

  return (
    <>
      {/* filterGroup — 재무·실적만. KPI는 칩 필터바 제거(파트/보고단계 셀렉트는 KpiPage 안으로),
          다운로드 버튼은 Navbar로 이동 → KPI 탭에선 이 바 자체를 렌더하지 않음.
          실적현황도 다운로드 버튼(PerformanceActionBar)은 동일하게 Navbar로 이동됐지만,
          오른쪽 끝 "최종 업데이트" 표시는 filterGroup에 그대로 남아있어야 해서 복구(2026-09-17) —
          .filterGroup > :last-child가 margin-left:auto라 이 두 번째 자식이 오른쪽 끝에 붙음 */}
      {!isKpi && (
        <div className={styles.filterGroup} data-tour="filter">
          {isFinance && <><FilterPanel /><ActionBar /></>}
          {/* 실적 — 왼쪽 팀·파트 필터 / 오른쪽 끝 "경영실적 현황 업데이트"(직접 입력, 2026-10-14) */}
          {isPerformance && (
            <div className={styles.filterRow}>
              <PerfFilter />
              <PerfUpdateNote />
            </div>
          )}
          {/* 맨아워 — 연도 · 팀/파트 칩 · 담당자 검색, 오른쪽 끝 데이터 기준 표시(2026-12-09) */}
          {isManhour && <ManhourFilter />}
        </div>
      )}

      {/* ── 재무현황(구 실적 현황) — 항상 마운트, 랜딩 탭 ── */}
      <div className={styles.pageContent} style={show('performance')}>
        <Suspense fallback={null}>
          <PerformancePage />
        </Suspense>
      </div>

      {/* ── KPI — 첫 방문 후 keep-mount ── */}
      {mounted.has('kpi') && (
        <div className={styles.pageContent} style={show('kpi')}>
          <Suspense fallback={null}>
            <KpiPage />
          </Suspense>
        </div>
      )}

      {/* ── 재무 데이터(구 탭, /finance URL 직접 접근용) — 첫 방문 후 keep-mount ── */}
      {mounted.has('finance') && (
        <div className={styles.pageContent} style={show('finance')}>
          <Suspense fallback={null}>
            <FinancePage />
          </Suspense>
        </div>
      )}

      {/* ── 맨아워 — 첫 방문 후 keep-mount ── */}
      {mounted.has('manhour') && isAdmin && (
        <div className={styles.pageContent} style={show('manhour')}>
          <Suspense fallback={null}>
            <ManhourPage />
          </Suspense>
        </div>
      )}

      {/* ── 강사만족도 — 첫 방문 후 keep-mount (데이터 소스 미정, 플레이스홀더) ── */}
      {mounted.has('satisfaction') && (
        <div className={styles.pageContent} style={show('satisfaction')}>
          <Suspense fallback={null}>
            <SatisfactionPage />
          </Suspense>
        </div>
      )}
    </>
  );
};

export default TabLayout;
