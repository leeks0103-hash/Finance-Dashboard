import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useUiStore } from '@/store';
import { setStoredExtractAuth, clearStoredExtractAuth } from '@/api/extract.api';
import CostChartSwitch from './CostChartSwitch';

const el = <CostChartSwitch bars={<div>막대 차트</div>} dumbbell={<div>덤벨 차트</div>} />;

// 소유자 = 관리자 중 VITE_OWNER_EMP_NO 사번 한 명(2026-12-07). 책임님 같은 다른 관리자에겐 안 보임
const login = (emp: string, role: 'admin' | 'user') => {
  setStoredExtractAuth(`${emp}.서명`, '이름', role);
  useUiStore.getState().setAuthRole(role);
};

describe('CostChartSwitch — 막대/덤벨은 소유자가 관리자 > 그래픽 탭에서 고른 값(2026-12-16)', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_OWNER_EMP_NO', '1000001');
    clearStoredExtractAuth();
    useUiStore.setState({ costView: 'bars' });
    useUiStore.getState().setAuthRole(null);
  });
  afterEach(() => { vi.unstubAllEnvs(); clearStoredExtractAuth(); useUiStore.getState().setAuthRole(null); });

  it('일반 사용자는 저장된 값과 상관없이 항상 막대', () => {
    login('1000001', 'user');
    useUiStore.setState({ costView: 'dumbbell' });
    render(el);
    expect(screen.getByText('막대 차트')).toBeInTheDocument();
    expect(screen.queryByText('덤벨 차트')).not.toBeInTheDocument();
  });

  it('소유자가 아닌 관리자(책임님)도 저장된 값과 상관없이 항상 막대', () => {
    login('1000002', 'admin');
    useUiStore.setState({ costView: 'dumbbell' });
    render(el);
    expect(screen.getByText('막대 차트')).toBeInTheDocument();
    expect(screen.queryByText('덤벨 차트')).not.toBeInTheDocument();
  });

  it('소유자는 저장값이 덤벨이면 덤벨, 막대면 막대', () => {
    login('1000001', 'admin');
    const { unmount } = render(el);
    expect(screen.getByText('막대 차트')).toBeInTheDocument();
    unmount();
    useUiStore.setState({ costView: 'dumbbell' });
    render(el);
    expect(screen.getByText('덤벨 차트')).toBeInTheDocument();
  });

  it('메인 탭에는 보기 방식 토글 칩이 없다', () => {
    login('1000001', 'admin');
    const { container } = render(el);
    expect(container.querySelector('[role="group"]')).toBeNull();
    expect(screen.queryByRole('button', { name: '덤벨' })).not.toBeInTheDocument();
  });

  it('저장값이 이상하면 막대', () => {
    login('1000001', 'admin');
    useUiStore.setState({ costView: 'weird' as never });
    render(el);
    expect(screen.getByText('막대 차트')).toBeInTheDocument();
  });
});
