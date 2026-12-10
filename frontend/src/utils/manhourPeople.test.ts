import { describe, expect, it } from 'vitest';
import { buildOverrides, parsePeoplePaste } from './manhourPeople';
import type { ManhourPersonInfo } from '@/types/manhour.types';

const info = (team: string, part: string, source: ManhourPersonInfo['source']): ManhourPersonInfo => ({ team, part, source, ambiguous: false });

describe('buildOverrides', () => {
  const server = { 가: info('팀A', 'SW', 'perf'), 나: info('팀B', 'PM', 'admin'), 다: info('팀C', 'AI', 'demo') };

  it('안 건드린 실적 기준·시험 줄은 보내지 않고, 이미 고쳐 둔 사람(admin)은 그대로 유지한다', () => {
    const draft = { 가: { team: '팀A', part: 'SW' }, 나: { team: '팀B', part: 'PM' }, 다: { team: '팀C', part: 'AI' } };
    expect(buildOverrides(server, draft)).toEqual({ 나: { team: '팀B', part: 'PM' } });
  });

  it('값을 바꾼 사람과 새로 채운 미지정 사람은 보낸다 — 앞뒤 공백·파트 앞 원문자는 정리', () => {
    const draft = { 가: { team: ' 팀Z ', part: '⑥ PM' }, 새사람: { team: '팀A', part: '' }, 나: { team: '팀B', part: 'PM' } };
    expect(buildOverrides(server, draft)).toEqual({
      가: { team: '팀Z', part: 'PM' }, 새사람: { team: '팀A', part: '' }, 나: { team: '팀B', part: 'PM' },
    });
  });

  it('팀·파트를 둘 다 비운 줄은 뺀다 — 고쳐 둔 값을 비우면 실적 기준으로 되돌아감', () => {
    const draft = { 가: { team: '', part: '' }, 나: { team: '', part: '' }, 미지정: { team: '', part: '' } };
    expect(buildOverrides(server, draft)).toEqual({});
  });
});

describe('parsePeoplePaste', () => {
  it('엑셀에서 복사한 탭 구분 명단을 읽는다 — 팀 이름의 공백은 그대로', () => {
    const r = parsePeoplePaste('손호성\tSW 기술교육팀\tSW\n김덕기\t기술교육사업기획팀\tPM\n');
    expect(r.errors).toEqual([]);
    expect(r.entries).toEqual({
      손호성: { team: 'SW 기술교육팀', part: 'SW' },
      김덕기: { team: '기술교육사업기획팀', part: 'PM' },
    });
  });

  it('쉼표·세로선·공백 두 칸도 구분으로 쓴다', () => {
    const r = parsePeoplePaste('가,팀A,SW\n나|팀B|PM\n다  팀 C  AI');
    expect(r.entries).toEqual({ 가: { team: '팀A', part: 'SW' }, 나: { team: '팀B', part: 'PM' }, 다: { team: '팀 C', part: 'AI' } });
  });

  it('머리글 줄은 건너뛰고, 파트 앞 원문자는 뗀다', () => {
    const r = parsePeoplePaste('이름\t팀\t파트\n최성현\t기획팀\t⑥ PM');
    expect(r.entries).toEqual({ 최성현: { team: '기획팀', part: 'PM' } });
  });

  it('팀만 있는 줄도 받고, 팀·파트가 둘 다 없는 줄과 이름 없는 줄은 오류로 알린다', () => {
    const r = parsePeoplePaste('가\t팀A\n나\n\t팀B\tPM\n다\t팀C\tSW');
    expect(Object.keys(r.entries)).toEqual(['가', '다']);
    expect(r.entries.가).toEqual({ team: '팀A', part: '' });
    expect(r.errors).toEqual(['2행: 나 — 팀·파트가 없습니다(이름만 있는 줄은 건너뜀)', '3행: 이름이 비어 있습니다']);
  });

  it('같은 이름이 두 번이면 나중 줄이 이긴다 · 너무 긴 칸은 오류', () => {
    const r = parsePeoplePaste(`가\t팀A\tSW\n가\t팀B\tPM\n나\t${'x'.repeat(41)}\tSW`);
    expect(r.entries.가).toEqual({ team: '팀B', part: 'PM' });
    expect(r.errors).toEqual(['3행: 40자를 넘는 칸이 있습니다']);
  });

  it('빈 입력은 아무것도 없음', () => {
    expect(parsePeoplePaste('  \n\n')).toEqual({ entries: {}, errors: [] });
  });
});
