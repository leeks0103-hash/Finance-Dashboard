import { useState } from 'react';
import { Button } from '@/components/ui';
import { useUiStore } from '@/store';
import { useFinMismatch } from '@/hooks/useFinMismatch';
import FinMismatchTableModal from './FinMismatchTableModal';

/** ≠ 아이콘 — "같아야 할 두 값이 다르다"(재무 불일치). 글자색(currentColor)을 따름 */
const NotEqualIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M3 5.8h10M3 10.2h10M10.4 2.6l-4.8 10.8" />
  </svg>
);

/**
 * 프로젝트 상세 표 제목줄의 "재무 불일치" 버튼(2026-12-07 요청, 재무 상세 바로 왼쪽) — 완료 프로젝트 중 실적현황 당월 추정 매출·직접원가가
 * 재무 이력(완료 보고)과 1,000원 이상 다른 건을 표 모달로 한눈에 봄. 예전엔 관리자 기능 > 데이터 탭에서만 볼 수 있었음(같은 FinMismatchTableModal·같은 API).
 * **관리자에게만 보임** — 서버(`/api/performance/fin-mismatch`)도 관리자 전용이라 일반 사용자는 그리지도, 조회하지도 않음(enabled=false).
 * 건수는 버튼 글자에(없으면 비활성 + 툴팁). 상태·모달을 스스로 들고 있어 쓰는 쪽은 toolbarExtra에 끼우기만 하면 됨
 */
const FinMismatchButton = () => {
  const isAdmin = useUiStore(s => s.adminAuthed);
  const [open, setOpen] = useState(false);
  const { rows, total, isLoading, isError, exportCsv } = useFinMismatch(isAdmin);
  if (!isAdmin) return null;

  const hint = isLoading ? '불일치 건을 확인하는 중입니다'
    : isError ? '불일치 목록을 불러오지 못했습니다'
    : !total ? '불일치 없음 — 완료 프로젝트의 실적현황과 재무 이력 금액이 모두 같습니다'
    : '완료인데 실적현황 매출·직접원가가 재무 이력(완료 보고)과 다른 프로젝트를 표로 한눈에 확인';

  return (
    <>
      <Button variant="ghost" size="sm" icon={<NotEqualIcon />}
        disabled={isLoading || isError || !total}
        onClick={() => setOpen(true)}
        title={hint}>
        {total > 0 ? `재무 불일치 ${total}건` : '재무 불일치'}
      </Button>
      {open && total > 0 && (
        <FinMismatchTableModal rows={rows} isLoading={isLoading} onExportCsv={() => void exportCsv()}
          onClose={() => setOpen(false)} />
      )}
    </>
  );
};

export default FinMismatchButton;
