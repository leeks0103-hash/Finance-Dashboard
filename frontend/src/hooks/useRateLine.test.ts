import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useUiStore } from '@/store';
import { setStoredExtractAuth, clearStoredExtractAuth } from '@/api/extract.api';
import { useRateLine } from './useRateLine';

const login = (emp: string, role: 'admin' | 'user') => {
  setStoredExtractAuth(`${emp}.서명`, '이름', role);
  useUiStore.getState().setAuthRole(role);
};

describe('useRateLine — 진도율 원가율 꺾은선은 관리자가 골랐을 때만(2026-12-17: 소유자 한 명 → 관리자 전체)', () => {
  beforeEach(() => { clearStoredExtractAuth(); useUiStore.getState().setAuthRole(null); useUiStore.getState().setCostRateView('floating'); });
  afterEach(() => { clearStoredExtractAuth(); useUiStore.getState().setAuthRole(null); });

  it('관리자: 저장값이 line일 때만 true', () => {
    login('1000001', 'admin');
    expect(renderHook(() => useRateLine()).result.current).toBe(false);
    useUiStore.getState().setCostRateView('line');
    expect(renderHook(() => useRateLine()).result.current).toBe(true);
  });

  it('관리자가 둘이어도(본인·책임님) 둘 다 저장값을 따른다', () => {
    useUiStore.getState().setCostRateView('line');
    for (const emp of ['1000001', '1000002']) {
      login(emp, 'admin');
      expect(renderHook(() => useRateLine()).result.current).toBe(true);
    }
  });

  it('일반 회원·미로그인: 저장값이 line이어도 false', () => {
    useUiStore.getState().setCostRateView('line');
    login('1000001', 'user');
    expect(renderHook(() => useRateLine()).result.current).toBe(false);
    useUiStore.getState().setAuthRole(null);
    expect(renderHook(() => useRateLine()).result.current).toBe(false);
  });
});
