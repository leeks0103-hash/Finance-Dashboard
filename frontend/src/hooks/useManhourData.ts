import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  getManhourData, getManhourDiff, getManhourOptions, getManhourProjects, getManhourSummary,
} from '@/api/manhour.api';
import type { PageParams } from '@/types/finance.types';
import type { ManhourFilter } from '@/types/manhour.types';
import { STALE_5MIN, GC_10MIN } from './queryClient';

// 맨아워 조회 훅 — 필터가 바뀔 때 이전 값을 유지(깜빡임 방지)하고 5분 캐시. 변환은 ViewModel(useManhourViewModel)이 맡음
const base = { structuralSharing: true, staleTime: STALE_5MIN, gcTime: GC_10MIN, retry: 2 } as const;

export const useManhourOptions = (year: string) => useQuery({
  queryKey: ['manhour-options', year],
  queryFn: () => getManhourOptions(year),
  placeholderData: keepPreviousData,
  ...base,
  meta: { queryType: 'manhour-options' },
});

export const useManhourSummary = (filter: ManhourFilter, enabled = true) => useQuery({
  queryKey: ['manhour-summary', filter],
  queryFn: () => getManhourSummary(filter),
  placeholderData: keepPreviousData,
  enabled,
  ...base,
  meta: { queryType: 'manhour-summary' },
});

export const useManhourPersonPage = (filter: ManhourFilter, page: PageParams, enabled = true) => useQuery({
  queryKey: ['manhour-data', filter, page],
  queryFn: () => getManhourData(filter, page),
  placeholderData: keepPreviousData,
  enabled,
  ...base,
  meta: { queryType: 'manhour-data' },
});

/** 2뎁스 — 펼친 사람 한 명의 프로젝트별 행(펼칠 때만 불러옴) */
export const useManhourProjects = (year: string, who: string) => useQuery({
  queryKey: ['manhour-projects', year, who],
  queryFn: () => getManhourProjects(year, who),
  enabled: !!who,
  ...base,
  meta: { queryType: 'manhour-projects' },
});

export const useManhourDiff = (code: string, year: string) => useQuery({
  queryKey: ['manhour-diff', code, year],
  queryFn: () => getManhourDiff(code, year),
  enabled: !!code,
  ...base,
  meta: { queryType: 'manhour-diff' },
});
