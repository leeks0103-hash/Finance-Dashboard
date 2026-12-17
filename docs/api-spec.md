# API 스펙

> 2026-10-22 현재 코드 기준으로 다시 정리(예전 문서는 Jinja 메인 페이지·재무 API 몇 개만 있던 초기 구조). 전체 목록은
> `python -c "from app import app; [print(r) for r in app.url_map.iter_rules()]"` 로도 확인할 수 있다.
> 숫자 규칙(단위·집계 방식)은 CLAUDE.md "데이터 규칙"이 기준.

## 공통 규칙

- **로그인**: 관리자 기능의 "로그인 요구" 설정(`data/access.json`, 기본 켜짐)이 켜져 있으면 `/api/*`는 로그인 토큰 없이는 401.
  토큰은 헤더 `X-Extract-Key`(다운로드 링크는 `?token=`). 로그인 없이 부를 수 있는 것: `POST /api/auth/login`, `GET /api/auth/me`,
  `GET /api/settings/access`, 캐시 다시 읽기 3개(`/api/reload`·`/api/kpi/reload`·`/api/performance/reload`).
- **관리자 전용**: 표의 "관리자" 표시 — 일반 회원·미로그인은 403. 로그인 요구가 꺼져 있어도 관리자 전용은 그대로 403.
- **금액 단위**: 재무(`/api/data`·`/api/summary` 등) 원 · 실적현황(`/api/performance/*`) 천원 · 화면 표시용 억 변환은 프론트.
- **서버 페이지 표**(`/api/data`·`/api/kpi/data`·`/api/performance/data`): `page`·`page_size`·`search`·`field`·`sort_by`·`sort_dir`를 받고
  `{ data: [...], total }`을 돌려준다(정렬은 페이지를 자르기 전 전체 기준).
- 오류 응답은 `{ "ok": false, "error": "..." }` 꼴. `/api/*`의 404·405·500도 같은 JSON(HTML 오류 페이지·스택트레이스·예외 문구 없음, 상세는 서버 로그) —
  `app.py` 오류 핸들러(2026-11-04). 한글 등 비 ASCII 토큰·비밀번호는 500이 아니라 401/로그인 실패.
- **필터 파라미터**(`year`·`part`·`stage`·`team`·`progress`): 값이 빈 문자열(`?part=`)이면 **필터 없음**(엔드포인트 공통, `shared.nonblank`).
  실적 `part`는 원문자(①~)를 붙인 이름(`① AIㆍDS`, `/options` 값 그대로)과 뗀 이름(`AIㆍDS`) 둘 다 맞음 — `/summary/breakdown`의 `key`도 같음(없는 파트는 `available:false`).
- **필터 결과 0건**이어도 응답은 정상 응답과 **같은 키 집합**(값은 0·null·빈 목록) — `/api/summary`·`/api/performance/summary`(`base`는 시트 기준월이라 0건에도 채움)·`/api/kpi/summary`(항목 9행)·`/api/data-health`.
  시트 자체를 못 읽었을 때는 `total`이 빈 객체 `{}`.
- **열 필터 `cf`**(`/api/performance/data`·`/data/export`): 해석 못 하는 JSON·타입이 틀린 항목은 오류가 아니라 **무시**(해당 항목만 필터 없음).
  number 필터는 `flags: ["mismatch","over_start"]`(재무 대조 배지 체크박스, 2026-11-16)도 받음 — `jun_check_total`은 `mismatch`(상이), `est_cost`는 `mismatch`·`over_start`(착수↑)만 유효, 체크한 것끼리 **OR**, 이상/이하 범위와는 **AND**. 모르는 id·다른 열·계획 보기(`view=plan27`, 배지 없음)는 무시. 엑셀 다운로드 조건 줄에도 같이 적힘.
- 서버 페이지 표 `page`·`page_size`는 따로 해석 — 숫자가 아닌 `page`는 1, `page_size`가 숫자가 아니거나 1 미만이면 30(기본), 상한 초과는 상한(`/api/data` 5000 · KPI·실적 200).

