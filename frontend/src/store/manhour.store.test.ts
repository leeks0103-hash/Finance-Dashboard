import { beforeEach, describe, expect, it } from 'vitest';
import { useManhourStore } from './manhour.store';

const s = () => useManhourStore.getState();

describe('manhour.store', () => {
  beforeEach(() => { localStorage.clear(); useManhourStore.setState({ year: '2026', team: '', part: '', who: '' }); });

  it('팀을 바꾸면 파트·담당자 선택이 풀린다', () => {
    s().setPart('PM'); s().setWho('김덕기');
    s().setTeam('SW 기술교육팀');
    expect(s()).toMatchObject({ team: 'SW 기술교육팀', part: '', who: '' });
  });

  it('파트를 바꾸면 담당자 선택이 풀린다', () => {
    s().setWho('김덕기'); s().setPart('SW');
    expect(s()).toMatchObject({ part: 'SW', who: '' });
  });

  it('범위 밖 담당자를 고르면 팀·파트 칩이 그 사람 것으로 바뀐다', () => {
    s().setTeam('SW 기술교육팀');
    s().setWho('어정인', '전동화/모빌리티 기술교육팀', '미래모빌리티');
    expect(s()).toMatchObject({ who: '어정인', team: '전동화/모빌리티 기술교육팀', part: '미래모빌리티' });
  });

  it('범위 안 담당자를 고르면 팀·파트는 그대로', () => {
    s().setTeam('SW 기술교육팀'); s().setPart('SW');
    s().setWho('이권성');
    expect(s()).toMatchObject({ who: '이권성', team: 'SW 기술교육팀', part: 'SW' });
  });

  it('연도를 바꾸면 담당자 선택이 풀린다 · reset은 연도를 남긴다', () => {
    s().setWho('김덕기'); s().setYear('2025');
    expect(s()).toMatchObject({ year: '2025', who: '' });
    s().setTeam('SW 기술교육팀'); s().reset();
    expect(s()).toMatchObject({ year: '2025', team: '', part: '', who: '' });
  });

  it('담당자는 저장하지 않는다(새로고침하면 풀림)', () => {
    s().setWho('김덕기'); s().setTeam('SW 기술교육팀');
    const saved = JSON.parse(localStorage.getItem('manhour-filter-store') ?? '{}').state ?? {};
    expect(saved).not.toHaveProperty('who');
    expect(saved).toMatchObject({ team: 'SW 기술교육팀' });
  });
});
