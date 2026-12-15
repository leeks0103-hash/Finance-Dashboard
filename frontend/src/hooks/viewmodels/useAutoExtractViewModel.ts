import type { ExtractAutoSettings, ExtractAutoState } from '@/api/extractAuto.api';
import { useExtractAuto, useSaveExtractAuto } from '../useExtractAuto';

const errorText = (e: unknown): string =>
  (e as { response?: { data?: { error?: string } } } | null)?.response?.data?.error
  ?? '저장하지 못했습니다. 다시 시도해 주세요';

/** 마지막 자동 실행 한 줄 — 기록이 없으면 null */
export const lastRunText = (s: ExtractAutoState | undefined): string | null => {
  if (!s?.last_slot) return null;
  const when = s.started_at?.slice(0, 16) ?? s.last_slot;
  if (s.ok === null) return `${when} 시작 — 진행 중이거나 중단됨`;
  return s.ok
    ? `${when} 시작 · 완료(${s.finished_at?.slice(0, 16) ?? ''})`
    : `${when} 시작 · 실패: ${s.message.split('\n')[0].slice(0, 120)}`;
};

/** 관리자 기능 > PPT 추출 > 자동 추출 — 바꾸는 즉시 서버에 저장(알림 설정과 같은 방식) */
export const useAutoExtractViewModel = () => {
  const { data, isLoading, isError } = useExtractAuto();
  const save = useSaveExtractAuto();
  return {
    settings: data?.settings,
    nextRun: data?.next_run ?? null,
    lastRun: lastRunText(data?.state),
    lastOk: data?.state.ok ?? null,
    loadFailed: isError && !data,
    isLoading,
    saving: save.isPending,
    saveError: save.isError ? errorText(save.error) : null,
    update: (patch: Partial<ExtractAutoSettings>) => save.mutate(patch),
  };
};
