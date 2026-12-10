import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ManhourPeoplePanel from './ManhourPeoplePanel';

// 서버·쿼리 없이 패널만 — 훅은 가짜로(저장 함수 호출 내용을 검사). 렌더마다 새 객체를 돌려주면 서버값→입력칸 동기화가 무한 렌더에 빠지므로 같은 참조
const save = vi.fn().mockResolvedValue({ ok: true, count: 0 });
const roster = {
  people: {
    손호성: { team: 'SW 기술교육팀', part: 'SW', source: 'perf' as const, ambiguous: false },
    김태헌: { team: '기술교육사업기획팀', part: 'PM', source: 'perf' as const, ambiguous: true },
    최성현: { team: '기술교육사업기획팀', part: 'PM', source: 'admin' as const, ambiguous: false },
  },
  unassigned: ['어정인'],
};
const hookResult = { roster, isLoading: false, isError: false, save, isSaving: false, error: null };
vi.mock('@/hooks/useManhourPeople', () => ({ useManhourPeople: () => hookResult }));

const nameOrder = () => screen.getAllByRole('row').slice(1).map(r => r.querySelector('td')?.textContent);

describe('ManhourPeoplePanel 담당자 팀·파트 명단(결정 4)', () => {
  beforeEach(() => save.mockClear());

  it('미지정 → 팀 여럿(확인 필요) → 이름순으로 보여 주고 상태 배지를 단다', () => {
    render(<ManhourPeoplePanel />);
    expect(nameOrder()).toEqual(['어정인', '김태헌', '손호성', '최성현']);
    // 셀렉트의 '미지정' 옵션(option)과 구분 — 상태 배지(span)는 미지정인 어정인 한 줄뿐
    expect(screen.getAllByText('미지정').filter(e => e.tagName === 'SPAN')).toHaveLength(1);
    expect(screen.getByText('팀 여럿 — 확인')).toBeTruthy();
    expect(screen.getByText('관리자 수정')).toBeTruthy();
    expect(screen.getByText('실적 기준')).toBeTruthy();
  });

  it('고치지 않으면 저장 버튼이 잠겨 있다', () => {
    render(<ManhourPeoplePanel />);
    expect((screen.getByText('저장').closest('button') as HTMLButtonElement).disabled).toBe(true);
  });

  it('미지정 사람을 채워 저장하면 그 사람과 이미 고쳐 둔 사람만 보낸다(안 건드린 실적 기준 줄은 안 보냄)', () => {
    render(<ManhourPeoplePanel />);
    fireEvent.change(screen.getByLabelText('어정인 팀'), { target: { value: '전동화/모빌리티 기술교육팀' } });
    fireEvent.change(screen.getByLabelText('어정인 파트'), { target: { value: '미래모빌리티' } });
    expect(screen.getByText(/저장 전 변경/).textContent).toContain('1');
    fireEvent.click(screen.getByText('저장'));
    expect(save).toHaveBeenCalledWith({
      어정인: { team: '전동화/모빌리티 기술교육팀', part: '미래모빌리티' },
      최성현: { team: '기술교육사업기획팀', part: 'PM' },
    });
  });

  it('줄 순서는 입력하는 동안 바뀌지 않는다', () => {
    render(<ManhourPeoplePanel />);
    fireEvent.change(screen.getByLabelText('어정인 팀'), { target: { value: 'SW 기술교육팀' } });
    expect(nameOrder()).toEqual(['어정인', '김태헌', '손호성', '최성현']);
  });

  it('되돌리기는 입력을 서버 값으로 돌린다', () => {
    render(<ManhourPeoplePanel />);
    fireEvent.change(screen.getByLabelText('손호성 팀'), { target: { value: '기술교육사업기획팀' } });
    expect((screen.getByLabelText('손호성 팀') as HTMLSelectElement).value).toBe('기술교육사업기획팀');
    fireEvent.click(screen.getByText('되돌리기'));
    expect((screen.getByLabelText('손호성 팀') as HTMLSelectElement).value).toBe('SW 기술교육팀');
  });

  it('팀·파트는 입력이 아니라 고정 목록에서 고른다 — 팀 3개, 파트는 고른 팀의 것만', () => {
    render(<ManhourPeoplePanel />);
    const opts = (label: string) => [...(screen.getByLabelText(label) as HTMLSelectElement).options].map(o => o.value);
    expect(opts('어정인 팀')).toEqual(['', '기술교육사업기획팀', '전동화/모빌리티 기술교육팀', 'SW 기술교육팀']);
    expect(opts('손호성 파트')).toEqual(['', 'SW', 'AIㆍDS', 'K뉴딜TF']);         // SW 기술교육팀의 파트
    expect(opts('어정인 파트')).toEqual(['', 'PM', '신사업', '전동화ㆍ차량개발', '미래모빌리티', 'SW', 'AIㆍDS', 'K뉴딜TF']);   // 팀 미지정이면 전체
  });

  it('팀을 바꾸면 그 팀에 없는 파트는 비워진다(다른 팀의 파트가 남은 채 저장되지 않게), 공통 파트(K뉴딜TF)는 유지', () => {
    render(<ManhourPeoplePanel />);
    fireEvent.change(screen.getByLabelText('손호성 팀'), { target: { value: '기술교육사업기획팀' } });   // SW → 기획팀에 없음
    expect((screen.getByLabelText('손호성 파트') as HTMLSelectElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('손호성 파트'), { target: { value: 'K뉴딜TF' } });
    fireEvent.change(screen.getByLabelText('손호성 팀'), { target: { value: 'SW 기술교육팀' } });
    expect((screen.getByLabelText('손호성 파트') as HTMLSelectElement).value).toBe('K뉴딜TF');
  });

  it('목록에 없는 기존 값은 사라지지 않고 "(목록에 없음)"으로 드러난다', () => {
    render(<ManhourPeoplePanel />);
    fireEvent.change(screen.getByLabelText('명단 붙여넣기'), { target: { value: '어정인\t옛 팀\t옛 파트' } });
    fireEvent.click(screen.getByText('표에 채우기'));
    expect((screen.getByLabelText('어정인 팀') as HTMLSelectElement).value).toBe('옛 팀');
    expect(screen.getByText('옛 팀 (목록에 없음)')).toBeTruthy();
  });

  it('엑셀 붙여넣기는 표에만 채우고(저장 아님) 읽지 못한 줄은 알린다', () => {
    render(<ManhourPeoplePanel />);
    fireEvent.change(screen.getByLabelText('명단 붙여넣기'), { target: { value: '어정인\tSW 기술교육팀\tSW\n나\n' } });
    fireEvent.click(screen.getByText('표에 채우기'));
    expect((screen.getByLabelText('어정인 팀') as HTMLSelectElement).value).toBe('SW 기술교육팀');
    expect(screen.getByText(/나 — 팀·파트가 없습니다/)).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it('이름 검색으로 줄을 거른다', () => {
    render(<ManhourPeoplePanel />);
    fireEvent.change(screen.getByLabelText('담당자 이름 검색'), { target: { value: '호성' } });
    expect(nameOrder()).toEqual(['손호성']);
  });
});
