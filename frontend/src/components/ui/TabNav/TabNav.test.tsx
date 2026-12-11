import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import TabNav from './TabNav';

describe('TabNav', () => {
  it('hiddenTabs에 든 탭은 그리지 않는다(맨아워는 관리자만, 2026-12-11)', () => {
    const { unmount } = render(<TabNav active="performance" onChange={() => {}} hiddenTabs={['manhour']} />);
    expect(screen.queryByRole('tab', { name: '맨아워' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'KPI/경영현황' })).toBeTruthy();
    unmount();
    render(<TabNav active="performance" onChange={() => {}} />);
    expect(screen.getByRole('tab', { name: '맨아워' })).toBeTruthy();   // 기본은 전부 보임
  });
});
