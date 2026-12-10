import { sortParts } from './partOrder';

/**
 * 맨아워 담당자 명단의 팀·파트 선택지 — 하드코딩(2026-12-10 요청: 팀·파트 구성은 이미 다 알고 있으니 입력이 아니라 선택).
 * 표기는 실적 엑셀과 글자까지 같아야 한다(다르면 맨아워 탭의 팀·파트 칩이 같은 곳을 둘로 가름) —
 * 2026-12-10 실적 엑셀의 팀·파트 조합 그대로(파트의 원문자 ①~ 는 뗀 이름). 조직이 바뀌면 여기만 고칠 것.
 * K뉴딜TF는 세 팀에 모두 걸쳐 있음(실적 엑셀에서 팀마다 행이 따로).
 * 순서는 화면 고정 순서(utils/partOrder: 팀 = 사업기획 → 전동화/모빌리티 → SW, 파트 = PM → 신사업 → 전동화 → 미래모빌리티 → SW → AI → K뉴딜TF).
 */
export const MANHOUR_ORG: ReadonlyArray<{ team: string; parts: readonly string[] }> = [
  { team: '기술교육사업기획팀',        parts: ['PM', '신사업', 'K뉴딜TF'] },
  { team: '전동화/모빌리티 기술교육팀', parts: ['전동화ㆍ차량개발', '미래모빌리티', 'K뉴딜TF'] },
  { team: 'SW 기술교육팀',            parts: ['SW', 'AIㆍDS', 'K뉴딜TF'] },
];

export const MANHOUR_TEAMS: readonly string[] = MANHOUR_ORG.map(o => o.team);

/** 모든 팀의 파트(중복 없이, 고정 순서) — 팀이 아직 안 골라졌을 때의 파트 선택지 */
export const MANHOUR_ALL_PARTS: readonly string[] = sortParts([...new Set(MANHOUR_ORG.flatMap(o => o.parts))]);

/** 그 팀에서 고를 수 있는 파트. 팀이 비었거나 모르는 팀이면 전체 */
export const manhourPartsOf = (team: string): readonly string[] =>
  MANHOUR_ORG.find(o => o.team === team)?.parts ?? MANHOUR_ALL_PARTS;

/**
 * 셀렉트에 보일 선택지 — 고정 목록 + (현재 값이 목록에 없으면 그 값도 맨 뒤에).
 * 예전에 저장됐거나 붙여넣은 이름이 조용히 사라져 '미지정'처럼 보이는 걸 막는다(라벨에 "(목록에 없음)"을 붙여 드러냄)
 */
export const withCurrent = (base: readonly string[], current: string): { value: string; label: string }[] => {
  const out = base.map(v => ({ value: v, label: v }));
  const cur = current.trim();
  if (cur && !base.includes(cur)) out.push({ value: cur, label: `${cur} (목록에 없음)` });
  return out;
};

/** 팀을 바꿀 때 파트 — 새 팀에 없는 파트면 비움(다른 팀의 파트가 남아 엉뚱한 조합이 저장되는 것 방지). 새 팀이 비었으면 그대로 */
export const partAfterTeamChange = (nextTeam: string, part: string): string =>
  !nextTeam || manhourPartsOf(nextTeam).includes(part) ? part : '';
