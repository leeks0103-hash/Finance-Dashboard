"""맨아워 PPT 추출 — 보고서 PPT의 `[내부용③] 프로젝트 개인별 맨아워` 슬라이드 표를 `data/맨아워 데이터 추출.xlsx`에 모은다(2026-12-09).

표 열: 프로젝트 코드 | 담당자 | 과업 내용 | 과업 기간 | 맨아워(M/M) | 프로젝트 참여 비율 | 비고.
총매출·직접원가는 여기서 다루지 않는다(재무 취합이 소스, docs/manhour-spec.md). 이 스크립트는 사람 × 프로젝트 행만 만든다.

동작은 재무·KPI 추출과 같은 틀 — NAS 원본은 읽기만, 출력은 로컬 data/, DRM 파일은 로컬 사본으로만 열기, 결과 엑셀이 안 열려도 지우지 않기.
다른 점: 파일마다 "파일명 + 수정시각 + 크기"가 처리 이력과 같으면 건너뛴다(증분). 처리한 파일은 그 파일의 기존 행을 지우고 새로 넣는다(PPT에서 사람을 지웠을 때 반영).
계산(매출 × 참여비율 등)은 하지 않는다 — 백엔드 manhour.py가 한다. 여기선 PPT에 적힌 값을 그대로 옮기고, 못 읽는 값은 글자로 남겨 검증에서 걸리게 한다.

환경 변수(대시보드 추출 작업과 같은 이름): EXTRACT_ONLY_LIST(그 목록의 파일만, 정리 안 함) · EXTRACT_CLEANUP_ONLY=1(PPT는 안 열고 삭제된 파일의 행만 정리)
· RESET_OUTPUT_ON_START=1(결과 엑셀을 비우고 전부 다시) · FORCE_REPROCESS=1(비우지 않고 전부 다시) · EXTRACT_FAILED_ONLY=1(처리 이력에서 실패한 파일만 다시)
· EXTRACT_REPLACE_FILE_ROWS는 항상 켜진 것과 같아서 따로 안 읽음.
"""
import logging
import os
import re
import sys
from datetime import date, datetime
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Tuple

from dotenv import load_dotenv
from openpyxl import Workbook

try:
    import pythoncom
    import win32com.client
    WIN32_AVAILABLE = True
except ImportError:
    WIN32_AVAILABLE = False

load_dotenv()

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import paths as _paths  # noqa: E402
import shared as _shared  # noqa: E402

# =========================================
# 설정
# =========================================
ROOT_DIR = Path(_paths.PPT_SOURCE_DIR)            # NAS 고정 — 읽기 전용
TARGET_EXCEL_PATH = Path(_paths.MANHOUR_EXCEL_PATH)
DATA_SHEET_NAME = "취합"
HISTORY_SHEET_NAME = "처리 이력"

SLIDE_KEYWORD = "맨아워"
PPT_EXTENSIONS = {".ppt", ".pptx"}
MAX_SEARCH_DEPTH = 2
CHECKPOINT_EVERY_FILES = 10

# 취합 시트 머리글(= 열 순서). backend manhour.py가 이 이름으로 읽는다
DATA_HEADERS = [
    "프로젝트코드", "프로젝트명", "담당자", "과업내용", "과업기간", "과업시작", "과업종료",
    "맨아워", "참여비율", "비고", "파트명", "보고단계", "파일명", "최종수정일시", "처리일시",
]
FILENAME_COL = DATA_HEADERS.index("파일명") + 1
HISTORY_HEADERS = ["파일명", "전체경로", "최종수정일시", "파일크기", "처리일시", "처리상태", "메시지"]

# 맨아워 표 머리글 → 필드. 공백을 뺀 글자에 키워드가 들어 있으면 그 열로 본다(예: "프로젝트 참여 비율" → "참여비율")
_HEADER_KEYWORDS = {
    "code": "프로젝트코드", "person": "담당자", "task": "과업내용", "period": "과업기간",
    "mm": "맨아워", "pct": "참여비율", "note": "비고",
}
_REQUIRED_FIELDS = ("code", "person", "mm", "pct")
_TOTAL_LABELS = {"합계", "계", "총계", "소계", "total"}

