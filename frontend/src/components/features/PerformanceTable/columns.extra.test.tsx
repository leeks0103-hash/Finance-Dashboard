import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { perfColumnSet } from './columns';

const idOf = (c: unknown) => (c as { accessorKey?: string; id?: string }).accessorKey ?? (c as { id: string }).id;
const EXTRAS = [
  { key: 'extra__신규 점검항목', label: '신규 점검항목' },
  { key: 'extra__비고2 / 세부.합계', label: '비고2 / 세부.합계' },   // 점·슬래시·공백이 든 머리글도 그대로 식별돼야 함
];

describe('새로 생긴 열 자동 추가 (2026-12-16)', () => {
  it('추가 열은 NPS(맨 끝) 바로 앞에 붙고, 기본으로 보이며, 컬럼 메뉴에도 나온다', () => {
    const set = perfColumnSet('10월', false, EXTRAS);
    const ids = set.columns.map(idOf);
    expect(ids.slice(-3)).toEqual(['extra__신규 점검항목', 'extra__비고2 / 세부.합계', 'kpi_nps']);
    expect(set.defaultHidden).not.toHaveProperty('extra__신규 점검항목');
    expect(set.hideable.map(h => h.id)).toContain('extra__비고2 / 세부.합계');
    expect(set.hideable.find(h => h.id === 'extra__신규 점검항목')?.label).toBe('신규 점검항목');
  });

  it('추가 열이 없으면 예전과 같은 열 구성(NPS가 맨 끝)', () => {
    const ids = perfColumnSet('10월').columns.map(idOf);
    expect(ids[ids.length - 1]).toBe('kpi_nps');
    expect(ids.some(id => id.startsWith('extra__'))).toBe(false);
  });

  it('같은 추가 열 목록이면 같은 참조(표가 컬럼을 다시 계산하지 않음), 목록이 다르면 새 구성', () => {
    expect(perfColumnSet('10월', false, EXTRAS)).toBe(perfColumnSet('10월', false, [...EXTRAS]));
    expect(perfColumnSet('10월', false, EXTRAS)).not.toBe(perfColumnSet('10월', false, EXTRAS.slice(0, 1)));
  });

  const cell = (key: string, v: unknown) => {
    const col = perfColumnSet('10월', false, EXTRAS).columns.find(c => idOf(c) === key) as unknown as
      { cell: (i: unknown) => unknown; accessorFn: (row: unknown) => unknown; enableSorting: boolean };
    const row = { [key]: v };
    const out = col.cell({ getValue: () => col.accessorFn(row), table: { options: { meta: {} } } });
    return { text: render(<div>{out as never}</div>).container.textContent, col };
  };

  it('값은 그대로 보이고 빈 값은 하이픈, 정렬은 끔(섞인 타입 정렬 오류 방지)', () => {
    expect(cell('extra__신규 점검항목', '메모').text).toBe('메모');
    expect(cell('extra__신규 점검항목', 5).text).toBe('5');
    expect(cell('extra__신규 점검항목', null).text).toBe('-');
    expect(cell('extra__비고2 / 세부.합계', '').text).toBe('-');
    expect(cell('extra__신규 점검항목', 1).col.enableSorting).toBe(false);
  });
});
