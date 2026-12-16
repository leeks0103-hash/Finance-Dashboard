"""프로젝트 상세(실적 탭) 엑셀 다운로드 — 화면 표와 같은 행·같은 기본 컬럼, 1뎁스만(2026-10-14).

배지는 숫자 옆 글자로 — 표시 형식(number_format)에 붙여서 값은 숫자 그대로(합계·정렬 가능), 칸 색·글자색도 화면과 같은 뜻.
  빨강 "상이" = 재무 이력(완료 보고)과 매출/직접원가 1,000원 이상 다름 / 파랑 "착수↑" = 직접원가 ≥ 착수 보고 직접원가
  칸 메모(마우스 올림)에 화면 툴팁과 같은 금액 상세, 맨 끝 "확인 사항" 열에도 글자로.
  (재무 이력 2뎁스를 행 그룹으로 넣었다가 억지스러워 뺌 — 2026-10-14)
금액은 원 단위 정수(실적 데이터는 천원 → ×1000).
"""
from __future__ import annotations

import io
import json
import re
from datetime import datetime

import pandas as pd
from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from shared import nonblank, strip_part_prefix

# 현대 9색 파생 — 화면과 같은 의미색
_NAVY    = "002C5F"
_RED     = "C42A0E"
_RED_BG  = "FBE3DD"
_BLUE    = "006E8A"
_BLUE_BG = "DCEFF5"
_HEAD_BG = "E4DCD3"   # Hyundai Sand
_EMPH_BG = "FFF7DC"   # 경상손익·손익률 강조(화면 --emphasis-col-bg)
_MUTED   = "8A8580"

_THIN = Side(style="thin", color="D9D2CA")
_BORDER = Border(left=_THIN, right=_THIN, top=_THIN, bottom=_THIN)
NPS_NONE = "미실시"   # 완료 줄인데 NPS 값 없음 — 화면(columns.tsx NPS_NONE)과 같은 표기
_WON = "#,##0"
_PCT = '0.0"%"'

# (헤더, 필드, 종류, 폭) — 화면 프로젝트 상세 기본 컬럼 순서. 종류: txt / won(천원→원) / pct / num / score(소수 그대로 — 60.9가 61로 안 잘리게 General)
_MAIN_COLS = [
    ("NO.",               "_no",              "num", 6),    # 엑셀 줄 순서대로 1부터(정렬·필터와 무관하게 연속)
    ("프로젝트코드",       "project_code",     "txt", 20),
    ("진행",              "progress",         "txt", 8),
    ("프로젝트명",         "project_name",     "txt", 44),
    ("팀",                "team",             "txt", 22),
    ("파트",              "part",             "txt", 14),
    ("담당자",             "manager",          "txt", 9),
    ("사업계획 매출",      "plan_initial",     "won", 15),
    ("사업계획 원가",      "plan_cost",        "won", 15),
    ("당월 추정 매출",     "jun_check_total",  "won", 19),   # 배지 글자 자리만큼 넓게
    ("당월 추정 직접원가", "est_cost",         "won", 24),
    ("매출 이익",          "est_gross",        "won", 15),
    ("인건비",             "cost_labor",       "won", 13),
    ("공통원가",           "cost_overhead",    "won", 13),
    ("관리비",             "cost_mgmt",        "won", 13),
    ("경상손익",           "operating_profit", "won", 15),
    ("손익률",             "profit_rate",      "pct", 9),
    ("NPS",               "kpi_nps",          "score", 9),   # KPI 취합 '26년 실적(프로젝트)' NPS — 프로젝트코드로 매칭(2026-12-15)
    ("재무 보고단계",      "_fin_stages",      "txt", 24),   # 재무 이력(PPT 추출)에 어떤 보고단계가 있는지 — 2뎁스를 펼치지 않고 보게(2026-12-15 요청)
    ("확인 사항",          "_check",           "txt", 30),
]
_EMPH_FIELDS = {"operating_profit", "profit_rate"}


