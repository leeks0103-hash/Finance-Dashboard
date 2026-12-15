import { useEffect, useRef, useState } from 'react';
import { Button, Toggle } from '@/components/ui';
import { useAutoExtractViewModel } from '@/hooks/viewmodels/useAutoExtractViewModel';
import { DAY_LABELS, DAYS_PRESET_OPTIONS, PRESET_DAYS, daysPreset } from '@/utils/notificationSchedule';
import type { DaysPreset } from '@/utils/notificationSchedule';
import sections from './AdminSections.module.css';
import styles from './AdminNotificationPanel.module.css';

const MAX_TIMES = 2;   // 서버 extract_auto.MAX_TIMES와 같아야 함
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ADD_CANDIDATES = ['12:00', '07:30', '13:00', '18:30', '06:00'];
interface TimeRow { id: number; v: string }

/**
 * PPT 자동 추출(2026-12-15) — 정해진 시각에 서버가 재무·KPI·맨아워를 '증분'으로 대신 추출. 기본 꺼짐.
 * 사용 여부(토글) · 요일(매일/평일/주말/직접) · 실행 시각(최대 2개). 고르는 즉시 저장(시각은 칸을 벗어나거나 Enter일 때).
 * 이 서버가 켜져 있을 때만 돎(예정 시각 뒤 90분 안에 서버가 없으면 그 회차는 건너뜀).
 */
const AutoExtractCard = () => {
  const vm = useAutoExtractViewModel();
  const s = vm.settings;
  const nextId = useRef(0);
  const toRows = (times: string[]): TimeRow[] => times.map(v => ({ id: nextId.current++, v }));
  const [draft, setDraft] = useState<TimeRow[]>(() => toRows(s?.times ?? ['12:00']));
  const [customDays, setCustomDays] = useState(false);
  useEffect(() => { if (s) setDraft(toRows(s.times)); }, [s?.times?.join(',')]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (vm.loadFailed) {
    return <span className={sections.error}>자동 추출 설정을 불러오지 못했습니다. 서버를 최신 코드로 재시작했는지(python dashboard_manager.py --start) 확인해 주세요</span>;
  }
  if (!s) return <span className={sections.hint}>불러오는 중…</span>;

  const busy = vm.saving;
  const preset: DaysPreset = customDays ? 'custom' : daysPreset(s.days);
  const onPreset = (v: DaysPreset) => {
    if (v === 'custom') { setCustomDays(true); return; }
    setCustomDays(false);
    vm.update({ days: PRESET_DAYS[v] });
  };
  const toggleDay = (d: number) => {
    const next = s.days.includes(d) ? s.days.filter(x => x !== d) : [...s.days, d];
    if (next.length) vm.update({ days: next.sort((a, b) => a - b) });
  };
  const commit = (rows: TimeRow[]) => {
    const values = rows.map(r => r.v);
    if (values.every(t => TIME_RE.test(t))) {
      const next = [...new Set(values)].sort();
      if (next.join(',') !== s.times.join(',')) vm.update({ times: next });
      else setDraft(toRows(s.times));
    } else setDraft(toRows(s.times));
  };
  const addTime = () => {
    const free = ADD_CANDIDATES.find(c => !s.times.includes(c));
    if (free && s.times.length < MAX_TIMES) vm.update({ times: [...s.times, free].sort() });
  };

  return (
    <section className={sections.group}>
      <div className={sections.labelRow}>
        <span className={sections.label}>자동 추출</span>
        <span className={sections.lastRun}>
          {s.enabled ? (vm.nextRun ? `다음 실행 ${vm.nextRun}` : '예정 없음') : '꺼짐'}
        </span>
      </div>

      <div className={styles.toggleRow}>
        <div className={sections.toggleText}>
          <span className={styles.rowLabel}>자동 추출 사용</span>
          <span className={sections.toggleDesc}>정해진 시각에 서버가 재무·KPI·맨아워를 증분 방식으로 대신 추출합니다(바뀐 파일만). 이 서버가 켜져 있을 때만 돕니다</span>
        </div>
        <Toggle checked={s.enabled} onChange={() => vm.update({ enabled: !s.enabled })} disabled={busy} />
      </div>

      {s.enabled && (
        <>
          <div className={styles.row}>
            <span className={styles.rowLabel}>요일</span>
            <div className={styles.controls}>
              <select className={styles.select} value={preset} disabled={busy}
                onChange={e => onPreset(e.target.value as DaysPreset)} aria-label="자동 추출 요일">
                {DAYS_PRESET_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              {preset === 'custom' && (
                <div className={styles.days} role="group" aria-label="자동 추출 요일 직접 선택">
                  {DAY_LABELS.map((label, d) => (
                    <Button key={label} variant="ghost" size="sm" disabled={busy}
                      className={`${styles.dayBtn} ${s.days.includes(d) ? styles.dayOn : ''}`}
                      aria-pressed={s.days.includes(d)} onClick={() => toggleDay(d)}>{label}</Button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className={styles.row}>
            <span className={styles.rowLabel}>실행 시각</span>
            <div className={styles.controls}>
              {draft.map((row, i) => (
                <div key={row.id} className={styles.timeItem}>
                  <input type="time" className={styles.select} value={row.v} disabled={busy} aria-label={`자동 추출 시각 ${i + 1}`}
                    onChange={e => setDraft(d => d.map(r => (r.id === row.id ? { ...r, v: e.target.value } : r)))}
                    onBlur={() => commit(draft)} onKeyDown={e => { if (e.key === 'Enter') commit(draft); }} />
                  {draft.length > 1 && (
                    <Button unstyled className={styles.removeBtn} disabled={busy} aria-label={`자동 추출 시각 ${i + 1} 지우기`} title="이 시각 지우기"
                      onClick={() => vm.update({ times: s.times.filter((_, k) => k !== i) })}>
                      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                    </Button>
                  )}
                </div>
              ))}
              {s.times.length < MAX_TIMES && (
                <Button variant="ghost" size="sm" className={styles.addBtn} disabled={busy} onClick={addTime}>+ 시각 추가</Button>
              )}
              <span className={sections.hint}>하루 최대 {MAX_TIMES}회 · 점심시간처럼 PC를 안 쓰는 때를 권장합니다(PowerPoint가 자동으로 켜집니다)</span>
            </div>
          </div>
        </>
      )}

      {vm.lastRun && (
        <span className={vm.lastOk === false ? sections.error : sections.hint}>마지막 자동 추출: {vm.lastRun}</span>
      )}
      {vm.saveError && <span className={sections.error}>{vm.saveError}</span>}
    </section>
  );
};

export default AutoExtractCard;
