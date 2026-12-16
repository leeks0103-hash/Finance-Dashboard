import type { Plugin } from 'chart.js';
import { getDatalabelAlpha } from '@/utils/datalabelFade';

/**
 * 진도율(월별 실적 추이)의 원가율을 막대 위 "(54.8%)" 대신 **차트 위쪽 띠의 꺾은선**으로 그린다(2026-11-11, 대표님 요청 + 시안 3번).
 *
 * 왜: 막대 위에 따로 뜬 %가 어느 막대 값인지 흐릿했고, 막대 안·아래에 넣는 방식은 값이 비슷하거나 막대가 작으면 수치 자리가 애매했음.
 * 띠는 막대 크기와 무관한 자기 자리라 어떤 값에서도 겹치지 않고, 오르내림(추이)도 보임.
 *
 * 2026-12-16: 띠가 차트 범위(chartArea) 밖(위쪽 여백)에 있던 것을 **차트 안(그래프 영역 맨 위쪽)**으로 옮김.
 * 막대·막대 수치와 겹치지 않게 y축 범위를 위로 늘려(`rateScaleHooks.afterDataLimits`) 위쪽 BAND_H(px)를 띠 자리로 비우고(아래 "띠 자리 계산" 참고),
 * 그 구간의 억 눈금·눈금선은 뺌(`afterBuildTicks`) — % 값이 억 눈금과 섞이지 않게. 레이아웃 여백(padding.top)은 안 늘림.
 * 왼쪽 눈금 칸의 "원가율" 글자는 뺌(2026-12-16 요청 — 제목 옆 "% 원가율 = 원가 ÷ 매출" 안내가 있음).
 *
 * ⚠️ 되돌리기: PerformanceChartSection.tsx의 `COST_RATE_STYLE`을 'floating'으로 — 예전 costRatePlugin 방식이 그대로 나옴(이 파일은 안 쓰임).
 * 이 플러그인은 데이터셋을 건드리지 않고 그래프 영역 위쪽에 직접 그린다 — 막대 클릭·범례·확대 모달 표에 영향 없음.
 */

/* ── 띠 자리 계산(2026-12-16: "원가율 구간이 막대그래프 + 수치에 안 닿게") ────────────────────────────
 * 띠는 그래프 영역 맨 위쪽 BAND_H(px)이고, y축 범위를 키워 **가장 높은 막대 + 그 위 수치 글자(LABEL_PAD) + 여유(SAFETY)** 가 항상 띠 아래에 오게 함.
 * 차트 높이에 비례하는 고정 %가 아니라 px로 계산 — 작은 카드·확대 모달 어디서나 같은 간격. 축 범위는 레이아웃 전(afterDataLimits)에 정해야 해서
 * 그래프 영역 높이는 `차트 높이 − 위·아래 여백 − 아래 x축 높이(X_AXIS_H)`로 어림하고(오차는 SAFETY가 흡수),
 * 그려질 때(플러그인)는 실제 픽셀로 한 번 더 확인해 띠가 막대 수치에 닿을 만큼 좁아지면 띠를 줄이거나(최소 MIN_BAND_H) 그리지 않음 — 겹치느니 안 그림 */
export const BAND_H = 56;        // 띠 높이(px) — 꺾은선·수치 글씨가 들어감
export const LABEL_PAD = 26;     // 막대 위 수치 글자가 차지하는 높이(px, 글자 13px + 막대와의 간격)
const SAFETY = 10;               // 그래프 영역 높이 어림 오차·막대 수치와 띠 사이 여유(px)
const X_AXIS_H = 34;             // 아래 x축(월 글자) 높이 어림(px)
const MIN_PLOT_H = 120;
export const MIN_BAND_H = 24;    // 이보다 좁아지면 띠를 안 그림
/** 띠 안 꺾은선 구간의 위·아래 안쪽 여백(px) — 위는 점 위 수치 글씨 자리 */
const BAND_PAD_TOP = 22;
const BAND_PAD_BOTTOM = 8;
/** rateY 기본 구간(px) — 테스트·단독 호출용. 플러그인은 그래프 영역 기준으로 직접 계산해 넘김 */
const BAND_TOP = 26;
const BAND_BOTTOM = 46;
/** 띠의 최소 세로 폭(%p) — 값이 거의 같을 때 작은 차이가 요동처럼 과장되지 않게(예: 55.0~55.7%는 일자선 그대로) */
const MIN_SPAN = 8;
const FONT_FAMILY = "'Pretendard', 'Malgun Gothic', 'Apple SD Gothic Neo', sans-serif";
const FUTURE_ALPHA = 0.45;