# openpyxl 기본 목록(ILLEGAL_CHARACTERS_RE: 탭·줄바꿈 빼고 0x00~0x1F 제어문자)에 XML이 못 담는 U+FFFE·U+FFFF와
# 짝 없는 서로게이트도 더함 — 기본 목록만으론 U+FFFE에서 저장 단계 ValueError로 500이 남(2026-11-04)
_ILLEGAL_XML_RE = re.compile(ILLEGAL_CHARACTERS_RE.pattern + "|[￾￿\ud800-\udfff]")
# 엑셀 셀 한 칸 글자 수 한도(32,767) — 넘으면 엑셀이 파일을 못 엶
_MAX_CELL_CHARS = 32000


def _clean_text(v) -> str:
    """엑셀 셀에 쓸 글자 — 엑셀이 못 담는 제어문자를 지우고 길이를 제한.
    검색어·열 필터 글자·프로젝트명 등 사용자/원본이 준 글자는 전부 이걸 거쳐야 함 —
    안 그러면 검색어에 제어문자(%01 등)가 든 요청이 500(2026-11-04)"""
    return _ILLEGAL_XML_RE.sub("", str(v))[:_MAX_CELL_CHARS]


def _num(v):
    if v is None or (isinstance(v, float) and pd.isna(v)):
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _won_text(v) -> str:
    return "-" if v is None else f"{round(v):,}원"


def _diff_text(a, b) -> str:
    if a is None or b is None:
        return ""
    d = round(a - b)
    return f"· 차이: {'+' if d > 0 else ''}{d:,}원"


def _won(row, field):
    n = _num(row.get(field))
    return None if n is None else n * 1000


def _badges(row) -> dict[str, list[tuple[str, str, str]]]:
    """필드 → [(tone, label, 설명)] — 화면 PerformanceTable/columns.finBadges와 같은 규칙"""
    out: dict[str, list[tuple[str, str, str]]] = {}
    mismatch = row.get("fin_mismatch") or []
    for field, name in (("jun_check_total", "매출"), ("est_cost", "원가")):
        if field in mismatch:
            perf, fin = _won(row, field), _won(row, f"fin_{field}")
            out.setdefault(field, []).append(("danger", "상이", "\n".join(filter(None, [
                f"⚠ 재무 이력(완료 보고)과 {name} 금액 상이",
                f"· 실적현황: {_won_text(perf)}", f"· 재무 이력: {_won_text(fin)}", _diff_text(perf, fin)]))))
    over = row.get("fin_cost_over_start")
    if over is not None and not (isinstance(over, float) and pd.isna(over)) and bool(over):
        perf, st = _won(row, "est_cost"), _won(row, "fin_start_est_cost")
        out.setdefault("est_cost", []).append(("info", "착수↑", "\n".join(filter(None, [
            "착수 보고 직접원가보다 크거나 같음",
            f"· 실적현황: {_won_text(perf)}", f"· 재무 이력(착수): {_won_text(st)}", _diff_text(perf, st)]))))
    return out


# 프론트 utils/projectCode.extractRealCode·countFinanceHistory와 같은 규칙 — 프로젝트코드 옆 숫자 배지(재무 이력 건수)
# 코드 바로 뒤가 끝·공백·괄호일 때만 — "E148600126040002_SW" 같은 붙여 만든 코드는 배지 없음(2026-10-15)
_REAL_CODE_RE = re.compile(r"^[A-Z]\d{6,}(?=$|[\s(（])")


def finance_code_counts(fin_df: pd.DataFrame) -> dict[str, int]:
    """/api/finance/codes와 같은 코드 → 건수"""
    if fin_df is None or fin_df.empty or "project_code" not in fin_df.columns:
        return {}
    s = fin_df["project_code"].astype(str).str.strip()
    return s[s.ne("") & s.ne("0")].value_counts().to_dict()


def finance_code_stages(fin_df: pd.DataFrame) -> dict[str, list[str]]:
    """재무 이력 코드 → 그 코드에 있는 보고단계 목록(2뎁스 행의 단계만, 순서는 보고단계 순서·중복 없음)"""
    if fin_df is None or fin_df.empty or not {"project_code", "stage"} <= set(fin_df.columns):
        return {}
    from finance import _STAGE_PRIORITY
    rank = {s: i for i, s in enumerate(_STAGE_PRIORITY)}
    out: dict[str, list[str]] = {}
    for code, stage in zip(fin_df["project_code"].astype(str).str.strip(), fin_df["stage"].astype(str).str.strip()):
        if code and code != "0" and stage and stage not in out.setdefault(code, []):
            out[code].append(stage)
    return {c: sorted(v, key=lambda s: (rank.get(s, len(rank)), s)) for c, v in out.items()}


