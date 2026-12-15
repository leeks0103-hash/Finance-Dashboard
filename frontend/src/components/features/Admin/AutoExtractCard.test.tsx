import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ExtractAutoResponse } from '@/api/extractAuto.api';
import { useUiStore } from '@/store/ui.store';
import AutoExtractCard from './AutoExtractCard';

const get = vi.fn();
const put = vi.fn();
vi.mock('@/api/extractAuto.api', () => ({ getExtractAuto: () => get(), putExtractAuto: (p: unknown) => put(p) }));

const body = (over: Partial<ExtractAutoResponse['settings']> = {}, state: Partial<ExtractAutoResponse['state']> = {}): ExtractAutoResponse => ({
  ok: true,
  settings: { enabled: false, days: [0, 1, 2, 3, 4], times: ['12:00'], ...over },
  state: { last_slot: null, started_at: null, finished_at: null, ok: null, message: '', ...state },
  next_run: over.enabled ? '2026-12-16 12:00' : null,
});

const renderCard = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AutoExtractCard /></QueryClientProvider>,
);

describe('AutoExtractCard (2026-12-15)', () => {
  beforeEach(() => { get.mockReset(); put.mockReset(); useUiStore.setState({ adminAuthed: true }); });

  it('꺼져 있으면 토글만 보이고 켜면 서버에 저장한다', async () => {
    get.mockResolvedValue(body());
    put.mockResolvedValue(body({ enabled: true }));
    renderCard();
    expect(await screen.findByText('꺼짐')).toBeTruthy();
    expect(screen.queryByLabelText('자동 추출 시각 1')).toBeNull();
    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() => expect(put).toHaveBeenCalledWith({ enabled: true }));
    expect(await screen.findByText('다음 실행 2026-12-16 12:00')).toBeTruthy();
    expect(screen.getByLabelText('자동 추출 시각 1')).toBeTruthy();
  });

  it('마지막 자동 추출 결과(실패면 이유)를 보여 준다', async () => {
    get.mockResolvedValue(body({ enabled: true }, { last_slot: '2026-12-15 12:00', started_at: '2026-12-15 12:00:03', finished_at: '2026-12-15 12:20:00', ok: false, message: '[finance] 실패\n열기 오류' }));
    renderCard();
    expect(await screen.findByText(/마지막 자동 추출: 2026-12-15 12:00 시작 · 실패: \[finance\] 실패/)).toBeTruthy();
  });
});
