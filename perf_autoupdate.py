"""실적현황 파일 자동 반영(2026-10-14) — 사람은 data/에 새 '사업계획 통합관리 파일'을 넣기만 하면 됨.

새 파일을 처음 읽을 때(performance.load_perf_excel) 이 모듈이:
  1. 최신 시트(YYYY년 (N월 집계|추정))를 고르고
  2. 열 매핑을 정함 — 코드에 적은 맵(_PERF_COL_MAPS) → 예전에 학습한 맵(data/perf_col_maps.json) →
     없으면 **기준 시트**(같은 파일 안 이미 아는 지난달 시트, 없으면 지금 쓰던 파일의 시트)와 머리글 글자를 대조해 자동으로 맞춤
     ("8월 점검"과 "9월 점검"처럼 숫자만 다른 건 같은 열로 봄). 그래도 못 찾은 필수 열은 H-chat이 머리글을 보고 제안
  3. **계산식으로 검증** — 엑셀 원본 수식(매출이익 = 매출 − 직접원가 등)이 전 행에서 맞는지. AI가 틀리게 맞춰도 여기서 막힘
  4. 통과하면 그 매핑을 기억(data/perf_col_maps.json)하고 반영, 실패하면 performance가 직전 파일로 계속 보여줌
  5. 결과(무엇이 바뀌었는지 H-chat 요약·검증 표·합계)를 data/perf_update_status.json에 → 관리자 기능 창에 표시
H-chat에는 머리글 글자만 보냄(금액·프로젝트명 등 데이터는 안 보냄).
"""
from __future__ import annotations

import difflib
import json
import logging
import os
import re
import threading
from datetime import datetime

import numpy as np
import pandas as pd

from shared import open_excel_file, read_sheet_frame

logger = logging.getLogger(__name__)

_DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
STATUS_PATH = os.path.join(_DATA_DIR, "perf_update_status.json")
_status_lock = threading.Lock()

# 검증 통과 기준 — 9월 파일 실측은 전 항목 100%. 원본 수기 예외 몇 줄은 봐줌
_PASS_RATE = 95.0
_TOL = 1.0   # 천원 — 반올림 오차

# 열 매핑에 꼭 있어야 하는 필드(없으면 대시보드 계산이 깨짐) — 나머지는 없어도 그 컬럼만 빈 칸
REQUIRED_FIELDS = [
    "team", "part", "use_yn", "progress", "category", "project_code", "project_name", "manager",
    "plan_initial", "jun_check_total", "profit_gross", "cost_direct", "cost_labor", "cost_overhead",
    "cost_mgmt", "operating_profit", "profit_rate_raw", "plan_diff_amount",
] + [f"chk_m{m:02d}" for m in range(1, 13)]

# 새로 생긴 열 — 코드를 못 고쳐도 표에 "추가 열"로 보이게(2026-12-16). 열 맵의 필드 이름이 `extra__<머리글 원문>`이면 그 열을 읽어 값 그대로 보여줌.
# 달이 바뀌어도 머리글이 같으면 align_map이 다른 열처럼 다음 시트로 따라가고, 없어지면 조용히 사라짐(필수 열·H-chat 대상이 아님)
EXTRA_PREFIX = "extra__"
MAX_EXTRA_COLS = 30       # 이보다 많이 "새로 생겼다"고 나오면 열이 엉뚱하게 맞춰진 것으로 보고 추가 열을 안 만듦
_MIN_MATCH_FOR_EXTRAS = 0.8   # 기준 머리글 중 이만큼은 이번 시트에서 찾아져야 "새 열"을 믿음(양식이 통째로 바뀌었으면 새 열 판단 안 함)


def is_extra(field: str) -> bool:
    return str(field).startswith(EXTRA_PREFIX)


def extra_label(field: str) -> str:
    return str(field)[len(EXTRA_PREFIX):]


# ── 머리글 ─────────────────────────────────────────────────────
def header_labels(path: str, sheet: str) -> list[str]:
    """머리글 2줄(그룹/세부 — 엑셀 11·12행) 글자. 3번째 줄은 숫자라 제외(scripts/check_perf_headers.py와 같은 규칙)"""
    engine = "pyxlsb" if path.endswith(".xlsb") else "openpyxl"
    df = read_sheet_frame(path, sheet, skiprows=10, nrows=3, engine=engine)   # 암호화(OLE2)면 Excel COM — shared 참고
    out = []
    for c in range(df.shape[1]):
        parts = []
        for r in range(2):
            v = df.iloc[r, c]
            if pd.notna(v) and not isinstance(v, (int, float)):
                parts.append(str(v).replace("\n", " ").strip())
        out.append(" / ".join(parts))
    return out