def _finance_stages(code, stages: dict[str, list[str]], cache: dict[str, str]) -> str:
    """화면 2뎁스와 같은 코드 매칭(_finance_count) — 앞쪽 정식 코드 정확히 일치, 없으면 부분일치(여러 코드면 합쳐 중복 없이). '착수 · 중간 · 완료' 꼴, 없으면 빈 글자"""
    m = _REAL_CODE_RE.match(str(code or "").strip())
    if not m:
        return ""
    term = m.group(0)
    if term not in cache:
        found = list(stages.get(term, []))
        if not found:
            low = term.lower()
            for k, v in stages.items():
                if low in str(k).lower():
                    found += [s for s in v if s not in found]
        from finance import _STAGE_PRIORITY
        rank = {s: i for i, s in enumerate(_STAGE_PRIORITY)}
        cache[term] = " · ".join(sorted(found, key=lambda s: (rank.get(s, len(rank)), s)))
    return cache[term]


# 두 번째 시트 '재무 이력'(2026-12-15 요청) — 화면 2뎁스(프로젝트코드를 더블클릭하면 펼쳐지는 재무 이력)를 1뎁스 표와 따로 한 행씩.
# 한 시트에 섞으면 열 뜻이 달라 자동 필터·정렬이 어색해서 별도 시트로, NO.·프로젝트코드로 1뎁스와 이어짐. (헤더, 필드, 종류, 폭) — 금액은 원 단위
_FIN_COLS = [
    ("NO.",         "_no",             "num", 6),     # 1뎁스 시트의 NO.
    ("프로젝트코드", "_code",           "txt", 20),
    ("프로젝트명",   "_name",           "txt", 40),    # 1뎁스(실적현황) 프로젝트명
    ("보고단계",     "stage",           "txt", 10),
    ("연도",         "year",            "txt", 8),
    ("파트",         "part",            "txt", 14),
    ("매출",         "revenue",         "money", 15),
    ("지출",         "expenditure",     "money", 15),
    ("직접원가",     "direct_cost",     "money", 15),
    ("인건비",       "labor_cost",      "money", 15),
    ("공통원가",     "overhead",        "money", 15),
    ("경상이익",     "operating_profit", "money", 15),
    ("이익율",       "profit_rate",     "pct", 9),
    ("비고",         "note",            "txt", 30),
    ("원본 파일명",  "filename",        "txt", 60),
    ("처리일",       "processed_at",    "txt", 12),
    ("반영일",       "reflected_at",    "txt", 12),
]
# 완료 보고 PPT는 매출·직접원가만 채움 — 나머지 0은 '값 없음'(화면 회색)이라 완료 단계에선 빈 칸으로(CLAUDE.md 재무 규칙)
_FIN_DONE_EMPTY_ZERO = ("expenditure", "labor_cost", "overhead", "operating_profit", "profit_rate")


def _finance_rows_for(code, groups: dict, cache: dict) -> "pd.DataFrame | None":
    """화면 2뎁스와 같은 코드 매칭 — 정식 코드 정확 일치, 없으면 부분일치(여러 코드면 이어 붙임). 없으면 None"""
    m = _REAL_CODE_RE.match(str(code or "").strip())
    if not m:
        return None
    term = m.group(0)
    if term not in cache:
        hit = groups.get(term)
        if hit is None:
            low = term.lower()
            parts = [g for k, g in groups.items() if low in str(k).lower()]
            hit = pd.concat(parts) if parts else None
        cache[term] = hit
    return cache[term]


