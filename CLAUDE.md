# Finance Dashboard — CLAUDE.md

## 프로젝트 문서
- API 스펙: @docs/api-spec.md
- 데이터 스키마: @docs/data-schema.md
- 세션 진행 기록: @docs/session-log.md
- 알려진 문제 코드: @docs/known-issues.md

## 아키텍처

```
재무·KPI : NAS PPT 보고서 → 추출 스크립트(scripts/extract_*_ppt.py) → data/*.xlsx → Flask(finance.py·kpi.py) → React
실적현황 : 회사 '사업계획 통합관리 파일' 엑셀 → data/에 넣기만 → Flask(performance.py + perf_autoupdate.py 자동 반영) → React
```

## 기술 스택
- **Backend**: Python · Flask · pandas · openpyxl · waitress / H-chat(사내 LLM, `ai_insight._call_hchat`)
- **Frontend**: Vite · React 19 · TypeScript · Zustand · TanStack Query · TanStack Table · Chart.js · react-day-picker
- **데이터**: 로컬 엑셀 3종 — 재무 `data/재무관점 필수 데이터 추출.xlsx`(시트 `취합`, 16열) ·
  KPI `data/KPI 지표 데이터 추출.xlsx` · 실적 `data/*사업계획 통합관리 파일*.xlsx`(월마다 새 파일). 자세한 규칙은 아래 "데이터 규칙"

---

## Frontend 아키텍처 규칙 (`frontend/src/`)

### 레이어 의존성 (단방향, 절대 역방향 금지)
```
types/ → utils/ → api/ → store/ → hooks/ → hooks/viewmodels/ → ui/ → features/ → pages/ → App
```

### 각 레이어 책임

| 레이어 | 책임 | 금지 사항 |
|--------|------|-----------|
| `types/` | TypeScript 인터페이스만 | 로직 없음 |
| `utils/` | 순수 함수 (formatBillion 등) | 사이드이펙트 없음 |
| `api/` | HTTP 통신만 | 변환 로직 없음 |
| `store/` | Zustand 전역 상태 | API 호출 없음, DOM 조작 없음 |
| `hooks/` | React Query data fetching | 렌더링 없음 |
| `hooks/viewmodels/` | **데이터 fetch + 변환 + null 처리 전부** | 컴포넌트 import 없음, presentation 색상 계산 없음 |
| `components/ui/` | 순수 presentational (props만) | hooks/api import 없음 |
| `components/features/` | ViewModel 호출 + ui 조합 | 비즈니스 로직 없음 |
| `layouts/` | Navbar, FilterBar 조합 | 직접 API 호출 없음 |
| `pages/` | 섹션 조합 + ErrorBoundary | 직접 API 호출 없음 |
| `App.tsx` | lazy + Suspense + 초기화 훅 관리만 | |

### 핵심 원칙: 훅이 모든 걸 책임진다

```tsx
// ❌ 컴포넌트에 로직 있으면 잘못된 것
const { data, isLoading } = useSummary();
if (isLoading || !data) return <Skeleton />;
return <KpiCard value={formatBillion(data.total_revenue)} />;

// ✅ ViewModel이 책임, 컴포넌트는 렌더링만
const vm = useKpiViewModel();
if (vm.isLoading) return <Skeleton />;
return <KpiCard value={vm.revenue} />;
```

### 버튼은 반드시 `<Button variant="...">` 사용
- `variant`: primary / danger / success / ghost
- `loading` prop으로 로딩 상태 처리
- **`<button>` 직접 사용 절대 금지** — 코드 작성 시 즉시 거부
- 단, `<select>`는 직접 사용 허용 (스타일링은 pageSize CSS class 사용)

### 상태관리 규칙
- 서버 상태 → TanStack Query (useSummary, useProjects 등)
- 클라이언트 상태 → Zustand store (filter.store, theme.store, ui.store)
- `store/` 안에서 DOM 조작·localStorage 직접 접근 금지 — `persist` 미들웨어 또는 subscribe 사용
- ViewModel이 presentation 색상(labelColor 등)을 파라미터로 받지 않음 — theme은 store에서 직접 읽기

### useMemo / useCallback 사용 규칙
- **반환 객체 리터럴 안에서 useCallback 선언은 정상** (React가 hook 순서를 함수 최상위 기준으로 판단)
- useMemo deps에 객체/배열이 들어가면 **같은 참조인지 확인** — ViewModel useMemo 결과는 stable
- string primitive는 deps에서 값 비교 → 안전
- **`useMemo` deps가 새 참조를 생성하는 경우** 메모이제이션이 무효화됨 — 주의

### key prop 규칙
- 리스트 렌더링 시 **인덱스(i) key 금지** — 내용 기반 key 사용
- 테마 전환 시 차트 리마운트가 필요한 경우 `key={theme}` 사용 (의도적)

---

## Backend 규칙 (app.py)

- `EXCEL_PATH`: `os.environ.get("EXCEL_PATH", 기본값)` — 환경변수 우선
- `load_excel()`은 프로젝트코드가 **빈 값**인 행만 제거(임시·미배정 코드 제외는 이익율 랭킹 `shared.is_ranked_valid_code`에서만) → 모든 API에서 일관성
- profit_rate 보정 시 logger.warning으로 추출 스크립트 디버깅 정보 남기기
- `_cache_lock` 보유 상태에서만 `load_excel()` 호출

---

## 데이터 규칙 — 숫자가 틀리지 않게 (반드시 지킬 것)

