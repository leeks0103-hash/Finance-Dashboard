import { Modal } from '@/components/ui';
import type { AnomalyMailPreview } from '@/types/anomalyMail.types';
import styles from './AnomalyMailPreviewModal.module.css';

interface Props {
  preview: AnomalyMailPreview;
  /** 보내는 사람 표기 — Outlook 기본 계정 */
  sender: string | null;
  onClose: () => void;
}

/**
 * 데이터 이상 안내 메일 미리보기(2026-12-16) — 서버가 실제로 보낼 때와 같은 함수로 만든 메일(HTML 표)을 Outlook 메일처럼 보여 줌.
 * 본문은 sandbox iframe으로만 그림(스크립트·외부 요청 차단, 이 화면의 스타일과도 분리) — 값은 서버에서 이미 이스케이프됨
 */
const AnomalyMailPreviewModal = ({ preview, sender, onClose }: Props) => (
  <Modal title="메일 미리보기" sub="실제로 보낼 때와 같은 내용입니다" width="min(900px, 94vw)" onClose={onClose}>
    <div className={styles.mail}>
      <dl className={styles.head}>
        <dt>보낸 사람</dt><dd>{preview.sender} <span className={styles.none}>({sender ?? 'Outlook 기본 계정'})</span></dd>
        <dt>받는 사람</dt><dd>{preview.owner}{preview.title ? ` ${preview.title}` : '님'} &lt;{preview.to}&gt; <span className={styles.none}>({preview.source}에서 찾은 주소)</span></dd>
        {(preview.cc?.length ?? 0) > 0 && (
          <>
            <dt>참조</dt>
            <dd>{(preview.cc ?? []).map(c => <span key={c.mail}>{c.name} &lt;{c.mail}&gt; <span className={styles.none}>({c.source})</span>{' '}</span>)}</dd>
          </>
        )}
        <dt>제목</dt><dd className={styles.subject}>{preview.subject}</dd>
        <dt>파일</dt><dd>{preview.count}건</dd>
      </dl>
      <iframe className={styles.body} title="메일 본문" sandbox="" srcDoc={preview.html} />
    </div>
  </Modal>
);

export default AnomalyMailPreviewModal;
