import { describe, it, expect } from 'vitest';
import { useUiStore } from '@/store';
import {
  TOUR_STEPS, TOUR_VERSION, pickTourSteps, popupButtonsHtml, resolveDescription,
  type TourContext, type TourStepDef,
} from './tourSteps';

const ctxOf = (over: Partial<TourContext> = {}): TourContext => ({
  fileOpen: true, folderOpen: true, request: true, toolOffered: true, toolMissing: false, ...over,
});
const noDom = () => false;
const allDom = () => true;
const titles = (defs: TourStepDef[]) => defs.map(d => d.title);

describe('pickTourSteps', () => {
  it('full — 처음 오는 사람은 평소 안 보이는 단계(optional)만 빼고 전부', () => {
    const picked = pickTourSteps({ mode: 'full', seenVersion: 0, ctx: ctxOf(), domVisible: noDom });
    expect(picked.some(d => d.optional)).toBe(false);
    expect(picked.length).toBe(TOUR_STEPS.filter(d => !d.optional && (!d.when || d.when(ctxOf()))).length);
    // 칸 클릭 안내가 프로젝트 상세·KPI 취합 두 곳 모두 들어 있음
    expect(titles(picked)).toContain('칸을 눌러 복사·바로가기');
    expect(titles(picked)).toContain('KPI 취합 — 파일명 칸');
  });

  it('optional 단계는 화면에 있을 때만', () => {
    const withHealth = pickTourSteps({ mode: 'full', seenVersion: 0, ctx: ctxOf(), domVisible: allDom });
    const without = pickTourSteps({ mode: 'full', seenVersion: 0, ctx: ctxOf(), domVisible: noDom });
    expect(withHealth.length).toBe(without.length + TOUR_STEPS.filter(d => d.optional).length);
  });

  it('new — 이미 투어를 본 사람(버전 1)에게는 새로 추가된 단계만', () => {
    const picked = pickTourSteps({ mode: 'new', seenVersion: 1, ctx: ctxOf(), domVisible: allDom });
    expect(titles(picked)).toEqual([
      '원가분석 (파트별 추정 매출/원가)',
      '전체 평균 원가 비율',
      '파트별 계획 매출 vs 추정 매출',
      '파트별 인당 매출 · 인당 관리비 · 인당 손익',
      '칸을 눌러 복사·바로가기',
      'KPI 취합 — 파일명 칸',
    ]);
    expect(picked.every(d => (d.since ?? 1) > 1)).toBe(true);
  });

  it('차트 4종(원가분석·원가 비율·계획 vs 추정·인당) 설명이 각 카드 앵커(perf-chart-<id>)에 붙어 있음', () => {
    const anchors = TOUR_STEPS.map(d => d.anchor);
    for (const id of ['profitRate', 'costBreakdown', 'planVsActual', 'perCapitaRevenue']) {
      expect(anchors).toContain(`perf-chart-${id}`);
    }
    // 인당 3종 설명에 세 차트 이름이 다 나옴
    const perCapita = TOUR_STEPS.find(d => d.anchor === 'perf-chart-perCapitaRevenue')!;
    const text = resolveDescription(perCapita, ctxOf());
    expect(perCapita.title).toContain('인당 매출');
    expect(perCapita.title).toContain('인당 관리비');
    expect(perCapita.title).toContain('인당 손익');
    expect(text).toContain('파트 현재 인원');
  });

  it('new — 이미 최신 버전을 본 사람에게는 아무것도 안 나옴', () => {
    expect(pickTourSteps({ mode: 'new', seenVersion: TOUR_VERSION, ctx: ctxOf(), domVisible: allDom })).toEqual([]);
  });

  it('파일 열기 도구 설치 안내는 바로가기가 공개됐는데 설치 표시가 없는 사람에게만', () => {
    const missing = ctxOf({ fileOpen: false, folderOpen: false, toolMissing: true });
    const installed = ctxOf();   // 설치됨
    const notOffered = ctxOf({ fileOpen: false, folderOpen: false, toolOffered: false });   // 공개 범위가 이 사용자에겐 닫혀 있음
    const install = '파일 열기 도구 설치 (PC마다 한 번)';
    expect(titles(pickTourSteps({ mode: 'new', seenVersion: 1, ctx: missing, domVisible: allDom }))).toContain(install);
    expect(titles(pickTourSteps({ mode: 'new', seenVersion: 1, ctx: installed, domVisible: allDom }))).not.toContain(install);
    expect(titles(pickTourSteps({ mode: 'new', seenVersion: 1, ctx: notOffered, domVisible: allDom }))).not.toContain(install);
    expect(titles(pickTourSteps({ mode: 'full', seenVersion: 0, ctx: installed, domVisible: allDom }))).not.toContain(install);
  });

  it('투어의 앵커는 중복돼도 되지만 since는 TOUR_VERSION을 넘지 않음 — 버전을 올리지 않고 단계만 추가하는 실수 방지', () => {
    expect(Math.max(...TOUR_STEPS.map(d => d.since ?? 1))).toBeLessThanOrEqual(TOUR_VERSION);
  });
});

