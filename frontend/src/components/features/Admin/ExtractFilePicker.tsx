import { useMemo, useState } from 'react';
import { Button } from '@/components/ui';
import { useExtractCoverage } from '@/hooks/useExtractCoverage';
import { useDataHealth } from '@/hooks/useDataHealth';
import { useFinMismatch } from '@/hooks/useFinMismatch';
import type { CoverageStatus, ExtractTarget } from '@/types/extract.types';
import styles from './ExtractFilePicker.module.css';

const STATUS_LABEL: Record<CoverageStatus, string> = {
  extracted: '반영됨',
  merged:    '다른 보고서로 반영',
  no_table:  '표 없음',
  failed:    '열기 실패',
  pending:   '아직 안 읽음',
};
// 확인이 필요한 상태를 위로
const STATUS_RANK: Record<CoverageStatus, number> = { failed: 0, pending: 1, merged: 2, no_table: 3, extracted: 4 };

interface Row {
  file: string;
  finance?: CoverageStatus;
  kpi?: CoverageStatus;
  /** 데이터 이상(Navbar "!" 배지)·재무 불일치에 걸린 이유 — 있으면 목록 맨 위. 데이터 이상은 빨간 행, 재무 불일치만이면 노란 행(2026-12-16) */
  issues?: string[];
  /** issues가 전부 재무 불일치(실적 ↔ 재무 이력 금액 상이)뿐 — "수정 필요"가 아니라 "확인 필요"라 노란 행 */
  warnOnly?: boolean;
  /** 담당자가 '수정 완료'를 누른 시각·사람 — 빨간 행 그대로 두고 배지(재추출할 파일), 빨간 행 중 맨 위 */
  ack?: { at: string; by: string };
}

interface Props {
  selected: string[];
  onChange: (files: string[]) => void;
  targets: ExtractTarget[];
  disabled?: boolean;
}

/**
 * "선택한 파일만 다시 추출"용 파일 고르기(2026-10-19) — 추출 현황과 같은 원본 폴더 목록.
 * 재무·KPI 대상 폴더 규칙이 달라(KPI는 깊이 2까지) 파일마다 두 쪽 상태를 따로 보여 줌. 지금 고른 대상에 없는 파일은 고를 수 없음
 */