# 파트·단계 규칙은 KPI 추출(extract_kpi_ppt.py)과 같아야 한다 — 같은 파일이 같은 파트·단계로 읽혀야 재무·KPI와 맞물림
PART_KEYWORDS = ["신사업", "PM", "전차", "미모", "AI", "SW", "K뉴딜TF"]
FOLDER_PART_MAP = {
    "AI교육파트": "AI", "SW교육파트": "SW", "교육사업PM파트": "PM", "신사업기획파트": "신사업",
    "미래모빌리티교육파트": "미모", "전동화&차량개발교육파트": "전차", "K뉴딜 아카데미 TF": "K뉴딜TF",
}
REPORT_STAGE_KEYWORDS = ["추가제안", "추가중간", "추가완료", "사전검토", "사업계획", "제안", "착수", "중간", "완료", "검토"]
STAGE_ORDER = ["검토", "사업계획", "사전검토", "제안", "착수", "중간", "완료", "추가제안", "추가중간", "추가완료"]
_STAGE_RANK = {s: i for i, s in enumerate(STAGE_ORDER)}

ILLEGAL_CHARACTERS_RE = re.compile(r"[\x00-\x08\x0B-\x0C\x0E-\x1F]")
_DATE_RE = re.compile(r"(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})")
_PROJECT_NAME_RE = re.compile(r"\s*프로젝트\s*명\s*[:：]\s*(.+)", re.S)

logger = logging.getLogger("extract_manhour_ppt")


def setup_logging() -> None:
    """파일·콘솔 로그 — import만 해서는 켜지지 않는다(테스트가 실제 data/에 로그를 안 남기게)."""
    if logger.handlers:
        return
    logger.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s | %(levelname)s | %(message)s", datefmt="%Y-%m-%d %H:%M:%S")
    for h in (logging.FileHandler(_paths.MANHOUR_LOG_FILE, encoding="utf-8"), logging.StreamHandler()):
        h.setLevel(logging.INFO)
        h.setFormatter(fmt)
        logger.addHandler(h)


# =========================================
# 값 정리
# =========================================
def now_str() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def normalize_text(value) -> str:
    """셀 글자 — 줄바꿈·연속 공백을 한 칸으로, 엑셀이 못 받는 제어 문자 제거."""
    if value is None:
        return ""
    s = ILLEGAL_CHARACTERS_RE.sub("", str(value))
    return re.sub(r"\s+", " ", s).strip()


def normalize_for_match(value) -> str:
    return re.sub(r"\s+", "", "" if value is None else str(value))


def parse_number(text) -> object:
    """숫자로 읽히면 숫자, 비었거나 '-'면 None, 그 밖의 글자는 **글자 그대로**(조용히 0으로 바꾸지 않음 — 검증에서 걸리게)."""
    t = normalize_text(text)
    if t in ("", "-"):
        return None
    plain = t.replace(",", "")
    if re.fullmatch(r"[+-]?\d+(\.\d+)?", plain):
        f = float(plain)
        return int(f) if f.is_integer() else round(f, 4)
    return t


def parse_percent(text) -> object:
    """'30%'·'30 %'·'30.5' → 30·30.5(퍼센트 숫자). **0~1 사이 값을 비율로 추측하지 않는다** — 적힌 대로 두고
    백엔드의 '참여비율 합 = 100%' 검증이 이상을 잡는다."""
    t = normalize_text(text)
    return parse_number(t.replace("%", "").strip()) if t else None


def parse_period(text: str) -> Tuple[str, str]:
    """'2026.04.08 ~ 2026.07.07' → ('2026-04-08', '2026-07-07'). 날짜가 하나면 시작만, 못 읽으면 둘 다 빈 칸. 원문은 따로 남는다."""
    found = []
    for y, m, d in _DATE_RE.findall(normalize_text(text)):
        try:
            found.append(date(int(y), int(m), int(d)).isoformat())
        except ValueError:
            continue
    if not found:
        return "", ""
    return found[0], (found[-1] if len(found) > 1 else "")


