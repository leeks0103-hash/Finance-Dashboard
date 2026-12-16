import { describe, it, expect, vi } from 'vitest';
import {
  costRateLinePlugin, monthlyCostRates, rateBand, rateY, rateScaleHooks, chartDataMax, plotHeightEstimate,
  BAND_H, LABEL_PAD, MIN_BAND_H, type CostRateLineOpts, type RateChartLike,
} from './costRateLine';

describe('monthlyCostRates', () => {
  it('원가 ÷ 매출을 소수 첫째 자리로 — 막대 위 원가율(costRatePlugin)과 같은 값', () => {
    expect(monthlyCostRates([18.2, 32.8], [10.3, 19.6])).toEqual([56.6, 59.8]);
  });

  it('매출이나 원가가 0 이하라 못 구하면 null — 선이 끊기고 "–"로 표시', () => {
    expect(monthlyCostRates([0, 10, 10, -1], [5, 0, 4, 3])).toEqual([null, null, 40, null]);
  });

  it('원가가 매출을 넘으면 100% 초과로 그대로(적자 달)', () => {
    expect(monthlyCostRates([36, 40], [37.8, 20])).toEqual([105, 50]);
  });
});

describe('rateBand — 띠의 세로 범위', () => {
  it('실제 최소~최대에 맞춤', () => {
    const b = rateBand([40, 85, null])!;
    expect(b.span).toBe(45);
    expect(b.lo).toBe(40);
  });

  it('값이 거의 같아도 최소 8%p 폭을 유지 — 작은 차이가 요동처럼 과장되지 않음', () => {
    const b = rateBand([55.0, 55.7, 55.3])!;
    expect(b.span).toBe(8);
    // 55.0~55.7이 띠(26~46px)의 가운데 근처에 모여 거의 일자선
    const ys = [55.0, 55.7].map(v => rateY(v, b));
    expect(Math.abs(ys[0] - ys[1])).toBeLessThan(2);
    expect(ys[0]).toBeGreaterThan(30);
    expect(ys[0]).toBeLessThan(42);
  });

  it('값이 하나도 없으면 null', () => {
    expect(rateBand([null, null])).toBeNull();
    expect(rateBand([])).toBeNull();
  });

  it('값이 클수록 위(작은 y)', () => {
    const b = rateBand([50, 60])!;
    expect(rateY(60, b)).toBeLessThan(rateY(50, b));
  });
});

