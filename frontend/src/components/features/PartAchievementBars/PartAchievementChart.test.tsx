import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useUiStore } from '@/store';
import { setStoredExtractAuth, clearStoredExtractAuth } from '@/api/extract.api';
import PartAchievementChart from './PartAchievementChart';

// 차트 본체(canvas)는 그리지 않고 어느 쪽이 골라졌는지만 본다
vi.mock('./PartAchievementBars', () => ({ default: () => <div>막대 진행 현황</div> }));
vi.mock('./PartAchievementRose', () => ({ default: () => <div>장미 진행 현황</div> }));

const el = <PartAchievementChart rows={[]} month="11월" />;

const login = (emp: string, role: 'admin' | 'user') => {
  setStoredExtractAuth(`${emp}.서명`, '이름', role);
  useUiStore.getState().setAuthRole(role);
};

describe('PartAchievementChart — 막대/장미는 관리자가 그래픽 탭에서 고른 값(2026-12-17: 소유자 한 명 → 관리자 전체)', () => {
  beforeEach(() => {
    clearStoredExtractAuth();
    useUiStore.setState({ achieveView: 'bars' });
    useUiStore.getState().setAuthRole(null);
  });
  afterEach(() => { clearStoredExtractAuth(); useUiStore.getState().setAuthRole(null); });

  it('일반 회원·미로그인은 저장값이 장미여도 항상 막대', () => {
    useUiStore.setState({ achieveView: 'rose' });
    render(el);
    expect(screen.getByText('막대 진행 현황')).toBeInTheDocument();
    login('1000001', 'user');
    const { container } = render(el);
    expect(container.textContent).toContain('막대 진행 현황');
    expect(screen.queryByText('장미 진행 현황')).not.toBeInTheDocument();
  });

  it('관리자는 누구나 저장값을 따른다', () => {
    for (const emp of ['1000001', '1000002']) {
      login(emp, 'admin');
      useUiStore.setState({ achieveView: 'rose' });
      const { unmount } = render(el);
      expect(screen.getByText('장미 진행 현황')).toBeInTheDocument();
      unmount();
      useUiStore.setState({ achieveView: 'bars' });
      const again = render(el);
      expect(screen.getByText('막대 진행 현황')).toBeInTheDocument();
      again.unmount();
    }
  });
});
