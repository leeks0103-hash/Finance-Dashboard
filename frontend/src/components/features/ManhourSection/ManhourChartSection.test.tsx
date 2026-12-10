import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import ManhourChartSection from './ManhourChartSection';

// 캔버스 차트는 jsdom에서 못 그림 — 제목줄 배치만 검사
vi.mock('@/components/ui', async importOriginal => ({
  ...(await importOriginal<typeof import('@/components/ui')>()),
  BarChart: () => <div data-testid="bar" />,
}));

const props = {
  title: '개인별 매출·경상손익', hint: '막대를 누르면 그 담당자가 선택됩니다', labels: ['가'], datasets: [], options: {}, height: 200,
  recon: { state: 'ok' as const, text: 'Σ담당 매출 = 총매출' }, empty: false, onPick: () => {},
};

describe('ManhourChartSection — 안내 문구 위치', () => {
  it('안내 문구가 제목과 같은 줄(같은 제목 묶음 안)에 있고 차트 본문엔 따로 없다', () => {
    render(<ManhourChartSection {...props} />);
    const title = screen.getByText('개인별 매출·경상손익');
    const hint = screen.getByText('막대를 누르면 그 담당자가 선택됩니다');
    expect(hint.parentElement).toBe(title.parentElement);
    expect(screen.getAllByText('막대를 누르면 그 담당자가 선택됩니다')).toHaveLength(1);
  });

  it('데이터가 없어도 제목 옆 안내와 빈 안내가 같이 나온다', () => {
    render(<ManhourChartSection {...props} empty />);
    expect(screen.getByText('이 범위에 해당하는 데이터가 없습니다.')).toBeTruthy();
    expect(screen.getByText('막대를 누르면 그 담당자가 선택됩니다')).toBeTruthy();
  });
});
