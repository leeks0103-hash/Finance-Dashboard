import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useUiStore } from '@/store';
import { setStoredExtractAuth, clearStoredExtractAuth } from '@/api/extract.api';
import { useRateLine } from './useRateLine';

const login = (emp: string, role: 'admin' | 'user') => {
  setStoredExtractAuth(`${emp}.서명`, '이름', role);
  useUiStore.getState().setAuthRole(role);
};

describe('useRateLine — 진도율 원가율 꺾은선은 소유자가 골랐을 때만(2026-12-16)', () => {
  beforeEach(() => { clearStoredExtractAuth(); useUiStore.getState().setAuthRole(null); useUiStore.getState().setCostRateView('floating'); vi.stubEnv('VITE_OWNER_EMP_NO', '1000001'); });
  afterEach(() => { vi.unstubAllEnvs(); clearStoredExtractAuth(); useUiStore.getState().setAuthRole(null); });

  it('소유자: 저장값이 line일 때만 true', () => {
    login('1000001', 'admin');
    expect(renderHook(() => useRateLine()).result.current).toBe(false);
    useUiStore.getState().setCostRateView('line');
    expect(renderHook(() => useRateLine()).result.current).toBe(true);
  });

  it('다른 관리자(책임님)·일반 회원: 저장값이 line이어도 false', () => {
    useUiStore.getState().setCostRateView('line');
    for (const [emp, role] of [['1000002', 'admin'], ['1000001', 'user']] as const) {
      login(emp, role);
      expect(renderHook(() => useRateLine()).result.current).toBe(false);
    }
  });
});