> 계산은 백엔드에서. 프론트는 받은 값을 단위 변환·표시만. 아래 규칙을 바꾸면 화면 숫자가 원본 엑셀과 어긋나니,
> 바꿀 땐 원본 엑셀로 직접 재계산해 대조하고 `docs/session-log.md`에 근거를 남긴다.

### 실적현황(경영실적 탭) — `performance.py`, `perf_autoupdate.py`, `paths.py`
- **파일 선택**(지금, `paths.PERF_PICK_NEWEST=True`): `data/` 바로 아래 이름에 `사업계획 통합관리 파일`이 든 `.xlsx/.xlsb` 중
  **파일명 날짜(`_yymmdd_`) 최신**, 없으면 수정 시각(`paths.perf_excel_candidates`). 하위 폴더(`경영실적 히스토리/`)·`~$` 잠금파일 제외.
  `.env PERF_EXCEL_PATH`는 data/에 후보가 없을 때만(False로 끄면 예전처럼 .env 우선)
- **시트 선택**: `YYYY년 (N월 집계|추정)` 중 (연,월) 최신, 같은 달이면 **집계 > 추정**(`_resolve_perf_sheet`)
- **기준월** = 그 시트의 N월(`summary.base`). 달력(오늘−1개월)으로 짐작하지 말 것(10-01 9월 실적이 없는데 9월로 칠해진 사고)
- **엑셀 위치**: 머리글 11~12행(`skiprows=10`, 2줄), 데이터 13행부터(`skiprows=12`). 열 번호는 0부터
- **열 매핑**(열 번호 → 필드) 우선순위: ① 코드 `_PERF_COL_MAPS[시트명]` ② 학습 맵 `data/perf_col_maps.json`
  ③ 둘 다 없으면 `perf_autoupdate.prepare`가 자동으로 만듦(아래). 매달 열이 밀릴 수 있음
  (8월: L열 '비딩여부' 삽입 / 9월: R열 'DK수정 (향후삭제)' 삽입 → `_PERF_COL_MAP_SEP` = 8월 맵에서 17 이상 +1)
- **새 파일 자동 반영 — 켜져 있음**(2026-10-15, `performance.PERF_AUTO_UPDATE`·`paths.PERF_PICK_NEWEST`·관리자 페이지(`#/admin`) > 실적현황 파일 섹션(`<PerfUpdatePanel />`)).
  끄면 새 시트가 나올 때 예전처럼 `scripts/check_perf_headers.py`로 대조해 `_PERF_COL_MAPS`에 맵을 **코드로** 추가해야 함.
  사람은 data/에 넣기만(관리자 페이지 > 실적현황 파일에 끌어다 놓기도 같음):
  1. 기준 시트 = 같은 파일 안 이미 아는 지난달 시트(없으면 직전에 잘 읽힌 파일의 시트)
  2. 머리글 글자 대조(difflib, **달·연도 숫자는 빼고 비교** "8월 점검"="9월 점검")로 열 옮김 → 못 찾은 필수 열만 H-chat이 제안
     (H-chat엔 **머리글 글자만** 보냄 — 금액·프로젝트명 등 데이터 전송 금지)
  3. **계산식 검증**(매출행, 오차 1천원, 항목별 95% 이상이어야 통과 — 9월 실측 전부 100%, 틀린 매핑은 30%대로 떨어짐):
     매출이익(BA) = 연간 합계(BH) − 직접원가(BB) / 경상손익(BF) = BA − 인건비(BC) − 공통원가(BD) − 관리비(BE) /
     BH = 1~12월 합 / 계획 대비 차이(AX) = BH − 최초사업계획(V) / 매출행 BB = 바로 아래 원가행 BH / 파트·프로젝트명 채워짐 / 매출행 50개 이상
  4. 통과 → 맵 학습·반영, 실패 → **직전 파일로 계속 표시** + 이유를 `data/perf_update_status.json`(관리자 페이지 > 실적현황 파일)에.
     실패한 파일은 안 바뀌면 다시 시도 안 함(관리자 창 "다시 시도"). 검증 기준을 느슨하게 바꾸지 말 것
- **양식 변화 자동 대응(2026-12-16)** — ① 새 열: 지난번 정상 시트(`data/perf_ref_labels.json`)에 없던 머리글의 열은 `extra__<머리글>` 필드로 읽어 프로젝트 상세 표 끝(NPS 앞)에 **추가 열**로 자동 표시(값 그대로, 계산·정렬 없음, 엑셀 다운로드 포함, `extra_cols`로 응답).
  ② 같은 시트 이름인데 열이 끼어들거나 순서가 바뀐 새 파일: 기존 맵이 검증에 실패하면 머리글 대조(순서가 바뀐 열은 머리글 글자로 직접 찾음)로 **자동 복구**, 맵은 **파일 전용(`파일명|시트`)**으로 학습(`perf_col_map(sheet, path)`).
  ③ 못 따라가면(머리글 행 위치·계산식·구조 변경 등 의미가 바뀐 개편) 틀린 숫자 대신 직전 파일 유지 + 이유를 관리자 상태에. 검증 기준(95%)은 그대로, 느슨하게 바꾸지 말 것
