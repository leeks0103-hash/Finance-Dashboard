import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useUiStore } from '@/store';
import FinMismatchButton from './FinMismatchButton';

// 훅·표 모달은 이 테스트의 관심사가 아님 — 관리자 노출, 건수 글자, 열림/닫힘만
const state = { rows: [] as unknown[], total: 0, isLoading: false, isError: false };
const hookArgs: boolean[] = [];
vi.mock('@/hooks/useFinMismatch', () => ({
  useFinMismatch: (enabled: boolean) => { hookArgs.push(enabled); return { ...state, exportCsv: vi.fn() }; },
}));
vi.mock('./FinMismatchTableModal', () => ({
  default: ({ onClose }: { onClose: () => void }) => <div>불일치 표 창<button type="button" onClick={onClose}>닫기</button></div>,
}));

beforeEach(() => {
  Object.assign(state, { rows: [{}, {}], total: 4, isLoading: false, isError: false });
  hookArgs.length = 0;
  useUiStore.setState({ adminAuthed: true });
});

describe('FinMismatchButton — 프로젝트 상세 제목줄의 재무 불일치 버튼(관리자만)', () => {
  it('관리자가 아니면 그리지 않고 서버 조회도 하지 않는다(enabled=false)', () => {
    useUiStore.setState({ adminAuthed: false });
    const { container } = render(<FinMismatchButton />);
    expect(container).toBeEmptyDOMElement();
    expect(hookArgs.every(v => v === false)).toBe(true);
  });

  it('관리자에겐 건수가 글자에 붙은 버튼, 누르면 불일치 표 창이 열리고 닫으면 사라진다', () => {
    render(<FinMismatchButton />);
    expect(hookArgs.every(v => v === true)).toBe(true);
    expect(screen.queryByText('불일치 표 창')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '재무 불일치 4건' }));
    expect(screen.getByText('불일치 표 창')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.queryByText('불일치 표 창')).toBeNull();
  });

  it('불일치가 없으면 건수 없이 비활성, 눌러도 창이 안 열린다', () => {
    Object.assign(state, { rows: [], total: 0 });
    render(<FinMismatchButton />);
    const btn = screen.getByRole('button', { name: '재무 불일치' });
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(screen.queryByText('불일치 표 창')).toBeNull();
  });

  it('조회 중·실패일 때도 비활성', () => {
    Object.assign(state, { total: 0, isLoading: true });
    const { rerender } = render(<FinMismatchButton />);
    expect(screen.getByRole('button', { name: '재무 불일치' })).toBeDisabled();
    Object.assign(state, { isLoading: false, isError: true });
    rerender(<FinMismatchButton />);
    expect(screen.getByRole('button', { name: '재무 불일치' })).toBeDisabled();
  });
});
