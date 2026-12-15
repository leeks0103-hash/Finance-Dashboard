import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getExtractAuto, putExtractAuto } from '@/api/extractAuto.api';
import { useUiStore } from '@/store/ui.store';

/** PPT 자동 추출 일정·마지막 실행 결과(관리자). 자동 추출이 도는 동안 결과가 바뀌니 1분마다 다시 받음 */
export const useExtractAuto = () => {
  const adminAuthed = useUiStore(s => s.adminAuthed);
  return useQuery({
    queryKey: ['extract-auto'],
    queryFn: getExtractAuto,
    enabled: adminAuthed,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
    meta: { queryType: 'extract-auto' },
  });
};

/** 저장 — 응답이 조회와 같은 모양이라 캐시를 바로 교체 */
export const useSaveExtractAuto = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: putExtractAuto,
    onSuccess: data => qc.setQueryData(['extract-auto'], data),
  });
};