- **2027 사업계획 시트 = 계획 뷰(`?view=plan27`, 2026-10-29)** — 27년 파일의 `2027년 (사업계획)` 시트. 실적 뷰(위)와 **같은 파일·같은 자동 반영 절차**(`perf_autoupdate.prepare(view=)`),
  상태는 `perf_update_status.json`의 `plan27` 키(실적 상태는 최상위 그대로, `write_status`가 뷰별로 병합 — 서로 안 지움).
  - **카드 2줄(2026-12-07)**: 첫째 줄 "26 추정 / 27 계획", 둘째 줄 "27 추정 / 27 계획". 시트에 **27 추정 열이 없어** 둘째 줄 왼쪽은 '-'(데이터가 생기면 `usePerformancePlanViewModel.kpiCards27`에서 채움)
  - **관리자만 들어갈 수 있음(2026-12-07)**: 일반 사용자는 필터바 "보기" 칩에 2027년(사업계획)이 안 보이고(`usePerfViews`가 서버의 `plan27.available=false`를 받음, 필터바·`PerformancePage`·`usePerformanceOptions`가 `adminAuthed`로도 한 번 더 거름 — 예전에 저장된 plan27은 실적으로 되돌림), **서버도 `view=plan27`을 403**(`performance._plan_view_admin_only`, 주소로 직접 불러도 못 봄). 11-02·12-07에 한때 주석 처리로 숨겼다가 이 방식으로 바뀜
  - **시트 이름**: 연도 + '계획'이 든 시트(`performance.is_plan_sheet`, N월 실적 시트 제외). `(사업계획 참조)`·`기타. 사업계획 재정리(…)` 같은 보조 시트는 안 걸림. 실적 쪽 `_resolve_perf_sheet`는 그대로(계획 시트를 실적으로 뽑지 않음)
  - **기준월·실적·누계가 없음**: 월별 값(AT~BE)은 **계획 분배**. `jun_actual`·`acc_*`는 0, 달성률·진도율·인사이트·산출 근거(breakdown)·재무 대조·인당 차트는 이 뷰에서 미지원(`/insights`는 400)
  - **열 맵** `_PERF_COL_MAP_PLAN27`(실적과 **같은 내부 필드 이름 재사용 — 의미가 다름**): `plan_initial` ← Z "2026 연간 추정"(= 비교 기준, **최초계획 아님**) / `jun_check_total` ← AS "2027 사업계획 합계"(= 27 계획) / `chk_m01..12` ← AT~BE
    → 계산식 검증이 그대로 성립: 차이금액(AI) = 27 계획 − 26 추정(실측 100%). 검증 기준 95%는 실적과 동일, 느슨하게 바꾸지 말 것
  - **응답** `build_plan_summary`: `total.y26`/`y27`(매출·직접원가·공통원가·매출이익·인건비·관리비·경상손익)·`total.rate`(27÷26 %)·`by_part`(`rev26/rev27/cost26/cost27`+원가 구성)·`monthly`(계획 분배). 매출이익 = 매출 − (직접원가 + 공통원가).
    y27은 프로젝트 행 합, **y26의 공통원가·인건비·관리비·경상손익은 프로젝트 행에 없어 시트 맨 아래 합계 블록(2027 시트 960~966행, 라벨은 파트 열)의 Z 열**에서 읽음 → 팀·파트 필터 중이거나 못 읽으면 None('-')
  - **합계 블록 검증이 실적과 다름**: 블록 매출·원가는 사용여부가 비거나 미사용인 행까지 합친 값이라 비교 대상을 필터 전 전체 행 합으로(`_raw_category_sum`, `df.attrs["plan_blocks"]`). 대조(2026-10-29): 사용 행 27 매출 **387.49억**·직접원가 **244.92억** vs 블록 387.59/244.96억 — 차이는 **사용여부가 빈 1건**(세아제강 AI 교육, 매출 0.097억, 코드 `생성예정`).
    **2026-11-30 해결**: 사용여부 빈 행도 집계(`미사용`만 제외)로 바꿔 ver3.6 실측 27 매출 **38,723,506**·관리비 **4,675,027**천원 = 엑셀 합계와 일치
  - **화면**: 필터바 "보기" 칩(이름 = 실제 시트명) — 계획 시트가 있는 파일일 때만. 계획 보기의 "26 추정"은 2027 시트의 Z열 값이라 **2026 실적 보기의 추정과 다름**(교차 검증 2026-10-29: 392.2억 vs 359.91억 — 2027 시트에서 계약 통합 등으로 재정리, session-log). 2027 시트 상단(9~10행) 합계 셀은 행 합과 안 맞으니 쓰지 말 것
  - **양식이 바뀌어도 사람 손 없이 따라가기**: ① 열 맞추기 기준은 같은 뷰 안에서만 ② 기준 시트가 없으면 **`data/perf_ref_labels.json`의 마지막 정상 시트 머리글 스냅샷** 사용(직전 파일을 data/에서 치워도 유지) ③ 못 맞추거나 검증 실패 = 직전 파일 계속 표시 + 관리자 상태에 이유. 의미가 바뀐 양식(열이 아니라 구조 변경)은 사람이 코드로
- **단위**: 실적 금액은 전부 **천원**. 억 = 천원 ÷ 100,000. 엑셀 다운로드는 원(×1000). 손익률 = 원본(비율) × 100
- **행 구조**: 프로젝트당 **매출행 + 바로 아래 원가행** 2행(K열 구분). `use_yn != "미사용"`(빈칸 포함, 2026-11-30 변경)·구분 매출/원가만 씀.
  표는 `_merge_rev_cost_rows`로 1행(원가행 값은 `est_cost`·`plan_cost`·`cost__필드`), 집계(summary)는 매출/원가 분리 그대로