describe('costRateLinePlugin', () => {
  const makeChart = (opts: Partial<CostRateLineOpts> | undefined, chartArea?: { left: number; right: number; top: number; bottom: number },
    y?: { dataMax: number; pixelOfMax: number }) => {
    const calls = { fillText: [] as string[], stroke: 0, arc: 0, rect: 0 };
    const ctx = {
      save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), fill: vi.fn(), setLineDash: vi.fn(),
      fillRect: vi.fn(() => { calls.rect += 1; }),
      stroke: vi.fn(() => { calls.stroke += 1; }),
      arc: vi.fn(() => { calls.arc += 1; }),
      fillText: vi.fn((t: string) => { calls.fillText.push(t); }),
      globalAlpha: 1, font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, textAlign: '', textBaseline: '', lineJoin: '',
    };
    const chart = {
      ctx,
      options: { plugins: opts ? { costRateLine: { show: true, rates: [], future: [], color: '#0a0', lossColor: '#f00', mutedColor: '#888', pointFill: '#fff', ...opts } } : {} },
      scales: { x: { getPixelForValue: (i: number) => 50 + i * 70 }, ...(y ? { y: { getPixelForValue: () => y.pixelOfMax } } : {}) },
      data: { datasets: y ? [{ data: [y.dataMax] }] : [] },
      height: 400,
      chartArea,
    };
    return { chart, calls };
  };
  const run = (chart: unknown) => (costRateLinePlugin.afterDatasetsDraw as unknown as (c: unknown) => void)(chart);

  it('show가 false이거나 옵션이 없으면 아무것도 안 그림(= COST_RATE_STYLE이 floating일 때)', () => {
    const off = makeChart({ show: false, rates: [55, 56] });
    run(off.chart);
    expect(off.calls.fillText).toEqual([]);
    const none = makeChart(undefined);
    run(none.chart);
    expect(none.calls.fillText).toEqual([]);
  });

  it('월별 수치를 그리고(왼쪽 "원가율" 캡션은 없음), 점은 값이 있는 달마다 하나, 선은 이어진 구간마다 하나', () => {
    const { chart, calls } = makeChart({ rates: [56.6, 56.3, 57.4], future: [false, false, false] });
    run(chart);
    expect(calls.fillText).toEqual(['56.6%', '56.3%', '57.4%']);
    expect(calls.arc).toBe(3);
    expect(calls.stroke).toBe(2 + 3);   // 선 2구간 + 점 테두리 3
  });

  it('값이 없는 달은 "–"로 표시하고 그 달을 지나는 선은 끊김(점도 없음)', () => {
    const { chart, calls } = makeChart({ rates: [null, 62.0, 58.5], future: [false, false, false] });
    run(chart);
    expect(calls.fillText).toContain('–');
    expect(calls.arc).toBe(2);
    expect(calls.stroke).toBe(1 + 2);   // 선 1구간(2~3월) + 점 테두리 2 — 1월과 이어지는 구간 없음
  });

  it('띠는 그래프 영역(chartArea) 안 맨 위쪽 BAND_H — 바탕을 칠하고 아래를 선으로 닫음(chartArea가 있을 때만)', () => {
    const area = { left: 40, right: 900, top: 60, bottom: 300 };
    const { chart, calls } = makeChart({ rates: [56.6, 56.3], future: [false, false] }, area);
    run(chart);
    expect(calls.rect).toBe(1);
    expect(chart.ctx.fillRect).toHaveBeenCalledWith(40, 60, 860, BAND_H);   // 위쪽 여백(area.top 위)이 아니라 area.top부터
    expect(calls.stroke).toBe(1 + 1 + 2);   // 띠 아래 선 1 + 꺾은선 1구간 + 점 테두리 2
    const none = makeChart({ rates: [56.6, 56.3], future: [false, false] });
    run(none.chart);
    expect(none.calls.rect).toBe(0);
  });

  it('꺾은선 점은 모두 띠 안(area.top ~ area.top+띠 높이)에 찍히고 수치 글자도 띠 위로 안 나감', () => {
    const area = { left: 40, right: 900, top: 60, bottom: 300 };
    const { chart, chart: { ctx } } = makeChart({ rates: [40, 90, 65], future: [false, false, false] }, area);
    const ys: number[] = [];
    const textYs: number[] = [];
    (ctx as unknown as { arc: unknown }).arc = vi.fn((_x: number, y: number) => { ys.push(y); });
    (ctx as unknown as { fillText: unknown }).fillText = vi.fn((_t: string, _x: number, y: number) => { textYs.push(y); });
    run(chart);
    expect(ys).toHaveLength(3);
    for (const y of ys) {
      expect(y).toBeGreaterThanOrEqual(60 + 16);        // 점 위 수치 글자 자리
      expect(y).toBeLessThanOrEqual(60 + BAND_H);
    }
    for (const y of textYs) expect(y).toBeGreaterThanOrEqual(60);
  });

  it('가장 높은 막대의 수치 글자까지 닿을 만큼 좁아지면 띠를 줄이고, 너무 좁으면 그리지 않음(겹치지 않음)', () => {
    const area = { left: 40, right: 900, top: 60, bottom: 300 };
    // 막대 꼭대기 y=150 → 수치 글자 위쪽은 150 − LABEL_PAD − 4 = 120 → 띠는 60~120 → BAND_H(56)에 들어감
    const roomy = makeChart({ rates: [56.6, 56.3], future: [false, false] }, area, { dataMax: 30, pixelOfMax: 150 });
    run(roomy.chart);
    expect(roomy.chart.ctx.fillRect).toHaveBeenCalledWith(40, 60, 860, BAND_H);
    // 막대 꼭대기 y=110 → 120−… = 110 − 26 − 4 − 60 = 20 < MIN_BAND_H → 안 그림
    const tight = makeChart({ rates: [56.6, 56.3], future: [false, false] }, area, { dataMax: 30, pixelOfMax: 110 });
    run(tight.chart);
    expect(tight.calls.rect).toBe(0);
    expect(tight.calls.fillText).toEqual([]);
    // 막대 꼭대기 y=130 → 130 − 30 − 60 = 40 → 띠 높이 40(줄어듦)
    const mid = makeChart({ rates: [56.6, 56.3], future: [false, false] }, area, { dataMax: 30, pixelOfMax: 130 });
    run(mid.chart);
    expect(mid.chart.ctx.fillRect).toHaveBeenCalledWith(40, 60, 860, 40);
    expect(40).toBeGreaterThanOrEqual(MIN_BAND_H);
  });
});

