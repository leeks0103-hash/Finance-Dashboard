"""
추출 현황(커버리지) — NAS 원본 폴더의 PPT 파일 목록과 추출 결과 엑셀(처리이력·취합)을 대조해
"폴더에 229개 있는데 몇 개가 잘 들어갔고, 안 들어간 건 무엇이며 왜인지"를 파일 단위로 보여준다.
관리자용 기능 모달에서 확인용 + 디버깅용(2026-10-01 요청).

⚠️ NAS는 읽기만 — 폴더 목록(os.walk / iterdir)과 파일 이름만 본다. 파일을 열지 않음.

숫자를 헷갈리지 않게:
  · "폴더 파일 수"  = 추출 스크립트가 대상으로 삼는 PPT 파일 수(스크립트와 같은 규칙으로 셈)
  · "취합 행 수"    = 결과 엑셀의 행 수 — 한 파일에서 여러 행(보고단계별)이 나오고, 같은 키를 쓰는 파일끼리는
                     덮어써서 줄기도 하므로 파일 수와 다른 게 정상. 두 숫자를 섞어 "260개"처럼 오판하지 말 것
"""
from __future__ import annotations

import logging
import os
import re
import threading
import time
from datetime import datetime
from pathlib import Path

import paths
from shared import is_drm_file, read_sheet_cached

logger = logging.getLogger(__name__)

PPT_EXTS = {".ppt", ".pptx"}
# 처리이력 메시지 중 "표가 없었다"는 뜻 — 재무: "…표 데이터 없음" / KPI: "…찾지 못했습니다"
_NO_TABLE_RE = re.compile(r"데이터 없음|찾지 못했")

# 스크립트별 규칙 — 바뀌면 같이 맞출 것
#   재무: scripts/extract_financial_ppt.py find_target_ppt_files — os.walk 전체 깊이, EXCLUDE_FILENAMES 제외
#   KPI : scripts/extract_kpi_ppt.py list_candidate_ppt_files_with_depth_limit — 깊이 2까지(MAX_SEARCH_DEPTH)
FINANCE_EXCLUDE = {"테스트 입니다.pptx"}
KPI_MAX_DEPTH = 2

SOURCES = {
    "finance": {
        "label": "재무",
        "excel": paths.FINANCE_EXCEL_PATH,
        "history_sheet": "처리이력",
        "data_sheet": "취합",
        "file_col": "원본파일명",
        "ok_status": {"SUCCESS"},
        "fail_status": {"FAIL"},
    },
    "kpi": {
        "label": "KPI",
        "excel": paths.KPI_EXCEL_PATH,
        "history_sheet": "처리 이력",
        "data_sheet": "취합",
        "file_col": "파일명",
        "ok_status": {"처리완료"},
        "fail_status": {"실패"},
    },
}

_CACHE_TTL = 30  # 초 — 모달을 열 때마다 NAS 폴더를 다시 훑지 않게
_cache_lock = threading.Lock()
_cache: dict = {"at": 0.0, "data": None}
# 마지막으로 훑은 폴더의 파일명 → 전체경로(바로가기 ↗용). 미처리·실패 파일은 처리이력에 경로가 없어서 여기서 찾음
_file_paths: dict[str, str] = {}


def _list_finance_files(root: str) -> list[str]:
    out = []
    for dirpath, _, files in os.walk(root):
        for name in files:
            if name.startswith("~$") or os.path.splitext(name)[1].lower() not in PPT_EXTS:
                continue
            if name.strip().lower() in {f.lower() for f in FINANCE_EXCLUDE}:
                continue
            out.append(os.path.join(dirpath, name))
    return out


def _list_kpi_files(root: str) -> list[str]:
    out: list[str] = []
    excel_name = Path(paths.KPI_EXCEL_PATH).name

    def walk(p: Path, depth: int):
        if depth > KPI_MAX_DEPTH:
            return
        try:
            for item in p.iterdir():
                if item.is_file():
                    if item.name.startswith("~$") or item.suffix.lower() not in PPT_EXTS or item.name == excel_name:
                        continue
                    out.append(str(item))
                elif item.is_dir():
                    walk(item, depth + 1)
        except OSError as e:
            logger.warning("추출 현황 — 폴더 읽기 실패: %s (%s)", p, e)

    walk(Path(root), 0)
    return out