- **함정**
  - `jun_actual`(AO/AR "N월 실적")은 원본이 **1~12월 전체**(미래월 추정 포함) → 반드시 1~기준월(chk_m01~mNN)만 재합산(`read_perf_frame`)
  - '원가'가 두 뜻: 원가행(=직접원가만, BB) vs 손익의 총원가(직접+인건비+공통+관리비). "매출 − 원가"는 경상손익이 아니라 **매출이익**
  - 실적 탭 **"당해 연도 매출이익 (계획/추정)" 카드만** 매출 − (직접원가 + 공통원가)(2026-10-23, `total.plan_gross/est_gross`) — 추정 칸 공통원가는 매출행 BD 합, **계획 칸 공통원가는 시트 맨 아래 합계 블록의 '공통원가' 줄 최초사업계획 열(9월 집계 924행 W열, 20.33억)**(`_plan_overhead_from_block`, 라벨로 찾고 같은 블록 매출·원가 줄이 프로젝트 행 합과 같을 때만 사용, 못 읽거나 팀·파트 필터 중이면 추정 공통원가로 대체 `plan_overhead_source`). **단 공통원가 카드 자체는** 대체된 값을 계획 칸에 보이면 계획=추정으로 오해되므로 `plan_overhead_source == 'estimate'`일 때 계획 칸을 '-'로 비움(2026-10-27) 프로젝트 상세의 '매출 이익' 열(매출 − 직접원가, 엑셀 BA)과 정의가 다름
  - **계획 관리비·계획 경상손익**(2026-10-27, 관리비·경상손익 카드의 계획 칸): 같은 합계 블록의 '관리비'(9월 집계 44.31억)·'손익'(9.53억) 줄 최초사업계획 열(`_plan_mgmt_profit_from_block`). 손익 = 매출 − 원가 − 공통원가 − 인건비 − 관리비(**자산 줄 제외**)가 맞을 때만 사용. 팀·파트 필터 중이거나 못 읽으면 None → 계획 칸 '-'(공통원가와 달리 추정으로 대체 안 함). **계획 인건비**도 같은 블록 '인건비' 줄(9월 집계 925행 W열, 53.61억, `plan_labor`)
  - 경상손익(BF)은 연간 기준 — 누계 손익은 행별 배부율((BC+BD+BE)÷BA)을 누계 매출이익에 적용해 재구성(`acc_operating_profit`), 적자행은 간접비 0
  - 원가행의 BA~BG는 0 — 손익은 매출행만 합산
  - 손익률 평균은 **가중평균**(Σ경상손익 ÷ Σ매출), 행별 단순평균 금지(부호까지 달라짐)
  - 진행률/달성 = 누계 매출 ÷ **연간 추정 매출**(`est_progress_rate`), 계획 대비는 `achieve_rate`(관리자 공개 범위)
  - 프로젝트코드 **빈 값**만 → 프로젝트명으로 대체(같은 이름 K뉴딜 아카데미 SW/EM 2건은 코드가 같아짐 — "_파트명" 붙이기는 해봤다가 원복, 주석으로 남김)
  - 파트 `⑦ K뉴딜TF(SW)/(EM)` → `⑦ K뉴딜TF`로 통합. 화면 파트명은 원문자(①~⑳) 뗌(`stripPartPrefix`/`PART_PREFIX_RE`)
  - 묶음 키: 정식 코드(`^[A-Za-z]\d{10,}`)는 코드만, placeholder(생성예정·드롭·미정 등)는 코드+프로젝트명, **연속 행끼리만**
- **교육만족도(NPS) 열(2026-12-15)**: 프로젝트 상세 **맨 끝**(실적 보기만, 2027 계획 보기엔 없음). 값 = KPI 취합 '26년 실적(프로젝트)'의 NPS를 **프로젝트코드로 매칭**(`kpi.nps_actual_by_code` → `performance._attach_kpi_nps`, 응답 필드 `kpi_nps`·`kpi_nps_stage`).
  **대상 = KPI 취합에 보고단계 '완료' 행이 있는 프로젝트**(2026-12-16 — 실적 엑셀의 프로젝트 상세 '진행' 칸은 **보지 않음**: 진행이 아직 '착수'여도 KPI가 완료면 노출. 완료 보고에 값이 있으면 그 값, 미입력이면 '미실시'(KPI 취합의 N을 이 표에선 이렇게 표기) / KPI에 완료 보고가 없으면 '-', 화면·엑셀 모두. 응답 `kpi_nps_stage='완료'`가 "KPI 완료 보고 있음" 신호 — `kpi.nps_completed_codes`). **값의 출처 = KPI 취합 '보고단계'가 정확히 '완료'인 행**(2026-12-15 — 추가완료·착수·중간 단계의 값은 안 넘김, 완료 행 값이 미입력이면 다른 단계 값을 끌어오지 않음; 예전의 KPI 집계식 '가장 진행된 단계 1건'을 대체) · 정식 코드만 · 실적 시트 연도와 수행연도가 같은 행만. 미입력·0·하이픈(화면 KPI의 'N')은 값 없음 → 'N'(화면·엑셀 모두 KPI 취합과 같은 표기, 2026-12-15). 단계가 완료가 아니면 조기입력일 수 있어 셀 툴팁에 단계를 밝힘. 정렬·열 필터(점수 이상/이하)·엑셀 다운로드 포함