def _add_finance_sheet(wb, entries: "list[tuple[int, str, str]]", fin_df: pd.DataFrame) -> int:
    """'재무 이력' 시트를 만들고 쓴 행 수를 돌려줌. entries = 1뎁스 순서대로 (NO., 프로젝트코드, 프로젝트명). 같은 코드는 처음 한 번만"""
    ws = wb.create_sheet("재무 이력")
    for ci, (title, _, _, width) in enumerate(_FIN_COLS, 1):
        c = ws.cell(1, ci, title)
        c.font = Font(bold=True, color=_NAVY)
        c.fill = PatternFill("solid", fgColor=_HEAD_BG)
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = _BORDER
        ws.column_dimensions[get_column_letter(ci)].width = width
    ws.row_dimensions[1].height = 22
    ws.freeze_panes = ws.cell(2, 3)
    if fin_df is None or fin_df.empty or "project_code" not in fin_df.columns:
        return 0
    groups = {k: g for k, g in fin_df.assign(_k=fin_df["project_code"].astype(str).str.strip()).groupby("_k", sort=False)}
    cache: dict = {}
    seen: set[str] = set()
    r = 1
    for no, code, name in entries:
        m = _REAL_CODE_RE.match(str(code or "").strip())
        if not m or m.group(0) in seen:
            continue
        seen.add(m.group(0))
        hit = _finance_rows_for(code, groups, cache)
        if hit is None:
            continue
        for _, f in hit.iterrows():
            r += 1
            rec = f.to_dict()
            rec.update({"_no": no, "_code": m.group(0), "_name": name})
            done = str(rec.get("stage") or "").strip() == "완료"
            for ci, (_, field, kind, _) in enumerate(_FIN_COLS, 1):
                c = ws.cell(r, ci)
                v = rec.get(field)
                if kind == "money":
                    n = _num(v)
                    c.value = None if n is None or (done and field in _FIN_DONE_EMPTY_ZERO and n == 0) else n
                    c.number_format = _WON
                    c.alignment = Alignment(horizontal="right", vertical="center")
                elif kind == "pct":
                    n = _num(v)
                    c.value = None if n is None or (done and n == 0) else n
                    c.number_format = _PCT
                    c.alignment = Alignment(horizontal="right", vertical="center")
                elif kind == "num":
                    c.value = v
                    c.alignment = Alignment(horizontal="center", vertical="center")
                else:
                    _write_value(c, "txt", v)
                c.border = _BORDER
    if r > 1:
        ws.auto_filter.ref = f"A1:{get_column_letter(len(_FIN_COLS))}{r}"
    return r - 1


def _finance_count(code, counts: dict[str, int], cache: dict[str, int]) -> int:
    """앞쪽 정식 코드만 잘라 정확히 일치 → 없으면 부분일치 합. placeholder 코드는 0"""
    m = _REAL_CODE_RE.match(str(code or "").strip())
    if not m:
        return 0
    term = m.group(0)
    if term not in cache:
        n = counts.get(term, 0)
        if not n:
            low = term.lower()
            n = sum(c for k, c in counts.items() if low in str(k).lower())
        cache[term] = n
    return cache[term]


def _write_value(cell, kind: str, v):
    if kind == "raw":   # 추가 열(extra__) — 숫자는 숫자로, 나머지는 글자로 그대로
        if isinstance(v, (int, float)) and not isinstance(v, bool) and not pd.isna(v):
            cell.value = v
            cell.number_format = "General"
            cell.alignment = Alignment(horizontal="right", vertical="center")
            return
        kind = "text"
    if kind in ("won", "pct", "num", "score"):
        n = _num(v)
        cell.value = None if n is None else (round(n * 1000) if kind == "won" else n)
        if n is None and kind == "score":
            cell.value = NPS_NONE   # NPS 값 없음은 화면과 같은 표기 — 완료가 아닌 줄의 '-'는 호출부에서 덮어씀
        cell.number_format = _WON if kind == "won" else _PCT if kind == "pct" else "General" if kind == "score" else "0"
        cell.alignment = Alignment(horizontal="right", vertical="center")
    else:
        cell.value = "" if v is None or (isinstance(v, float) and pd.isna(v)) else _clean_text(v)
        if isinstance(cell.value, str) and cell.value.startswith("="):
            cell.data_type = "s"   # "=..."로 시작하는 프로젝트명이 수식으로 해석되지 않게 글자로 고정
        cell.alignment = Alignment(vertical="center")


