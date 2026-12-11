import { useState, useRef, useEffect } from 'react';
import { useEscToClose } from '@/components/ui/useEscToClose';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Toggle, Button, CopyText, NgvLogo } from '@/components/ui';
import { usePresence } from '@/components/ui/useAnimatedClose';
import TabNav from '@/components/ui/TabNav/TabNav';
import type { TabId } from '@/components/ui/TabNav/TabNav';
import KpiActionBar from '@/components/features/KpiActionBar';
import PerformanceActionBar from '@/components/features/PerformanceActionBar';
// import FinanceDataModal from '@/components/features/FinanceDataModal';   // ⚙ > 바로가기 > 재무데이터 확인 주석 처리(2026-10-29) — 프로젝트 상세의 "재무 상세" 버튼이 같은 창을 엶
import { useProductTour } from '@/components/features/ProductTour';
import { useTheme } from '@/hooks';
import { useDataHealth, useDataHealthAck } from '@/hooks/useDataHealth';
import HealthAckButton from './HealthAckButton';
import HealthExceptionButton from './HealthExceptionButton';
import AdminExtractModal from '@/components/features/Admin/AdminExtractModal';
import AdminModal from '@/components/features/Admin/AdminModal';
import type { AdminTabId } from '@/components/features/Admin/AdminModal';
import ExtractRequestBadge from './ExtractRequestBadge';
import NotificationBell from './NotificationBell';
import { useChartLabelToggle } from '@/hooks/useChartLabelToggle';
import { useKeyShortcuts } from '@/hooks/useKeyShortcuts';
import { toast } from '@/utils/dialog';
import { useExtractJob } from '@/hooks/useExtractJob';
import { useOpenFile } from '@/hooks/useOpenFile';
import { useUiStore } from '@/store';
import { useOpenToolViewModel } from '@/hooks/viewmodels/useOpenToolViewModel';
import { useAccountMenuViewModel } from '@/hooks/viewmodels/useAccountMenuViewModel';
import { pathToTab } from '@/utils/routing';
import { useLoginRequired } from '@/hooks/useLoginRequired';
import AlertMark from './AlertMark';
import styles from './Navbar.module.css';

/** 테마 아이콘 — 이모지(🌙☀) 대신 SVG. 글자색(currentColor)을 따름.
 *  처음엔 가는 선(1.8px)이었는데 금색 해가 흰 바탕에서 거의 안 보여서(2026-09-30) 면을 채우고 광선을 굵게 */
const MoonIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M20.5 14.6A8.5 8.5 0 0 1 9.4 3.5a8.5 8.5 0 1 0 11.1 11.1Z" />
  </svg>
);
const SunIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
    <circle cx="12" cy="12" r="4.6" stroke="none" />
    <path d="M12 2.2v2.3M12 19.5v2.3M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.2 12h2.3M19.5 12h2.3M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" />
  </svg>
);

/** 관리자 기능 아이콘(사람) — 글자색(currentColor)을 따름 */
const PersonIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 20.5c0-4.1 3.6-7 8-7s8 2.9 8 7a.9.9 0 0 1-.9.9H4.9a.9.9 0 0 1-.9-.9Z" />
  </svg>
);

/** 설정 아이콘(톱니바퀴) — 글자 ⚙ 대신 SVG(2026-11-05). ⚙ 글리프는 글꼴·브라우저 버전마다 em 박스 안 위치가 달라
 *  "정중앙에 있다가 갑자기 위로 올라가" 보였음 → 사람·종 아이콘처럼 viewBox 가운데에 정확히 그림. 글자색(currentColor)을 따름 */
const GearIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z" />
  </svg>
);

/** 원본 폴더에 이 파일이 이미 없는 항목(지워졌거나 이름이 바뀜) — 옛 행이 남아서 걸린 것이라 PPT를 고칠 게 없음(2026-12-09) */
const MISSING_NOTICE = '⚠ 원본 폴더에 이 파일이 없습니다(삭제·이름 변경) — 예전 데이터가 남아 걸린 항목입니다. 관리자가 추출 현황에서 "삭제된 파일 정리"를 하면 사라집니다.';