describe('rateScaleHooks — 띠 자리를 y축 범위 위쪽에 비움(막대·수치와 안 닿게)', () => {
  const chartOf = (height: number, datasets: { data: unknown[]; hidden?: boolean }[], pad = { top: 6, bottom: 4 }): RateChartLike =>
    ({ height, options: { layout: { padding: pad } }, data: { datasets } });

  it('chartDataMax: 보이는 막대의 최댓값만(숨긴 데이터셋·null·NaN 제외)', () => {
    const c = chartOf(400, [{ data: [10, 30, null] }, { data: [8, 99], hidden: true }, { data: [Number.NaN, 20] }]);
    expect(chartDataMax(c)).toBe(30);
    expect(chartDataMax(chartOf(400, []))).toBeNull();
  });

  it('afterDataLimits: 가장 높은 막대 위에 띠 + 수치 글자 자리가 항상 남도록 max를 키움 — 차트 높이가 달라도 같은 px 간격', () => {
    for (const height of [300, 400, 520, 800]) {
      const chart = chartOf(height, [{ data: [10, 30] }, { data: [8, 20] }]);
      const scale = { min: 0, max: 34.5, chart };
      rateScaleHooks.afterDataLimits(scale);
      const h = plotHeightEstimate(chart);
      const freeAboveMax = ((scale.max - 30) / (scale.max - scale.min)) * h;   // 가장 높은 막대 위 남는 높이(px)
      expect(freeAboveMax).toBeGreaterThanOrEqual(BAND_H + LABEL_PAD);
    }
  });

  it('afterDataLimits: 데이터가 없거나 전부 0 이하면 건드리지 않음', () => {
    const scale = { min: 0, max: 5, chart: chartOf(400, [{ data: [] }]) };
    rateScaleHooks.afterDataLimits(scale);
    expect(scale.max).toBe(5);
    const zero = { min: 0, max: 5, chart: chartOf(400, [{ data: [0, 0] }]) };
    rateScaleHooks.afterDataLimits(zero);
    expect(zero.max).toBe(5);
  });

  it('afterBuildTicks: 띠 구간의 눈금은 빼서 억 눈금이 % 값과 섞이지 않게', () => {
    const chart = chartOf(400, [{ data: [30] }]);
    const scale = { min: 0, max: 60, chart, ticks: [0, 10, 20, 30, 40, 50, 60].map(value => ({ value })) };
    rateScaleHooks.afterBuildTicks(scale);
    const h = plotHeightEstimate(chart);
    const cut = 60 - ((BAND_H + 4) / h) * 60;
    expect(scale.ticks.every(t => t.value <= cut)).toBe(true);
    expect(scale.ticks.map(t => t.value)).toContain(0);
    expect(scale.ticks.map(t => t.value)).not.toContain(60);
  });
});