# =========================================
# 표(글자 격자) 해석 — python-pptx와 COM이 같은 격자를 만들어 이 아래를 공유
# =========================================
Grid = List[List[str]]


def find_manhour_layout(grid: Grid) -> Optional[Tuple[int, Dict[str, int]]]:
    """머리글 행(위 3줄 안)에서 열 위치를 찾는다. 필수 열(코드·담당자·맨아워·참여비율)이 다 있어야 맨아워 표로 인정."""
    for r, row in enumerate(grid[:3]):
        cells = [normalize_for_match(c) for c in row]
        cols: Dict[str, int] = {}
        for key, kw in _HEADER_KEYWORDS.items():
            idx = next((i for i, c in enumerate(cells) if kw in c), None)
            if idx is not None:
                cols[key] = idx
        if all(f in cols for f in _REQUIRED_FIELDS):
            return r, cols
    return None


def parse_manhour_grid(grid: Grid) -> List[dict]:
    """맨아워 표 → 사람 × 프로젝트 행. 표가 아니면 빈 목록.
    - 프로젝트 코드가 세로로 합쳐져(첫 행만 값) 아래 칸이 비면 바로 위 코드를 이어 씀
    - 담당자가 빈 행·'합계' 행은 건너뜀"""
    layout = find_manhour_layout(grid)
    if layout is None:
        return []
    header_row, cols = layout
    out: List[dict] = []
    code = ""

    def cell(row, key):
        i = cols.get(key)
        return normalize_text(row[i]) if i is not None and i < len(row) else ""

    for row in grid[header_row + 1:]:
        person = cell(row, "person")
        this_code = cell(row, "code")
        if this_code:
            code = this_code
        if not person or normalize_for_match(person).lower() in _TOTAL_LABELS:
            continue
        period = cell(row, "period")
        start, end = parse_period(period)
        out.append({
            "code": code, "person": person, "task": cell(row, "task"), "period": period, "start": start, "end": end,
            "mm": parse_number(cell(row, "mm")), "pct": parse_percent(cell(row, "pct")), "note": cell(row, "note"),
        })
    return out


def _pick_latest_stage(values) -> Optional[str]:
    """재무 표 '구분' 칸 값들 중 가장 진행된 단계 — extract_kpi_ppt._pick_latest_stage와 같은 규칙('중간 (상반기)'는 괄호 앞만 봄)."""
    found = [re.sub(r"\s+", "", normalize_text(v).split("(")[0]) for v in values]
    found = [v for v in found if v in _STAGE_RANK]
    return max(found, key=_STAGE_RANK.get) if found else None


def stage_values_from_grid(grid: Grid) -> List[str]:
    """재무 표(머리글에 '구분'·'매출')의 '구분' 칸 값들. 재무 표가 아니면 빈 목록."""
    if not grid:
        return []
    headers = grid[0]
    joined = " ".join(headers)
    if "구분" not in joined or "매출" not in joined:
        return []
    col = next((i for i, h in enumerate(headers) if "구분" in h), 1)
    return [row[col] for row in grid[1:] if col < len(row)]


def project_name_from_texts(texts: Iterable[str]) -> str:
    """슬라이드 글상자의 '프로젝트명 : …' — 재무·KPI 취합엔 없는 프로젝트 이름(2뎁스 표시용)."""
    for t in texts:
        m = _PROJECT_NAME_RE.match(t or "")
        if m:
            return normalize_text(m.group(1))
    return ""


SlideData = Tuple[List[str], List[Grid]]   # (슬라이드의 글상자 글자들, 슬라이드의 표들)