def _norm(label: str) -> str:
    """달·연도 숫자는 매달 바뀌니 빼고 비교 — "8월 점검 / 합계" == "9월 점검 / 합계", "25년" == "26년" """
    s = re.sub(r"\d+\s*월", "N월", label)
    s = re.sub(r"\d{2,4}\s*년", "N년", s)
    return re.sub(r"\s+", " ", s).strip()


def align_map(ref_labels: list[str], ref_map: dict[int, str], new_labels: list[str]):
    """기준 시트 매핑을 새 시트로 옮김 — 머리글(달·연도 숫자 뺀 글자)을 순서대로 대조(difflib).
    반환: (새 매핑, 바뀐 점 글자 목록, 못 찾은 필드 목록)"""
    a = [_norm(x) for x in ref_labels]
    b = [_norm(x) for x in new_labels]
    old_to_new: dict[int, int] = {}
    changes: list[str] = []
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                old_to_new[i1 + k] = j1 + k
        elif tag == "replace" and (i2 - i1) == (j2 - j1):
            # 같은 자리 글자만 바뀜 — 일단 같은 열로 보고(검증이 최종 판단) 바뀐 점으로 남김
            for k in range(i2 - i1):
                old_to_new[i1 + k] = j1 + k
                if ref_map.get(i1 + k):
                    changes.append(f"{_col(j1 + k)}열 머리글 바뀜: '{ref_labels[i1 + k]}' → '{new_labels[j1 + k]}'")
        elif tag in ("insert", "replace"):
            changes.append(f"{_col(j1)}~{_col(j2 - 1)}열 새로 생김: {', '.join(repr(x) for x in new_labels[j1:j2] if x) or '(빈 머리글)'}")
        if tag in ("delete", "replace") and (i2 - i1) != (j2 - j1):
            gone = [ref_labels[i] for i in range(i1, i2) if ref_map.get(i) and not is_extra(ref_map[i])]
            if gone:
                changes.append(f"기준 시트의 {', '.join(repr(x) for x in gone)} 열을 새 시트에서 못 찾음")
    # 순서 대조(difflib)가 못 맞춘 열 — 열이 통째로 재배치돼 순서가 뒤바뀐 경우(2026-12-16: "컬럼이 확 개편될 수 있다").
    # 머리글 글자(달·연도 뺀)가 이번 시트에서 정확히 한 곳에만 있고 아직 안 쓰인 열이면 그 열로 봄. 같은 글자가 여럿이면 추측하지 않음(H-chat·계산식 검증 몫)
    used_new = set(old_to_new.values())
    moved: list[str] = []
    for i, f in sorted(ref_map.items()):
        if i in old_to_new or i >= len(a) or not a[i]:
            continue
        cands = [j for j, lab in enumerate(b) if lab == a[i] and j not in used_new]
        if len(cands) == 1:
            old_to_new[i] = cands[0]
            used_new.add(cands[0])
            if not is_extra(f):
                moved.append(f"'{ref_labels[i]}' {_col(i)}열 → {_col(cands[0])}열")
    if moved:
        changes.append("순서가 바뀐 열을 머리글로 찾음: " + ", ".join(moved))
    # 열이 밀린 구간 — "+1칸(R열부터)"처럼 밀리기 시작한 새 열 기준
    first_by_shift: dict[int, int] = {}
    for i, j in sorted(old_to_new.items()):
        if ref_map.get(i) and j - i != 0:
            first_by_shift.setdefault(j - i, j)
    if first_by_shift:
        changes.insert(0, "열 위치 이동: " + ", ".join(
            f"{'+' if s > 0 else ''}{s}칸({_col(j)}열부터)" for s, j in sorted(first_by_shift.items(), key=lambda x: x[1])))
    new_map = {old_to_new[i]: f for i, f in ref_map.items() if i in old_to_new}
    missing = [f for i, f in ref_map.items() if i not in old_to_new and not is_extra(f)]   # 추가 열은 사라져도 필수 아님
    return new_map, changes, missing


