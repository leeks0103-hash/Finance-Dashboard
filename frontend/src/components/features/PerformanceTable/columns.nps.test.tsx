import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { perfColumnSet, perfPlanColumnSet } from './columns';

const idOf = (c: unknown) => (c as { accessorKey: string }).accessorKey;

describe('교육만족도(NPS) 열 (2026-12-15)', () => {
  it('실적 보기: 표 맨 끝 컬럼이고 기본으로 보임', () => {
    const set = perfColumnSet('10월');
    const ids = set.columns.map(idOf);
    expect(ids[ids.length - 1]).toBe('kpi_nps');
    expect(set.defaultHidden).not.toHaveProperty('kpi_nps');
  });

  it('계획 보기(2027)에는 없다', () => {
    expect(perfPlanColumnSet().columns.map(idOf)).not.toContain('kpi_nps');
  });

  const cell = (v: number | null | undefined, stage?: string | null) => {
    const col = perfColumnSet('10월').columns.find(c => idOf(c) === 'kpi_nps') as unknown as
      { cell: (i: unknown) => unknown };
    const out = col.cell({ getValue: () => v, row: { original: { kpi_nps_stage: stage } } });
    return render(<div>{out as never}</div>).container;
  };

  it('값이 없으면 "-", 있으면 점수 그대로(소수 유지)', () => {
    expect(cell(null).textContent).toBe('-');
    expect(cell(undefined).textContent).toBe('-');
    expect(cell(60.9, '완료').textContent).toBe('60.9');
    expect(cell(100, '완료').textContent).toBe('100');
  });

  it('값이 나온 KPI 보고단계를 툴팁에 밝힌다', () => {
    expect(cell(70, '착수').querySelector('span')?.getAttribute('title')).toContain('착수');
  });
});