def analyze_slides(slides: Iterable[SlideData]) -> Tuple[Optional[str], List[dict]]:
    """슬라이드들 → (PPT 재무 표 기준 보고단계 또는 None, 맨아워 행들).
    맨아워 슬라이드 = 글에 '맨아워'가 든 슬라이드. 그 안의 표 중 머리글이 맞는 것만 읽는다(같은 키워드가 든 다른 슬라이드의 표는 무해).
    프로젝트명은 같은 슬라이드 글상자에서, 없으면 파일의 다른 슬라이드에서."""
    stage_values: List[str] = []
    found: List[Tuple[str, dict]] = []
    file_name_fallback = ""
    for texts, grids in slides:
        name = project_name_from_texts(texts)
        file_name_fallback = file_name_fallback or name
        for g in grids:
            stage_values += stage_values_from_grid(g)
        if not any(normalize_for_match(SLIDE_KEYWORD) in normalize_for_match(t) for t in texts):
            continue
        for g in grids:
            for rec in parse_manhour_grid(g):
                found.append((name, rec))
    records = []
    for name, rec in found:
        rec["project_name"] = name or file_name_fallback
        records.append(rec)
    return _pick_latest_stage(stage_values), records


# =========================================
# PowerPoint 읽기 — python-pptx 우선, 안 열리면(.ppt·보안 암호화 등) COM
# =========================================
def _pptx_slide_data(slide) -> SlideData:
    texts: List[str] = []
    grids: List[Grid] = []
    for shape in slide.shapes:
        try:
            if shape.has_table:
                t = shape.table
                grids.append([[normalize_text(t.cell(r, c).text) for c in range(len(t.columns))] for r in range(len(t.rows))])
            elif shape.has_text_frame:
                texts.append(shape.text_frame.text)
        except Exception:   # noqa: BLE001 — 깨진 도형 하나가 파일 전체를 막지 않게
            continue
    return texts, grids


def _com_slide_data(slide) -> SlideData:
    texts: List[str] = []
    grids: List[Grid] = []
    for i in range(1, slide.Shapes.Count + 1):
        try:
            shp = slide.Shapes(i)
            if shp.HasTable:
                t = shp.Table
                grid = []
                for r in range(1, t.Rows.Count + 1):
                    row = []
                    for c in range(1, t.Columns.Count + 1):
                        try:
                            row.append(normalize_text(t.Cell(r, c).Shape.TextFrame.TextRange.Text))
                        except Exception:   # noqa: BLE001
                            row.append("")
                    grid.append(row)
                grids.append(grid)
            elif shp.HasTextFrame and shp.TextFrame.HasText:
                texts.append(shp.TextFrame.TextRange.Text)
        except Exception:   # noqa: BLE001
            continue
    return texts, grids


def read_via_pptx(path: Path) -> Tuple[Optional[str], List[dict]]:
    from pptx import Presentation
    prs = Presentation(str(path))
    return analyze_slides(_pptx_slide_data(s) for s in prs.slides)


def read_via_com(path: Path) -> Tuple[Optional[str], List[dict]]:
    """보안 암호화(AIP)·옛 .ppt 등 python-pptx가 못 여는 파일 — 읽기 전용으로 열어 표를 읽는다."""
    if not WIN32_AVAILABLE:
        raise RuntimeError("win32com 없음 — pip install pywin32 필요")
    app = prs = None
    try:
        pythoncom.CoInitialize()
        app = win32com.client.DispatchEx("PowerPoint.Application")
        app.Visible = 1
        prs = app.Presentations.Open(str(path.resolve()), True, False, False)   # ReadOnly, 제목 없음 아님, 창 없음
        return analyze_slides(_com_slide_data(prs.Slides(i)) for i in range(1, prs.Slides.Count + 1))
    finally:
        for closer in ((lambda: prs.Close()) if prs is not None else None, (lambda: app.Quit()) if app is not None else None,
                       pythoncom.CoUninitialize if WIN32_AVAILABLE else None):
            if closer is None:
                continue
            try:
                closer()
            except Exception:   # noqa: BLE001
                pass


def read_ppt(path: Path) -> Tuple[Optional[str], List[dict]]:
    """DRM(SCDSA) 파일은 NAS 원본을 직접 열지 않고 로컬 사본을 연다 — 원본 재암호화 사고(2026-09-23) 방지."""
    drm_copy = _shared.local_copy_if_drm(str(path))
    target = Path(drm_copy) if drm_copy else path
    if drm_copy:
        logger.info(f"[DRM] 보안 문서 감지 → 로컬 사본으로 열기: {path.name}")
    try:
        if target.suffix.lower() == ".pptx":
            try:
                return read_via_pptx(target)
            except Exception as e:   # noqa: BLE001
                logger.warning(f"python-pptx로 못 열어 COM으로 다시 읽음: {path.name} ({e})")
        return read_via_com(target)
    finally:
        if drm_copy:
            Path(drm_copy).unlink(missing_ok=True)


