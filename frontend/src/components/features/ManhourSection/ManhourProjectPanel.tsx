import { useMemo } from 'react';
import { createColumnHelper } from '@tanstack/react-table';
import { Button, CopyText, DataTable, Spinner } from '@/components/ui';
import FinancePanelShell from '@/components/features/PerformanceTable/FinancePanelShell';
import { useManhourProjectsViewModel } from '@/hooks/viewmodels/useManhourDetailViewModel';
import { useUiStore } from '@/store';
import { formatBillionOrRaw, formatHeadcount, wonTitle } from '@/utils/format';   // 손익률 열 주석 처리로 pctTitle 미사용(복구하면 같이 import)
import type { ManhourProjectRow } from '@/types/manhour.types';
import ManhourBasis from './ManhourBasis';
import styles from './ManhourTable.module.css';

const ch = createColumnHelper<ManhourProjectRow>();
const PARTICIPANTS_LABEL = '참여자 현황';
// 설정 > 표 금액 원 단위(W 단축키)는 표 meta로 받음 — 실적 탭 표와 같은 방식
const isRaw = (i: { table: { options: { meta?: unknown } } }) => (i.table.options.meta as { rawValues?: boolean } | undefined)?.rawValues;
const won = (v: unknown, raw?: boolean) => (v == null ? '-' : formatBillionOrRaw(Number(v), raw));
// const rate = (v: unknown) => (v == null ? '-' : `${(Math.round(Number(v) * 10) / 10).toFixed(1)}%`);   // 손익률 열 주석 처리(2026-12-10) — 복구 시 같이 해제

interface Props {
  who: string;
  year: string;
  onClose: () => void;
  onDiff: (code: string) => void;
}

/**
 * 2뎁스 — 그 사람이 참여한 프로젝트별 행. 재무 표는 프로젝트마다 **최종 단계 행 하나**만 쓴 값이고,
 * 행을 더블클릭하면 산출 근거(계산식·참여비율 합·맨아워 비중·출처)가 펼쳐진다.
 * 참여비율 칸의 "상이" 배지, 또는 "참여자 현황" 열의 [조회]를 누르면 그 프로젝트 참여자 전원의 맨아워 비중 vs 참여비율 비교 팝업(정상 프로젝트도 열림).
 */
