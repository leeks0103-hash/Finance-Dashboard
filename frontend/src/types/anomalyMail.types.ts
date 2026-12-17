/** 관리자 기능 > 데이터 이상 안내 메일(2026-12-16) — 서버 anomaly_mail.py. 1차 유형 = 재무↔KPI 프로젝트코드 불일치 */
export interface AnomalyMailFile {
  file: string;
  /** 재무 표의 프로젝트 코드(파일에 둘 이상일 수 있음) — 없으면 빈 배열 */
  finance_codes: string[];
  kpi_codes: string[];
  /** KPI 쪽이 아직 코드 미발급('생성 필요')인 건 */
  pending: boolean;
  /** 담당자가 '수정 완료'를 표시한 건 — 목록엔 남고 기본으로 체크하지 않음 */
  acked: boolean;
  /** 같은 이상 내용으로 이미 안내 메일을 보냈으면 그 기록(이상 내용이 바뀌면 null) */
  sent: { at: string; to: string } | null;
}

export interface AnomalyMailGroup {
  /** 확정 담당자는 `owner:이름`, 미확정은 파일마다 `file:파일명` */
  key: string;
  /** 서버가 정한 담당자(지난번 보낸 사람 > 실적현황 담당자) — 못 정하면 null */
  owner: { name: string; mail: string } | null;
  /** 담당자를 어떻게 정했는지 / 왜 직접 지정해야 하는지 */
  note: string;
  /** 지난번 그 파일로 보낼 때 쓴 호칭(매니저님 등) — 없으면 빈 값(기본 '님') */
  title: string;
  /** 지난번 그 파일로 보낼 때 참조(CC)로 넣은 사람 이름들 — 없으면 빈 배열 */
  cc: string[];
  /** 실적현황에서 찾은 담당자 이름 — 명단에 없는 사람도 포함, 추천 버튼으로 보임 */
  candidates: string[];
  files: AnomalyMailFile[];
}

export interface AnomalyMailContact { name: string; mail: string }

export interface AnomalyMailList {
  ok: boolean;
  /** 이 서버 PC Outlook 기본 계정 = 보내는 사람 */
  sender: string | null;
  sender_error: string | null;
  /** 로그인한 관리자의 이름 — '보낸 사람' 칸의 기본값(명단에서도 못 찾으면 빈 값 — 직접 입력해야 보낼 수 있음) */
  sender_name: string;
  /** 메일 서두 문구 — {받는사람}·{보낸사람} 자리가 든 그대로(서버가 값을 채워 보냄) */
  intro: string;
  /** 비어 있으면 메일을 못 보내는 자리 이름들 */
  required: string[];
  groups: AnomalyMailGroup[];
  contacts: AnomalyMailContact[];
  /** 실적 엑셀·명단을 못 읽은 이유 등 — 담당자 자동 지정이 안 되는 원인 */
  errors: string[];
}

export interface AnomalyMailRequest {
  /** 받는 사람 이름 — 주소는 서버가 찾음(명단에 있으면 명단, 없으면 Outlook 주소록, 주소를 보내지 않음). 필수 */
  owner: string;
  /** 호칭(직급) — 명단에 직급이 없어 직접 적음. 비우면 '님' */
  title?: string;
  /** 참조(CC) 이름들 — 받는 사람처럼 이름만(주소는 서버가 명단·Outlook 주소록에서 찾음). 없으면 빈 배열 */
  cc: string[];
  /** 보낸 사람 이름(메일 첫 줄에 들어감). 필수 — 비어 있으면 서버가 거절 */
  sender: string;
  files: string[];
}

export interface AnomalyMailSendBody extends AnomalyMailRequest {
  /** 임시보관함에만 저장(보내지 않음·기록 안 함) — 서식·받는 사람 시험용 */
  draft?: boolean;
  /** 같은 내용으로 이미 보낸 파일을 다시 보낼 때 */
  resend?: boolean;
}

export interface AnomalyMailCc { name: string; mail: string; source: string }

export interface AnomalyMailPreview {
  ok: boolean;
  to: string;
  /** 참조로 들어갈 사람과 찾은 주소(중복 주소는 서버가 뺌) */
  cc: AnomalyMailCc[];
  /** 받는 사람 주소를 어디서 찾았는지 — '명단' 또는 'Outlook 주소록' */
  source: string;
  owner: string;
  title: string;
  sender: string;
  subject: string;
  /** 서버가 값을 이스케이프해 만든 HTML 표 — iframe(sandbox)로만 보여 줌 */
  html: string;
  text: string;
  count: number;
}

export interface AnomalyMailSendResult {
  ok: boolean;
  draft: boolean;
  sent_at: string | null;
  to: string;
  count: number;
}
