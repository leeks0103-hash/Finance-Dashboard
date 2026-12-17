"""맨아워 탭 백엔드 — 담당자별 매출·경상손익 계산과 검증 (2026-12-09, 규칙의 기준은 docs/manhour-spec.md).

소스 두 가지를 프로젝트코드로 합친다.
  · **실적현황 엑셀**(performance.get_perf_df) — 총매출 = 당월 추정 매출(BH), 총 경상손익(BF). 정식 프로젝트코드로 매칭, 매출행만 합산(2026-12-10 결정:
    PPT가 아니라 실적현황을 기준으로 판단). 금액은 천원 → 원으로 바꿔서 쓴다.
  · 맨아워 취합(data/맨아워 데이터 추출.xlsx, scripts/extract_manhour_ppt.py) — 담당자·참여비율·맨아워·과업기간.
계산은 여기서 하고 프론트는 표시만 한다: 담당 매출 = 총매출 × 참여비율, 담당 경상손익 = 프로젝트 경상손익 × 참여비율,
손익률 = 경상손익 ÷ 매출(가중평균). 프로젝트 단위 경상손익(인건비·공통원가·관리비 포함)을 참여비율대로 **배분한 값**이다.
직접원가는 이 탭에서 쓰지 않는다(주석 처리 — 복구하려면 '직접원가 주석 처리(2026-12-10)' 표시를 찾을 것).
숫자가 틀리게 보이는 일이 없도록, 이상한 값은 건너뛰지 않고 프로젝트 상태(status)로 드러낸다:
  no_finance(실적 없음 — 키 이름은 옛 재무 기준 때 그대로) > bad_value(참여비율·맨아워가 비었거나 숫자가 아님) > pct_sum(참여비율 합 ≠ 100%) > share_diff(맨아워 비중 ≠ 참여비율) > ok
share_diff여도 계산은 참여비율 기준이다(결정 1).

담당자의 팀·파트(결정 4 권장안): 관리자가 고친 명단(data/manhour_people.json)이 우선, 없으면 실적 엑셀의 프로젝트 담당자(manager)·팀·파트에서 채움.
명단에 없는 사람은 '미지정'으로 보여 조용히 틀리게 나오지 않게 한다.
"""
import json
import logging
import math
import os
import re
import threading
import difflib
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

import pandas as pd
from flask import Blueprint, jsonify, request

import paths
import auth
from auth import admin_required, current_admin
from shared import is_ranked_valid_code, parse_page_args, read_sheet_cached, safe_mtime, sort_frame, strip_part_prefix

logger = logging.getLogger(__name__)

manhour_bp = Blueprint("manhour", __name__)


@manhour_bp.before_request
def _admin_only():
    """맨아워(데이터·명단 설정 모두)는 **관리자만**(2026-12-11 요청). 화면의 탭만 숨기면 주소로 직접 불러 볼 수 있어서 서버가 막음.
    auth.is_admin을 모듈 속성으로 불러 테스트가 바꿔치기할 수 있게 함"""
    if not auth.is_admin():
        return jsonify({"ok": False, "error": "관리자만 볼 수 있습니다"}), 403
    return None

EXCEL_PATH = paths.MANHOUR_EXCEL_PATH      # 테스트는 이 값을 바꿔 끼움
PEOPLE_PATH = Path(__file__).parent / "data" / "manhour_people.json"
_people_lock = threading.Lock()

# 시험 데이터(프로토타입, 2026-12-09) — 실제 추출 파일(EXCEL_PATH)이 **없을 때만** 이 폴더를 대신 읽음. 실제 파일이 생기면 자동으로 무시.
# scripts/make_manhour_demo.py가 테스트 PPT로 만든다(맨아워 취합 + 그 PPT 재무 표 + 담당자 팀·파트). data/는 git 제외
DEMO_DIR = Path(__file__).parent / "data" / "manhour_demo"
DEMO_MANHOUR_NAME = "맨아워 데이터 추출.xlsx"
DEMO_FINANCE_NAME = "재무 데이터.xlsx"   # 시험 데이터만 — 실적에 없는 시험 코드라 매출은 이 표 값을 쓰고 경상손익은 없음
DEMO_PEOPLE_NAME = "people.json"

# 보고단계 순서 — finance._STAGE_PRIORITY·프론트 utils/stageOrder.ts와 같아야 함
STAGE_ORDER = ["검토", "사업계획", "사전검토", "제안", "착수", "중간", "완료", "추가제안", "추가중간", "추가완료"]
STAGE_RANK = {s: i for i, s in enumerate(STAGE_ORDER)}

UNASSIGNED = "미지정"
UNKNOWN_YEAR = "미상"
# 허용 오차(2026-12-10 완화) — 예전 0.01/0.05%p는 PPT에 정수 %(33/33/34)나 소수 첫째 자리(33.3×3=99.9)로 적은 정상 입력까지 '상이'·'합 ≠ 100%'로 걸었음.
# 정수 %로 반올림하고 합을 100에 맞춰 적은 입력(33/33/34 → 맨아워 1:1:1의 33.33%와 최대 0.67%p 차이)까지는 같은 값으로 본다. 바꾸려면 이 두 값만(테스트가 경계를 고정함).
PCT_SUM_TOL = 0.15      # 참여비율 합이 100에서 이만큼(%p) 안이면 100%
SHARE_TOL = 1.0         # 맨아워 비중과 참여비율이 이만큼(%p) 미만이면 같음(스펙 §2 검증 3)
PCT_MAX = 100.0         # 참여비율 범위 0~100(%) — 벗어나면 값 확인 필요
NAME_MISMATCH = 0.15    # PPT 프로젝트명과 실적 프로젝트명의 유사도가 이 값 미만이면 '프로젝트명 불일치'(코드 오타 의심).
                        # 코드가 일치하는 실제 234쌍(재무 PPT 파일명 vs 실적명, 2026-12-10)의 최소가 0.15라 이 값에선 오탐 0건. 이름 표기만 다른 정상 쌍이 0.15~0.26에 많음
NAME_HINT = 0.30        # 이 값 미만이면 상태는 안 바꾸고 산출 근거에만 '이름이 많이 다름' 참고 표시
MONEY_TOL = 1.0         # Σ담당 매출과 총매출의 허용 오차(원)
PERF_UNIT = 1000        # 실적현황 금액은 천원 → 원
STATUS_LABELS = {
    "ok": "정상", "share_diff": "맨아워 비중 상이", "pct_sum": "참여비율 합 ≠ 100%",
    "no_finance": "실적 없음", "bad_value": "값 확인 필요",
    "name_mismatch": "프로젝트명 불일치", "zero_revenue": "실적 매출 0원",   # no_finance = 실적현황에서 프로젝트코드를 못 찾음(옛 재무 기준 때 키 이름 유지)
}
_STATUS_ORDER = ["no_finance", "name_mismatch", "zero_revenue", "bad_value", "pct_sum", "share_diff"]   # 앞일수록 우선(금액 자체가 의심스러운 것이 먼저)
_NAME_PLACEHOLDERS = {"", "없음", "-", "미정"}
_FORMAL_CODE_RE = re.compile(r"^[A-Za-z]\d{10,}")   # 정식 프로젝트코드(CLAUDE.md) — 실적 매칭 전용
_PERF_PROGRESS_ORDER = ["제안", "협의", "착수", "중간", "완료", "인큐베이팅", "이월", "드롭", "미정"]   # performance._PROGRESS_PRIORITY와 같은 순서

_MH_COLS = ["프로젝트코드", "프로젝트명", "담당자", "과업내용", "과업기간", "과업시작", "과업종료",
            "맨아워", "참여비율", "비고", "파트명", "보고단계", "파일명", "최종수정일시", "처리일시"]


