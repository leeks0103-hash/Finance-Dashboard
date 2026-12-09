import client from './client';

export interface DataHealthRow {
  file: string;
  finance_codes: string[];
  kpi_codes: string[];
  /** 한쪽 코드가 아직 '생성 예정'류 — 오류 아님, 관리자 응답에만 들어옴 */
  pending?: boolean;
  /** 원본 폴더에 이 파일이 이미 없음(삭제·이름 변경) — 옛 행이 남아서 걸린 것. 관리자가 추출 현황에서 '삭제된 파일 정리'(2026-12-09) */
  missing?: boolean;
}

/**
 * 서로 다른 PPT가 같은 (코드/연도/단계) 키를 공유해서 한쪽이 덮어써진 경우.
 * 덮어써진 파일은 취합 시트에 자기 이름으로 된 행이 아예 안 남아서 위 rows(파일명 기준
 * 재무↔KPI 비교)로는 절대 안 잡힘 — 추출 시점에 기록된 걸 따로 받아온다
 */
export interface DataHealthConflict {
  source: string;    // '재무' | 'KPI'
  code:   string;
  /** 이 코드를 공유하는 PPT 파일들 (2개 이상) */
  files:  string[];
  /** 자동 분류 — 'needs_review'(진짜 확인 필요) | 'likely_same_project'(한 파일에 여러
   *  프로젝트가 있고 배치 보고서 제목만 단계마다 바뀐 것으로 추정, 오탐 가능성 높음) */
  verdict?: 'needs_review' | 'likely_same_project';
  /** verdict 판단 근거 (예: "파트·매출 금액이 파일 간 일관됨") */
  reason?:  string;
  /** 코드가 '생성 예정'류 — 오류 아님, 관리자 응답에만 들어옴 */
  pending?: boolean;
}

/**
 * "완료" 단계 보고서인데 매출·직접원가 외(지출/인건비/공통원가/경상이익/이익율) 값이
 * 들어있는 파일 — 그 항목들은 완료 PPT 양식상 원래 비어있어야 함(담당자 정책, 2026-09-21).
 * PPT가 아직 안 고쳐졌거나 오입력일 가능성이 높아 확인 대상.
 */
export interface DataHealthFinishedAnomaly {
  project_code: string;
  part:         string;
  filename:     string;
  /** 원본 폴더에 이 파일이 이미 없음(삭제·이름 변경) */
  missing?:     boolean;
  /** 채워져 있으면 안 되는데 값이 들어간 필드들 */
  fields: { label: string; value: number }[];
}

/**
 * '코드충돌' 시트를 openpyxl·Excel COM 둘 다로 못 읽은 추출 엑셀 — 이 경우 conflicts에서
 * 그쪽 충돌 건이 통째로 빠지므로 "0건"과 구분해 따로 알린다(2026-09-28)
 */
export interface DataHealthReadFailure {
  source: string;   // '재무' | 'KPI'
  file:   string;   // 엑셀 파일명
}

/** 담당자가 PPT를 고친 뒤 누른 '수정 완료' 표시 — 그 뒤 재추출되면 서버가 저절로 지움(2026-10-20) */
export interface DataHealthAck {
  at: string;   // YYYY-MM-DD HH:MM:SS
  by: string;   // 누른 사람 이름(로그인 안 했으면 빈 값)
}

/**
 * 관리자가 '예외 처리'한 파일 — 빨간 "!"에서는 빠지고 관리자 응답에만 남음(2026-11-10).
 * 이상의 내용이 바뀌면(PPT가 고쳐짐) 서버가 저절로 풀어 다시 "!"가 뜸
 */
export interface DataHealthExcepted {
  file:    string;
  /** 예외 처리된 이상의 내용(사람이 읽는 문구) */
  issues:  string[];
  by:      string;   // 처리한 관리자
  at:      string;   // YYYY-MM-DD HH:MM:SS
  reason?: string;
}

export interface DataHealthResponse {
  /** 파일명 → 수정 완료 표시. 구버전 서버면 없음 */
  acks?: Record<string, DataHealthAck>;
  /** 관리자 응답에만 — 예외 처리된 이상(빨간 "!"·count에는 안 들어감). 구버전 서버·일반 사용자면 없음/빈 목록 */
  excepted?: DataHealthExcepted[];
  count: number;
  rows: DataHealthRow[];
  conflicts: DataHealthConflict[];
  finished_anomalies: DataHealthFinishedAnomaly[];
  /** 서버가 아직 이 필드를 모르는 구버전이면 없음 */
  read_failures?: DataHealthReadFailure[];
}

/** KPI ↔ 재무 데이터가 같은 파일에서 서로 다른 프로젝트코드를 뽑아낸 경우 + 코드 충돌 목록 */
export const getDataHealth = (): Promise<DataHealthResponse> =>
  client.get<DataHealthResponse>('/data-health').then(r => r.data);

/** '수정 완료' 표시(done=true) / 취소(false) — 응답은 바뀐 뒤의 전체 표시 */
export const ackDataHealth = (file: string, done: boolean): Promise<{ ok: boolean; acks: Record<string, DataHealthAck> }> =>
  client.post('/data-health/ack', { file, done }).then(r => r.data);

/** **관리자** 예외 처리(done=true) / 해제(false) — 한 번에 여러 파일(코드 충돌은 관련 파일 전부) */
export const exceptDataHealth = (files: string[], done: boolean): Promise<{ ok: boolean; error?: string }> =>
  client.post('/data-health/exception', { files, done }).then(r => r.data);
