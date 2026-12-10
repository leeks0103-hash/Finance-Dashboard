import { useMemo, useState } from 'react';
import { createColumnHelper } from '@tanstack/react-table';
import { DataTable } from '@/components/ui';
import type { ServerPagination, ServerSearch, ServerSorting } from '@/components/ui/DataTable';
import { useUiStore } from '@/store';
import { formatBillionOrRaw, formatHeadcount, pctTitle, wonTitle } from '@/utils/format';
import type { ManhourPersonRow } from '@/types/manhour.types';
import ManhourProjectPanel from './ManhourProjectPanel';
import ManhourDiffModal from './ManhourDiffModal';
import styles from './ManhourTable.module.css';

const ch = createColumnHelper<ManhourPersonRow>();
// 설정 > 표 금액 원 단위(W 단축키)는 표 meta로 받음 — 실적 탭 표(PerformanceTable/columns)와 같은 방식
const isRaw = (i: { table: { options: { meta?: unknown } } }) => (i.table.options.meta as { rawValues?: boolean } | undefined)?.rawValues;
const won = (v: unknown, raw?: boolean) => (v == null ? '-' : formatBillionOrRaw(Number(v), raw));
// const rate = (v: unknown) => (v == null ? '-' : `${(Math.round(Number(v) * 10) / 10).toFixed(1)}%`);   // 손익률 열 주석 처리(2026-12-10) — 복구 시 같이 해제

const INFO =
  '1뎁스는 담당자별로 모든 프로젝트를 합산한 행입니다. 금액은 참여한 모든 프로젝트의 합계이고, "총 프로젝트"는 프로젝트 자체의 총액(참여비율·맨아워 미적용), "개인 총 담당"은 그 사람 몫입니다. ' +
  '"개인 총 담당"은 두 기준으로 나란히 보입니다 — 참여비율 기준(PPT의 참여비율, 화면의 기본 계산)과 맨아워 기준(프로젝트별 맨아워 비중으로 계산해 합산, 비교용). ' +
  '참여비율·맨아워 비율 = Σ담당 매출 ÷ Σ참여 프로젝트 총매출(가중평균). 맨아워 비율은 "내 맨아워 합 ÷ 전체 맨아워 합"이 아니라 프로젝트별로 구한 값을 합친 것이고, 참여자 맨아워가 빈 프로젝트가 있으면 값을 만들지 않고 "-"로 둡니다. ' +
  '행을 더블클릭하면 그 사람이 참여한 프로젝트별 행(2뎁스)이 열리고, 거기서 한 번 더 더블클릭하면 산출 근거가 나옵니다. ' +
  '총 매출·경상손익은 실적현황 당월 추정 기준 프로젝트 값을 프로젝트코드로 매칭한 것이고, 경상손익은 프로젝트 경상손익을 참여비율로 배분한 값입니다(인건비·공통원가·관리비도 참여비율대로 배분하는 가정 — 개인의 실제 손익이 아님). 실적에 없는 프로젝트는 금액이 비어 있습니다. 금액에 마우스를 올리면 정확한 원 단위가 보입니다.';

interface Props {
  /** 모든 사람이 진행한 전체 프로젝트의 총매출·총 경상손익(연도만 적용, 팀·파트·담당자 필터와 무관) */
  allProjects?: { projects: number; missing: number; total_revenue: number | null; total_profit: number | null } | null;
  rows: ManhourPersonRow[];
  isLoading: boolean;
  isFetching: boolean;
  year: string;
  autoExpandKey: string | null;
  serverPagination: ServerPagination;
  serverSorting: ServerSorting;
  serverSearch: ServerSearch;
}

