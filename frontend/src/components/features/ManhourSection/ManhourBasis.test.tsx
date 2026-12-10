import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useUiStore } from '@/store';
import ManhourBasis from './ManhourBasis';
import type { ManhourProjectRow } from '@/types/manhour.types';

const row = {
  rev: 600_000, profit: 90_000, share_diff: false,
  basis: {
    total_revenue: 6_000_000, total_profit: 900_000, profit_rate: 15, pct: 10, pct_sum: 100, mm: 4, mm_sum: 40, share: 10,
    rev_sum: 6_000_000, rev_ok: true,
    perf_progress: '착수', perf_rows: 2, perf_year: 2026, perf_month: 9, perf_name: '프로젝트A',
    manhour_file: 'm.pptx', manhour_stage: '완료', manhour_other_files: 0,
  },
} as unknown as ManhourProjectRow;

describe('ManhourBasis — W 단축키(표 금액 원 단위)', () => {
  beforeEach(() => useUiStore.setState({ showRawValues: false }));

  it('기본은 억/만 축약', () => {
    render(<ManhourBasis row={row} />);
    expect(screen.getByText(/× 10% = 60만원/)).toBeTruthy();
    expect(screen.getByText(/90만원 × 10% = 9만원/)).toBeTruthy();   // 담당 경상손익: 총 90만원 × 10% = 9만원
  });

  it('원 단위가 켜지면 실제 값으로 풀어 보여 준다', () => {
    useUiStore.setState({ showRawValues: true });
    render(<ManhourBasis row={row} />);
    expect(screen.getByText(/6,000,000원 × 10% = 600,000원/)).toBeTruthy();
    expect(screen.getByText(/900,000원 × 10% = 90,000원/)).toBeTruthy();
  });
});

describe('ManhourBasis — 실적 출처·경상손익·손익률', () => {
  beforeEach(() => useUiStore.setState({ showRawValues: false }));

  it('실적현황 N년 M월·매출행 수·진행을 출처로 보여 준다(재무 출처·직접원가는 없음)', () => {
    render(<ManhourBasis row={row} />);
    expect(screen.getByText(/실적현황 2026년 9월 · 프로젝트코드 매칭 · 매출행 2건 합/)).toBeTruthy();
    expect(screen.getByText('착수')).toBeTruthy();
    expect(screen.queryByText('재무 출처')).toBeNull();
    expect(screen.queryByText('담당 직접원가')).toBeNull();
    expect(screen.getByText('손익률')).toBeTruthy();
    expect(screen.getByText(/경상손익 ÷ 매출 = 15%/)).toBeTruthy();
  });

  it('배분 가정(참여비율대로 배분)을 밝힌다', () => {
    render(<ManhourBasis row={row} />);
    expect(screen.getByText(/인건비·공통원가·관리비도 같은 비율로 배분하는 가정/)).toBeTruthy();
  });

  it('실적에 없으면(매출행 0건) "실적 없음" 안내', () => {
    const none = { ...row, rev: null, profit: null, basis: { ...row.basis, total_revenue: null, total_profit: null, profit_rate: null, perf_rows: 0, perf_progress: '', perf_year: null, perf_month: null, perf_name: '' } } as unknown as ManhourProjectRow;
    render(<ManhourBasis row={none} />);
    expect(screen.getByText(/실적 없음 — 실적현황에서 이 프로젝트코드를 찾지 못해/)).toBeTruthy();
    expect(screen.getByText(/경상손익 ÷ 매출 = -/)).toBeTruthy();   // 손익률 null → 하이픈
  });

  it('경상손익이 음수여도 부호를 지켜 보여 준다', () => {
    const loss = { ...row, profit: -90_000, basis: { ...row.basis, total_profit: -900_000, profit_rate: -15 } } as unknown as ManhourProjectRow;
    useUiStore.setState({ showRawValues: true });
    render(<ManhourBasis row={loss} />);
    expect(screen.getByText(/-900,000원 × 10% = -90,000원/)).toBeTruthy();
    expect(screen.getByText(/경상손익 ÷ 매출 = -15%/)).toBeTruthy();
  });
});

describe('ManhourBasis — 서버가 정한 사유·프로젝트명 대조·실적 합산 안내', () => {
  beforeEach(() => useUiStore.setState({ showRawValues: false }));
  const withBasis = (over: object, status = 'ok') => ({
    ...row, status, basis: { ...row.basis, status, status_label: '라벨', issue: '', pct_ok: true, ppt_name: 'PPT 이름', name_sim: 0.9, name_hint: false, ...over },
  }) as unknown as ManhourProjectRow;

  it('정상 프로젝트는 확인 필요 줄이 없고, 이름이 비슷하다고 알린다', () => {
    render(<ManhourBasis row={withBasis({ perf_rows: 1 })} />);
    expect(screen.queryByText('확인 필요')).toBeNull();
    expect(screen.getByText(/비슷함 · 유사도 0\.9/)).toBeTruthy();
    expect(screen.queryByText(/실적 매출행 \d+건을 합친 값/)).toBeNull();
  });

  it('프로젝트명 불일치는 서버 사유와 두 이름·유사도를 보여 준다', () => {
    render(<ManhourBasis row={withBasis({ perf_rows: 1, status_label: '프로젝트명 불일치', issue: '프로젝트코드 오타인지 확인하세요', name_sim: 0.08, name_hint: true, ppt_name: 'PPT 쪽 이름', perf_name: '실적 쪽 이름' }, 'name_mismatch')} />);
    expect(screen.getByText('확인 필요')).toBeTruthy();
    expect(screen.getByText('프로젝트코드 오타인지 확인하세요')).toBeTruthy();
    expect(screen.getByText('PPT 쪽 이름')).toBeTruthy();
    expect(screen.getByText(/거의 다름 · 유사도 0\.08/)).toBeTruthy();
  });

  it('이름이 많이 달라도 상태가 정상이면 참고로만 알린다', () => {
    render(<ManhourBasis row={withBasis({ perf_rows: 1, name_sim: 0.22, name_hint: true })} />);
    expect(screen.getByText(/많이 다름 · 유사도 0\.22/)).toBeTruthy();
    expect(screen.getByText(/이름 표기만 다를 수 있습니다/)).toBeTruthy();
    expect(screen.queryByText('확인 필요')).toBeNull();
  });

  it('같은 코드의 실적 매출행을 합쳤으면(2건 이상) 알린다', () => {
    render(<ManhourBasis row={withBasis({ perf_rows: 3 })} />);
    expect(screen.getByText('같은 프로젝트코드의 실적 매출행 3건을 합친 값')).toBeTruthy();
  });

  it('참여비율 합 판정은 서버(pct_ok)를 따른다 — 99.9%도 서버가 정상이라 하면 일치', () => {
    render(<ManhourBasis row={withBasis({ perf_rows: 1, pct_sum: 99.9, pct_ok: true })} />);
    expect(screen.getByText('100% 일치')).toBeTruthy();
  });

  it('이름 비교가 불가(실적 이름 없음·시험 데이터)면 프로젝트명 대조 줄을 그리지 않는다', () => {
    render(<ManhourBasis row={withBasis({ perf_rows: 1, name_sim: null })} />);
    expect(screen.queryByText('프로젝트명 대조')).toBeNull();
  });
});
