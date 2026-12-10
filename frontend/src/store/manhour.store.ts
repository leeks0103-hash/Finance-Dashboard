import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { toggle } from '@/utils/array';

/**
 * 맨아워 필터 상태 — 팀·파트 칩은 **경영실적(perf.store)과 같은 규칙**(2026-12-10 요청 "다를 이유가 없다"):
 * 파트는 여러 개 켜고 끌 수 있고(처음엔 전부 켜짐), 팀 칩을 누르면 그 팀 소속 파트로 파트 칩 선택이 바뀐다. 팀 칩 표시(team)는 파트 선택이 팀의 파트 집합과 같을 때 켜진다.
 */
interface ManhourStore {
  /** 연도 — 빈 값이면 옵션이 오는 대로 가장 최신 연도로 맞춤(필터바 ViewModel) */
  year: string;
  /** 팀 칩 표시 — 서버에도 team으로 보냄(K뉴딜TF처럼 여러 팀에 있는 파트를 팀으로 가름) */
  team: string;
  /** 켜진 파트 칩 — 전부 켜져 있으면 '파트 필터 없음' */
  parts: string[];
  /** 최초 방문 시 한 번 파트를 전부 켠 뒤 true */
  initialized: boolean;
  /** 담당자 — 새로고침하면 풀림(저장 안 함) */
  who: string;
  setYear: (year: string) => void;
  /** 팀 칩 — 그 팀 소속 파트로 파트 선택을 맞춤(전체 팀이면 호출부가 전체 파트를 넘김). 담당자 선택은 풀림 */
  setTeam: (team: string, teamParts: string[]) => void;
  /** 파트 칩 하나를 켜고 끔. 담당자 선택은 풀림 */
  togglePart: (part: string) => void;
  /** 팀 표시만 바꿈(파트 선택은 그대로) — 파트 선택이 바뀔 때 팀 칩 표시를 다시 맞출 때 */
  setTeamLabel: (team: string) => void;
  /** 막대를 눌러 팀·파트를 한 번에 맞출 때(담당자 선택은 풀림) */
  setScope: (team: string, parts: string[]) => void;
  /** 담당자를 고르면서 팀·파트 칩도 그 사람 것으로 맞출 때 — 범위 밖 사람을 골랐을 때 */
  setWho: (who: string, team?: string, part?: string) => void;
  clearWho: () => void;
  /** 최초 방문 시 한 번만 — 파트 전부 켜진 상태로 시작 */
  initializeDefaults: (parts: string[]) => void;
  /** 지금 옵션에 없는 파트 칩 선택을 정리(연도를 바꾸거나 데이터가 바뀐 뒤의 유령 필터 방지) */
  pruneParts: (valid: string[]) => void;
  reset: () => void;
}

export const useManhourStore = create<ManhourStore>()(
  persist(
    (set, get) => ({
      year: '',
      team: '',
      parts: [],
      initialized: false,
      who: '',
      setYear: year => set({ year, who: '' }),
      setTeam: (team, teamParts) => set({ team, parts: [...teamParts], who: '' }),
      togglePart: part => set(s => ({ parts: toggle(s.parts, part), who: '' })),
      setTeamLabel: team => set(s => (s.team === team ? s : { team })),
      setScope: (team, parts) => set({ team, parts: [...parts], who: '' }),
      setWho: (who, team, part) => set(s => (team === undefined ? { who } : { who, team, parts: part ? [part] : s.parts })),
      clearWho: () => set({ who: '' }),
      initializeDefaults: parts => {
        if (get().initialized) return;
        set({ parts: [...parts], initialized: true });
      },
      pruneParts: valid => set(s => (s.parts.every(p => valid.includes(p)) ? s : { parts: s.parts.filter(p => valid.includes(p)) })),
      reset: () => set({ team: '', parts: [], initialized: false, who: '' }),
    }),
    {
      name: 'manhour-filter-store',
      version: 2,
      // 예전 저장값(파트 하나 `part`)은 버리고 파트 전부 켠 상태로 시작
      migrate: (old: unknown) => ({ year: (old as { year?: string } | null)?.year ?? '', team: '', parts: [], initialized: false }),
      partialize: s => ({ year: s.year, team: s.team, parts: s.parts, initialized: s.initialized }),
    },
  ),
);