const ManhourProjectPanel = ({ who, year, onClose, onDiff }: Props) => {
  const { rows, isLoading, isError } = useManhourProjectsViewModel(year, who);
  const rawValues = useUiStore(s => s.showRawValues);

  const columns = useMemo(() => [
    ch.accessor('code', { header: '프로젝트코드', size: 195, cell: i => <CopyText text={i.getValue()} /> }),
    ch.accessor('project_name', { header: '프로젝트명', size: 130, meta: { cellPopup: true, alignLeft: true } }),
    ch.accessor('stage', { header: '실적 진행', size: 86, cell: i => i.getValue() || '-' }),
    ch.accessor('task', { header: '과업 내용', size: 100, meta: { cellPopup: true } }),   // 가운데 정렬(웬만하면 가운데, 2026-12-10 요청) — 긴 글인 프로젝트명만 왼쪽
    ch.accessor('period', { header: '과업기간', size: 178 }),
    ch.accessor('mm', { header: '맨아워', size: 90, cell: i => (i.getValue() == null ? '-' : `${formatHeadcount(i.getValue())} M/M`) }),
    ch.accessor('pct', {
      header: '참여비율', size: 120,
      cell: i => {
        const r = i.row.original;
        return (
          <span className={styles.pctCell}>
            <span>{r.pct == null ? '-' : `${r.pct}%`}</span>
            {r.status !== 'ok' && (
              <Button unstyled className={styles.statusBadge} onClick={e => { e.stopPropagation(); onDiff(r.code); }}
                title={`${r.status_label}${r.basis.issue ? `: ${r.basis.issue}` : ''} — 눌러서 이 프로젝트 참여자 전원의 비교를 봅니다`}>
                {r.share_diff && r.status === 'share_diff' ? '상이' : r.status_label}
              </Button>
            )}
          </span>
        );
      },
    }),
    // 참여자 현황 — 상이 여부와 상관없이 모든 프로젝트에서 그 프로젝트 참여자 전원의 맨아워 비중·참여비율·담당 매출 비교 팝업을 엶(2026-12-10 요청).
    // 서버 /api/manhour/diff가 상태와 무관하게 참여자 전원을 주므로 정상 프로젝트도 같은 팝업. 버튼 문구는 진중하게 — 바꾸려면 PARTICIPANTS_LABEL만
    ch.display({
      id: 'participants', header: PARTICIPANTS_LABEL, size: 96, enableSorting: false,
      cell: i => (
        <Button unstyled className={styles.viewBtn} onClick={e => { e.stopPropagation(); onDiff(i.row.original.code); }}
          title="이 프로젝트에 참여한 전원의 맨아워 비중·참여비율·담당 매출을 한 표로 봅니다">
          조회
        </Button>
      ),
    }),
    // 열 폭 합계 ≈ 1,610px(참여자 현황 96px·손익률 84px 포함 — 긴 글 칸인 프로젝트명·과업 내용·비고를 줄여 맞춤, 전체는 칸을 눌러 팝업으로) — 총 매출·총 직접원가 열을 넣으면서 1,712px로 늘어 담당 직접원가·비고가 패널 밖으로 밀렸음(2026-12-10), 1,600px 화면에서 안 잘리게 맞춤
    // 총 매출·총 경상손익 = 실적현황 당월 추정 기준 프로젝트 전체 값(산출 근거 basis와 같은 값, 프로젝트코드 매칭). 총 × 참여비율 = 담당 값이라 옆 열과 바로 계산이 맞는지 볼 수 있음(2026-12-10 요청)
    // 색: 총(프로젝트 전체) = 하늘색, 담당(그 사람 몫) = 노란색, 손익률·나머지 열은 흰색 — 1뎁스 표와 같은 규칙(2026-12-10 요청)
    ch.accessor(r => r.basis.total_revenue, { id: 'total_revenue', header: '총 매출', size: 104, meta: { formatTitle: wonTitle, skyCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    ch.accessor('rev', { header: '담당 매출', size: 108, meta: { formatTitle: wonTitle, emphasisCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    // 직접원가 주석 처리(2026-12-10) — 실적 기준으로 전환. 복구하려면 아래 두 줄을 되살리고 서버 basis.direct_cost·dc도 되살릴 것
    // ch.accessor(r => r.basis.direct_cost, { id: 'total_direct_cost', header: '총 직접원가', size: 114, meta: { formatTitle: wonTitle, skyCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    // ch.accessor('dc', { header: '담당 직접원가', size: 122, meta: { formatTitle: wonTitle, emphasisCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    ch.accessor(r => r.basis.total_profit, { id: 'total_profit', header: '총 경상손익', size: 106, meta: { formatTitle: wonTitle, skyCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    ch.accessor('profit', { header: '담당 경상손익', size: 114, meta: { formatTitle: wonTitle, emphasisCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    // 손익률 열 주석 처리(2026-12-10 요청) — 복구하려면 주석 해제(서버는 profit_rate를 계속 내려줌, 열 폭 합 +84 px):
    // ch.accessor('profit_rate', { header: '손익률', size: 84, meta: { formatTitle: pctTitle }, cell: i => rate(i.getValue()) }),
    ch.accessor('note', { header: '비고', size: 90, meta: { cellPopup: true }, cell: i => i.getValue() || '-' }),
  ], [onDiff]);

  return (
    <FinancePanelShell title="참여 프로젝트" code={who} onClose={onClose}>
      {isLoading ? (
        <div className={styles.center}><Spinner size="sm" fullPage={false} label="" /></div>
      ) : isError ? (
        <p className={styles.emptyNote}>프로젝트별 정보를 불러오지 못했습니다.</p>
      ) : (
        <DataTable<ManhourProjectRow>
          data={rows}
          columns={columns as never}
          getRowId={r => r.project_key}
          meta={{ rawValues }}
          defaultPageSize={10}
          pageSizeOptions={[10]}
          scrollable={false}
          hint="행을 더블클릭하면 산출 근거"
          emptyIcon="list"
          emptyTitle="참여 프로젝트 없음"
          expandableRow={{
            getKey: r => r.project_key,
            renderContent: row => <ManhourBasis row={row} />,
          }}
          storageKey="manhour-project-panel-v3"
        />
      )}
    </FinancePanelShell>
  );
};

export default ManhourProjectPanel;
