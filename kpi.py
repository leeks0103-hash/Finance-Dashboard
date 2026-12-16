import logging
import os
import re
import threading
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd
from dotenv import load_dotenv
from flask import Blueprint, jsonify, request
from shared import new_excel_app, safe_mtime, find_source_path, open_source_file, current_opener, sort_frame, nonblank, parse_page_args
from auth import is_admin, current_admin
import paths

load_dotenv()

logger = logging.getLogger(__name__)

kpi_bp = Blueprint("kpi", __name__)

_BASE_DIR = os.path.dirname(os.path.abspath(__file__))
_DATA_DIR  = os.path.join(_BASE_DIR, "data")

# 경로는 paths.py 한 곳에서 관리 (.env: KPI_EXCEL_PATH)
KPI_EXCEL_PATH = paths.KPI_EXCEL_PATH

# 26년 목표(사업계획) — 담당자 지정 고정값. 엑셀 'kpi 집계' D열에도 값이 있지만 PPT 원본
# 오입력이 섞여 있어(적절성 칸에 인원수가 들어간 사례 등) 이 값을 그대로 노출한다.
# 순서는 'kpi 집계' 시트 행 순서(2~9행) = api_kpi_summary result 순서와 동일.
#   NPS / 전략기술 건수 / 전략기술 적절성 / 특화체계 건수 / AI 고객사 건수 / AI 적절성 / 신사업 매출액 / 신사업 신규기존
_PLAN_TARGETS = ["62", "15", "4.0", "12", "10", "4.0", "60.3", "10"]

_kpi_cache_lock   = threading.Lock()
_kpi_cached_mtime = None
_kpi_raw_df: pd.DataFrame = pd.DataFrame()   # 취합 전체 (테이블 표시용)
_kpi_dedup_df: pd.DataFrame = pd.DataFrame() # 프로젝트별 최우선 단계 1건 — RISE-MEGA는 3행 그대로(드릴다운 표시용)
_kpi_calc_df: pd.DataFrame = pd.DataFrame()  # _kpi_dedup_df + RISE-MEGA 3행을 1행으로 계산 병합(집계값 계산용)
_kpi_agg_df: pd.DataFrame = pd.DataFrame()
_kpi_last_loaded  = None


def _safe_num(v) -> float:
    try:
        f = float(v)
        return f if np.isfinite(f) else 0.0
    except Exception:
        return 0.0


def _read_sheet_via_com(wb_com, sheet_name: str) -> pd.DataFrame:
    """열려있는 COM Workbook에서 시트 하나를 DataFrame으로 읽는다."""
    ws = None
    for i in range(1, wb_com.Sheets.Count + 1):
        if wb_com.Sheets(i).Name == sheet_name:
            ws = wb_com.Sheets(i)
            break
    if ws is None:
        logger.warning("시트 없음: %s", sheet_name)
        return pd.DataFrame()

    values = ws.UsedRange.Value2
    if not values:
        return pd.DataFrame()
    if not isinstance(values[0], tuple):
        values = [values]

    headers = [str(v) if v is not None else "" for v in values[0]]
    rows    = [list(r) for r in values[1:]]
    return pd.DataFrame(rows, columns=headers)


def _load_kpi_via_com() -> tuple[pd.DataFrame, pd.DataFrame]:
    """AIP 암호화 파일을 COM으로 직접 읽어 (취합_df, 집계_df) 반환."""
    try:
        import pythoncom
        import win32com.client
    except ImportError:
        logger.error("win32com 없음 — pip install pywin32 필요")
        return pd.DataFrame(), pd.DataFrame()

    xl_app = None
    wb_com = None
    try:
        pythoncom.CoInitialize()
        xl_app = new_excel_app()   # 깨진 gen_py 캐시 자가 복구 후 DispatchEx — shared.new_excel_app 참고
        xl_app.Visible = False
        xl_app.DisplayAlerts = False
        wb_com = xl_app.Workbooks.Open(
            os.path.abspath(KPI_EXCEL_PATH),
            UpdateLinks=False,
            ReadOnly=True,
            IgnoreReadOnlyRecommended=True,
        )
        raw_df = _read_sheet_via_com(wb_com, "취합")
        agg_df = _read_sheet_via_com(wb_com, "kpi 집계")
        logger.info("KPI COM 읽기 완료 — 취합 %d행, 집계 %d행", len(raw_df), len(agg_df))
        return raw_df, agg_df
    except Exception as e:
        logger.error("_load_kpi_via_com 실패: %s", e)
        return pd.DataFrame(), pd.DataFrame()
    finally:
        try:
            if wb_com is not None:
                wb_com.Close(False)
        except Exception:
            pass
        try:
            if xl_app is not None:
                xl_app.Quit()
        except Exception:
            pass
        try:
            pythoncom.CoUninitialize()
        except Exception:
            pass


# 예외 하드코딩 — "(정부 교육부) 25년 영남대학교 RISE-MEGA_신사업_완료.pptx"가 청탁 업체 3곳
# 때문에 프로젝트코드 3개(E145600125110002/E146600425120002/E146600425120003)로 쪼개져
# 있는데, 실제로는 같은 프로젝트 1건 — 2026-09-14 사용자 확인. KPI에서만 예외 적용(재무는 그대로).
# 2026-10-01: 화면(드릴다운)에선 다시 3행으로 나눠 보여주고, 3행이 같은 값(목표 1.5, NPS 등)은
# 셀 병합으로 1칸 — 계산은 예전 병합 그대로(_kpi_calc_df)라 집계·평균값은 바뀌지 않음(사용자 지정).
_RISE_MEGA_CODES = ["E145600125110002", "E146600425120002", "E146600425120003"]


def _merge_rise_mega_rows(df: pd.DataFrame, code_col: str) -> pd.DataFrame:
    """RISE-MEGA 3개 코드 행을 1행으로 병합.

    컬럼별 규칙: 3행 값이 전부 같으면(=목표처럼 프로젝트 단위 값이 중복 기재된 경우) 그대로
    1개만 남기고, 값이 다르고 전부 숫자면(=실적처럼 업체별로 쪼개져 기재된 경우) 합산.
    그 외(텍스트가 갈리는 경우)는 첫 행 값을 그대로 사용.

    집계 계산 전용(_kpi_calc_df) — 화면에 보내는 행(_kpi_dedup_df)은 병합하지 않는다.
    """
    mask = df[code_col].isin(_RISE_MEGA_CODES)
    group = df[mask]
    if len(group) != len(_RISE_MEGA_CODES):
        if len(group) > 0:
            logger.warning(
                "RISE-MEGA 병합 스킵, 기대한 %d행이 아니라 %d행 발견(재추출로 데이터가 바뀌었을 수 있음)",
                len(_RISE_MEGA_CODES), len(group),
            )
        return df

    merged = group.iloc[0].copy()
    for col in group.columns:
        if col == code_col:
            continue
        vals = group[col]
        if vals.nunique(dropna=False) <= 1:
            continue  # 3행 동일 — 그대로 둠
        nums = pd.to_numeric(vals, errors="coerce")
        if nums.notna().all():
            merged[col] = nums.sum()
        # 텍스트가 갈리는 경우는 iloc[0] 값(위에서 이미 복사됨) 유지

    return pd.concat(
        [df[~mask], merged.to_frame().T],
        ignore_index=True,
    )


