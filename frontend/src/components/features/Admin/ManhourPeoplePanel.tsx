import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui';
import { useManhourPeople } from '@/hooks/useManhourPeople';
import { buildOverrides, parsePeoplePaste, type PersonDraft } from '@/utils/manhourPeople';
import { MANHOUR_TEAMS, manhourPartsOf, partAfterTeamChange, withCurrent } from '@/utils/manhourOrg';
import type { ManhourPersonInfo } from '@/types/manhour.types';
import styles from './ManhourPeoplePanel.module.css';

/** axios 오류 → 서버가 준 문구 */
const errText = (e: unknown): string => {
  const r = (e as { response?: { data?: { error?: string } } })?.response?.data?.error;
  return r || (e instanceof Error ? e.message : '알 수 없는 오류');
};

type Draft = Record<string, PersonDraft>;

const SOURCE_LABEL: Record<ManhourPersonInfo['source'], { text: string; cls: 'badgeAdmin' | 'badgePerf' }> = {
  admin: { text: '관리자 수정', cls: 'badgeAdmin' },
  perf:  { text: '실적 기준',   cls: 'badgePerf' },
  demo:  { text: '시험 데이터', cls: 'badgePerf' },
};

/**
 * 관리자 > 맨아워 담당자 명단(2026-12-09 결정 4). 맨아워 탭은 담당자가 속한 팀·파트로 팀 → 파트 → 개인을 나누는데,
 * PPT에는 팀·파트가 없어 실적 엑셀의 프로젝트 담당자 기준으로 채우고(source=perf) 관리자가 고친 값이 우선(source=admin).
 * 팀·파트를 모르는 사람은 '미지정'으로 보여 여기서 채운다(조용히 틀리게 나오지 않게). 저장하면 모든 사용자에게 바로 반영.
 * 팀·파트는 입력이 아니라 고정 목록에서 선택(utils/manhourOrg, 2026-12-10) — 목록에 없는 기존 값은 "(목록에 없음)"으로 드러남.
 * 저장 대상 계산은 utils/manhourPeople.buildOverrides — 안 건드린 실적 기준 줄은 보내지 않음.
 */
