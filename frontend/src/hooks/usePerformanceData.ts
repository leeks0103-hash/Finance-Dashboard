import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useEffect } from 'react';
import { getPerfData, getPerfOptions } from '@/api/performance.api';
import { usePerfStore } from '@/store/perf.store';
import { useUiStore } from '@/store';
import type { PageParams, PagedResponse } from '@/types/finance.types';
import type { PerfProject } from '@/types/performance.types';
import type { ColumnFilterValue } from '@/types/columnFilter.types';
import { STALE_5MIN, GC_10MIN } from './queryClient';

/** select: rows/total로 정규화 — ViewModel 변환 불필요 */
const NO_EXTRA: { key: string; label: string }[] = [];
const selectPerfPage = (raw: PagedResponse<PerfProject>) => ({
  rows:    raw.data,
  total:   raw.total,
  isEmpty: raw.total === 0,
  /** 새로 생겨 자동 추가된 열(2026-12-16) — 응답에 없으면(옛 서버) 빈 목록 */
  extraCols: raw.extra_cols ?? NO_EXTRA,
});

export const usePerformanceData = (page: PageParams, progress = '', columnFilters: ColumnFilterValue[] = []) => {
  const selectedParts = usePerfStore(s => s.selectedParts);
  const selectedTeam  = usePerfStore(s => s.selectedTeam);
  const qc = useQueryClient();

  const query = useQuery({
    queryKey:          ['perf-data', selectedParts, selectedTeam, progress, columnFilters, page],
    queryFn:           () => getPerfData(selectedParts, page, selectedTeam, progress, columnFilters),
    select:            selectPerfPage,
    placeholderData:   keepPreviousData,
    structuralSharing: true,
    staleTime:         STALE_5MIN,
    gcTime:            GC_10MIN,
    retry:             2,
    meta: { queryType: 'perf-data' },
  });

  // 다음 페이지 prefetch — useEffect로 렌더 밖에서 실행
  const { data } = query;
  useEffect(() => {
    if (data && page.page < Math.ceil(data.total / page.pageSize)) {
      const nextPage = { ...page, page: page.page + 1 };
      qc.prefetchQuery({
        queryKey: ['perf-data', selectedParts, selectedTeam, progress, columnFilters, nextPage],
        queryFn:  () => getPerfData(selectedParts, nextPage, selectedTeam, progress, columnFilters),
        staleTime: STALE_5MIN,
      });
    }
  }, [data, page, selectedParts, selectedTeam, progress, columnFilters, qc]);

  return query;
};

/** 팀·파트 옵션 — 보기(실적/2027 계획)별로 따로(2026-10-29, 계획 시트에만 있는 파트·팀이 생길 수 있어서) */
export const usePerformanceOptions = () => {
  // 2027 계획 보기는 관리자만(2026-12-07) — 일반 사용자는 저장된 보기가 plan27이어도 실적 옵션만 요청(서버는 plan27을 403으로 막음)
  const stored = usePerfStore(s => s.perfView);
  const isAdmin = useUiStore(s => s.adminAuthed);
  const view = stored === 'plan27' && isAdmin ? 'plan27' : 'actual';
  return useQuery({
    queryKey:          ['perf-options', view],
    queryFn:           () => getPerfOptions(view),
    structuralSharing: true,
    staleTime:         STALE_5MIN,
    gcTime:            GC_10MIN,
    meta: { queryType: 'perf-options' },
  });
};