def _post_process_raw(df: pd.DataFrame) -> pd.DataFrame:
    """취합 시트 공통 후처리 (프로젝트코드 정제 + fillna).

    ⚠️ RISE-MEGA 병합은 여기서 하지 않음 — "KPI 취합" 표는 원본 그대로(3행) 노출해야 함
    (2026-09-14 사용자 지정). 병합은 _build_agg_df()가 만드는 집계 전용 df에만 적용.
    """
    if df.empty:
        return df
    code_col = next((c for c in df.columns if "프로젝트코드" in str(c)), None)
    if code_col:
        df = df[
            df[code_col].notna() & (df[code_col].astype(str).str.strip() != "")
        ].reset_index(drop=True)
        df[code_col] = (
            df[code_col].astype(str).str.strip().str.replace(r"\s*\(", " (", regex=True)
        )
    return df.fillna(0)


# 보고단계 우선순위 (높을수록 우선). 미등록 단계는 -1 → 알려진 단계가 항상 이김
# 추가제안·추가중간·추가완료는 완료 뒤(하드코딩, finance.py _STAGE_PRIORITY와 같은 순서)
_STAGE_PRIORITY = {"추가완료": 9, "추가중간": 8, "추가제안": 7,
                   "완료": 6, "중간": 5, "착수": 4, "제안": 3, "사전검토": 2, "사업계획": 1, "검토": 0}

# 정식 프로젝트 코드 — 맨 앞이 "영문 1자 + 숫자 10자 이상". 뒤에 " (생성 예정)" 같은 주석이 붙어도
# 앞 토큰만 인정. 이 형식이 아니면(생성예정·미정·- ·숫자 등) 집계 대상에서 제외.
_REAL_CODE_RE = re.compile(r"^\s*([A-Za-z]\d{10,})")


def _real_code(v) -> str:
    m = _REAL_CODE_RE.match(str(v))
    return m.group(1) if m else ""


def _build_agg_df(df: pd.DataFrame) -> pd.DataFrame:
    """
    집계 전용 df를 만든다. (KPI 취합 '표'는 _kpi_raw_df 그대로 — 전체 노출)

    규칙 1 — 프로젝트 코드가 정식 형식(_REAL_CODE_RE)이 아닌 행은 취합/계산에서 제외
             (생성예정 / 미정 / "-" / 숫자만 / 빈값 등).
    규칙 2 — 같은 프로젝트(정식코드+수행연도)에 완료·중간·착수·제안이 여러 건이면
             전부 더하지 않고 가장 진행된 단계 1건만 사용 (완료>중간>착수>제안>…).
    규칙 3 — "추가제안" 단계는 집계·차트에서 완전히 제외(로우데이터에만 노출되는
             임시 보고단계, 2026-09-17 추가). 우선순위로 낮추는 게 아니라 아예 빼야
             그 프로젝트에 다른 정식 단계 행이 없을 때도 집계에 안 걸림.
    """
    if df.empty:
        return df

    code_col  = next((c for c in df.columns if "프로젝트코드" in str(c)), None)
    stage_col = next((c for c in df.columns if "보고단계"   in str(c)), None)
    year_col  = next((c for c in df.columns if "수행연도"   in str(c)), None)
    if code_col is None or stage_col is None:
        logger.warning("_build_agg_df: 프로젝트코드/보고단계 컬럼 없음 — 전체 사용")
        return df

    d = df.copy()
    d["_real"] = d[code_col].map(_real_code)

    n_all = len(d)
    d = d[d["_real"] != ""].copy()
    logger.info("KPI 집계 대상: 정식 코드 %d행 (비정식 코드 %d행 제외)", len(d), n_all - len(d))

    n_before_stage_filter = len(d)
    d = d[d[stage_col].astype(str).str.strip() != "추가제안"].copy()
    if len(d) != n_before_stage_filter:
        logger.info("KPI 집계 대상: 추가제안 %d행 제외", n_before_stage_filter - len(d))

    d["_stage_rank"] = d[stage_col].map(lambda s: _STAGE_PRIORITY.get(str(s).strip(), -1))
    subset = ["_real"] + ([year_col] if year_col else [])
    d = (
        d.sort_values("_stage_rank", ascending=False, kind="stable")
         .drop_duplicates(subset=subset, keep="first")
         .drop(columns=["_real", "_stage_rank"])
         .reset_index(drop=True)
    )
    logger.info("KPI 집계 대상: 단계 중복 제거 후 %d행", len(d))

    # RISE-MEGA 3코드 병합은 여기서 안 함 — 계산용 _kpi_calc_df에서만(load_kpi_excel)
    return d


def _calc_df_from(df: pd.DataFrame) -> pd.DataFrame:
    """집계값 계산용 df — RISE-MEGA 3행을 1행으로 병합(같은 값은 1번, 다른 숫자는 합산)."""
    code_col = next((c for c in df.columns if "프로젝트코드" in str(c)), None)
    if df.empty or code_col is None:
        return df
    return _merge_rise_mega_rows(df, code_col).reset_index(drop=True)


