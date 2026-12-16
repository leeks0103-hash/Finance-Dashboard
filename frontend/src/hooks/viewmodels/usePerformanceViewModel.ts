import { useState, useMemo, useEffect, useRef } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { usePerformanceSummary } from '@/hooks/usePerformanceSummary';
import { usePerformanceData, usePerformanceOptions } from '@/hooks/usePerformanceData';
import { useDebouncedSearch } from '@/hooks/useDebouncedSearch';
import { buildServerPagination, buildServerSearch } from './serverTableProps';
import { useReactPagination } from '@/lib/pagination';
// import { useCountUp } from '@/hooks/useCountUp';   // 카운트업 카드 주석 처리(2026-10-27)
import { usePerfStore } from '@/store/perf.store';
import { useQuickSearchStore } from '@/store/quickSearch.store';
import { useFinanceCompletedCodes } from '@/hooks/useFinanceCodes';
import { pickAutoExpandRow } from '@/utils/projectCode';
import { formatEok, toEokNum, stripPartPrefix, thousandWonTitle } from '@/utils';
import { usePerfPeriod, type PerfPeriod } from '@/hooks/usePerfPeriod';
import { partRank, sortParts, sortTeams } from '@/utils/partOrder';
import { getProjects } from '@/api/finance.api';
import { perfExportHref } from '@/api/performance.api';
import { STALE_5MIN, GC_10MIN } from '@/hooks/queryClient';
import type { PerfProject } from '@/types/performance.types';
import type { Project, Filters } from '@/types/finance.types';
import type { ServerPagination, ServerSearch, ServerSorting, ServerColumnFilters } from '@/components/ui/DataTable';
import type { ColumnFilterValue } from '@/types/columnFilter.types';
import { useServerSort } from '@/hooks/useServerSort';

const FINANCE_EMPTY_FILTERS: Filters = { years: [], parts: [], stages: [] };

type PerfAccent = 'brand' | 'warn' | 'profit' | 'loss' | 'purple';
/** 차트 색상 팔레트(ChartPalette)의 역할 이름 중 카드 상단 바에 쓰는 것 */
export type PerfColorRole = 'revenue' | 'profit' | 'loss' | 'costDirect' | 'costOverhead' | 'costLabor' | 'costMgmt' | 'costProfit';

/** 계획 → 추정(연간) 두 값을 나란히 비교하는 카드 (매출·원가·공통원가·매출이익·관리비·경상손익) */
export interface PerfCompareCardData {
  kind:    'compare';
  id:      string;
  label:   string;
  /** 제목 아래 줄(회색 작은 글씨) — 계산식 안내, 예: 매출이익 카드의 "매출 - (직접원가 + 공통원가)"(2026-10-23) */
  labelNote?: string;
  /** 값(계획 / 추정) 바로 아래 보조 줄(회색 작은 글씨) — 예: 관리비 "매출 대비 11.6%", 경상손익 "손익률 4.6%"(2026-10-27) */
  sub?:    string;
  /** true면 보조 줄(sub)을 왼쪽이 아니라 추정 값 오른쪽 끝에 맞춤 — 보조 줄 전부(매출 대비 N%·손익률·매출이익 계산식, 2026-11-04) */
  subRight?: boolean;
  /** 추정 값 위에 얹는 "계획 대비 추정" 비율 — 예: "112.0%"(백엔드 est_plan_rate). 계획 값이 없으면 undefined(2026-10-27) */
  rateStr?: string;
  /** 비율 앞 글자 — 기본 "계획 대비". 2027 계획 보기는 "26 추정 대비"(27 계획 ÷ 26 추정)(2026-10-29) */
  rateLabel?: string;
  accent:  PerfAccent;
  /** 카드 상단 2px 바 색 — 차트 색상 역할(매출·직접원가·공통원가·인건비·관리비·경상손익 …)에 맞춤(2026-10-27).
   *  색 자체는 안 들고 역할 이름만 — 실제 색은 카드가 useChartPalette로 읽음(사용자가 고른 차트 색·주간/야간 반영). 없으면 accent 색 */
  colorRole?: PerfColorRole;
  planStr: string;   // "321.3억"
  estStr:  string;   // "376.5억"
  planNum: number;   // 억 (미니 막대용)
  estNum:  number;
  diffStr: string;   // "+55.2억" / "-3.1억" — 계획 값이 없으면 '' (차이 표시 안 함)
  diffUp:  boolean;
  /** 마우스오버 툴팁(2026-11-02) — 카드는 억 소수 첫째 자리로 줄여 보이므로 정확한 원 단위 값. 값이 없으면 undefined(툴팁 없음) */
  planTitle?: string;   // 예: "계획 3,212,909,760원"
  estTitle?:  string;   // 예: "추정 3,599,100,000원"
  diffTitle?: string;   // 예: "차이(추정 − 계획) +386,190,240원"
}

