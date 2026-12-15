import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, renderHook } from '@testing-library/react';
import { useUiStore } from '@/store';
import { setStoredExtractAuth, clearStoredExtractAuth } from '@/api/extract.api';
import CostRateSwitch, { useRateLine } from './CostRateSwitch';

const login = (emp: string, role: 'admin' | 'user') => {
  setStoredExtractAuth(`${emp}.서명`, '이름', role);
  useUiStore.getState().setAuthRole(role);
};

describe('CostRateSwitch — 진도율 원가율 꺾은선은 소유자만(2026-12-15)', () => {
  beforeEach(() => { clearStoredExtractAuth(); useUiStore.getState().setAuthRole(null); useUiStore.getState().setCostRateView('floating'); vi.stubEnv('VITE_OWNER_EMP_NO', '1000001'); });
  afterEach(() => { vi.unstubAllEnvs(); clearStoredExtractAuth(); useUiStore.getState().setAuthRole(null); });

  it('소유자: 토글이 보이고 누르면 꺾은선으로 바뀐다(기억됨)', () => {
    login('1000001', 'admin');
    render(<CostRateSwitch><div>차트</div></CostRateSwitch>);
    expect(screen.getByText('차트')).toBeTruthy();
    expect(screen.getByRole('button', { name: '막대 위 수치' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '꺾은선' }));
    expect(useUiStore.getState().costRateView).toBe('line');
    expect(screen.getByRole('button', { name: '꺾은선' }).getAttribute('aria-pressed')).toBe('true');
    expect(renderHook(() => useRateLine()).result.current).toBe(true);
  });

  it('다른 관리자(책임님)·일반 회원: 토글이 없고, 저장값이 line이어도 꺾은선이 아니다', () => {
    useUiStore.getState().setCostRateView('line');
    for (const [emp, role] of [['1000002', 'admin'], ['1000001', 'user']] as const) {
      login(emp, role);
      const { container, unmount } = render(<CostRateSwitch><div>차트</div></CostRateSwitch>);
      expect(screen.getByText('차트')).toBeTruthy();
      expect(container.querySelector('[role="group"]')).toBeNull();
      expect(renderHook(() => useRateLine()).result.current).toBe(false);
      unmount();
    }
  });
});
