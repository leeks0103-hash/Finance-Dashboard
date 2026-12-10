import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useUiStore } from '@/store';
import ManhourTable from './ManhourTable';
import type { ManhourPersonRow } from '@/types/manhour.types';

// 1뎁스 표 — 서버 없이. 2뎁스(펼침)는 열리지 않으니 쿼리 훅은 호출되지 않는다
const row = {
  person: '최성현', team: '1팀', part: 'PM', projects: 2, period_start: '2026-04-01', period_end: '2026-06-30',
  mm_sum: 4, share_weighted: 18.3, share_simple: 19.4, pct_weighted: 20, pct_simple: 17.5, total_rev: 7_000_000, rev: 900_000, rev_mm: 1_000_000,
  total_profit: 1_300_000, profit: 150_000, profit_mm: 180_000, profit_rate: 16.67, bad_projects: 1, share_diff_projects: 1,
} as unknown as ManhourPersonRow;

const props = (over: Partial<Parameters<typeof ManhourTable>[0]> = {}) => ({
  rows: [row], isLoading: false, isFetching: false, year: '2026', autoExpandKey: null,
  serverPagination: { total: 1, page: 1, pageSize: 20, onPageChange: () => {}, onPageSizeChange: () => {} },
  serverSorting: { sortBy: null, sortDir: 'asc' as const, onChange: () => {} },
  serverSearch: { value: '', onChange: () => {}, field: 'all', onFieldChange: () => {}, fieldOptions: [] },
  ...over,
}) as unknown as Parameters<typeof ManhourTable>[0];

describe('ManhourTable 1뎁스', () => {
  beforeEach(() => {
    useUiStore.setState({ showRawValues: false });
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  });

  it('참여비율 기준과 맨아워 기준 개인 총 담당 값, 맨아워 합계 옆 맨아워 비율이 함께 보인다', () => {
    render(<ManhourTable {...props()} />);
    const heads = [...document.querySelectorAll('th')].map(th => th.textContent ?? '');
    const at = (kw: string) => heads.findIndex(h => h.includes(kw));
    for (const h of ['개인 총 담당 매출 (참여비율 기준)', '개인 총 담당 매출 (맨아워 기준)', '개인 총 담당 경상손익 (참여비율 기준)', '개인 총 담당 경상손익 (맨아워 기준)']) {
      expect(at(h), h).toBeGreaterThanOrEqual(0);
    }
    expect(at('프로젝트 맨아워 비율')).toBe(at('맨아워 합계') + 1);          // 맨아워 합계 바로 옆
    expect(at('프로젝트 참여비율')).toBe(at('프로젝트 맨아워 비율') + 2);       // 사이에 맨아워 비율 단순 평균(빨강) 열
    expect(heads.some(h => h.includes('손익률'))).toBe(false);               // 손익률 열은 주석 처리
    const cells = [...screen.getByText('최성현').closest('tr')!.querySelectorAll('td')].map(td => td.textContent);
    expect(cells).toContain('18.3%');
    expect(cells).toContain('20%');
  });

  it('참여비율 단순 평균 열이 가중평균 열 바로 뒤에 빨간 글씨로 나온다', () => {
    render(<ManhourTable {...props()} />);
    const heads = [...document.querySelectorAll('th')].map(th => th.textContent ?? '');
    const w = heads.findIndex(h => h.includes('프로젝트 참여비율') && !h.includes('단순'));
    expect(heads.findIndex(h => h.includes('프로젝트 참여비율 (단순 평균)'))).toBe(w + 1);
    const red = screen.getByText('17.5%');
    expect(red.className).toContain('redCol');
    expect(screen.getByText('20%').className).not.toContain('redCol');   // 가중평균 열은 그대로
    expect(heads.findIndex(h => h.includes('맨아워 비율 (단순 평균)'))).toBe(heads.findIndex(h => h.includes('프로젝트 맨아워 비율') && !h.includes('단순')) + 1);
    expect(screen.getByText('19.4%').className).toContain('redCol');
    expect(screen.getByText('18.3%').className).not.toContain('redCol');
  });

  it('맨아워 기준 값을 못 구했으면(null) 0이 아니라 하이픈', () => {
    render(<ManhourTable {...props({ rows: [{ ...row, rev_mm: null, profit_mm: null, share_weighted: null } as ManhourPersonRow] })} />);
    const cells = [...screen.getByText('최성현').closest('tr')!.querySelectorAll('td')].map(td => td.textContent);
    expect(cells.filter(c => c === '-').length).toBeGreaterThanOrEqual(3);
  });

  it('표 오른쪽 위에 모든 사람이 진행한 전체 프로젝트의 총 매출·총 경상손익이 나오고, 실적 없는 프로젝트 건수도 밝힌다', () => {
    render(<ManhourTable {...props({ allProjects: { projects: 5, missing: 2, total_revenue: 9_005_000_000, total_profit: 418_000_000 } })} />);
    expect(screen.getByText('전체 프로젝트 5건')).toBeTruthy();
    expect(screen.getByText(/^총 매출/).textContent).toContain('90.05억원');
    expect(screen.getByText(/^총 경상손익/).textContent).toContain('4.18억원');
    expect(screen.getByText('실적 없음 2건 제외')).toBeTruthy();
  });

  it('전체 프로젝트가 없거나 값을 안 주면 합계 줄을 그리지 않는다', () => {
    const { rerender } = render(<ManhourTable {...props({ allProjects: { projects: 0, missing: 0, total_revenue: null, total_profit: null } })} />);
    expect(screen.queryByText(/전체 프로젝트/)).toBeNull();
    rerender(<ManhourTable {...props({ allProjects: null })} />);
    expect(screen.queryByText(/전체 프로젝트/)).toBeNull();
  });
});
