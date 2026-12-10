import { describe, expect, it } from 'vitest';
import { MANHOUR_ALL_PARTS, MANHOUR_ORG, MANHOUR_TEAMS, manhourPartsOf, partAfterTeamChange, withCurrent } from './manhourOrg';
import { sortParts, sortTeams } from './partOrder';

describe('MANHOUR_ORG 고정 팀·파트', () => {
  it('팀 3개·파트 7개, K뉴딜TF는 세 팀 모두에 있다', () => {
    expect(MANHOUR_TEAMS).toHaveLength(3);
    expect(MANHOUR_ALL_PARTS).toHaveLength(7);
    expect(MANHOUR_ORG.every(o => o.parts.includes('K뉴딜TF'))).toBe(true);
  });

  it('화면 고정 순서(utils/partOrder)와 같은 순서다 — 순서가 어긋나면 칩과 선택지가 다르게 보임', () => {
    expect([...MANHOUR_TEAMS]).toEqual(sortTeams([...MANHOUR_TEAMS]));
    expect([...MANHOUR_ALL_PARTS]).toEqual(sortParts([...MANHOUR_ALL_PARTS]));
    for (const o of MANHOUR_ORG) expect([...o.parts]).toEqual(sortParts([...o.parts]));
  });

  it('팀을 고르면 그 팀의 파트만, 팀이 비었거나 모르는 팀이면 전체 파트', () => {
    expect(manhourPartsOf('SW 기술교육팀')).toEqual(['SW', 'AIㆍDS', 'K뉴딜TF']);
    expect(manhourPartsOf('')).toEqual(MANHOUR_ALL_PARTS);
    expect(manhourPartsOf('없는 팀')).toEqual(MANHOUR_ALL_PARTS);
  });
});

describe('withCurrent', () => {
  it('현재 값이 목록에 있으면 그대로, 없으면 "(목록에 없음)"으로 뒤에 덧붙인다', () => {
    expect(withCurrent(['A', 'B'], 'B').map(o => o.value)).toEqual(['A', 'B']);
    expect(withCurrent(['A', 'B'], 'Z')).toEqual([{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }, { value: 'Z', label: 'Z (목록에 없음)' }]);
    expect(withCurrent(['A'], '  ').map(o => o.value)).toEqual(['A']);
  });
});

describe('partAfterTeamChange', () => {
  it('새 팀에 없는 파트는 비우고, 있는 파트·빈 팀은 그대로 둔다', () => {
    expect(partAfterTeamChange('기술교육사업기획팀', 'SW')).toBe('');
    expect(partAfterTeamChange('기술교육사업기획팀', 'PM')).toBe('PM');
    expect(partAfterTeamChange('SW 기술교육팀', 'K뉴딜TF')).toBe('K뉴딜TF');   // 세 팀 공통
    expect(partAfterTeamChange('', 'SW')).toBe('SW');
  });
});
