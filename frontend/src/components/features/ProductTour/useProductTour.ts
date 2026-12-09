import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { driver, type Driver, type DriveStep } from 'driver.js';
import 'driver.js/dist/driver.css';
import { useUiStore } from '@/store';
import { useVisible, useVisibilitySettings } from '@/hooks/useVisibility';
import { pathToTab } from '@/utils/routing';
import type { TabId } from '@/components/ui/TabNav/TabNav';
import {
  TOUR_VERSION, UPDATE_INTRO, pickTourSteps, resolveDescription,
  type TourContext, type TourStepDef,
} from './tourSteps';
import styles from './ProductTour.module.css';

/** 'full' = 전체 투어(처음 오는 사람·⚙ 사용방법), 'new' = 이미 본 사람에게 새로 추가된 단계만 */
type TourMode = 'full' | 'new';

/** 탭 전환 직후 lazy 페이지·데이터 로딩을 기다리는 최대 시간 — 넘기면 그 단계는 건너뜀 */
const WAIT_MS = 3000;
/** 첫 방문 자동 실행 지연 — 첫 화면 fadeUp 애니메이션이 끝난 뒤 시작 */
const AUTO_START_DELAY_MS = 1000;   // 로그인 화면이 걷히는 시간(0.5초) 뒤에 시작(2026-10-13)
/** 공개 범위 응답을 기다리는 최대 시간 — 서버가 안 닿아도 투어가 영영 안 뜨지는 않게(그땐 기본값 기준) */
const VISIBILITY_WAIT_MS = 5000;

const selectorOf = (def: TourStepDef) => (def.anchor ? `[data-tour="${def.anchor}"]` : undefined);

/** 실제로 화면에 보이는(레이아웃이 잡힌) 요소만 — 숨긴 탭(display:none)·visibility:hidden 배지는 제외 */
const findVisible = (def: TourStepDef): Element | null => {
  const sel = selectorOf(def);
  if (!sel) return null;
  const el = document.querySelector(sel);
  if (!el || el.getClientRects().length === 0) return null;
  return getComputedStyle(el).visibility === 'hidden' ? null : el;
};

const waitVisible = (def: TourStepDef, timeout: number) =>
  new Promise<void>(resolve => {
    const start = Date.now();
    const tick = () => {
      if (findVisible(def) || Date.now() - start >= timeout) resolve();
      else window.setTimeout(tick, 100);
    };
    tick();
  });

/**
 * 사용법 투어 (driver.js) — 탭을 넘나들며 TOUR_STEPS를 순서대로 안내.
 * 첫 방문 시 1회 자동 실행(ui.store `tourSeen`, localStorage), 이후엔 `start()`로 수동 실행.
 * Router 안에서만 호출 가능(useNavigate) — Navbar에서 사용.
 */