def find_new_columns(ref_labels: list[str], new_labels: list[str], col_map: dict[int, str]) -> dict[int, str]:
    """기준 머리글(지난 시트)에 없던 새 열 → {열 번호: "extra__머리글"} (2026-12-16).
    머리글 글자(달·연도 숫자 뺀)가 기준 시트에 없던 열만 새 열 — 위치가 옮겨졌거나 순서가 뒤바뀐 열은 새 열이 아님. col_map에 이미 있는 열은 제외.
    기준 머리글이 이번 시트에서 80% 미만만 찾아지면(양식이 통째로 바뀜) 판단하지 않고 빈 결과 — 엉뚱한 기준에서 가짜 새 열이 쏟아지는 것 방지"""
    a = [_norm(x) for x in ref_labels]
    b = [_norm(x) for x in new_labels]
    ref_set = {x for x in a if x}
    new_set = {x for x in b if x}
    if not ref_set or len(ref_set & new_set) / len(ref_set) < _MIN_MATCH_FOR_EXTRAS:
        return {}
    taken = {f for f in col_map.values() if is_extra(f)}
    out: dict[int, str] = {}
    for j, lab in enumerate(b):
        label = (new_labels[j] if j < len(new_labels) else "").strip()
        if not lab or lab in ref_set or j in col_map:
            continue
        field, n = EXTRA_PREFIX + label, 2
        while field in taken:
            field, n = f"{EXTRA_PREFIX}{label} ({n})", n + 1
        taken.add(field)
        out[j] = field
        if len(out) > MAX_EXTRA_COLS:
            return {}
    return out


def _col(i: int) -> str:
    """0부터 센 열 번호 → 엑셀 열 글자"""
    s, n = "", i + 1
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


# ── H-chat ─────────────────────────────────────────────────────
def _hchat(system: str, user: str, max_tokens: int = 900) -> str:
    from ai_insight import _call_hchat
    return _call_hchat(system, user, max_tokens=max_tokens)


def ai_fill_missing(missing: list[str], ref_labels, ref_map, new_labels, new_map) -> dict[int, str]:
    """못 찾은 필드를 H-chat에게 — 머리글 글자만 보내고 {"필드": 열번호} JSON을 받음. 이미 쓴 열·범위 밖은 버림"""
    if not missing:
        return {}
    field_idx = {f: i for i, f in ref_map.items()}
    used = set(new_map)
    free = [(j, lab) for j, lab in enumerate(new_labels) if j not in used and lab]
    ask = [{"field": f, "기준_머리글": ref_labels[field_idx[f]] if field_idx[f] < len(ref_labels) else ""} for f in missing]
    system = ("너는 엑셀 열 매핑 도우미다. 지난달 시트의 머리글과 이번 달 시트의 남은 열 머리글을 보고, "
              "각 필드가 이번 달 어느 열(0부터 센 번호)인지 고른다. 확실하지 않으면 그 필드는 빼라. "
              "반드시 JSON 객체 하나만 출력: {\"필드\": 열번호, ...}")
    user = json.dumps({"못_찾은_필드": ask, "이번달_남은_열": [{"열": j, "머리글": lab} for j, lab in free]},
                      ensure_ascii=False)
    try:
        text = _hchat(system, user, max_tokens=600)
        m = re.search(r"\{.*\}", text, re.S)
        raw = json.loads(m.group(0)) if m else {}
    except Exception:
        logger.warning("H-chat 열 매핑 제안 실패", exc_info=True)
        return {}
    out = {}
    for f, j in raw.items():
        if f in missing and isinstance(j, int) and 0 <= j < len(new_labels) and j not in used and j not in out:
            out[j] = f
    return out


def ai_summary(sheet: str, method: str, changes: list[str], checks: list[dict], totals: dict) -> str:
    """관리자에게 보여줄 3~5줄 요약 — 실패하면 빈 문자열(화면은 바뀐 점 목록을 그대로 보여줌)"""
    system = ("너는 경영실적 대시보드의 데이터 담당자다. 새 실적 엑셀을 반영한 결과를 관리자에게 한국어 3~5줄로 보고한다. "
              "주어진 값만 쓰고 숫자를 지어내지 마라. 열 변화·검증 결과·합계 변화를 요약하고, 확인이 필요하면 말해라. 마크다운 쓰지 마라.")
    user = json.dumps({"시트": sheet, "열_매핑_방법": method, "바뀐_점": changes, "검증": checks, "합계(억원)": totals},
                      ensure_ascii=False)
    try:
        return _hchat(system, user, max_tokens=500)
    except Exception:
        logger.warning("H-chat 요약 실패", exc_info=True)
        return ""


