import '@tanstack/react-table';
import type { ColumnFilterSpec } from '@/types/columnFilter.types';

declare module '@tanstack/react-table' {
  /** ColumnMeta.cellBadges 한 개 — 값 옆 작은 배지 */
  interface CellBadge {
    tone: 'danger' | 'info';
    label: string;
    /** 마우스 올리면 보일 설명(셀 툴팁에 합쳐짐) */
    title?: string;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface TableMeta<TData> {
    /** 현재 검색어 — 셀 렌더러에서 매치 텍스트 하이라이트용 */
    searchQuery?: string;
    /** 재무 PPT 이력이 있는 프로젝트코드 → 건수. 2뎁스 보유 배지 표시용 */
    financeCodes?: Record<string, number>;
    /** true면 금액·비율 셀을 반올림(억/만 축약) 대신 원본 실제값으로 표시 — 설정 > 표 실제값 토글(ui.store) */
    rawValues?: boolean;
    /** 열 필터(select)의 고를 값 목록 — 열 id → 값들 */
    filterOptions?: Record<string, string[]>;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    /**
     * 필터·기간에 따라 값이 바뀌지 않는 고정 컬럼 — 헤더·셀에 음영을 넣어
     * 변동 컬럼과 시각적으로 구분한다 (예: KPI 집계의 KPI 항목·26년 목표(사업계획))
     */
    staticCol?: boolean;
    /** 핵심 지표 강조 음영(연한 바나나우유색, 셀만 — 헤더 제외) — 예: 프로젝트 상세의 경상손익·손익률 */
    emphasisCol?: boolean;
    /** 하늘색(Sky Blue) 음영, 셀만 — emphasisCol(노랑)과 짝으로 "전체 값 ↔ 담당 값"을 구분 — 예: 맨아워 표의 총 매출·총 직접원가(2026-12-10) */
    skyCol?: boolean;
    /** 셀만 왼쪽 정렬(머리글은 가운데 그대로) — 긴 글 칸용(2026-10-21) */
    alignLeft?: boolean;
    /**
     * 제공 시, 이 컬럼의 셀(20자 이상 자동 팝업)이 열릴 때 팝업에 "↗ 바로가기" 버튼이
     * 추가로 뜬다 — 파일명처럼 원본을 직접 열어야 하는 컬럼용 (예: 재무 PPT 파일명)
     */
    /** openFolder가 붙어 있으면 셀 팝업에 폴더 버튼도 */
    onOpenFile?: import('@/types/fileOpen.types').FileOpener;
    /**
     * true여야 이 컬럼의 셀(20자 이상)이 클릭 시 전체 내용 팝업을 띄운다 — opt-in 방식
     * (2026-09-22, 이전엔 글자 수만 넘으면 자동으로 켜지는 opt-out 방식이었는데, 컬럼
     * 코드만 봐서는 팝업 여부를 알 수 없고 CopyText 같은 자체 클릭 동작과 조용히
     * 충돌하는 문제가 있어 뒤집음 — 이제 컬럼 정의가 곧 유일한 근거).
     * 비고·파일명·사유처럼 별도 클릭 동작이 없는 순수 긴 텍스트 컬럼에 명시적으로 켤 것.
     */
    cellPopup?: boolean;
    /**
     * 제공 시, <td>의 title(마우스오버 툴팁)을 원본 raw 값 대신 이 함수의 결과로 대체.
     * 셀이 raw 값을 그대로 안 보여주고 가공(억/만 단위 축약 등)해서 보여주는 컬럼에서,
     * <td> 기본 title(raw 그대로)과 셀 안 커스텀 title이 따로 붙어 호버 위치에 따라
     * 다른 값이 보이던 문제 방지 — title은 반드시 <td> 하나에만 있어야 함
     */
    formatTitle?: (value: unknown) => string | undefined;
    /** 이 행의 이 셀을 빨갛게 표시할지 — 문자열을 돌려주면 표시 + 그 문자열을 툴팁으로(예: 재무 이력과 값 불일치) */
    cellFlag?: (row: TData) => string | undefined;
    /** 값 옆 작은 배지 — danger(빨강)/info(파랑). title은 셀 툴팁으로 합쳐짐(배지가 있으면 formatTitle 대신).
     *  예: 프로젝트 상세 재무 이력 상이 / 착수 직접원가 이상(2026-10-14, 예전 cellFlag 빨간 칸 대체) */
    cellBadges?: (row: TData) => CellBadge[] | undefined;
    /** 머리글 깔때기 필터 — DataTable에 serverColumnFilters가 있을 때만 보임(2026-10-14) */
    filter?: ColumnFilterSpec;
    /** 셀 음영 — 'static'(고정값, 연한 샌드) / 'filled'(값 있음, 아주 연한 하늘색). 헤더는 안 칠함 */
    cellTint?: (row: TData) => 'static' | 'filled' | undefined;
    /** 셀 테두리를 은은하게 빛나게(맥박 애니메이션) — 예: 재무 대조 모드의 비교 칸 */
    cellGlow?: (row: TData) => boolean;
    /** 펼친 2뎁스 패널에서 짝이 되는 컬럼 id — 이 칸에 마우스를 올리면 패널의 그 열이 은은하게 표시됨
     *  (예: 당월 추정 직접원가 → 재무 이력 직접원가, 2026-10-19) */
    linkedExpandCol?: string;
    /** 비교군 색(CSS 색 값) — cellGlow 테두리·linkedExpandCol 표시가 이 색. 같은 비교군 컬럼끼리 같은 색을 줌(재무 대조 F) */
    compareColor?: string;
    /**
     * 제공 시, 행 데이터를 받아 true면 그 <td>에 회색 음영(cellMuted)을 입힌다 —
     * "값 없음/해당 없음이 정상"임을 대시(-) 텍스트보다 더 눈에 띄게 표시하고 싶을 때
     * 사용(예: 완료 단계 보고서의 매출·직접원가 외 항목, 2026-09-22).
     */
    cellMuted?: (row: TData) => boolean;
  }
}
