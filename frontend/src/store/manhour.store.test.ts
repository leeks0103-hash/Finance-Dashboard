import { beforeEach, describe, expect, it } from 'vitest';
import { useManhourStore } from './manhour.store';

const s = () => useManhourStore.getState();
const SW = ['SW', 'AIㆍDS', 'K뉴딜TF'];

describe('manhour.store — 팀·파트 칩은 경영실적과 같은 규칙', () => {
  beforeEach(() => { localStorage.clear(); useManhourStore.setState({ year: '2026', team: '', parts: [], initialized: false, who: '' }); });

  it('처음 한 번 파트를 전부 켜고, 다시 불러도 덮어쓰지 않는다', () => {
    s().initializeDefaults(['PM', 'SW']);
    expect(s()).toMatchObject({ parts: ['PM', 'SW'], initialized: true });
    s().togglePart('PM'); s().initializeDefaults(['PM', 'SW']);
    expect(s().parts).toEqual(['SW']);
  });

  it('팀 칩은 그 팀 소속 파트로 파트 선택을 바꾸고 담당자 선택은 풀린다', () => {
    s().initializeDefaults(['PM', ...SW]); s().setWho('김덕기');
    s().setTeam('SW 기술교육팀', SW);
    expect(s()).toMatchObject({ team: 'SW 기술교육팀', parts: SW, who: '' });
  });

  it('파트 칩은 여러 개를 켜고 끌 수 있다 — 끄면 담당자 선택도 풀린다', () => {
    s().initializeDefaults(['PM', ...SW]); s().setWho('김덕기');
    s().togglePart('PM'); s().togglePart('SW');
    expect(s().parts).toEqual(['AIㆍDS', 'K뉴딜TF']);
    expect(s().who).toBe('');
    s().togglePart('PM');
    expect(s().parts).toContain('PM');
  });

  it('범위 밖 담당자를 고르면 팀 칩과 파트(그 사람 파트 하나)가 그 사람 것으로 바뀐다', () => {
    s().initializeDefaults(['PM', ...SW]); s().setTeam('SW 기술교육팀', SW);
    s().setWho('어정인', '전동화/모빌리티 기술교육팀', '미래모빌리티');
    expect(s()).toMatchObject({ who: '어정인', team: '전동화/모빌리티 기술교육팀', parts: ['미래모빌리티'] });
  });

  it('범위 안 담당자를 고르면 팀·파트는 그대로', () => {
    s().initializeDefaults(['PM', ...SW]); s().setTeam('SW 기술교육팀', SW);
    s().setWho('이권성');
    expect(s()).toMatchObject({ who: '이권성', team: 'SW 기술교육팀', parts: SW });
  });

  it('막대로 팀·파트를 한 번에 맞추면 담당자 선택이 풀린다', () => {
    s().setWho('김덕기'); s().setScope('기획팀', ['PM']);
    expect(s()).toMatchObject({ team: '기획팀', parts: ['PM'], who: '' });
  });

  it('옵션에 없는 파트(연도를 바꾼 뒤의 유령 선택)는 정리한다', () => {
    s().initializeDefaults(['PM', 'SW', '옛파트']);
    s().pruneParts(['PM', 'SW']);
    expect(s().parts).toEqual(['PM', 'SW']);
  });

  it('연도를 바꾸면 담당자 선택이 풀린다 · reset은 연도를 남기고 파트를 다시 전부 켜게 한다', () => {
    s().setWho('김덕기'); s().setYear('2025');
    expect(s()).toMatchObject({ year: '2025', who: '' });
    s().initializeDefaults(['PM']); s().setTeam('기획팀', ['PM']); s().reset();
    expect(s()).toMatchObject({ year: '2025', team: '', parts: [], initialized: false, who: '' });
  });

  it('담당자는 저장하지 않는다(새로고침하면 풀림)', () => {
    s().setWho('김덕기'); s().setTeam('SW 기술교육팀', SW);
    const saved = JSON.parse(localStorage.getItem('manhour-filter-store') ?? '{}').state ?? {};
    expect(saved).not.toHaveProperty('who');
    expect(saved).toMatchObject({ team: 'SW 기술교육팀', parts: SW });
  });
});
