import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useUiStore } from '@/store';
import ManhourProjectPanel from './ManhourProjectPanel';
import type { ManhourProjectRow } from '@/types/manhour.types';

// 서버·쿼리 없이 2뎁스 표만 — 같은 참조를 돌려줘야 렌더마다 새 배열로 표가 다시 계산되지 않음
const rows = [{
  code: 'H99A', project_name: '프로젝트A', stage: '완료', task: '과업', period: '2026-04 ~ 2026-06', start: '', end: '',
  mm: 1, pct: 10, share: 2.67, share_diff: true, rev: 600_000, profit: 90_000, profit_rate: 15, note: '', status: 'share_diff', status_label: '비중 상이',
  project_key: 'k1',
  basis: { total_revenue: 6_000_000, total_profit: 900_000, profit_rate: 15, pct: 10 },
}, {
  code: 'H99B', project_name: '프로젝트B', stage: '', task: '', period: '', start: '', end: '',
  mm: 1, pct: 50, share: 50, share_diff: false, rev: null, profit: null, profit_rate: null, note: '', status: 'no_finance', status_label: '실적 없음',
  project_key: 'k2',
  basis: { total_revenue: null, total_profit: null, profit_rate: null, pct: 50 },
}] as unknown as ManhourProjectRow[];
const result = { rows, isLoading: false, isError: false };
vi.mock('@/hooks/viewmodels/useManhourDetailViewModel', () => ({ useManhourProjectsViewModel: () => result }));

describe('ManhourProjectPanel 2뎁스 — 총 매출·총 경상손익 열', () => {
  beforeEach(() => {
    useUiStore.setState({ showRawValues: false });
    // DataTable이 본문 높이를 ResizeObserver로 재는데 jsdom엔 없음
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  });

  it('행마다 총 매출 × 참여비율 = 담당 매출, 총 경상손익 × 참여비율 = 담당 경상손익이 한 줄에서 보이고, 실적이 없으면 네 칸 모두 -', () => {
    render(<ManhourProjectPanel who="최성현" year="2026" onClose={() => {}} onDiff={() => {}} />);
    const cells = (code: string) => [...screen.getByText(code).closest('tr')!.querySelectorAll('td')].map(td => td.textContent);
    const a = cells('H99A');
    // 총 매출 600만원 · 담당 매출 60만원(10%) · 총 경상손익 90만원 · 담당 경상손익 9만원 (손익률 열은 주석 처리)
    expect(a.slice(-5, -1)).toEqual(['600만원', '60만원', '90만원', '9만원']);
    expect(a).not.toContain('15.0%');
    const b = cells('H99B');
    expect(b.slice(-5, -1)).toEqual(['-', '-', '-', '-']);   // 경상손익을 모르면 0원으로 꾸미지 않고 하이픈
  });

  it('경상손익이 음수(손실)면 부호를 지켜 보여 준다', () => {
    const loss = { ...rows[0], code: 'H99L', project_key: 'k3', profit: -90_000, profit_rate: -15, basis: { ...rows[0].basis, total_profit: -900_000, profit_rate: -15 } };
    result.rows = [loss as unknown as ManhourProjectRow];
    try {
      render(<ManhourProjectPanel who="최성현" year="2026" onClose={() => {}} onDiff={() => {}} />);
      const a = [...screen.getByText('H99L').closest('tr')!.querySelectorAll('td')].map(td => td.textContent);
      expect(a.slice(-5, -1)).toEqual(['600만원', '60만원', '-90만원', '-9만원']);
    } finally {
      result.rows = rows;
    }
  });

  it('총 매출·총 경상손익 칸은 하늘색, 담당 매출·담당 경상손익 칸은 노란색, 나머지 칸은 색 없음', () => {
    render(<ManhourProjectPanel who="최성현" year="2026" onClose={() => {}} onDiff={() => {}} />);
    const tds = [...screen.getByText('H99A').closest('tr')!.querySelectorAll('td')];
    const kind = (td: Element) => /skyCol/.test(td.className) ? 'sky' : /emphasisCol/.test(td.className) ? 'yellow' : 'none';
    // 뒤에서부터: [비고] [담당 경상손익] [총 경상손익] [담당 매출] [총 매출] [참여자 현황] [참여비율] …
    expect(tds.slice(-5, -1).map(kind)).toEqual(['sky', 'yellow', 'sky', 'yellow']);
    expect(kind(tds[tds.length - 1])).toBe('none');   // 비고
    expect(kind(tds[tds.length - 6])).toBe('none');   // 참여자 현황
    expect(kind(tds[tds.length - 7])).toBe('none');   // 참여비율
  });

  it('참여자 현황 열의 [조회]는 상이·재무 없음 같은 상태와 상관없이 모든 행에서 그 프로젝트의 참여자 비교 팝업을 연다', () => {
    const onDiff = vi.fn();
    render(<ManhourProjectPanel who="최성현" year="2026" onClose={() => {}} onDiff={onDiff} />);
    expect(screen.getByText('참여자 현황')).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: '조회' });
    expect(buttons).toHaveLength(2);                 // 프로젝트 행마다 하나
    buttons.forEach(b => fireEvent.click(b));
    expect(onDiff.mock.calls.map(c => c[0])).toEqual(['H99A', 'H99B']);
  });

  it('W(표 금액 원 단위)를 켜면 실제 원 단위로', () => {
    useUiStore.setState({ showRawValues: true });
    render(<ManhourProjectPanel who="최성현" year="2026" onClose={() => {}} onDiff={() => {}} />);
    const a = [...screen.getByText('H99A').closest('tr')!.querySelectorAll('td')].map(td => td.textContent);
    expect(a.slice(-5, -1)).toEqual(['6,000,000원', '600,000원', '900,000원', '90,000원']);
  });
});
