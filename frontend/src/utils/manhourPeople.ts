import type { ManhourPeopleOverrides, ManhourPersonInfo } from '@/types/manhour.types';

export interface PersonDraft { team: string; part: string }

/**
 * 관리자 명단 화면의 입력값 → 서버에 저장할 '고친 명단'(PUT은 이 명단 전체를 교체, 실적 엑셀 기준값은 서버가 따로 유지).
 * 저장 대상 = ① 이미 관리자가 고쳐 둔 사람(source=admin) ② 이번에 값을 바꾼 사람. 안 건드린 실적 기준·시험 줄은 안 보냄.
 * 팀·파트를 둘 다 비운 줄은 뺌 — 고쳐 둔 값을 비우면 실적 기준(없으면 미지정)으로 되돌아감.
 */
export const buildOverrides = (
  server: Record<string, ManhourPersonInfo>,
  draft: Record<string, PersonDraft>,
): ManhourPeopleOverrides => {
  const out: ManhourPeopleOverrides = {};
  for (const [name, d] of Object.entries(draft)) {
    const team = d.team.trim();
    const part = d.part.trim().replace(/^[①-⑳]\s*/, '');
    const s = server[name];
    const changed = !s || s.team !== team || s.part !== part;
    if (!(s?.source === 'admin' || changed)) continue;
    if (!team && !part) continue;
    out[name] = { team, part };
  }
  return out;
};

export interface PeoplePaste {
  entries: ManhourPeopleOverrides;
  /** 읽지 못한 줄 — "3행: …" */
  errors: string[];
}

const HEADER_CELLS = new Set(['이름', '성명', '담당자', '사원명', 'name']);

/**
 * 엑셀에서 복사한 명단 붙여넣기 → { 이름: { team, part } }.
 * 한 줄에 한 명, 열 순서는 **이름 · 팀 · 파트**. 구분은 탭(엑셀 복사), 쉼표, 세로선(|), 공백 두 칸 이상 —
 * 팀 이름에 공백이 있어("SW 기술교육팀") 공백 한 칸으로는 못 가름. 첫 줄이 머리글(이름·성명 등)이면 건너뜀.
 * 같은 이름이 두 번 나오면 나중 줄이 이긴다. 팀·파트가 비어도 이름만 있으면 '미지정'으로 들어감(관리자가 나중에 채움).
 */
export const parsePeoplePaste = (text: string): PeoplePaste => {
  const entries: ManhourPeopleOverrides = {};
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    // 앞쪽 탭은 지우지 않음 — 엑셀에서 이름 칸이 빈 줄("\t팀\t파트")이 팀 이름을 이름으로 읽히지 않게(앞 공백 문자만 정리)
    const line = raw.replace(/\s+$/, '').replace(/^[ 　]+/, '');
    if (!line.trim()) return;
    const cells = line.split(/\t|,|\||\s{2,}/).map(c => c.trim());
    const [name = '', team = '', part = ''] = cells;
    if (i === 0 && HEADER_CELLS.has(name.toLowerCase())) return;
    if (!name) { errors.push(`${i + 1}행: 이름이 비어 있습니다`); return; }
    if (name.length > 40 || team.length > 40 || part.length > 40) { errors.push(`${i + 1}행: 40자를 넘는 칸이 있습니다`); return; }
    if (!team && !part) { errors.push(`${i + 1}행: ${name} — 팀·파트가 없습니다(이름만 있는 줄은 건너뜀)`); return; }
    entries[name] = { team, part: part.replace(/^[①-⑳]\s*/, '') };
  });
  return { entries, errors };
};
