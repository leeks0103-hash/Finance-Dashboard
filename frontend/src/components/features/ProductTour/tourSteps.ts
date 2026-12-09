import type { TabId } from '@/components/ui/TabNav/TabNav';
import type { Side, Alignment } from 'driver.js';

/**
 * 사용법 투어 단계 정의 — 경영실적/재무데이터 탭 → KPI/경영현황 탭 → 설정까지 한 바퀴.
 *
 * - `anchor`: 가리킬 요소의 `data-tour` 값. 없으면 화면 가운데 안내(환영/마무리)
 * - `tab`: 이 단계가 보일 탭 — 이전 단계와 다르면 투어가 탭을 넘긴 뒤 요소가 뜰 때까지 기다림
 * - `optional`: 평소엔 안 보이는 요소(데이터 이상 배지 등) — 안 보이면 기다리지 않고 건너뜀
 *
 * 화면에 섹션을 추가/제거하면 여기 단계와 해당 컴포넌트의 `data-tour`(FadeInSection `tourId`)를 같이 맞출 것.
 * description은 driver.js가 innerHTML로 넣음 — <b>, <br>, 인라인 SVG 정도만 사용
 *
 * **단계를 추가하면** `TOUR_VERSION`을 올리고 새 단계에 `since: <새 버전>`을 붙일 것(2026-12-08).
 * 이미 투어를 본 사람은 자기가 본 버전보다 `since`가 큰 단계만 한 번 자동으로 보고(`pickTourSteps` mode 'new'),
 * 처음 오는 사람과 ⚙ 설정 › 사용방법은 전체를 봄.
 */
export const TOUR_VERSION = 2;

/** 단계 내용·노출을 가르는 이 사용자의 화면 상태 — 공개 범위(서버)와 이 브라우저의 파일 열기 도구 설치 표시를 합친 것 */
export interface TourContext {
  /** ↗ 파일 바로가기 버튼이 이 사용자 화면에 실제로 보이는지(공개 범위 + 도구 설치 표시) */
  fileOpen:    boolean;
  /** 폴더 바로가기 버튼 */
  folderOpen:  boolean;
  /** 업데이트 요청 버튼(공개 범위만 — 도구 설치와 무관) */
  request:     boolean;
  /** 파일·폴더 바로가기가 공개돼 있어 ⚙ 설정에 "파일 열기 도구" 메뉴가 있는지 */
  toolOffered: boolean;
  /** 바로가기는 공개돼 있는데 이 브라우저에 설치 표시가 없어 버튼이 안 보이는 상태 */
  toolMissing: boolean;
}

export interface TourStepDef {
  tab:          TabId;
  anchor?:      string;
  optional?:    boolean;
  /** 이 단계가 처음 들어간 투어 버전(기본 1) — 이미 본 사람에게는 본 버전보다 큰 것만 보여줌 */
  since?:       number;
  /** false를 돌려주면 이 사용자에겐 단계 자체를 뺌(예: 도구 설치 안내는 설치 전인 사람만) */
  when?:        (ctx: TourContext) => boolean;
  title:        string;
  description:  string | ((ctx: TourContext) => string);
  side?:        Side;
  align?:       Alignment;
}

/** 이미 투어를 본 사람에게 새 단계만 보여줄 때 맨 앞에 붙이는 안내 */
export const UPDATE_INTRO = {
  title: '새로 추가된 안내',
  description:
    '<b>원가분석 · 원가 비율 · 계획 vs 추정 · 인당</b> 차트 보는 법과, 표의 칸을 눌러 ' +
    '<b>복사 · 파일/폴더 바로가기 · 업데이트 요청</b>을 쓰는 방법을 알려드려요.<br>' +
    '전체 안내는 우측 상단 <b>⚙ 설정 › 사용방법(튜토리얼)</b>에서 다시 볼 수 있어요.',
};

export const resolveDescription = (def: Pick<TourStepDef, 'description'>, ctx: TourContext): string =>
  typeof def.description === 'function' ? def.description(ctx) : def.description;

/**
 * 이번 투어에 넣을 단계 — 'full'은 전체, 'new'는 이미 본 버전(seenVersion) 뒤에 추가된 단계만.
 * `domVisible`은 평소엔 안 보이는 단계(optional)가 지금 화면에 있는지 — DOM을 보는 부분이라 호출하는 쪽이 넘김
 */
export const pickTourSteps = (opts: {
  mode:        'full' | 'new';
  seenVersion: number;
  ctx:         TourContext;
  domVisible:  (def: TourStepDef) => boolean;
}): TourStepDef[] =>
  TOUR_STEPS.filter(def =>
    (opts.mode === 'full' || (def.since ?? 1) > opts.seenVersion)
    && (!def.when || def.when(opts.ctx))
    && (!def.optional || opts.domVisible(def)),
  );

