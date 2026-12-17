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

  it('방식별 화면 설명은 선택과 상관없이 둘 다 보이고, 지금 고른 방식만 강조(aria-current)된다', () => {
    render(<AdminGraphicSection />);
    const list = within(screen.getByRole('list', { name: '원가분석(파트별 추정 매출/원가) 방식별 화면' }));
    const items = list.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain('매출 막대와');           // 막대 설명
    expect(items[1].textContent).toContain('사이 굵은 선이 이익');    // 덤벨 설명
    expect(items[0].getAttribute('aria-current')).toBe('true');
    expect(items[1].getAttribute('aria-current')).toBeNull();
    fireEvent.click(group('원가분석 보기 방식').getByRole('button', { name: '덤벨' }));
    expect(items[0].getAttribute('aria-current')).toBeNull();
    expect(items[1].getAttribute('aria-current')).toBe('true');
  });

  it('카드마다 적용 위치(어느 카드인지)를 밝힌다', () => {
    render(<AdminGraphicSection />);
    expect(screen.getByText('경영실적 탭 > 진도율(월별 실적 추이) 카드')).toBeInTheDocument();
    expect(screen.getByText('경영실적 탭 > 원가분석 카드')).toBeInTheDocument();
    expect(screen.getByText('경영실적 탭 > 파트별 매출 실적 진행 현황 카드')).toBeInTheDocument();
  });

  it('세 설정은 서로 독립 — 하나를 바꿔도 다른 둘은 그대로', () => {
    render(<AdminGraphicSection />);
    fireEvent.click(group('원가분석 보기 방식').getByRole('button', { name: '덤벨' }));
    const s = useUiStore.getState();
    expect([s.costView, s.achieveView, s.costRateView]).toEqual(['dumbbell', 'bars', 'floating']);
  });
});
