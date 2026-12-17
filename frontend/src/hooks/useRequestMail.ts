import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRequestMail, putRequestMail } from '@/api/requestMail.api';
import { useUiStore } from '@/store/ui.store';

/** 업데이트 요청 알림 메일 설정·마지막 발송 결과(관리자). 메일은 요청이 올 때 서버가 보내므로 결과가 바뀔 수 있어 1분마다 다시 받음 */
export const useRequestMail = () => {
  const adminAuthed = useUiStore(s => s.adminAuthed);
  return useQuery({
    queryKey: ['request-mail'],
    queryFn: getRequestMail,
    enabled: adminAuthed,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
    meta: { queryType: 'request-mail' },
  });
};

/** 켬/끔 저장 — 응답이 조회와 같은 모양이라 캐시를 바로 교체 */
export const useSaveRequestMail = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: putRequestMail,
    onSuccess: data => qc.setQueryData(['request-mail'], data),
  });
};