// ── 셀 팝업 버튼 그림 ─────────────────────────────────────────────────────────────
// 아이콘 모양은 ui/DataTable/CellPopup.tsx의 실제 버튼과 같게 — 한쪽을 바꾸면 여기도 맞출 것.
// 클래스(tourRow·tourBtn·tourNote)는 ProductTour.module.css가 :global로 꾸밈
const svg = (inner: string) => `<svg viewBox="0 0 16 16" aria-hidden="true">${inner}</svg>`;
const ICON_COPY = svg('<rect x="5" y="5" width="8.5" height="8.5" rx="1.5"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5"/>');
const ICON_FILE = svg('<path d="M9 2.5h4.5V7"/><path d="M13.5 2.5 7 9"/><path d="M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/>');
const ICON_FOLDER = svg('<path d="M2 4.2v7.6a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.6 3.2H3a1 1 0 0 0-1 1Z"/>');
const ICON_REQUEST = svg('<path d="M14 2 2 7l4.7 2 2 4.9L14 2Z"/><path d="M14 2 6.7 9"/>');

const btnRow = (icon: string, text: string) =>
  `<div class="tourRow"><span class="tourBtn">${icon}</span><span>${text}</span></div>`;

/** 파일명 칸을 눌렀을 때 뜨는 팝업의 버튼 설명 — 이 사용자 화면에 실제로 나오는 버튼만(안 보이는 버튼을 설명하면 헷갈림) */
export const popupButtonsHtml = (ctx: TourContext): string => {
  const rows = [btnRow(ICON_COPY, '<b>복사</b> — 내용을 클립보드에 복사')];
  if (ctx.fileOpen)   rows.push(btnRow(ICON_FILE, '<b>파일 바로가기</b> — 원본 PPT를 <b>이 PC</b>에서 열기 (열기 전 확인창이 떠요)'));
  if (ctx.folderOpen) rows.push(btnRow(ICON_FOLDER, '<b>폴더 바로가기</b> — 파일이 든 폴더를 탐색기에서 열고 그 파일을 선택'));
  if (ctx.request)    rows.push(btnRow(ICON_REQUEST, '<b>업데이트 요청</b> — 원본 PPT를 고쳐 <b>저장하고 닫은 뒤</b> 누르면 관리자에게 다시 추출을 요청'));
  if (ctx.toolMissing) {
    rows.push('<div class="tourNote">파일·폴더 바로가기 버튼은 <b>파일 열기 도구</b>를 설치한 PC에서만 보여요. 설치 방법은 이어서 안내해요.</div>');
  }
  return rows.join('');
};