- **파트별 인당 차트(2026-10-23)**: 파트 인원은 원본에 없어 관리자가 수기 입력(관리자 페이지 > 파트별 인원 섹션 → `data/headcount.json`, 키는 원문자 뗀 파트명, 0~100 · 소수 첫째 자리까지) — **현재 인원(`parts`)만 씀**(계획 인원 `plan_parts`는 2026-10-27 화면·응답 모두 주석 처리, 서버 저장값만 유지). 인당 = 파트 금액 ÷ 인원, **백엔드가 계산**(`headcount.per_head_fields`, `api_perf_summary` by_part, 천원): 인당 매출 = 연간 추정 매출(`jun_check_total`) ÷ 현재 인원 / 인당 손익 = 연간 경상손익 ÷ 현재 인원 / 인당 관리비 = 연간 관리비 ÷ 현재 인원(인당 계획 매출은 주석 처리). 인원 미입력 파트·팀 필터로 행이 잘린 다팀 파트(K뉴딜TF)는 인당 값 None → 차트에서 제외. 화면 억 표기는 둘째 자리 버림(`toEokNum2`)
- **재무 대조(완료 줄)**: 실적 당월 추정 매출(BH)·직접원가(원가행 BH) vs 재무 이력 완료 단계 매출·직접원가, 1,000원 이상 차이 → "상이".
  당월 추정 직접원가 ≥ 재무 이력 착수 직접원가(1,000원 미만 차이는 같음, 착수 0·없음은 비교 안 함) → "착수↑"

### 재무(PPT 추출) — `finance.py`, `scripts/extract_financial_ppt.py`
- `data/재무관점 필수 데이터 추출.xlsx` 시트 `취합` 16열(`EXCEL_COLS`): 코드·연도·파트·단계·매출·지출·직접원가·인건비·공통원가·경상이익·이익율·비고·파일명·처리일·반영일·미수사유. 금액 **원** 단위
- 보고단계 순서(하드코딩, 프론트 `utils/stageOrder.ts`와 같게): 검토 → 사업계획 → 사전검토 → 제안 → 착수 → 중간 → 완료 → 추가제안 → 추가중간 → 추가완료
- **완료 보고 PPT는 매출·직접원가만** 채움 — 나머지 0은 '값 없음'(화면 회색)
- 출력 xlsx를 **Excel로 열지 말 것** — AIP 레이블이 붙어 암호화되면 openpyxl이 못 읽음(Excel COM 폴백은 있으나 느림). 재무 0건이면 이것부터 의심
- 추출은 열기 실패 파일이 조용히 옛 값으로 남을 수 있음(known-issues). SoftCamp DRM(`SCDSA`) 파일은 로컬 사본으로만 열기

### KPI — `kpi.py`, `scripts/extract_kpi_ppt.py`
- 집계 대상: 정식 코드만, "추가제안" 단계 제외, **같은 (정식코드, 수행연도)는 가장 진행된 단계 1건만**(추가완료 > … > 완료 > 중간 > 착수 > 제안 …)
- 합계/평균: 항목명에 `건수`·`매출액`이 있으면 합계, 아니면 평균. 26년 목표(사업계획)는 고정값(`_PLAN_TARGETS`)
- KPI 취합 표(화면)는 전체 행 그대로, 집계에만 위 규칙. 화면의 미입력·0·하이픈은 "N"

### 맨아워 — `manhour.py`, `scripts/extract_manhour_ppt.py` (2026-12-09, 금액 소스 변경 2026-12-10, 규칙의 기준은 `docs/manhour-spec.md`)
- **금액은 실적현황 엑셀에서**(2026-12-10 결정 — "PPT가 아니라 실적현황으로 판단"): 프로젝트코드로 매칭해 **당월 추정 매출(BH)**·**경상손익(BF)** 만(`manhour.perf_money`). 매출행만 합산(같은 코드 여러 행이면 합), 천원→원, **정식 코드만**(임시 코드는 '실적 없음'). **직접원가는 안 씀 — 코드에 '직접원가 주석 처리(2026-12-10)'로 남겨 둠**. 재무 PPT 값을 섞지 말 것
- 담당 매출 = 총매출 × **참여비율**, 담당 경상손익 = 프로젝트 경상손익 × 참여비율(**배분값** — 인건비·공통원가·관리비도 참여비율대로 나눈다는 가정, 화면에 밝힘). 손익률 = Σ담당 경상손익 ÷ Σ담당 매출(**가중평균**, 경상손익을 아는 줄끼리만), 값이 비면 0이 아니라 '-'
- **맨아워 기준 값**(비교용, `rev_mm`·`profit_mm`·`share_weighted`): 프로젝트별로 맨아워 비중(그 사람 M/M ÷ 그 프로젝트 참여자 M/M 합)을 곱해 **합산** — "내 맨아워 합 ÷ 전체 맨아워 합"을 곱하는 지름길 금지. 참여자 맨아워가 빈 프로젝트가 있으면 None. 참여비율은 이 계산에 안 쓰임
- 담당자 합산 참여비율도 **가중평균**(Σ담당 매출 ÷ Σ참여 프로젝트 총매출), 단순 평균 금지. 참여비율은 퍼센트 숫자 — 0~1 값을 비율로 추측하지 않음
- 프로젝트 상태 `no_finance(=실적 없음) > name_mismatch(PPT·실적 프로젝트명 거의 다름=코드 오타 의심, 유사도 <0.15) > zero_revenue(실적 매출 0) > bad_value(참여비율 0~100 밖·맨아워 음수·숫자 아님·합 0 — 사유 `issue`를 화면에 보임) > pct_sum(합 ≠ 100%, 허용 ±0.15%p) > share_diff(비중 ≠ 참여비율, 허용 1.0%p) > ok` — 이상한 값은 건너뛰지 말고 상태로 드러낼 것. 허용 오차·이름 유사도 기준은 `manhour.py` 상수(`PCT_SUM_TOL`·`SHARE_TOL`·`NAME_MISMATCH`·`NAME_HINT`), 값을 바꾸면 테스트가 경계를 고정함. 맨아워 비중과 참여비율이 다르면(`share_diff`) 계산은 참여비율, "상이" 표시. 모든 프로젝트에서 '참여자 현황' 열의 [조회]로 참여자 비교 팝업을 열 수 있음
- 연도 = 실적 시트 연도(`performance._perf_current_year`), 못 맞춘 프로젝트는 "미상". 실적 파일이 갱신되면(자동 반영) 맨아워 금액도 같이 바뀜
- 담당자의 팀·파트 = 관리자 수정 명단(`data/manhour_people.json`) > 실적 엑셀 `manager` 기준 > "미지정"
- 추출 결과 `data/맨아워 데이터 추출.xlsx`도 **Excel로 열지 말 것**(AIP 암호화). 관리자 > PPT 추출 대상 버튼에는 연결됨(`app.py _EXTRACT_SCRIPTS`, 선택 목록은 재무 추출 현황 기준) — **추출 현황 카드·알림 종에는 아직 없음**
- 담당자 팀·파트 명단은 관리자 기능 > 데이터 > 4 "맨아워 담당자 명단"(`ManhourPeoplePanel`)에서 고침 — 저장 대상은 `utils/manhourPeople.buildOverrides`(안 건드린 실적 기준 줄은 안 보냄, 둘 다 비우면 실적 기준으로 복귀)