def _explain_failure(path: str) -> str:
    """실패 메시지(대개 PowerPoint COM 오류 코드 — com_error(-2147352567, …))는 봐도 알 수 없어서,
    파일 맨 앞 몇 바이트로 종류를 짚어 쉬운 말 한 줄로. 원본 오류는 화면에 안 보이고 항목의 detail(마우스 올리면)로만.
    읽기만 함(8바이트) — NAS 파일을 열어 PowerPoint로 띄우는 게 아님"""
    try:
        with open(path, "rb") as f:
            head = f.read(8)
    except OSError:
        return "원본 폴더에서 파일을 찾지 못함. 옮겨졌거나 이름이 바뀐 듯"
    if head.startswith(b"SCDSA"):
        # 프론트 isDrmItem이 'DRM' 글자로 판단 — 문구를 바꾸면 같이 볼 것
        return "보안 문서(DRM)라 열 수 없음. 이 PC에서 직접 열지 말고 원본 담당자에게 확인"
    if head.startswith(bytes.fromhex("d0cf11e0")):
        return "암호화(AIP)됐거나 옛 형식(.ppt)이라 열지 못함"
    return "PowerPoint로 열다가 실패, 일시 오류일 수 있으니 다시 추출해 보세요"


_TS_FORMATS = ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M")


def _parse_ts(s: str) -> datetime | None:
    for fmt in _TS_FORMATS:
        try:
            return datetime.strptime(s.strip(), fmt)
        except ValueError:
            continue
    return None


_ATTR_HIDDEN = 0x2    # FILE_ATTRIBUTE_HIDDEN
_ATTR_SYSTEM = 0x4    # FILE_ATTRIBUTE_SYSTEM


def _file_stats(file_paths: list[str]) -> tuple[dict[str, datetime], set[str]]:
    """(파일명 → 원본 PPT 수정 시각, 숨김·시스템 속성이 붙은 파일명). 한 번의 stat으로 둘 다 읽음(NAS라 stat 수를 안 늘림).
    수정 시각은 같은 이름이 여러 곳이면 가장 늦은 것. 폴더 날짜는 안 봄(폴더는 파일이 오가면 계속 바뀌어 수정 여부와 무관, 2026-10-27).
    숨김·시스템 속성(2026-12-09): 탐색기에서 안 보이고 "숨긴 항목 표시"로도 안 보일 수 있는데 대시보드엔 반영되는 파일이 실제로 있어서
    (교육부 제안 파일) '파일이 없다'로 오해하던 것 — 추출 현황에 따로 표시. 못 읽는 파일은 건너뜀"""
    mtimes: dict[str, datetime] = {}
    hidden: set[str] = set()
    for p in file_paths:
        try:
            st = os.stat(p)
            m = datetime.fromtimestamp(st.st_mtime)
        except OSError:
            continue
        name = os.path.basename(p)
        if name not in mtimes or m > mtimes[name]:
            mtimes[name] = m
        if getattr(st, "st_file_attributes", 0) & (_ATTR_HIDDEN | _ATTR_SYSTEM):
            hidden.add(name)
    return mtimes, hidden


def _file_mtimes(file_paths: list[str]) -> dict[str, datetime]:
    """파일명 → 원본 PPT 수정 시각 — `_file_stats`의 앞부분"""
    return _file_stats(file_paths)[0]