export const useProductTour = () => {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const tourSeen = useUiStore(s => s.tourSeen);
  const tourVersion = useUiStore(s => s.tourVersion);
  const markTourSeen = useUiStore(s => s.markTourSeen);

  // 단계 내용·노출을 가르는 화면 상태(2026-12-08) — 파일·폴더 바로가기 버튼은 공개 범위(서버) **그리고** 이 브라우저의 도구 설치 표시가
  // 있어야 보이므로(App의 FileOpenVisibleContext와 같은 조건), 안 보이는 버튼을 설명하지 않고 설치 안내를 대신 넣음.
  // ⚠️ useVisible을 `||`로 묶어 부르지 말 것(훅 호출 순서가 바뀌어 화면이 깨짐 — useOpenToolViewModel 주석 참고)
  const toolInstalled = useUiStore(s => s.openToolInstalled);
  const filePublic = useVisible('fileOpen');
  const folderPublic = useVisible('folderOpen');
  const requestPublic = useVisible('extractRequest');
  const { isLoaded: visibilityLoaded } = useVisibilitySettings();
  // 공개 범위 응답 전엔 기본값(바로가기 숨김)이라 투어 내용이 틀리게 나옴 — 응답을 기다리되 서버가 안 닿아도 영영 안 뜨지는 않게 상한을 둠
  const [visibilityWaited, setVisibilityWaited] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setVisibilityWaited(true), VISIBILITY_WAIT_MS);
    return () => window.clearTimeout(t);
  }, []);
  const ctxReady = visibilityLoaded || visibilityWaited;
  const ctx = useMemo<TourContext>(() => ({
    fileOpen:    filePublic && toolInstalled,
    folderOpen:  folderPublic && toolInstalled,
    request:     requestPublic,
    toolOffered: filePublic || folderPublic,
    toolMissing: (filePublic || folderPublic) && !toolInstalled,
  }), [filePublic, folderPublic, requestPublic, toolInstalled]);

  // 콜백 안에서 최신 탭을 읽기 위한 ref (driver 콜백은 시작 시점 클로저에 고정됨)
  const tabRef = useRef<TabId>(pathToTab(pathname));
  tabRef.current = pathToTab(pathname);
  const driverRef = useRef<Driver | null>(null);

  // mode 'new'는 자동 실행 전용 — ⚙ 메뉴 버튼은 인자 없이(또는 클릭 이벤트가 들어와도) 항상 전체 투어
  const start = useCallback((modeArg?: unknown) => {
    if (driverRef.current?.isActive()) return;
    const mode: TourMode = modeArg === 'new' ? 'new' : 'full';
    const originTab = tabRef.current;
    let busy = false;
    // 평소엔 안 보이는 단계(데이터 이상 배지 — 헤더에 있어 어느 탭에서든 판별 가능)는 시작할 때 아예 뺌.
    // 예전엔 단계 수(14)에 그대로 넣고 넘어갈 때 건너뛰어서 진행 표시가 12 → 14로 튀었음(2026-09-30)
    const picked = pickTourSteps({
      mode,
      seenVersion: Math.max(tourVersion, 1),   // 버전 기록이 없던 시절에 본 사람 = 1
      ctx,
      domVisible: def => !!findVisible(def),
    });
    // 이미 본 사람에게 보여줄 새 단계가 이 사용자에겐 하나도 없으면(기능이 안 열려 있음) 조용히 '봤음' 처리 — 매번 다시 시도하지 않게
    if (picked.length === 0) { markTourSeen(TOUR_VERSION); return; }
    // 새 단계만 보여줄 땐 맨 앞에 "새로 추가된 안내" — 지금 보던 탭에서 시작(탭을 억지로 옮기지 않음)
    const defs: TourStepDef[] = mode === 'new' ? [{ tab: originTab, ...UPDATE_INTRO }, ...picked] : picked;

    // 탭이 바뀌면 이동 → 요소가 뜰 때까지 대기 → 해당 단계로. optional 단계는 기다리지 않음
    const go = async (d: Driver, index: number) => {
      const def = defs[index];
      if (!def) { d.destroy(); return; }
      if (busy) return;
      busy = true;
      try {
        if (def.tab !== tabRef.current) navigate(`/${def.tab}`);
        if (def.anchor && !def.optional) await waitVisible(def, WAIT_MS);
        else await new Promise(r => window.requestAnimationFrame(r));
      } finally {
        busy = false;
      }
      if (d.isActive()) d.moveTo(index);
    };

    const steps: DriveStep[] = defs.map(def => ({
      // 함수로 넘겨야 이동 시점에 다시 찾음 — 못 찾으면(null) skipMissingElement로 건너뜀
      element: def.anchor ? (() => findVisible(def) as Element) : undefined,
      popover: {
        title: def.title,
        description: resolveDescription(def, ctx),
        side: def.side,
        align: def.align ?? 'start',
      },
    }));

    const d = driver({
      steps,
      showProgress: true,
      progressText: '{{current}} / {{total}}',
      nextBtnText: '다음',
      prevBtnText: '이전',
      doneBtnText: '완료',
      popoverClass: styles.popover,
      overlayOpacity: 0.55,
      stagePadding: 6,
      stageRadius: 8,
      smoothScroll: true,
      skipMissingElement: true,
      // 어두운 여백을 실수로 눌러도 종료되지 않게 — 기본값 'close' 대신 아무것도 안 하는 함수.
      // allowClose:false는 × 버튼까지 없애서 쓰지 않음(종료는 ×·ESC·마지막 '완료'로만)
      overlayClickBehavior: () => {},
      // driver 기본 hasNextStep()은 숨은 탭의 요소를 '없음'으로 보므로 인덱스로 직접 판단.
      // 요소가 끝내 없으면 moveTo 안에서 skipMissingElement가 진행 방향으로 건너뜀
      onNextClick: (_el, _step, { driver: drv }) => {
        const i = drv.getActiveIndex() ?? 0;
        if (i + 1 >= defs.length) { drv.destroy(); return; }
        void go(drv, i + 1);
      },
      onPrevClick: (_el, _step, { driver: drv }) => {
        const i = drv.getActiveIndex() ?? 0;
        if (i > 0) void go(drv, i - 1);
      },
      onDestroyed: () => {
        markTourSeen(TOUR_VERSION);
        driverRef.current = null;
        // 투어가 다른 탭에서 끝났으면 시작했던 탭으로 복귀
        if (tabRef.current !== originTab) navigate(`/${originTab}`);
      },
    });
    driverRef.current = d;

    const first = defs[0];
    if (first.tab !== tabRef.current) navigate(`/${first.tab}`);
    d.drive(0);
  }, [navigate, markTourSeen, tourVersion, ctx]);

  // 자동 실행 — 배포 전이라 계정 대신 브라우저(localStorage) 기준.
  // 처음 오는 사람은 전체 투어, 이미 본 사람은 본 버전 뒤에 추가된 단계만 한 번(2026-12-08)
  useEffect(() => {
    if (!ctxReady) return;
    const seenVersion = tourSeen ? Math.max(tourVersion, 1) : 0;
    if (seenVersion >= TOUR_VERSION) return;
    const t = window.setTimeout(() => start(tourSeen ? 'new' : 'full'), AUTO_START_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [ctxReady, tourSeen, tourVersion, start]);

  // 언마운트 시 오버레이가 남지 않도록
  useEffect(() => () => driverRef.current?.destroy(), []);

  return { start };
};
