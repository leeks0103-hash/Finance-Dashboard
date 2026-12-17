import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useUiStore } from '@/store';
import { setStoredExtractAuth, clearStoredExtractAuth } from '@/api/extract.api';
import CostChartSwitch from './CostChartSwitch';

const el = <CostChartSwitch bars={<div>막대 차트</div>} dumbbell={<div>덤벨 차트</div>} />;

const login = (emp: string, role: 'admin' | 'user') => {
  setStoredExtractAuth(`${emp}.서명`, '이름', role);
  useUiStore.getState().setAuthRole(role);
};

describe('CostChartSwitch — 막대/덤벨은 관리자가 관리자 > 그래픽 탭에서 고른 값(2026-12-17: 소유자 한 명 → 관리자 전체)', () => {
  beforeEach(() => {
    clearStoredExtractAuth();
    useUiStore.setState({ costView: 'bars' });
    useUiStore.getState().setAuthRole(null);
  });
  afterEach(() => { clearStoredExtractAuth(); useUiStore.getState().setAuthRole(null); });

  it('일반 회원은 저장된 값과 상관없이 항상 막대', () => {
    login('1000001', 'user');
    useUiStore.setState({ costView: 'dumbbell' });
    render(el);
    expect(screen.getByText('막대 차트')).toBeInTheDocument();
    expect(screen.queryByText('덤벨 차트')).not.toBeInTheDocument();
  });

  it('로그인 전에도 저장된 값과 상관없이 항상 막대', () => {
    useUiStore.setState({ costView: 'dumbbell' });
    render(el);
    expect(screen.getByText('막대 차트')).toBeInTheDocument();
    expect(screen.queryByText('덤벨 차트')).not.toBeInTheDocument();
  });

  it('관리자는 누구나 저장값이 덤벨이면 덤벨, 막대면 막대', () => {
    for (const emp of ['1000001', '1000002']) {
      login(emp, 'admin');
      useUiStore.setState({ costView: 'bars' });
      const first = render(el);
      expect(screen.getByText('막대 차트')).toBeInTheDocument();
      first.unmount();
      useUiStore.setState({ costView: 'dumbbell' });
      const second = render(el);
      expect(screen.getByText('덤벨 차트')).toBeInTheDocument();
      second.unmount();
    }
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