def _source_coverage(key: str, folder_files: list[str], mtimes: dict[str, datetime] | None = None,
                     hidden: "set[str] | None" = None) -> dict:
    """mtimes(파일명 → 원본 수정 시각)가 있으면 '마지막 추출 뒤에 수정된 파일'(modified)도 표시 —
    상태(extracted 등)와 별개의 표시라 counts엔 안 넣고 modified_count로 따로 셈.
    hidden(숨김·시스템 속성 파일명)이 있으면 항목마다 `hidden` 표시 — 이것도 상태와 별개(hidden_count)"""
    cfg = SOURCES[key]
    result = {
        "label": cfg["label"], "excel_ok": True, "folder_files": len(folder_files),
        "counts": {"extracted": 0, "merged": 0, "no_table": 0, "failed": 0, "pending": 0}, "rows_total": 0,
        "duplicate_names": 0, "orphans": [], "items": [], "modified_count": 0, "hidden_count": 0,
    }
    hist = read_sheet_cached(cfg["excel"], cfg["history_sheet"]) if os.path.exists(cfg["excel"]) else None
    data = read_sheet_cached(cfg["excel"], cfg["data_sheet"]) if os.path.exists(cfg["excel"]) else None
    if hist is None or data is None:
        result["excel_ok"] = False

    # 처리이력 — 파일명별 가장 최근 1건(같은 파일이 여러 번 재처리되면 처리일시 최대)
    latest: dict[str, dict] = {}
    if hist is not None and {"파일명", "처리상태"} <= set(hist.columns):
        h = hist.copy()
        h["처리일시"] = h.get("처리일시", "").astype(str)
        for _, r in h.sort_values("처리일시").iterrows():
            name = str(r["파일명"]).strip()
            if name:
                latest[name] = {"status": str(r["처리상태"]).strip(), "message": str(r.get("메시지", "") or "").strip(),
                                "at": str(r["처리일시"]).strip(), "path": str(r.get("전체경로", "") or "").strip()}

    rows_by_file: dict[str, int] = {}
    if data is not None and cfg["file_col"] in data.columns:
        names = data[cfg["file_col"]].astype(str).str.strip()
        names = names[(names != "") & (names.str.lower() != "nan")]
        rows_by_file = names.value_counts().to_dict()
        result["rows_total"] = int(len(names))

    # 같은 파일명이 하위 폴더 두 곳에 있으면 결과 엑셀에선 구분이 안 됨 — 숫자가 안 맞는 원인이라 따로 셈
    seen: dict[str, int] = {}
    for n in folder_files:
        seen[n] = seen.get(n, 0) + 1
    result["duplicate_names"] = sum(c - 1 for c in seen.values() if c > 1)

    for name in sorted(seen):
        h = latest.get(name)
        rows = int(rows_by_file.get(name, 0))
        if h is None:
            status, reason = "pending", "새로 들어온 파일: 아직 한 번도 읽지 않았고, 다음 추출 때 읽습니다"
        elif h["status"] in cfg["fail_status"]:
            status, reason = "failed", _explain_failure(h["path"])
        elif rows > 0:
            status, reason = "extracted", ""
        elif _NO_TABLE_RE.search(h["message"]):
            # 열어 봤지만 재무/KPI 표가 없는 PPT(양식 밖 보고서·자체 기획 등)
            status, reason = "no_table", "파일은 열었지만 재무/KPI 표가 없어 가져올 숫자가 없음(보고서 양식이 아닌 자료 등), 문제 아님"
        else:
            # 행은 뽑았는데 취합엔 이 파일 이름의 행이 없음 — 같은 (코드/연도/단계) 키를 쓰는 다른 파일(보통 같은 프로젝트의
            # 다음 단계 보고서)이 나중에 같은 행을 덮어써서 그 파일 이름으로 남은 것. 데이터가 사라진 건 아님
            status = "merged"
            reason = ("다음 단계 보고서(예: 제안 → 착수)의 표에도 이 단계 숫자가 같이 들어 있어, 대시보드엔 그 다음 보고서 쪽 숫자로 들어가 있음"
                      ". 빠진 데이터 아님(두 보고서 숫자가 다르면 다음 보고서 숫자가 쓰임)")
        result["counts"][status] += 1
        # 마지막 처리 시각보다 원본 수정 시각이 늦으면 → 추출 뒤에 고쳐진 파일. 실패·미처리는 이미 따로 표시되니 제외
        modified, modified_at = False, ""
        if mtimes and h and status not in ("failed", "pending") and name in mtimes:
            processed = _parse_ts(h["at"])
            if processed and mtimes[name] > processed:
                modified, modified_at = True, mtimes[name].strftime("%Y-%m-%d %H:%M:%S")
                result["modified_count"] += 1
        is_hidden = bool(hidden) and name in hidden
        if is_hidden:
            result["hidden_count"] += 1
        result["items"].append({"file": name, "status": status, "rows": rows, "reason": reason,
                                "hidden": is_hidden,
                                # 원본 처리 메시지(오류 코드 등) — 실패일 때만, 화면엔 마우스 올렸을 때만
                                "detail": h["message"] if status == "failed" else "",
                                "at": h["at"] if h else "",
                                "modified": modified, "modified_at": modified_at})

    # 결과 엑셀엔 있는데 폴더엔 없는 파일 — 다음 추출 때 정리되지만, 그 전까진 숫자가 안 맞는 원인
    result["orphans"] = sorted(n for n in rows_by_file if n not in seen)
    return result


