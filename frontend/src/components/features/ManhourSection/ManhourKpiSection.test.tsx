import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import ManhourKpiSection from './ManhourKpiSection';
import type { ManhourKpiCard } from '@/hooks/viewmodels/useManhourViewModel';

// jsdom의 rAF 시각이 performance.now와 달라 카운트업 중간값이 어긋남 — '움직임 줄이기'로 즉시 값(애니메이션 자체는 useCountUp.test가 검증)
vi.mock('@/utils/format', async orig => ({ ...(await orig<typeof import('@/utils/format')>()), prefersReducedMotion: () => true }));

const cards: ManhourKpiCard[] = [
  { id: 'rev', label: '총 매출', value: '12.00억원', num: 1_200_000_000, fmt: n => `${(n / 1e8).toFixed(2)}억원`, accent: 'brand', sub: '프로젝트 3건' },
  { id: 'check', label: '합계 검증', value: '7/15 정상', accent: 'loss', sub: '긴 문구 '.repeat(30) },
];

describe('ManhourKpiSection (2026-12-15)', () => {
  it('숫자 값은 끝에 정확히 그 값으로 닿는다(카운트업), 숫자가 아닌 값은 그대로', async () => {
    render(<ManhourKpiSection cards={cards} />);
    await waitFor(() => expect(document.body.textContent).toContain('12.00억원'), { timeout: 3000 });
    expect(screen.getByText('7/15 정상')).toBeTruthy();
  });

  it('보조 문구는 2줄로 제한되고 전체는 마우스오버(title)로 본다', () => {
    const { container } = render(<ManhourKpiSection cards={cards} />);
    const long = [...container.querySelectorAll('[title]')].find(e => (e.getAttribute('title') ?? '').startsWith('긴 문구')) as HTMLElement;
    expect(long).toBeTruthy();
    expect(long.className).toMatch(/subClamp/);
    expect(long.style.getPropertyValue('--sub-lines')).toBe('2');
  });
});
