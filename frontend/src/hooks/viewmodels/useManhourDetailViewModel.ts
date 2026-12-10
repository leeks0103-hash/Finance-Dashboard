import { useManhourDiff, useManhourProjects } from '@/hooks/useManhourData';

/** 2뎁스 — 펼친 담당자 한 명의 프로젝트별 행(+ 산출 근거). 펼칠 때만 불러옴 */
export const useManhourProjectsViewModel = (year: string, who: string) => {
  const q = useManhourProjects(year, who);
  return { rows: q.data?.data ?? [], isLoading: q.isLoading, isError: q.isError };
};

/** "상이" 팝업 — 프로젝트 한 건의 참여자별 맨아워 비중 vs 참여비율 */
export const useManhourDiffViewModel = (code: string, year: string) => {
  const q = useManhourDiff(code, year);
  return { data: q.data, isLoading: q.isLoading, isError: q.isError };
};