def last_processed() -> dict[str, str]:
    """파일명 → 재무·KPI 처리이력 중 가장 늦은 처리일시("YYYY-MM-DD HH:MM:SS"). 결과 엑셀만 읽음(NAS 안 봄, 엑셀 mtime 캐시).
    데이터 이상 '수정 완료' 표시가 그 뒤에 재추출됐는지 판단하는 데 씀(2026-10-20)"""
    out: dict[str, str] = {}
    for cfg in SOURCES.values():
        if not os.path.exists(cfg["excel"]):
            continue
        hist = read_sheet_cached(cfg["excel"], cfg["history_sheet"])
        if hist is None or "파일명" not in hist.columns or "처리일시" not in hist.columns:
            continue
        for name, at in zip(hist["파일명"].astype(str).str.strip(), hist["처리일시"].astype(str).str.strip()):
            if name and at > out.get(name, ""):
                out[name] = at
    return out


def coverage(force: bool = False) -> dict:
    with _cache_lock:
        if not force and _cache["data"] is not None and time.time() - _cache["at"] < _CACHE_TTL:
            return _cache["data"]
    root = paths.PPT_SOURCE_DIR
    if not os.path.isdir(root):
        return {"ok": False, "error": f"원본 폴더에 접근할 수 없습니다: {root}"}
    t0 = time.time()
    finance_paths = _list_finance_files(root)
    kpi_paths = _list_kpi_files(root)
    finance_files = [os.path.basename(p) for p in finance_paths]
    kpi_files = [os.path.basename(p) for p in kpi_paths]
    mtimes, hidden = _file_stats(list(dict.fromkeys(finance_paths + kpi_paths)))   # 재무·KPI가 겹치는 파일은 한 번만
    data = {
        "ok": True,
        "folder": root,
        "scanned_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "finance": _source_coverage("finance", finance_files, mtimes, hidden),
        "kpi": _source_coverage("kpi", kpi_files, mtimes, hidden),
    }
    logger.info("추출 현황 계산 %.1f초 (재무 %d개 · KPI %d개)", time.time() - t0, len(finance_files), len(kpi_files))
    with _cache_lock:
        _cache.update(at=time.time(), data=data)
        _file_paths.clear()
        _file_paths.update({os.path.basename(p): p for p in finance_paths + kpi_paths})
    return data


_names_cache: dict = {"at": 0.0, "names": None}
_NAMES_TTL = 300  # 초 — 데이터 이상 배지가 부를 때마다 NAS를 훑지 않게


def source_filenames() -> "set[str] | None":
    """지금 원본 폴더에 있는 PPT 파일명 집합(재무·KPI 규칙 합집합, 5분 캐시). 폴더에 못 가면 None.
    데이터 이상의 코드 충돌 기록에서 이름이 바뀌거나 지워진 파일을 빼는 데 씀(2026-10-19) —
    처리이력 시트는 옛 이름이 남아 있어(KPI는 지운 파일 기록도 유지) 못 씀"""
    with _cache_lock:
        if _names_cache["names"] is not None and time.time() - _names_cache["at"] < _NAMES_TTL:
            return _names_cache["names"]
    root = paths.PPT_SOURCE_DIR
    if not os.path.isdir(root):
        return None
    names = {os.path.basename(p) for p in _list_finance_files(root) + _list_kpi_files(root)}
    with _cache_lock:
        _names_cache.update(at=time.time(), names=names)
    return names


def find_path(filename: str) -> str | None:
    """추출 현황 목록의 파일명 → 원본 전체경로. 아직 안 훑었으면 한 번 훑음"""
    with _cache_lock:
        scanned = bool(_file_paths)
    if not scanned:
        coverage()
    with _cache_lock:
        return _file_paths.get(filename)


def failed_paths(key: str) -> tuple[list[str], list[str]]:
    """'실패 파일만 다시 추출'용 — (다시 추출할 전체경로, 그중 DRM 파일명).
    상태 판정은 추출 현황과 같은 기준(처리이력 최신 1건이 실패). 매번 새로 셈(30초 캐시 무시)
    DRM(SCDSA) 파일도 포함 — 누가 원본을 고쳤을 수 있어 시도는 해봄(2026-10-01 요청).
    추출 스크립트가 NAS 원본 대신 로컬 사본을 열어(shared.local_copy_if_drm) 원본 재암호화는 막음"""
    data = coverage(force=True)
    if not data.get("ok") or key not in data:
        return [], []
    with _cache_lock:
        lookup = dict(_file_paths)
    targets, drm = [], []
    for it in data[key]["items"]:
        if it["status"] != "failed":
            continue
        path = lookup.get(it["file"])
        if not path:
            continue
        targets.append(path)
        if is_drm_file(path):
            drm.append(it["file"])
    return targets, drm