### PPT 자동 추출 — `extract_auto.py` (2026-12-15)
- 관리자 기능 > PPT 추출 > **자동 추출**(기본 **꺼짐**, 서버를 띄우는 PC마다 `data/extract_auto_settings.json`이 따로). 켜면 정해진 요일·시각(하루 최대 2회, 기본 평일 12:00)에 **재무·KPI·맨아워 '증분' 추출**을 서버가 대신 실행 — 관리자 화면의 '증분' 버튼과 같은 경로(`app._extract_job`)라 진행 잠금·시작 때 백업·암호화 복원·캐시 갱신·알림 다시 세기가 그대로
- 안전 규칙: 예정 시각 뒤 **90분 안에서만** 시작(근무 중간에 서버를 켰을 때 뒤늦게 PowerPoint가 뜨는 일 방지) · 예정마다 **한 번만** 시도(실패해도 자동 재시도 없음, 다음 예정에) · 다른 추출이 돌고 있으면 시작 안 하고 grace 안에서 다시 확인 · 결과는 `data/extract_auto.json`(화면에 마지막 실행 표시). 하나 실패하면 이어서 안 돌리는 `_extract_job`의 기존 규칙도 그대로
- 서버가 예정 시각에 꺼져 있으면 그 회차는 건너뜀. 서버 시작 때만 스케줄러가 뜨므로(`__main__`) 코드 변경 뒤엔 Flask 재시작

### 파일·폴더 바로가기(↗) — 접속자 PC에서 열림 (2026-11-06)
- **서버는 파일을 열지 않는다.** `shared.open_source_file`은 검사(위치·DRM·열람 중)만 하고 `open_url`(`hmcopen://f|d/<base64url 경로>`)을 돌려줌 →
  브라우저가 각 PC에 설치한 **파일 열기 도구**(`tools/HmcOpen`, HKCU 프로토콜 등록·관리자 권한 불필요)로 넘겨 그 PC에서 연다.
  예전엔 서버 PC에서 `os.startfile`로 열어, 다른 PC 접속자가 눌러도 서버 PC에서 창이 열렸음. **서버에서 다시 직접 열게 하지 말 것**
- **보안은 도구(`open.ps1`)가 책임**: 주소의 경로를 믿지 않고 `root.txt`(= `paths.PPT_SOURCE_DIR`) 아래 PPT 확장자(.ppt/.pptx/.pptm/.pps/.ppsx)만 연다(..·슬래시·같은 접두사 폴더 거절).
  `PPT_SOURCE_DIR`을 바꾸면 도구를 다시 받아 설치해야 함. DRM(`SCDSA`) 파일은 서버가 check 단계에서 막음 — PC마다 DRM 에이전트가 원본을 제자리 재암호화했던 사고(2026-09-23) 때문
- **버튼은 설치한 브라우저에서만 보임**: 공개 범위(`visibility.json`, 서버)와 `ui.store.openToolInstalled`(브라우저 localStorage) 둘 다 켜져야 함. 서버(.env·DB)는 접속자 PC의 설치 여부를 알 수 없어 브라우저에 저장.
  설치 프로그램이 끝나며 대시보드를 `/?opentool=1`로 열어 표시(`useOpenToolMarker`), 다른 브라우저는 안내 창의 "이미 설치했어요". ⚙ 메뉴 > "파일 열기 도구"가 설치 입구
- `tools/HmcOpen/*.ps1`은 **UTF-8 BOM** 필수(없으면 Windows PowerShell 5.1이 한글을 깨뜨림 — `tests/test_open_tool.py`가 확인). 스크립트 고치면 사용자는 zip을 다시 받아 설치해야 반영

