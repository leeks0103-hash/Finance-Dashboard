import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getAnomalyMail, previewAnomalyMail, sendAnomalyMail } from '@/api/anomalyMail.api';

const LIST_KEY = ['anomaly-mail'];

/** axios 오류 → 서버가 준 한 줄 설명 */
export const anomalyMailErrorText = (e: unknown): string => {
  const data = (e as { response?: { data?: { error?: string } } })?.response?.data;
  return data?.error ?? (e instanceof Error ? e.message : '요청에 실패했습니다');
};

/** 관리자 기능 > 데이터 이상 안내 메일(2026-12-16) — 탭에 들어왔을 때만 목록을 받고(서버가 Outlook 계정까지 확인), 보낸 뒤엔 다시 받아 '보냄' 표시를 갱신 */
export const useAnomalyMail = (enabled: boolean) => {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: LIST_KEY, queryFn: getAnomalyMail, enabled, staleTime: 0, refetchOnMount: 'always', retry: 0 });
  const preview = useMutation({ mutationFn: previewAnomalyMail });
  // 목록은 한 통마다가 아니라 호출하는 쪽(ViewModel)이 순차 발송을 끝낸 뒤 refresh로 한 번 다시 받음
  const send = useMutation({ mutationFn: sendAnomalyMail });
  return {
    data: list.data,
    isLoading: list.isLoading,
    isFetching: list.isFetching,
    loadError: list.isError ? anomalyMailErrorText(list.error) : null,
    refetch: () => void list.refetch(),
    refresh: () => qc.invalidateQueries({ queryKey: LIST_KEY }),
    preview,
    send,
  };
};