## 인증

| 메서드 | 경로 | 설명 |
|---|---|---|
| POST | `/api/auth/login` | `{emp_no, password}` → `{token, emp_no, name, role}` (role = admin / user) |
| GET | `/api/auth/me` | 저장된 토큰이 아직 유효한지 + 역할 |

## 재무 (`finance.py`)

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/data` | 재무 원본 행(서버 페이지). 필터 `year`·`part`·`stage`(복수 가능), 검색 `search`+`field` |
| GET | `/api/summary` | 집계(합계·파트별·보고단계별·원가 구성, 파트별 이익율·지출/이익 비율 포함) |
| GET | `/api/summary/breakdown` | 차트 막대/조각 하나가 어떤 프로젝트 행의 합인지(`field`·`dim`·`key`) — 드릴다운 |
| GET | `/api/insights` | 이익율 상위 / 저수익·손실 / 코멘트 |
| GET | `/api/finance/missed-bid` | 미수주 프로젝트(비고의 `[미수주]` 태그) |
| GET | `/api/finance/codes` | 재무 이력이 있는 프로젝트코드 → 건수(실적 표의 숫자 배지용) |
| POST | `/api/finance/open-file` | 처리이력 기준으로 원본 PPT(또는 폴더) **열기 주소** 받기 `{filename, check?, folder?}` — 서버는 열지 않음(2026-11-06). `check`면 `{ok, checked}`만, 실제 요청은 `{ok, open_url:"hmcopen://f/<b64url경로>"}`(폴더는 `d/`) — 브라우저가 각 PC의 파일 열기 도구에 넘김. DRM 403 `blocked`·열람 중 409 `locked`·위치 없음 404는 그대로. KPI·추출 현황 열기도 같은 응답 |
| POST | `/api/reload` | 재무 엑셀 캐시 다시 읽기(로그인 불필요) |
| GET | `/api/export/pdf` | 현재 필터 기준 PDF |

`/api/data` 행 필드는 `docs/data-schema.md`.

## KPI (`kpi.py`)

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/kpi/data` | KPI 취합 행(서버 페이지) |
| GET | `/api/kpi/options` | 필터 옵션 |
| GET | `/api/kpi/summary` | KPI 집계(정식 코드·같은 코드+연도는 가장 진행된 단계 1건, 합계/평균 규칙은 CLAUDE.md). 조기입력 의심 `anomaly_count`·`anomalies`는 **프로젝트(파일·코드·보고단계) 단위 1건**(지표가 여러 개여도 1건, 지표는 `metrics:[{metric,value}]`, 예외 처리용 `id` 포함)이고 예외 처리한 건은 빠짐. `excepted`(예외 처리한 건 + `by`·`at`)는 **관리자 응답에만**(일반 사용자는 빈 목록) |
| POST | `/api/kpi/anomaly-exception` | **관리자** `{ids, done}` — 조기입력 의심 건 예외 처리(true)/해제(false). 처리 때 그 건의 지표·값 서명을 저장해 PPT 값이 바뀌면 자동 해제, 이상이 사라져도 정리(`data/kpi_anomaly_exceptions.json`). 지금 의심이 아닌 id는 400. `/api/kpi/data`는 예외 처리한 건의 행에 `_anomaly_excepted: true`를 붙이고 `anomaly_only=1`에서도 뺌 |
| GET | `/api/kpi/summary/breakdown` | KPI 집계 값의 산출 근거 프로젝트 목록 |
| POST | `/api/kpi/open-file` | 원본 PPT(또는 폴더) 열기 |
| POST | `/api/kpi/reload` | 캐시 다시 읽기(로그인 불필요) |