### 데이터 이상 안내 메일 — `anomaly_mail.py` (2026-12-16)
- 관리자 기능 > 메일 탭(시크릿 키 메일 아래 '데이터 이상 안내 메일'): 빨간 "!"(재무↔KPI 프로젝트코드 불일치)에 걸린 보고서의 담당자에게 확인 요청 메일을 Outlook으로(`secret_mail.send_mail`, 서버 PC 기본 계정). **자동 발송 없음** — 담당자별 카드에서 미리보기 → 관리자가 [보내기](한 통씩, 체크해서 한꺼번에도 한 통씩 순서대로). 유형을 늘릴 땐 `TEMPLATES`에 템플릿 + 대상 추출 함수 하나씩
- **담당자는 추천일 뿐**: 지난번 그 파일로 보낸 사람 > 실적 엑셀 `manager`(프로젝트 담당 — 보고서 작성자와 다를 수 있음, 2026-12-16 실측: 3건 중 1건이 직접 보낸 사람과 달랐음). 화면에서 카드마다 바꿀 수 있고, 못 정하면 직접 지정해야 보낼 수 있음
- **문구는 자리(`{받는사람}`·`{보낸사람}`)를 `str.replace`로 채움**(시크릿 키 메일의 `{url}{emp}{key}`와 같은 방식, `CODE_MISMATCH_TEXT` 한 곳). **받는 사람·보낸 사람은 필수** — 비면 보내기·미리보기 모두 거절(서버 400, 화면은 버튼 비활성). 보낸 사람은 로그인한 관리자 이름이 기본(본인일 수도 책임님일 수도 — `.env`에 이름이 없으면 명단 엑셀의 사번→이름, 사번을 이름으로 쓰지 않음)이고 화면 칸에서 고칠 수 있음
- **호칭**(2026-12-17): 명단에 직급이 없어(열: 사용자명·사원번호·EMAIL·시크릿키) 카드마다 관리자가 적음(매니저님·책임님 …, 한글·영문 10자 이하). 첫 줄 = `{받는사람}` = 이름 + 호칭(`박소민 매니저님,`), 비우면 `박소민님,`. 보낼 때 파일별 기록에 남아 다음 기본값
- **수신 주소는 요청에서 안 받음** — 이름만 받아 주소는 서버가 찾음: **명단 엑셀(`사용자명`·`EMAIL`)에 있으면 그 메일, 없으면 Outlook 주소록에서 이름으로**(`lookup_outlook` — 한 명으로 정해질 때만 `Resolved`, 없거나 동명이인이면 400이라 아무에게나 안 감. 명단 밖 담당자에게도 보내야 한다는 요청, 2026-12-17). 주소를 직접 입력하는 칸은 없음(주소 모양을 이름 자리에 적으면 거절). 미리보기에 찾은 주소와 출처(명단/Outlook 주소록)가 보임 — 보내기 전에 확인. 서버가 발송 직전에 이상을 다시 계산하고, 같은 이상 내용으로 이미 보냈으면(`data/anomaly_mail_sent.json`의 `sig`) `resend` 없이는 거절. **참조(CC)**(2026-12-17): 카드마다 '참조' 칸(쉼표로 여러 명, 이름만 — 주소 입력 칸 없음, 받는 사람과 같은 방식으로 명단→Outlook 주소록에서 찾음), 같은 사람 카드를 한 통으로 합치면 참조는 합집합, 지난번 참조가 다음 기본값. **메일 표에 '파일 경로' 열**(2026-12-17, 원본 NAS 전체 경로 — `extract_coverage.find_path`, 못 찾으면 '-'로 나가고 보내기는 막지 않음). **파일명 옆에 파일·폴더 바로가기(↗)**도 있음(추출 현황과 같은 `openCoverageFileOrAlert`, 이 PC에서 열림). 첫 실검증·서식 확인은 "임시보관함에만 저장(시험)"(`draft`)로
- `app.py`가 이상 목록 함수를 `anomaly_mail.configure(...)`로 넘겨줌 — 서버가 `python app.py`(`__main__`)로 떠서 `import app`을 하면 app이 두 번 로드됨. 코드 바꾸면 Flask 재시작

### 공통
- 코드(.py) 바꾸면 **Flask 재시작** 필요(`python dashboard_manager.py --start`). `/api/*/reload`는 엑셀만 다시 읽음
- `data/`의 xlsx·json(학습 맵·상태·공개 범위·업데이트 메모)은 git 제외. 비밀번호·`.env`는 절대 커밋 금지
- **맨아워 탭은 관리자만(2026-12-11)**: 탭 버튼·`/manhour` 주소(첫 화면으로 되돌림)는 관리자에게만 그려지고, **서버도 `manhour_bp` 전체·`/api/settings/manhour-people`·`/api/ai/manhour`·`/api/download/manhour`를 관리자가 아니면 403**(`manhour._admin_only`). 관리자 계정이 둘이라 둘 다 봄
- **관리자 > 그래픽 탭(2026-12-16, 2026-12-17부터 관리자 모두)**: 실적 탭 원가율 막대 위 수치/꺾은선·원가분석 막대/덤벨·진행 현황 막대/장미의 보기 방식은 **로그인한 관리자(`adminAuthed`) 누구나** 이 탭에서 고르고(탭 안에 방식별 화면 설명·적용 위치가 있음), 일반 회원은 저장값과 상관없이 늘 기본(막대). 선택은 그 브라우저(localStorage)에만 저장 — 서버 권한이 아닌 화면 구분
  (예전엔 `hooks/useIsOwner.ts` — 관리자 중 `frontend/.env.local`의 `VITE_OWNER_EMP_NO` 사번 한 명 — 한정이었음. 훅은 "나만 보는 시험 기능"용으로 남겨 뒀고 지금 쓰는 곳은 없음)
