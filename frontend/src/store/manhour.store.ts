import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface ManhourStore {
  /** 연도 — 빈 값이면 옵션이 오는 대로 가장 최신 연도로 맞춤(필터바 ViewModel) */
  year: string;
  team: string;
  part: string;
  /** 담당자 — 새로고침하면 풀림(저장 안 함) */
  who: string;
  setYear: (year: string) => void;
  /** 팀을 바꾸면 파트·담당자 선택은 풀림(다른 팀의 파트일 수 있어서) */
  setTeam: (team: string) => void;
  setPart: (part: string) => void;
  /** 담당자를 고르면서 팀·파트 칩도 그 사람 것으로 맞출 때 — 범위 밖 사람을 골랐을 때 */
  setWho: (who: string, team?: string, part?: string) => void;
  clearWho: () => void;
  reset: () => void;
}

export const useManhourStore = create<ManhourStore>()(
  persist(
    set => ({
      year: '',
      team: '',
      part: '',
      who: '',
      setYear: year => set({ year, who: '' }),
      setTeam: team => set({ team, part: '', who: '' }),
      setPart: part => set({ part, who: '' }),
      setWho: (who, team, part) => set(s => ({ who, team: team ?? s.team, part: part ?? s.part })),
      clearWho: () => set({ who: '' }),
      reset: () => set({ team: '', part: '', who: '' }),
    }),
    {
      name: 'manhour-filter-store',
      partialize: s => ({ year: s.year, team: s.team, part: s.part }),
    },
  ),
);
