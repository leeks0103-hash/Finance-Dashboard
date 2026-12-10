import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getManhourPeople, putManhourPeople } from '@/api/manhour.api';
import type { ManhourPeopleResponse } from '@/types/manhour.types';

const QUERY_KEY = ['manhour-people'];
const EMPTY: ManhourPeopleResponse = { people: {}, unassigned: [] };

/**
 * 맨아워 담당자 → 팀·파트 명단(관리자가 고침, 서버 저장). 저장하면 팀·파트별로 나뉘는 맨아워 화면 전체
 * (옵션·요약·표·상이 팝업 — 쿼리 키가 모두 'manhour-'로 시작)를 다시 불러온다.
 */
export const useManhourPeople = () => {
  const qc = useQueryClient();
  const { data, isLoading, isError } = useQuery({ queryKey: QUERY_KEY, queryFn: getManhourPeople, staleTime: 30_000 });
  const mutation = useMutation({
    mutationFn: putManhourPeople,
    // 명단 자신(['manhour-people'])도 이 접두사에 걸려 같이 다시 불러옴
    onSuccess: () => { void qc.invalidateQueries({ predicate: q => String(q.queryKey[0]).startsWith('manhour-') }); },
  });
  return {
    roster:    data ?? EMPTY,
    isLoading,
    isError,
    save:      mutation.mutateAsync,
    isSaving:  mutation.isPending,
    error:     mutation.error,
  };
};
