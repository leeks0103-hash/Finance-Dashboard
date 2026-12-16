export type KpiAccent = 'brand' | 'profit' | 'loss' | 'warn' | 'purple';

export interface Filters {
  years: string[];
  parts: string[];
  stages: string[];
}

export interface Project {
  _row_num:     number;
  project_code: string;
  year: string;
  part: string;
  stage: string;
  revenue: number;
  expenditure: number;
  direct_cost: number;
  labor_cost: number;
  overhead: number;
  operating_profit: number;
  profit_rate: number;
  note: string;
  filename: string;
  processed_at: string;
  reflected_at: string;
  missed_bid_reason?: string;
}

export interface PartStats {
  revenue: number;
  expenditure: number;
  profit: number;
  count: number;
  // by_part 전용 — by_stage는 채워지지 않음
  direct_cost?: number;
  labor_cost?: number;
  overhead?: number;
  /** 파트 이익율(%) = profit ÷ revenue × 100. 매출 0 이하면 null. 백엔드 계산 */
  profit_rate?: number | null;
}

export interface CostBreakdown {
  direct_cost: number;
  labor_cost: number;
  overhead: number;
}

export interface Summary {
  total_revenue: number;
  total_expenditure: number;
  total_profit: number;
  avg_profit_rate: number;
  count: number;
  by_part: Record<string, PartStats>;
  by_stage?: Record<string, PartStats>;
  cost_breakdown: CostBreakdown;
  /** 지출률(%) = 지출 ÷ 매출 × 100. 매출 0 이하면 null. 백엔드 계산 */
  expense_ratio?: number | null;
  /** 실질 이익율(%) = 경상이익 ÷ 매출 × 100. 매출 0 이하면 null. 백엔드 계산 */
  profit_ratio?: number | null;
  /** "최고 {파트} +{gap}%p" — 파트 이익율 편차 라벨. 백엔드 계산 */
  avg_rate_trend?: string | null;
  loaded_at?: string | null;
}

export type CommentType = 'positive' | 'info' | 'neutral' | 'warning';

export interface Comment {
  type: CommentType;
  icon: string;
  text: string;
  /** 특정 프로젝트를 가리키는 코멘트만 존재 — 있으면 프로젝트명 클릭 가능 (실적 인사이트에서 사용) */
  project_code?: string;
  project_name?: string;
}

export interface ProjectRow {
  project_code: string;
  part: string;
  stage: string;
  revenue: number;
  operating_profit: number;
  profit_rate: number;
}

export interface Insights {
  top: ProjectRow[];
  risk: ProjectRow[];
  comments: Comment[];
}

/** 재무/실적현황 인사이트 순위 리스트 한 행 — 인사이트 순위 리스트 공용 표시 단위 */
export interface InsightRow {
  key:         string;
  displayCode: string;
  part:        string;
  value:       string;
  valueColor?: string;
  subValue?:   string;
}

// M-6: discriminated union — TypeScript가 ok:true/false 분기를 타입 안전하게 처리
export type ReloadResponse =
  | { ok: true;  loaded_at: string; count: number; corrected_rows: number }
  | { ok: false; error: string };

export interface PagedResponse<T> {
  data:  T[];
  total: number;
  /** 프로젝트 상세(/performance/data)만 — 실적 엑셀에 새로 생겨 코드 수정 없이 자동 추가된 열(2026-12-16). 값은 행의 `key` 필드에 그대로 */
  extra_cols?: { key: string; label: string }[];
}

export interface PageParams {
  page:     number;
  pageSize: number;
  search:   string;
  /** 검색 대상 컬럼 — 미지정("") 시 기존처럼 전체 컬럼 대상 검색 */
  field?:   string;
  /** 표 자체의 보고단계 필터(셀렉트) — 값이 있으면 전역 필터의 stages 대신 이 단계 하나만 조회 */
  stage?:   string;
  /** 표 자체의 팀·파트 필터(셀렉트) — 값이 있으면 전역 필터의 parts 대신 이 파트들만 조회 */
  parts?:   string[];
  /** 전체 기준 정렬 — 서버가 페이지를 자르기 전에 정렬(머리글 클릭, 2026-10-02) */
  sortBy?:  string;
  sortDir?: 'asc' | 'desc';
}
