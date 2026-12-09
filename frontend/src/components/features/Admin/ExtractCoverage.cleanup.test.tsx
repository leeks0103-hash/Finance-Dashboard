import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ExtractCoverage from './ExtractCoverage';
import type { CoverageItem, SourceCoverage } from '@/types/extract.types';

const item = (file: string, over: Partial<CoverageItem> = {}): CoverageItem => ({
  file, status: 'extracted', rows: 1, reason: '', at: '2026-12-01 10:00', modified: false, modified_at: '', hidden: false, ...over,
});
const source = (label: string, items: CoverageItem[], orphans: string[]): SourceCoverage => ({
  label, excel_ok: true, folder_files: items.length, rows_total: items.length + orphans.length, duplicate_names: 0,
  orphans, modified_count: 0, items,
  counts: { extracted: items.length, merged: 0, no_table: 0, failed: 0, pending: 0 },
});

vi.mock('@/hooks/useExtractCoverage', () => ({
  useExtractCoverage: () => ({
    isLoading: false, isFetching: false, refresh: vi.fn(),
    data: {
      ok: true, scanned_at: '2026-12-09 10:00',
      finance: source('재무', [item('ok.pptx'), item('숨김.pptx', { hidden: true })], ['[정부 교통대] 옛이름.pptx']),
      kpi: source('KPI', [item('ok.pptx')], []),
    },
  }),
}));
vi.mock('@/hooks/useOpenFile', () => ({ openCoverageFileOrAlert: vi.fn() }));

describe('ExtractCoverage — 삭제된 파일 정리·숨김 파일', () => {
  it('원본에 없는 파일은 접지 않고 경고로 펼쳐 보이고, 있는 카드에만 정리 버튼이 있다', () => {
    render(<ExtractCoverage finishedAt={null} onCleanup={vi.fn()} />);
    expect(screen.getByText('[정부 교통대] 옛이름.pptx')).toBeVisible();   // <details> 안이 아님
    expect(screen.getByRole('alert')).toHaveTextContent('원본 파일 없음');
    expect(screen.getAllByRole('button', { name: /삭제된 파일 1건 정리/ })).toHaveLength(1);   // KPI 카드엔 orphans가 없어 버튼도 없음
  });

  it('정리 버튼은 그 카드의 대상과 파일 목록을 넘긴다', () => {
    const onCleanup = vi.fn();
    render(<ExtractCoverage finishedAt={null} onCleanup={onCleanup} />);
    fireEvent.click(screen.getByRole('button', { name: /삭제된 파일 1건 정리/ }));
    expect(onCleanup).toHaveBeenCalledWith('finance', ['[정부 교통대] 옛이름.pptx']);
  });

  it('추출 중에는 정리 버튼이 막힌다', () => {
    render(<ExtractCoverage finishedAt={null} onCleanup={vi.fn()} retryDisabled />);
    expect(screen.getByRole('button', { name: /삭제된 파일 1건 정리/ })).toBeDisabled();
  });

  it('핸들러가 없으면 목록만 보이고 버튼은 안 그린다', () => {
    render(<ExtractCoverage finishedAt={null} />);
    expect(screen.getByText('[정부 교통대] 옛이름.pptx')).toBeVisible();
    expect(screen.queryByRole('button', { name: /삭제된 파일/ })).toBeNull();
  });

  it('원본 없는 파일은 "확인 필요" 건수에 들어간다 — 이상 없음으로 보이면 안 됨', () => {
    render(<ExtractCoverage finishedAt={null} />);
    expect(screen.getByText('확인 필요 1건')).toBeInTheDocument();   // 재무 카드
    expect(screen.getByText('이상 없음')).toBeInTheDocument();       // KPI 카드
  });

  it('숨김 속성 파일은 별도 목록에 "숨김 파일"로 나온다(반영 상태는 정상이라 건수엔 안 들어감)', () => {
    render(<ExtractCoverage finishedAt={null} />);
    expect(screen.getByText(/숨김 파일 1건 보기/)).toBeInTheDocument();
    expect(screen.getByText('숨김.pptx')).toBeInTheDocument();
  });
});
