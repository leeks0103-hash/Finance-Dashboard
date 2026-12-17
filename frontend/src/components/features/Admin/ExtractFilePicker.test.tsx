import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

const files = ['가.pptx', '나.pptx', '다.pptx', '라.pptx', '마.pptx'];
vi.mock('@/hooks/useExtractCoverage', () => ({
  useExtractCoverage: () => ({
    isLoading: false,
    data: {
      finance: { items: files.map(f => ({ file: f, status: 'extracted' })) },
      kpi: { items: [] },
    },
  }),
}));
let healthData: unknown;
vi.mock('@/hooks/useDataHealth', () => ({ useDataHealth: () => ({ data: healthData }) }));
let mismatchRows: { fin_filename: string; project_code: string }[] = [];
vi.mock('@/hooks/useFinMismatch', () => ({ useFinMismatch: () => ({ rows: mismatchRows }) }));
import ExtractFilePicker from './ExtractFilePicker';

const order = (c: HTMLElement) =>
  [...c.querySelectorAll('input[type="checkbox"]')].map(i => (i.closest('label, li, tr, div') as HTMLElement)?.textContent ?? '');

describe('ExtractFilePicker 처음 골라져 온 파일을 맨 위로', () => {
  it('처음부터 선택된 파일(라·마)이 목록 맨 위에 온다', () => {
    const { container } = render(
      <ExtractFilePicker selected={['마.pptx', '라.pptx']} onChange={() => {}} targets={['finance']} />,
    );
    const names = order(container);
    expect(names[0]).toContain('라.pptx');
    expect(names[1]).toContain('마.pptx');
    expect(names[2]).toContain('가.pptx');
  });

  it('선택이 없으면 가나다 순 그대로', () => {
    const { container } = render(<ExtractFilePicker selected={[]} onChange={() => {}} targets={['finance']} />);
    expect(order(container)[0]).toContain('가.pptx');
  });

  it('열린 뒤에 선택이 바뀌어도 목록 순서는 안 바뀐다(클릭할 때 뛰지 않게)', () => {
    const { container, rerender } = render(
      <ExtractFilePicker selected={['라.pptx']} onChange={() => {}} targets={['finance']} />,
    );
    rerender(<ExtractFilePicker selected={['라.pptx', '다.pptx']} onChange={() => {}} targets={['finance']} />);
    const names = order(container);
    expect(names[0]).toContain('라.pptx');
    expect(names[1]).toContain('가.pptx');   // 다.pptx는 뒤에서 체크됐으니 자리 그대로
  });

  it('재무 불일치에 걸린 재무 보고서 파일은 노란 행·"!" 표시로 맨 위에 오고 이유를 툴팁으로 알린다(빨강은 데이터 이상)', () => {
    mismatchRows = [{ fin_filename: '다.pptx', project_code: 'E100' }];
    try {
      const { container } = render(<ExtractFilePicker selected={[]} onChange={() => {}} targets={['finance']} />);
      const first = container.querySelector('label') as HTMLElement;
      expect(first.textContent).toContain('다.pptx');
      expect(first.className).toContain('itemWarn');
      expect(first.className).not.toContain('itemIssue');
      expect(first.getAttribute('title')).toContain('실적 ↔ 재무 이력 금액 상이(E100)');
      expect(container.querySelectorAll('[aria-label="재무 불일치"]')).toHaveLength(1);
      expect(container.querySelectorAll('[aria-label="데이터 이상"]')).toHaveLength(0);
    } finally { mismatchRows = []; }
  });

  it('재무 불일치에 다른 데이터 이상이 겹친 파일은 노랑이 아니라 빨강, 데이터 이상만 걸린 파일도 빨강', () => {
    mismatchRows = [{ fin_filename: '다.pptx', project_code: 'E100' }, { fin_filename: '가.pptx', project_code: 'E200' }];
    healthData = {
      rows: [{ file: '다.pptx', pending: false }],                         // 다.pptx: KPI ↔ 재무 코드 불일치도 있음
      conflicts: [{ code: 'E300', source: '재무', files: ['나.pptx', '라.pptx'], pending: false }],   // 나·라: 코드 충돌만
      finished_anomalies: [], acks: {},
    };
    try {
      const { container } = render(<ExtractFilePicker selected={[]} onChange={() => {}} targets={['finance']} />);
      const cls = (name: string) => ([...container.querySelectorAll('label')].find(l => l.textContent?.includes(name)) as HTMLElement).className;
      expect(cls('다.pptx')).toContain('itemIssue');   // 둘 다 걸림 → 빨강
      expect(cls('나.pptx')).toContain('itemIssue');   // 코드 충돌 → 빨강
      expect(cls('가.pptx')).toContain('itemWarn');    // 재무 불일치만 → 노랑
      expect(cls('마.pptx')).not.toMatch(/itemIssue|itemWarn/);
    } finally { mismatchRows = []; healthData = undefined; }
  });

  it('코드 미발급(pending) 건도 빨간 행 — 상단 "!"는 관리자에게 보여 주는데 이 목록만 빠져 4건 중 3개였음(2026-12-17)', () => {
    healthData = {
      rows: [{ file: '가.pptx', pending: false }, { file: '나.pptx', pending: true }, { file: '다.pptx', pending: false }, { file: '라.pptx', pending: false }],
      conflicts: [], finished_anomalies: [], acks: {},
    };
    try {
      const { container } = render(<ExtractFilePicker selected={[]} onChange={() => {}} targets={['finance']} />);
      const labels = [...container.querySelectorAll('label')] as HTMLElement[];
      expect(labels.filter(l => l.className.includes('itemIssue'))).toHaveLength(4);
      const pending = labels.find(l => l.textContent?.includes('나.pptx'))!;
      expect(pending.getAttribute('title')).toContain('코드 미발급');
    } finally { healthData = undefined; }
  });
});