# ── 검증 ───────────────────────────────────────────────────────
def validate(df: pd.DataFrame, view: str = "actual") -> list[dict]:
    """엑셀 원본 수식이 전 행에서 맞는지 — 9월 파일 실측 전부 100%(2026-10-14 세션). 매출행 기준, 오차 1천원.
    view="plan27"(2026-10-29)도 **같은 식·같은 95% 기준** — 계획 시트는 열 맵이 plan_initial=26 추정·jun_check_total=27 계획이라 항등식이 그대로 성립
    (2027 실파일 실측 전부 100%). 이름만 계획 시트에 맞게 바꿈. 기준을 느슨하게 하지 말 것"""
    rev = df[df["category"] == "매출"]
    n = lambda c: pd.to_numeric(rev[c], errors="coerce").fillna(0).to_numpy()   # noqa: E731

    def rate(a, b):
        if not len(a):
            return 0.0
        return round(float(np.isclose(a, b, atol=_TOL).mean() * 100), 1)

    months = sum(n(f"chk_m{m:02d}") for m in range(1, 13))
    # 매출행 직접원가(BB) = 바로 아래 원가행의 연간 합계(BH) — 두 행을 잇는 고리
    cat = df["category"].to_numpy()
    bh = pd.to_numeric(df["jun_check_total"], errors="coerce").fillna(0).to_numpy()
    bb = pd.to_numeric(df["cost_direct"], errors="coerce").fillna(0).to_numpy()
    pairs = [(bb[i], bh[i + 1]) for i in range(len(df) - 1) if cat[i] == "매출" and cat[i + 1] == "원가"]
    pa = np.array([p[0] for p in pairs]); pb = np.array([p[1] for p in pairs])

    checks = [
        ("매출이익 = 연간 합계 − 직접원가", rate(n("profit_gross"), n("jun_check_total") - n("cost_direct"))),
        ("경상손익 = 매출이익 − 인건비 − 공통원가 − 관리비",
         rate(n("operating_profit"), n("profit_gross") - n("cost_labor") - n("cost_overhead") - n("cost_mgmt"))),
        ("연간 합계 = 1~12월 합" if view == "actual" else "27 계획 합계 = 1~12월 합(계획 분배)", rate(n("jun_check_total"), months)),
        ("계획 대비 차이 = 연간 합계 − 최초 사업계획" if view == "actual" else "차이금액 = 27 계획 − 26 추정",
         rate(n("plan_diff_amount"), n("jun_check_total") - n("plan_initial"))),
        ("매출행 직접원가 = 바로 아래 원가행 연간 합계", rate(pa, pb) if len(pairs) else 0.0),
    ]
    out = [{"name": k, "rate": v, "ok": v >= _PASS_RATE} for k, v in checks]
    filled = lambda c: round(float((rev[c].astype(str).str.strip() != "").mean() * 100), 1) if len(rev) else 0.0  # noqa: E731
    for c, label in (("part", "파트 채워짐"), ("project_name", "프로젝트명 채워짐")):
        v = filled(c)
        out.append({"name": label, "rate": v, "ok": v >= _PASS_RATE})
    out.append({"name": f"매출행 수 {len(rev)} (50 이상)", "rate": 100.0 if len(rev) >= 50 else 0.0, "ok": len(rev) >= 50})
    return out


def _totals(df: pd.DataFrame, view: str = "actual") -> dict:
    rev = df[df["category"] == "매출"]
    eok = lambda c: round(float(pd.to_numeric(rev[c], errors="coerce").fillna(0).sum()) / 100_000, 1)  # noqa: E731
    if view == "plan27":
        return {"26 추정 매출": eok("plan_initial"), "27 계획 매출": eok("jun_check_total"),
                "27 경상손익": eok("operating_profit"), "프로젝트(매출행)": int(len(rev))}
    return {"계획 매출": eok("plan_initial"), "연간 추정 매출": eok("jun_check_total"),
            "경상손익": eok("operating_profit"), "프로젝트(매출행)": int(len(rev))}


# ── 상태 저장 ──────────────────────────────────────────────────
_OTHER_VIEWS = ("plan27",)   # 실적(actual) 상태는 파일 최상위(기존 모양 그대로 — 프론트 호환), 다른 뷰는 이 이름의 하위 키


def _read_all() -> dict:
    try:
        with open(STATUS_PATH, encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, ValueError):
        return {}


def read_status(view: str = "actual") -> dict:
    """뷰별 상태(2026-10-29). actual = 파일 전체(다른 뷰 하위 키 포함 — 기존 호출이 읽고 되쓰는 모양 유지), 그 외 = 그 뷰 하위 키만"""
    st = _read_all()
    return st if view == "actual" else (st.get(view) or {})