/** 단일 값 카드 (경상손익·누계 실적) — 기존 형태 유지 */
export interface PerfSingleCardData {
  kind:    'single';
  id:      string;
  label:   string;
  value:   string;
  sub:     string;
  /** 값 옆 보조 수치(KpiCard valueNote) */
  valueNote?: string;
  accent:  PerfAccent;
  trendUp: boolean;
  trend?:  string;
}

export type PerfKpiCard = PerfCompareCardData | PerfSingleCardData;

export interface PerfPartRow {
  part:            string;
  planInitial:     string;
  junActual:       string;
  junCost:         string;
  junCheckTotal:   string;
  /** 연간 추정 기준 경상손익 (엑셀 BF열) */
  operatingProfit: string;
  /** 연간 추정 기준 손익률 */
  profitRate:      string;
  /** 누계(1~기준월) 경상손익 — 누계매출·누계원가와 같은 기간 */
  accOperatingProfit: string;
  /** 누계 손익률 */
  accProfitRate:      string;
  /** 누계 경상손익이 음수인가 (연간 isLoss와 별개) */
  isAccLoss:          boolean;
  count:           number;
  isLoss:          boolean;
  planInitialNum:  number;
  /** 연간 추정 매출(억) — 파트별 매출 진행 현황의 분모 */
  junCheckTotalNum: number;
  junActualNum:    number;
  junCostNum:      number;
  profitRateNum:   number;
  costRateStr:     string;
  achieveRateNum:  number;
}

export interface PerformanceViewModel {
  isLoading:     boolean;
  isFetching:    boolean;
  /** 요약(카드·차트)을 다시 불러오는 중 — 이전 값은 그대로 두고 섹션만 살짝 흐리게(2026-10-28) */
  isSummaryFetching: boolean;
  /** 요약(카드·차트) 조회 문제(2026-11-04, QA UI M1·M2) — 'error': 서버 오류(이 필터의 값이 없음) / 'offline': 네트워크가 끊겨 재조회 대기 중
   *  (이때 화면 숫자는 이전 필터 기준 — keepPreviousData라 조용히 남아 칩과 어긋났음) / null: 정상 */
  summaryIssue:  'error' | 'offline' | null;
  /** 요약 다시 불러오기 */
  refetchSummary: () => void;
  isEmpty:       boolean;
  kpiCards:      PerfKpiCard[];
  byPart:        PerfPartRow[];
  projects:      PerfProject[];
  /** 실적 엑셀에 새로 생겨 코드 수정 없이 자동 추가된 열 — 프로젝트 상세 표 끝에 붙임(2026-12-16) */
  extraCols:     { key: string; label: string }[];
  parts:         string[];
  selectedParts: string[];
  togglePart:    (part: string) => void;
  resetFilters:  () => void;
  serverPagination: ServerPagination;
  /** 전체 기준 정렬(서버) */
  serverSorting:    ServerSorting;
  serverSearch:     ServerSearch;
  /** 검색 중 재무 이력이 있는 첫 프로젝트 행의 키 — 그 행의 재무 이력(2뎁스)을 자동으로 펼침. 검색 안 하면 null */
  autoExpandKey:     string | null;
  /** 2depth: 재무 데이터 검색 결과 — 섹션 비활성(2026-09-30), 복구용으로 필드만 유지 */
  financeResults:    Project[];
  hasFinanceResults: boolean;
  financeSearchTerm: string;
  /** 진행단계 — 값 종류가 적고 고정적이라 자유 검색 대신 셀렉트박스로 필터링(프로젝트 상세 전용,
   *  2026-09-21 요청 — 예전엔 검색 필드 옵션 중 하나였는데 "뭘 검색해야 하는지 모르겠다"는
   *  피드백으로 전용 셀렉트로 분리) */
  progressOptions:  string[];
  selectedProgress: string;
  setProgress:      (v: string) => void;
  /** 기준 시점(실제로 읽은 시트) — "1~N월" 표기·표 머리글용 */
  period:           PerfPeriod;
  /** 프로젝트 상세 엑셀(1뎁스 + 배지) 다운로드 주소 — 지금 표와 같은 필터·검색·정렬 */
  exportHref:       string;
  /** 머리글 깔때기 열 필터 — 서버가 거름(엑셀 다운로드에도 같이 걸림) */
  serverColumnFilters: ServerColumnFilters;
  /** 열 필터 고르기 목록 — 열 id → 값들(진행·팀·파트·담당자) */
  filterOptions:    Record<string, string[]>;
}

