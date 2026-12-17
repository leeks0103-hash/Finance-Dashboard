import { Toggle } from '@/components/ui';
import { useRequestMailViewModel } from '@/hooks/viewmodels/useRequestMailViewModel';
import sections from './AdminSections.module.css';
import styles from './AdminNotificationPanel.module.css';

/**
 * 업데이트 요청 메일(2026-12-17 요청) — 사용자가 '업데이트 요청'을 남기면 서버가 이 서버 PC의 Outlook 기본 계정(보통 본인)으로
 * 메일 한 통을 보냄. 상단 바 노란 "!"는 대시보드를 열어 봐야만 보여서 자리를 비운 사이 온 요청을 놓치지 않으려는 것. 기본 켜짐, 여기서 끔.
 * 같은 파일은 10분에 한 번만 보냄(서버 request_mail.DEDUPE_SEC). 마지막 발송 결과를 보여 줘 Outlook 문제로 조용히 실패해도 알아볼 수 있음
 */
const RequestMailCard = () => {
  const vm = useRequestMailViewModel();

  if (vm.loadFailed) {
    return <span className={sections.error}>업데이트 요청 메일 설정을 불러오지 못했습니다. 서버를 최신 코드로 재시작했는지(python dashboard_manager.py --start) 확인해 주세요</span>;
  }
  if (vm.enabled === undefined) return <span className={sections.hint}>불러오는 중…</span>;

  return (
    <section className={sections.group}>
      <div className={sections.labelRow}>
        <span className={sections.label}>업데이트 요청 메일</span>
        <span className={sections.lastRun}>{vm.enabled ? '켜짐' : '꺼짐'}</span>
      </div>

      <div className={styles.toggleRow}>
        <div className={sections.toggleText}>
          <span className={styles.rowLabel}>요청이 오면 메일로 알림</span>
          <span className={sections.toggleDesc}>
            누가 PPT '업데이트 요청'을 남기면 서버 PC의 Outlook 기본 계정(보통 본인)으로 메일 한 통을 보냅니다.
            같은 파일은 10분에 한 번만 보내며, 서버 PC에서 Outlook이 켜져 있어야 합니다. 끄면 상단 바의 노란 "!"로만 알립니다
          </span>
        </div>
        <Toggle checked={vm.enabled} onChange={() => vm.setEnabled(!vm.enabled)} disabled={vm.saving} />
      </div>

      <span className={sections.hint}>
        {vm.saveError
          ? <span className={sections.error}>{vm.saveError}</span>
          : vm.lastText
            ? <>마지막 발송: <span className={vm.lastOk ? undefined : sections.error}>{vm.lastText}</span></>
            : '아직 보낸 메일이 없습니다'}
      </span>
    </section>
  );
};

export default RequestMailCard;
