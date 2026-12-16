import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useUiStore } from '@/store';
import AdminGraphicSection from './AdminGraphicSection';

describe('AdminGraphicSection — 진도율 원가율 표시 방식 고르기', () => {
  beforeEach(() => useUiStore.getState().setCostRateView('floating'));

  it('기본은 막대 위 수치, 꺾은선을 누르면 저장값이 line으로 바뀐다', () => {
    render(<AdminGraphicSection />);
    expect(screen.getByRole('button', { name: '막대 위 수치' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '꺾은선' }));
    expect(useUiStore.getState().costRateView).toBe('line');
    expect(screen.getByRole('button', { name: '꺾은선' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '막대 위 수치' }));
    expect(useUiStore.getState().costRateView).toBe('floating');
  });
});
