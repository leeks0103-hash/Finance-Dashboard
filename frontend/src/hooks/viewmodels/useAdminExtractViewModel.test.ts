import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAdminExtractViewModel } from './useAdminExtractViewModel';
import type { useExtractJob } from '@/hooks/useExtractJob';

const confirm = vi.fn();
vi.mock('@/utils/dialog', () => ({ confirmDialog: (...a: unknown[]) => confirm(...a) }));

const makeJob = (over: Record<string, unknown> = {}) => ({
  isRunning: false, isStarting: false, status: undefined, run: vi.fn(), cancel: vi.fn(), ...over,
}) as unknown as ReturnType<typeof useExtractJob>;

beforeEach(() => { confirm.mockReset(); confirm.mockResolvedValue(true); });

describe('useAdminExtractViewModel — 기본 방식', () => {
  it('처음 열면 방식은 "선택"이고 대상은 재무·KPI, 파일을 고르기 전까지 담긴 파일은 없다(2026-12-11)', () => {
    const { result } = renderHook(() => useAdminExtractViewModel(makeJob()));
    expect(result.current.mode).toBe('selected');
    expect(result.current.targets).toEqual(['finance', 'kpi']);
    expect(result.current.selectedFiles).toEqual([]);
  });

  it('추출이 이미 돌고 있으면 그 작업의 방식으로 시작한다(증분이 돌고 있으면 증분)', () => {
    const job = makeJob({ isRunning: true, status: { mode: 'incremental', targets: ['finance'] } });
    const { result } = renderHook(() => useAdminExtractViewModel(job));
    expect(result.current.mode).toBe('incremental');
  });
});

describe('useAdminExtractViewModel — 추출 현황에서 선택 추출로 담기', () => {
  it('체크하면 방식이 선택으로 바뀌고 그 카드의 대상이 켜지며 파일이 담긴다', () => {
    const { result } = renderHook(() => useAdminExtractViewModel(makeJob()));
    // 시작은 선택(처음 열면 기본), 재무·KPI 둘 다 켜짐 → KPI만 끄고 시작해 대상이 다시 켜지는지 본다
    act(() => result.current.toggleTarget('kpi'));
    expect(result.current.targets).toEqual(['finance']);

    act(() => result.current.pickFromCoverage(['a.pptx', 'b.pptx'], 'kpi', true));
    expect(result.current.mode).toBe('selected');
    expect(result.current.targets).toEqual(['finance', 'kpi']);
    expect(result.current.selectedFiles).toEqual(['a.pptx', 'b.pptx']);
  });

  it('같은 파일을 두 카드에서 담아도 한 번만 들어가고, 해제하면 빠진다(방식은 그대로)', () => {
    const { result } = renderHook(() => useAdminExtractViewModel(makeJob()));
    act(() => result.current.pickFromCoverage(['a.pptx'], 'finance', true));
    act(() => result.current.pickFromCoverage(['a.pptx', 'b.pptx'], 'kpi', true));
    expect(result.current.selectedFiles).toEqual(['a.pptx', 'b.pptx']);

    act(() => result.current.pickFromCoverage(['a.pptx'], 'finance', false));
    expect(result.current.selectedFiles).toEqual(['b.pptx']);
    expect(result.current.mode).toBe('selected');
  });

  it('추출 중에는 담지 않는다', () => {
    const { result } = renderHook(() => useAdminExtractViewModel(makeJob({ isRunning: true })));
    act(() => result.current.pickFromCoverage(['a.pptx'], 'finance', true));
    expect(result.current.selectedFiles).toEqual([]);
  });

  it('runSelected는 방식이 증분으로 바뀌어 있어도 항상 선택(files 포함)으로 보낸다', async () => {
    const job = makeJob();
    const { result } = renderHook(() => useAdminExtractViewModel(job));
    act(() => result.current.pickFromCoverage(['a.pptx'], 'finance', true));
    act(() => result.current.setMode('incremental'));

    await act(async () => { await result.current.runSelected(); });
    expect(job.run).toHaveBeenCalledWith({ targets: ['finance', 'kpi'], mode: 'selected', files: ['a.pptx'] });
  });

  it('확인창에서 취소하면 실행하지 않고, 담은 파일이 없으면 확인창도 안 띄운다', async () => {
    const job = makeJob();
    const { result } = renderHook(() => useAdminExtractViewModel(job));
    await act(async () => { await result.current.runSelected(); });
    expect(confirm).not.toHaveBeenCalled();

    act(() => result.current.pickFromCoverage(['a.pptx'], 'finance', true));
    confirm.mockResolvedValue(false);
    await act(async () => { await result.current.runSelected(); });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(job.run).not.toHaveBeenCalled();
  });
});