export const TOUR_STEPS: TourStepDef[] = [
  {
    tab: 'performance',
    title: '경영현황 통합 대시보드 사용 안내',
    description:
      '주요 화면을 순서대로 짧게 소개합니다.<br>' +
      '<b>다음</b> 버튼이나 키보드 <b>→</b> 키로 넘기고, <b>ESC</b>로 언제든 닫을 수 있어요.<br>' +
      '다시 보려면 우측 상단 <b>⚙ 설정 › 사용방법(튜토리얼)</b>을 누르세요.',
  },
  {
    tab: 'performance',
    anchor: 'tabs',
    title: '탭',
    description:
      '<b>경영실적/재무데이터</b>: 사업계획 통합관리 파일 기준 매출·원가·손익<br>' +
      '<b>KPI/경영현황</b>: 프로젝트 보고서(PPT)에서 추출한 KPI 목표·실적',
    side: 'bottom',
    align: 'center',
  },
  {
    tab: 'performance',
    anchor: 'filter',
    title: '팀·파트 필터',
    description:
      '팀이나 파트를 고르면 아래 카드·차트·표가 한꺼번에 바뀝니다.<br>' +
      '<b>전체</b>를 누르면 모두 선택되고, 그중 빼고 싶은 파트만 해제하면 됩니다. 선택은 브라우저에 저장돼요.',
  },
  {
    tab: 'performance',
    anchor: 'perf-kpi',
    title: '핵심 지표 카드',
    description:
      '계획 · 추정 실적(연간) · 매출 이익 · 경상손익 · 누계 실적을 한눈에 봅니다.<br>' +
      '카드 우측 상단 손잡이를 끌면 <b>순서를 바꿀 수</b> 있어요.',
  },
  {
    tab: 'performance',
    anchor: 'perf-charts',
    title: '차트: 클릭하면 산출 근거',
    description:
      '막대·도넛 조각(또는 축 이름)을 <b>클릭</b>하면 그 값이 어떤 프로젝트들의 합으로 나왔는지 표로 보여줍니다.<br>' +
      '<b>⤢</b> 우측 하단 크게 보기 · ' +
      '<b>ⓘ</b> 계산 방법 설명 · 손잡이 드래그로 차트 위치 변경',
    side: 'top',
  },
  {
    tab: 'performance',
    anchor: 'perf-achievement',
    title: '파트별 매출 실적 진행 현황',   // 화면의 실제 카드 제목과 맞춤(2026-12-08)
    description: '파트 행을 <b>클릭</b>하면 그 파트의 프로젝트별 누계 실적을 볼 수 있어요.',
    side: 'top',
  },
  // ── 차트 4종 설명(2026-12-08) — 앵커는 PerformanceChartSection의 SortableChart가 카드마다 다는 perf-chart-<id> ──
  {
    tab: 'performance',
    anchor: 'perf-chart-profitRate',
    since: 2,
    title: '원가분석 (파트별 추정 매출/원가)',
    description:
      '파트별 <b>연간 추정 매출</b>과 <b>원가</b>를 나란히 봅니다. 원가 막대는 <b>직접원가 + 공통원가</b> 두 칸으로 쌓여 있어요.<br>' +
      '막대 위에 <b>원가율</b>(원가 ÷ 매출)이 함께 나와요. 누계가 아니라 연간 추정 기준입니다.<br>' +
      '막대를 <b>클릭</b>하면 산출 근거를, 아래 <b>파트 이름을 클릭</b>하면 그 파트를 차트에서 숨겨요(위에 뜨는 "숨긴 파트"에서 다시 보기).',
    side: 'top',
  },
  {
    tab: 'performance',
    anchor: 'perf-chart-costBreakdown',
    since: 2,
    title: '전체 평균 원가 비율',
    description:
      '매출이 <b>어디에 쓰이고 얼마 남는지</b>를 보여주는 도넛입니다. 직접원가 · 인건비 · 공통원가 · 관리비 · 경상손익 5조각의 구성비(%)예요.<br>' +
      '제목줄에서 <b>전체 / 팀 / 파트</b>를 골라 범위를 바꿀 수 있고, 조각을 <b>클릭</b>하면 산출 근거를 봅니다.',
    side: 'top',
  },
  {
    tab: 'performance',
    anchor: 'perf-chart-planVsActual',
    since: 2,
    title: '파트별 계획 매출 vs 추정 매출',
    description:
      '파트마다 <b>계획 매출</b>과 <b>연간 추정 매출</b>을 막대 두 개로 비교합니다. 막대 끝 괄호는 추정이 계획의 몇 %인지예요.<br>' +
      '계획이 연간 기준이라 누계 실적이 아니라 연간 추정과 견줍니다. 막대를 <b>클릭</b>하면 산출 근거가 나와요.',
    side: 'top',
  },
  {
    // 인당 3종은 같은 방식이라 한 단계로 — 투어는 카드 하나만 가리킬 수 있어 첫 카드(인당 매출)에 붙이고 나머지는 글로 알림
    tab: 'performance',
    anchor: 'perf-chart-perCapitaRevenue',
    since: 2,
    title: '파트별 인당 매출 · 인당 관리비 · 인당 손익',
    description:
      '이 카드와 옆의 <b>인당 관리비 · 인당 손익</b> 카드는 같은 방식입니다. 파트의 <b>연간 추정 금액 ÷ 파트 현재 인원</b>이에요(억원, 소수 둘째 자리 버림).<br>' +
      '인원은 관리자가 입력한 값이라, <b>인원이 입력되지 않은 파트는 차트에서 빠지고</b> 제목 옆에 "N개 파트 제외"로 표시돼요. ' +
      '팀 필터를 걸면 여러 팀에 걸친 파트(K뉴딜TF)도 빠집니다.',
    side: 'top',
  },
  {
    tab: 'performance',
    anchor: 'perf-missed',
    title: '미수주 프로젝트',
    description: '제안했지만 수주하지 못한 프로젝트와 미수 사유를 모아 봅니다.',
    side: 'top',
  },
  {
    tab: 'performance',
    anchor: 'perf-projects',
    title: '프로젝트 상세',
    description:
      '검색하면 실적과 함께 <b>재무 데이터(PPT 보고서) 검색 결과</b>도 아래에 나옵니다.<br>' +
      '프로젝트코드를 <b>더블클릭</b>하면 그 프로젝트의 재무 이력이 펼쳐지고, ' +
      '툴바에서 컬럼 숨김, 헤더를 끌어 순서 변경, 헤더 경계를 끌어 폭 조절이 됩니다.',
    side: 'top',
  },
  {
    // 2026-12-08 — 복사·바로가기·업데이트 요청이 표 칸 클릭 팝업 안에 숨어 있어 잘 몰랐음. 팝업은 투어가 가리킬 수 없어 버튼 그림으로 설명
    tab: 'performance',
    anchor: 'perf-projects',
    since: 2,
    title: '칸을 눌러 복사·바로가기',
    description: ctx =>
      '칸이 좁아 잘려 보여도 <b>마우스를 올리면 전체 내용이 툴팁</b>으로 떠요.<br>' +
      '내용이 긴 칸(프로젝트명·파일명·비고 등)은 <b>클릭</b>하면 팝업이 열려 전체를 보고 복사할 수 있어요.<br>' +
      '프로젝트코드를 더블클릭해 펼친 <b>재무 이력(2뎁스)</b>에서 <b>파일명 칸을 클릭</b>하면 아래 버튼이 나옵니다.' +
      popupButtonsHtml(ctx),
    side: 'top',
  },
  {
    tab: 'performance',
    anchor: 'actions',
    // AI 인사이트 숨김 중(2026-10-02) — 복구 시 제목·설명도 되살릴 것
    // title: 'AI 인사이트 · 원본 다운로드',
    // '<b>AI 인사이트</b>: 현재 데이터를 AI가 요약·분석<br>' +
    title: '원본 다운로드',
    description:
      '<b>↓ Raw Data 다운로드</b>: 대시보드가 읽는 원본 엑셀 파일 받기',
    side: 'bottom',
    align: 'end',
  },
  {
    tab: 'kpi',
    anchor: 'kpi-chart',
    title: 'KPI 목표 vs 실적',
    description:
      'KPI/경영현황 탭으로 넘어왔습니다.<br>' +
      '제목줄 <b>파트</b> 선택으로 범위를 좁히고, 막대를 <b>클릭</b>하면 프로젝트별 산출 근거를 봅니다.',
  },
  {
    tab: 'kpi',
    anchor: 'kpi-summary',
    title: 'KPI 집계',
    description:
      '항목별 사업계획 목표 · 프로젝트 목표 · 실적 · 달성률.<br>' +
      '한 프로젝트가 여러 단계를 보고했으면 <b>가장 진행된 단계 1건</b>만 집계합니다.',
    side: 'top',
  },
  {
    tab: 'kpi',
    anchor: 'kpi-raw',
    title: 'KPI 취합',
    description:
      'PPT에서 뽑은 원본 행 전체입니다. <b>목록 / KPI 상세</b> 전환으로 PPT 표 모양 그대로 볼 수도 있어요.<br>' +
      '완료 전인데 실적이 들어간 항목이 있으면 위에 경고가 뜹니다.',
    side: 'top',
  },
  {
    tab: 'kpi',
    anchor: 'kpi-raw',
    since: 2,
    title: 'KPI 취합 — 파일명 칸',
    description: ctx =>
      '여기서도 <b>파일명 칸을 클릭</b>하면 같은 팝업이 열려요.' + popupButtonsHtml(ctx),
    side: 'top',
  },
  {
    tab: 'kpi',
    anchor: 'health',
    optional: true,
    title: '데이터 이상 알림 (!)',
    description:
      'KPI↔재무 코드 불일치, 같은 코드를 쓰는 서로 다른 PPT, 완료보고 이상 값이 있을 때만 나타납니다.<br>' +
      '눌러서 문제 파일 목록을 확인하세요.',
    side: 'bottom',
    align: 'end',
  },
  {
    // 설치 전인 사람에게만 — 설치 표시가 없으면 파일·폴더 바로가기 버튼 자체가 안 보여서 "그런 기능이 있는 줄도 모름"이 되기 쉬움
    tab: 'kpi',
    anchor: 'settings',
    since: 2,
    when: ctx => ctx.toolMissing,
    title: '파일 열기 도구 설치 (PC마다 한 번)',
    description:
      '↗ 파일 · 📁 폴더 바로가기가 <b>내 PC</b>에서 열리게 하려면 도구를 설치해야 해요.<br>' +
      '<b>⚙ 설정 › 파일 열기 도구</b>에서 설치 파일을 받아 압축을 풀고 <b>install.bat</b>을 실행하면 버튼이 나타납니다. 관리자 권한은 필요 없어요.<br>' +
      '<b>업데이트 요청</b> 버튼은 설치 없이도 쓸 수 있어요.',
    side: 'bottom',
    align: 'end',
  },
  {
    tab: 'kpi',
    anchor: 'settings',
    title: '⚙ 설정',
    description: ctx =>
      '테마(다크/라이트) · 그래프 수치 표시 · 표 실제값(원 단위) · 재무 대조' +
      (ctx.toolOffered ? ' · 파일 열기 도구' : '') + '.<br>' +
      '이 안내도 여기 <b>사용방법(튜토리얼)</b>에서 다시 볼 수 있어요. 끝!',
    side: 'bottom',
    align: 'end',
  },
];
