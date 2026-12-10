import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ManhourPersonCards from './ManhourPersonCards';
import type { ManhourCardView } from '@/hooks/viewmodels/useManhourViewModel';

const card = (person: string): ManhourCardView => ({
  person, team: '팀A', part: 'SW', projects: 2, mm: '3.0 M/M', contribution: '40%', profitRate: '12.5%',
  bars: [{ key: 'p1', name: '프로젝트1', rev: '1억', revW: 50, revTitle: '', profit: '0.5억', profitW: 25, profitV: 50_000_000, profitNeg: false, profitTitle: '', status: 'ok' }],
} as unknown as ManhourCardView);

describe('ManhourPersonCards — 공용 ChartCard 껍데기', () => {
  it('카드를 누르거나 Enter·Space를 누르면 그 담당자를 고른다', () => {
    const onPick = vi.fn();
    render(<ManhourPersonCards cards={[card('손호성'), card('김덕기')]} focus="" onPick={onPick} />);
    const cards = screen.getAllByRole('button').filter(b => b.getAttribute('aria-pressed') !== null);
    expect(cards).toHaveLength(2);   // 공용 카드의 확대 버튼은 안 그려짐(expandable=false)
    expect(screen.queryByLabelText('차트 확대')).toBeNull();
    fireEvent.click(cards[0]);
    fireEvent.keyDown(cards[1], { key: 'Enter' });
    fireEvent.keyDown(cards[1], { key: ' ' });
    expect(onPick.mock.calls).toEqual([['손호성'], ['김덕기'], ['김덕기']]);
  });

  it('고른 사람만 눌린 상태로 표시한다', () => {
    render(<ManhourPersonCards cards={[card('손호성'), card('김덕기')]} focus="김덕기" onPick={() => {}} />);
    const pressed = screen.getAllByRole('button').filter(b => b.getAttribute('aria-pressed') === 'true');
    expect(pressed).toHaveLength(1);
    expect(pressed[0].textContent).toContain('김덕기');
  });

  it('손익률과 프로젝트별 담당 경상손익 막대가 나온다(직접원가 막대는 없음)', () => {
    const { container } = render(<ManhourPersonCards cards={[card('손호성')]} focus="" onPick={() => {}} />);
    expect(screen.getByText('손익률')).toBeTruthy();
    expect(screen.getByText('12.5%')).toBeTruthy();
    expect(screen.getByText('프로젝트별 담당 경상손익')).toBeTruthy();
    expect(screen.queryByText('프로젝트별 담당 직접원가')).toBeNull();
    expect(container.querySelector('[class*="miniProfit"]')).toBeTruthy();
    expect(container.querySelector('[class*="miniLoss"]')).toBeNull();
  });

  it('경상손익이 음수인 프로젝트는 손실색 막대(폭은 절대값)로 그린다', () => {
    const c = card('손호성');
    c.bars = [{ ...c.bars[0], profit: '-0.2억', profitW: 40, profitV: -20_000_000, profitNeg: true }];
    const { container } = render(<ManhourPersonCards cards={[c]} focus="" onPick={() => {}} />);
    const bar = container.querySelector('[class*="miniLoss"]') as HTMLElement | null;
    expect(bar).toBeTruthy();
    expect(bar!.style.width).toBe('40%');
    expect(screen.getByText('-0.2억')).toBeTruthy();
    expect(container.querySelector('[class*="miniProfit"]')).toBeNull();
  });

  it('참여한 사람이 없으면 안내 문구', () => {
    render(<ManhourPersonCards cards={[]} focus="" onPick={() => {}} />);
    expect(screen.getByText('이 범위에 참여한 사람이 없습니다.')).toBeTruthy();
  });

  const many = (n: number) => Array.from({ length: n }, (_, i) => card(`사람${i + 1}`));
  const shown = () => screen.getAllByRole('button').filter(b => b.getAttribute('aria-pressed') !== null).map(b => b.textContent?.slice(0, 5));

  it('사람이 많으면 8명만 보이고 "더 보기"로 8명씩 늘어난다, 접기로 되돌림', () => {
    render(<ManhourPersonCards cards={many(20)} focus="" onPick={() => {}} />);
    expect(shown()).toHaveLength(8);
    expect(screen.getByText('총 20명 중 8명 표시')).toBeTruthy();
    fireEvent.click(screen.getByText('더 보기 (남은 12명)'));
    expect(shown()).toHaveLength(16);
    fireEvent.click(screen.getByText('더 보기 (남은 4명)'));
    expect(shown()).toHaveLength(20);
    expect(screen.queryByText(/더 보기/)).toBeNull();           // 다 보이면 더 보기는 사라짐
    fireEvent.click(screen.getByText('접기'));
    expect(shown()).toHaveLength(8);
  });

  it('8명 이하면 더 보기·접기 줄 자체가 없다', () => {
    render(<ManhourPersonCards cards={many(8)} focus="" onPick={() => {}} />);
    expect(screen.queryByText(/더 보기/)).toBeNull();
    expect(screen.queryByText(/명 중/)).toBeNull();
  });

  it('고른 담당자가 보이는 범위 밖이어도 맨 앞에 보인다', () => {
    render(<ManhourPersonCards cards={many(20)} focus="사람15" onPick={() => {}} />);
    expect(shown()).toHaveLength(9);                             // 끼워 넣은 1명 + 앞의 8명
    expect(shown()[0]).toContain('사람15');
    expect(screen.getByText('더 보기 (남은 11명)')).toBeTruthy();
  });
});
