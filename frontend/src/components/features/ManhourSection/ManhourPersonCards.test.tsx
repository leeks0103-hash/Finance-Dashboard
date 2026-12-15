import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, renderHook } from '@testing-library/react';
import { useChartPalette } from '@/hooks/useChartPalette';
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

  it('사람이 많아도 카드는 전부 그려지고 스크롤 영역 안에 있다(더 보기 버튼 없음)', () => {
    const { container } = render(<ManhourPersonCards cards={many(20)} focus="" onPick={() => {}} />);
    expect(shown()).toHaveLength(20);
    expect(container.querySelector('[class*="cardScroll"]')).toBeTruthy();
    expect(screen.getByText(/총 20명 — 위 영역을 스크롤하면 더 보입니다/)).toBeTruthy();
    expect(screen.queryByText(/더 보기 \(남은/)).toBeNull();
  });

  it('3명 이하면 스크롤 안내 문구 없이 인원수만 보인다', () => {
    render(<ManhourPersonCards cards={many(3)} focus="" onPick={() => {}} />);
    expect(screen.getByText('총 3명')).toBeTruthy();
    expect(screen.queryByText(/스크롤/)).toBeNull();
  });

  it('고른 담당자가 스크롤 밖에 있어도 그 카드가 보이는 위치로 스크롤된다', () => {
    const spy = vi.fn();
    const orig = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = spy;
    try {
      render(<ManhourPersonCards cards={many(20)} focus="사람15" onPick={() => {}} />);
      expect(spy).toHaveBeenCalledTimes(1);
      expect((spy.mock.instances[0] as HTMLElement).dataset.person).toBe('사람15');
      expect(spy).toHaveBeenCalledWith({ block: 'nearest' });
    } finally {
      HTMLElement.prototype.scrollIntoView = orig;
    }
  });

  it('프로젝트 막대를 "외 N건 더 보기"로 펼치면 막대 목록이 안에서 스크롤되는 클래스가 붙는다', () => {
    const c = card('손호성');
    c.bars = Array.from({ length: 8 }, (_, i) => ({ ...c.bars[0], key: `p${i}`, name: `프로젝트${i}`, revW: 80 - i, profitV: 1000 - i }));
    const { container } = render(<ManhourPersonCards cards={[c]} focus="" onPick={() => {}} />);
    expect(container.querySelector('[class*="barGroupOpen"]')).toBeNull();
    fireEvent.click(screen.getAllByText(/외 3건 더 보기/)[0]);
    expect(container.querySelector('[class*="barGroupOpen"]')).toBeTruthy();
  });

  it('펼치기는 목록을 갈아 끼우지 않고 나머지 막대를 항상 그려 둔 채 래퍼만 열고 닫는다(애니메이션용), 버튼은 aria-expanded·글자가 바뀜', () => {
    const c = card('손호성');
    c.bars = Array.from({ length: 8 }, (_, i) => ({ ...c.bars[0], key: `p${i}`, name: `프로젝트${i}`, revW: 80 - i, profitV: 1000 - i }));
    const { container } = render(<ManhourPersonCards cards={[c]} focus="" onPick={() => {}} />);
    const extras = () => [...container.querySelectorAll('[class*="extra"]:not([class*="extraInner"])')] as HTMLElement[];
    expect(screen.getAllByText('프로젝트7')).toHaveLength(2);            // 접혀 있어도 DOM엔 있음(매출·경상손익 목록 각 1)
    expect(extras().map(e => e.getAttribute('aria-hidden'))).toEqual(['true', 'true']);
    const btn = screen.getByText(/외 3건 더 보기/).closest('button')!;
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn);
    expect(extras().map(e => e.getAttribute('aria-hidden'))).toEqual(['false', 'false']);
    expect(screen.getByText('접기').closest('button')!.getAttribute('aria-expanded')).toBe('true');
  });

  it('더 보기 버튼을 눌러도 카드가 눌리지(담당자 선택) 않는다', () => {
    const onPick = vi.fn();
    const c = card('손호성');
    c.bars = Array.from({ length: 7 }, (_, i) => ({ ...c.bars[0], key: `p${i}`, name: `프로젝트${i}`, revW: 80 - i, profitV: 1000 - i }));
    render(<ManhourPersonCards cards={[c]} focus="" onPick={onPick} />);
    fireEvent.click(screen.getByText(/더 보기/).closest('button')!);
    expect(onPick).not.toHaveBeenCalled();
  });

  it('경상손익(이익) 막대는 매출 막대와 다른 색(gain)이고, 음수는 손실색 클래스', () => {
    const { result } = renderHook(() => useChartPalette());
    expect(result.current.gain).not.toBe(result.current.revenue);          // 같은 파랑이라 구분이 안 되던 것(2026-12-10)
    const neg = { ...card('손호성'), bars: [{ ...card('손호성').bars[0], profitNeg: true, profitV: -1 }] } as unknown as ManhourCardView;
    const { container, rerender } = render(<ManhourPersonCards cards={[card('손호성')]} focus="" onPick={() => {}} />);
    const profitBar = container.querySelector('[class*="miniProfit"]') as HTMLElement;
    expect(profitBar.style.background).toBeTruthy();
    const probe = document.createElement('i');
    probe.style.background = result.current.gain;                           // 브라우저가 정규화한 같은 색 표기로 비교
    expect(profitBar.style.background).toBe(probe.style.background);
    rerender(<ManhourPersonCards cards={[neg]} focus="" onPick={() => {}} />);
    const lossBar = container.querySelector('[class*="miniLoss"]') as HTMLElement;
    expect(lossBar).toBeTruthy();
    expect(lossBar.style.background).toBe('');                              // 음수는 인라인 색 없이 손실 클래스(빨강)
  });
});
