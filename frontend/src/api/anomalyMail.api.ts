import client from './client';
import type { AnomalyMailList, AnomalyMailPreview, AnomalyMailRequest, AnomalyMailSendBody, AnomalyMailSendResult } from '@/types/anomalyMail.types';

/** 관리자 — 담당자별 이상 목록·명단·보내는 계정(Outlook 확인이 있어 조금 걸릴 수 있음) */
export const getAnomalyMail = (): Promise<AnomalyMailList> =>
  client.get('/anomaly-mail', { timeout: 60_000 }).then(r => r.data);

/** 관리자 — 그 담당자에게 갈 메일 그대로 */
export const previewAnomalyMail = (body: AnomalyMailRequest): Promise<AnomalyMailPreview> =>
  client.post('/anomaly-mail/preview', body).then(r => r.data);

/** 관리자 — 한 사람에게 한 통(서버가 지금 데이터로 이상을 다시 확인한 뒤 보냄) */
export const sendAnomalyMail = (body: AnomalyMailSendBody): Promise<AnomalyMailSendResult> =>
  client.post('/anomaly-mail/send', body, { timeout: 60_000 }).then(r => r.data);
