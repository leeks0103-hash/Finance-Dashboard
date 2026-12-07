import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useUiStore } from '@/store';
import { setStoredExtractAuth, clearStoredExtractAuth } from '@/api/extract.api';
import { useIsOwner } from './useIsOwner';

const login = (emp: string, role: 'admin' | 'user') => {
  setStoredExtractAuth(`${emp}.서명`, '이름', role);
  useUiStore.getState().setAuthRole(role);
};

describe('useIsOwner — 관리자 중 VITE_OWNER_EMP_NO 사번 한 명만(2026-12-07)', () => {
  beforeEach(() => { clearStoredExtractAuth(); useUiStore.getState().setAuthRole(null); });
  afterEach(() => { vi.unstubAllEnvs(); clearStoredExtractAuth(); useUiStore.getState().setAuthRole(null); });

  it('사번 설정이 없으면 관리자여도 소유자가 아니다(기본 숨김)', () => {
    vi.stubEnv('VITE_OWNER_EMP_NO', '');
    login('1000001', 'admin');
    expect(renderHook(() => useIsOwner()).result.current).toBe(false);
  });

  it('설정한 사번의 관리자는 소유자다', () => {
    vi.stubEnv('VITE_OWNER_EMP_NO', '1000001');
    login('1000001', 'admin');
    expect(renderHook(() => useIsOwner()).result.current).toBe(true);
  });

  it('다른 관리자(책임님 계정)는 소유자가 아니다', () => {
    vi.stubEnv('VITE_OWNER_EMP_NO', '1000001');
    login('1000002', 'admin');
    expect(renderHook(() => useIsOwner()).result.current).toBe(false);
  });

  it('같은 사번이어도 관리자가 아니면(일반 회원·로그아웃) 소유자가 아니다', () => {
    vi.stubEnv('VITE_OWNER_EMP_NO', '1000001');
    login('1000001', 'user');
    expect(renderHook(() => useIsOwner()).result.current).toBe(false);
    useUiStore.getState().setAuthRole(null);
    expect(renderHook(() => useIsOwner()).result.current).toBe(false);
  });

  it('사번이 앞부분만 같은 다른 사번이면(10000011) 소유자가 아니다', () => {
    vi.stubEnv('VITE_OWNER_EMP_NO', '1000001');
    login('10000011', 'admin');
    expect(renderHook(() => useIsOwner()).result.current).toBe(false);
  });
});