def build_project_detail_xlsx(rows: pd.DataFrame, condition: str, fin_counts: dict[str, int] | None = None,
                              fin_stages: dict[str, list[str]] | None = None,
                              fin_df: "pd.DataFrame | None" = None) -> bytes:
    """fin_counts: 재무 이력 코드 → 건수(finance_code_counts) — 있으면 프로젝트코드 뒤에 " [N]"(화면 숫자 배지)
    fin_stages: 재무 이력 코드 → 보고단계 목록(finance_code_stages) — '재무 보고단계' 열("착수 · 중간 · 완료")
    fin_df: 재무 이력 원본(finance.get_df()) — 있으면 두 번째 시트 '재무 이력'(2뎁스 행 전부, 2026-12-15)"""
    wb = Workbook()
    ws = wb.active
    ws.title = "프로젝트 상세"

    # ── 머리말 3줄: 제목 · 조건 · 배지 범례 ──
    ws["A1"] = "프로젝트 상세"
    ws["A1"].font = Font(size=14, bold=True, color=_NAVY)
    ws["A2"] = _clean_text(condition)
    ws["A2"].font = Font(size=9, color=_MUTED)
    ws["A3"] = "상이"
    ws["A3"].font = Font(bold=True, color=_RED)
    ws["A3"].fill = PatternFill("solid", fgColor=_RED_BG)
    ws["B3"] = "재무 이력(완료 보고)과 매출·직접원가가 1,000원 이상 다름"
    ws["E3"] = "착수↑"
    ws["E3"].font = Font(bold=True, color=_BLUE)
    ws["E3"].fill = PatternFill("solid", fgColor=_BLUE_BG)
    ws["F3"] = "당월 추정 직접원가 ≥ 재무 이력 착수 보고 직접원가"
    ws["J3"] = "배지 칸에 마우스를 올리면 금액 상세 · 프로젝트코드 뒤 [N] = 재무 보고서 건수"
    for c in ("B3", "F3", "J3"):
        ws[c].font = Font(size=9, color=_MUTED)

    # 새로 생긴 열(코드 수정 없이 자동 추가된 extra__ 열, 2026-12-16) — 기본 열 뒤에 글자·숫자 그대로
    from perf_autoupdate import is_extra, extra_label
    cols = list(_MAIN_COLS) + [(extra_label(c), c, "raw", 16) for c in rows.columns if is_extra(c)]

    head_row = 5
    for ci, (title, _, _, width) in enumerate(cols, 1):
        c = ws.cell(head_row, ci, title)
        c.font = Font(bold=True, color=_NAVY)
        c.fill = PatternFill("solid", fgColor=_HEAD_BG)
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = _BORDER
        ws.column_dimensions[get_column_letter(ci)].width = width
    ws.row_dimensions[head_row].height = 22
    ws.freeze_panes = ws.cell(head_row + 1, 3)

    col_of = {field: ci for ci, (_, field, _, _) in enumerate(cols, 1)}
    count_cache: dict[str, int] = {}
    stage_cache: dict[str, str] = {}
    fin_entries: list[tuple[int, str, str]] = []
    r = head_row
    for _, row in rows.iterrows():
        r += 1
        rec = row.to_dict()
        rec["_no"] = r - head_row
        rec["part"] = strip_part_prefix(str(rec.get("part") or ""))
        fin_entries.append((rec["_no"], str(rec.get("project_code") or ""), str(rec.get("project_name") or "")))
        rec["_fin_stages"] = _finance_stages(rec.get("project_code"), fin_stages or {}, stage_cache)
        n_fin = _finance_count(rec.get("project_code"), fin_counts or {}, count_cache)
        if n_fin:
            rec["project_code"] = f"{rec.get('project_code')} [{n_fin}]"
        badges = _badges(rec)
        rec["_check"] = " · ".join(
            f"{label}({'매출' if f == 'jun_check_total' else '직접원가'})"
            for f, items in badges.items() for _, label, _ in items)

        for ci, (_, field, kind, _) in enumerate(cols, 1):
            c = ws.cell(r, ci)
            _write_value(c, kind, rec.get(field))
            if field == "kpi_nps" and str(rec.get("kpi_nps_stage") or "").strip() != "완료":
                c.value = "-"   # KPI 취합에 완료 보고가 없으면 NPS 대상이 아님 — 화면과 같이 하이픈
            c.border = _BORDER
            if field in _EMPH_FIELDS:
                c.fill = PatternFill("solid", fgColor=_EMPH_BG)

        # 배지 — 숫자 뒤에 배지 글자(표시 형식), 칸 색·글자색, 메모
        for field, items in badges.items():
            c = ws.cell(r, col_of[field])
            danger = any(t == "danger" for t, _, _ in items)
            labels = " ".join(f"[{label}]" for _, label, _ in items)
            c.number_format = f'{_WON}" {labels}"'
            c.fill = PatternFill("solid", fgColor=_RED_BG if danger else _BLUE_BG)
            c.font = Font(bold=True, color=_RED if danger else _BLUE)
            note = "\n\n".join(t for _, _, t in items)
            c.comment = Comment(note, "대시보드", width=280, height=40 + 16 * note.count("\n"))
        if rec["_check"]:
            danger = any(t == "danger" for items in badges.values() for t, _, _ in items)
            ws.cell(r, col_of["_check"]).font = Font(bold=True, color=_RED if danger else _BLUE)

    # 머리글 자동 필터(엑셀에서 열별로 거를 수 있게)
    if r > head_row:
        ws.auto_filter.ref = f"A{head_row}:{get_column_letter(len(cols))}{r}"

    if fin_df is not None:
        _add_finance_sheet(wb, fin_entries, fin_df)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def condition_text(args, base: dict | None) -> str:
    parts = nonblank(args.getlist("part"))   # 빈 값(`?part=`)은 필터 없음 — performance.apply_perf_filters와 같은 기준
    bits = [f"다운로드 {datetime.now():%Y-%m-%d %H:%M}"]
    if base:
        bits.append(f"기준 {base.get('year')}년 {base.get('month')}월 시트")
    bits.append(f"팀 {args.get('team') or '전체'}")
    bits.append(f"파트 {', '.join(strip_part_prefix(p) for p in parts) if parts else '전체'}")
    if args.get("progress"):
        bits.append(f"진행 {args.get('progress')}")
    if args.get("search"):
        bits.append(f"검색 \"{args.get('search')}\"")
    bits += _describe_cf(args.get("cf", ""))
    return " · ".join(bits)


