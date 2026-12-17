import client from './client';
import { authHeaders } from './extract.api';

/** 업데이트 요청 알림 메일(서버 data/request_mail.json, 2026-12-17) — 요청이 오면 서버 PC Outlook 기본 계정 본인에게 메일 한 통. 기본 켜짐 */
export interface RequestMailLast {
  /** 마지막 발송 시도 시각 "YYYY-MM-DD HH:MM:SS" */
  at: string;
  ok: boolean;
  /** 성공이면 "발송 완료", 실패면 사유(받는 주소는 안 남김) */
  message: string;
  file: string;
}

export interface RequestMailResponse {
  ok: boolean;
  enabled: boolean;
  /** 한 번도 안 보냈으면 null */
  last: RequestMailLast | null;
}

export const getRequestMail = (): Promise<RequestMailResponse> =>
  client.get<RequestMailResponse>('/settings/request-mail', { headers: authHeaders() }).then(r => r.data);

/** 관리자만 — 켬/끔. 응답은 조회와 같은 모양 */
export const putRequestMail = (enabled: boolean): Promise<RequestMailResponse> =>
  client.put<RequestMailResponse>('/settings/request-mail', { enabled }, { headers: authHeaders() }).then(r => r.data);