const SEARCH_FIELD_OPTIONS = [
  { value: '',             label: '전체' },
  { value: 'project_code', label: '프로젝트코드' },
  { value: 'project_name', label: '프로젝트명' },
  { value: 'manager',      label: '담당자' },
  { value: 'part',         label: '파트' },
  { value: 'team',         label: '팀' },
];

export const usePerformanceViewModel = (): PerformanceViewModel => {
  const pagination = useReactPagination(20);
  const sort = useServerSort(pagination.resetToFirstPage, 'performance-project');
  const [searchField, setSearchField] = useState('');
  const [selectedProgress, setSelectedProgress] = useState('');
  const [columnFilters, setColumnFilters] = useState<ColumnFilterValue[]>([]);
  const search = useDebouncedSearch(350);

  // 상단 팀·파트 필터(store)가 바뀌면 1쪽으로(2026-11-04, QA H2) — 정렬·검색·진행 단계는 바꿀 때 리셋했지만 이쪽은 안 해서, 마지막 페이지에서
  // 필터를 바꾸면 "119건"인데 16/6쪽·"검색 결과 없음"으로 어긋났음. 렌더 중 상태 갱신(이전 값과 비교)이라 범위 밖 페이지로 요청이 한 번 나가지 않음
  const selectedParts = usePerfStore(s => s.selectedParts);
  const selectedTeam  = usePerfStore(s => s.selectedTeam);
  const scopeKey = `${selectedTeam}|${selectedParts.join(',')}`;
  const prevScopeKey = useRef(scopeKey);
  if (prevScopeKey.current !== scopeKey) {
    prevScopeKey.current = scopeKey;
    pagination.resetToFirstPage();
  }

  // 실적 인사이트 코드 클릭 → 검색창 자동 채우기
  const perfQuick  = useQuickSearchStore(s => s.perf);
  const clearPerfQ = useQuickSearchStore(s => s.setPerf);
  useEffect(() => {
    if (!perfQuick) return;
    search.setFilter(perfQuick);
    pagination.resetToFirstPage();
    clearPerfQ('');
  }, [perfQuick]); // eslint-disable-line react-hooks/exhaustive-deps

  const setProgress = (v: string) => {
    setSelectedProgress(v);
    pagination.resetToFirstPage();
  };

  const { data: summary,    isLoading: sumLoading, isFetching: sumFetching, isError: sumError, isPaused: sumPaused, refetch: refetchSum } = usePerformanceSummary();
  const period = usePerfPeriod();
  const { data: paged,      isLoading: projLoading, isFetching } = usePerformanceData({
    page: pagination.page, pageSize: pagination.pageSize, search: search.debouncedValue, field: searchField,
    sortBy: sort.sortBy ?? undefined, sortDir: sort.sortDir,
  }, selectedProgress, columnFilters);
  const { data: options } = usePerformanceOptions();
  // 열 필터 고르기 목록 — 파트는 원문자(①~) 뗀 이름으로(서버가 양쪽 다 맞춰 줌), 화면 정렬 순서대로
  const filterOptions = useMemo<Record<string, string[]>>(() => ({
    progress: options?.progress ?? [],
    team:     sortTeams(options?.teams ?? []),
    part:     sortParts((options?.parts ?? []).map(stripPartPrefix)),
    manager:  options?.managers ?? [],
  }), [options]);

  // 2depth: 실적 검색과 동일한 debounced 값으로 재무 API 병렬 조회
  // ── 비활성(2026-09-30) — 검색하면 프로젝트 상세 아래에 "재무 데이터 검색 결과" 표가 따로 생겨
  //    "왜 갑자기 표가 2개지?" 헷갈림. 대신 검색 결과 행의 재무 이력(2뎁스)을 자동으로 펼침(autoExpandKey).
  //    복구 시: 아래 false를 지우고 PerformancePage의 FinanceSearchResults 블록 주석 해제
  const FINANCE_SEARCH_SECTION = false;
  const financeSearchEnabled = FINANCE_SEARCH_SECTION && search.debouncedValue.trim().length > 0;
  const { data: financeData } = useQuery({
    queryKey: ['finance-2depth', search.debouncedValue],
    queryFn:  () => getProjects(FINANCE_EMPTY_FILTERS, {
      page: 1, pageSize: 50,
      search: search.debouncedValue,
      field: '',
    }).then(r => r.data),
    enabled:   financeSearchEnabled,
    // 검색어가 바뀔 때마다 data가 undefined로 비면 2depth 섹션이 사라졌다 다시 생기며 번쩍임 — 이전 결과 유지
    placeholderData: keepPreviousData,
    staleTime: STALE_5MIN,
    gcTime:    GC_10MIN,
  });
  const financeResults: Project[] = financeData ?? [];
  const togglePart    = usePerfStore(s => s.togglePart);
  const reset         = usePerfStore(s => s.reset);

  const isLoading = sumLoading || projLoading;
  const total     = summary?.total;

  // [누계 실적 카드 — 주석 처리 2026-10-23] 그 수치는 "진도율(월별 실적 추이)" 옆에 보여줄 예정 — 복구/이전 시 아래 변수·카드 같이 해제
  // const junActualRaw = total?.jun_actual       ?? 0;
  // const planRaw      = total?.plan_initial     ?? 0;
  // [관리비·경상손익 카드를 계획/추정 비교형으로 바꾸며 카운트업 변수 주석 처리 — 2026-10-27] 복구 시 위 주석 카드와 같이 해제
  // const profitRaw    = total?.operating_profit ?? 0;
  // const mgmtRaw      = total?.cost_mgmt        ?? 0;
  // const rateRaw      = total?.avg_profit_rate  ?? 0;

  // const animJun    = useCountUp(toEokNum(junActualRaw));
  // const animProfit = useCountUp(toEokNum(profitRaw));
  // const animMgmt   = useCountUp(toEokNum(mgmtRaw));
  // const animRate   = useCountUp(rateRaw);

  const kpiCards: PerfKpiCard[] = useMemo(() => {
    if (!total) return [];

    // 계획 → 추정(연간) 2값 비교 카드. 값은 매출행/원가행 각각의 합 (천원 → 억)
    const mk = (
      id: string, label: string, accent: PerfAccent, planK: number | null, estK: number, colorRole?: PerfColorRole,
    ): PerfCompareCardData => {
      const e = toEokNum(estK);
      // 계획 대비 추정(%) — 백엔드 계산값(est_plan_rate) 그대로 표시. 계획이 없으면 안 그림
      const rate = total.est_plan_rate?.[id];
      const rateStr = rate == null ? undefined : `${rate.toFixed(1)}%`;
      // 마우스오버 툴팁 = 정확한 원 단위 값(천원 × 1000)
      const estTitle = `추정 ${thousandWonTitle(estK)}`;
      // 계획 값이 없으면(관리비·경상손익: 팀·파트 필터 중이거나 시트 합계 블록을 못 읽음) 계획 칸 '-', 차이 표시 없음
      if (planK == null) {
        return {
          kind: 'compare', id, label, accent, colorRole, rateStr,
          planStr: '-', estStr: `${e.toFixed(1)}억원`,
          planNum: 0, estNum: e,
          diffStr: '', diffUp: true,
          estTitle,
        };
      }
      const p = toEokNum(planK);
      const d = +(e - p).toFixed(1);
      return {
        kind: 'compare', id, label, accent, colorRole, rateStr,
        planStr: `${p.toFixed(1)}억원`, estStr: `${e.toFixed(1)}억원`,
        planNum: p, estNum: e,
        diffStr: `${d >= 0 ? '+' : ''}${d.toFixed(1)}억원`, diffUp: d >= 0,
        planTitle: `계획 ${thousandWonTitle(planK)}`,
        estTitle,
        diffTitle: `차이(추정 − 계획) ${thousandWonTitle(estK - planK, true)}`,
      };
    };

    // 직접원가·공통원가·인건비 카드 보조 줄(2026-11-04) — 관리비와 같이 값 아래 "매출 대비 N%"(추정 기준, 백엔드 est_*_rate)
    const revRatioSub = (r: number | null | undefined) => (r == null ? undefined : `매출 대비 ${r.toFixed(1)}%`);

    const compareCards = [
      mk('revenue',     '매출 (계획/추정)', 'brand',  total.plan_initial,   total.jun_check_total, 'revenue'),
      { ...mk('cost',   '직접원가 (계획/추정)', 'purple', total.plan_cost,      total.jun_cost, 'costDirect'),
        sub: revRatioSub(total.est_cost_rate), subRight: true },
      // 공통원가 카드(2026-10-27) — 직접 원가와 매출이익 카드 사이. 계획 = 시트 합계 블록의 사업계획 기준 값(plan_overhead),
      // 추정 = 매출행 BD 합(cost_overhead). 팀·파트 필터 중엔 계획도 추정 공통원가로 대체됨(plan_overhead_source 'estimate').
      // plan_overhead는 Flask 재시작 전엔 없을 수 있어 추정 값으로 폴백
      // 팀·파트 필터 중이면 계획 공통원가는 전사 값뿐이라 팀별 계획이 없음 — 백엔드가 추정으로 대체한 값(plan_overhead_source 'estimate')을
      // 계획 칸에 그대로 보이면 계획=추정으로 오해하므로 '-'로 비움(2026-10-27, 처음엔 추정 값을 그대로 보였던 것을 정정).
      // 매출이익 카드의 계획 칸 계산(plan_gross)은 백엔드 대체 규칙 그대로
      { ...mk('overhead', '공통원가 (계획/추정)', 'purple',
         total.plan_overhead_source === 'estimate' ? null : (total.plan_overhead ?? total.cost_overhead), total.cost_overhead, 'costOverhead'),
        sub: revRatioSub(total.est_overhead_rate), subRight: true },
      // 계획 칸 공통원가 = 시트 합계 블록의 사업계획 기준 값(백엔드 plan_overhead, 2026-10-23) — 빨간 "계획" 표시(planWarn)는 뺌.
      // 블록을 못 읽거나 팀·파트 필터 중이면 백엔드가 추정 공통원가로 대체(plan_overhead_source 'estimate')
      { ...mk('grossProfit', '매출이익 (계획/추정)',
         total.est_gross >= 0 ? 'profit' : 'loss',
         // 매출이익 = 매출 − (직접원가 + 공통원가)(2026-10-23 변경). 백엔드 계산값(performance.py plan_gross/est_gross) 그대로 사용
         total.plan_gross,
         total.est_gross,
         // 매출이익은 전용 역할이 없어 이익(profit, 파랑) / 마이너스면 손실(loss, 빨강) 색
         total.est_gross >= 0 ? 'profit' : 'loss'),
        // 값 아래 오른쪽 "매출 대비 N%"(est_gross_rate). 계산식은 제목 아래 줄(labelNote — 다른 카드에선 비는 자리, 11-05 요청 "(계획/추정) 자리로 이동").
        // 이력: 10-23 제목 아래(labelNote) → 10-27 값 아래(sub) → 11-04 매출 대비 아래/같은 줄(subNote) → 11-05 다시 제목 아래
        sub: revRatioSub(total.est_gross_rate), subRight: true, labelNote: '매출 - (직접/공통 원가)' },
    ];

    // 관리비·경상손익 카드(2026-10-27) — 계획/추정 비교형으로 바꿈. 계획 = 시트 합계 블록의 사업계획 기준 값
    // (백엔드 plan_mgmt / plan_operating_profit, 천원). 팀·파트 필터 중이거나 못 읽으면 null → 계획 칸 '-'.
    // 예전 단일값 카드의 보조 줄(관리비 "매출 대비 N%", 경상손익 "손익률 N%")은 값 바로 아래(sub) — 추정 기준, 예전 위치 그대로.
    // 예전 단일값 카드(카운트업 애니메이션 포함)는 아래에 주석으로 보존
    const mgmtRate = total.est_mgmt_rate
      ?? (total.jun_check_total > 0 ? Math.round(total.cost_mgmt / total.jun_check_total * 1000) / 10 : null);
    // 인건비 카드(2026-10-27) — 계획 = 시트 합계 블록 '인건비' 줄(plan_labor), 추정 = 매출행 인건비 합(cost_labor).
    // 관리비·경상손익과 같이 팀·파트 필터 중이거나 못 읽으면 계획 칸 '-'
    const laborCard: PerfCompareCardData = {
      ...mk('labor', '인건비 (계획/추정)', 'purple', total.plan_labor ?? null, total.cost_labor, 'costLabor'),
      sub: revRatioSub(total.est_labor_rate),
      subRight: true,
    };
    const mgmtCard: PerfCompareCardData = {
      ...mk('mgmt', '관리비 (계획/추정)', 'purple', total.plan_mgmt ?? null, total.cost_mgmt, 'costMgmt'),
      sub: mgmtRate == null ? undefined : `매출 대비 ${mgmtRate.toFixed(1)}%`,
      subRight: true,
    };
    const profitCard: PerfCompareCardData = {
      ...mk('profit', '경상손익 (계획/추정)', total.operating_profit >= 0 ? 'profit' : 'loss',
        total.plan_operating_profit ?? null, total.operating_profit, 'costProfit'),
      sub: `손익률 ${(total.avg_profit_rate ?? 0).toFixed(1)}%`,
      subRight: true,
    };

    return [
      ...compareCards,
      laborCard,
      mgmtCard,
      profitCard,
      // [예전 단일값 카드 — 주석 처리 2026-10-27] 관리비(추정만)·경상손익(추정만) 카드. 복구 시 위 mgmtCard·profitCard 대신 쓰고
      // animMgmt/animProfit/animRate(useCountUp)·profitRaw 등 아래 주석 변수도 같이 해제
      // {
      //   kind: 'single', id: 'mgmt', label: '당해 연도 추정 관리비',
      //   value: `${animMgmt.toFixed(1)}억원`,
      //   sub: (() => { const r = total.est_mgmt_rate ?? (total.jun_check_total > 0 ? Math.round(total.cost_mgmt / total.jun_check_total * 1000) / 10 : null); return r == null ? '' : `매출 대비 ${r.toFixed(1)}%`; })(),
      //   accent: 'purple', trendUp: true,
      // },
      // {
      //   kind: 'single', id: 'profit', label: '당해 연도 추정 경상손익',
      //   value: `${animProfit.toFixed(1)}억원`, sub: `손익률 ${animRate.toFixed(1)}%`,
      //   accent: profitRaw >= 0 ? 'profit' : 'loss', trendUp: profitRaw >= 0,
      // },
      // [누계 실적 카드 — 주석 처리 2026-10-23] 수치는 "진도율(월별 실적 추이)" 옆에 보여줄 예정(복구 시 위 변수·PerformanceKpiSection DEFAULT_KPI_ORDER도 해제)
      // {
      //   kind: 'single', id: 'junActual', label: `매출/원가 추정 누계 실적 (1~${period.month})`,
      //   value: `${animJun.toFixed(1)}억원`,
      //   // 진행률 = 누계 매출 ÷ 연간 추정 매출 × 100(백엔드 est_progress_rate). Flask 재시작 전(필드 없음)만 같은 식으로 폴백
      //   valueNote: (() => {
      //     const r = total.est_progress_rate
      //       ?? (total.jun_check_total > 0 ? Math.round(total.jun_actual / total.jun_check_total * 1000) / 10 : null);
      //     return r == null ? undefined : `(진행률 ${r.toFixed(1)}%)`;
      //   })(),
      //   // 원가도 진행률 = 누계 원가 ÷ 연간 추정 원가 × 100(백엔드 est_cost_progress_rate, 재시작 전 폴백)
      //   sub: (() => {
      //     const r = total.est_cost_progress_rate
      //       ?? (total.jun_cost > 0 ? Math.round(total.jun_cost_actual / total.jun_cost * 1000) / 10 : null);
      //     return `원가 ${formatEok(total.jun_cost_actual)}원${r == null ? '' : ` (진행률 ${r.toFixed(1)}%)`}`;
      //   })(),
      //   accent: junActualRaw >= planRaw ? 'profit' : 'warn',
      //   trendUp: junActualRaw >= 0,
      // },
    ];
  }, [total]);   // 누계 실적 카드 주석 처리로 animJun·planRaw·junActualRaw·period.month 뺌(2026-10-23)

  const byPart = useMemo((): PerfPartRow[] => {
    if (!summary?.by_part) return [];
    return Object.entries(summary.by_part)
      .sort((a, b) => partRank(a[0]) - partRank(b[0]))   // 담당자 지정 고정 순서
      .map(([part, s]) => {
        const planInitialNum = toEokNum(s.plan_initial);
        const junActualNum   = toEokNum(s.jun_actual);
        const junCostNum     = toEokNum(s.jun_cost);
        // 원가율·진행률은 백엔드 /api/performance/summary by_part 가 계산 (raw 기준)
        const costRate = s.cost_rate != null ? `${s.cost_rate.toFixed(1)}%` : '-';
        // 파트별 매출 진행 현황 = 누계매출 ÷ 연간 추정매출(2026-10-02, 예전엔 ÷ 계획매출).
        // 백엔드 est_progress_rate 우선, Flask 재시작 전(필드 없음)만 같은 식으로 폴백
        const achieveRateNum = s.est_progress_rate
          ?? (s.jun_check_total > 0 ? Math.round(s.jun_actual / s.jun_check_total * 1000) / 10 : 0);
        return {
          part,
          planInitial: formatEok(s.plan_initial), junActual: formatEok(s.jun_actual),
          junCost: formatEok(s.jun_cost), junCheckTotal: formatEok(s.jun_check_total),
          operatingProfit: formatEok(s.operating_profit), profitRate: `${s.avg_profit_rate.toFixed(1)}%`,
          accOperatingProfit: formatEok(s.acc_operating_profit),
          accProfitRate: `${(s.acc_profit_rate ?? 0).toFixed(1)}%`,
          isAccLoss: (s.acc_operating_profit ?? 0) < 0,
          count: s.count, isLoss: s.operating_profit < 0,
          planInitialNum, junCheckTotalNum: toEokNum(s.jun_check_total), junActualNum, junCostNum, profitRateNum: s.avg_profit_rate, costRateStr: costRate,
          achieveRateNum,
        };
      });
  }, [summary?.by_part]);

  const projects: PerfProject[] = paged?.rows ?? [];

  // 검색 결과에서 "완료" 단계 재무 보고 데이터가 정확히 1건일 때만 그 행의 2뎁스를 자동 펼침(규칙은 pickAutoExpandRow).
  // 그 밖(완료 보고 없음·여러 행·여러 건)은 그냥 둠 — 더블클릭으로는 그대로 열림(2026-11-02, 예전엔 재무 이력이 있으면 무조건 펼침).
  // 조회 중엔 옛 결과 기준으로 열리지 않게 null. 행 키는 PerformancePage expandableRow.getKey와 같은 _row_num
  const { data: completedCodes } = useFinanceCompletedCodes();
  const searching = search.debouncedValue.trim().length > 0;
  const autoExpandKey = useMemo(() => {
    if (!searching || isFetching) return null;
    const hit = pickAutoExpandRow(paged?.rows ?? [], completedCodes);
    return hit ? String(hit._row_num) : null;
  }, [searching, isFetching, completedCodes, paged]);

  return {
    isLoading, isFetching: isFetching ?? false,
    // 처음 로딩(isLoading)은 스켈레톤이 맡으므로 재조회일 때만
    isSummaryFetching: !!sumFetching && !sumLoading,
    summaryIssue: sumPaused ? 'offline' : sumError ? 'error' : null,
    refetchSummary: () => { void refetchSum(); },
    isEmpty: !isLoading && !total,
    kpiCards, byPart,
    projects,
    extraCols: paged?.extraCols ?? [],
    period,
    parts: options?.parts ?? [], selectedParts, togglePart, resetFilters: reset,

    serverSorting: sort,

    serverPagination: buildServerPagination(pagination, paged?.total ?? 0),

    serverSearch: buildServerSearch(search, pagination, searchField, setSearchField, SEARCH_FIELD_OPTIONS),

    autoExpandKey,
    financeResults,
    hasFinanceResults: financeSearchEnabled && financeResults.length > 0,
    financeSearchTerm: search.debouncedValue,

    progressOptions:  options?.progress ?? [],
    selectedProgress,
    setProgress,

    exportHref: perfExportHref(selectedParts, {
      page: 1, pageSize: 1, search: search.debouncedValue, field: searchField,
      sortBy: sort.sortBy ?? undefined, sortDir: sort.sortDir,
    }, selectedTeam, selectedProgress, columnFilters),

    serverColumnFilters: {
      value: columnFilters,
      onChange: next => { setColumnFilters(next); pagination.resetToFirstPage(); },
    },
    filterOptions,
  };
};