# =========================================
# 파일 목록·메타
# =========================================
def is_valid_ppt(p: Path) -> bool:
    return p.is_file() and not p.name.startswith("~$") and p.suffix.lower() in PPT_EXTENSIONS


def list_candidate_ppt_files(root: Path, max_depth: int = MAX_SEARCH_DEPTH, exclude_names=()) -> List[Path]:
    files: List[Path] = []

    def walk(folder: Path, depth: int):
        if depth > max_depth:
            return
        try:
            for item in folder.iterdir():
                if is_valid_ppt(item):
                    if item.name not in exclude_names:
                        files.append(item)
                elif item.is_dir(follow_symlinks=False):
                    walk(item, depth + 1)
        except Exception as e:   # noqa: BLE001 — 폴더 하나를 못 읽어도 나머지는 계속
            logger.warning(f"폴더 검색 오류 {folder}: {e}")

    walk(root, 0)
    logger.info(f"발견된 PPT 파일: {len(files)}개")
    return files


def extract_report_stage(file_name: str) -> str:
    """파일명 기준 보고단계 — PPT 재무 표에서 단계를 못 찾았을 때만 쓰는 대체값."""
    name = normalize_text(file_name)
    return next((k for k in REPORT_STAGE_KEYWORDS if k in name), "-")


def get_file_meta(path: Path) -> Dict[str, str]:
    st = path.stat()   # 해시는 안 읽음(수십 MB 파일을 NAS에서 매번 읽지 않게) — 같은 파일 판단은 이름·수정시각·크기
    return {
        "파일명": normalize_text(path.name),
        "전체경로": normalize_text(str(path.resolve())),
        "최종수정일시": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
        "파일크기": str(st.st_size),
        "파트명": normalize_text(_shared.part_from_path(str(path), PART_KEYWORDS, FOLDER_PART_MAP)),
        "보고단계": extract_report_stage(path.name),
    }


# =========================================
# 엑셀
# =========================================
def load_or_create_workbook(path: Path, reset: bool = False):
    """결과 엑셀 열기 — 안 열려도 파일을 지우지 않는다(shared.load_output_workbook: 백업·암호화 복원·실패 시 중단)."""
    if path.exists():
        _shared.backup_output_file(str(path))
        wb, _ = _shared.load_output_workbook(str(path), logger.warning, allow_recreate=reset)
        if wb is not None:
            return wb
    wb = Workbook()
    wb.active.title = DATA_SHEET_NAME
    return wb


def sheet(wb, name: str):
    return wb[name] if name in wb.sheetnames else wb.create_sheet(name)


def write_headers(ws, headers: List[str]) -> None:
    for i, h in enumerate(headers, start=1):
        ws.cell(row=1, column=i, value=h)


def history_index(ws) -> Dict[str, Tuple[str, str, str]]:
    """파일명 → (최종수정일시, 파일크기, 처리상태) — 가장 최근 기록."""
    idx: Dict[str, Tuple[str, str, str]] = {}
    for r in range(2, ws.max_row + 1):
        name = normalize_text(ws.cell(row=r, column=1).value)
        if name:
            idx[name] = (normalize_text(ws.cell(row=r, column=3).value), normalize_text(ws.cell(row=r, column=4).value),
                         normalize_text(ws.cell(row=r, column=6).value))
    return idx


def is_unchanged(meta: Dict[str, str], hist: Dict[str, Tuple[str, str, str]]) -> bool:
    h = hist.get(meta["파일명"])
    return bool(h) and h == (meta["최종수정일시"], meta["파일크기"], "처리완료")