const ManhourPeoplePanel = () => {
  const { roster, isLoading, isError, save, isSaving, error } = useManhourPeople();
  const [draft, setDraft] = useState<Draft>({});
  const [query, setQuery] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [pasteErrors, setPasteErrors] = useState<string[]>([]);

  const fromServer = useMemo<Draft>(() => {
    const d: Draft = {};
    for (const [n, v] of Object.entries(roster.people)) d[n] = { team: v.team, part: v.part };
    for (const n of roster.unassigned) d[n] ??= { team: '', part: '' };
    return d;
  }, [roster]);
  useEffect(() => { setDraft(fromServer); }, [fromServer]);   // 서버 값이 바뀌면(저장·다른 관리자) 입력칸을 맞춤

  // 줄 순서는 서버 기준으로 고정 — 입력하는 동안 줄이 뛰지 않게. 미지정 → 팀 여럿(확인 필요) → 이름순, 붙여넣어 새로 생긴 이름은 맨 위
  const names = useMemo(() => {
    const rank = (n: string) => {
      const s = roster.people[n];
      if (!s) return roster.unassigned.includes(n) ? 0 : -1;
      return !s.team ? 0 : s.ambiguous ? 1 : 2;
    };
    return Object.keys(draft).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'ko'));
  }, [draft, roster]);

  const isChanged = (n: string) => {
    const a = draft[n] ?? { team: '', part: '' }, b = fromServer[n] ?? { team: '', part: '' };
    return a.team.trim() !== b.team || a.part.trim() !== b.part;
  };
  const changedCount = names.filter(isChanged).length;
  const needsCount = names.filter(n => !(draft[n]?.team.trim() || draft[n]?.part.trim())).length;

  const q = query.trim().toLowerCase();
  const visible = q ? names.filter(n => n.toLowerCase().includes(q)) : names;

  const setCell = (n: string, k: keyof PersonDraft, v: string) => setDraft(d => ({ ...d, [n]: { ...(d[n] ?? { team: '', part: '' }), [k]: v } }));

  const applyPaste = () => {
    const r = parsePeoplePaste(pasteText);
    setPasteErrors(r.errors);
    if (Object.keys(r.entries).length === 0) return;
    setDraft(d => ({ ...d, ...r.entries }));
    if (r.errors.length === 0) setPasteText('');
  };

  const badge = (n: string) => {
    const s = roster.people[n];
    if (!(draft[n]?.team.trim() || draft[n]?.part.trim())) return <span className={`${styles.badge} ${styles.badgeNeeds}`}>미지정</span>;
    if (s?.ambiguous && !isChanged(n)) {
      return <span className={`${styles.badge} ${styles.badgeAmbig}`} title="실적 엑셀에서 이 사람의 프로젝트가 여러 팀에 걸려 있어 가장 많이 나온 팀으로 채웠습니다. 맞는지 확인하세요">팀 여럿 — 확인</span>;
    }
    if (!s) return null;
    const l = SOURCE_LABEL[s.source];
    return <span className={`${styles.badge} ${styles[l.cls]}`}>{l.text}</span>;
  };

  return (
    <section className={styles.panel}>
      {isLoading ? <span className={styles.muted}>불러오는 중…</span> : isError ? (
        <span className={styles.error}>명단을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.</span>
      ) : (
        <>
          <div className={styles.toolbar}>
            <input className={styles.search} type="search" placeholder="이름 검색" value={query}
              onChange={e => setQuery(e.target.value)} aria-label="담당자 이름 검색" />
            <span className={styles.counts}>
              전체 <b>{names.length}</b>명
              {needsCount > 0 && <> · <span className={styles.warn}>미지정 {needsCount}명</span></>}
              {changedCount > 0 && <> · 저장 전 변경 <b>{changedCount}</b>건</>}
            </span>
          </div>

          <details className={styles.paste}>
            <summary>엑셀에서 복사해 붙여넣기</summary>
            <div className={styles.pasteBody}>
              <span className={styles.muted}>한 줄에 한 명, 열 순서는 <b>이름 · 팀 · 파트</b>. 엑셀에서 셀을 복사해 붙여넣으면 됩니다. 적용해도 아래 표에 채워질 뿐이고, 저장해야 반영돼요.</span>
              <textarea className={styles.textarea} value={pasteText} onChange={e => setPasteText(e.target.value)}
                placeholder={'손호성\tSW 기술교육팀\tSW\n김덕기\t기술교육사업기획팀\tPM'} aria-label="명단 붙여넣기" />
              <div className={styles.pasteActions}>
                <Button variant="ghost" size="sm" disabled={!pasteText.trim()} onClick={applyPaste}>표에 채우기</Button>
              </div>
              {pasteErrors.length > 0 && (
                <ul className={styles.pasteErrors}>{pasteErrors.map(e => <li key={e}>{e}</li>)}</ul>
              )}
            </div>
          </details>

          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead><tr><th>담당자</th><th>팀</th><th>파트</th><th>상태</th></tr></thead>
              <tbody>
                {visible.map(n => {
                  const d = draft[n] ?? { team: '', part: '' };
                  const needs = !(d.team.trim() || d.part.trim());
                  return (
                    <tr key={n} className={`${isChanged(n) ? styles.rowChanged : ''} ${needs ? styles.rowNeeds : ''}`}>
                      <td><span className={styles.name}>{n}</span></td>
                      {/* 팀·파트는 고정 목록에서 선택(utils/manhourOrg) — 팀을 바꾸면 그 팀에 없는 파트는 비움 */}
                      <td>
                        <select className={styles.cell} value={d.team} aria-label={`${n} 팀`}
                          onChange={e => setDraft(x => {
                            const cur = x[n] ?? { team: '', part: '' };
                            return { ...x, [n]: { team: e.target.value, part: partAfterTeamChange(e.target.value, cur.part) } };
                          })}>
                          <option value="">미지정</option>
                          {withCurrent(MANHOUR_TEAMS, d.team).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      </td>
                      <td>
                        <select className={styles.cell} value={d.part} aria-label={`${n} 파트`}
                          onChange={e => setCell(n, 'part', e.target.value)}>
                          <option value="">미지정</option>
                          {withCurrent(manhourPartsOf(d.team), d.part).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      </td>
                      <td>{badge(n)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {visible.length === 0 && <div className={styles.empty}>{names.length === 0 ? '맨아워 데이터나 실적 엑셀에서 읽은 담당자가 아직 없습니다' : '맞는 담당자가 없습니다'}</div>}
          </div>

          <div className={styles.foot}>
            <span className={styles.muted}>
              팀·파트를 둘 다 비우면 관리자가 고친 값이 지워져 실적 엑셀 기준(없으면 미지정)으로 돌아갑니다.
            </span>
            <div className={styles.footBtns}>
              <Button variant="ghost" size="sm" disabled={changedCount === 0 || isSaving} onClick={() => setDraft(fromServer)}>되돌리기</Button>
              <Button variant="primary" size="sm" loading={isSaving} disabled={changedCount === 0}
                onClick={() => void save(buildOverrides(roster.people, draft)).catch(() => undefined)}>저장</Button>
            </div>
          </div>
          {error ? <span className={styles.error}>저장 실패: {errText(error)}</span> : null}
        </>
      )}
    </section>
  );
};

export default ManhourPeoplePanel;