const Navbar = () => {
  const { theme, toggle: toggleTheme } = useTheme();
  const { showRawValues, toggleRawValues, showFinCompare, toggleFinCompare } = useUiStore();
  const adminAuthed = useUiStore(s => s.adminAuthed);
  // 파일 열기 도구 메뉴(2026-11-06) — 보일지 여부(offered)는 뷰모델이 판단(공개 범위가 이 사용자에게 열려 있을 때만)
  const openTool = useOpenToolViewModel();
  // 일반 사용자용 계정 드롭다운(2026-11-06) — 사람 아이콘이 관리자에겐 관리자 기능 창, 일반 사용자에겐 이 드롭다운(사번·설치됨 표시)
  const account = useAccountMenuViewModel();
  const { loginRequired } = useLoginRequired();
  // 그래프 수치 — 켤 때/끌 때 페이드(끌 때는 투명해진 뒤 숨김)
  const chartLabels = useChartLabelToggle();

  // 설정 토글 단축키(2026-10-02) — 보조키 없이 한 글자(G 그래프 수치 / W 원 단위 / F 재무 대조).
  // 브라우저 단축키(Ctrl+F 등)·입력칸 타이핑은 건드리지 않음(useKeyShortcuts 참고). 메뉴가 닫혀 있어도 알 수 있게 짧은 토스트
  useKeyShortcuts({
    KeyG: () => { toast(`그래프 수치 ${chartLabels.checked ? '숨김' : '표시'} (G)`); chartLabels.toggle(); },
    KeyW: () => { toast(`표 금액 ${showRawValues ? '억/만 반올림' : '원 단위'} (W)`); toggleRawValues(); },
    KeyF: () => { toast(`재무 대조 ${showFinCompare ? '끔' : '켬'} (F)`); toggleFinCompare(); },
  });
  // 설정 메뉴 제목 옆 단축키 표시(항상) — 표시 켜고 끄는 줄은 필요 없다는 의견으로 뺌(2026-10-02)
  const kbd = (key: string) => <kbd className={styles.kbd}>{key}</kbd>;
  const [open, setOpen] = useState(false);
  // const [financeModalOpen, setFinanceModalOpen] = useState(false);   // ⚙ > 재무데이터 확인 주석 처리(2026-10-29)
  // 관리자 기능 창 — 관리자 페이지(#/admin)는 주석 처리하고 다시 모달로(2026-10-29). 헤더의 사람 아이콘이 연다
  const [adminOpen, setAdminOpen] = useState(false);
  // 어느 탭으로 열지 — 사람 아이콘은 기본(데이터), 알림 종의 [알림 설정·현황 열기]는 '알림' 탭(2026-11-05 요청)
  const [adminTab, setAdminTab] = useState<AdminTabId>('data');
  // PPT 추출 창 — 노란 "!"의 "추출로 열기"·"추출 중…" 배지가 관리자 페이지로 넘어가지 않고 이 창을 연다(2026-10-23 요청)
  const [extractOpen, setExtractOpen] = useState(false);
  const [extractPreset, setExtractPreset] = useState<string[] | undefined>();
  // 사용법 투어 — 첫 방문 1회 자동 실행(localStorage 기준), 이후엔 아래 설정 메뉴에서
  const tour = useProductTour();
  // 관리자용 기능(공개 범위·PPT 추출·파트 인원 등)은 모달(2026-09-30)을 거쳐 관리자 페이지(#/admin)로(2026-10-23).
  // 여기 훅은 추출 중 배지·⚙ 메뉴 표시용 — 페이지가 따로 만든 훅과 같은 TanStack Query 캐시·인증 상태를 봄
  const extractJob = useExtractJob();
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const activeTab = pathToTab(pathname);
  const setTab = (tab: TabId) => navigate(`/${tab}`);

  // KPI ↔ 재무 데이터 프로젝트코드 불일치 감지 — 평소엔 안 보이고, 있을 때만 ⚙ 왼쪽에 경고 뱃지
  const { data: health } = useDataHealth();
  // '수정 완료' 표시 — 파일별, 서버 저장(2026-10-20)
  const healthAcks = health?.acks ?? {};
  const healthAck = useDataHealthAck();
  const healthRows = health?.rows ?? [];
  // 코드 충돌(서로 다른 PPT가 같은 키를 공유해 한쪽이 덮어써진 경우) — 덮어써진 파일은
  // healthRows(파일명 기준 비교)로는 안 잡히므로 별도로 노출.
  // verdict로 한 번 더 걸러서, "한 파일에 여러 프로젝트 + 배치 보고서 제목만 단계마다 바뀐"
  // 오탐(likely_same_project)은 배지 건수·경고 목록에서 뺌(2026-09-21 매치업 사례, app.py _classify_conflict).
  // 접어서 '확인'으로 보여주던 것도 없앰 — 문제 없는 파일이라 굳이 보일 필요 없음(2026-10-06)
  const healthConflicts = (health?.conflicts ?? []).filter(c => c.verdict !== 'likely_same_project');
  // "완료" 단계인데 매출·직접원가 외 값이 채워진 파일 — PPT 양식 정책상 있으면 안 되는 값
  // (2026-09-22 요청, app.py _read_finished_report_anomalies)
  const finishedAnomalies = health?.finished_anomalies ?? [];
  // 코드충돌 시트를 COM으로도 못 읽은 쪽 — 충돌이 "없는" 게 아니라 "모르는" 상태라 따로 알림
  // (2026-09-28, app.py _read_code_conflicts)
  const readFailures = health?.read_failures ?? [];
  const healthTotal = healthRows.length + healthConflicts.length + finishedAnomalies.length + readFailures.length;
  const [healthOpen, setHealthOpen] = useState(false);
  const healthRef = useRef<HTMLDivElement>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);
  // 닫힐 때도 퇴장 애니메이션 동안 남겨둠(index.css .closingDrop) — 예전엔 뚝 사라졌음
  // 설정 패널은 자체 퇴장(Navbar.module.css .dropdown.closing, 0.32s) — 그 길이만큼 남겨둠
  const settingsDrop = usePresence(open, 320);
  const healthDrop   = usePresence(healthOpen);
  const accountDrop  = usePresence(accountOpen && account.visible, 320);   // 설정 패널과 같은 펼침·걷힘 길이
  // "추출 중…" 배지 — 추출이 끝나도 퇴장 애니메이션 동안 남겨둠
  const extractBadge = usePresence(extractJob.isAuthed && extractJob.isRunning);
  // PPT 파일명 옆 ↗ 바로가기(CopyText onOpen) — 2026-09-15 주석 처리했다가 2026-09-29 복구
  const { openFile } = useOpenFile();

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    if (open) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (healthRef.current && !healthRef.current.contains(e.target as Node)) setHealthOpen(false);
    };
    if (healthOpen) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [healthOpen]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) setAccountOpen(false);
    };
    if (accountOpen) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [accountOpen]);

  // ESC로도 닫기(2026-11-04, QA L1 — 바깥 클릭으로만 닫혔고 ESC 뒤에도 aria-expanded=true로 열려 있었음). 공용 스택이라 모달과 겹치면 맨 위 하나만 닫힘
  useEscToClose(() => setOpen(false), open);
  useEscToClose(() => setHealthOpen(false), healthOpen);
  useEscToClose(() => setAccountOpen(false), accountOpen);

  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        {/* 좌측 — 로고 + 제목 */}
        <div className={styles.left}>
          {/* 로고·제목 클릭 → 첫 화면(경영실적/재무데이터). 이미 그 탭이면 맨 위로만 */}
          <Link
            to="/performance"
            className={styles.home}
            aria-label="경영현황 통합 대시보드: 첫 화면으로"
            onClick={() => window.scrollTo({ top: 0 })}
          >
            <NgvLogo className={styles.logo} />
            <h1 className={styles.brand}>경영현황 통합 대시보드</h1>
          </Link>
        </div>

        {/* 탭 네비게이션 — 제목 바로 오른쪽(왼쪽 정렬), 2026-12-10 */}
        <nav className={styles.center} data-tour="tabs">
          <TabNav active={activeTab} onChange={setTab} hiddenTabs={adminAuthed ? [] : ['manhour']} />
        </nav>

        {/* 우측 — (KPI/실적현황 탭) 다운로드 + 설정 */}
        <div className={styles.right}>
          {/* 업데이트 요청 노란 "!" — 관리자만(조회 자체가 관리자일 때만), 2026-10-21 */}
          {adminAuthed && <ExtractRequestBadge onExtract={files => { setExtractPreset(files); setExtractOpen(true); }} />}
          {/* 빨간 "!"(데이터 이상) — 0건이면 아예 안 그림(2026-10-21). 예전엔 자리를 비워 둬서(visibility)
              옆 버튼이 안 밀리게 했는데, 이상이 없을 때 노란 "!"가 빈칸 하나 떨어져 보였음. 나타날 땐 .health 등장 애니메이션 */}
          {healthTotal > 0 ? (
          <div className={styles.health} ref={healthRef} data-tour="health">
              <Button unstyled
                className={styles.healthBtn}
                onClick={() => setHealthOpen(v => !v)}
                aria-label={`KPI/재무 데이터 이상 ${healthTotal}건`}
                aria-expanded={healthOpen}
                title={`KPI/재무 데이터 이상 ${healthTotal}건 (코드 충돌 ${healthConflicts.length} / KPI↔재무 코드 불일치 ${healthRows.length} / 완료보고 이상 ${finishedAnomalies.length}${readFailures.length ? ` / 코드충돌 시트 읽기 실패 ${readFailures.length}` : ''})`}
              >
                <AlertMark />
              </Button>

              {healthDrop.mounted && healthTotal > 0 && (
                <div className={`${styles.healthDropdown} ${healthDrop.closing ? 'closingDrop' : ''}`}>
                  {/* 문제 유형별로 섹션을 분리 — 각 섹션 아이콘·좌측 악센트로 종류를 한눈에
                      구분(2026-09-22, "코드충돌인지 중복인지 완료보고 문제인지 영역 잘 나눠라") */}
                  {readFailures.length > 0 && (
                    <section className={`${styles.healthSection} ${styles.accentConflict}`}>
                      <div className={styles.healthHeader}>
                        <span className={styles.healthIcon}>⚠</span>
                        코드충돌 시트를 읽지 못함 · {readFailures.map(f => f.source).join('/')}
                        <span className={styles.healthHeaderSub}>이 경우 코드 충돌 건이 목록에서 빠져 있을 수 있음</span>
                      </div>
                      <ul className={styles.healthList}>
                        {readFailures.map(f => (
                          <li key={f.source} className={styles.healthItem}>
                            <div className={styles.healthFileRow}>
                              <CopyText text={f.file} className={styles.healthFile} />
                            </div>
                            <div className={styles.healthCodes}>
                              <span>{f.source} 추출 엑셀: 암호화(AIP) 후 Excel 자동 열기도 실패. 서버 로그 확인 또는 재추출 필요</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {healthConflicts.length > 0 && (
                    <section className={`${styles.healthSection} ${styles.accentConflict}`}>
                      <div className={styles.healthHeader}>
                        <span className={styles.healthIcon}>⚔</span>
                        코드 충돌 · {healthConflicts.length}건
                        <span className={styles.healthHeaderSub}>같은 코드를 서로 다른 PPT가 사용</span>
                      </div>
                      <ul className={styles.healthList}>
                        {healthConflicts.map(c => (
                          <li key={`${c.source}-${c.code}`} className={styles.healthItem}>
                            <div className={styles.healthFileRow}>
                              <CopyText text={c.code} className={`${styles.healthFile} ${styles.healthCode}`} />
                              {adminAuthed && <HealthExceptionButton files={c.files} />}
                            </div>
                            <div className={styles.healthCodes}>
                              <span className={styles.healthDesc}>{c.source} · {c.files.length}개 파일이 같은 코드 사용</span>
                              {c.files.map(f => (
                                <span key={f} className={styles.healthAckLine}>
                                  <span>· <CopyText text={f} onOpen={openFile} /></span>
                                  <HealthAckButton ack={healthAcks[f]} onToggle={done => healthAck.toggle(f, done)} />
                                </span>
                              ))}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {healthRows.length > 0 && (
                    <section className={`${styles.healthSection} ${styles.accentMismatch}`}>
                      <div className={styles.healthHeader}>
                        <span className={styles.healthIcon}>⇄</span>
                        KPI ↔ 재무 코드 불일치 · {healthRows.length}건
                        <span className={styles.healthHeaderSub}>같은 파일인데 양쪽에서 뽑힌 코드가 다름</span>
                      </div>
                      <ul className={styles.healthList}>
                        {healthRows.map(row => (
                          <li key={row.file} className={styles.healthItem}>
                            <div className={styles.healthFileRow}>
                              <CopyText text={row.file} className={styles.healthFile} onOpen={openFile} />
                              <HealthAckButton ack={healthAcks[row.file]} onToggle={done => healthAck.toggle(row.file, done)} />
                              {adminAuthed && <HealthExceptionButton files={[row.file]} />}
                            </div>
                            {row.missing && <div className={styles.healthMissing}>{MISSING_NOTICE}</div>}
                            <div className={styles.healthCodes}>
                              <span>재무 : {row.finance_codes.join(', ') || '-'}</span>
                              <span>KPI : {row.kpi_codes.join(', ') || '-'}</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {finishedAnomalies.length > 0 && (
                    <section className={`${styles.healthSection} ${styles.accentFinished}`}>
                      <div className={styles.healthHeader}>
                        <span className={styles.healthIcon}>▤</span>
                        완료보고 이상 · {finishedAnomalies.length}건
                        <span className={styles.healthHeaderSub}>매출·직접원가 외 값이 채워짐, PPT 확인 필요</span>
                      </div>
                      <ul className={styles.healthList}>
                        {finishedAnomalies.map(a => (
                          <li key={a.filename + a.project_code} className={styles.healthItem}>
                            <div className={styles.healthFileRow}>
                              <CopyText text={a.filename} className={styles.healthFile} onOpen={openFile} />
                              <HealthAckButton ack={healthAcks[a.filename]} onToggle={done => healthAck.toggle(a.filename, done)} />
                              {adminAuthed && <HealthExceptionButton files={[a.filename]} />}
                            </div>
                            {a.missing && <div className={styles.healthMissing}>{MISSING_NOTICE}</div>}
                            <div className={styles.healthCodes}>
                              <span>{a.part} · <CopyText text={a.project_code} /></span>
                              <span className={styles.healthFields}>
                                {a.fields.map(f => `${f.label} ${f.value.toLocaleString()}`).join(' · ')}
                              </span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                </div>
              )}
          </div>
          ) : null}

          {activeTab === 'kpi' && <KpiActionBar />}
          {activeTab === 'performance' && <PerformanceActionBar />}


          {/* ⚙ 드롭다운을 닫아도 진행 상황을 놓치지 않도록 — 설정창 밖에 항상 보이는 작은 배지.
              권한 없는 사람에겐 이 기능 자체가 안 보여야 해서 isAuthed일 때만(2026-09-23 요청,
              "페이지에 재추출중입니다 스피너가 있어야할듯 — 전체 스켈레톤까진 필요없고") */}
          {extractBadge.mounted && (
            <Button unstyled
              className={`${styles.extractRunningBadge} ${extractBadge.closing ? 'closingDrop' : ''}`}
              onClick={() => { setExtractPreset(undefined); setExtractOpen(true); }}
              title="PPT 데이터 추출이 진행 중입니다. 클릭해서 자세히 보기"
            >
              <span className={styles.extractSpinner} aria-hidden />
              추출 중…
            </Button>
          )}

          {/* 관리자 기능 — 관리자에게만 보임. 누르면 관리자 기능 창(모달, 2026-10-29). 파트별 인원 입력 아이콘은 헤더에서 뺌 —
              실적 탭 "파트별 인원" 카드 오른쪽 끝으로(AdminQuickActions). 로그인 요구가 꺼져 있을 땐 #/admin 주소로 들어가 관리자 로그인 폼을 씀 */}
          {adminAuthed && (
            <Button unstyled
              className={`${styles.settingsBtn} ${styles.adminBtn}`}
              onClick={() => { setAdminTab('data'); setAdminOpen(true); }}
              aria-label="관리자 기능"
              title={extractJob.isRunning ? '관리자 기능 (PPT 추출 중…)' : '관리자 기능'}
            >
              <PersonIcon />
            </Button>
          )}

          {/* 일반 사용자 — 같은 자리 사람 아이콘이 계정 드롭다운을 폄(2026-11-06). 사번과, 이 브라우저에 "파일 열기 도구 설치됨"을 표시하는 버튼.
              설치 직후 자동 표시가 다른 브라우저·접속 주소로 가면 파일·폴더 버튼이 안 보이는데(서버는 설치 여부를 모름) 그때 여기서 직접 켬 */}
          {account.visible && (
            <div className={styles.settings} ref={accountRef}>
              <Button unstyled
                className={`${styles.settingsBtn} ${styles.adminBtn}`}
                onClick={() => setAccountOpen(v => !v)}
                aria-label="내 계정"
                aria-expanded={accountOpen}
              >
                <PersonIcon />
              </Button>

              {accountDrop.mounted && (
                <div className={`${styles.dropdown} ${accountDrop.closing ? styles.closing : ''}`}>
                  <div className={styles.section}>
                    <span className={styles.sectionLabel}>내 계정</span>
                    <div className={styles.accountRow}>
                      <span className={styles.accountName}>
                        {account.name ? `${account.name} · ` : ''}사번 {account.empNo || '-'}
                      </span>
                    </div>
                  </div>

                  {account.toolOffered && (
                    <>
                      <div className={styles.divider} />
                      <div className={styles.section}>
                        <span className={styles.sectionLabel}>파일 열기 도구</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          className={styles.financeBtn}
                          aria-pressed={account.installed}
                          onClick={account.installed ? account.clearInstalled : account.markInstalled}
                          title={account.installed ? '누르면 표시를 해제합니다' : '이 PC에 이미 설치했다면 눌러 파일·폴더 바로가기 버튼을 보이게 합니다'}
                        >
                          {account.installed ? '✓ 이 브라우저: 설치됨 (해제)' : '✓ 이 브라우저: 설치됨으로 표시'}
                        </Button>
                        <span className={styles.accountHint}>아직 설치 전이면 ⚙ 설정 &gt; 파일 열기 도구에서 설치하세요.</span>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 알림 종 — 관리자에게만, 사람 아이콘과 ⚙ 사이(2026-11-05). 추출 현황의 안 읽음·열기 실패·원본 수정됨이 새로 생기면 알림 팝업 + 종에 빨간 점(숫자 없음,
              종을 열어 확인하면 꺼짐 — 2026-11-06). 팝업·드롭다운의 [추출 현황 열기] → 데이터 탭, [알림 설정] → 알림 탭(확인 시각·빈도만 있음) */}
          {adminAuthed && (
            <NotificationBell
              onOpenData={() => { setAdminTab('data'); setAdminOpen(true); }}
              onOpenSettings={() => { setAdminTab('alert'); setAdminOpen(true); }}
            />
          )}

          <div className={styles.settings} ref={ref} data-tour="settings">
          <Button unstyled
            className={styles.settingsBtn}
            onClick={() => setOpen(v => !v)}
            aria-label="설정"
            aria-expanded={open}
          >
            <GearIcon />
          </Button>

          {settingsDrop.mounted && (
            <div className={`${styles.dropdown} ${settingsDrop.closing ? styles.closing : ''}`}>
              <div className={styles.section}>
                <span className={styles.sectionLabel}>테마</span>
                {/* 다른 설정 줄과 같게 [모드 이름+아이콘 | 토글 오른쪽]. 아이콘은 지금 테마 것 하나만 — key로 바뀔 때마다 살짝 등장 */}
                <div className={styles.row}>
                  <span className={styles.rowText}>
                    {theme === 'dark' ? '야간 모드' : '주간 모드'}
                    <span key={theme} className={`${styles.themeIcon} ${theme === 'dark' ? styles.moon : styles.sun}`}>
                      {theme === 'dark' ? <MoonIcon /> : <SunIcon />}
                    </span>
                  </span>
                  <Toggle checked={theme === 'dark'} onChange={toggleTheme} />
                </div>
              </div>

              <div className={styles.divider} />

              <div className={styles.section}>
                <span className={styles.sectionLabel}>그래프 수치{kbd('G')}</span>
                <div className={styles.row}>
                  <span className={styles.rowText}>{chartLabels.checked ? '표시 중' : '숨김'}</span>
                  <Toggle checked={chartLabels.checked} onChange={chartLabels.toggle} />
                </div>
              </div>

              <div className={styles.divider} />

              {/* 표 금액·비율 실제값 — 켜면 프로젝트 상세·재무 이력·재무 검색 결과·재무 데이터 모달 표가
                  억/만 축약·반올림 대신 원본 값(툴팁 값)을 표시. 표마다 두지 않고 전역 설정으로 */}
              <div className={styles.section}>
                <span className={styles.sectionLabel}>표 실제값{kbd('W')}</span>
                <div className={styles.row}>
                  <span className={styles.rowText}>{showRawValues ? '원 단위' : '억/만 반올림'}</span>
                  <Toggle checked={showRawValues} onChange={toggleRawValues} />
                </div>
              </div>

              <div className={styles.divider} />

              {/* 완료 프로젝트 재무 대조 — 프로젝트 상세에 재무 이력(완료) 매출·직접원가 컬럼을 붙이고 비교 칸 테두리를 빛나게 */}
              <div className={styles.section}>
                <span className={styles.sectionLabel}>재무 대조(완료 프로젝트){kbd('F')}</span>
                <div className={styles.row}>
                  <span className={styles.rowText}>{showFinCompare ? '실적현황 ↔ 재무 이력' : '끔'}</span>
                  <Toggle checked={showFinCompare} onChange={toggleFinCompare} />
                </div>
              </div>

              <div className={styles.divider} />

              {/* [주석 처리 2026-10-29] 바로가기 > 재무데이터 확인 — 프로젝트 상세 표 제목줄의 "재무 상세" 버튼(FinanceDetailButton)이 대신함.
                  복구하려면 이 블록과 위쪽 import(FinanceDataModal)·financeModalOpen state·아래 모달 렌더 주석을 같이 풀 것.
                  (원래 취지: 재무 데이터 탭이 네비게이션에서 빠져 재무 원본 표만 단독으로 볼 방법이 없다는 요청 — 2026-09-22.
                   다른 액션 버튼들과 같은 Button ghost variant로 사이트 톤에 맞춤)
              <div className={styles.section}>
                <span className={styles.sectionLabel}>바로가기</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className={styles.financeBtn}
                  onClick={() => { setFinanceModalOpen(true); setOpen(false); }}
                >
                  재무데이터 확인
                </Button>
              </div>

              <div className={styles.divider} />
              */}

              {/* 파일 열기 도구(2026-11-06) — 파일·폴더 바로가기가 서버 PC가 아니라 이 PC에서 열리게 하는 PC별 설치 프로그램.
                  설치 표시가 켜지기 전까진 바로가기 버튼이 안 보이므로 설치 입구가 여기 */}
              {openTool.offered && (
                <>
                  <div className={styles.section}>
                    <span className={styles.sectionLabel}>파일 열기 도구</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className={styles.financeBtn}
                      onClick={() => { setOpen(false); openTool.openModal(); }}
                    >
                      {openTool.installed ? '설치 안내 · 다시 받기' : '설치하고 바로가기 켜기'}
                    </Button>
                  </div>

                  <div className={styles.divider} />
                </>
              )}

              <div className={styles.section}>
                <span className={styles.sectionLabel}>도움말</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className={styles.financeBtn}
                  onClick={() => { setOpen(false); tour.start(); }}
                >
                  사용방법(튜토리얼)
                </Button>
              </div>

              <div className={styles.divider} />

              {/* 계정 — 들어가자마자 로그인(2026-10-13). 로그아웃하면 로그인 화면으로.
                  로그인 화면을 꺼 둔 동안엔 로그인했을 때만(로그아웃은 관리자 페이지에도 있음) */}
              {(loginRequired || extractJob.authedName) && <>
              <div className={styles.divider} />
              <div className={styles.section}>
                <span className={styles.sectionLabel}>계정</span>
                <div className={styles.accountRow}>
                  <span className={styles.accountName}>
                    {extractJob.authedName || '로그인됨'}
                    {extractJob.isAuthed && <span className={styles.accountRole}>(관리자)</span>}
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => { setOpen(false); extractJob.logout(); }}>
                    로그아웃
                  </Button>
                </div>
              </div>
              </>}
            </div>
          )}
          </div>
        </div>
      </div>

      {/* {financeModalOpen && <FinanceDataModal onClose={() => setFinanceModalOpen(false)} />} */}
      {adminOpen && adminAuthed && <AdminModal initialTab={adminTab} onClose={() => setAdminOpen(false)} />}
      {extractOpen && adminAuthed && (
        <AdminExtractModal extractJob={extractJob} initialSelected={extractPreset}
          onClose={() => { setExtractOpen(false); setExtractPreset(undefined); }} />
      )}
    </header>
  );
};

export default Navbar;
