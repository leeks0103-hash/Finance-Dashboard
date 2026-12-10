// 맨아워 탭 API 응답 타입 — 모양은 docs/api-spec.md "맨아워"와 manhour.py가 기준. 금액 단위는 원.
// 2026-12-10: 총매출·손익의 출처가 재무 PPT → **실적현황 엑셀**(프로젝트코드 매칭, 당월 추정 매출 BH · 경상손익 BF)로 바뀜. 직접원가는 안 씀(주석 처리 — 복구하려면 아래 `// 직접원가 주석 처리` 줄을 되살릴 것).
// 경상손익은 프로젝트 단위 값을 참여비율로 배분한 값이라 음수일 수 있다. 손익률(%)은 서버가 계산(가중평균).

/** 프로젝트 상태 — 앞일수록 우선(no_finance > name_mismatch > zero_revenue > bad_value > pct_sum > share_diff > ok). no_finance는 옛 이름 — 지금 뜻은 '실적 없음'(실적현황에서 코드를 못 찾음), name_mismatch = PPT·실적 프로젝트명이 거의 달라 코드 오타 의심, zero_revenue = 실적 매출 0원 */
export type ManhourStatus = 'ok' | 'share_diff' | 'pct_sum' | 'no_finance' | 'bad_value' | 'name_mismatch' | 'zero_revenue';

export interface ManhourFilter {
  year: string;
  team: string;
  /** 켜진 파트 칩 — 비면 파트 필터 없음(전부 켜진 경우도 안 보냄). 여러 개면 서버에 part를 반복해서 보냄 */
  parts: string[];
  /** 담당자 정확한 이름 — 비면 선택 안 함 */
  who: string;
}

export interface ManhourPerson {
  name: string;
  team: string;
  part: string;
  projects: number;
  /** 실적 엑셀에서 팀이 여럿으로 나온 사람 — 관리자가 명단에서 확인 */
  ambiguous: boolean;
}

export interface ManhourOptions {
  years: string[];
  teams: string[];
  parts_by_team: Record<string, string[]>;
  persons: ManhourPerson[];
  unassigned: string[];
  updated_at: string;
  /** 실제 추출 파일이 없어 시험 데이터를 보여 주는 중 */
  demo: boolean;
}

export interface ManhourBadProject {
  code: string;
  name: string;
  status: ManhourStatus;
  label: string;
}

export interface ManhourKpis {
  mode: 'scope' | 'person';
  revenue: number;
  /** 담당 경상손익 합 — 음수 가능 */
  profit: number;
  // 직접원가 주석 처리(2026-12-10) — 실적 기준으로 전환: direct_cost: number;
  mm: number;
  projects: number;
  people: number;
  /** 손익률(%) = 경상손익 ÷ 매출 × 100 (서버 계산, 가중평균) */
  profit_rate: number | null;
  // direct_cost_rate: number | null;
  rev_per_head: number | null;
  status_counts: Record<ManhourStatus, number>;
  bad_projects: ManhourBadProject[];
  valid_projects: number;
  // mode === 'person'일 때만
  rev_of_projects_pct?: number | null;
  participating_total_revenue?: number;
  stage_counts?: { stage: string; count: number }[];
  valid_lines?: number;
  lines?: number;
  share_diff_projects?: string[];
}

export interface ManhourChartRow {
  key: string;
  label: string;
  team: string;
  part: string;
  rev: number | null;
  profit: number | null;
  profit_rate: number | null;
  // dc: number | null;   // 직접원가 주석 처리(2026-12-10)
  mm: number | null;
  people: number;
  projects: number;
  code: string;
  stage: string;
  pct: number | null;
}

export interface ManhourRecon {
  rev_sum: number;
  project_total: number;
  diff: number;
  complete: boolean;
  /** 범위가 프로젝트 참여자를 다 포함할 때만 true/false, 아니면 null(범위 합계일 뿐) */
  ok: boolean | null;
  projects: number;
}

export interface ManhourCardBar {
  code: string;
  name: string;
  rev: number | null;
  profit: number | null;
  // dc: number | null;   // 직접원가 주석 처리(2026-12-10)
  pct: number | null;
  status: ManhourStatus;
}

export interface ManhourPersonCard {
  person: string;
  team: string;
  part: string;
  projects: number;
  mm: number | null;
  contribution: number | null;
  rev: number | null;
  profit: number | null;
  profit_rate: number | null;
  // dc: number | null;   // 직접원가 주석 처리(2026-12-10)
  bars: ManhourCardBar[];
}

export type ManhourLevel = 'team' | 'part' | 'person' | 'project';

export interface ManhourSummary {
  /** perf = 실적현황 기준월(총매출·경상손익의 출처) — 못 읽으면 null */
  base: {
    year: string; updated_at: string; empty: boolean; demo: boolean; perf: { year: number; month: number } | null;
    /** 모든 사람이 진행한 전체 프로젝트의 총매출·총 경상손익 — 연도만 적용(팀·파트·담당자 필터와 무관), 프로젝트마다 한 번씩. missing = 실적에 없어 금액에서 빠진 프로젝트 수 */
    all_projects: { projects: number; missing: number; total_revenue: number | null; total_profit: number | null };
  };
  level: ManhourLevel;
  kpis: ManhourKpis;
  chart: { rows: ManhourChartRow[]; recon: ManhourRecon };
  persons: ManhourPersonCard[];
  /** profit_max = 프로젝트 막대 경상손익 절대값의 최댓값(음수 막대 폭 계산용) */
  scale: { rev_max: number; profit_max: number /* dc_max: number — 직접원가 주석 처리 */ };
}