const ExtractFilePicker = ({ selected, onChange, targets, disabled }: Props) => {
  const { data, isLoading } = useExtractCoverage(true, undefined);
  const { data: health } = useDataHealth();
  const { rows: finMismatch } = useFinMismatch(true);   // 실적 ↔ 재무 이력 금액이 다른 완료 프로젝트 — 그 재무 보고서 파일도 다시 확인할 대상(2026-12-10)
  const [query, setQuery] = useState('');
  // 처음 열 때 이미 골라져 있던 파일(노란 "!"의 [N개 선택 추출로 열기]·추출 현황에서 체크해 온 파일)은 목록 맨 위로(2026-11-05 요청).
  // 열린 뒤에 직접 체크하는 파일은 자리를 안 옮김 — 클릭할 때마다 목록이 뛰지 않게 처음 값만 기억
  const [pinned] = useState(() => new Set(selected));

  // 데이터 이상("!")에 걸린 파일 → 이유. '생성 예정'류(pending, 코드 미발급)도 포함 — 이 목록은 관리자 전용이고 상단 "!"도 관리자에겐 그 건을 보여 주는데
  // 여기서만 빠져 "!"는 4건인데 빨간 행은 3개였음(2026-12-17). 일반 사용자 응답엔 처음부터 없음
  const { issuesByFile, hardIssueFiles } = useMemo(() => {
    const m = new Map<string, string[]>();
    const hard = new Set<string>();   // 재무 불일치 말고 다른 데이터 이상이 있는 파일 — 이런 파일은 노랑이 아니라 빨강
    const add = (f: string, why: string, soft = false) => {
      if (!f) return;
      if (!soft) hard.add(f);
      const list = m.get(f) ?? [];
      if (!list.includes(why)) list.push(why);
      m.set(f, list);
    };
    for (const r of health?.rows ?? []) add(r.file, r.pending ? 'KPI ↔ 재무 코드 불일치 (코드 미발급 — 참고)' : 'KPI ↔ 재무 코드 불일치');
    for (const c of health?.conflicts ?? []) {
      for (const f of c.files) add(f, `코드 충돌(${c.source} ${c.code})${c.pending ? ' — 코드 미발급 참고' : ''}`);
    }
    for (const a of health?.finished_anomalies ?? []) add(a.filename, '완료 보고에 매출·직접원가 외 값');
    // 재무 불일치 — PPT 값이 틀렸을 수도, 실적 엑셀이 틀렸을 수도 있어 "수정 필요"가 아니라 "확인 필요"로 표기
    for (const r of finMismatch) add(r.fin_filename, `실적 ↔ 재무 이력 금액 상이(${r.project_code}) — PPT 또는 실적 엑셀 확인`, true);
    return { issuesByFile: m, hardIssueFiles: hard };
  }, [health, finMismatch]);

  const rows = useMemo<Row[]>(() => {
    const map = new Map<string, Row>();
    for (const t of ['finance', 'kpi'] as const) {
      for (const it of data?.[t]?.items ?? []) {
        const r = map.get(it.file) ?? { file: it.file };
        r[t] = it.status;
        r.issues = issuesByFile.get(it.file);
        r.warnOnly = r.issues ? !hardIssueFiles.has(it.file) : undefined;
        r.ack = health?.acks?.[it.file];
        map.set(it.file, r);
      }
    }
    // 처음부터 골라져 온 파일이 맨 위, 그다음 데이터 이상 파일, 그다음 상태(실패·미처리 …) 순
    const rank = (r: Row) => (pinned.has(r.file) ? -100 : 0) + (r.issues ? (r.ack ? -20 : -10) : 0) + Math.min(
      r.finance ? STATUS_RANK[r.finance] : 9, r.kpi ? STATUS_RANK[r.kpi] : 9);
    return [...map.values()].sort((a, b) => rank(a) - rank(b) || a.file.localeCompare(b.file, 'ko'));
  }, [data, issuesByFile, hardIssueFiles, health, pinned]);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const q = query.trim().toLowerCase();
  const visible = q ? rows.filter(r => r.file.toLowerCase().includes(q)) : rows;
  // 맨아워는 재무와 같은 PPT 파일들이라 재무 목록 기준(서버 _write_selected_list도 같은 규칙)
  const inTargets = (r: Row) => targets.some(t => (t === 'manhour' ? r.finance : r[t]) !== undefined);

  const toggle = (file: string) =>
    onChange(selectedSet.has(file) ? selected.filter(f => f !== file) : [...selected, file]);

  return (
    <div className={styles.root}>
      <div className={styles.toolbar}>
        <input
          className={styles.search}
          type="search"
          placeholder="파일명 검색"
          value={query}
          onChange={e => setQuery(e.target.value)}
          disabled={disabled}
        />
        <span className={styles.count}>선택 {selected.length}개</span>
        <Button variant="ghost" size="sm" onClick={() => onChange([])} disabled={disabled || selected.length === 0}>
          선택 해제
        </Button>
      </div>
      <ul className={styles.list}>
        {isLoading && <li className={styles.empty}>원본 폴더 목록 불러오는 중…</li>}
        {!isLoading && visible.length === 0 && <li className={styles.empty}>맞는 파일이 없습니다</li>}
        {visible.map(r => {
          const usable = inTargets(r);
          const tip = [r.file, ...(r.issues ?? []).map(w => `! ${w}`),
            ...(r.ack ? [`✓ 수정 완료${r.ack.by ? ` · ${r.ack.by}` : ''} · ${r.ack.at}: 다시 추출하세요`] : []),
            ...(usable ? [] : ['지금 고른 대상(재무/KPI/맨아워)의 추출 범위가 아닌 파일'])].join('\n');
          return (
            <li key={r.file}>
              <label className={`${styles.item} ${usable ? '' : styles.itemOff} ${r.issues ? (r.warnOnly ? styles.itemWarn : styles.itemIssue) : ''}`}
                title={tip}>
                <input
                  type="checkbox"
                  checked={selectedSet.has(r.file)}
                  onChange={() => toggle(r.file)}
                  disabled={disabled || (!usable && !selectedSet.has(r.file))}
                />
                <span className={styles.file}>
                  {r.issues && <span className={`${styles.issueMark} ${r.warnOnly ? styles.issueMarkWarn : ''}`} aria-label={r.warnOnly ? '재무 불일치' : '데이터 이상'}>!</span>}
                  {r.file}
                  {r.ack && <span className={styles.ackBadge}>✓ 수정 완료</span>}
                </span>
                <span className={styles.status}>
                  {(['finance', 'kpi'] as const).map(t => r[t] && (
                    <span key={t} className={`${styles.pill} ${styles[`pill_${r[t]}`]}`}>
                      {t === 'finance' ? '재무' : 'KPI'} {STATUS_LABEL[r[t]!]}
                    </span>
                  ))}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default ExtractFilePicker;