def write_status(st: dict, view: str = "actual") -> None:
    """뷰별 저장 — 한 뷰의 검증 결과가 다른 뷰 상태를 지우지 않게 병합(예전엔 통째로 덮어써서 계획 뷰가 실적 상태를 지움).
    actual은 st가 파일 전체를 대체하되 다른 뷰 하위 키는 **디스크 값을 유지**(st에 든 옛 값 무시 — 그 사이 다른 뷰가 갱신했을 수 있음)"""
    with _status_lock:
        allst = _read_all()
        if view == "actual":
            out = dict(st)
            for v in _OTHER_VIEWS:
                if v in allst:
                    out[v] = allst[v]
                else:
                    out.pop(v, None)
        else:
            out = allst
            out[view] = st
        os.makedirs(_DATA_DIR, exist_ok=True)
        tmp = STATUS_PATH + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, indent=2)
        os.replace(tmp, STATUS_PATH)


# 마지막으로 잘 읽힌 시트의 머리글·열 맵 스냅샷(뷰별) — 다음 새 파일의 열을 맞출 **기준**.
# 예전엔 기준이 "같은 파일 안의 아는 시트" 또는 "직전 파일(경로)"뿐이라, 직전 파일을 data/에서 치우면(경영실적 히스토리로 옮김) 기준이 사라져
# 새 시트의 자동 정렬이 "기준 시트 없음"으로 실패했음(2026-10-29 — 사용자가 매번 사람에게 맡길 수 없다고 한 지점)
REF_PATH = os.path.join(_DATA_DIR, "perf_ref_labels.json")


def _load_ref_snapshot(view: str) -> "dict | None":
    try:
        with open(REF_PATH, encoding="utf-8") as f:
            snap = json.load(f).get(view)
        if snap and snap.get("labels") and snap.get("map"):
            return {"sheet": snap.get("sheet", ""), "labels": snap["labels"], "map": {int(k): v for k, v in snap["map"].items()}}
    except (FileNotFoundError, ValueError, AttributeError):
        pass
    return None


def _save_ref_snapshot(view: str, sheet: str, labels: list[str], col_map: dict[int, str]) -> None:
    try:
        with open(REF_PATH, encoding="utf-8") as f:
            snaps = json.load(f)
    except (FileNotFoundError, ValueError):
        snaps = {}
    snaps[view] = {"sheet": sheet, "labels": labels, "map": {str(k): v for k, v in sorted(col_map.items())}}
    os.makedirs(_DATA_DIR, exist_ok=True)
    tmp = REF_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(snaps, f, ensure_ascii=False, indent=1)
    os.replace(tmp, REF_PATH)


