import { useMemo } from 'react';
import { useUiStore } from '@/store';
import { getStoredExtractKey } from '@/api/extract.api';

/**
 * ⚠️ 2026-12-17부터 **쓰는 곳이 없음** — 그래픽 탭과 덤벨·장미·꺾은선이 소유자 한 명에서 관리자 전체로 넓어져 각자 `adminAuthed`를 봄.
 * 다시 "나만 보는 시험 기능"이 필요할 때를 위해 남겨 둠(지우려면 이 파일과 useIsOwner.test.ts, CLAUDE.md '소유자 한정 보기' 항목).
 *
 * "소유자"인가 — 로그인한 **관리자** 중 사번이 `VITE_OWNER_EMP_NO`와 같은 한 명(2026-12-07 요청: 덤벨·장미 같은 시험 중인 보기는 나만).
 * 관리자 계정이 둘(본인·책임님)이라 adminAuthed만으로는 가를 수 없어서 만든 기준.
 * - 사번 값은 저장소에 커밋하지 않으려고 git 제외 파일 `frontend/.env.local`에 둠(`VITE_OWNER_EMP_NO=사번`). 없으면 **아무도 소유자가 아님**(기본 숨김).
 *   Vite는 시작할 때 env를 읽으므로 값을 바꾸면 개발 서버를 다시 시작해야 함.
 * - 사번은 로그인 토큰("사번.서명")의 앞부분(useAccountMenuViewModel과 같은 방식). 화면 노출용 구분일 뿐 보안 경계가 아님 —
 *   덤벨·장미는 이미 볼 수 있는 같은 데이터를 다르게 그린 것이라 막을 데이터가 없음. 서버 권한이 필요한 기능에 쓰지 말 것(서버는 토큰을 직접 검증함)
 */
export const useIsOwner = (): boolean => {
  const authRole = useUiStore(s => s.authRole);
  // 값은 호출 시점에 읽음 — 테스트에서 vi.stubEnv로 바꿀 수 있게. authRole이 바뀌면(로그인·로그아웃) 다시 계산
  return useMemo(() => {
    const owner = String(import.meta.env.VITE_OWNER_EMP_NO ?? '').trim();
    if (!owner || authRole !== 'admin') return false;
    return (getStoredExtractKey().split('.')[0] ?? '') === owner;
  }, [authRole]);
};
