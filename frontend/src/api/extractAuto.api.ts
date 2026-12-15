import client from './client';
import { authHeaders } from './extract.api';

/** PPT 자동 추출 일정(서버 data/extract_auto_settings.json, 2026-12-15) — 기본 꺼짐, 정해진 시각에 재무·KPI·맨아워 '증분' 추출을 서버가 대신 실행 */
export interface ExtractAutoSettings {
  enabled: boolean;
  /** 실행하는 요일 — 0=월 … 6=일 */
  days: number[];
  /** 실행 시각 "HH:MM"(24시간제) 1~2개 */
  times: string[];
}

export interface ExtractAutoState {
  /** 마지막으로 시작한 예정 시각 "YYYY-MM-DD HH:MM" — 한 번도 안 돌았으면 null */
  last_slot: string | null;
  started_at: string | null;
  finished_at: string | null;
  /** 끝났을 때만 true/false, 진행 중·기록 없음이면 null */
  ok: boolean | null;
  message: string;
}

export interface ExtractAutoResponse {
  ok: boolean;
  settings: ExtractAutoSettings;
  state: ExtractAutoState;
  /** 다음 예정 시각 "YYYY-MM-DD HH:MM"(서버 계산) — 끔이면 null */
  next_run: string | null;
}

export const getExtractAuto = (): Promise<ExtractAutoResponse> =>
  client.get<ExtractAutoResponse>('/settings/extract-auto', { headers: authHeaders() }).then(r => r.data);

/** 관리자만 — 바꾼 항목만 보내면 나머지는 서버 값 유지. 응답은 조회와 같은 모양 */
export const putExtractAuto = (patch: Partial<ExtractAutoSettings>): Promise<ExtractAutoResponse> =>
  client.put<ExtractAutoResponse>('/settings/extract-auto', patch, { headers: authHeaders() }).then(r => r.data);
