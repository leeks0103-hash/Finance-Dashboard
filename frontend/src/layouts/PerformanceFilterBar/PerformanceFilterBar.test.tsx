import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { usePerfStore } from '@/store/perf.store';
import { useUiStore } from '@/store';
import PerformanceFilterBar from './PerformanceFilterBar';

// 2027 계획 보기는 관리자만(2026-12-07) — 보기 칩 노출과 저장된 plan27 되돌리기만 확인. 옵션·보기 응답은 가짜
const views = {
  actual: { available: true, sheet: '2026년 (10월 집계)' },
  plan27: { available: true, sheet: '2027년 (사업계획)', year: 2027 },
};
let viewsData: typeof views | undefined = views;
vi.mock('@/hooks/usePerformanceData', () => ({
  usePerformanceOptions: () => ({ data: { parts: [], teams: [], team_parts: {} } }),
}));
vi.mock('@/hooks/usePerfViews', () => ({ usePerfViews: () => ({ data: viewsData }) }));

beforeEach(() => {
  viewsData = views;
  usePerfStore.setState({ perfView: 'actual', selectedParts: [], selectedTeam: '', initialized: true });
  useUiStore.setState({ adminAuthed: false });
});

describe('PerformanceFilterBar — "보기" 칩(2026 실적 / 2027 사업계획)은 관리자만', () => {
  it('관리자 + 계획 시트가 있으면 두 시트 이름의 칩을 보인다', () => {
    useUiStore.setState({ adminAuthed: true });
    render(<PerformanceFilterBar />);
    expect(screen.getByText('보기')).toBeInTheDocument();
    expect(screen.getByText('2026년 (10월 집계)')).toBeInTheDocument();
    expect(screen.getByText('2027년 (사업계획)')).toBeInTheDocument();
  });

  it('일반 사용자는 서버가 뭐라 하든 칩을 안 보인다(2027년(사업계획)이 안 보임)', () => {
    render(<PerformanceFilterBar />);
    expect(screen.queryByText('보기')).toBeNull();
    expect(screen.queryByText('2027년 (사업계획)')).toBeNull();
  });

  it('관리자라도 서버가 계획 시트가 없다고 하면(available=false) 칩을 안 보인다', () => {
    useUiStore.setState({ adminAuthed: true });
    viewsData = { ...views, plan27: { available: false, sheet: '', year: 0 } };
    render(<PerformanceFilterBar />);
    expect(screen.queryByText('2027년 (사업계획)')).toBeNull();
  });

  it('일반 사용자에게 저장돼 있던 보기가 plan27이면(예전에 열려 있을 때 골랐던 것) 바로 실적으로 되돌린다', () => {
    usePerfStore.setState({ perfView: 'plan27' });
    render(<PerformanceFilterBar />);
    expect(usePerfStore.getState().perfView).toBe('actual');
  });

  it('관리자의 저장된 plan27은 계획 시트가 있으면 그대로 둔다', () => {
    useUiStore.setState({ adminAuthed: true });
    usePerfStore.setState({ perfView: 'plan27' });
    render(<PerformanceFilterBar />);
    expect(usePerfStore.getState().perfView).toBe('plan27');
  });

  it('관리자라도 저장된 plan27인데 계획 시트가 사라졌으면 실적으로 되돌린다', () => {
    useUiStore.setState({ adminAuthed: true });
    usePerfStore.setState({ perfView: 'plan27' });
    viewsData = { ...views, plan27: { available: false, sheet: '', year: 0 } };
    render(<PerformanceFilterBar />);
    expect(usePerfStore.getState().perfView).toBe('actual');
  });
});
