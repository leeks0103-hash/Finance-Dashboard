import { describe, expect, it } from 'vitest';
import { buildKpiCards, profitNote, reconText, shortProjectName } from './useManhourViewModel';
import type { ManhourKpis } from '@/types/manhour.types';

const kpis = (over: Partial<ManhourKpis> = {}): ManhourKpis => ({
  mode: 'scope', revenue: 66_280_000, profit: 5_960_000, mm: 117.5, projects: 5, people: 4,
  profit_rate: 8.99, rev_per_head: 16_570_000,
  status_counts: { ok: 4, share_diff: 1, pct_sum: 0, no_finance: 0, bad_value: 0, name_mismatch: 0, zero_revenue: 0 },
  bad_projects: [{ code: 'H06A', name: '[정부 교육부] ’26년_혁신융합대학 온라인 플랫폼_PM', status: 'share_diff', label: '맨아워 비중 상이' }],
  valid_projects: 4, ...over,
});

describe('shortProjectName', () => {
  it('앞 기관 표기·연도 접두·뒤 파트 접미를 뗀다', () => {
    expect(shortProjectName('[정부 대구테크노파크] ’26년_대경권 미래 모빌리티 재직자교육과정 개발 및 운영 프로젝트_PM'))
      .toBe('대경권 미래 모빌리티 재직자교육과정 개발 및 운영 프로젝트');
    expect(shortProjectName("[협력사 LG에너지솔루션] '26년_차량개발 프로세스 온라인 콘텐츠 개발_PM")).toBe('차량개발 프로세스 온라인 콘텐츠 개발');
  });
  it('뗄 게 없거나 다 떼면 원래 이름을 그대로', () => {
    expect(shortProjectName('기술 콘텐츠 제공')).toBe('기술 콘텐츠 제공');
    expect(shortProjectName('[정부 A]')).toBe('[정부 A]');
  });
});

describe('buildKpiCards', () => {
  it('범위 기준 5장 — 금액은 억/만/원 단계 표시, 검증 카드는 정상 수 / 전체', () => {
    const c = buildKpiCards(kpis());
    expect(c.map(x => x.id)).toEqual(['rev', 'profit', 'people', 'mm', 'check']);
    expect(c[0]).toMatchObject({ label: '총 매출', value: '0.66억원', title: '66,280,000원' });
    expect(c[1]).toMatchObject({ label: '총 경상손익', value: '596만원', sub: '손익률 9.0%' });   // 서버가 준 8.99를 소수 첫째 자리로 표시만
    expect(c[2]).toMatchObject({ value: '4명' });
    expect(c[3].value).toBe('117.5 M/M');
    expect(c[4]).toMatchObject({ value: '4/5 정상', accent: 'loss' });
    expect(c[4].sub).toContain('맨아워 비중 상이');
  });

  it('실적 기준월을 주면 총 매출 카드에 출처(실적 N년 M월 당월 추정)가 나온다', () => {
    expect(buildKpiCards(kpis(), { year: 2026, month: 9 })[0].sub).toBe('프로젝트 5건 · 실적 2026년 9월 당월 추정 기준');
    expect(buildKpiCards(kpis(), null)[0].sub).toBe('프로젝트 5건 · 실적 당월 추정 기준');
  });

  it('경상손익이 음수(손실)여도 부호를 지켜 표시하고 손익률도 음수 그대로', () => {
    const c = buildKpiCards(kpis({ profit: -1_230_000, profit_rate: -1.86 }));
    expect(c[1]).toMatchObject({ value: '-123만원', title: '-1,230,000원', sub: '손익률 -1.9%' });
  });

  it('상이가 없으면 검증 카드는 모두 일치', () => {
    const c = buildKpiCards(kpis({ bad_projects: [], valid_projects: 5, status_counts: { ok: 5, share_diff: 0, pct_sum: 0, no_finance: 0, bad_value: 0, name_mismatch: 0, zero_revenue: 0 } }));
    expect(c[4]).toMatchObject({ value: '5/5 정상', sub: '모두 일치', accent: 'brand' });
  });

  it('담당자를 고르면 같은 자리 카드가 사람 기준으로 — 짧은 프로젝트명으로 상이 표시', () => {
    const c = buildKpiCards(kpis({
      mode: 'person', revenue: 22_695_000, profit: 1_390_000, profit_rate: 6.12, projects: 5, rev_of_projects_pct: 34.24, participating_total_revenue: 66_280_000,
      stage_counts: [{ stage: '검토', count: 1 }, { stage: '착수', count: 3 }, { stage: '완료', count: 1 }],
      lines: 5, valid_lines: 4, share_diff_projects: ['[정부 교육부] ’26년_혁신융합대학 온라인 플랫폼_PM'],
    }));
    expect(c.map(x => x.label)).toEqual(['담당 매출', '담당 경상손익', '참여 프로젝트', '총 맨아워', '비율 검증']);
    expect(c[0].sub).toBe('참여 프로젝트 총매출 0.66억원 중 34.2%');
    expect(c[1]).toMatchObject({ value: '139만원', sub: '손익률 6.1%' });
    expect(c[2]).toMatchObject({ value: '5건', sub: '검토 1 · 착수 3 · 완료 1' });
    expect(c[4]).toMatchObject({ value: '4/5 정상' });
    expect(c[4].sub).toBe('혁신융합대학 온라인 플랫폼: 맨아워 비중 상이');
  });

  it('값이 없으면 하이픈', () => {
    const c = buildKpiCards(kpis({ profit_rate: null, rev_per_head: null, people: 0, projects: 0, mm: 0 }));
    expect(c[1].sub).toBe('-');   // 손익률 null(매출 0 등) — 0%로 꾸미지 않음
    expect(c[2].sub).toBe('-');
  });
});

describe('profitNote — 경상손익 안내(늘 화면에 밝힘)', () => {
  it('출처(실적현황 당월 추정·프로젝트코드 매칭)와 배분 가정을 밝힌다', () => {
    const t = profitNote({ year: 2026, month: 9 });
    expect(t).toContain('실적현황 2026년 9월 당월 추정');
    expect(t).toContain('프로젝트코드로 매칭');
    expect(t).toContain('참여비율로 배분');
    expect(t).toContain('인건비·공통원가·관리비');
    expect(t).toContain('개인의 실제 손익이 아닙니다');
  });
  it('기준월을 못 읽어도(null) 문구는 나온다', () => {
    expect(profitNote(null)).toContain('실적현황 당월 추정');
    expect(profitNote(null)).not.toContain('null');
  });
});

describe('reconText', () => {
  const r = { rev_sum: 66_280_000, project_total: 66_280_000, diff: 0, complete: true, projects: 5 };
  it('일치·불일치·범위 합계 세 상태', () => {
    expect(reconText({ ...r, ok: true })).toMatchObject({ state: 'ok', text: 'Σ담당 매출 0.66억원 = 총매출 0.66억원' });
    expect(reconText({ ...r, ok: false, diff: 120_000 })).toMatchObject({ state: 'bad' });
    expect(reconText({ ...r, ok: false, diff: 120_000 }).text).toContain('≠');
    expect(reconText({ ...r, ok: null, complete: false })).toMatchObject({ state: 'partial' });
  });
});