/** 프로젝트 상세 표 — 1뎁스 담당자별 합산, 더블클릭하면 2뎁스(프로젝트별) → 산출 근거 */
const ManhourTable = ({ allProjects, rows, isLoading, isFetching, year, autoExpandKey, serverPagination, serverSorting, serverSearch }: Props) => {
  const [diffCode, setDiffCode] = useState<string | null>(null);
  const rawValues = useUiStore(s => s.showRawValues);

  // 열 id = 서버 정렬 키(manhour.py /data의 컬럼명)
  const columns = useMemo(() => [
    ch.accessor('team', { header: '팀', size: 172 }),   // 가운데 정렬(표 기본값) — 예전엔 왼쪽(alignLeft), 2026-12-10 요청
    ch.accessor('part', { header: '파트', size: 100 }),
    ch.accessor('person', {
      header: '담당자', size: 120,   // 복사 글자(CopyText)는 뺌 — 이름은 복사할 값이 아님(2026-12-10 요청)
      // 이름 옆 "N건 상이"·"N건 확인" 배지는 프로토타입에서 뺌(2026-12-10 요청) — 복구하려면 아래 주석 해제. 상태는 2뎁스 배지·산출 근거에서 계속 보임
      // meta: {
      //   cellBadges: r => r.share_diff_projects > 0
      //     ? [{ tone: 'danger' as const, label: `${r.share_diff_projects}건 상이`, title: `맨아워 비중과 참여비율이 다른 프로젝트 ${r.share_diff_projects}건 — 행을 펼쳐 확인하세요` }]
      //     : r.bad_projects > 0
      //       ? [{ tone: 'danger' as const, label: `${r.bad_projects}건 확인`, title: `검증에 걸린 프로젝트 ${r.bad_projects}건 — 행을 펼쳐 확인하세요` }]
      //       : undefined,
      // },
    }),
    ch.accessor('projects', { header: '참여 프로젝트', size: 118, cell: i => `${i.getValue()}건` }),
    ch.accessor('period_start', {
      header: '과업기간', size: 192,
      cell: i => {
        const r = i.row.original;
        return r.period_start ? `${r.period_start} ~ ${r.period_end || r.period_start}` : '-';
      },
    }),
    ch.accessor('mm_sum', { header: '맨아워 합계', size: 114, cell: i => (i.getValue() == null ? '-' : `${formatHeadcount(i.getValue())} M/M`) }),
    // 맨아워 비율 — 맨아워 합계 옆(참여비율의 짝). '내 맨아워 합 ÷ 전체 맨아워 합'이 아니라 프로젝트별로 구한 맨아워 기준 담당 매출의 합 ÷ 참여 프로젝트 총매출(가중평균, 서버 계산)
    ch.accessor('share_weighted', {
      header: '프로젝트 맨아워 비율', size: 160,
      meta: { formatTitle: pctTitle },
      cell: i => (i.getValue() == null ? '-' : `${i.getValue()}%`),
    }),
    // 맨아워 비율 단순 평균(비교용, 2026-12-10 요청) — 프로젝트별 맨아워 비중을 프로젝트 수로 나눈 값, 가중평균과 구분하려고 빨간 글씨
    ch.accessor('share_simple', {
      header: '프로젝트 맨아워 비율 (단순 평균)', size: 190,
      meta: { formatTitle: pctTitle },
      cell: i => (i.getValue() == null ? '-' : <span className={styles.redCol}>{i.getValue()}%</span>),
    }),
    ch.accessor('pct_weighted', {
      header: '프로젝트 참여비율', size: 146,
      meta: { formatTitle: pctTitle },
      cell: i => (i.getValue() == null ? '-' : `${i.getValue()}%`),
    }),
    // 참여비율 단순 평균(비교용, 2026-12-10 요청) — 프로젝트별 참여비율을 프로젝트 수로 나눈 값. 위 가중평균과 다르다는 걸 알리려고 빨간 글씨
    ch.accessor('pct_simple', {
      header: '프로젝트 참여비율 (단순 평균)', size: 176,
      meta: { formatTitle: pctTitle },
      cell: i => (i.getValue() == null ? '-' : <span className={styles.redCol}>{i.getValue()}%</span>),
    }),
    // 금액 4열 — 참여한 모든 프로젝트의 합계. '프로젝트'는 참여비율·맨아워를 적용하지 않은 프로젝트 자체의 총액, '개인'은 그 사람 몫(×참여비율)이라
    // 이름에 둘을 드러내 구분(2026-12-10). 총 프로젝트 매출 × 프로젝트 참여비율(가중평균) = 개인 총 담당 매출. 직접원가는 프로젝트마다 비율이 달라 합계로는 딱 안 떨어짐(2뎁스에서 프로젝트별로 맞음)
    ch.accessor('total_rev', { header: '총 프로젝트 매출', size: 144, meta: { formatTitle: wonTitle, skyCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    ch.accessor('rev', { header: '개인 총 담당 매출 (참여비율 기준)', size: 190, meta: { formatTitle: wonTitle, emphasisCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    ch.accessor('rev_mm', { header: '개인 총 담당 매출 (맨아워 기준)', size: 190, meta: { formatTitle: wonTitle, emphasisCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    // 직접원가 주석 처리(2026-12-10) — 실적 기준으로 전환. 복구하려면 아래 두 줄을 되살리고 서버 total_dc·dc도 되살릴 것
    // ch.accessor('total_dc', { header: '총 프로젝트 직접원가', size: 170, meta: { formatTitle: wonTitle, skyCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    // ch.accessor('dc', { header: '개인 총 담당 직접원가', size: 175, meta: { formatTitle: wonTitle, emphasisCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    // 경상손익 — 총 프로젝트(하늘색) = 프로젝트 자체의 경상손익 합, 개인 총 담당(노란색) = 그 사람 몫. 음수 가능. 손익률은 흰색 열(서버 계산 가중평균)
    ch.accessor('total_profit', { header: '총 프로젝트 경상손익', size: 170, meta: { formatTitle: wonTitle, skyCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    ch.accessor('profit', { header: '개인 총 담당 경상손익 (참여비율 기준)', size: 215, meta: { formatTitle: wonTitle, emphasisCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    ch.accessor('profit_mm', { header: '개인 총 담당 경상손익 (맨아워 기준)', size: 215, meta: { formatTitle: wonTitle, emphasisCol: true }, cell: i => won(i.getValue(), isRaw(i)) }),
    // 손익률 열 주석 처리(2026-12-10 요청) — 복구하려면 주석 해제(서버는 profit_rate를 계속 내려줌, 열 폭 합 +90 px):
    // ch.accessor('profit_rate', { header: '손익률', size: 90, meta: { formatTitle: pctTitle }, cell: i => rate(i.getValue()) }),
  ], []);

  return (
    <>
      <DataTable<ManhourPersonRow>
        data={rows}
        columns={columns as never}
        getRowId={r => r.person}
        meta={{ rawValues }}
        toolbarExtra={allProjects && allProjects.projects > 0 && (
          <span className={styles.allTotals}
            title={`연도만 적용한 값입니다 — 팀·파트·담당자를 바꿔도 변하지 않습니다. 프로젝트마다 한 번씩 더했고 참여비율·맨아워는 적용하지 않은 프로젝트 자체의 값입니다.${allProjects.missing ? ` 실적현황에 없어 금액이 빠진 프로젝트 ${allProjects.missing}건.` : ''}`}>
            <span>전체 프로젝트 {allProjects.projects}건</span>
            <span>총 매출 <b>{won(allProjects.total_revenue, rawValues)}</b></span>
            <span>총 경상손익 <b>{won(allProjects.total_profit, rawValues)}</b></span>
            {allProjects.missing > 0 && <span className={styles.allTotalsWarn}>실적 없음 {allProjects.missing}건 제외</span>}
          </span>
        )}
        title="프로젝트 상세"
        info={INFO}
        isLoading={isLoading}
        isFetching={isFetching}
        refreshSpinner
        serverPagination={serverPagination}
        serverSorting={serverSorting}
        serverSearch={serverSearch}
        searchPlaceholder="담당자·팀·파트·프로젝트코드·이름·과업 검색…"
        hint="행을 더블클릭하면 참여 프로젝트"
        emptyIcon="search"
        emptyTitle="검색 결과 없음"
        emptyDescription="다른 검색어나 필터 조건을 시도해보세요."
        storageKey="manhour-person-table-v8"
        sizeVersion={1}
        visibilityVersion={1}
        expandableRow={{
          getKey: r => r.person,
          renderContent: (row, close) => (
            <ManhourProjectPanel who={row.person} year={year} onClose={close} onDiff={setDiffCode} />
          ),
          autoExpandKey,
        }}
      />
      {diffCode && <ManhourDiffModal code={diffCode} year={year} onClose={() => setDiffCode(null)} />}
    </>
  );
};

export default ManhourTable;