def load_kpi_excel():
    """_kpi_cache_lock 보유 상태에서만 호출."""
    global _kpi_raw_df, _kpi_dedup_df, _kpi_calc_df, _kpi_agg_df, _kpi_last_loaded, _kpi_cached_mtime
    if not os.path.exists(KPI_EXCEL_PATH):
        logger.warning("KPI_EXCEL_PATH 없음 — 추출 스크립트 실행 필요: %s", KPI_EXCEL_PATH)
        _kpi_raw_df       = pd.DataFrame()
        _kpi_dedup_df     = pd.DataFrame()
        _kpi_calc_df      = pd.DataFrame()
        _kpi_agg_df       = pd.DataFrame()
        _kpi_last_loaded  = None
        _kpi_cached_mtime = None
        return

    with open(KPI_EXCEL_PATH, "rb") as _fh:
        _sig = _fh.read(8)

    if _sig[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        logger.warning("KPI_EXCEL_PATH AIP/OLE2 — COM 직접 읽기: %s", KPI_EXCEL_PATH)
        raw_df, agg_df = _load_kpi_via_com()
        if raw_df.empty and agg_df.empty:
            logger.error("KPI COM 읽기 실패")
            _kpi_raw_df   = pd.DataFrame()
            _kpi_dedup_df = pd.DataFrame()
            _kpi_calc_df  = pd.DataFrame()
            _kpi_agg_df   = pd.DataFrame()
            return
        _kpi_raw_df   = _post_process_raw(raw_df)
        _kpi_dedup_df = _build_agg_df(_kpi_raw_df)
        _kpi_agg_df   = agg_df
    else:
        wb = pd.ExcelFile(KPI_EXCEL_PATH, engine="openpyxl")
        sheet_names = wb.sheet_names
        _kpi_raw_df   = _post_process_raw(wb.parse("취합", header=0)) if "취합" in sheet_names else pd.DataFrame()
        _kpi_dedup_df = _build_agg_df(_kpi_raw_df)
        _kpi_agg_df   = wb.parse("kpi 집계", header=0) if "kpi 집계" in sheet_names else pd.DataFrame()

    _kpi_calc_df = _calc_df_from(_kpi_dedup_df)
    logger.info("KPI 취합 %d행 / 집계(중복제거) %d행 / kpi집계 %d행 로드 완료",
                len(_kpi_raw_df), len(_kpi_dedup_df), len(_kpi_agg_df))
    _kpi_last_loaded  = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    _kpi_cached_mtime = safe_mtime(KPI_EXCEL_PATH)


def get_kpi_df() -> pd.DataFrame:
    """파일 mtime이 바뀌면 자동으로 다시 읽는다."""
    global _kpi_raw_df, _kpi_cached_mtime
    current_mtime = safe_mtime(KPI_EXCEL_PATH)
    if not _kpi_raw_df.empty and current_mtime == _kpi_cached_mtime:
        return _kpi_raw_df
    with _kpi_cache_lock:
        current_mtime = safe_mtime(KPI_EXCEL_PATH)
        if _kpi_raw_df.empty or current_mtime != _kpi_cached_mtime:
            try:
                load_kpi_excel()
            except Exception as e:
                logger.error("load_kpi_excel() 실패: %s", e)
                _kpi_cached_mtime = current_mtime
    return _kpi_raw_df


_COMPLETE_STAGE = "완료"


def _is_real_value(v) -> bool:
    if v is None:
        return False
    s = str(v).strip()
    return s not in ("", "0", "0.0", "N", "n", "nan", "NaN")


def _anomaly_id(file: str, code: str, stage: str) -> str:
    return f"{file}|{code}|{stage}"


def _find_premature_actual_rows() -> list:
    """보고단계가 '완료'가 아닌데 실적(PJ실적)이 이미 채워진 행 — 조기입력 의심 (2026-09-14).

    KPI 취합 표에서 빨간 행 표시(kpiColumns.ts isPrematureActualRow)와 같은 판정 기준 —
    프론트가 이걸 다시 계산하지 않고 이 목록을 그대로 팝업/배지에 쓴다.

    **한 건 = 프로젝트(파일·코드·보고단계) 하나**(2026-11-11). 지표가 여러 개 채워져 있어도 한 건이고,
    어느 지표인지는 `metrics`에 모음(예전엔 지표마다 한 건씩 세서 한 프로젝트가 3건으로 부풀려졌음).
    """
    df = get_kpi_df()
    if df.empty:
        return []
    stage_col = next((c for c in df.columns if "보고단계" in str(c)), None)
    code_col  = next((c for c in df.columns if "프로젝트코드" in str(c)), None)
    file_col  = next((c for c in df.columns if "파일명" in str(c)), None)
    if stage_col is None:
        return []
    actual_cols = [c for c in df.columns if str(c).endswith("_PJ실적")]

    groups: dict = {}
    for _, row in df.iterrows():
        stage = str(row[stage_col]).strip()
        if not stage or stage == _COMPLETE_STAGE:
            continue
        code = str(row[code_col]).strip() if code_col else ""
        file = str(row[file_col]).strip() if file_col else ""
        for col in actual_cols:
            if not _is_real_value(row[col]):
                continue
            g = groups.setdefault(_anomaly_id(file, code, stage), {
                "id": _anomaly_id(file, code, stage), "project_code": code, "stage": stage, "file": file, "metrics": [],
            })
            g["metrics"].append({"metric": col[:-len("_PJ실적")], "value": str(row[col]).strip()})
    return list(groups.values())


# ── 조기입력 의심 "관리자 예외 처리"(2026-11-11) ─────────────────────────────────────────
# 의도한 입력(양식이 달라 완료 전에도 실적 칸이 채워지는 프로젝트 등)을 관리자가 안내 배너·빨간 행에서 뺄 수 있게.
# · 관리자만 처리·해제. 처리하면 모든 사람 화면의 건수·배너에서 빠지고, 관리자 응답(excepted)에는 남음
# · 처리할 때 그 건의 '내용'(지표 이름+값)의 서명을 같이 저장 → PPT가 고쳐져 값이 달라지면 저절로 풀려 다시 의심으로 표시
# · 이상이 사라지면 기록도 정리(그 뒤 같은 이상이 다시 생기면 새 이상). 데이터 이상("!")의 예외 처리와는 별개 파일
_ANOM_EXC_PATH = Path(__file__).parent / "data" / "kpi_anomaly_exceptions.json"
_anom_exc_lock = threading.Lock()


def _read_anomaly_exceptions() -> dict:
    import json
    try:
        data = json.loads(_ANOM_EXC_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except FileNotFoundError:
        return {}
    except Exception:
        logger.warning("KPI 조기입력 예외 처리 파일을 못 읽음 — 무시: %s", _ANOM_EXC_PATH)
        return {}


def _write_anomaly_exceptions(data: dict) -> None:
    import json
    _ANOM_EXC_PATH.parent.mkdir(exist_ok=True)
    tmp = _ANOM_EXC_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, _ANOM_EXC_PATH)


def _anomaly_signature(group: dict) -> str:
    import hashlib
    key = "\n".join(sorted(f"{m['metric']}={m['value']}" for m in group["metrics"]))
    return hashlib.sha1(key.encode("utf-8")).hexdigest()[:16]


def _split_anomalies() -> "tuple[list, list]":
    """(안내에 보일 의심 건, 관리자가 예외 처리한 건[by·at 포함]) — 서명이 달라졌거나 사라진 예외 기록은 정리"""
    groups = _find_premature_actual_rows()
    with _anom_exc_lock:
        saved = _read_anomaly_exceptions()
        if not saved:
            return groups, []
        by_id = {g["id"]: g for g in groups}
        keep, visible, excepted = {}, [], []
        for gid, exc in saved.items():
            g = by_id.get(gid)
            if g and exc.get("sig") == _anomaly_signature(g):
                keep[gid] = exc
            else:
                logger.info("[KPI 조기입력] 예외 처리 해제(값이 바뀌었거나 해소됨): %s", gid)
        for g in groups:
            exc = keep.get(g["id"])
            if exc:
                excepted.append({**g, "by": exc.get("by", ""), "at": exc.get("at", "")})
            else:
                visible.append(g)
        if keep != saved:
            _write_anomaly_exceptions(keep)
        return visible, excepted


@kpi_bp.route("/api/kpi/anomaly-exception", methods=["POST"])
def api_kpi_anomaly_exception():
    """**관리자** {ids, done} — done=true면 그 건들의 지금 조기입력 의심을 예외 처리(안내·빨간 행에서 뺌), false면 해제"""
    if not is_admin(request):
        return jsonify({"ok": False, "error": "권한이 없습니다"}), 403
    body = request.get_json(silent=True) or {}
    ids = list(dict.fromkeys(str(i).strip() for i in (body.get("ids") or []) if str(i).strip()))
    if not ids or len(ids) > 20 or any(len(i) > 400 for i in ids):
        return jsonify({"ok": False, "error": "대상이 없거나 너무 많습니다"}), 400
    done = bool(body.get("done", True))
    user = current_admin(request) or {}
    who = user.get("name") or user.get("emp_no") or ""

    with _anom_exc_lock:
        saved = _read_anomaly_exceptions()
        if done:
            by_id = {g["id"]: g for g in _find_premature_actual_rows()}
            missing = [i for i in ids if i not in by_id]
            if missing:
                return jsonify({"ok": False, "error": f"지금 의심 항목이 아닙니다: {missing[0]}"}), 400
            now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            for i in ids:
                saved[i] = {"sig": _anomaly_signature(by_id[i]), "at": now, "by": who}
        else:
            for i in ids:
                saved.pop(i, None)
        _write_anomaly_exceptions(saved)
    logger.info("[KPI 조기입력] 관리자 예외 처리 %s(%s): %s", "설정" if done else "해제", who, ", ".join(ids))
    return jsonify({"ok": True})


def _load_kpi_items_from_cache() -> list:
    if _kpi_agg_df.empty:
        return []

    cols     = list(_kpi_agg_df.columns)
    name_col = next((c for c in cols if "구분" in str(c)), None)
    if name_col is None:
        logger.warning("_load_kpi_items: '구분' 컬럼 없음. 헤더: %s", cols)
        return []

    target_col_candidates = [c for c in cols if "목표" in str(c) and "프로젝트" in str(c)]
    if not target_col_candidates:
        target_col_candidates = [c for c in cols if "목표" in str(c)]
    target_col = None
    for c in target_col_candidates:
        if _kpi_agg_df[c].notna().any():
            target_col = c
            break
    if target_col is None and target_col_candidates:
        target_col = target_col_candidates[0]

    items = []
    for _, row in _kpi_agg_df.iterrows():
        name_val = row[name_col] if name_col else None
        if name_val is None or (isinstance(name_val, float) and np.isnan(name_val)):
            continue
        name = str(name_val).strip()
        if not name:
            continue

        target_val = row[target_col] if target_col else None
        agg = "sum" if ("건수" in name or "매출액" in name) else "avg"

        if isinstance(target_val, str) and target_val.strip():
            target = target_val.strip()
        elif target_val is None or (isinstance(target_val, float) and np.isnan(target_val)):
            target = 0.0
        else:
            target = _safe_num(target_val)

        items.append({"name": name, "agg": agg, "target": target})

    return items


def _parse_new_old_count(value) -> tuple:
    s     = str(value)
    m_new = re.search(r"신규\s*:\s*(\d+)건", s)
    m_old = re.search(r"기존\s*:\s*(\d+)건", s)
    return (
        int(m_new.group(1)) if m_new else 0,
        int(m_old.group(1)) if m_old else 0,
    )


def _filter_part(df: pd.DataFrame, part: str | None) -> pd.DataFrame:
    """집계 대상 df를 특정 파트로 한정 (part=None/''이면 그대로)."""
    if not part or df.empty:
        return df
    pcol = next((c for c in df.columns if "파트명" in str(c)), None)
    if pcol is None:
        return df
    return df[df[pcol].astype(str).str.strip() == part]


def _exclude_by_file(df: pd.DataFrame, exclude_files: set[str] | None) -> pd.DataFrame:
    """특정 프로젝트(파일명 기준)를 집계에서 임시 제외 — "이 항목은 이번엔 빼고 보고 싶다"는
    사용자 요청 대응. 엑셀·NAS 원본은 전혀 안 건드리고, 요청마다 넘어온 exclude 목록으로
    df만 걸러서 집계한다(서버 재시작·새로고침하면 그대로 원복 — 상태를 어디에도 저장 안 함)."""
    if not exclude_files or df.empty:
        return df
    file_col = next((c for c in df.columns if "파일명" in str(c)), None)
    if file_col is None:
        return df
    return df[~df[file_col].astype(str).str.strip().isin(exclude_files)]


def _zero_agg(kpi_items: list) -> list:
    """집계할 행이 없을 때의 값 — 합계·평균형은 0.0, 신규/기존 건수형은 "신규:0건/기존:0건" 문자열.
    예전엔 전부 0.0이라 건수형이 문자열이 아니게 돼 api_kpi_summary가 신규/기존 두 행으로 못 나누고
    행이 1개 적게(8개, 정상 9개) 나갔고 plan_target도 한 칸씩 어긋났음(`?part=zzz` 등 0건 필터, 2026-11-04)"""
    return [
        "신규:0건/기존:0건"
        if isinstance(k.get("target", 0), str) and "신규" in str(k.get("target", "")) else 0.0
        for k in kpi_items
    ]


def _aggregate_kpi_col(kpi_items: list, col_keyword: str, part: str | None = None,
                        exclude_files: set[str] | None = None) -> list:
    df = _filter_part(_kpi_calc_df if not _kpi_calc_df.empty else _kpi_raw_df, part)
    df = _exclude_by_file(df, exclude_files)
    if df.empty:
        return _zero_agg(kpi_items)

    target_cols = [
        c for c in df.columns
        if col_keyword in re.sub(r"\s+", "", str(c))
    ]
    if not target_cols:
        logger.warning("_aggregate_kpi_col: '%s' 컬럼 없음. 헤더: %s",
                       col_keyword, list(df.columns[:10]))
        return _zero_agg(kpi_items)

    if len(target_cols) != len(kpi_items):
        logger.warning("_aggregate_kpi_col: '%s' 컬럼 수(%d) ≠ KPI 항목 수(%d)",
                       col_keyword, len(target_cols), len(kpi_items))

    result = []
    for i, kpi in enumerate(kpi_items):
        col = target_cols[i] if i < len(target_cols) else None
        if col is None:
            result.append(_zero_agg([kpi])[0])
            continue

        is_count_type = isinstance(kpi.get("target", 0), str) and "신규" in str(kpi.get("target", ""))
        if is_count_type:
            new_total = 0
            old_total = 0
            for raw_val in df[col]:
                if raw_val is None:
                    continue
                val_str = str(raw_val).strip()
                if val_str in ("N", "nan", "", "0", "0.0"):
                    continue
                if ":" in val_str:
                    # "신규:N건/기존:N건" 형식
                    m_new = re.search(r"신규\s*:\s*(\d+)건", val_str)
                    m_old = re.search(r"기존\s*:\s*(\d+)건", val_str)
                    if m_new: new_total += int(m_new.group(1))
                    if m_old: old_total += int(m_old.group(1))
                elif val_str == "신규":
                    new_total += 1
                elif val_str == "기존":
                    old_total += 1
            result.append(f"신규:{new_total}건/기존:{old_total}건")
            continue

        values = []
        for raw_val in df[col]:
            if raw_val is None:
                continue
            val_str = str(raw_val).strip()
            if not val_str or val_str in ("0", "0.0", "nan"):
                continue
            if val_str in ("N", "TBD", "-", "n/a", "N/A"):
                continue
            try:
                cleaned = re.sub(r"[^\d.\-]", "", val_str.replace(",", ""))
                if not cleaned:
                    continue
                f = float(cleaned)
                if np.isfinite(f) and f != 0:
                    values.append(f)
            except (ValueError, TypeError):
                pass

        if not values:
            result.append(0.0)
        elif kpi["agg"] == "sum":
            result.append(round(sum(values), 2))
        else:
            result.append(round(sum(values) / len(values), 2))

    return result


_SKIP_VALS = {"0", "0.0", "nan", "", "-", "N", "TBD", "n/a", "N/A"}


def _parse_col_num(val_str: str) -> float | None:
    cleaned = re.sub(r"[^\d.\-]", "", val_str.replace(",", ""))
    if not cleaned:
        return None
    try:
        f = float(cleaned)
        return f if np.isfinite(f) else None
    except (ValueError, TypeError):
        return None


def nps_actual_by_code(year: int | None = None) -> "dict[str, dict]":
    """프로젝트 상세(경영실적) 'NPS' 열용 — KPI 취합 '26년 실적(프로젝트)'의 NPS 값을 프로젝트코드별로.

    **KPI 취합의 보고단계가 정확히 '완료'인 행만**(2026-12-15 요청 — 예전엔 KPI 집계와 같은 '가장 진행된 단계 1건'이라 추가완료가 이기거나
    착수·중간 단계의 조기입력 값이 실렸음). 정식 코드만, 미입력·0·하이픈('N', _SKIP_VALS)은 값 없음이라 결과에서 뺀다.
    같은 코드의 완료 행이 여럿(파일 둘 등)이면 값이 있는 첫 행. RISE-MEGA 3코드는 합치지 않고 코드마다 그 행 값.
    year: 실적 시트 연도 — 주면 수행연도('2026년')가 그 연도인 행만(연도를 못 읽는 행은 포함). 반환: {코드: {"value": float, "stage": "완료"}}
    """
    df = get_kpi_df()
    if df.empty:
        return {}
    code_col  = next((c for c in df.columns if "프로젝트코드" in str(c)), None)
    stage_col = next((c for c in df.columns if "보고단계" in str(c)), None)
    year_col  = next((c for c in df.columns if "수행연도" in str(c)), None)
    nps_col   = next((c for c in df.columns
                      if str(c).startswith("NPS") and "PJ실적" in re.sub(r"\s+", "", str(c))), None)
    if code_col is None or stage_col is None or nps_col is None:
        return {}
    out: dict = {}
    for _, r in df.iterrows():
        code = _real_code(r[code_col])
        raw = str(r[nps_col]).strip()
        if not code or code in out or str(r[stage_col]).strip() != _COMPLETE_STAGE or raw in _SKIP_VALS:
            continue
        if year is not None and year_col is not None:
            ym = re.search(r"\d{4}", str(r[year_col]))
            if ym and int(ym.group()) != year:
                continue
        num = _parse_col_num(raw)
        if num is None or num == 0:
            continue
        out[code] = {"value": round(num, 2), "stage": _COMPLETE_STAGE}
    return out


def nps_completed_codes(year: int | None = None) -> "set[str]":
    """KPI 취합에 보고단계 '완료' 행이 있는 정식 프로젝트코드(NPS 값이 비어 있어도 포함) — 프로젝트 상세 NPS 열의
    '완료 보고는 있는데 NPS 미입력(미실시)' vs '완료 보고 자체가 없음(-)' 구분용(2026-12-16: 실적 엑셀 '진행'이 아니라 KPI 보고단계 기준).
    year 처리는 nps_actual_by_code와 같음(수행연도를 못 읽는 행은 포함)."""
    df = get_kpi_df()
    if df.empty:
        return set()
    code_col  = next((c for c in df.columns if "프로젝트코드" in str(c)), None)
    stage_col = next((c for c in df.columns if "보고단계" in str(c)), None)
    year_col  = next((c for c in df.columns if "수행연도" in str(c)), None)
    if code_col is None or stage_col is None:
        return set()
    out: set = set()
    for _, r in df.iterrows():
        code = _real_code(r[code_col])
        if not code or str(r[stage_col]).strip() != _COMPLETE_STAGE:
            continue
        if year is not None and year_col is not None:
            ym = re.search(r"\d{4}", str(r[year_col]))
            if ym and int(ym.group()) != year:
                continue
        out.add(code)
    return out


def _compute_achieve_rates(kpi_items: list, part: str | None = None,
                            exclude_files: set[str] | None = None) -> list:
    """
    평균형 KPI: 프로젝트별 actual_i/target_i * 100 의 평균 — 부서별 목표가 달라도 올바른 집계.
    합계형 KPI: sum(actual_i) / sum(target_i) * 100.
    신규/기존 건수 타입: None 반환 (호출부에서 별도 계산).
    집계는 프로젝트별 최우선 단계 1건만 사용 (완료>중간>착수>제안).
    """
    df = _filter_part(_kpi_calc_df if not _kpi_calc_df.empty else _kpi_raw_df, part)
    df = _exclude_by_file(df, exclude_files)
    if df.empty:
        return [None] * len(kpi_items)

    actual_cols = [c for c in df.columns if "PJ실적" in re.sub(r"\s+", "", str(c))]
    target_cols = [c for c in df.columns if "PJ목표" in re.sub(r"\s+", "", str(c))]

    result = []
    for i, kpi in enumerate(kpi_items):
        is_count_type = isinstance(kpi.get("target", 0), str) and "신규" in str(kpi.get("target", ""))
        if is_count_type:
            result.append(None)
            continue

        a_col = actual_cols[i] if i < len(actual_cols) else None
        t_col = target_cols[i] if i < len(target_cols) else None
        if a_col is None or t_col is None:
            result.append(None)
            continue

        pairs = []
        for _, row in df.iterrows():
            a_str = str(row[a_col]).strip()
            t_str = str(row[t_col]).strip()
            if a_str in _SKIP_VALS or t_str in _SKIP_VALS:
                continue
            a = _parse_col_num(a_str)
            t = _parse_col_num(t_str)
            if a is not None and t is not None and t != 0:
                pairs.append((a, t))

        if not pairs:
            result.append(None)
        elif kpi["agg"] == "sum":
            result.append(round(sum(a for a, _ in pairs) / sum(t for _, t in pairs) * 100, 1))
        else:
            result.append(round(sum(a / t * 100 for a, t in pairs) / len(pairs), 1))

    return result


def apply_kpi_filters(df: pd.DataFrame) -> pd.DataFrame:
    years  = nonblank(request.args.getlist("year"))
    parts  = nonblank(request.args.getlist("part"))
    stages = nonblank(request.args.getlist("stage"))
    if years:
        df = df[df["수행연도"].isin(years)]
    if parts:
        df = df[df["파트명"].isin(parts)]
    if stages:
        # "추가제안"은 필터 칩 옵션 목록에 없어서(/api/kpi/options 제외) 선택 대상 자체가
        # 아님 — 칩 선택 상태와 무관하게 항상 통과시켜야 KPI 취합 표에서 계속 보인다
        df = df[df["보고단계"].isin(stages) | (df["보고단계"] == "추가제안")]
    return df


# ──────────────────────────────────────────────────────────────
# KPI API
# ──────────────────────────────────────────────────────────────

@kpi_bp.route("/api/kpi/options")
def api_kpi_options():
    df = get_kpi_df()
    if df.empty:
        return jsonify({"years": [], "parts": [], "stages": []})
    # "추가제안"은 로우데이터(KPI 취합)에만 노출되는 임시 보고단계 — 필터 칩 옵션에는 불필요
    stages = [s for s in df["보고단계"].dropna().unique().tolist() if s != "추가제안"]
    return jsonify({
        "years":  sorted(df["수행연도"].dropna().unique().tolist()),
        "parts":  sorted(df["파트명"].dropna().unique().tolist()),
        "stages": sorted(stages),
    })


@kpi_bp.route("/api/kpi/data")
def api_kpi_data():
    df = get_kpi_df()
    if df.empty:
        return jsonify({"data": [], "total": 0})

    df = apply_kpi_filters(df)

    visible_anoms, excepted_anoms = _split_anomalies()
    if request.args.get("anomaly_only") == "1":
        keys = {(a["project_code"], a["stage"]) for a in visible_anoms}
        code_col  = next((c for c in df.columns if "프로젝트코드" in str(c)), None)
        stage_col = next((c for c in df.columns if "보고단계" in str(c)), None)
        if code_col and stage_col:
            df = df[df.apply(lambda r: (str(r[code_col]).strip(), str(r[stage_col]).strip()) in keys, axis=1)]

    search = request.args.get("search", "").strip()
    field  = request.args.get("field", "").strip()
    if search:
        s = search.lower()
        if field and field in df.columns:
            mask = df[field].astype(str).str.lower().str.contains(s, regex=False, na=False)
        else:
            mask = df.apply(
                lambda row: any(s in str(v).lower() for v in row if v is not None),
                axis=1,
            )
        df = df[mask]

    total = len(df)
    page, page_size = parse_page_args(request.args, 200)

    # 전체 기준 정렬(표 머리글 클릭) — 페이지를 자르기 전에
    # 지표 칸의 미입력 표기(화면엔 "N")는 빈 값으로 보고 맨 뒤로 — utils/kpiColumns.cellVal과 같은 표기
    df = sort_frame(df, request.args.get("sort_by", ""), request.args.get("sort_dir", "asc"),
                    empty_values=("N", "n", "-", "－", "‐", "–", "—", "0", "0.0"))
    start = (page - 1) * page_size
    paged = df.iloc[start:start + page_size].copy().replace({float("nan"): None})
    paged["_row_num"] = range(start, start + len(paged))
    records = paged.to_dict(orient="records")
    # 관리자가 예외 처리한 건의 행은 화면에서 빨간 의심 행으로 안 칠하도록 표시(rowspan 표가 읽음)
    if excepted_anoms:
        exc_ids = {a["id"] for a in excepted_anoms}
        for rec in records:
            rid = _anomaly_id(str(rec.get("파일명") or "").strip(), str(rec.get("프로젝트코드") or "").strip(),
                              str(rec.get("보고단계") or "").strip())
            if rid in exc_ids:
                rec["_anomaly_excepted"] = True
    return jsonify({"data": records, "total": total})


@kpi_bp.route("/api/kpi/summary")
def api_kpi_summary():
    if not os.path.exists(KPI_EXCEL_PATH):
        return jsonify({"available": False, "message": "KPI 추출 스크립트를 먼저 실행해주세요."})

    get_kpi_df()

    if _kpi_agg_df.empty:
        return jsonify({"available": False, "message": "kpi 집계 시트를 읽을 수 없습니다."})

    part = request.args.get("part", "").strip() or None
    # 임시 제외(사용자가 드릴다운 모달에서 체크박스로 뺀 프로젝트) — 파일명 기준, 서버에
    # 아무것도 저장하지 않고 매 요청마다 이 파라미터로만 반영(새로고침하면 그냥 사라짐)
    exclude_files = {f.strip() for f in request.args.get("exclude", "").split(",") if f.strip()}

    try:
        kpi_items = _load_kpi_items_from_cache()
        # 목표/실적/유사 모두 dedup 기준으로 집계 (프로젝트별 최우선 단계 1건). part 지정 시 그 파트만
        targets = _aggregate_kpi_col(kpi_items, "PJ목표", part, exclude_files)
        actuals = _aggregate_kpi_col(kpi_items, "PJ실적", part, exclude_files)
        prevs   = _aggregate_kpi_col(kpi_items, "PJ유사", part, exclude_files)
        # avg 타입 달성률: 프로젝트별 (실적/목표*100) 평균 — dedup 기준
        avg_achieve_rates = _compute_achieve_rates(kpi_items, part, exclude_files)

        result = []
        for i, kpi in enumerate(kpi_items):
            is_count_type = isinstance(kpi.get("target", 0), str) and "신규" in str(kpi.get("target", ""))
            # 신규/기존 건수 타입도 다른 항목과 동일하게 dedup 재집계값(targets[i])을 사용.
            # (예전엔 파트 필터 없을 때 'kpi 집계' 시트 고정값을 그대로 썼는데, 그 값은 보고단계
            #  중복이 안 제거된 채 계산돼 있어 드릴다운 표(dedup 기준)와 숫자가 어긋났음 — 2026-09-14
            #  실측: "기존 사업 건수" 시트값 14 vs dedup 재집계 11. 항상 재집계값으로 통일)
            target = targets[i] if i < len(targets) else kpi["target"]
            actual = actuals[i] if i < len(actuals) else 0.0
            prev   = prevs[i]   if i < len(prevs)   else 0.0

            # 달성률: sum 타입은 집계된 actual/target으로 직접 계산, avg 타입은 프로젝트별 평균
            if is_count_type:
                achieve = None  # 신규/기존 건수는 아래에서 개별 처리
            elif not isinstance(target, str):
                target_num = float(target) if target else 0.0
                if kpi["agg"] == "sum":
                    actual_num = float(actual) if not isinstance(actual, str) else 0.0
                    achieve = round(actual_num / target_num * 100, 1) if target_num != 0 else 0.0
                else:
                    achieve = avg_achieve_rates[i]
                    if achieve is None:
                        achieve = round(float(actual) / target_num * 100, 1) if target_num != 0 else 0.0
            else:
                achieve = None

            if isinstance(target, str) and "신규" in target:
                target_new, target_old = _parse_new_old_count(target)
                actual_new, actual_old = _parse_new_old_count(actual)
                prev_new,   prev_old   = _parse_new_old_count(prev)

                for suffix, t, a, p in (
                    ("신규", target_new, actual_new, prev_new),
                    ("기존", target_old, actual_old, prev_old),
                ):
                    result.append({
                        "name":         kpi["name"].replace("신규/기존", suffix),
                        "agg":          kpi["agg"],
                        "target_2026":  t,
                        "actual_2026":  a,
                        "prev_actual":  p,
                        "achieve_rate": round(a / t * 100, 1) if t else 0.0,
                    })
                continue

            if isinstance(target, str):
                target_out = target
            else:
                target_out = float(target)

            result.append({
                "name":         kpi["name"],
                "agg":          kpi["agg"],
                "target_2026":  target_out,
                "actual_2026":  actual,
                "prev_actual":  prev,
                "achieve_rate": achieve,
            })

        # 26년 목표(사업계획) 고정값 — result 행 순서와 1:1 (신규/기존 분리 행은 뒤쪽이 "-")
        for idx, row in enumerate(result):
            row["plan_target"] = _PLAN_TARGETS[idx] if idx < len(_PLAN_TARGETS) else "-"

        anomalies, excepted = _split_anomalies()

        # 예외 처리한 건은 관리자에게만(해제할 자리가 필요) — 일반 사용자 응답엔 빈 목록
        return jsonify({"available": True, "items": result,
                         "anomaly_count": len(anomalies), "anomalies": anomalies[:30],
                         "excepted": excepted if is_admin(request) else []})

    except Exception as e:
        logger.error("api_kpi_summary 오류: %s", e)
        # 예외 문구엔 내부 열 이름·경로가 섞일 수 있어 응답엔 일반 문구만(상세는 위 로그) — 2026-11-04
        return jsonify({"available": False, "message": "KPI 집계 중 오류가 발생했습니다."})


_BD_METRIC_COL   = {"target": "PJ목표", "actual": "PJ실적", "prev": "PJ유사"}
_BD_METRIC_LABEL = {"target": "26년 목표(프로젝트)", "actual": "26년 실적", "prev": "25년 유사실적"}


@kpi_bp.route("/api/kpi/summary/breakdown")
def api_kpi_summary_breakdown():
    """
    KPI 집계 막대 하나가 '어떤 프로젝트 행들을 합/평균해서' 나온 값인지 드릴다운.
    - name:   차트 라벨(= KPI 항목명, 신규/기존 건수는 "…(신규 …)" / "…(기존 …)")
    - metric: target | actual | prev
    집계와 동일하게 프로젝트당 최우선 단계 1건 기준 — 반환 total이 막대값과 일치한다.
    행(rows)은 _kpi_dedup_df(RISE-MEGA 3행 그대로), total/count는 _kpi_calc_df(3행 병합)로 계산.
    RISE-MEGA 행엔 group을 붙이고, 3행 값이 같아 한 번만 센 경우 shared=True(화면에서 셀 병합).
    """
    if not os.path.exists(KPI_EXCEL_PATH):
        return jsonify({"available": False, "message": "KPI 추출 스크립트를 먼저 실행해주세요."})

    name   = request.args.get("name", "").strip()
    metric = request.args.get("metric", "actual").strip()
    if metric not in _BD_METRIC_COL:
        metric = "actual"
    # 임시 제외 목록 — api_kpi_summary()와 동일한 파라미터. 여기서는 행 자체를 지우지 않고
    # (체크박스를 다시 켤 수 있어야 하므로) "excluded" 플래그만 붙이고, total/count만 그
    # 플래그를 뺀 값으로 계산한다 — 그래야 모달에 계속 전체 행이 보이면서 합계만 바뀐다
    exclude_files = {f.strip() for f in request.args.get("exclude", "").split(",") if f.strip()}

    get_kpi_df()
    if _kpi_agg_df.empty:
        return jsonify({"available": False, "message": "kpi 집계 시트를 읽을 수 없습니다."})

    try:
        kpi_items = _load_kpi_items_from_cache()

        # 차트 라벨 → KPI 항목 index (+ 신규/기존 하위 구분)
        idx, sub = None, None
        for i, kpi in enumerate(kpi_items):
            if str(kpi["name"]).strip() == name:
                idx = i
                break
        if idx is None:
            for i, kpi in enumerate(kpi_items):
                for s in ("신규", "기존"):
                    if str(kpi["name"]).replace("신규/기존", s).strip() == name:
                        idx, sub = i, s
                        break
                if idx is not None:
                    break
        if idx is None:
            return jsonify({"available": False, "message": f"KPI 항목을 찾을 수 없습니다: {name}"})

        kpi = kpi_items[idx]
        df      = _kpi_dedup_df if not _kpi_dedup_df.empty else _kpi_raw_df
        calc_df = _kpi_calc_df  if not _kpi_calc_df.empty  else df
        if df.empty:
            return jsonify({"available": False, "message": "취합 데이터가 없습니다."})

        keyword = _BD_METRIC_COL[metric]
        cols    = [c for c in df.columns if keyword in re.sub(r"\s+", "", str(c))]
        col     = cols[idx] if idx < len(cols) else None
        if col is None:
            return jsonify({"available": False, "message": f"'{keyword}' 컬럼을 찾을 수 없습니다."})

        code_col  = next((c for c in df.columns if "프로젝트코드" in str(c)), None)
        pname_col = next((c for c in df.columns if "프로젝트명" in str(c)), None)
        part_col  = next((c for c in df.columns if "파트"      in str(c)), None)
        stage_col = next((c for c in df.columns if "보고단계"   in str(c)), None)
        file_col  = next((c for c in df.columns if "파일명"     in str(c)), None)

        is_count_type = isinstance(kpi.get("target", 0), str) and "신규" in str(kpi.get("target", ""))

        def collect(src: pd.DataFrame) -> list:
            out = []
            for _, r in src.iterrows():
                raw = r[col]
                if raw is None:
                    continue
                vs = str(raw).strip()
                if not vs or vs in _SKIP_VALS:
                    continue

                if is_count_type:
                    if ":" in vs:
                        m_new = re.search(r"신규\s*:\s*(\d+)건", vs)
                        m_old = re.search(r"기존\s*:\s*(\d+)건", vs)
                        n_new = int(m_new.group(1)) if m_new else 0
                        n_old = int(m_old.group(1)) if m_old else 0
                    elif vs == "신규":
                        n_new, n_old = 1, 0
                    elif vs == "기존":
                        n_new, n_old = 0, 1
                    else:
                        continue
                    contrib = n_new if sub == "신규" else n_old if sub == "기존" else n_new + n_old
                    if contrib == 0:
                        continue
                    value = contrib
                else:
                    num = _parse_col_num(vs)
                    if num is None or num == 0:
                        continue
                    value = round(num, 4)

                file_val = str(r[file_col]).strip() if file_col and r[file_col] not in (None, 0) else ""
                out.append({
                    "project_code": str(r[code_col]).strip() if code_col and r[code_col] not in (None, 0) else "",
                    "project_name": str(r[pname_col]).strip() if pname_col and r[pname_col] not in (None, 0) else "",
                    "part":  str(r[part_col]).strip()  if part_col  and r[part_col]  not in (None, 0) else "",
                    "stage": str(r[stage_col]).strip() if stage_col and r[stage_col] not in (None, 0) else "",
                    "file":  file_val,
                    "value": value,
                    "excluded": file_val in exclude_files if file_val else False,
                })
            return out

        rows_out = collect(df)
        # RISE-MEGA — 3행 값이 같으면 계산에서 한 번만 셈(shared → 화면 셀 병합), 다르면 각자 더함
        rise = [x for x in rows_out if x["project_code"] in _RISE_MEGA_CODES]
        shared = len(rise) == len(_RISE_MEGA_CODES) and len({x["value"] for x in rise}) == 1
        for x in rise:
            x["group"]  = "RISE-MEGA"
            x["shared"] = shared

        active_vals = [x["value"] for x in collect(calc_df) if not x["excluded"]]
        use_sum = is_count_type or kpi["agg"] == "sum"
        if not active_vals:
            total = 0.0
        elif use_sum:
            total = round(sum(active_vals), 2)
        else:
            total = round(sum(active_vals) / len(active_vals), 2)

        # 2026-09-14: 신규/기존 건수 목표도 api_kpi_summary()가 이제 이 dedup 기준과 동일한
        # 재집계값을 쓰도록 통일해서, 예전에 여기 있던 "시트 고정값이라 다를 수 있음" 예외 note는
        # 더 이상 해당 사항 없음(삭제).
        note = "프로젝트당 최우선 보고단계 1건만 반영 (완료 > 중간 > 착수 > 제안)"

        return jsonify({
            "available":     True,
            "name":          name,
            "metric":        metric,
            "metric_label":  _BD_METRIC_LABEL[metric],
            "agg":           "sum" if use_sum else "avg",
            "column":        str(col),
            "rows":          rows_out,
            "count":         len(active_vals),
            "total":         total,
            "is_count_type": is_count_type,
            "sub":           sub,
            "note":          note,
        })

    except Exception as e:
        logger.error("api_kpi_summary_breakdown 오류: %s", e)
        return jsonify({"available": False, "message": "KPI 상세를 불러오는 중 오류가 발생했습니다."})


@kpi_bp.route("/api/kpi/reload", methods=["POST"])
def api_kpi_reload():
    try:
        with _kpi_cache_lock:
            load_kpi_excel()
            count     = len(_kpi_raw_df)
            loaded_at = _kpi_last_loaded
        return jsonify({"ok": True, "loaded_at": loaded_at, "count": count})
    except Exception as e:
        logger.error("api_kpi_reload 실패: %s", e)
        return jsonify({"ok": False, "error": str(e)}), 500


@kpi_bp.route("/api/kpi/open-file", methods=["POST"])
def api_kpi_open_file():
    data = request.get_json(silent=True) or {}
    filename = str(data.get("filename", "")).strip()
    if not filename:
        return jsonify({"ok": False, "message": "파일명이 없습니다."}), 400
    path = find_source_path(KPI_EXCEL_PATH, "처리 이력", filename)
    logger.info("[파일 열기/KPI] filename=%s -> path=%s", filename, path)
    body, status = open_source_file(path, check_only=bool(data.get("check")), folder=bool(data.get("folder")),
                                        opener=current_opener(request))
    return jsonify(body), status