def failed_paths(ws) -> List[Path]:
    """처리 이력에서 **가장 최근 기록이 '실패'**인 파일의 경로(지금도 있는 것만) — '실패한 파일만 다시' 용."""
    latest: Dict[str, Tuple[str, str]] = {}
    for r in range(2, ws.max_row + 1):
        name = normalize_text(ws.cell(row=r, column=1).value)
        if name:
            latest[name] = (normalize_text(ws.cell(row=r, column=6).value), normalize_text(ws.cell(row=r, column=2).value))
    return [Path(path) for status, path in latest.values() if status == "실패" and path and Path(path).exists()]


def append_history(ws, meta: Dict[str, str], status: str, message: str) -> None:
    ws.append([meta["파일명"], meta["전체경로"], meta["최종수정일시"], meta["파일크기"], now_str(), status, normalize_text(message)])


def record_to_row(rec: dict, meta: Dict[str, str], stage: str) -> List:
    return [
        rec["code"], rec["project_name"], rec["person"], rec["task"], rec["period"], rec["start"], rec["end"],
        rec["mm"], rec["pct"], rec["note"], meta["파트명"], stage, meta["파일명"], meta["최종수정일시"], now_str(),
    ]


def replace_file_rows(ws, filename: str, rows: List[List]) -> int:
    """그 파일의 기존 행을 지우고 새 행을 넣는다. 지운 행 수를 돌려줌."""
    doomed = [r for r in range(2, ws.max_row + 1) if normalize_text(ws.cell(row=r, column=FILENAME_COL).value) == filename]
    for r in reversed(doomed):
        ws.delete_rows(r)
    for row in rows:
        ws.append(row)
    return len(doomed)


def cleanup_deleted_files(ws, current_names: set) -> int:
    """원본 폴더에 없는 파일의 행을 지운다. 재무·KPI와 같은 안전장치 — 폴더 목록이 비었거나, 행의 절반 넘게 지우게 되면
    목록을 못 읽은 것으로 보고 건너뜀(NAS가 잠깐 안 읽혀도 이력이 통째로 지워지던 경로 차단, 2026-11-10)."""
    doomed = [
        r for r in range(2, ws.max_row + 1)
        if (n := normalize_text(ws.cell(row=r, column=FILENAME_COL).value)) and n not in current_names
    ]
    total = max(ws.max_row - 1, 0)
    if (total and not current_names) or (len(doomed) > 10 and len(doomed) > total * 0.5):
        logger.warning(f"[정리 건너뜀] 원본 폴더 목록이 불완전해 보입니다(파일 {len(current_names)}개, 지울 후보 {len(doomed)}/{total}행)")
        return 0
    for r in reversed(doomed):
        ws.delete_rows(r)
    if doomed:
        logger.info(f"[정리] 취합 시트 {len(doomed)}행 제거 (삭제된 파일)")
    return len(doomed)


# =========================================
# 실행
# =========================================
def process_file(path: Path, meta: Dict[str, str], data_ws, hist_ws) -> bool:
    """파일 1건 — 성공이면 그 파일의 기존 행을 갈아끼우고 이력에 '처리완료'. 실패면 기존 행은 그대로 두고 '실패'만 기록."""
    try:
        ppt_stage, records = read_ppt(path)
    except Exception as e:   # noqa: BLE001
        append_history(hist_ws, meta, "실패", f"{type(e).__name__}: {e}")
        logger.exception(f"파일 처리 실패: {path.name}")
        return False
    stage = ppt_stage or meta["보고단계"]
    if ppt_stage and ppt_stage != meta["보고단계"]:
        logger.warning(f"[단계 불일치] 파일명={meta['보고단계']} / PPT 재무표={ppt_stage} → PPT 기준 사용: {meta['파일명']}")
    rows = [record_to_row(r, meta, stage) for r in records]
    removed = replace_file_rows(data_ws, meta["파일명"], rows)
    append_history(hist_ws, meta, "처리완료", f"추출 {len(rows)}건" if rows else "맨아워 슬라이드(표) 없음")
    logger.info(f"처리 완료: {path.name} — {len(rows)}행 (기존 {removed}행 교체)")
    return True


