export type ExtractTarget = 'finance' | 'kpi' | 'manhour';

/** incremental=증분(기본, 바뀐 파일만) · force=초기화 없이 전체 재처리 · reset=출력 초기화 후 전체 재구축(파괴적) */
/** failed = 추출 현황에서 '실패'인 파일만 다시(DRM 파일은 로컬 사본으로 시도, 2026-10-01) */
/** selected = 고른 파일만 다시(그 파일 이름의 기존 행을 지우고 새로 넣음 — 덮어쓰기, 2026-10-19) */
/** cleanup = 삭제된 파일 정리 — PPT는 안 열고 원본 폴더에 없는 파일의 행만 지움(선택·실패 재추출은 이 정리를 안 함, 2026-12-09) */
export type ExtractMode = 'incremental' | 'force' | 'reset' | 'failed' | 'selected' | 'cleanup';

export interface ExtractStatus {
  running:     boolean;
  targets:     ExtractTarget[];
  mode:        ExtractMode | null;
  started_by:  string | null;
  started_at:  string | null;
  finished_at: string | null;
  ok:          boolean | null;
  message:     string;
  cancelled:   boolean;
  /** 결과 엑셀(재무·KPI)이 마지막으로 저장된 시각 "YYYY-MM-DD HH:MM" — 서버 재시작 뒤에도 남음 */
  last_extracted_at?: string | null;
}

/** 추출 현황(관리자용 기능 모달) — 원본 폴더의 파일 하나하나가 어떻게 처리됐는지.
 *  extracted=행 있음 / merged=행은 뽑았지만 같은 키를 쓰는 다른 파일 이름으로 남음 / no_table=표 없는 PPT /
 *  failed=열기 실패 / pending=아직 처리 안 됨 */
export type CoverageStatus = 'extracted' | 'merged' | 'no_table' | 'failed' | 'pending';

export interface CoverageItem {
  file:   string;
  status: CoverageStatus;
  /** 취합 시트에서 이 파일 이름으로 남은 행 수 */
  rows:   number;
  reason: string;
  /** 원본 처리 메시지(오류 코드 등) — 실패 항목만, 화면엔 툴팁으로만 */
  detail?: string;
  /** 마지막 처리 시각 */
  at:     string;
  /** 마지막 추출 뒤에 원본 PPT가 수정됨(원본 수정 시각 > 처리 시각) — 내용은 안 열어보고 날짜만 비교 */
  modified:    boolean;
  /** 원본 수정 시각 — modified일 때만 */
  modified_at: string;
  /** 숨김·시스템 속성이 붙은 파일 — 탐색기에서 안 보일 수 있음(구버전 서버면 없음) */
  hidden?: boolean;
}

export interface SourceCoverage {
  label:           string;
  /** 결과 엑셀을 읽었는지 — false면 숫자가 비어 있음(AIP 암호화로 COM까지 실패 등) */
  excel_ok:        boolean;
  /** 원본 폴더에서 이 추출이 대상으로 삼는 PPT 파일 수(스크립트와 같은 규칙) */
  folder_files:    number;
  counts:          Record<CoverageStatus, number>;
  /** 취합 시트 행 수 — 파일 수와 다른 게 정상(한 파일에 여러 행, 같은 키는 덮어씀) */
  rows_total:      number;
  /** 하위 폴더 두 곳 이상에 같은 이름으로 있는 파일 수(결과 엑셀에선 구분 안 됨) */
  duplicate_names: number;
  /** 추출 뒤에 원본이 수정된 파일 수(상태와 별개 표시 — counts엔 안 들어감) */
  modified_count:  number;
  /** 숨김·시스템 속성 파일 수(구버전 서버면 없음) */
  hidden_count?:   number;
  /** 결과 엑셀엔 있는데 폴더엔 없는 파일 */
  orphans:         string[];
  items:           CoverageItem[];
}

export interface ExtractCoverage {
  ok:          boolean;
  error?:      string;
  folder?:     string;
  scanned_at?: string;
  finance?:    SourceCoverage;
  kpi?:        SourceCoverage;
}