- **업데이트 요청 알림 메일(2026-12-17)** — `request_mail.py`: 사용자가 '업데이트 요청'을 남기면 서버가 **서버 PC Outlook 기본 계정 본인에게** 메일 한 통(별도 스레드, 요청 저장은 먼저·메일 실패는 요청에 영향 없음). **기본 켜짐**, 관리자 기능 > 알림 탭에서 끔(`data/request_mail.json`, PC마다 따로). 받는 주소는 요청으로 못 정함, 같은 파일은 10분에 한 번만, 마지막 발송 결과(실패 사유)를 화면에 보임. 테스트는 `tests/conftest.py` 안전장치로 진짜 Outlook을 못 엶
- 로그인: `utils/authMode.ts LOGIN_REQUIRED` + `app.py before_request`(지금 켜져 있음 — 끌 땐 둘 다). 계정 `.env ADMIN_ACCOUNTS`(관리자: 본인·책임님 2명, 손대지 말 것)·`USER_ACCOUNTS`(`scripts/fill_user_accounts.py`로 채움)

## 파일 구조
```
dashboard/
├── app.py                    # Flask 앱 — 블루프린트 등록, 로그인 검사, 추출 실행, 공개 범위·데이터 이상 API
├── finance.py / kpi.py       # 재무·KPI 엑셀 읽기·집계 API
├── manhour.py                # 맨아워 탭 — 재무 최종 단계 행 + 맨아워 취합 → 담당자별 매출·직접원가 계산·검증 API
├── performance.py            # 실적현황 읽기(read_perf_frame)·캐시·집계·프로젝트 상세·열 필터·엑셀 다운로드 API
├── perf_autoupdate.py        # 새 실적 파일 열 맞추기(자동·H-chat)·계산식 검증·상태 기록
├── perf_export.py            # 프로젝트 상세 엑셀(1뎁스 + 배지) 만들기
├── paths.py                  # 데이터 경로(실적 파일 고르기 perf_excel_candidates)
├── extract_alerts.py         # 관리자 알림 종 — 추출 현황(안 읽음·열기 실패·원본 수정됨)을 관리자가 정한 일정(요일·정해진 시각 또는 간격, 기본 매일 08:00 한 번, 관리자 기능 > 알림 탭)에 세어 data/extract_alerts.json에 저장(서버 시작 시 스케줄러, /api/notifications)
├── auth.py / shared.py / downloads.py / ai_insight.py
├── secret_mail.py / anomaly_mail.py  # Outlook 메일 — 시크릿 키 발송 / 데이터 이상 안내 메일(공용 발송 send_mail)
├── tools/HmcOpen/            # 접속자 PC에 설치하는 "파일 열기 도구"(hmcopen:// 핸들러) — 서버가 zip으로 내려줌(/api/open-tool/download)
├── scripts/                  # 추출 스크립트, check_perf_headers.py, fill_user_accounts.py
├── data/                     # 엑셀·상태 json (git 제외) — 경영실적 히스토리/ 에 지난 실적 파일
├── README.md                 # 프로젝트 설명 (한국어)
├── frontend/
│   └── src/
│       ├── store/            # filter.store, theme.store, ui.store
│       ├── hooks/viewmodels/ # KPI, Chart, Insight, ProjectTable VM
│       ├── components/ui/    # Button, KpiCard, Toggle, FilterChip ...
│       └── components/features/ # KpiSection, ChartSection ...
├── docs/
└── .claude/
    ├── settings.json
    └── skills/deploy/
```

## ⚠️ 최고 존엄 경고 — NAS 파일 절대 수정·삭제 금지
`\\10.206.32.3\기술교육팀` 하위 모든 파일은 **읽기 전용**. 수정·삭제·덮어쓰기 절대 금지.
extract 스크립트 소스로 NAS를 쓰더라도 출력은 반드시 로컬 `data/` 폴더로.
위반 시 즉시 작업 중단 후 사용자에게 경고.

**승인된 예외(2026-11-05, 이 한 파일만)**: `X:\매뉴얼맵 및 운영 규칙.html`(= `\\10.206.32.3\기술교육팀\1. 실 공통\2. 매뉴얼\`) —
매뉴얼맵 자동 갱신(`D:\manual\update_manual_map.bat`, 스케줄러 평일 08:00·14:00)이 `D:\manual\publish_manual_map.ps1`로 **이 파일 하나만** 덮어씀
(새로 생성된 정상 HTML일 때만 · 내용이 같으면 생략 · 덮어쓰기 전 `D:\manual\backup\`에 로컬 백업 · 실패 시 복원). 그 밖의 NAS 파일은 계속 읽기 전용.
매뉴얼맵 스크립트·산출물은 저장소가 아니라 `D:\manual\`에 있음(git 제외).

## 규칙
- 커밋 메시지는 한국어로 작성
- 세션 완료 시 `docs/session-log.md` 업데이트
- AI 지시사항(CLAUDE.md, settings.json)은 GitHub에 공유
- 품질 감사 보고서(`data/quality_report.xlsx`) 생성 시 최신 템플릿(`[내부용①] 재무관점 필수 데이터` 키워드) 미반영 파일은 제외 — 담당자 요청 기준

## Git
- Remote: `https://github.com/leeks0103-hash/Finance-Dashboard.git`
- Branch: `main`