describe('useAdminExtractViewModel — 선택 추출이 끝나면 체크 해제', () => {
  const status = (over: Record<string, unknown>) => ({ running: false, finished_at: 't0', ok: true, ...over });

  const runAndFinish = async (finished: Record<string, unknown>) => {
    let job = makeJob({ status: status({}) });
    const { result, rerender } = renderHook(() => useAdminExtractViewModel(job));
    act(() => result.current.pickFromCoverage(['a.pptx', 'b.pptx'], 'finance', true));
    await act(async () => { await result.current.runSelected(); });
    expect(result.current.selectedFiles).toEqual(['a.pptx', 'b.pptx']);   // 도는 동안엔 그대로
    job = makeJob({ isRunning: true, status: status({ running: true, finished_at: null }) });
    rerender();
    expect(result.current.selectedFiles).toEqual(['a.pptx', 'b.pptx']);
    job = makeJob({ status: status(finished) });
    rerender();
    return result;
  };

  it('성공으로 끝나면 담은 파일을 비운다', async () => {
    const result = await runAndFinish({ finished_at: 't1', ok: true });
    expect(result.current.selectedFiles).toEqual([]);
  });

  it('폴링 사이에 시작·종료돼 running을 못 봤어도(완료 시각만 바뀜) 비운다', async () => {
    let job = makeJob({ status: status({}) });
    const { result, rerender } = renderHook(() => useAdminExtractViewModel(job));
    act(() => result.current.pickFromCoverage(['a.pptx'], 'finance', true));
    await act(async () => { await result.current.runSelected(); });
    job = makeJob({ status: status({ finished_at: 't1' }) });
    rerender();
    expect(result.current.selectedFiles).toEqual([]);
  });

  it('실패로 끝나면 다시 시도하기 좋게 체크를 유지한다', async () => {
    const result = await runAndFinish({ finished_at: 't1', ok: false });
    expect(result.current.selectedFiles).toEqual(['a.pptx', 'b.pptx']);
  });

  it('내가 시작한 선택 추출이 아니면(완료 시각만 바뀐 경우) 건드리지 않는다', () => {
    let job = makeJob({ status: status({}) });
    const { result, rerender } = renderHook(() => useAdminExtractViewModel(job));
    act(() => result.current.pickFromCoverage(['a.pptx'], 'finance', true));
    job = makeJob({ status: status({ finished_at: 't1' }) });
    rerender();
    expect(result.current.selectedFiles).toEqual(['a.pptx']);
  });
});

describe('useAdminExtractViewModel — 삭제된 파일 정리(2026-12-09)', () => {
  it('확인하면 그 대상 하나만 cleanup 모드로 실행한다(다시 읽기·선택 방식과 섞이지 않음)', async () => {
    const job = makeJob();
    const { result } = renderHook(() => useAdminExtractViewModel(job));
    await act(async () => { await result.current.cleanupDeleted('kpi', ['gone.pptx', 'old.pptx']); });
    expect(job.run).toHaveBeenCalledWith({ targets: ['kpi'], mode: 'cleanup' });
    // 확인창에 지워질 파일이 보여야 함 — 뭘 지우는지 모르고 누르지 않게
    expect(String(confirm.mock.calls[0][0])).toContain('gone.pptx');
    expect(confirm.mock.calls[0][1]).toMatchObject({ danger: true });
  });

  it('확인창에서 취소하면 실행하지 않는다', async () => {
    confirm.mockResolvedValue(false);
    const job = makeJob();
    const { result } = renderHook(() => useAdminExtractViewModel(job));
    await act(async () => { await result.current.cleanupDeleted('finance', ['gone.pptx']); });
    expect(job.run).not.toHaveBeenCalled();
  });

  it('추출 중이거나 지울 파일이 없으면 확인창도 안 띄운다', async () => {
    const running = makeJob({ isRunning: true });
    const a = renderHook(() => useAdminExtractViewModel(running));
    await act(async () => { await a.result.current.cleanupDeleted('finance', ['gone.pptx']); });
    const idle = makeJob();
    const b = renderHook(() => useAdminExtractViewModel(idle));
    await act(async () => { await b.result.current.cleanupDeleted('finance', []); });
    expect(confirm).not.toHaveBeenCalled();
    expect(running.run).not.toHaveBeenCalled();
    expect(idle.run).not.toHaveBeenCalled();
  });

  it('cleanup은 방식 버튼 목록(증분·선택·초기화)에 나오지 않는다', async () => {
    const { PICK_MODES } = await import('./useAdminExtractViewModel');
    expect(PICK_MODES).not.toContain('cleanup' as never);
  });
});

describe('진행·완료 문구의 작업 이름(2026-12-09 — 정리를 눌렀는데 "증분이 돈다"로 보이던 것)', () => {
  it('서버가 알려 주는 mode로 이름을 붙인다', async () => {
    const { jobLabel } = await import('./useAdminExtractViewModel');
    expect(jobLabel('cleanup')).toBe('삭제된 파일 정리');
    expect(jobLabel('incremental')).toBe('증분 추출');
    expect(jobLabel('failed')).toBe('실패 파일 다시 추출');
    expect(jobLabel(null)).toBe('추출');
  });

  it('정리 결과는 스크립트 출력에서 대상별 제거 행 수만 뽑는다', async () => {
    const { cleanupSummary } = await import('./useAdminExtractViewModel');
    const message = '[finance] 완료\n[2026-12-09 10:50:35] [완료] 삭제된 파일 정리: 취합 시트 1행 제거 (PPT는 열지 않음)\n\n'
      + '[kpi] 완료\n[DONE] 삭제된 파일 정리: 취합 시트 3행 제거\n';
    expect(cleanupSummary(message)).toBe('취합 시트 1행 제거 / 취합 시트 3행 제거');
    expect(cleanupSummary('')).toBe('');
    expect(cleanupSummary(undefined)).toBe('');
  });
});