def _describe_cf(raw: str) -> list[str]:
    """열 필터 → "매출 이익 ≥ 2.1억" 같은 글자(화면 칩과 같은 모양).
    performance.apply_column_filters와 같은 기준으로 타입이 틀린 항목은 건너뜀(2026-11-04)"""
    try:
        specs = json.loads(raw) if raw else []
    except (ValueError, RecursionError):
        return []
    titles = {field: title for title, field, _, _ in _MAIN_COLS}
    out = []
    for f in specs if isinstance(specs, list) else []:
        if not isinstance(f, dict) or not isinstance(f.get("id"), str):
            continue
        t = titles.get(f["id"], f["id"])
        if f.get("type") == "text" and isinstance(f.get("q"), str) and f["q"]:
            out.append(f"{t}: \"{f['q']}\"")
        elif f.get("type") == "select" and isinstance(f.get("values"), list) and f["values"]:
            out.append(f"{t}: {', '.join(map(str, f['values']))}")
        elif f.get("type") == "number":
            unit = f.get("unit")   # 문자열이 아닌 값(리스트 등)은 dict 키로 못 쓰니 먼저 거름
            u = {"eok": "억", "score": "점"}.get(unit, "%") if isinstance(unit, str) else "%"
            lo, hi = f.get("min"), f.get("max")
            if lo is not None and hi is not None:
                out.append(f"{t}: {lo}~{hi}{u}")
            elif lo is not None:
                out.append(f"{t} ≥ {lo}{u}")
            elif hi is not None:
                out.append(f"{t} ≤ {hi}{u}")
            # 체크박스(상이만 보기·착수↑만 보기, 2026-11-16) — 범위와 별개로 한 칸 더
            if isinstance(f.get("flags"), list):
                from performance import CF_FLAG_LABELS   # 늦게 가져옴 — performance가 이 모듈을 라우트 안에서 가져오므로 순환 방지
                labels = [lbl for key, lbl in CF_FLAG_LABELS.items() if key in f["flags"]]
                if labels:
                    out.append(f"{t}: {', '.join(labels)}")
    return out
