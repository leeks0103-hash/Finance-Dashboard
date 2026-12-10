import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useUiStore } from '@/store';
import ManhourDiffModal from './ManhourDiffModal';

// 서버·쿼리 없이 팝업만 — 교육부 사례(총매출 600만원, 경상손익 120만원, 참여비율 10/20% vs 맨아워 비중 2.67/4%)
const data = {
  code: 'H06A', project_name: '혁신융합대학', status: 'share_diff', status_label: '맨아워 비중 상이',
  total_revenue: 6_000_000, total_profit: 1_200_000, mm_sum: 37.5, pct_sum: 100,
  people: [
    { person: '최성현', team: '1팀', part: 'PM', mm: 1, share: 2.67, pct: 10, rev_by_pct: 600_000, rev_by_mm: 160_000, diff: -440_000,
      profit_by_pct: 120_000, profit_by_mm: 32_000, profit_diff: -88_000, share_diff: true },
    { person: '이권성', team: '2팀', part: 'SW', mm: 15, share: 40, pct: 30, rev_by_pct: 1_800_000, rev_by_mm: 2_400_000, diff: 600_000,
      profit_by_pct: 360_000, profit_by_mm: 480_000, profit_diff: 120_000, share_diff: true },
  ],
  totals: { rev_by_pct: 6_000_000, rev_by_mm: 6_000_000, profit_by_pct: 1_200_000, profit_by_mm: 1_200_000 },
};
let current: { data: unknown; isLoading: boolean; isError: boolean } = { data, isLoading: false, isError: false };
vi.mock('@/hooks/viewmodels/useManhourDetailViewModel', () => ({ useManhourDiffViewModel: () => current }));

describe('ManhourDiffModal — 참여비율·맨아워 두 기준의 담당 매출·경상손익', () => {
  beforeEach(() => {
    useUiStore.setState({ showRawValues: true });   // 원 단위로 보면 값을 정확히 확인할 수 있음
    current = { data, isLoading: false, isError: false };
  });

  it('매출과 경상손익 모두 참여비율 기준·맨아워 기준·차이가 나란히 나오고 합계 줄도 있다', () => {
    render(<ManhourDiffModal code="H06A" year="2026" onClose={() => {}} />);
    const heads = [...document.querySelectorAll('th')].map(th => th.textContent ?? '');
    expect(heads.filter(h => h.startsWith('담당 매출'))).toHaveLength(2);
    expect(heads.filter(h => h.startsWith('담당 경상손익'))).toHaveLength(2);
    expect(heads).toContain('매출 차이');
    expect(heads).toContain('경상손익 차이');
    const tds = (name: string) => [...screen.getByText(name).closest('tr')!.querySelectorAll('td')].map(td => td.textContent);
    // 담당자·팀파트·맨아워·비중·참여비율 뒤: 매출(참여비율·맨아워·차이) → 경상손익(참여비율·맨아워·차이)
    expect(tds('최성현').slice(5)).toEqual(['600,000원', '160,000원', '-440,000원', '120,000원', '32,000원', '-88,000원']);
    expect(tds('이권성').slice(5)).toEqual(['1,800,000원', '2,400,000원', '+600,000원', '360,000원', '480,000원', '+120,000원']);
    const foot = [...document.querySelectorAll('tfoot td')].map(td => td.textContent);
    expect(foot).toContain('1,200,000원');   // 경상손익 합계 — 두 기준 모두 프로젝트 경상손익과 같음
    expect(screen.getByText(/총 경상손익/)).toBeTruthy();
  });

  it('경상손익을 모르면(실적에 값이 없으면) 0원이 아니라 하이픈', () => {
    current = { ...current, data: { ...data, total_profit: null, people: data.people.map(p => ({ ...p, profit_by_pct: null, profit_by_mm: null, profit_diff: null })),
      totals: { ...data.totals, profit_by_pct: null, profit_by_mm: null } } };
    render(<ManhourDiffModal code="H06A" year="2026" onClose={() => {}} />);
    const t = [...screen.getByText('최성현').closest('tr')!.querySelectorAll('td')].map(td => td.textContent);
    expect(t.slice(-3)).toEqual(['-', '-', '-']);
  });

  it('참여자 전원이 일치하면 안내 문구가 일치로 바뀐다', () => {
    current = { ...current, data: { ...data, people: data.people.map(p => ({ ...p, share_diff: false })) } };
    render(<ManhourDiffModal code="H06A" year="2026" onClose={() => {}} />);
    expect(screen.getByText(/참여자 전원에게서 일치합니다/)).toBeTruthy();
  });
});
