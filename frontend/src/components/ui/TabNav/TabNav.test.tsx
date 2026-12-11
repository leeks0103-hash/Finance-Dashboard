import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import TabNav from './TabNav';

describe('TabNav', () => {
  it('hiddenTabs에 든 탭은 그리지 않는다', () => {
    const { unmount } = render(<TabNav active="performance" onChange={() => {}} hiddenTabs={['kpi']} />);
    expect(screen.queryByRole('tab', { name: 'KPI/경영현황' })).toBeNull();
    expect(screen.getByRole('tab', { name: '경영실적/재무데이터' })).toBeTruthy();
    unmount();
    render(<TabNav active="performance" onChange={() => {}} />);
    expect(screen.getByRole('tab', { name: 'KPI/경영현황' })).toBeTruthy();   // 기본은 전부 보임
  });

  it('맨아워 탭은 프로토타입이라 내비게이션에서 내려 둠(2026-12-11 주석 처리)', () => {
    render(<TabNav active="performance" onChange={() => {}} />);
    expect(screen.queryByRole('tab', { name: '맨아워' })).toBeNull();
  });
});