def _save_learned_map(sheet: str, col_map: dict[int, str]) -> None:
    import performance
    path = performance.PERF_LEARNED_MAPS_PATH
    try:
        with open(path, encoding="utf-8") as f:
            maps = json.load(f)
    except (FileNotFoundError, ValueError):
        maps = {}
    maps[sheet] = {str(k): v for k, v in sorted(col_map.items())}
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(maps, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


# ── 실패 진단(2026-12-16) ──────────────────────────────────────
_MAX_NOTE_FIELDS = 8     # 못 찾은 열 / 새 머리글 목록 최대 줄 수
_CANDIDATE_CUTOFF = 0.4  # 못 찾은 열의 후보로 보여줄 머리글 유사도 하한


def failure_notes(ctx: dict, st: dict, view: str = "actual") -> list[str]:
    """실패했을 때 코드를 고치는 사람이 바로 쓸 정보 — 어디서 막혔나·못 찾은 열의 기준 머리글과 새 시트의 비슷한 후보·새로 생긴 머리글·조치.
    머리글 글자만 다룸(금액·프로젝트명 없음). 관리자 상태 창의 '바뀐 점' 목록 끝에 붙음"""
    lack = ctx.get("lack") or []
    checks = ctx.get("checks") or []
    bad = [c for c in checks if not c["ok"]]
    if ctx.get("no_ref"):
        stage = "열 맞출 기준 시트가 없음"
    elif lack:
        stage = f"필수 열 {len(lack)}개를 못 찾음"
    elif bad:
        stage = "계산식 검증 실패"
    else:
        stage = "파일·시트 읽기 실패(위 오류 메시지 참고)"
    notes = [f"막힌 단계: {stage}"]
    if ctx.get("ref_desc"):
        notes.append(f"열 맞춤 기준: {ctx['ref_desc']}")

    ref_labels, ref_map, new_labels = ctx.get("ref_labels"), ctx.get("ref_map"), ctx.get("new_labels")
    used = set(ctx.get("col_map") or {})
    if lack and ref_labels and ref_map and new_labels:
        field_idx = {f: i for i, f in ref_map.items()}
        free = [(j, lab) for j, lab in enumerate(new_labels) if lab and j not in used]
        for f in lack[:_MAX_NOTE_FIELDS]:
            i = field_idx.get(f)
            ref_label = ref_labels[i] if i is not None and i < len(ref_labels) else ""
            scored = sorted(((difflib.SequenceMatcher(None, _norm(ref_label), _norm(lab)).ratio(), j, lab) for j, lab in free),
                            reverse=True)[:3] if ref_label else []
            cands = [f"{_col(j)}열 '{lab}'({int(s * 100)}%)" for s, j, lab in scored if s >= _CANDIDATE_CUTOFF]
            notes.append(f"못 찾은 열 {f}: 기준 머리글 '{ref_label or '(없음)'}' → 새 시트 후보 " + (", ".join(cands) if cands else "없음(비슷한 머리글 없음)"))
        if len(lack) > _MAX_NOTE_FIELDS:
            notes.append(f"못 찾은 열이 {len(lack) - _MAX_NOTE_FIELDS}개 더 있음")
    if ref_labels and new_labels:
        ref_set = {_norm(x) for x in ref_labels if x}
        fresh = [f"{_col(j)}열 '{lab}'" for j, lab in enumerate(new_labels) if lab and _norm(lab) not in ref_set and j not in used]
        if fresh:
            notes.append("기준에 없던 새 머리글: " + ", ".join(fresh[:_MAX_NOTE_FIELDS]) + (f" 외 {len(fresh) - _MAX_NOTE_FIELDS}개" if len(fresh) > _MAX_NOTE_FIELDS else ""))
    if bad:
        notes.append(f"계산식 검증은 '{ctx.get('checks_src', '')}' 매핑 기준: " + ", ".join(f"{c['name']} {c['rate']}%" for c in bad))
        notes.append("조치: 열이 밀렸거나 항목 정의(계산식)가 바뀐 경우 — 검증식 자체가 바뀐 개편이면 `validate`(perf_autoupdate.py)·열 맵을 사람이 고쳐야 함. 검증 기준(95%)은 느슨하게 바꾸지 말 것")
    if lack or ctx.get("no_ref"):
        sheet = st.get("sheet") or "<새 시트>"
        notes.append(f'조치: python scripts/check_perf_headers.py "<기준 파일>" "<기준 시트>" --vs "data/{st.get("file", "<새 파일>")}" "{sheet}" '
                     "로 머리글을 대조한 뒤 performance._PERF_COL_MAPS(2027 계획 보기는 _PERF_COL_MAP_PLAN27)에 맵을 추가")
    notes.append("고친 뒤: 관리자 > 실적현황 파일 > '다시 시도'(코드를 바꿨다면 Flask 재시작)")
    return notes


# ── 준비(검증까지) ─────────────────────────────────────────────
def prepare(path: str, prev_good: "dict | None" = None, view: str = "actual"):
    """새 파일 준비 — 성공하면 (df, sheet, year, month, status), 실패하면 ValueError(status는 기록됨).
    prev_good: 직전에 잘 읽힌 파일 {"file": 경로, "sheet": 시트} — 같은 파일 안에 아는 시트가 없을 때 기준으로 씀
    view(2026-10-29): "actual"(N월 집계/추정 시트) / "plan27"(사업계획 시트). 같은 절차(열 맞추기 → H-chat 보완 → 계산식 검증)를 뷰별로,
    상태는 뷰별 키에 따로 기록. 기준 시트는 **같은 뷰** 안에서만 고름(계획 시트 열을 실적 시트에 대조하면 엉뚱하게 맞춰짐)"""
    import performance
    st = {"checked_at": datetime.now().strftime("%Y-%m-%d %H:%M"), "file": os.path.basename(path),
          "ok": False, "changes": [], "checks": [], "summary": "", "error": ""}
    ctx: dict = {}   # 실패했을 때 failure_notes가 쓸 진행 상황(기준 머리글·못 찾은 열·마지막 검증 결과)
    try:
        # 예전엔 여기서 보안(AIP) 암호화(OLE2) 파일을 거부했음 — 2026-11-02부터 Excel COM으로 읽음(shared.ComExcelFile).
        # 못 읽으면(Excel 없음·권한 없음 등) 아래 예외가 그대로 상태에 기록돼 직전 파일로 계속 표시
        engine = "pyxlsb" if path.endswith(".xlsb") else "openpyxl"
        with open_excel_file(path, engine) as xf:
            sheets = xf.sheet_names
        if view == "plan27":
            sheet = performance._resolve_plan_sheet(sheets)
            if not sheet:
                raise ValueError("사업계획 시트(연도 + '계획')가 이 파일에 없습니다")
        else:
            sheet = performance._resolve_perf_sheet(sheets)
        st["sheet"] = sheet

        col_map = performance.perf_col_map(sheet, path)
        orig_map = dict(col_map) if col_map else None
        had_sheet_map = bool(performance.perf_col_map(sheet))   # 시트 이름만으로 아는 맵이 있었나(없으면 시트 이름 기준으로도 학습해 둠)
        method = "기존 매핑"
        new_labels = None
        new_cols: dict[int, str] = {}   # 이번에 새로 발견한 열(추가 열)
        heal = ""                       # 기존 매핑으로 못 읽어 자동 정렬로 복구한다면 그 이유

        def _fail(msg: str) -> ValueError:
            return ValueError(f"기존 매핑 실패({heal}) → 자동 정렬도 실패: {msg}" if heal else msg)

        def _read_check(cm: dict, src: str):
            ctx["checks"] = None   # 읽다가 실패하면 앞 시도의 검증 결과가 이번 것으로 보이지 않게
            df_, _s, year_, month_ = performance.read_perf_frame(path, sheet, cm, view=view)
            checks_ = validate(df_, view)
            ctx["checks"], ctx["checks_src"] = checks_, src
            return df_, year_, month_, checks_, [c["name"] for c in checks_ if not c["ok"]]

        result = None
        if col_map:
            # 기존 매핑을 먼저 시험 — 같은 시트 이름인데 열이 끼어들어 밀린 새 파일이면 여기서 막히고(검증 실패) 아래 자동 정렬로 복구(2026-12-16).
            # 통과해도, 지난번 머리글에 없던 새 열(덧붙은 열 포함)은 "추가 열"로 같이 읽음(실적 보기만)
            try:
                if view == "actual":
                    new_labels = header_labels(path, sheet)
                    snap = _load_ref_snapshot(view)
                    if snap:
                        new_cols = find_new_columns(snap["labels"], new_labels, col_map)
                trial = {**col_map, **new_cols}
                result = _read_check(trial, "기존")
                if result[4]:
                    raise ValueError("계산식 검증 실패: " + " / ".join(result[4]))
                col_map = trial
                if new_cols:
                    method = f"기존 매핑 + 새 열 {len(new_cols)}개"
            except Exception as e:
                heal, result, new_cols, col_map = str(e), None, {}, None
                logger.warning("실적 기존 열 매핑으로 못 읽음 — 자동 정렬로 복구 시도: %s", e)
        if not col_map:
            # 기준 — ① 같은 파일 안 이미 아는 같은 종류 시트 중 가장 최근(대상보다 이전) ② 직전 파일의 시트
            # ③ 마지막으로 잘 읽힌 시트의 머리글 스냅샷(data/perf_ref_labels.json — 직전 파일을 치워도 남음)
            ref_map = ref_labels = None
            ref_desc = ""
            known = []
            for name in sheets:
                if name == sheet or not performance.perf_col_map(name, path):
                    continue
                if view == "plan27":
                    if performance.is_plan_sheet(name):
                        known.append(((int(performance._PLAN_SHEET_RE.match(str(name)).group(1)), 0, False), name))
                else:
                    m = performance._PERF_SHEET_RE.match(str(name).strip())
                    if m:
                        known.append(((int(m.group(1)), int(m.group(2)), m.group(3) == "집계"), name))
            if known:
                ref_name = max(known)[1]
                ref_map = performance.perf_col_map(ref_name, path)
                ref_labels = header_labels(path, ref_name)
                ref_desc = ref_name
            elif prev_good and prev_good.get("file") and prev_good["file"] != path and os.path.exists(prev_good["file"]) and \
                    performance.perf_col_map(prev_good.get("sheet", ""), prev_good["file"]):
                # (prev_good 파일이 지금 파일과 같은 경로면 건너뜀 — 같은 파일을 고쳐 다시 저장한 경우 그 머리글은 이미 새 내용이라 기준이 못 됨)
                ref_map = performance.perf_col_map(prev_good["sheet"], prev_good["file"])
                ref_labels = header_labels(prev_good["file"], prev_good["sheet"])
                ref_desc = f"{prev_good['sheet']} · {os.path.basename(prev_good['file'])}"
            else:
                snap = _load_ref_snapshot(view)
                if snap:
                    ref_map, ref_labels = snap["map"], snap["labels"]
                    ref_desc = f"{snap['sheet']} · 저장된 머리글"
            if not ref_map:
                ctx["no_ref"] = True
                raise _fail(f"'{sheet}' 시트의 열을 맞출 기준 시트가 없습니다(아는 같은 종류 시트 없음)")
            if new_labels is None:
                new_labels = header_labels(path, sheet)
            ctx.update(ref_desc=ref_desc, ref_labels=ref_labels, ref_map=ref_map, new_labels=new_labels)
            col_map, changes, missing = align_map(ref_labels, ref_map, new_labels)
            method = f"자동 정렬{'(복구)' if heal else ''}(기준: {ref_desc})"
            st["changes"] = ([f"기존 열 매핑으로는 읽지 못해 머리글 대조로 다시 맞춤: {heal}"] if heal else []) + changes
            if missing:
                found = ai_fill_missing(missing, ref_labels, ref_map, new_labels, col_map)
                if found:
                    col_map.update(found)
                    method += " + H-chat 보완"
                    st["changes"].append("H-chat이 맞춘 열: " + ", ".join(f"{f} → {_col(j)}열" for j, f in found.items()))
                still = [f for f in missing if f not in col_map.values()]
                if still:
                    st["changes"].append("끝내 못 찾은 열(빈 칸으로 둠): " + ", ".join(still))
            lack = [f for f in REQUIRED_FIELDS if f not in col_map.values()]
            ctx["col_map"] = dict(col_map)
            if lack:
                ctx["lack"] = lack
                raise _fail("필수 열을 못 찾음: " + ", ".join(lack))
            if view == "actual":
                new_cols = find_new_columns(ref_labels, new_labels, col_map)
                col_map.update(new_cols)
            result = _read_check(col_map, "자동 정렬")
            if result[4]:
                raise _fail("계산식 검증 실패: " + " / ".join(result[4]))
        st["method"] = method
        if new_cols:
            names = [extra_label(f) for f in new_cols.values()]
            st["new_columns"] = names
            st["changes"] = list(st.get("changes") or []) + [
                f"새 열 {len(names)}개를 '추가 열'로 표에 자동 추가(코드 수정 없이 값 그대로 표시): " + ", ".join(repr(x) for x in names)]

        df, year, month, st["checks"], failed = result
        st["totals"] = _totals(df, view)
        st["base"] = {"year": year, "month": month} if view == "actual" else {"year": year}
        if failed:   # (위에서 이미 걸러지지만 방어)
            raise ValueError("계산식 검증 실패: " + " / ".join(failed))

        if orig_map is None or col_map != orig_map:
            # 이 파일 전용(파일명|시트)으로 항상 학습 — 같은 시트 이름의 다른 버전 파일이 이 맵에 덮이지 않게. 시트 이름만으로 아는 맵이 없던 새 시트는 예전처럼 시트 이름으로도 학습
            _save_learned_map(f"{os.path.basename(path)}|{sheet}", col_map)
            if not had_sheet_map:
                _save_learned_map(sheet, col_map)
        # 검증을 통과한 시트의 머리글·열 맵을 다음 새 파일의 기준으로 저장 — 이 파일을 data/에서 치워도 자동 정렬이 계속됨
        try:
            _save_ref_snapshot(view, sheet, new_labels if new_labels is not None else header_labels(path, sheet), col_map)
        except Exception:
            logger.warning("기준 머리글 스냅샷 저장 실패 — 다음 파일은 직전 파일이 있어야 자동 정렬됨", exc_info=True)
        st["ok"] = True
        st["summary"] = ai_summary(sheet, method, st["changes"], st["checks"], st["totals"]) if method.startswith("자동 정렬") else ""
        write_status(st, view)
        logger.info("실적 새 파일 준비 완료(%s): %s / %s (%s)", view, st["file"], sheet, method)
        return df, sheet, year, month, st
    except Exception as e:
        st["error"] = str(e)
        st["failed_mtime"] = os.path.getmtime(path) if os.path.exists(path) else None
        try:   # 진단 정보는 덤 — 만들다 실패해도 원래 오류 기록을 막지 않음
            if ctx.get("checks") and not st["checks"]:
                st["checks"] = ctx["checks"]   # 검증이 실패한 항목별 일치율을 화면에 보이게(예전엔 버려졌음)
            st["changes"] = list(st.get("changes") or []) + failure_notes(ctx, st, view)
        except Exception:
            logger.warning("실패 진단 정보 만들기 실패", exc_info=True)
        prev = read_status(view)
        for k in ("good", "serving", "serving_sheet"):   # 직전에 잘 되던 파일 정보는 유지
            if k in prev:
                st[k] = prev[k]
        write_status(st, view)
        logger.error("실적 새 파일 준비 실패(%s, %s): %s", view, st["file"], e)
        raise ValueError(str(e)) from e
