import type { RequestMailLast } from '@/api/requestMail.api';
import { useRequestMail, useSaveRequestMail } from '../useRequestMail';

const errorText = (e: unknown): string =>
  (e as { response?: { data?: { error?: string } } } | null)?.response?.data?.error
  ?? '저장하지 못했습니다. 다시 시도해 주세요';

/** 마지막 발송 한 줄 — 기록이 없으면 null. 실패는 사유를 첫 줄만 잘라 보임 */
export const lastMailText = (last: RequestMailLast | null | undefined): string | null => {
  if (!last) return null;
  const when = last.at.slice(0, 16);
  return last.ok
    ? `${when} 발송 완료`
    : `${when} 발송 실패 — ${last.message.split('\n')[0].slice(0, 120)}`;
};

/** 관리자 기능 > 알림 > 업데이트 요청 메일 — 바꾸는 즉시 서버에 저장(다른 알림 설정과 같은 방식) */
export const useRequestMailViewModel = () => {
  const { data, isLoading, isError } = useRequestMail();
  const save = useSaveRequestMail();
  return {
    enabled: data?.enabled,
    lastText: lastMailText(data?.last),
    lastOk: data?.last?.ok ?? null,
    loadFailed: isError && !data,
    isLoading,
    saving: save.isPending,
    saveError: save.isError ? errorText(save.error) : null,
    setEnabled: (v: boolean) => save.mutate(v),
  };
};
