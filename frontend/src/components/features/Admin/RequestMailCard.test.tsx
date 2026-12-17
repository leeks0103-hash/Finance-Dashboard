import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { RequestMailResponse } from '@/api/requestMail.api';
import { useUiStore } from '@/store/ui.store';
import RequestMailCard from './RequestMailCard';

const get = vi.fn();
const put = vi.fn();
vi.mock('@/api/requestMail.api', () => ({ getRequestMail: () => get(), putRequestMail: (v: boolean) => put(v) }));

const body = (over: Partial<RequestMailResponse> = {}): RequestMailResponse => ({ ok: true, enabled: true, last: null, ...over });

const renderCard = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RequestMailCard /></QueryClientProvider>,
);

describe('RequestMailCard (2026-12-17)', () => {
  beforeEach(() => { get.mockReset(); put.mockReset(); useUiStore.setState({ adminAuthed: true }); });

  it('기본 켜짐으로 보이고, 끄면 서버에 false를 저장한다', async () => {
    get.mockResolvedValue(body());
    put.mockResolvedValue(body({ enabled: false }));
    renderCard();
    expect(await screen.findByText('켜짐')).toBeTruthy();
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() => expect(put).toHaveBeenCalledWith(false));
    expect(await screen.findByText('꺼짐')).toBeTruthy();
  });

  it('아직 보낸 메일이 없으면 그렇게 알린다', async () => {
    get.mockResolvedValue(body());
    renderCard();
    expect(await screen.findByText('아직 보낸 메일이 없습니다')).toBeTruthy();
  });

  it('마지막 발송이 성공이면 시각과 "발송 완료"를 보인다', async () => {
    get.mockResolvedValue(body({ last: { at: '2026-12-17 10:00:05', ok: true, message: '발송 완료', file: 'A.pptx' } }));
    renderCard();
    expect(await screen.findByText('2026-12-17 10:00 발송 완료')).toBeTruthy();
  });

  it('마지막 발송이 실패면 사유를 보여 조용히 실패해도 알아볼 수 있다', async () => {
    get.mockResolvedValue(body({ last: { at: '2026-12-17 10:00:05', ok: false, message: '발송 실패: Outlook이 꺼져 있음\n자세한 로그', file: 'A.pptx' } }));
    renderCard();
    expect(await screen.findByText('2026-12-17 10:00 발송 실패 — 발송 실패: Outlook이 꺼져 있음')).toBeTruthy();
  });

  it('설정을 못 불러오면 서버 재시작 안내를 보인다', async () => {
    get.mockRejectedValue(new Error('404'));
    renderCard();
    // 훅이 1번 재시도(약 1초)한 뒤에야 실패로 확정되므로 기본 대기(1초)보다 길게
    expect(await screen.findByText(/서버를 최신 코드로 재시작/, {}, { timeout: 5000 })).toBeTruthy();
  });

  it('저장이 거절되면 오류 문구를 보인다', async () => {
    get.mockResolvedValue(body());
    put.mockRejectedValue({ response: { data: { error: '관리자만 볼 수 있습니다' } } });
    renderCard();
    fireEvent.click(await screen.findByRole('switch'));
    expect(await screen.findByText('관리자만 볼 수 있습니다')).toBeTruthy();
  });
});