/** 축 훅·플러그인이 같이 쓰는 최소한의 차트 모양 */
export interface RateChartLike {
  height: number;
  options?: { layout?: { padding?: number | { top?: number; bottom?: number } } };
  data: { datasets: { data: unknown[]; hidden?: boolean }[] };
  isDatasetVisible?: (i: number) => boolean;
}

/** 보이는 막대의 최댓값(차트에 그려지는 값 — 축 최댓값 아님). 없으면 null */
export const chartDataMax = (chart: RateChartLike): number | null => {
  let max: number | null = null;
  chart.data.datasets.forEach((ds, i) => {
    if (ds.hidden || (chart.isDatasetVisible && !chart.isDatasetVisible(i))) return;
    for (const v of ds.data) {
      if (typeof v === 'number' && Number.isFinite(v) && (max == null || v > max)) max = v;
    }
  });
  return max;
};

/** 그래프 영역 높이 어림(px) — 축 범위를 정하는 시점엔 레이아웃 전이라 실제값을 모름 */
export const plotHeightEstimate = (chart: RateChartLike): number => {
  const pad = chart.options?.layout?.padding;
  const top = typeof pad === 'number' ? pad : (pad?.top ?? 0);
  const bottom = typeof pad === 'number' ? pad : (pad?.bottom ?? 0);
  return Math.max(MIN_PLOT_H, chart.height - top - bottom - X_AXIS_H);
};

/** y(값) 축 훅 — 값 축 범위를 위로 늘려 띠 자리를 비우고, 그 구간의 억 눈금·눈금선은 뺌(% 값이 억 눈금과 섞이지 않게).
 *  Chart.js 스케일 옵션(scales.y)에 펼쳐 넣는다(afterDataLimits: 눈금 계산 전에 max 확장, afterBuildTicks: 눈금 정리).
 *  기본 grace(15%)는 이 계산이 대신함 — 막대 수치 자리까지 px로 직접 잡으므로 */
export const rateScaleHooks = {
  afterDataLimits(scale: { min: number; max: number; chart: unknown }) {
    const chart = scale.chart as RateChartLike;
    const dm = chartDataMax(chart);
    if (dm == null || dm <= scale.min) return;
    const h = plotHeightEstimate(chart);
    const usable = Math.max(h - (BAND_H + LABEL_PAD + SAFETY), h * 0.3);   // 막대(와 그 수치)에 돌아가는 높이
    scale.max = scale.min + ((dm - scale.min) * h) / usable;
  },
  afterBuildTicks(scale: { min: number; max: number; chart: unknown; ticks: { value: number }[] }) {
    const h = plotHeightEstimate(scale.chart as RateChartLike);
    const cut = scale.max - ((BAND_H + 4) / h) * (scale.max - scale.min);
    scale.ticks = scale.ticks.filter(t => t.value <= cut + 1e-9);
  },
};

/** 월별 원가율(%, 소수 첫째 자리) — 원가 ÷ 매출. 매출이나 원가가 0 이하라 못 구하면 null(선이 끊기고 "–"로 표시).
 *  기존 막대 위 원가율(costRatePlugin)과 같은 값(차트에 보이는 억 단위 매출·원가로 계산)이라 방식을 바꿔도 숫자가 같음 */
export const monthlyCostRates = (revenues: number[], costs: number[]): (number | null)[] =>
  revenues.map((rev, i) => {
    const cost = costs[i];
    return rev > 0 && cost > 0 ? Math.round((cost / rev) * 1000) / 10 : null;
  });

export interface RateBand { lo: number; span: number }

/** 띠가 보여 줄 값 범위 — 실제 최소~최대에 맞추되 최소 MIN_SPAN(%p). 값이 하나도 없으면 null */
export const rateBand = (rates: (number | null)[]): RateBand | null => {
  const vals = rates.filter((v): v is number => v != null);
  if (vals.length === 0) return null;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = Math.max(max - min, MIN_SPAN);
  return { lo: (min + max) / 2 - span / 2, span };
};

/** 값 → 캔버스 y(px). 값이 클수록 위 */
export const rateY = (v: number, band: RateBand, top = BAND_TOP, bottom = BAND_BOTTOM): number =>
  bottom - ((v - band.lo) / band.span) * (bottom - top);

export interface CostRateLineOpts {
  show:       boolean;
  /** 월별 원가율(%) — 못 구한 달은 null */
  rates:      (number | null)[];
  /** 예정(기준월 이후) 월 — 점선·연한 색 */
  future:     boolean[];
  color:      string;
  /** 원가가 매출을 넘는 달(100% 초과) 색 */
  lossColor:  string;
  /** 캡션·"–" 표시 색 */
  mutedColor: string;
  /** 점 안쪽 색(카드 배경색) */
  pointFill:  string;
  fontPx?:    number;
  spacing?:   string;
}