/** 1뎁스 — 담당자별 전 프로젝트 합산 */
export interface ManhourPersonRow {
  person: string;
  team: string;
  part: string;
  projects: number;
  period_start: string;
  period_end: string;
  mm_sum: number | null;
  /** 맨아워 비율(가중평균) = Σ담당 매출(맨아워 기준) ÷ Σ참여 프로젝트 총매출 — 맨아워 기준을 못 구하면 null */
  share_weighted: number | null;
  /** 맨아워 비율 단순 평균(비교용) = 프로젝트별 맨아워 비중의 평균 — 매출 가중 없음, 맨아워 비중을 못 구한 프로젝트가 있으면 null */
  share_simple: number | null;
  pct_weighted: number | null;
  /** 참여비율 단순 평균(비교용) = 프로젝트별 참여비율의 평균 — 매출 가중 없음, 실적 매출이 없는 프로젝트는 제외 */
  pct_simple: number | null;
  /** 참여한 프로젝트 자체의 총매출·경상손익 합(참여비율·맨아워 미적용) — 실적에 없는 프로젝트는 빠지고 전부 없으면 null */
  total_rev: number | null;
  total_profit: number | null;
  // total_dc: number | null;   // 직접원가 주석 처리(2026-12-10)
  rev: number | null;
  /** 맨아워 기준 개인 총 담당 매출·경상손익(프로젝트별 맨아워 비중으로 계산해 합산) — 참여자 맨아워가 빈 프로젝트가 있으면 null */
  rev_mm: number | null;
  profit_mm: number | null;
  profit: number | null;
  profit_rate: number | null;
  // dc: number | null;
  bad_projects: number;
  share_diff_projects: number;
}

export interface ManhourBasis {
  total_revenue: number | null;
  total_profit: number | null;
  profit_rate: number | null;
  // direct_cost: number | null;   // 직접원가 주석 처리(2026-12-10)
  pct: number | null;
  mm: number | null;
  share: number | null;
  pct_sum: number;
  mm_sum: number;
  rev_sum: number | null;
  rev_ok: boolean;
  status: ManhourStatus;
  status_label: string;
  /** 실적현황 출처 — 프로젝트코드로 매칭한 매출행(여러 행이면 합) */
  perf_progress: string;
  perf_rows: number;
  perf_year: number | null;
  perf_month: number | null;
  perf_name: string;
  /** 서버가 정한 상태의 사유(정상이면 빈 문자열) — 화면에 그대로 보여 줌 */
  issue: string;
  /** 참여비율 합이 100%(허용 오차 안)인지 — 서버 판정 */
  pct_ok: boolean;
  /** PPT 프로젝트명 / 실적 프로젝트명과의 유사도(0~1, 비교 불가면 null) / 이름이 많이 달라 참고 표시할지 */
  ppt_name: string;
  name_sim: number | null;
  name_hint: boolean;
  // 재무 PPT 출처(finance_stage·finance_file·finance_history·finance_history_count)·direct_cost_zero — 주석 처리(2026-12-10)
  manhour_file: string;
  manhour_stage: string;
  manhour_other_files: number;
}

/** 2뎁스 — 그 사람이 참여한 프로젝트별 */
export interface ManhourProjectRow {
  code: string;
  project_name: string;
  stage: string;
  task: string;
  period: string;
  start: string;
  end: string;
  mm: number | null;
  pct: number | null;
  share: number | null;
  share_diff: boolean;
  rev: number | null;
  profit: number | null;
  profit_rate: number | null;
  // dc: number | null;   // 직접원가 주석 처리(2026-12-10)
  note: string;
  status: ManhourStatus;
  status_label: string;
  project_key: string;
  basis: ManhourBasis;
}

export interface ManhourDiffPerson {
  person: string;
  team: string;
  part: string;
  mm: number | null;
  share: number | null;
  pct: number | null;
  rev_by_pct: number | null;
  rev_by_mm: number | null;
  diff: number | null;
  profit_by_pct: number | null;
  profit_by_mm: number | null;
  profit_diff: number | null;
  share_diff: boolean;
}

export interface ManhourDiff {
  code: string;
  project_name: string;
  status: ManhourStatus;
  status_label: string;
  issue: string;
  total_revenue: number | null;
  total_profit: number | null;
  mm_sum: number;
  pct_sum: number;
  people: ManhourDiffPerson[];
  totals: { rev_by_pct: number; rev_by_mm: number; profit_by_pct: number | null; profit_by_mm: number | null };
}

/** 담당자 팀·파트 명단(결정 4) — source: perf = 실적 엑셀 기준, admin = 관리자가 고친 값, demo = 시험 데이터 */
export interface ManhourPersonInfo {
  team: string;
  part: string;
  source: 'perf' | 'admin' | 'demo';
  ambiguous: boolean;
}

export interface ManhourPeopleResponse {
  people: Record<string, ManhourPersonInfo>;
  /** 맨아워 표에 나오지만 팀·파트가 없는 이름 */
  unassigned: string[];
}

export type ManhourPeopleOverrides = Record<string, { team: string; part: string }>;