# =========================================
# 값 정리
# =========================================
def _s(v) -> str:
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return ""
    return str(v).strip()


def _num(v):
    """숫자면 float, 비었거나 숫자가 아니면 None."""
    if v is None or isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return None if (isinstance(v, float) and math.isnan(v)) else float(v)
    try:
        return float(str(v).replace(",", "").replace("%", "").strip())
    except ValueError:
        return None


def _num_pm(v):
    """참여비율·맨아워 전용 숫자 파서 — 쉼표가 든 글자('1,5')는 소수점인지 천 단위인지 알 수 없어 숫자로 받지 않고(→ 값 확인 필요), nan/inf도 거른다."""
    if isinstance(v, str) and "," in v:
        return None
    n = _num(v)
    return n if n is not None and math.isfinite(n) else None


def _norm_name(name) -> str:
    """프로젝트명 비교용 정규화 — 앞의 [고객]·(고객), 연도('26년), 끝의 _파트_단계, 확장자, 기호·공백을 뗌."""
    t = re.sub(r"\.pptx?$", "", _s(name), flags=re.I)
    t = re.sub(r"^\s*[\[(（][^\])）]*[\])）]\s*", "", t)
    t = re.sub(r"[_\s]+[가-힣A-Za-z]{1,8}[_\s]*(검토|사업계획|사전검토|제안|착수|중간|완료|추가제안|추가중간|추가완료)\s*$", "", t)
    t = re.sub(r"[’'`]?\d{2}년", "", t)
    return re.sub(r"[\W_]+", "", t).lower()


def name_similarity(a, b):
    """두 프로젝트명의 유사도 0~1(정규화 후 문자열 비율, 한쪽이 다른 쪽을 4자 이상 포함하면 1). 한쪽이 비면 None(비교 불가)."""
    na, nb = _norm_name(a), _norm_name(b)
    if not na or not nb:
        return None
    if min(len(na), len(nb)) >= 4 and (na in nb or nb in na):
        return 1.0
    return difflib.SequenceMatcher(None, na, nb).ratio()


def _ppt_year(prows: list) -> str:
    """실적에 못 맞춘 프로젝트의 연도 — PPT 과업 시작일의 연도, 없으면 파일명의 'NN년'. 둘 다 없을 때만 '미상'.
    (예전엔 전부 '미상'이라 기본 화면(최신 연도)에서 '실적 없음' 프로젝트가 통째로 사라졌음)"""
    for r in prows:
        m = re.match(r"\s*(20\d{2})", _s(r.get("과업시작")))
        if m:
            return m.group(1)
    m = re.search(r"(\d{2})년", _s(prows[0].get("파일명")))
    return f"20{m.group(1)}" if m else UNKNOWN_YEAR


def _r2(v):
    return None if v is None else round(float(v), 2)


def norm_code(code) -> str:
    """finance.load_excel이 코드에 하는 정규화(괄호 앞 공백 한 칸)와 같게 — 두 소스의 코드를 같은 모양으로 비교."""
    return re.sub(r"\s*\(", " (", _s(code))


def _is_real_code(code: str) -> bool:
    return is_ranked_valid_code(code)


def _year_of(v) -> str:
    y = re.sub(r"\.0$", "", _s(v))
    return y if re.fullmatch(r"\d{4}", y) else UNKNOWN_YEAR


# =========================================
# 소스 읽기 (테스트가 바꿔 끼우는 지점)
# =========================================
_empty_check: dict = {}   # (경로, 수정 시각) → 취합 시트가 비었는지 — demo_active가 자주 불려서 엑셀을 매번 열지 않게


def _real_file_is_empty() -> bool:
    """실제 맨아워 추출 파일의 '취합' 시트에 데이터 행이 하나도 없음이 확인될 때만 True(못 열면 False — 비었는지 모르면 시험 데이터로 바꾸지 않음).
    openpyxl로 직접 열어 보는 가벼운 검사 — AIP 암호화로 못 열 때 Excel COM을 띄우지 않음"""
    try:
        key = (str(EXCEL_PATH), os.path.getmtime(EXCEL_PATH))
    except OSError:
        return False
    if key in _empty_check:
        return _empty_check[key]
    empty = False
    try:
        import openpyxl
        wb = openpyxl.load_workbook(EXCEL_PATH, read_only=True)
        try:
            empty = not any(r and r[0] for r in wb["취합"].iter_rows(min_row=2, values_only=True))
        finally:
            wb.close()
    except Exception:  # noqa: BLE001 — 시트가 없거나 암호화·손상 — 비었다고 단정하지 않음
        empty = False
    _empty_check.clear()
    _empty_check[key] = empty
    return empty


def demo_active() -> bool:
    """시험 데이터가 있고, 실제 맨아워 추출 파일이 없거나 있어도 취합이 비어 있으면 True — 화면에 '시험 데이터' 표시.
    (2026-12-17: 실제 추출을 한 번 돌리면 PPT에 맨아워 슬라이드가 아직 없어 0행인 파일이 생기는데, 그것만으로 시험 데이터가 꺼져 화면이 비었음.
    실제 데이터가 한 행이라도 들어오면 자동으로 실제 데이터로 바뀜)"""
    if not (DEMO_DIR / DEMO_MANHOUR_NAME).exists():
        return False
    return not os.path.exists(EXCEL_PATH) or _real_file_is_empty()


def _source_path() -> str:
    return str(DEMO_DIR / DEMO_MANHOUR_NAME) if demo_active() else str(EXCEL_PATH)


def _load_rows() -> list:
    """맨아워 취합 시트 → 행 목록(dict). 파일·시트·머리글이 없으면 빈 목록."""
    path = _source_path()
    if not os.path.exists(path):
        return []
    df = read_sheet_cached(path, "취합")
    if df is None or df.empty:
        return []
    missing = [c for c in _MH_COLS if c not in df.columns]
    if missing:
        logger.error("맨아워 취합 시트 머리글 누락 %s — 추출 스크립트를 다시 실행하세요", missing)
        return []
    return df[_MH_COLS].to_dict("records")


def _fin_df():
    if demo_active():   # 시험 데이터는 그 PPT들의 재무 표 — 실제 재무 취합과 섞지 않음
        try:
            return pd.read_excel(DEMO_DIR / DEMO_FINANCE_NAME, sheet_name="취합", engine="openpyxl")
        except Exception:   # noqa: BLE001
            logger.exception("맨아워 시험 재무 데이터를 못 읽음")
            return pd.DataFrame()
    import finance
    return finance.get_df()


def _perf_df():
    import performance
    return performance.get_perf_df()


def _perf_base() -> tuple:
    """실적 시트의 기준 (연, 월) — 못 읽으면 (0, 0)."""
    import performance
    return int(performance._perf_current_year or 0), int(performance._perf_current_month or 0)


# =========================================
# 담당자 → 팀·파트 명단
# =========================================
def seed_people_from_perf(perf_df) -> dict:
    """실적 엑셀의 프로젝트 담당자(manager)·팀·파트로 명단을 채움 — 사람마다 가장 많이 나온 (팀, 파트).
    팀이 둘 이상으로 나오는 사람은 ambiguous=True(관리자가 확인). '없음'은 사람이 아님."""
    out: dict = {}
    if perf_df is None or len(perf_df) == 0 or not {"manager", "team", "part"} <= set(perf_df.columns):
        return out
    combos: dict = defaultdict(Counter)
    for mgr, team, part in zip(perf_df["manager"], perf_df["team"], perf_df["part"]):
        name = _s(mgr)
        if name in _NAME_PLACEHOLDERS or not _s(team):
            continue
        combos[name][(_s(team), strip_part_prefix(_s(part)))] += 1
    for name, cnt in combos.items():
        (team, part), _ = cnt.most_common(1)[0]
        out[name] = {"team": team, "part": part, "source": "perf", "ambiguous": len({t for t, _ in cnt}) > 1}
    return out


