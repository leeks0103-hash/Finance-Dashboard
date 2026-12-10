import { useEffect, useMemo, useState } from 'react';
import { useManhourOptions } from '@/hooks/useManhourData';
import { useManhourStore } from '@/store/manhour.store';
import { hangulIncludes } from '@/utils/hangul';
import { sortParts, sortTeams } from '@/utils/partOrder';
import type { ManhourPerson } from '@/types/manhour.types';

/**
 * 맨아워 필터바 ViewModel — 연도 셀렉트 · 팀/파트 칩 · 담당자 이름 검색.
 * - 연도: 저장된 값이 없거나 목록에 없으면 가장 최신 연도로 맞춤
 * - 파트 칩: 팀을 고르면 그 팀의 파트만, 아니면 전체 파트
 * - 담당자 검색: 한글 자모 부분 일치. 선택한 팀·파트 안의 사람이 먼저, 밖의 사람은 "다른 팀·파트"로 따로.
 *   범위 밖 사람을 고르면 팀·파트 칩이 그 사람의 것으로 바뀜(스펙 §3)
 */
export const useManhourFilterViewModel = () => {
  const year = useManhourStore(s => s.year);
  const team = useManhourStore(s => s.team);
  const part = useManhourStore(s => s.part);
  const who  = useManhourStore(s => s.who);
  const setYear  = useManhourStore(s => s.setYear);
  const setTeam  = useManhourStore(s => s.setTeam);
  const setPart  = useManhourStore(s => s.setPart);
  const setWho   = useManhourStore(s => s.setWho);
  const clearWho = useManhourStore(s => s.clearWho);

  const { data: options } = useManhourOptions(year);

  const years = options?.years ?? [];
  const teams = useMemo(() => sortTeams(options?.teams ?? []), [options?.teams]);
  const parts = useMemo(() => {
    const byTeam = options?.parts_by_team ?? {};
    const list = team ? (byTeam[team] ?? []) : [...new Set(Object.values(byTeam).flat())];
    return sortParts(list);   // 고정 순서, 목록에 없는 파트('미지정' 등)는 뒤
  }, [options?.parts_by_team, team]);

  // 저장된 선택이 지금 옵션에 없으면 정리 — 연도를 바꾸거나 데이터가 바뀐 뒤의 유령 필터 방지
  useEffect(() => {
    if (!options) return;
    if (options.years.length && !options.years.includes(year)) setYear(options.years[0]);
  }, [options, year, setYear]);
  useEffect(() => {
    if (!options || (year && !options.years.includes(year))) return;   // 연도가 아직 맞춰지는 중
    if (team && !options.teams.includes(team)) setTeam('');
    else if (part && !parts.includes(part)) setPart('');
  }, [options, year, team, part, parts, setTeam, setPart]);

  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  // 방향키로 움직인 목록 위치 — null이면 아직 안 움직임(검색어가 있으면 맨 위가 기본 선택)
  const [moved, setMoved] = useState<number | null>(null);
  const persons = options?.persons ?? [];
  const inScope = (p: ManhourPerson) => (!team || p.team === team) && (!part || p.part === part);
  const matches = persons.filter(p => hangulIncludes(p.name, query));
  const scoped = matches.filter(inScope);
  const other  = matches.filter(p => !inScope(p));
  const flat   = [...scoped, ...other];   // 화면에 보이는 순서 그대로(키보드 선택 순서)
  // 검색어 없이 막 포커스만 했을 땐 기본 선택 없음 — 그때 Enter가 맨 위 사람을 엉뚱하게 고르지 않게
  const activeIndex = flat.length === 0 ? -1 : Math.min(moved ?? (query.trim() ? 0 : -1), flat.length - 1);

  const pick = (p: ManhourPerson) => {
    // 범위 밖 사람이면 팀·파트 칩을 그 사람 것으로
    if (inScope(p)) setWho(p.name);
    else setWho(p.name, p.team, p.part);
    setQuery('');
    setMoved(null);
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // 한글 조합 중의 Enter·방향키는 글자를 확정하려는 키 — 여기서 처리하면 마지막 글자가 깨지거나 엉뚱한 사람이 골라짐
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setMoved(Math.min((moved ?? activeIndex) + 1, flat.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setMoved(Math.max((moved ?? activeIndex) - 1, 0));
    } else if (e.key === 'Enter') {
      if (!open || activeIndex < 0) return;
      e.preventDefault();
      pick(flat[activeIndex]);
    } else if (e.key === 'Escape' && (open || query)) {
      // 입력한 검색어를 지우고 목록을 닫음(2026-12-10 요청). 고른 담당자(who)는 그대로 — 입력칸은 닫히면 다시 그 이름을 보여 줌
      setQuery('');
      setMoved(null);
      setOpen(false);
    }
  };

  return {
    ready: !!options,
    demo: !!options?.demo,
    updatedAt: options?.updated_at ?? '',
    year, years, team, teams, part, parts, who,
    unassignedCount: options?.unassigned.length ?? 0,
    setYear, setTeam, setPart,
    person: {
      /** 입력창에 보일 글자 — 입력 중이면 검색어, 아니면 고른 사람 */
      inputValue: open ? query : who,
      open,
      inScope: scoped,
      other,
      /** 키보드로 고를 위치(보이는 순서 기준, 없으면 -1) — Enter가 이 사람을 고름 */
      activeIndex,
      onInput: (v: string) => { setQuery(v); setMoved(null); setOpen(true); },
      onFocus: () => { setQuery(''); setMoved(null); setOpen(true); },
      onBlur:  () => setOpen(false),
      onKeyDown,
      pick,
      clear: () => { clearWho(); setQuery(''); setMoved(null); },
    },
  };
};
