# 데이터 스키마

> 2026-10-22 현재 코드 기준으로 다시 정리. 실적현황·KPI의 열 위치·단위·검증식은 CLAUDE.md "데이터 규칙"이 기준이고,
> 여기엔 재무 시트 열과 서버가 쓰는 파일 목록만 둔다. 경로는 `paths.py`가 한 곳에서 정한다(.env `EXCEL_PATH` 등 우선).

## 데이터 파일 (`data/`, 전부 git 제외)

| 파일 | 만드는 쪽 | 읽는 쪽 |
|---|---|---|
| `재무관점 필수 데이터 추출.xlsx` (시트 `취합`) | `scripts/extract_financial_ppt.py` | `finance.py` |
| `KPI 지표 데이터 추출.xlsx` | `scripts/extract_kpi_ppt.py` | `kpi.py` |
| `맨아워 데이터 추출.xlsx` (시트 `취합`·`처리 이력`) | `scripts/extract_manhour_ppt.py` | `manhour.py` |
| `*사업계획 통합관리 파일*.xlsx` | 회사 파일을 `data/`에 넣기만 | `performance.py` + `perf_autoupdate.py` |
| `사용자 목록/현대엔지비사용자목록_*.xlsx` | 직접 넣음(이름순 마지막 파일) | `secret_mail.py` · `scripts/fill_user_accounts.py` |
| `*.json` (설정·상태·기록) | 서버 | 서버 — `headcount`(파트별 인원, 관리자 수기)·`access`(로그인 요구)·`visibility`(공개 범위)·`perf_update`·`perf_update_status`(최상위=실적 뷰, `plan27` 키=2027 계획 뷰)·`perf_col_maps`·`perf_ref_labels`(뷰별 마지막 정상 시트의 머리글·열 맵 스냅샷 — 새 시트 열 맞출 기준)·`health_ack`·`extract_requests`·`extract_alerts`(정한 시각·빈도에 센 추출 현황 알림 숫자, `extract_alerts.py`)·`extract_alerts_settings`(알림 확인 일정 — 사용 여부·요일·정해진 시각 또는 간격+시간대, 관리자 기능 > 알림 탭)·`request_mail`(업데이트 요청 알림 메일 켬/끔·마지막 발송 결과, `request_mail.py`)·`secret_mail_sent`·`ai_analysis_cache` |

⚠ 재무·KPI 엑셀을 Excel로 열지 말 것(AIP 레이블이 붙어 암호화되면 openpyxl이 못 읽음) — CLAUDE.md 참고.

## 재무 시트 `취합` — 16열 (`finance.EXCEL_COLS`)

1행 머리글, 데이터 2행부터. 금액은 **원** 단위.

| 열 | 필드명 | 타입 | 설명 |
|---|---|---|---|
| 1 | `project_code` | str | 프로젝트 코드 |
| 2 | `year` | str | 연도 |
| 3 | `part` | str | 파트명 |
| 4 | `stage` | str | 보고단계(검토 → 사업계획 → 사전검토 → 제안 → 착수 → 중간 → 완료 → 추가제안 → 추가중간 → 추가완료) |
| 5 | `revenue` | float | 매출 |
| 6 | `expenditure` | float | 지출 |
| 7 | `direct_cost` | float | 직접원가 |
| 8 | `labor_cost` | float | 직접인건비 |
| 9 | `overhead` | float | 공통원가 |
| 10 | `operating_profit` | float | 경상이익 |
| 11 | `profit_rate` | float | 이익율(%) |
| 12 | `note` | str | 비고(`[미수주]` 태그가 있으면 미수주 프로젝트) — 빈 칸은 `""`(null 아님) |
| 13 | `filename` | str | 원본 PPT 파일명 |
| 14 | `processed_at` | str | 처리일 |
| 15 | `reflected_at` | str | 반영일 |
| 16 | `missed_bid_reason` | str | 미수 사유(PPT의 "★ 미수 사유" 텍스트박스) — 빈 칸은 `""` |

## 맨아워 시트 `취합` — 15열 (`extract_manhour_ppt.DATA_HEADERS`, `manhour._MH_COLS`)

1행 머리글, 데이터 2행부터. PPT `[내부용③] 프로젝트 개인별 맨아워` 슬라이드 표의 **사람 × 프로젝트 1행**. 값은 PPT에 적힌 그대로(계산 안 함) — 못 읽는 값은 글자로 남겨 백엔드 검증(`bad_value`)에 걸린다.

| 열 | 필드 | 설명 |
|---|---|---|
| 1 | 프로젝트코드 | 표의 코드(세로 병합으로 비면 바로 위 코드를 이어 씀) |
| 2 | 프로젝트명 | 슬라이드 글상자 `프로젝트명 : …` |
| 3~4 | 담당자 · 과업내용 | 담당자가 빈 행·`합계` 행은 건너뜀 |
| 5~7 | 과업기간 · 과업시작 · 과업종료 | 기간 원문 + 읽은 날짜(`YYYY-MM-DD`, 못 읽으면 빈 칸) |
| 8 | 맨아워 | M/M 숫자 — 비거나 `-`면 빈 칸, 숫자가 아니면 글자 그대로 |
| 9 | 참여비율 | **퍼센트 숫자**(`30%` → 30). 0~1 값을 비율로 추측하지 않고 적힌 대로 둠 |
| 10 | 비고 | |
| 11~12 | 파트명 · 보고단계 | 파일 경로·PPT 재무 표 `구분`(KPI 추출과 같은 규칙) |
| 13~15 | 파일명 · 최종수정일시 · 처리일시 | 파일 단위 덮어쓰기·정리의 키는 파일명 |

`처리 이력` 시트: 파일명 · 전체경로 · 최종수정일시 · 파일크기 · 처리일시 · 처리상태(처리완료/실패) · 메시지. 파일명+수정시각+크기가 같고 `처리완료`면 다음 실행에서 건너뜀(증분).
같은 프로젝트코드의 맨아워 슬라이드가 여러 PPT(착수·완료)에 있으면 백엔드가 **가장 진행된 보고단계 파일 하나**만 쓴다(같으면 최근 수정, `manhour.select_manhour_rows`).

`manhour_people.json` — 관리자가 고친 담당자 → 팀·파트 명단 `{people:{이름:{team,part}}, updated_at, updated_by}`.

## 처리 규칙

- 숫자 필드의 `None`은 `0`, `%`·`,`는 제거 후 float 변환(`pd.to_numeric`).
- 프로젝트코드가 **빈 값**인 행만 읽을 때 제외. `0`·숫자만·"생성 예정" 같은 임시 코드 행은 `/api/data`·`/api/summary`에 그대로 들어가고,
  이익율 상위/저수익 랭킹(`/api/insights`)에서만 임시·미배정 코드를 뺀다(`shared.is_ranked_valid_code`).
- 이익율 절댓값이 200%를 넘으면 매출 기준으로 다시 계산(보정 건수는 로그 경고 — 추출 스크립트 점검용).
- 완료 보고 PPT는 매출·직접원가만 채움 — 나머지 0은 '값 없음'(화면 회색).
- 메모리 캐시를 엑셀 수정 시각(mtime)으로 자동 갱신하고, `/api/reload`는 즉시 다시 읽기.
- 행 순서는 추출 순이 아니라 보고단계 순서(같은 단계끼리는 추출 순 유지).
