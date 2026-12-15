import { useMemo, useState } from 'react';
import type { ChartOptions } from 'chart.js';
import { useManhourOptions, useManhourPersonPage, useManhourSummary } from '@/hooks/useManhourData';
import { useDebouncedSearch } from '@/hooks/useDebouncedSearch';
import { useServerSort } from '@/hooks/useServerSort';
import { useChartPalette } from '@/hooks/useChartPalette';
import { useTheme } from '@/hooks/useTheme';
import { useReactPagination } from '@/lib/pagination';
import { useManhourStore } from '@/store/manhour.store';
import { useUiStore } from '@/store';
import { makeBarOptions } from '@/utils/chartOptions';
import { isAllSelected } from '@/utils/array';
import { getChartTheme } from '@/utils/chartColors';
import { formatBillion, formatHeadcount, wonTitle } from '@/utils/format';
import { buildServerPagination } from './serverTableProps';
import type { KpiAccent } from '@/types/finance.types';
import type { ManhourChartRow, ManhourFilter, ManhourKpis, ManhourLevel, ManhourSummary } from '@/types/manhour.types';

// 금액은 기존 방식 그대로 — 억/만/원 단계 표시(formatBillion, 소수 둘째 자리 버림) + 마우스오버로 정확한 원 단위(wonTitle)
const money = (v: number | null | undefined) => (v == null ? '-' : formatBillion(v));
const exactWon = (v: number | null | undefined) => (v == null ? undefined : (wonTitle(v) ?? '0원'));
const mmText = (v: number | null | undefined) => (v == null ? '-' : `${formatHeadcount(v)} M/M`);
const pct1 = (v: number | null | undefined) => (v == null ? '-' : `${(Math.round(v * 10) / 10).toFixed(1)}%`);
/** 원 → 억 숫자(소수 둘째 자리 버림) — 막대 길이용. 표시 문자열은 위 money가 맡음 */
const toEok = (won: number | null | undefined) => (Number.isFinite(Number(won)) ? Math.trunc(Number(won) / 1e6) / 100 : 0);
const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
/** 프로젝트명 표시용 — "[정부 대구테크노파크] ’26년_대경권 … 프로젝트_PM"에서 앞 기관 표기·연도 접두·뒤 파트 접미를 뗌(좁은 막대 라벨에서 앞머리만 보이던 것). 원본은 툴팁에 */
export const shortProjectName = (name: string): string =>
  name.replace(/^\s*\[[^\]]*\]\s*/, '').replace(/^[’'‘]?\d{2}년[_\s]*/, '').replace(/_(PM|SW|AI|전차|미모|신사업|K뉴딜TF)\s*$/, '').trim() || name;

export interface ManhourKpiCard {
  id: string;
  label: string;
  value: string;
  sub: string;
  accent: KpiAccent;
  /** 마우스오버 — 정확한 원 단위 */
  title?: string;
  /** 숫자 값 + 표시 함수 — 있으면 값이 바뀔 때 지금 값에서 새 값으로 부드럽게 이어 감(표시 규칙은 value와 같은 함수) */
  num?: number | null;
  fmt?: (n: number) => string;
}

/** 경상손익 안내 — 화면에 늘 밝힘(2026-12-10). 프로젝트 단위 값을 참여비율대로 나눈 배분값이지 개인의 실제 손익이 아니라서 */
export const profitNote = (perf?: { year: number; month: number } | null): string =>
  `총 매출·경상손익은 실적현황${perf ? ` ${perf.year}년 ${perf.month}월` : ''} 당월 추정 기준 프로젝트 값을 프로젝트코드로 매칭해 가져온 것입니다. ` +
  '경상손익은 프로젝트 경상손익을 참여비율로 배분한 값이며(인건비·공통원가·관리비도 참여비율대로 배분하는 가정), 개인의 실제 손익이 아닙니다. 손익률 = 경상손익 ÷ 매출.';

export const buildKpiCards = (k: ManhourKpis, perf?: { year: number; month: number } | null): ManhourKpiCard[] => {
  const basis = perf ? `실적 ${perf.year}년 ${perf.month}월 당월 추정 기준` : '실적 당월 추정 기준';
  const profitSub = k.profit_rate != null ? `손익률 ${pct1(k.profit_rate)}` : '-';
  const bad = k.bad_projects;
  const meanMm = k.projects ? k.mm / k.projects : 0;
  if (k.mode === 'person') {
    const stage = (k.stage_counts ?? []).map(s => `${s.stage} ${s.count}`).join(' · ');
    const lines = k.lines ?? 0;
    const validLines = k.valid_lines ?? 0;
    const diffNames = (k.share_diff_projects ?? []).map(shortProjectName);
    return [
      { id: 'rev', label: '담당 매출', value: money(k.revenue), num: k.revenue, fmt: money, accent: 'brand', title: exactWon(k.revenue),
        sub: `참여 프로젝트 총매출 ${money(k.participating_total_revenue)} 중 ${pct1(k.rev_of_projects_pct)}` },
      // 직접원가 주석 처리(2026-12-10) — { id: 'dc', label: '담당 직접원가', value: money(k.direct_cost), accent: 'warn', ... sub: 직접원가율 }
      { id: 'profit', label: '담당 경상손익', value: money(k.profit), num: k.profit, fmt: money, accent: 'warn', title: exactWon(k.profit), sub: profitSub },
      { id: 'projects', label: '참여 프로젝트', value: `${k.projects}건`, num: k.projects, fmt: n => `${Math.round(n)}건`, accent: 'purple', sub: stage || '-' },
      { id: 'mm', label: '총 맨아워', value: mmText(k.mm), num: k.mm, fmt: mmText, accent: 'brand', sub: `프로젝트 평균 ${mmText(meanMm)}` },
      { id: 'check', label: '비율 검증', value: `${validLines}/${lines} 정상`, accent: bad.length ? 'loss' : 'brand',
        sub: diffNames.length ? `${diffNames.join(', ')}: 맨아워 비중 상이` : bad.length ? bad.map(b => `${shortProjectName(b.name || b.code)}: ${b.label}`).join(', ') : '모두 일치' },
    ];
  }
  return [
    { id: 'rev', label: '총 매출', value: money(k.revenue), num: k.revenue, fmt: money, accent: 'brand', title: exactWon(k.revenue), sub: `프로젝트 ${k.projects}건 · ${basis}` },
    // 직접원가 주석 처리(2026-12-10) — { id: 'dc', label: '총 직접원가', ... sub: 직접원가율 }
    { id: 'profit', label: '총 경상손익', value: money(k.profit), num: k.profit, fmt: money, accent: 'warn', title: exactWon(k.profit), sub: profitSub },
    { id: 'people', label: '참여 인원', value: `${k.people}명`, num: k.people, fmt: n => `${Math.round(n)}명`, accent: 'purple', title: exactWon(k.rev_per_head),
      sub: k.rev_per_head != null ? `인당 매출 ${money(k.rev_per_head)}` : '-' },
    { id: 'mm', label: '총 맨아워', value: mmText(k.mm), num: k.mm, fmt: mmText, accent: 'brand', sub: `프로젝트 평균 ${mmText(meanMm)}` },
    { id: 'check', label: '합계 검증', value: `${k.valid_projects}/${k.projects} 정상`, accent: bad.length ? 'loss' : 'brand',
      sub: bad.length ? `${bad.length}건 — ${[...new Set(bad.map(b => b.label))].join(', ')}` : '모두 일치' },
  ];
};

const LEVEL_TITLE: Record<ManhourLevel, string> = {
  team: '팀별 매출·경상손익', part: '파트별 매출·경상손익', person: '개인별 매출·경상손익', project: '프로젝트별 매출·경상손익',
};
const LEVEL_HINT: Record<ManhourLevel, string> = {
  team: '막대를 누르면 위 팀 칩이 그 팀으로 바뀌고, 파트별로 내려갑니다',
  part: '막대를 누르면 위 파트 칩이 그 파트 하나로 바뀌고, 개인별로 내려갑니다',
  person: '막대를 누르면 그 담당자가 선택됩니다',
  project: '선택한 담당자가 참여한 프로젝트별 담당 매출·경상손익입니다 — 담당자 선택을 풀면 집계로 돌아갑니다',
};

export interface ManhourCardView {
  person: string;
  team: string;
  part: string;
  projects: number;
  mm: string;
  contribution: string;
  /** 그 사람 몫의 손익률(경상손익 ÷ 매출) — 서버 계산 */
  profitRate: string;
  /** 막대 폭(%) — 모든 카드가 같은 눈금(scale)을 씀. profitW는 경상손익 절대값 기준 폭, profitV는 부호 있는 값(정렬용), profitNeg는 손실(음수) 여부 */
  bars: { key: string; name: string; fullName: string; rev: string; profit: string; revW: number; profitW: number; profitV: number; profitNeg: boolean; revTitle?: string; profitTitle?: string; status: string }[];
}

export const reconText = (r: ManhourSummary['chart']['recon']) => {
  if (r.ok === null) {
    return { state: 'partial' as const, text: `선택 범위의 담당 매출 합 ${money(r.rev_sum)} — 범위가 프로젝트 참여자를 다 포함하지 않아 총매출과 비교하지 않습니다` };
  }
  return {
    state: r.ok ? ('ok' as const) : ('bad' as const),
    text: `Σ담당 매출 ${money(r.rev_sum)} ${r.ok ? '=' : '≠'} 총매출 ${money(r.project_total)}${r.ok ? '' : ` (차이 ${money(r.diff)})`}`,
  };
};

/**
 * 맨아워 페이지 ViewModel — 요약(카드·집계 차트·개인별 카드)과 1뎁스 표를 불러와 화면용으로 변환.
 * 계산은 전부 백엔드(manhour.py)가 했고, 여기서는 단위 변환·문구·막대 폭·차트 옵션만 만든다.
 */
export const useManhourViewModel = () => {
  const year = useManhourStore(s => s.year);
  const team = useManhourStore(s => s.team);
  const selectedParts = useManhourStore(s => s.parts);
  const who  = useManhourStore(s => s.who);
  const setTeam  = useManhourStore(s => s.setTeam);
  const setScope = useManhourStore(s => s.setScope);
  const setWho   = useManhourStore(s => s.setWho);
  const clearWho = useManhourStore(s => s.clearWho);

  // 연도가 맞춰지기 전(빈 값)엔 요청하지 않음 — 필터바가 최신 연도로 맞춘 뒤 한 번에 불러옴
  // 파트는 전부 켜졌으면 필터 없음(안 보냄), 일부만 켰을 때 그 목록을 보냄 — 경영실적 칩과 같은 규칙. 아무것도 안 켰어도 필터 없음
  const { data: options } = useManhourOptions(year);
  const partsByTeam = options?.parts_by_team;
  const allParts = useMemo(() => [...new Set(Object.values(partsByTeam ?? {}).flat())], [partsByTeam]);
  const partFilter = useMemo(() => (isAllSelected(selectedParts, allParts) ? [] : selectedParts), [selectedParts, allParts]);
  const filter: ManhourFilter = useMemo(() => ({ year, team, parts: partFilter, who }), [year, team, partFilter, who]);
  const ready = !!year;
  const summaryQ = useManhourSummary(filter, ready);

  // 1뎁스 표 — 서버 페이지·정렬·검색
  const pagination = useReactPagination(20);
  const sort = useServerSort(pagination.resetToFirstPage, 'manhour-person');
  const search = useDebouncedSearch(350);
  const filterKey = `${year}|${team}|${partFilter.join(',')}|${who}`;
  const [prevKey, setPrevKey] = useState(filterKey);
  if (prevKey !== filterKey) { setPrevKey(filterKey); pagination.resetToFirstPage(); }   // 필터가 바뀌면 1쪽으로
  const pageQ = useManhourPersonPage(filter, {
    page: pagination.page, pageSize: pagination.pageSize, search: search.debouncedValue,
    sortBy: sort.sortBy ?? undefined, sortDir: sort.sortDir,
  }, ready);

  const summary = summaryQ.data;
  const showLabels = useUiStore(s => s.showChartLabels);
  const { theme } = useTheme();
  const { labelColor, gridColor, tickColor } = getChartTheme(theme === 'dark');
  const palette = useChartPalette();

  const kpiCards = useMemo(() => (summary ? buildKpiCards(summary.kpis, summary.base.perf) : []), [summary]);

  const chart = useMemo(() => {
    if (!summary) return null;
    const rows: ManhourChartRow[] = summary.chart.rows;
    const level = summary.level;
    const hasLoss = rows.some(r => (r.profit ?? 0) < 0);   // 음수 막대는 0선 왼쪽으로 뻗어 수치 라벨 자리가 필요
    const labels = rows.map(r => (level === 'project' ? truncate(shortProjectName(r.label), 20) : truncate(r.label, 22)));
    const fullLabels = rows.map(r => r.label);
    const options = makeBarOptions(showLabels, labelColor, {
      indexAxis: 'y',
      layout: { padding: { top: 4, right: 74, bottom: 4, left: hasLoss ? 74 : 4 } },
      plugins: {
        // 범례는 따로 지정하지 않음 — 다른 차트처럼 BarChart 기본(x축 아래, 14px, 클릭하면 단독 표시)을 씀. 예전엔 위·오른쪽 끝으로 덮어썼음(2026-12-10 요청)
        tooltip: {
          callbacks: {
            title: items => fullLabels[items[0]?.dataIndex ?? 0] ?? '',
            label: ctx => {
              const row = rows[ctx.dataIndex];
              const won = ctx.datasetIndex === 0 ? row?.rev : row?.profit;
              return `${ctx.dataset.label}: ${wonTitle(won) ?? '0원'}`;
            },
            afterBody: items => {
              const row = rows[items[0]?.dataIndex ?? 0];
              return row ? [`손익률 ${pct1(row.profit_rate)}`, `맨아워 ${mmText(row.mm)} · 참여 ${row.people}명 · 프로젝트 ${row.projects}건`] : [];
            },
          },
        },
        datalabels: {
          anchor: 'end', align: 'end', color: labelColor, font: { size: 12, weight: 'bold' },
          formatter: (v: number) => (v ? `${v.toFixed(2)}억` : ''),
        },
      },
      scales: {
        x: { beginAtZero: true, grid: { color: gridColor }, ticks: { color: tickColor, callback: v => `${v}억` } },
        y: { grid: { display: false }, ticks: { color: tickColor, font: { size: 13 } } },
      },
    } as Partial<ChartOptions<'bar'>>);
    return {
      title: who ? `${who} · 프로젝트별 매출·경상손익` : LEVEL_TITLE[level],
      hint: LEVEL_HINT[level],
      level,
      rows,
      labels,
      // 막대 길이는 억 단위 숫자, 표시 글자는 억 둘째 자리 버림(기존 방식)
      datasets: [
        { label: '담당 매출', data: rows.map(r => toEok(r.rev)), backgroundColor: palette.revenue, borderRadius: 3, barPercentage: 0.8, categoryPercentage: 0.72, maxBarThickness: 30 },
        // 직접원가 주석 처리(2026-12-10) — { label: '담당 직접원가', data: rows.map(r => toEok(r.dc)), backgroundColor: palette.cost, ... }
        // 경상손익은 음수일 수 있음 — 막대 색은 이익 = gain(초록), 손실 = loss(빨강). 예전엔 profit(매출 revenue와 같은 Hyundai Blue)이라 두 막대가 구분되지 않았음(2026-12-10)
        { label: '담당 경상손익', data: rows.map(r => toEok(r.profit)), backgroundColor: rows.map(r => ((r.profit ?? 0) < 0 ? palette.loss : palette.gain)), borderRadius: 3, barPercentage: 0.8, categoryPercentage: 0.72, maxBarThickness: 30 },
      ],
      options,
      /** 막대 줄 수에 맞춘 차트 높이(px) — 줄이 적어도 너무 작지 않게 */
      height: Math.max(180, rows.length * 62 + 56),
      recon: reconText(summary.chart.recon),
    };
  }, [summary, who, showLabels, labelColor, gridColor, tickColor, palette]);

  /** 막대 클릭 — 팀 → 파트 → 개인으로 칩이 내려감 */
  const pickChartRow = (label: string) => {
    if (!chart) return;
    const row = chart.rows[chart.labels.indexOf(label)];
    if (!row) return;
    if (chart.level === 'team') setTeam(row.team, partsByTeam?.[row.team] ?? []);
    else if (chart.level === 'part') setScope(row.team, [row.part]);
    else if (chart.level === 'person') setWho(row.key, row.team, row.part);
  };

  const cards: ManhourCardView[] = useMemo(() => (summary?.persons ?? []).map(c => ({
    person: c.person, team: c.team, part: c.part, projects: c.projects, mm: mmText(c.mm), contribution: pct1(c.contribution), profitRate: pct1(c.profit_rate),
    bars: c.bars.map((b, i) => ({
      key: `${b.code}-${i}`, name: shortProjectName(b.name), fullName: b.name, rev: money(b.rev), profit: money(b.profit),
      revW: summary!.scale.rev_max ? ((b.rev ?? 0) / summary!.scale.rev_max) * 100 : 0,
      // 폭은 절대값 ÷ profit_max — 음수는 색(손실)으로 구분
      profitW: summary!.scale.profit_max ? (Math.abs(b.profit ?? 0) / summary!.scale.profit_max) * 100 : 0,
      profitV: b.profit ?? 0, profitNeg: (b.profit ?? 0) < 0,
      revTitle: exactWon(b.rev), profitTitle: exactWon(b.profit), status: b.status,
    })),
  })), [summary]);

  return {
    isLoading: !ready || summaryQ.isLoading,
    isError: summaryQ.isError,
    refetch: summaryQ.refetch,
    isFetching: summaryQ.isFetching,
    isEmpty: !!summary?.base.empty,
    demo: !!summary?.base.demo,
    year, who,
    kpiCards, chart, cards, pickChartRow,
    /** 화면에 늘 밝히는 경상손익 안내(배분 가정·출처) */
    profitNote: profitNote(summary?.base.perf),
    pickCard: (name: string) => (who === name ? clearWho() : setWho(name)),
    clearWho,
    table: {
      /** 표 오른쪽 위 — 모든 사람이 진행한 전체 프로젝트의 총매출·총 경상손익(필터로는 안 변함) */
      allProjects: summary?.base.all_projects ?? null,
      rows: pageQ.data?.data ?? [],
      isLoading: pageQ.isLoading,
      isFetching: pageQ.isFetching,
      /** 담당자를 고르면 그 사람 행을 자동으로 펼침(2뎁스) */
      autoExpandKey: who || null,
      serverPagination: buildServerPagination(pagination, pageQ.data?.total ?? 0),
      serverSorting: sort,
      serverSearch: {
        value: search.inputValue,
        onChange: (val: string) => {
          search.handleChange({ target: { value: val } } as React.ChangeEvent<HTMLInputElement>);
          pagination.resetToFirstPage();
        },
      },
    },
  };
};
