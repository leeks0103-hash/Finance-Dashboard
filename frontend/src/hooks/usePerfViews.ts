import { useQuery } from '@tanstack/react-query';
import { useUiStore } from '@/store';
import { getPerfViews } from '@/api/performance.api';
import { STALE_5MIN, GC_10MIN } from './queryClient';

/** 전환 가능한 뷰(2026 실적 / 2027 계획) — 계획 시트가 없는 파일이면 plan27.available=false라 전환 칩이 안 보임(2026-10-29) */
export const usePerfViews = () => {
  // 2027 계획 보기는 관리자만(2026-12-07) — 서버가 관리자 여부에 따라 plan27.available을 다르게 주므로 키에 넣어 로그인·로그아웃 때 다시 받음
  const isAdmin = useUiStore(s => s.adminAuthed);
  return useQuery({
    queryKey:          ['perf-views', isAdmin],
    queryFn:           getPerfViews,
    structuralSharing: true,
    staleTime:         STALE_5MIN,
    gcTime:            GC_10MIN,
    meta: { queryType: 'perf-views' },
  });
};