def run(root_dir: Path = ROOT_DIR, excel_path: Path = TARGET_EXCEL_PATH, only_list: str = "",
        cleanup_only: bool = False, reset: bool = False, force: bool = False, failed_only: bool = False) -> int:
    if not root_dir.exists():
        # 예전 스크립트들처럼 조용히 0으로 끝내면 대시보드에 '완료'로 떠서 추출 안 된 걸 모름(2026-09-30)
        logger.error(f"대상 폴더가 존재하지 않습니다: {root_dir}")
        print(f"[ERROR] 대상 폴더가 존재하지 않습니다: {root_dir}")
        return 1

    wb = load_or_create_workbook(excel_path, reset=reset)
    data_ws, hist_ws = sheet(wb, DATA_SHEET_NAME), sheet(wb, HISTORY_SHEET_NAME)
    write_headers(data_ws, DATA_HEADERS)
    write_headers(hist_ws, HISTORY_HEADERS)

    if cleanup_only:
        names = {normalize_text(p.name) for p in list_candidate_ppt_files(root_dir, exclude_names=[excel_path.name])}
        removed = cleanup_deleted_files(data_ws, names)
        _shared.save_workbook_atomic(wb, str(excel_path))
        print(f"[DONE] 삭제된 파일 정리: 취합 시트 {removed}행 제거")
        return 0

    partial = bool(only_list) or failed_only
    if failed_only:
        paths = failed_paths(hist_ws)
        logger.info(f"[실패 재추출] 처리 이력의 실패 파일 {len(paths)}개만 처리")
    elif only_list:
        lf = Path(only_list)
        paths = [Path(p.strip()) for p in lf.read_text(encoding="utf-8").splitlines() if p.strip()] if lf.exists() else []
        paths = [p for p in paths if p.exists()]
        logger.info(f"[지정 파일] {len(paths)}개만 처리")
    else:
        paths = list_candidate_ppt_files(root_dir, exclude_names=[excel_path.name])
        paths.sort(key=lambda p: p.stat().st_mtime)   # 오래된 것부터

    hist = {} if (partial or force) else history_index(hist_ws)   # 지정·실패 파일, 전체(force)는 건너뛰지 않고 무조건 다시 읽음
    ok = fail = skipped = 0
    handled_since_save = 0
    for p in paths:
        try:
            meta = get_file_meta(p)
        except Exception:   # noqa: BLE001
            logger.exception(f"파일 메타 조회 실패: {p}")
            fail += 1
            continue
        if is_unchanged(meta, hist):
            skipped += 1
            continue
        if process_file(p, meta, data_ws, hist_ws):
            ok += 1
        else:
            fail += 1
        handled_since_save += 1
        if handled_since_save >= CHECKPOINT_EVERY_FILES:   # 제한 시간에 끊겨도 지금까지 읽은 건 남게(2026-11-06 사고 재발 방지)
            _shared.save_workbook_atomic(wb, str(excel_path))
            handled_since_save = 0

    if not partial:
        cleanup_deleted_files(data_ws, {normalize_text(p.name) for p in paths})
    _shared.save_workbook_atomic(wb, str(excel_path))
    total_rows = max(data_ws.max_row - 1, 0)
    logger.info(f"처리 결과: 성공 {ok} / 실패 {fail} / 변경 없어 건너뜀 {skipped} / 취합 {total_rows}행")
    print("[DONE] 작업 완료")
    print(f" - 처리 성공 파일 수: {ok}")
    print(f" - 처리 실패 파일 수: {fail}")
    print(f" - 변경 없어 건너뜀: {skipped}")
    print(f" - 총 데이터 건수: {total_rows}")
    print(f" - 저장 파일: {excel_path}")
    return 0


def main() -> int:
    setup_logging()
    logger.info("=== 맨아워 PowerPoint 데이터 추출 작업 시작 ===")
    return run(
        only_list=os.environ.get("EXTRACT_ONLY_LIST", "").strip(),
        cleanup_only=os.environ.get("EXTRACT_CLEANUP_ONLY", "0") == "1",
        reset=os.environ.get("RESET_OUTPUT_ON_START", "0") == "1",
        force=os.environ.get("FORCE_REPROCESS", "0") == "1",
        failed_only=os.environ.get("EXTRACT_FAILED_ONLY", "0") == "1",
    )


if __name__ == "__main__":
    sys.exit(main())