def read_people_overrides() -> dict:
    """관리자가 고친 명단 {이름: {team, part}} — 없거나 깨지면 빈 값."""
    try:
        saved = json.loads(PEOPLE_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except Exception:   # noqa: BLE001
        logger.warning("맨아워 명단 파일을 못 읽음 — 실적 엑셀 기준으로만 채움: %s", PEOPLE_PATH)
        return {}
    raw = saved.get("people") if isinstance(saved, dict) else None
    out = {}
    if isinstance(raw, dict):
        for name, v in raw.items():
            if isinstance(v, dict) and _s(name):
                out[_s(name)] = {"team": _s(v.get("team")), "part": strip_part_prefix(_s(v.get("part")))}
    return out


def effective_people() -> dict:
    """{이름: {team, part, source('admin'|'perf'), ambiguous}} — 관리자 명단이 실적 기준을 덮어씀."""
    try:
        people = seed_people_from_perf(_perf_df())
    except Exception:   # noqa: BLE001 — 실적 엑셀을 못 읽어도 맨아워 탭은 떠야 함(전부 '미지정')
        logger.exception("실적 엑셀에서 담당자 명단을 못 채움")
        people = {}
    if demo_active():   # 시험 데이터의 담당자 명단 — 실적 기준 위, 관리자 수정 아래
        try:
            raw = json.loads((DEMO_DIR / DEMO_PEOPLE_NAME).read_text(encoding="utf-8"))
            for name, v in raw.items():
                people[_s(name)] = {"team": _s(v.get("team")), "part": _s(v.get("part")), "source": "demo", "ambiguous": False}
        except Exception:   # noqa: BLE001
            logger.warning("맨아워 시험 명단을 못 읽음")
    for name, v in read_people_overrides().items():
        people[name] = {"team": v["team"], "part": v["part"], "source": "admin", "ambiguous": False}
    return people


def validate_people(raw):
    """PUT 본문 people → (정리된 dict, 오류 문구|None). 팀·파트는 40자 이하 글자, 이름은 비면 안 됨, 최대 500명."""
    if not isinstance(raw, dict):
        return None, "people는 {이름: {team, part}} 형태여야 합니다"
    if len(raw) > 500:
        return None, "명단은 500명까지 저장할 수 있습니다"
    out = {}
    for name, v in raw.items():
        n = _s(name)
        if not n or len(n) > 40 or not isinstance(v, dict):
            return None, f"잘못된 항목: {name!r}"
        team, part = _s(v.get("team")), strip_part_prefix(_s(v.get("part")))
        if len(team) > 40 or len(part) > 40:
            return None, f"{n}: 팀·파트는 40자 이하로 입력하세요"
        out[n] = {"team": team, "part": part}
    return out, None


def write_people_overrides(people: dict, emp_no: str) -> dict:
    with _people_lock:
        PEOPLE_PATH.parent.mkdir(exist_ok=True)
        tmp = PEOPLE_PATH.with_suffix(".json.tmp")
        tmp.write_text(json.dumps({"people": people, "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "updated_by": emp_no},
                                  ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, PEOPLE_PATH)
    return {"ok": True, "count": len(people)}


# =========================================
# 모델 만들기 — 재무 최종 단계 행 + 맨아워 행 → 사람 × 프로젝트 줄(line)
# =========================================
def final_finance(fin_df) -> dict:
    """[시험 데이터 모드 전용 — 실제 화면은 실적현황 기준(perf_money)] 프로젝트코드 → 최종 단계 재무 행. 단계가 같으면(같은 코드·같은 단계가 여러 파일) 취합 시트에서 더 뒤에 있는 행.
    history = 그 코드의 재무 이력 전체(산출 근거에 'N건 중 1건 사용'으로 보임)."""
    by_code: dict = defaultdict(list)
    if fin_df is None or len(fin_df) == 0:
        return {}
    for i, row in enumerate(fin_df.to_dict("records")):
        code = norm_code(row.get("project_code"))
        if code:
            by_code[code].append((STAGE_RANK.get(_s(row.get("stage")), -1), i, row))
    out = {}
    for code, rows in by_code.items():
        _, _, best = max(rows, key=lambda t: (t[0], t[1]))
        out[code] = {
            "stage": _s(best.get("stage")), "year": _year_of(best.get("year")),
            "revenue": float(_num(best.get("revenue")) or 0), "direct_cost": float(_num(best.get("direct_cost")) or 0),
            "filename": _s(best.get("filename")), "history_count": len(rows),
            "history_stages": [_s(r.get("stage")) for _, _, r in sorted(rows, key=lambda t: (t[0], t[1]))],
        }
    return out


def demo_money(fin_df) -> dict:
    """시험 데이터 — 그 PPT들의 재무 표에서 매출만(경상손익은 없음). 실제 화면엔 안 쓰임."""
    out = {}
    for code, f in final_finance(fin_df).items():
        out[code] = {"year": f["year"], "revenue": f["revenue"], "profit": None, "stage": f["stage"], "name": "", "rows": 1,
                     "perf_year": 0, "perf_month": 0, "source": "demo"}
    return out


def perf_money(perf_df, year: int = 0, month: int = 0) -> dict:
    """프로젝트코드 → 실적현황의 {당월 추정 매출, 경상손익} (원 단위, 2026-12-10 결정).
    · 정식 코드 형식(영문 1자 + 숫자 10자 이상, `_FORMAL_CODE_RE`)만 매칭 — 생성예정·드롭 같은 임시 코드는 프로젝트가 여럿일 수 있고, 코드가 빈 행은 실적이 프로젝트명으로 채워 두므로 안 맞춤(→ '실적 없음')
    · **매출행만** 합산(원가행의 BA~BG는 0) — 같은 코드가 여러 행(예: K뉴딜 SW/EM 2건)이면 합
    · 당월 추정 매출 = jun_check_total(BH, 연간 추정), 경상손익 = operating_profit(BF, 연간). 실적 금액은 천원이라 ×1000
    · 진행(progress)은 그 코드 행들 중 가장 진행된 값"""
    out: dict = {}
    need = {"project_code", "category", "jun_check_total", "operating_profit"}
    if perf_df is None or len(perf_df) == 0 or not need <= set(perf_df.columns):
        return out
    rev = perf_df[perf_df["category"].astype(str).str.strip() == "매출"]
    groups: dict = defaultdict(list)
    for r in rev.to_dict("records"):
        code = norm_code(r.get("project_code"))
        if code and _FORMAL_CODE_RE.match(code):   # 실적은 코드가 빈 행을 프로젝트명으로 채워 두므로(read_perf_frame) 이름이 코드로 통과하지 않게 정식 형식만
            groups[code].append(r)
    prog_rank = {s: i for i, s in enumerate(_PERF_PROGRESS_ORDER)}
    for code, rs in groups.items():
        revenue = sum(_num(r.get("jun_check_total")) or 0.0 for r in rs)
        profits = [_num(r.get("operating_profit")) for r in rs]
        progress = max((_s(r.get("progress")) for r in rs), key=lambda p: prog_rank.get(p, -1))
        out[code] = {
            "year": str(year) if year else UNKNOWN_YEAR, "revenue": revenue * PERF_UNIT,
            "profit": sum(p for p in profits if p is not None) * PERF_UNIT if any(p is not None for p in profits) else None,
            "stage": progress, "name": _s(rs[0].get("project_name")), "rows": len(rs), "perf_year": year, "perf_month": month, "source": "perf",
            "names": list(dict.fromkeys(_s(r.get("project_name")) for r in rs if _s(r.get("project_name")))),   # 같은 코드의 모든 이름(이름 대조는 그중 가장 비슷한 것)
        }
    return out


def select_manhour_rows(rows: list) -> list:
    """프로젝트코드마다 맨아워 행을 **한 파일 것만** — 착수·완료 PPT가 둘 다 맨아워 슬라이드를 가지면 가장 진행된 단계의 파일(같으면 최근 수정).
    정식 코드가 아닌 것(생성예정 등)은 서로 다른 프로젝트일 수 있어 파일별로 따로 둔다. 코드·담당자가 빈 행은 버림."""
    groups: dict = defaultdict(lambda: defaultdict(list))   # key → 파일명 → 행들
    for r in rows:
        code, person = norm_code(r.get("프로젝트코드")), _s(r.get("담당자"))
        if not code or not person:
            continue
        key = code if _is_real_code(code) else f"{code}␟{_s(r.get('파일명'))}"
        groups[key][_s(r.get("파일명"))].append(r)
    out = []
    for files in groups.values():
        def rank(item):
            fname, frows = item
            return (STAGE_RANK.get(_s(frows[0].get("보고단계")), -1), _s(frows[0].get("최종수정일시")), fname)
        fname, frows = max(files.items(), key=rank)
        for r in frows:
            r = dict(r)
            r["_other_files"] = len(files) - 1
            out.append(r)
    return out


def _rev_tol(total) -> float:
    """Σ담당 매출과 총매출의 허용 오차 — 참여비율 합이 100에서 PCT_SUM_TOL(%p)까지 어긋나도 정상 입력이므로 그만큼 금액도 허용."""
    return abs(total or 0) * PCT_SUM_TOL / 100 + MONEY_TOL


def build_model(rows: list, money: dict, people: dict) -> dict:
    """{lines: [...], projects: {code: {...}}} — 모든 계산·검증은 여기서. money = perf_money(...) 결과(프로젝트코드 → 매출·경상손익)."""
    fin = money
    selected = select_manhour_rows(rows)

    by_project: dict = defaultdict(list)
    order: list = []
    for r in selected:
        pkey = norm_code(r.get("프로젝트코드")) if _is_real_code(norm_code(r.get("프로젝트코드"))) else f"{norm_code(r.get('프로젝트코드'))}␟{_s(r.get('파일명'))}"
        if pkey not in by_project:
            order.append(pkey)
        by_project[pkey].append(r)

    projects: dict = {}
    lines: list = []
    for pkey in order:
        prows = by_project[pkey]
        first = prows[0]
        code = norm_code(first.get("프로젝트코드"))
        f = fin.get(code)
        pcts = [_num_pm(r.get("참여비율")) for r in prows]
        mms = [_num_pm(r.get("맨아워")) for r in prows]
        # 값 검증 — 비었거나 숫자가 아님, 참여비율 0~100 밖, 맨아워 음수, 맨아워 합 0(비중을 못 구함)은 모두 '값 확인 필요'(사유를 issues에 남겨 화면에 보임)
        issues = []
        for r, p_, m_ in zip(prows, pcts, mms):
            who = _s(r.get("담당자"))
            if p_ is None:
                issues.append(f"{who}: 참여비율을 숫자로 읽지 못함({_s(r.get('참여비율')) or '빈 칸'})")
            elif not 0 <= p_ <= PCT_MAX:
                issues.append(f"{who}: 참여비율 {p_:g}%가 0~100 범위 밖")
            if m_ is None:
                issues.append(f"{who}: 맨아워를 숫자로 읽지 못함({_s(r.get('맨아워')) or '빈 칸'})")
            elif m_ < 0:
                issues.append(f"{who}: 맨아워 {m_:g}가 음수")
        pct_sum = sum(p for p in pcts if p is not None)
        mm_sum = sum(m for m in mms if m is not None)
        mm_bad = any(m is None or m < 0 for m in mms) or mm_sum <= 0     # 맨아워 비중을 믿고 쓸 수 없음
        if mm_sum <= 0 and not any(m is None or m < 0 for m in mms):
            issues.append("맨아워 합이 0이라 맨아워 비중을 계산할 수 없음")
        bad_value = bool(issues)
        pct_ok = not any(p is None for p in pcts) and abs(pct_sum - 100) < PCT_SUM_TOL
        shares = [None if mm_bad else m / mm_sum * 100 for m in mms]
        share_ok = (not bad_value) and all(abs(s - p) < SHARE_TOL for s, p in zip(shares, pcts))
        # 실적 프로젝트명 대조 — 코드 오타가 우연히 다른 실제 프로젝트와 맞아도 알아채게(시험 PPT는 0.05~0.23이었음)
        ppt_name = _s(first.get("프로젝트명"))
        names = (f or {}).get("names") or []
        sims = [name_similarity(ppt_name, n) for n in names]
        sims = [x for x in sims if x is not None]
        name_sim = max(sims) if sims else None
        if f is None:
            status, issue = "no_finance", "실적현황에서 이 프로젝트코드를 찾지 못했습니다(코드 오타·임시 코드·실적에 아직 없음)"
        elif name_sim is not None and name_sim < NAME_MISMATCH:
            status, issue = "name_mismatch", f"PPT 프로젝트명과 실적 프로젝트명이 거의 다릅니다(유사도 {name_sim:.2f}) — 프로젝트코드 오타인지 확인하세요"
        elif f["revenue"] == 0:
            status, issue = "zero_revenue", "실적의 당월 추정 매출이 0원이라 담당 금액이 0원입니다(실적에 아직 없거나 드롭·미정 프로젝트)"
        elif bad_value:
            status, issue = "bad_value", "; ".join(issues[:3]) + (f" 외 {len(issues) - 3}건" if len(issues) > 3 else "")
        elif not pct_ok:
            status, issue = "pct_sum", f"참여비율 합이 {pct_sum:g}%입니다(100%여야 함, 허용 ±{PCT_SUM_TOL}%p)"
        elif not share_ok:
            status, issue = "share_diff", "맨아워 비중과 참여비율이 다른 참여자가 있습니다 — PPT의 참여비율 또는 맨아워 입력을 확인하세요"
        else:
            status, issue = "ok", ""
        proj = {
            "key": pkey, "code": code, "name": ppt_name, "status": status, "issue": issue,
            "name_sim": _r2(name_sim), "name_hint": name_sim is not None and name_sim < NAME_HINT,
            "finance": f, "year": f["year"] if f else _ppt_year(prows), "stage": f["stage"] if f else "",
            "total_revenue": f["revenue"] if f else None, "total_profit": f["profit"] if f else None,
            "profit_rate": _rate(f["profit"], f["revenue"]) if f else None,
            # "direct_cost": f["direct_cost"] if f else None,   # 직접원가 주석 처리(2026-12-10) — 실적 기준으로 전환
            "pct_sum": _r2(pct_sum), "mm_sum": _r2(mm_sum), "pct_ok": pct_ok, "share_ok": share_ok,
            "manhour_file": _s(first.get("파일명")), "manhour_stage": _s(first.get("보고단계")),
            "other_files": first.get("_other_files", 0), "people_count": len(prows),
        }
        rev_sum = 0.0
        for r, pct, mm, share in zip(prows, pcts, mms, shares):
            calc_ok = f is not None and pct is not None
            rev = f["revenue"] * pct / 100 if calc_ok else None
            profit = f["profit"] * pct / 100 if calc_ok and f["profit"] is not None else None   # 프로젝트 경상손익을 참여비율대로 배분한 값
            # dc = f["direct_cost"] * pct / 100 if calc_ok else None   # 직접원가 주석 처리(2026-12-10)
            # 맨아워 기준(비교용, 2026-12-10) — 참여비율은 안 씀. 그 프로젝트 참여자 **전원의 맨아워가 숫자**일 때만(한 명이라도 비면 분모가 줄어 나머지 몫이 부풀므로 계산 안 함)
            mm_ok = f is not None and share is not None and not mm_bad
            rev_mm = f["revenue"] * share / 100 if mm_ok else None
            profit_mm = f["profit"] * share / 100 if mm_ok and f["profit"] is not None else None
            rev_sum += rev or 0.0
            person = _s(r.get("담당자"))
            pinfo = people.get(person) or {}
            lines.append({
                "project_key": pkey, "code": code, "project_name": proj["name"], "year": proj["year"], "stage": proj["stage"],
                "person": person, "team": pinfo.get("team") or UNASSIGNED, "part": pinfo.get("part") or UNASSIGNED,
                "task": _s(r.get("과업내용")), "period": _s(r.get("과업기간")), "start": _s(r.get("과업시작")), "end": _s(r.get("과업종료")),
                "mm": mm, "pct": pct, "share": share, "note": _s(r.get("비고")),
                "rev": rev, "profit": profit, "rev_mm": rev_mm, "profit_mm": profit_mm, "calc_ok": calc_ok, "status": status,   # "dc": dc  직접원가 주석 처리(2026-12-10)
                "share_diff": share is not None and pct is not None and abs(share - pct) >= SHARE_TOL,
            })
        proj["rev_sum"] = _r2(rev_sum) if f else None
        proj["rev_ok"] = bool(f) and pct_ok and abs(rev_sum - f["revenue"]) <= _rev_tol(f["revenue"])
        projects[pkey] = proj
    return {"lines": lines, "projects": projects}


def _money() -> dict:
    """총매출·경상손익 소스 — 실적현황(프로젝트코드 매칭). 시험 데이터 모드에선 실적에 없는 시험 코드만 그 PPT의 재무 표 매출로 채움."""
    money = demo_money(_fin_df()) if demo_active() else {}   # 시험 데이터: 그 PPT 재무 표의 매출(경상손익 없음)을 바탕으로, 실적현황에 있는 코드는 아래에서 실적 값으로 덮어씀
    try:
        df = _perf_df()
        year, month = _perf_base()
        money.update(perf_money(df, year, month))
    except Exception:   # noqa: BLE001 — 실적 엑셀을 못 읽어도 탭은 떠야 함(전부 '실적 없음'으로 드러남)
        logger.exception("맨아워: 실적현황에서 매출·경상손익을 못 읽음")
    return money


def get_model() -> dict:
    return build_model(_load_rows(), _money(), effective_people())


# =========================================
# 집계
# =========================================
def _as_parts(part) -> list:
    """파트 필터 — 문자열 하나(예전 방식)·목록(칩 여러 개 선택, 2026-12-10) 모두 받아 빈 값을 뺀 목록으로. 빈 목록 = 파트 필터 없음."""
    if isinstance(part, str):
        return [part] if part else []
    return [p for p in (part or []) if p]


def filter_lines(lines: list, year: str = "", team: str = "", part="", who: str = "") -> list:
    parts = set(_as_parts(part))
    return [l for l in lines
            if (not year or l["year"] == year) and (not team or l["team"] == team)
            and (not parts or l["part"] in parts) and (not who or l["person"] == who)]


def _rate(profit, revenue):
    """손익률(%) = 경상손익 ÷ 매출 × 100 — 매출이 없거나 경상손익을 모르면 None. 합계는 행별 평균이 아니라 합 ÷ 합(가중평균)으로 호출할 것."""
    if profit is None or not revenue:
        return None
    return _r2(profit / revenue * 100)


def _sum(items, key):
    return sum(i[key] for i in items if i[key] is not None)


def _sum_or_none(items, key):
    """합 — 값이 하나도 없으면 0이 아니라 None(경상손익을 모르는데 0원으로 보이지 않게)."""
    vals = [i[key] for i in items if i[key] is not None]
    return sum(vals) if vals else None


def _mm_total(lines, projects, key, money_key):
    """맨아워 기준 합계 — 프로젝트별로 이미 계산한 값(rev_mm·profit_mm)을 더한다(맨아워 합계로 비율을 만들면 틀림: 프로젝트마다 규모가 다름).
    그 값(money_key)을 아는 프로젝트의 줄만 대상으로 하고, 그중 한 줄이라도 맨아워 기준을 못 구했으면 일부만 더해 작아 보이지 않게 **None**.
    대상 줄이 없으면 None."""
    target = [l for l in lines if projects[l["project_key"]][money_key] is not None]
    if not target or any(l[key] is None for l in target):
        return None
    return sum(l[key] for l in target)


def _projects_revenue(lines, projects):
    """줄들이 속한 **프로젝트의 총매출을 프로젝트마다 한 번씩** 더함 — 같은 사람이 한 프로젝트에 두 줄(과업이 둘)이어도 분모에 두 번 들어가면 안 됨.
    (분자인 담당 매출은 줄마다 더해지므로 분모가 두 번이면 가중평균이 절반으로 나옴 — 2026-12-10 독립 검토에서 재현)"""
    keys = dict.fromkeys(l["project_key"] for l in lines)
    return sum(projects[k]["total_revenue"] for k in keys)


def _share_weighted(lines, projects):
    """맨아워 비율(%) — 참여비율 가중평균(pct_weighted)과 같은 모양: 프로젝트별 맨아워 기준 담당 매출의 합 ÷ 그 프로젝트들의 총매출 합."""
    target = [l for l in lines if projects[l["project_key"]]["total_revenue"] is not None]
    if not target or any(l["rev_mm"] is None for l in target):
        return None
    denom = _projects_revenue(target, projects)
    return _r2(sum(l["rev_mm"] for l in target) / denom * 100) if denom else None


def _share_simple(lines, projects):
    """맨아워 비율 단순 평균(비교용, 2026-12-10 요청) — 프로젝트별 맨아워 비중(같은 프로젝트에 줄이 둘이면 합)을 프로젝트 수로 나눔, 매출 가중 없음.
    대상은 맨아워 비율 가중평균(_share_weighted)과 같은 줄(실적 매출이 있는 프로젝트)이고, 그중 맨아워 비중을 못 구한 프로젝트가 있으면 일부만 평균내지 않고 None."""
    target = [l for l in lines if projects[l["project_key"]]["total_revenue"] is not None]
    if not target or any(l["rev_mm"] is None for l in target):
        return None
    per: dict = {}
    for l in target:
        per[l["project_key"]] = per.get(l["project_key"], 0.0) + l["share"]
    return _r2(sum(per.values()) / len(per))


def _weighted_profit_rate(lines):
    """손익률(%) 가중평균 = Σ담당 경상손익 ÷ Σ담당 매출 — **경상손익을 아는 줄끼리만**(모르는 줄의 매출이 분모에만 들어가 비율이 낮아지는 걸 막음).
    행별 손익률의 단순 평균은 쓰지 않는다(실적 탭 규칙과 같음)."""
    known = [l for l in lines if l["profit"] is not None and l["rev"] is not None]
    return _rate(sum(l["profit"] for l in known), sum(l["rev"] for l in known))


def _project_status_counts(projects: dict, keys) -> dict:
    c = Counter(projects[k]["status"] for k in keys)
    return {s: c.get(s, 0) for s in ["ok"] + _STATUS_ORDER}


def _pct_simple(ok_lines: list):
    """참여비율 단순 평균(비교용, 2026-12-10 요청) — 프로젝트별 참여비율(같은 프로젝트에 줄이 둘이면 합)을 프로젝트 수로 나눈 값. 매출 가중 없음.
    대상은 참여비율 가중평균과 같은 줄(실적 매출이 있어 계산 가능한 프로젝트)만 — 실적 없는 프로젝트는 분모에서도 뺀다."""
    per: dict = {}
    for l in ok_lines:
        per[l["project_key"]] = per.get(l["project_key"], 0.0) + l["pct"]
    return _r2(sum(per.values()) / len(per)) if per else None


def aggregate_person(person_lines: list, projects: dict) -> dict:
    """사람 한 명의 줄들 → 합산(1뎁스 한 행). 참여비율 = Σ담당 매출 ÷ Σ참여 프로젝트 총매출(가중평균, 계산 가능한 줄만)."""
    first = person_lines[0]
    ok_lines = [l for l in person_lines if l["calc_ok"]]
    denom = _projects_revenue(ok_lines, projects)
    rev, profit = _sum(person_lines, "rev"), _sum_or_none(person_lines, "profit")   # dc 직접원가 주석 처리(2026-12-10)
    pkeys = list(dict.fromkeys(l["project_key"] for l in person_lines))
    starts = [l["start"] for l in person_lines if l["start"]]
    ends = [l["end"] for l in person_lines if l["end"]] or starts
    bad = [k for k in pkeys if projects[k]["status"] != "ok"]
    # 참여한 프로젝트 자체의 총매출·경상손익 합 — 참여비율·맨아워를 적용하지 않은 값(2026-12-10 요청). 프로젝트마다 한 번씩만(같은 사람이 한 프로젝트에 두 줄이어도),
    # 실적에 없는 프로젝트는 값이 없어 빠짐(전부 없으면 None)
    with_profit = [k for k in pkeys if projects[k]["total_profit"] is not None]
    with_fin = [k for k in pkeys if projects[k]["total_revenue"] is not None]
    return {
        "person": first["person"], "team": first["team"], "part": first["part"], "projects": len(pkeys),
        "period_start": min(starts) if starts else "", "period_end": max(ends) if ends else "",
        "mm_sum": _r2(_sum(person_lines, "mm")), "pct_weighted": _r2(rev / denom * 100) if denom else None,
        "pct_simple": _pct_simple(ok_lines),
        "total_rev": _r2(sum(projects[k]["total_revenue"] for k in with_fin)) if with_fin else None,
        "total_profit": _r2(sum(projects[k]["total_profit"] for k in with_profit)) if with_profit else None,
        # "total_dc": ...  직접원가 주석 처리(2026-12-10)
        "rev": _r2(rev), "profit": _r2(profit), "profit_rate": _weighted_profit_rate(person_lines),
        # 맨아워 기준 개인 총 담당 값(비교용) — 프로젝트별 맨아워 비중으로 계산한 값의 합
        "rev_mm": _r2(_mm_total(person_lines, projects, "rev_mm", "total_revenue")),
        # 맨아워 비율(맨아워 합계 옆, 참여비율 pct_weighted의 짝) = Σ담당 매출(맨아워 기준) ÷ Σ참여 프로젝트 총매출 — **가중평균**.
        # "내 맨아워 합 ÷ 전체 맨아워 합"이 아님(프로젝트마다 규모가 달라 틀림). 맨아워 기준을 못 구한 프로젝트가 있으면 None
        "share_weighted": _share_weighted(person_lines, projects),
        "share_simple": _share_simple(person_lines, projects),
        "profit_mm": _r2(_mm_total(person_lines, projects, "profit_mm", "total_profit")), "bad_projects": len(bad),
        "share_diff_projects": len([k for k in pkeys if projects[k]["status"] == "share_diff"]),
    }


def aggregate_people(lines: list, projects: dict) -> list:
    by_person: dict = defaultdict(list)
    for l in lines:
        by_person[l["person"]].append(l)
    return [aggregate_person(ls, projects) for ls in by_person.values()]


def _chart_level(team: str, part, who: str) -> str:
    """집계 단위 — 담당자 → 프로젝트별, 파트 하나만 → 개인별, 파트 여럿(또는 팀 선택) → 파트별, 그 외(전체) → 팀별. 경영실적과 같은 칩 규칙(파트 다중 선택)을 따름"""
    parts = _as_parts(part)
    return "project" if who else "person" if len(parts) == 1 else "part" if parts or team else "team"


def chart_rows(lines: list, projects: dict, level: str, team: str) -> list:
    groups: dict = defaultdict(list)
    for l in lines:
        key = {"team": l["team"], "part": l["part"] if team else f'{l["team"]}|{l["part"]}',
               "person": l["person"], "project": l["project_key"]}[level]
        groups[key].append(l)
    rows = []
    for key, ls in groups.items():
        label = {"team": ls[0]["team"], "part": ls[0]["part"] if team else f'{ls[0]["team"]} · {ls[0]["part"]}',
                 "person": ls[0]["person"], "project": ls[0]["project_name"] or ls[0]["code"]}[level]
        rows.append({
            "key": key, "label": label, "team": ls[0]["team"], "part": ls[0]["part"],
            "rev": _r2(_sum(ls, "rev")), "profit": _r2(_sum_or_none(ls, "profit")), "profit_rate": _weighted_profit_rate(ls), "mm": _r2(_sum(ls, "mm")),   # dc 주석 처리(2026-12-10)
            "people": len({l["person"] for l in ls}), "projects": len({l["project_key"] for l in ls}),
            "code": ls[0]["code"] if level == "project" else "", "stage": ls[0]["stage"] if level == "project" else "",
            "pct": ls[0]["pct"] if level == "project" else None,
        })
    rows.sort(key=lambda r: (-(r["rev"] or 0), r["label"]))
    return rows


def reconcile(lines: list, projects: dict, all_lines: list) -> dict:
    """합계 검증 띠 — Σ담당 매출 = 총매출. 선택 범위가 프로젝트의 참여자를 다 포함할 때(complete)만 등식이 성립해서,
    그렇지 않으면 ok=None(범위 합계일 뿐)로 둔다."""
    keys = list(dict.fromkeys(l["project_key"] for l in lines))
    rev_sum = _sum(lines, "rev")
    in_scope = Counter(l["project_key"] for l in lines)
    total = Counter(l["project_key"] for l in all_lines)
    complete = all(in_scope[k] == total[k] for k in keys)
    project_total = sum(projects[k]["total_revenue"] for k in keys if projects[k]["total_revenue"] is not None)
    diff = rev_sum - project_total
    return {"rev_sum": _r2(rev_sum), "project_total": _r2(project_total), "diff": _r2(diff), "complete": complete,
            "ok": (abs(diff) <= sum(_rev_tol(projects[k]["total_revenue"]) for k in keys)) if complete and all(projects[k]["status"] != "no_finance" for k in keys) else None,
            "projects": len(keys)}


def build_kpis(lines: list, projects: dict, who: str) -> dict:
    keys = list(dict.fromkeys(l["project_key"] for l in lines))
    rev, profit, mm = _sum(lines, "rev"), _sum_or_none(lines, "profit"), _sum(lines, "mm")   # dc 직접원가 주석 처리(2026-12-10)
    people = {l["person"] for l in lines}
    counts = _project_status_counts(projects, keys)
    bad = [{"code": projects[k]["code"], "name": projects[k]["name"], "status": projects[k]["status"],
            "label": STATUS_LABELS[projects[k]["status"]]} for k in keys if projects[k]["status"] != "ok"]
    base = {"mode": "person" if who else "scope", "revenue": _r2(rev), "profit": _r2(profit), "mm": _r2(mm),
            "projects": len(keys), "people": len(people), "status_counts": counts, "bad_projects": bad,
            "valid_projects": counts["ok"]}
    base["profit_rate"] = _weighted_profit_rate(lines)   # 가중평균(Σ경상손익 ÷ Σ매출) — base["direct_cost_rate"] 직접원가율 주석 처리(2026-12-10)
    base["rev_per_head"] = _r2(rev / len(people)) if people else None
    if who:
        denom = _projects_revenue([l for l in lines if l["calc_ok"]], projects)
        base["rev_of_projects_pct"] = _r2(rev / denom * 100) if denom else None
        base["participating_total_revenue"] = _r2(denom)
        stage_counts = Counter(projects[k]["stage"] or "실적 없음" for k in keys)   # 단계 = 실적현황의 '진행'
        base["stage_counts"] = [{"stage": s, "count": stage_counts[s]} for s in _PERF_PROGRESS_ORDER + ["실적 없음"] if stage_counts.get(s)]
        extra = [s for s in stage_counts if s not in _PERF_PROGRESS_ORDER + ["실적 없음"]]   # 실적에 처음 보이는 진행 값도 빠뜨리지 않음
        base["stage_counts"] += [{"stage": s, "count": stage_counts[s]} for s in extra]
        base["valid_lines"] = len([l for l in lines if l["status"] == "ok"])
        base["lines"] = len(lines)
        base["share_diff_projects"] = [b["name"] or b["code"] for b in bad if b["status"] == "share_diff"]
    return base


def build_person_cards(lines: list, projects: dict) -> dict:
    by_person: dict = defaultdict(list)
    for l in lines:
        by_person[l["person"]].append(l)
    scope_rev = _sum(lines, "rev")
    cards = []
    for person, ls in by_person.items():
        ls_sorted = sorted(ls, key=lambda l: -(l["rev"] or 0))
        rev = _sum(ls, "rev")
        cards.append({
            "person": person, "team": ls[0]["team"], "part": ls[0]["part"], "projects": len({l["project_key"] for l in ls}),
            "mm": _r2(_sum(ls, "mm")), "contribution": _r2(rev / scope_rev * 100) if scope_rev else None,
            "rev": _r2(rev), "profit": _r2(_sum_or_none(ls, "profit")), "profit_rate": _weighted_profit_rate(ls),
            "bars": [{"code": l["code"], "name": l["project_name"] or l["code"], "rev": _r2(l["rev"]), "profit": _r2(l["profit"]),
                      "pct": l["pct"], "status": l["status"]} for l in ls_sorted],
        })
    cards.sort(key=lambda c: (-(c["rev"] or 0), c["person"]))
    return {"cards": cards,
            "scale": {"rev_max": max([b["rev"] or 0 for c in cards for b in c["bars"]] or [0]),
                      "profit_max": max([abs(b["profit"] or 0) for c in cards for b in c["bars"]] or [0])}}   # 경상손익은 음수 가능 — 절대값 최댓값


def all_project_totals(in_year_lines: list, projects: dict) -> dict:
    """모든 사람이 진행한 전체 프로젝트의 총매출·총 경상손익(2026-12-10 요청) — **연도만 적용**하고 팀·파트·담당자 필터와 무관(필터를 바꿔도 안 변함).
    프로젝트마다 한 번씩(참여자 수와 무관), 실적현황에 없는 프로젝트는 금액이 없어 빠지고 건수(missing)로 드러낸다.
    참여비율·맨아워는 적용하지 않은 프로젝트 자체의 값이다."""
    keys = list(dict.fromkeys(l["project_key"] for l in in_year_lines))
    with_rev = [k for k in keys if projects[k]["total_revenue"] is not None]
    with_profit = [k for k in keys if projects[k]["total_profit"] is not None]
    return {
        "projects": len(keys), "missing": len(keys) - len(with_rev),
        "total_revenue": _r2(sum(projects[k]["total_revenue"] for k in with_rev)) if with_rev else None,
        "total_profit": _r2(sum(projects[k]["total_profit"] for k in with_profit)) if with_profit else None,
    }


def project_basis(line: dict, proj: dict) -> dict:
    """2뎁스 '산출 근거' — 이 숫자가 어디서 나왔는지."""
    f = proj["finance"]
    return {
        "total_revenue": proj["total_revenue"], "total_profit": proj["total_profit"], "profit_rate": proj["profit_rate"],
        "pct": line["pct"], "mm": line["mm"], "share": _r2(line["share"]),
        "pct_sum": proj["pct_sum"], "mm_sum": proj["mm_sum"], "rev_sum": proj["rev_sum"], "rev_ok": proj["rev_ok"],
        "status": proj["status"], "status_label": STATUS_LABELS[proj["status"]], "issue": proj["issue"], "pct_ok": proj["pct_ok"],
        "ppt_name": proj["name"], "name_sim": proj["name_sim"], "name_hint": proj["name_hint"],
        # 출처 = 실적현황(프로젝트코드 매칭). 예전 finance_* 재무 출처·direct_cost_zero는 주석 처리(2026-12-10)
        "perf_progress": f["stage"] if f else "", "perf_rows": f["rows"] if f else 0, "perf_name": f["name"] if f else "",
        "perf_year": f["perf_year"] if f else 0, "perf_month": f["perf_month"] if f else 0, "perf_source": f["source"] if f else "",
        "manhour_file": proj["manhour_file"], "manhour_stage": proj["manhour_stage"], "manhour_other_files": proj["other_files"],
    }


# =========================================
# API
# =========================================
def _args():
    return (request.args.get("year", "").strip(), request.args.get("team", "").strip(),
            [p.strip() for p in request.args.getlist("part") if p.strip()], request.args.get("who", "").strip())


def _updated_at() -> str:
    mt = safe_mtime(_source_path())
    return datetime.fromtimestamp(mt).strftime("%Y-%m-%d %H:%M") if mt else ""


@manhour_bp.route("/api/manhour/options")
def api_options():
    year, *_ = _args()
    model = get_model()
    lines = model["lines"]
    years = sorted({l["year"] for l in lines if l["year"] != UNKNOWN_YEAR}, reverse=True)
    if any(l["year"] == UNKNOWN_YEAR for l in lines):
        years.append(UNKNOWN_YEAR)
    in_year = [l for l in lines if not year or l["year"] == year]
    teams = sorted({l["team"] for l in in_year}, key=lambda t: (t == UNASSIGNED, t))
    parts_by_team: dict = {t: sorted({l["part"] for l in in_year if l["team"] == t}, key=lambda p: (p == UNASSIGNED, p)) for t in teams}
    people = effective_people()
    persons = []
    for name in sorted({l["person"] for l in in_year}):
        ls = [l for l in in_year if l["person"] == name]
        persons.append({"name": name, "team": ls[0]["team"], "part": ls[0]["part"], "projects": len({l["project_key"] for l in ls}),
                        "ambiguous": bool(people.get(name, {}).get("ambiguous"))})
    return jsonify({"years": years, "teams": teams, "parts_by_team": parts_by_team, "persons": persons,
                    "unassigned": [p["name"] for p in persons if p["team"] == UNASSIGNED], "updated_at": _updated_at(),
                    "demo": demo_active()})


@manhour_bp.route("/api/manhour/summary")
def api_summary():
    year, team, part, who = _args()
    model = get_model()
    py, pm = _perf_base()
    projects, all_lines = model["projects"], model["lines"]
    in_year = [l for l in all_lines if not year or l["year"] == year]
    scope = filter_lines(in_year, team=team, part=part)           # 사람을 고르기 전 범위 — 개인별 카드는 이 범위
    focus = filter_lines(scope, who=who) if who else scope
    level = _chart_level(team, part, who)
    cards = build_person_cards(scope, projects)
    return jsonify({
        "base": {"year": year, "updated_at": _updated_at(), "empty": not all_lines, "demo": demo_active(),
                 "perf": ({"year": py, "month": pm} if py and pm else None),   # 총매출·경상손익의 기준 = 실적현황 이 연·월 당월 추정
                 "all_projects": all_project_totals(in_year, projects)},   # 전체 프로젝트 총매출·총 경상손익 — 연도만 적용(팀·파트·담당자 필터와 무관)
        "level": level,
        "kpis": build_kpis(focus, projects, who),
        "chart": {"rows": chart_rows(focus, projects, level, team), "recon": reconcile(focus, projects, in_year)},
        "persons": cards["cards"], "scale": cards["scale"],
    })


def _search_match(ls: list, person_row: dict, q: str) -> bool:
    hay = [person_row["person"], person_row["team"], person_row["part"]]
    for l in ls:
        hay += [l["code"], l["project_name"], l["task"]]
    return any(q in h.lower() for h in hay if h)


@manhour_bp.route("/api/manhour/data")
def api_data():
    year, team, part, who = _args()
    model = get_model()
    projects = model["projects"]
    lines = filter_lines(model["lines"], year, team, part, who)
    by_person: dict = defaultdict(list)
    for l in lines:
        by_person[l["person"]].append(l)
    q = request.args.get("search", "").strip().lower()
    rows = []
    for person, ls in by_person.items():
        row = aggregate_person(ls, projects)
        if q and not _search_match(ls, row, q):
            continue
        rows.append(row)
    cols = ["person", "team", "part", "projects", "period_start", "period_end", "mm_sum", "share_weighted", "share_simple", "pct_weighted", "pct_simple", "total_rev", "rev", "rev_mm", "total_profit", "profit", "profit_mm", "profit_rate", "bad_projects", "share_diff_projects"]
    df = pd.DataFrame(rows, columns=cols)
    df = sort_frame(df, request.args.get("sort_by", ""), request.args.get("sort_dir", "asc")) if not df.empty else df
    if df.empty:
        total, records = 0, []
    else:
        if not request.args.get("sort_by"):
            df = df.sort_values("rev", ascending=False, na_position="last", kind="mergesort")
        total = len(df)
        page, page_size = parse_page_args(request.args, 200)
        start = (page - 1) * page_size
        records = json.loads(df.iloc[start:start + page_size].to_json(orient="records", force_ascii=False))
    return jsonify({"data": records, "total": total})


@manhour_bp.route("/api/manhour/data/projects")
def api_data_projects():
    year, _team, _part, who = _args()
    if not who:
        return jsonify({"ok": False, "error": "who(담당자)가 필요합니다"}), 400
    model = get_model()
    projects = model["projects"]
    out = []
    for l in filter_lines(model["lines"], year=year, who=who):
        proj = projects[l["project_key"]]
        out.append({
            "code": l["code"], "project_name": l["project_name"], "stage": l["stage"], "task": l["task"],
            "period": l["period"], "start": l["start"], "end": l["end"], "mm": l["mm"], "pct": l["pct"],
            "share": _r2(l["share"]), "share_diff": l["share_diff"], "rev": _r2(l["rev"]), "profit": _r2(l["profit"]), "profit_rate": proj["profit_rate"], "note": l["note"],
            "status": l["status"], "status_label": STATUS_LABELS[l["status"]], "project_key": l["project_key"],
            "basis": project_basis(l, proj),
        })
    out.sort(key=lambda r: -(r["rev"] or 0))
    return jsonify({"data": out, "total": len(out)})


@manhour_bp.route("/api/manhour/diff")
def api_diff():
    """'상이' 팝업 — 프로젝트 한 건의 참여자별 맨아워 비중 vs 참여비율, 두 기준의 담당 매출과 차이."""
    code = norm_code(request.args.get("code", ""))
    year = request.args.get("year", "").strip()
    model = get_model()
    keys = [k for k, p in model["projects"].items() if p["code"] == code and (not year or p["year"] == year)]
    if not code or not keys:
        return jsonify({"ok": False, "error": "프로젝트를 찾을 수 없습니다"}), 404
    proj = model["projects"][keys[0]]
    R, PR = proj["total_revenue"], proj["total_profit"]
    people = []
    for l in model["lines"]:
        if l["project_key"] != proj["key"]:
            continue
        by_pct = R * l["pct"] / 100 if R is not None and l["pct"] is not None else None
        by_mm = R * l["share"] / 100 if R is not None and l["share"] is not None else None
        p_pct = PR * l["pct"] / 100 if PR is not None and l["pct"] is not None else None
        p_mm = PR * l["share"] / 100 if PR is not None and l["share"] is not None else None
        people.append({"person": l["person"], "team": l["team"], "part": l["part"], "mm": l["mm"], "share": _r2(l["share"]), "pct": l["pct"],
                       "rev_by_pct": _r2(by_pct), "rev_by_mm": _r2(by_mm),
                       "diff": _r2(by_mm - by_pct) if by_pct is not None and by_mm is not None else None,
                       "profit_by_pct": _r2(p_pct), "profit_by_mm": _r2(p_mm),
                       "profit_diff": _r2(p_mm - p_pct) if p_pct is not None and p_mm is not None else None, "share_diff": l["share_diff"]})
    return jsonify({
        "code": proj["code"], "project_name": proj["name"], "status": proj["status"], "status_label": STATUS_LABELS[proj["status"]], "issue": proj["issue"],
        "total_revenue": R, "total_profit": PR, "mm_sum": proj["mm_sum"], "pct_sum": proj["pct_sum"], "people": people,
        "totals": {"rev_by_pct": _r2(sum(p["rev_by_pct"] or 0 for p in people)), "rev_by_mm": _r2(sum(p["rev_by_mm"] or 0 for p in people)),
                   "profit_by_pct": _r2(sum(p["profit_by_pct"] or 0 for p in people)) if PR is not None else None,
                   "profit_by_mm": _r2(sum(p["profit_by_mm"] or 0 for p in people)) if PR is not None else None},
    })


# ── 담당자 명단(결정 4) ─────────────────────────────────────────────────────
@manhour_bp.route("/api/settings/manhour-people")
def api_get_people():
    """명단 — 로그인한 누구나 읽음. admin이 고친 것(source=admin)이 실적 엑셀 기준(source=perf)을 덮어쓴 결과 + 지금 미지정인 이름."""
    people = effective_people()
    names = sorted({l["person"] for l in get_model()["lines"]})
    return jsonify({
        "people": {n: v for n, v in sorted(people.items())},
        "unassigned": [n for n in names if not (people.get(n) or {}).get("team")],
    })


@manhour_bp.route("/api/settings/manhour-people", methods=["PUT"])
@admin_required
def api_put_people():
    """관리자 — {people: {이름: {team, part}}}로 **고친 명단 전체를 교체**(실적 엑셀 기준값은 건드리지 않음)."""
    body = request.get_json(silent=True) or {}
    people, err = validate_people(body.get("people"))
    if err:
        return jsonify({"ok": False, "error": err}), 400
    admin = current_admin()
    return jsonify(write_people_overrides(people, admin["emp_no"] if admin else ""))