## 경영실적 (`performance.py`)

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/performance/views` | 전환 가능한 뷰 — `{actual:{available,base}, plan27:{available,sheet,year}}` (계획 시트가 없으면 `plan27.available=false`). **2027 계획 뷰는 관리자만(2026-12-07)** — 일반 사용자·미로그인에겐 `plan27={available:false,sheet:null,year:null}`(계획 시트도 안 읽음) |
| GET | `/api/performance/summary` | 집계 — 기준월(`base`)·합계·파트별·월별·원가 구성·진행률 등 (필터 `part`·`team`). **`?view=plan27`이면 계획 전용 응답**(`total.y26/y27/rate`·`by_part.rev26/rev27/…`(+`rev_per_head·profit_per_head·mgmt_per_head` = 27 계획 ÷ 현재 인원, 인원 없음·팀 필터로 여러 팀에 걸친 파트는 null)·`monthly`=계획 분배, `base`·누계·달성률 없음). `/data`·`/options`·`/data/export`도 `view`를 받음, `/insights`는 plan27에서 400·`/summary/breakdown`은 `available:false`. **`view=plan27`은 이 블루프린트의 모든 경로에서 관리자만 — 일반 사용자는 403 `{ok:false,error}`**(`performance._plan_view_admin_only`) |
| GET | `/api/performance/summary/breakdown` | 차트 막대 하나의 산출 근거(`chart`·`series`·`key`) |
| GET | `/api/performance/options` | 팀·파트·담당자 옵션 |
| GET | `/api/performance/data` | 프로젝트 상세(프로젝트당 1행, 서버 페이지). 필터 `part`·`team`·`progress`·열 필터 `cf`(JSON). **실적 보기 행엔 `kpi_nps`(교육만족도 NPS 점수, KPI 취합 보고단계가 '완료'인 행의 '26년 실적(프로젝트)' NPS를 프로젝트코드로 매칭 — 실적 엑셀 '진행' 칸은 보지 않음, KPI에 완료 보고가 없으면 null)·`kpi_nps_stage`(KPI에 완료 보고가 있으면 `'완료'`, 없으면 null — 화면·엑셀은 stage가 '완료'인데 `kpi_nps`가 null이면 '미실시'(완료 보고의 NPS 미입력), stage도 null이면 '-')가 붙음**(2026-12-15, 대상 기준 2026-12-16 변경). `cf` number 필터의 `unit`은 `eok`·`pct`·`score`(점수)
| | | **`extra_cols`**(2026-12-16): 실적 엑셀에 새로 생겨 코드 수정 없이 자동 추가된 열 `[{key:"extra__머리글", label}]` — 값은 각 행의 `key` 필드에 그대로(글자·숫자·null), 필터로 0행이어도 목록 유지, 계획 보기엔 없음 |
| GET | `/api/performance/data/export` | 프로젝트 상세 엑셀(같은 필터·정렬, 전체 페이지, 배지 포함). **'재무 보고단계' 열**(2026-12-15) — 재무 이력(2뎁스)에 있는 보고단계를 "착수 · 중간 · 완료" 꼴로(보고단계 순서·중복 없음, 화면 숫자 배지와 같은 코드 매칭, 없으면 빈 칸) + **두 번째 시트 '재무 이력'** — 1뎁스에 나온 프로젝트의 재무 이력(2뎁스) 행 전부를 한 행씩(NO.·프로젝트코드·프로젝트명·보고단계·연도·파트·매출·지출·직접원가·인건비·공통원가·경상이익·이익율·비고·원본 파일명·처리일·반영일, 금액 원 단위, 같은 코드는 한 번만, 완료 단계의 0은 빈 칸) |
| GET | `/api/performance/insights` | 목표 대비 부진·손실 저수익·코멘트 |
| GET | `/api/performance/fin-mismatch` | **관리자** 완료 프로젝트 중 실적↔재무 이력 매출·직접원가 상이 목록 |
| GET | `/api/performance/update-status` | **관리자** 새 실적 파일 자동 반영 상태(열 맞춤·계산식 검증 결과) |
| POST | `/api/performance/update-status/retry` | **관리자** 실패한 파일 다시 시도 |
| POST | `/api/performance/upload` | **관리자** 실적 엑셀을 `data/`에 올리기 |
| POST | `/api/performance/reload` | 캐시 다시 읽기(로그인 불필요) |

## 맨아워 (`manhour.py`, 2026-12-09) — 규칙의 기준은 `docs/manhour-spec.md`

> **2026-12-11부터 이 절의 모든 API(`/api/manhour/*`·`/api/settings/manhour-people`)와 `/api/ai/manhour`·`/api/download/manhour`는 관리자만** — 일반 회원은 403 `{ok:false,error:"관리자만 볼 수 있습니다"}`(`manhour._admin_only`). 다운로드 목록(`/api/download`)에서도 맨아워 항목은 관리자에게만 나옴.

**실적현황**의 당월 추정 매출·경상손익(프로젝트코드 매칭, 2026-12-10부터 — 직접원가는 안 씀)과 맨아워 취합의 참여비율을 합쳐 담당자별 매출·경상손익을 계산한다. 경상손익은 프로젝트 값을 참여비율로 **배분한 값**. 금액 단위 **원**. 공통 필터 `year`·`team`·`part`·`who`(담당자 정확한 이름) — 빈 값은 필터 없음. **`part`는 여러 번 붙일 수 있음**(`?part=PM&part=SW`, 2026-12-10 — 경영실적과 같은 파트 칩 다중 선택). 집계 단위(`level`)는 담당자 → project, 파트 하나 → person, 파트 여럿 또는 팀 → part, 그 외 → team.
프로젝트 상태 `status`(앞일수록 우선, 모두 서버가 만든 사유 `issue`가 함께 옴 — 산출 근거 `basis.issue`·`/diff`의 `issue`): `no_finance`(실적현황에 프로젝트코드 없음 — 표시 문구 "실적 없음") > `name_mismatch`(PPT·실적 프로젝트명 유사도 0.15 미만 — 코드 오타 의심) > `zero_revenue`(실적 매출 0원) > `bad_value`(참여비율·맨아워가 비었거나 숫자가 아님·참여비율 0~100 밖·맨아워 음수·맨아워 합 0) > `pct_sum`(참여비율 합 ≠ 100%, ±0.15%p 안은 100%) > `share_diff`(맨아워 비중 ≠ 참여비율, 1.0%p 미만은 같음) > `ok`. 응답의 `basis`에 `ppt_name`·`name_sim`·`name_hint`(유사도 0.30 미만이면 참고 표시)·`pct_ok`도 있다. `share_diff`여도 계산은 참여비율 기준.

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/manhour/options` | `years`(최신순, 연도를 모르면 "미상" 맨 뒤)·`teams`·`parts_by_team`·`persons`(이름·팀·파트·참여 프로젝트 수·`ambiguous`)·`unassigned`(팀·파트 미지정 이름)·`updated_at`. 팀·파트를 모르는 사람은 "미지정" |
| GET | `/api/manhour/summary` | `base.perf`(`{year,month}` — 금액의 기준 실적 시트)·`base.all_projects`(`{projects, missing, total_revenue, total_profit}` — 모든 사람이 진행한 전체 프로젝트의 총매출·총 경상손익, **연도만 적용**하고 팀·파트·담당자 필터와 무관, 프로젝트마다 한 번씩, `missing` = 실적에 없어 금액이 빠진 프로젝트 수)·`kpis`(`mode`: scope/person — 범위 합계 또는 `who` 기준, `revenue`·`profit`·`profit_rate`)·`chart.rows`(`level` = 팀 → 파트 → 개인 → `who`면 프로젝트별, 매출·경상손익·손익률·맨아워)·`chart.recon`(Σ담당 매출 = 총매출 — 범위가 프로젝트 참여자를 다 포함할 때(`complete`)만 `ok` true/false, 아니면 null)·`persons`(개인별 카드: 참여 프로젝트·맨아워·참여 기여도 = 담당 매출 ÷ 범위 전체 매출 + 프로젝트별 막대)·`scale`(카드 공통 눈금 — `rev_max`, `profit_max`(경상손익 절댓값 최댓값, 음수 가능)). 데이터가 없어도 같은 키 집합 |
| GET | `/api/manhour/data` | 1뎁스 표 — 담당자별 전 프로젝트 합산(서버 페이지 `page`·`page_size`(상한 200)·`sort_by`·`sort_dir`·`search`). 참여비율 `pct_weighted` = Σ담당 매출 ÷ Σ참여 프로젝트 총매출(가중평균, 단순 평균 아님). **맨아워 기준**(비교용): `rev_mm`·`profit_mm` = 프로젝트별 맨아워 비중으로 계산해 합산한 개인 총 담당 매출·경상손익, `share_weighted`(맨아워 비율) = Σ`rev_mm` ÷ Σ참여 프로젝트 총매출 — 참여비율은 안 씀, 참여자 맨아워가 빈 프로젝트가 있으면 None. `total_rev`·`total_dc` = 참여한 프로젝트 **자체**의 총매출·직접원가 합(참여비율·맨아워 미적용, 프로젝트마다 한 번씩, 재무 보고 없는 프로젝트는 빠지고 전부 없으면 null) — `rev`·`dc`는 그 사람 몫(×참여비율)의 합. 모두 정렬 키. 기본 정렬 담당 매출 큰 순 |
| GET | `/api/manhour/data/projects?who=` | 2뎁스 — 그 사람이 참여한 프로젝트별 행 + `basis`(산출 근거: 총매출·직접원가·참여비율 합·맨아워 비중·Σ참여자 매출·재무 이력 중 쓴 행·맨아워 출처 파일). `who` 없으면 400 |
| GET | `/api/manhour/diff?code=` | "상이" 팝업 — 참여자별 맨아워 비중 vs 참여비율, 두 기준의 담당 매출·차이·합계. 없는 프로젝트 404 |

담당자의 팀·파트 명단(결정 4) — 서버 저장 `data/manhour_people.json`(git 제외). 관리자가 고친 값이 우선, 없으면 실적 엑셀의 프로젝트 담당자(`manager`)·팀·파트에서 채움(사람마다 가장 많이 나온 팀·파트, 팀이 여럿이면 `ambiguous`).

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/settings/manhour-people` | `{people:{이름:{team,part,source('perf'\|'admin'),ambiguous}}, unassigned:[이름]}` — 로그인한 누구나 |
| PUT | `/api/settings/manhour-people` | **관리자** `{people:{이름:{team,part}}}` — 고친 명단 **전체 교체**(실적 기준값은 안 건드림). 팀·파트 40자 이하·최대 500명, 잘못된 값 400 |

## 설정 (`app.py`) — 서버 저장(`data/*.json`, git 제외)

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET / PUT | `/api/settings/access` | 로그인 요구 켬/끔 `{loginRequired}` — GET은 누구나, PUT은 **관리자** |
| GET / PUT | `/api/settings/visibility` | 기능별 공개 범위(all/admin/none): `fileOpen`·`folderOpen`·`achieveRate`·`aiInsight`·`extractRequest`·`kpiAnomaly`(KPI 조기입력 의심 안내 배너 — 기본 all, 관리자가 배너 ×로 닫으면 none) — PUT은 **관리자** |
| GET / PUT | `/api/settings/perf-update` | 실적 탭 "경영실적 현황 업데이트" 칸(라벨·날짜) — PUT은 **관리자** |
| GET / PUT | `/api/settings/headcount` | 파트별 인원 `{parts:{파트명:현재 인원}, plan_parts:{파트명:계획 인원}, updated_at, updated_by}` — GET은 로그인한 누구나, PUT은 **관리자**(`{parts, plan_parts?}` 전체 교체, `plan_parts`를 안 보내면 저장된 계획 인원 유지, 0~100 · 소수 첫째 자리까지(4.5명 등), 빈 값/0 = 미입력). 계획 인원은 2026-10-27 화면에서 주석 처리(저장값만 유지). `/api/performance/summary`의 `by_part`가 이 값으로 `headcount`(현재)와 인당 필드(`rev_per_head_est`·`profit_per_head`·`mgmt_per_head`=추정÷현재 인원, 천원)를 채움 — `plan_headcount`·`rev_per_head_plan`은 주석 처리돼 응답에 없음 |

## PPT 추출·데이터 이상 (`app.py`, `extract_coverage.py`, `extract_requests.py`)

| 메서드 | 경로 | 설명 |
|---|---|---|
| POST | `/api/extract/run` | **관리자** 추출 시작 `{targets, mode: incremental/selected/reset/failed/cleanup, files?}` — `cleanup`(2026-12-09)은 **PPT를 열지 않고** 원본 폴더에 없는 파일(지워졌거나 이름이 바뀜)의 취합 행·처리이력만 지움. 선택·실패 재추출은 이 정리를 안 하므로 따로 둠. 스크립트의 안전장치(폴더 목록이 비었거나 읽기 오류, 행의 절반 넘게 지워질 때는 건너뜀)와 실행 시작 때 `data/backup` 복사는 그대로 |
| GET | `/api/extract/status` | 추출 진행 상태 |
| POST | `/api/extract/cancel` | **관리자** 진행 중 추출 중지 |
| GET | `/api/extract/coverage` | **관리자** 추출 현황(원본 폴더 파일 수 vs 추출된 것, 안 된 이유). 카드마다 `orphans`(결과 엑셀엔 있는데 폴더엔 없는 파일 — `cleanup`으로 정리), 항목마다 `hidden`·카드마다 `hidden_count`(숨김·시스템 속성 파일 — 탐색기에서 안 보일 수 있음, 상태와 별개 표시, 2026-12-09) |
| POST | `/api/extract/open-file` | **관리자** 추출 현황 목록의 원본 열기 |
| GET | `/api/notifications` | **관리자** 상단 바 알림 종 — 관리자가 정한 일정(기본 매일 08:00 한 번, `extract_alerts.py`)에 센 추출 현황 `{checked_at, last_attempt, last_error, finance:{pending,failed,modified}, kpi:{…}, total, settings, slots, next_check}`(아직 안 읽음·열기 실패·원본 수정됨·**원본 파일 없음**(`removed`, 2026-12-09 — 옛 저장값엔 없어도 0으로 읽음) 파일 수, 합계 0이면 알림 없음). `settings`=아래 일정, `slots`=하루 확인 시각 목록("HH:MM" — 서버가 정해진 시각이면 그대로·일정 간격이면 시간대 안 간격마다로 풀어 줌), `next_check`=서버가 계산한 다음 확인 시각(끔이면 null). 저장된 값만 돌려줌(NAS를 안 훑음) |
| PUT | `/api/settings/notifications` | **관리자** 확인 일정 — `{enabled: bool, days: [0~6 (월=0)], mode: "times"|"interval", times: ["HH:MM"…1~6개], interval_minutes: 30/60/120/180/240/360/480/720, window_start: "HH:MM", window_end: "HH:MM"(시작<끝)}` — 바꾼 항목만 보내면 나머지 유지, 잘못된 값은 400 `{ok:false,error}`. 응답은 위 조회와 같은 모양. 예전 `{frequency,time,interval_hours}`는 파일에 남아 있어도 읽을 때 새 모양으로 바꿈 |
| GET / PUT | `/api/settings/extract-auto` | **관리자** PPT 자동 추출 일정(2026-12-15) — 응답 `{settings:{enabled,days[0~6 월=0],times["HH:MM"…≤2]}, state:{last_slot,started_at,finished_at,ok,message}, next_run}`. PUT은 바뀐 항목만(잘못된 값 400 `{ok:false,error}`). 기본 꺼짐, 켜면 그 시각에 재무·KPI·맨아워 증분 추출을 서버가 대신 실행(`extract_auto.py`) |
| GET | `/api/data-health` | 데이터 이상 배지(KPI↔재무 코드 충돌·완료 보고 이상 등). `rows`·`finished_anomalies` 항목의 `missing: true`(2026-12-09) = 그 파일이 원본 폴더에 이미 없음(삭제·이름 변경)이라 옛 행 때문에 걸린 것 — 관리자가 추출 현황에서 "삭제된 파일 정리". 폴더를 못 읽으면 항상 false |
| POST | `/api/data-health/ack` | `{file, done}` "수정 완료" 표시(로그인한 누구나) |
| POST | `/api/data-health/exception` | **관리자** `{files, done}` 데이터 이상 예외 처리/해제 — 예외 처리한 파일의 이상은 `/api/data-health`의 `rows`·`conflicts`·`finished_anomalies`·`count`에서 빠지고 관리자 응답 `excepted`에만 남음. 이상의 내용이 바뀌면 자동 해제. 지금 이상이 없는 파일은 400 |
| POST | `/api/extract-requests/check` · `/api/extract-requests` | 업데이트(재추출) 요청 확인 / 남기기(로그인한 누구나). 남기기는 저장 직후 **알림 메일**(`request_mail.py`, 2026-12-17)을 별도 스레드로 보냄 — 꺼져 있거나 실패해도 응답은 그대로 `{ok:true, request}` |
| GET / PUT | `/api/settings/request-mail` | **관리자** 업데이트 요청 알림 메일(2026-12-17) — 응답 `{ok, enabled, last:{at,ok,message,file}\|null}`(`last` = 마지막 발송 시도, 실패 사유 포함·받는 주소는 안 남김). PUT `{enabled: bool}`(그 밖은 400). 기본 켜짐. 메일은 서버 PC Outlook 기본 계정 본인에게만, 같은 파일은 10분에 한 번 |
| GET | `/api/extract-requests` | **관리자** 남은 요청 목록 |
| POST | `/api/extract-requests/dismiss` | **관리자** 요청 지우기 |

## 다운로드·AI·시크릿 키 메일

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/open-tool/download?origin=` | 파일 열기 도구 설치 zip(`HmcOpen.zip`, 소스 `tools/HmcOpen/`) — 받을 때 만들어서 `root.txt`(도구가 열어도 되는 NAS 보고서 폴더 = `paths.PPT_SOURCE_DIR`)와, `origin`이 `http(s)://호스트[:포트]` 꼴일 때 `url.txt`(설치 후 `/?opentool=1`로 열 대시보드 주소)를 넣음. 링크라 토큰은 `?token=` |
| GET | `/api/download` · `/api/download/<key>` | 받을 수 있는 엑셀 목록 / 파일(프로젝트 상세는 받을 때 새로 생성 — 쿼리와 상관없이 **필터 없는 전체**, 필터·검색은 `/api/performance/data/export`). 없는 키는 `404 {ok:false,error}` |
| GET | `/api/ai/finance` · `/api/ai/kpi` · `/api/ai/manhour` | H-Chat 분석문(캐시 `data/ai_analysis_cache.json`, `?force=1` 재분석). **1회 90~100초** 걸림. `manhour`(2026-12-10)는 가장 최근 연도의 **팀·파트 단위** 지표만 넘김(개인 이름 미전달, 금액은 억 환산 후 전달, 손익 없음). 맨아워 추출 파일이 없어 화면이 시험 데이터일 땐 분석 안 함. 캐시 키 = 맨아워·재무 추출 엑셀·담당자 명단·실적 엑셀의 수정 시각 |
| GET | `/api/secret-mail` | **관리자** 명단 + 보낸 기록 + 보내는 계정(키는 응답에 없음) |
| GET | `/api/secret-mail/account-diff` | **관리자** 명단 엑셀 vs `.env` 일반 회원 대조(읽기만) |
| GET | `/api/secret-mail/preview?emp=` | **관리자** 그 사람에게 갈 메일 그대로(키만 가림) |
| POST | `/api/secret-mail/send` | **관리자** `{mode: all}` 또는 `{mode: selected, emps}` — Outlook으로 한 사람씩 |
| GET / POST | `/api/secret-mail/status` · `/cancel` | **관리자** 발송 진행 상태 / 중지 |
| GET | `/api/anomaly-mail` | **관리자** 데이터 이상 안내 메일(2026-12-16, `anomaly_mail.py`) — 재무↔KPI 코드 불일치 보고서를 담당자별로 묶은 목록 `{sender, sender_error, sender_name, intro, required, groups:[{key, owner:{name,mail}\|null, note, title(지난번 호칭), candidates:[이름 — 명단 밖 사람 포함], files:[{file, finance_codes, kpi_codes, pending, acked, sent:{at,to}\|null}]}], contacts:[{name,mail}], errors}`. 담당자는 지난번 그 파일로 보낸 사람 > 실적현황 `manager`(재무·KPI 정식 코드로 매칭, 1명일 때만) — **추천일 뿐**이고 못 정하면 `owner:null`(파일마다 따로 묶음). 원본 폴더에 없는 파일·관리자 예외 처리한 파일은 제외, `sent`는 이상 내용이 그대로일 때만 |
| POST | `/api/anomaly-mail/preview` | **관리자** `{owner(받는 사람 이름), title?(호칭 — 비우면 '님'), cc?(참조 이름 목록 — 받는 사람처럼 이름만, 최대 10명, 2026-12-17), sender(보낸 사람 이름), files}` → `{to, cc:[{name,mail,source}], source('명단'\|'Outlook 주소록'), owner, title, sender, subject, html, text, count}` — 실제로 보낼 메일과 같은 함수로 만든 것(표 열: No·파일명·**파일 경로**(원본 NAS 전체 경로, 못 찾으면 '-')·재무 코드·KPI 코드). **받는 사람·보낸 사람은 필수**(비었거나 사번 같은 숫자·특수문자면 400 — 문구의 `{받는사람}`·`{보낸사람}` 자리를 `str.replace`로 채움, `anomaly_mail.CODE_MISMATCH_TEXT`). 목록 응답의 `sender_name`은 로그인한 관리자 이름(보낸 사람 칸 기본값, 못 찾으면 빈 값), `intro`는 자리가 든 서두 문구 |
| POST | `/api/anomaly-mail/send` | **관리자** `{owner, title?, cc?, sender, files, draft?, resend?}`(`cc` 이름도 주소는 서버가 명단→Outlook 주소록에서 찾아 같은 메일에 참조로 붙임 — 받는 사람·다른 참조와 같은 주소는 한 번만, 못 찾으면 400) — 한 사람에게 한 통(`sender`가 요청에 있으면 비어 있어도 그 값만 씀 — 화면에서 비운 걸 로그인 이름으로 대신 채워 보내지 않음, 키 자체가 없을 때만 로그인한 관리자 이름)(파일이 여럿이면 표로 묶음). **받는 사람은 이름으로만 받고 주소는 서버가 찾음 — 명단 엑셀에 있으면 명단, 없으면 Outlook 주소록(회사 전체)에서 이름으로**(한 명으로 정해지지 않으면 400, `to` 같은 값은 무시, 2026-12-17). 서버가 발송 직전 이상을 다시 계산해 이미 고쳐졌거나 대상이 아닌 파일이 있으면 409. 같은 이상 내용으로 이미 보낸 파일이 있으면 `resend:true`일 때만(409 `already`). `draft:true`면 Outlook 임시보관함에만 저장하고 기록 안 함. 기록 `data/anomaly_mail_sent.json`(`{파일명:{sig,to,owner,title,cc,at,by}}`) |