export const costRateLinePlugin: Plugin<'bar'> = {
  id: 'costRateLine',
  afterDatasetsDraw(chart) {
    const o = (chart.options.plugins as { costRateLine?: CostRateLineOpts } | undefined)?.costRateLine;
    if (!o?.show) return;
    const band = rateBand(o.rates);
    const xScale = chart.scales.x;
    if (!band || !xScale) return;

    const { ctx } = chart;
    const base = getDatalabelAlpha();   // "그래프 수치" 토글 페이드 — 수치 라벨과 같이 켜지고 꺼짐
    const xs = o.rates.map((_, i) => xScale.getPixelForValue(i));
    // 띠 = 그래프 영역(chartArea) 맨 위쪽 BAND_H(px). 실제 픽셀로 한 번 더 확인 — 가장 높은 막대의 수치 글자 위까지만 쓰고, 좁으면 줄이고, 너무 좁으면 안 그림
    const area = chart.chartArea;
    let bandH = area ? BAND_H : 0;
    const yScale = chart.scales.y;
    const dm = chartDataMax(chart as unknown as RateChartLike);
    if (area && yScale && dm != null) {
      bandH = Math.min(bandH, yScale.getPixelForValue(dm) - LABEL_PAD - 4 - area.top);
    }
    if (area && bandH < MIN_BAND_H) return;
    const lineTop = area ? area.top + BAND_PAD_TOP : BAND_TOP;
    const lineBottom = area ? Math.max(lineTop + 4, area.top + bandH - BAND_PAD_BOTTOM) : BAND_BOTTOM;
    const ys = o.rates.map(v => (v == null ? null : rateY(v, band, lineTop, lineBottom)));
    const isFuture = (i: number) => Boolean(o.future[i]);
    const isLoss = (v: number) => v > 100;
    const bandMid = area ? area.top + bandH / 2 : (BAND_TOP + BAND_BOTTOM) / 2;

    ctx.save();
    ctx.textBaseline = 'middle';

    // 띠 바탕 — 그래프 영역 위쪽을 연한 청록으로 칠하고 아래를 얇은 선으로 닫아 막대 구간과 구분(2026-12-16: 차트 범위 안으로).
    // 이 구간의 억 눈금·눈금선은 rateScaleHooks가 뺐으므로 % 값이 억 눈금과 섞이지 않음
    if (area) {
      ctx.globalAlpha = base * 0.08;
      ctx.fillStyle = o.color;
      ctx.fillRect(area.left, area.top, area.right - area.left, bandH);
      ctx.globalAlpha = base * 0.35;
      ctx.strokeStyle = o.color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(area.left, Math.round(area.top + bandH) - 0.5);
      ctx.lineTo(area.right, Math.round(area.top + bandH) - 0.5);
      ctx.stroke();
    }

    ctx.globalAlpha = base;

    // 선 — 예정월로 가는 구간은 점선·연하게. 못 구한 달(null)에서는 끊김
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = o.color;
    for (let i = 1; i < xs.length; i++) {
      const y0 = ys[i - 1];
      const y1 = ys[i];
      if (y0 == null || y1 == null) continue;
      ctx.globalAlpha = base * (isFuture(i) ? FUTURE_ALPHA : 1);
      ctx.setLineDash(isFuture(i) ? [5, 4] : []);
      ctx.beginPath();
      ctx.moveTo(xs[i - 1], y0);
      ctx.lineTo(xs[i], y1);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 점 + 수치 + 못 구한 달 표시
    ctx.font = `bold ${o.fontPx ?? 11}px ${FONT_FAMILY}`;
    if (o.spacing) (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = o.spacing;
    ctx.textAlign = 'center';
    o.rates.forEach((v, i) => {
      ctx.globalAlpha = base * (isFuture(i) ? FUTURE_ALPHA : 1);
      const y = ys[i];
      if (v == null || y == null) {
        ctx.fillStyle = o.mutedColor;
        ctx.fillText('–', xs[i], bandMid);   // 매출이 없어 원가율을 못 구한 달
        return;
      }
      const c = isLoss(v) ? o.lossColor : o.color;
      ctx.beginPath();
      ctx.arc(xs[i], y, 4, 0, Math.PI * 2);
      ctx.fillStyle = o.pointFill;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = c;
      ctx.stroke();
      ctx.fillStyle = c;
      ctx.fillText(`${v.toFixed(1)}%`, xs[i], y - 12);
    });
    ctx.restore();
  },
};