describe('popupButtonsHtml — 실제로 보이는 버튼만 설명', () => {
  it('아무 바로가기도 없으면 복사만', () => {
    const html = popupButtonsHtml(ctxOf({ fileOpen: false, folderOpen: false, request: false }));
    expect(html).toContain('복사');
    expect(html).not.toContain('파일 바로가기');
    expect(html).not.toContain('폴더 바로가기');
    expect(html).not.toContain('업데이트 요청');
    expect(html).not.toContain('tourNote');
  });

  it('설치돼 있으면 복사·파일·폴더·업데이트 요청 4개', () => {
    const html = popupButtonsHtml(ctxOf());
    expect(html.match(/class="tourRow"/g)).toHaveLength(4);
    expect(html).toContain('파일 바로가기');
    expect(html).toContain('폴더 바로가기');
    expect(html).toContain('업데이트 요청');
    expect(html).not.toContain('tourNote');
  });

  it('설치 전이면 파일·폴더 대신 설치 안내 한 줄 — 업데이트 요청은 설치와 무관해 그대로', () => {
    const html = popupButtonsHtml(ctxOf({ fileOpen: false, folderOpen: false, toolMissing: true }));
    expect(html).not.toContain('<b>파일 바로가기</b>');
    expect(html).not.toContain('<b>폴더 바로가기</b>');
    expect(html).toContain('<b>업데이트 요청</b>');
    expect(html).toContain('tourNote');
    expect(html).toContain('파일 열기 도구');
  });
});

describe('설명 문구', () => {
  it('마지막 ⚙ 설정 단계 — 옛 "재무데이터 확인 바로가기" 문구가 없고, 파일 열기 도구는 메뉴가 있는 사람에게만', () => {
    const last = TOUR_STEPS[TOUR_STEPS.length - 1];
    const withTool = resolveDescription(last, ctxOf());
    const withoutTool = resolveDescription(last, ctxOf({ toolOffered: false }));
    expect(withTool).not.toContain('재무데이터 확인');
    expect(withTool).toContain('파일 열기 도구');
    expect(withoutTool).not.toContain('파일 열기 도구');
  });

  it('프로젝트 상세 단계 — 툴팁·클릭 팝업·2뎁스 파일명 클릭을 모두 안내', () => {
    const step = TOUR_STEPS.find(d => d.title === '칸을 눌러 복사·바로가기')!;
    const text = resolveDescription(step, ctxOf());
    expect(step.anchor).toBe('perf-projects');
    expect(text).toContain('툴팁');
    expect(text).toContain('클릭');
    expect(text).toContain('2뎁스');
  });
});

describe('ui.store.markTourSeen', () => {
  it('봤음과 함께 본 버전을 저장', () => {
    useUiStore.setState({ tourSeen: false, tourVersion: 0 });
    useUiStore.getState().markTourSeen(TOUR_VERSION);
    expect(useUiStore.getState().tourSeen).toBe(true);
    expect(useUiStore.getState().tourVersion).toBe(TOUR_VERSION);
  });
});
