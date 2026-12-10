import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useManhourStore } from '@/store/manhour.store';
import ManhourFilterBar from './ManhourFilterBar';

// 서버·쿼리 없이 필터바만 — 옵션은 같은 참조로(렌더마다 새 객체면 정리 effect가 돌아 상태를 건드림)
const options = {
  years: ['2026'], teams: ['SW 기술교육팀', '기획팀'],
  parts_by_team: { 'SW 기술교육팀': ['SW'], '기획팀': ['PM'] },
  persons: [
    { name: '손호성', team: 'SW 기술교육팀', part: 'SW', projects: 2, ambiguous: false },
    { name: '손지민', team: 'SW 기술교육팀', part: 'SW', projects: 1, ambiguous: false },
    { name: '손태양', team: '기획팀', part: 'PM', projects: 1, ambiguous: false },
  ],
  unassigned: [], updated_at: '', demo: false,
};
const result = { data: options };
vi.mock('@/hooks/useManhourData', () => ({ useManhourOptions: () => result }));

// 연도 셀렉트도 combobox 역할이라 role로는 둘이 잡힘 — 검색창은 placeholder로
const box = () => screen.getByPlaceholderText('이름 검색') as HTMLInputElement;
const type = (v: string) => { fireEvent.focus(box()); fireEvent.change(box(), { target: { value: v } }); };

describe('담당자 이름 검색 — 키보드', () => {
  beforeEach(() => {
    useManhourStore.setState({ year: '2026', team: 'SW 기술교육팀', parts: ['SW'], initialized: true, who: '' });
  });

  it('검색어를 넣고 Enter를 누르면 맨 위 사람이 골라진다', () => {
    render(<ManhourFilterBar />);
    type('손');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(useManhourStore.getState().who).toBe('손호성');
  });

  it('↓로 내려가 Enter를 누르면 그 줄이 골라지고, 목록은 닫힌다', () => {
    render(<ManhourFilterBar />);
    type('손');
    fireEvent.keyDown(box(), { key: 'ArrowDown' });   // 처음엔 맨 위가 기본 선택 → 한 칸 아래
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(useManhourStore.getState().who).toBe('손지민');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('선택한 팀 밖의 사람도 키보드로 고를 수 있고, 그러면 팀·파트 칩이 그 사람 것으로 바뀐다', () => {
    render(<ManhourFilterBar />);
    type('태양');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(useManhourStore.getState()).toMatchObject({ who: '손태양', team: '기획팀', parts: ['PM'] });
  });

  it('한글을 조합하는 중의 Enter는 글자 확정용이라 사람을 고르지 않는다', () => {
    render(<ManhourFilterBar />);
    type('손');
    fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
    expect(useManhourStore.getState().who).toBe('');
    fireEvent.keyDown(box(), { key: 'Enter' });   // 조합이 끝난 뒤의 Enter
    expect(useManhourStore.getState().who).toBe('손호성');
  });

  it('검색어 없이 포커스만 한 상태의 Enter는 아무도 고르지 않는다', () => {
    render(<ManhourFilterBar />);
    fireEvent.focus(box());
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(useManhourStore.getState().who).toBe('');
  });

  it('일치하는 이름이 없으면 Enter는 아무 일도 하지 않는다', () => {
    render(<ManhourFilterBar />);
    type('없는사람');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(useManhourStore.getState().who).toBe('');
    expect(screen.getByText('일치하는 이름이 없습니다')).toBeTruthy();
  });

  it('포커스된 상태에서 Esc를 누르면 입력한 검색어가 지워지고 목록이 닫힌다(담당자는 안 골라짐)', () => {
    render(<ManhourFilterBar />);
    type('손');
    expect(box().value).toBe('손');
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(box().value).toBe('');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(useManhourStore.getState().who).toBe('');
  });

  it('이미 담당자를 고른 뒤 다시 입력하다 Esc를 누르면 입력만 지워지고 고른 담당자는 그대로 보인다', () => {
    useManhourStore.setState({ who: '손호성' });
    render(<ManhourFilterBar />);
    type('지민');
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(box().value).toBe('손호성');
    expect(useManhourStore.getState().who).toBe('손호성');
  });

  it('한글 조합 중의 Esc는 조합 취소용이라 건드리지 않는다', () => {
    render(<ManhourFilterBar />);
    type('손');
    fireEvent.keyDown(box(), { key: 'Escape', isComposing: true });
    expect(box().value).toBe('손');
  });
});

describe('팀·파트 칩 — 경영실적 필터바와 같은 규칙', () => {
  // 칩은 aria-pressed 버튼. "전체"는 팀 줄(0)·파트 줄(1)에 하나씩
  const btn = (name: string, nth = 0) => screen.getAllByRole('button', { name })[nth];
  const on = (name: string, nth = 0) => btn(name, nth).getAttribute('aria-pressed') === 'true';
  const state = () => useManhourStore.getState();
  beforeEach(() => {
    useManhourStore.setState({ year: '2026', team: '', parts: [], initialized: false, who: '' });
  });

  it('처음엔 파트가 전부 켜지고 팀·파트 "전체"가 켜진다', () => {
    render(<ManhourFilterBar />);
    expect(state()).toMatchObject({ initialized: true, team: '' });
    expect([...state().parts].sort()).toEqual(['PM', 'SW']);
    expect(on('전체', 0)).toBe(true);
    expect(on('전체', 1)).toBe(true);
    expect(on('SW')).toBe(true);
  });

  it('팀 칩을 누르면 그 팀 파트만 켜지고, 파트 칩은 여러 개를 켜고 끌 수 있다', () => {
    render(<ManhourFilterBar />);
    fireEvent.click(btn('기획팀'));
    expect(state()).toMatchObject({ team: '기획팀', parts: ['PM'] });
    expect(on('기획팀')).toBe(true);
    expect(on('전체', 0)).toBe(false);                  // 파트가 전부 켜진 게 아니라 "전체"는 꺼짐
    fireEvent.click(btn('SW'));                         // PM에 SW를 더해 켬 → 파트 여러 개, 어느 팀과도 같지 않아 팀 표시는 풀림
    expect([...state().parts].sort()).toEqual(['PM', 'SW']);
    expect(state().team).toBe('');
    expect(on('전체', 0)).toBe(true);                   // 다시 전부 켜졌으니 "전체"
    fireEvent.click(btn('PM'));                         // 끄기
    expect(state().parts).toEqual(['SW']);
  });

  it('파트 선택이 한 팀의 파트와 같아지면 그 팀 칩이 켜진다', () => {
    render(<ManhourFilterBar />);
    fireEvent.click(btn('전체', 1));                    // 파트 "전체"를 눌러 전부 끔
    expect(state().parts).toEqual([]);
    fireEvent.click(btn('SW'));
    expect(state()).toMatchObject({ team: 'SW 기술교육팀', parts: ['SW'] });
    expect(on('SW 기술교육팀')).toBe(true);
  });

  it('파트 "전체"를 누르면 전부 끄고, 다시 누르면 전부 켠다', () => {
    render(<ManhourFilterBar />);
    fireEvent.click(btn('전체', 1));
    expect(state().parts).toEqual([]);
    fireEvent.click(btn('전체', 1));
    expect([...state().parts].sort()).toEqual(['PM', 'SW']);
  });
});
