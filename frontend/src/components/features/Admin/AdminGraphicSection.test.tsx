import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { useUiStore } from '@/store';
import AdminGraphicSection from './AdminGraphicSection';

const group = (name: string) => within(screen.getByRole('group', { name }));

describe('AdminGraphicSection — 실적 탭 차트 보기 방식 고르기', () => {
  beforeEach(() => {
    useUiStore.getState().setCostRateView('floating');
    useUiStore.getState().setCostView('bars');
    useUiStore.getState().setAchieveView('bars');
  });

  it('진도율 원가율: 기본은 막대 위 수치, 꺾은선을 누르면 저장값이 line으로 바뀐다', () => {
    render(<AdminGraphicSection />);
    const g = group('원가율 표시 방식');
    expect(g.getByRole('button', { name: '막대 위 수치' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(g.getByRole('button', { name: '꺾은선' }));
    expect(useUiStore.getState().costRateView).toBe('line');
    fireEvent.click(g.getByRole('button', { name: '막대 위 수치' }));
    expect(useUiStore.getState().costRateView).toBe('floating');
  });

  it('원가분석: 막대 / 덤벨', () => {
    render(<AdminGraphicSection />);
    const g = group('원가분석 보기 방식');
    expect(g.getByRole('button', { name: '막대' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(g.getByRole('button', { name: '덤벨' }));
    expect(useUiStore.getState().costView).toBe('dumbbell');
    expect(g.getByRole('button', { name: '덤벨' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('파트별 매출 실적 진행 현황: 막대 / 장미', () => {
    render(<AdminGraphicSection />);
    const g = group('파트별 매출 실적 진행 현황 보기 방식');
    fireEvent.click(g.getByRole('button', { name: '장미' }));
    expect(useUiStore.getState().achieveView).toBe('rose');
    fireEvent.click(g.getByRole('button', { name: '막대' }));
    expect(useUiStore.getState().achieveView).toBe('bars');
  });

  it('세 설정은 서로 독립 — 하나를 바꿔도 다른 둘은 그대로', () => {
    render(<AdminGraphicSection />);
    fireEvent.click(group('원가분석 보기 방식').getByRole('button', { name: '덤벨' }));
    const s = useUiStore.getState();
    expect([s.costView, s.achieveView, s.costRateView]).toEqual(['dumbbell', 'bars', 'floating']);
  });
});
