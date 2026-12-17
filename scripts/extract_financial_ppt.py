import os
import re
import sys
import time
import traceback
from datetime import datetime

import pythoncom
import win32com.client
from dotenv import load_dotenv
from openpyxl import Workbook, load_workbook

import sys as _sys_boot, os as _os_boot
_sys_boot.path.insert(0, _os_boot.path.dirname(_os_boot.path.dirname(_os_boot.path.abspath(__file__))))
import paths as _paths
import shared
from shared import strip_stage_suffix as _shared_strip_stage_suffix, local_copy_if_drm, save_workbook_atomic, save_workbook_retry

load_dotenv()  # .env 파일이 있으면 환경변수로 로드 (없으면 무시)

# 파일 N개 처리할 때마다 결과 엑셀을 중간 저장 — 예전엔 맨 끝에 한 번만 저장해서, 대시보드의 제한 시간(kill)에 걸리면
# 그 실행에서 읽은 결과가 통째로 사라졌음(2026-11-06). 중단돼도 그때까지는 남고 다음 증분 추출이 이어서 함
CHECKPOINT_EVERY_FILES = 10

# =========================
# 설정값
# =========================
# PPT 원본 폴더 — NAS 보고서 수집 폴더로 강제 고정(paths.PPT_SOURCE_DIR). .env·CLI 인수 무시(2026-09-30)
BASE_DIR = _paths.PPT_SOURCE_DIR
# --retry 플래그: AIP 실패 목록만 재처리
# EXTRACT_ONLY_LIST: 대시보드 "실패 파일만 다시 추출"이 넘기는 경로 목록 파일(한 줄에 하나) — 그 파일만 처리.
#   부분 실행이라 --retry와 똑같이 정리(삭제·옛 행 제거) 단계는 건너뜀. AIP 실패 목록 파일은 안 건드림(2026-10-01)
ONLY_LIST = os.environ.get("EXTRACT_ONLY_LIST", "").strip()
RETRY_MODE = "--retry" in sys.argv or bool(ONLY_LIST)
# EXTRACT_REPLACE_FILE_ROWS=1: 대시보드 "선택한 파일만 다시 추출" — 열기에 성공한 파일은 그 파일 이름으로 남은 기존 행을
# 지우고 새로 넣음(덮어쓰기). PPT에서 지운 행·바뀐 코드의 옛 행·지운 비고까지 깨끗이 반영. 열기 실패면 안 지움(2026-10-19)
REPLACE_FILE_ROWS = os.environ.get("EXTRACT_REPLACE_FILE_ROWS", "0") == "1"
# EXTRACT_CLEANUP_ONLY=1: 대시보드 "삭제된 파일 정리" — PPT는 열지 않고, 원본 폴더에 없는 파일의 행·처리이력만 지우고 끝냄.
# 선택·실패 재추출(부분 실행)은 정리 단계를 건너뛰어서, 이름이 바뀌거나 지워진 파일의 옛 행이 안 사라지던 것의 관리자용 해결책(2026-12-09).
# cleanup_deleted_files의 안전장치(폴더 읽기 오류·0개·절반 넘게 삭제 후보)는 그대로 적용
CLEANUP_ONLY = os.environ.get("EXTRACT_CLEANUP_ONLY", "0") == "1"

# 출력 엑셀: 프로젝트 data/ 폴더로 저장
_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
_DATA_DIR   = _paths.DATA_DIR
os.makedirs(_DATA_DIR, exist_ok=True)

TARGET_EXCEL  = _paths.FINANCE_EXCEL_PATH   # paths.py 단일 관리 (.env: EXCEL_PATH)
TARGET_SHEET  = "취합"
HISTORY_SHEET = "처리이력"
# 같은 (코드/연도/파트/구분) 키를 서로 다른 파일이 공유해서 upsert_rows()가 덮어쓸 때마다 기록.
# 이런 파일은 KPI/재무 데이터 이상 배지(app.py /api/data-health)가 "같은 파일명에 양쪽 데이터가
# 있을 때만" 비교해서 놓친다 — 덮어써진 쪽은 자기 이름으로 된 행이 아예 안 남기 때문(2026-09-17 발견)
CONFLICT_SHEET  = "코드충돌"
CONFLICT_HEADERS = ["코드", "연도", "파트", "구분", "기존파일", "신규파일", "발견일시"]
TITLE_KEYWORD = "[내부용①] 재무관점 필수 데이터"
SUPPORTED_EXTENSIONS = {".ppt", ".pptx"}
LOG_FILE       = _paths.FINANCE_LOG_FILE
AIP_FAILED_FILE = _paths.FINANCE_AIP_FAILED  # AIP 실패 기록

EXCLUDE_FILENAMES = {
    "테스트 입니다.pptx",
}

# 프로젝트 코드가 이 값이면 "미배정" 상태로 간주 — 서로 다른 프로젝트가 같은 값을
# 공유해도 충돌(덮어쓰기)하지 않도록 upsert 키에 파일명을 추가로 사용
PLACEHOLDER_CODES = {"", "-", "0", "생성예정", "미정", "tbd", "(생성 필요)", "선정 시 생성 예정"}

# 대괄호 형식 미배정 코드 패턴 — ex) [신규/미생성], [생성예정], [미생성]
# 이런 코드는 여러 파일이 공유할 수 있어서 파일명을 키에 포함해야 충돌을 막음
_PLACEHOLDER_RE = re.compile(r'^\[.*(?:미생성|신규|생성|tbd)\]$', re.IGNORECASE)


def _is_placeholder(code: str) -> bool:
    c = code.strip()
    return c in PLACEHOLDER_CODES or bool(_PLACEHOLDER_RE.match(c))


class AipDecryptError(Exception):
    """AIP 암호화 해제 실패 — 실제 처리 실패로 집계되어야 함."""
    pass

# 기존 데이터 보존 + 증분 업데이트 (새 폴더 추가 시 기존 데이터 유지) — 대시보드 설정
# 화면(⚙ → PPT 데이터 추출)에서 실행 방식을 고르면 app.py가 이 두 값을 env var로 덮어씀
FORCE_REPROCESS = os.environ.get("FORCE_REPROCESS", "0") == "1"
RESET_OUTPUT_ON_START = os.environ.get("RESET_OUTPUT_ON_START", "0") == "1"

PART_KEYWORDS = ["신사업", "PM", "전차", "미모", "AI", "SW", "K뉴딜TF"]

# 폴더명 → 파트명 매핑 (파일명에 키워드 없는 경우 상위 폴더명으로 판단)
FOLDER_PART_MAP = {
    "AI교육파트": "AI",
    "SW교육파트": "SW",
    "교육사업PM파트": "PM",
    "신사업기획파트": "신사업",
    "미래모빌리티교육파트": "미모",
    "전동화&차량개발교육파트": "전차",
    "K뉴딜 아카데미 TF": "K뉴딜TF",
}

OUTPUT_HEADERS = [
    "프로젝트 코드",     # 1
    "연도",             # 2
    "파트명",           # 3
    "구분",             # 4
    "총매출",           # 5
    "지출합계",         # 6
    "직접원가",         # 7
    "직접 인건비",      # 8
    "공통원가/관리비",  # 9
    "경상 이익",        # 10
    "이익율",           # 11 (float, 표시형식 0.00)
    "비고",             # 12
    "원본파일명",       # 13
    "원본수정일시",     # 14
    "반영일시",         # 15
    "미수사유",         # 16 — PPT 내 '★ 미수 사유' 텍스트박스 추출
]

HISTORY_HEADERS = [
    "파일식별키",
    "파일명",
    "전체경로",
    "최종수정일시",
    "파일크기",
    "처리일시",
    "처리상태",
    "메시지",
]

# =========================
# 로그
# =========================
def log(message):
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    line = f"[{timestamp}] {message}"
    try:
        print(line)
    except UnicodeEncodeError:
        enc = sys.stdout.encoding or "utf-8"
        print(line.encode(enc, errors="replace").decode(enc, errors="replace"))
    try:
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


# =========================
# 공통 유틸
# =========================
def now_str():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def file_mtime_str(path):
    return datetime.fromtimestamp(os.path.getmtime(path)).strftime("%Y-%m-%d %H:%M:%S")


def build_file_signature(path):
    name = os.path.basename(path)
    mtime = str(int(os.path.getmtime(path)))
    size = str(os.path.getsize(path))
    return f"{name}|{mtime}|{size}"


def normalize_text(value):
    if value is None:
        return ""
    return str(value).strip()


def clean_cell_value(value):
    """숫자 셀용 — 빈 값과 하이픈을 0으로 변환."""
    text = normalize_text(value)
    text = text.replace("\r", "").replace("\x0b", "\n").replace("\n", " ").strip()
    if text in ("", "-"):
        return "0"
    return text


_NOTE_INVALID_PATTERNS = [
    "[내부용①]", "재무관점 필수 데이터", "※ 세부 항목",
    "직접 인건비", "공통 원가 / 관리비", "경상 이익",
]

def clean_note_value(value):
    """비고 셀용 — 슬라이드 본문·세부항목이 잘못 들어온 경우 제거."""
    text = normalize_text(value)
    text = text.replace("\r", "").replace("\x0b", " ").replace("\n", " ").strip()
    if text in ("", "-"):
        return ""
    # 슬라이드 헤더·세부항목이 통째로 새어들어온 경우만 제거 —
    # "경상 이익" 등은 실제 비고 문장에도 자연스럽게 등장하므로 단순 포함 여부로는 판단하지 않고,
    # 패턴을 제거했을 때 남는 내용이 거의 없는(=텍스트 대부분이 헤더 라벨인) 경우만 걸러낸다.
    stripped = text
    for p in _NOTE_INVALID_PATTERNS:
        stripped = stripped.replace(p, "")
    stripped = stripped.strip(" /·-")
    if len(text) < 80 and len(stripped) < len(text) * 0.3:
        return ""
    # 300자 초과는 실제 비고가 아닐 가능성이 높음
    if len(text) > 300:
        return ""
    return text




def normalize_numeric_text(value):
    """
    숫자 변환 전 공통 정리
    - 쉼표/공백 제거
    - 퍼센트 제거: 5.0% -> 5.0
    - 괄호 음수 처리
    - 문자열 속 첫 숫자 패턴 추출
    """
    text = clean_cell_value(value)

    if text in ("", "-", "0"):
        return "0"

    text = str(text).strip()
    text = text.replace(",", "")
    text = text.replace(" ", "")
    text = text.replace("％", "%")
    text = text.replace("（", "(").replace("）", ")")

    text = text.replace("▲", "-")
    text = text.replace("△", "-")
    text = text.replace("▼", "-")
    text = text.replace("▽", "-")
    text = text.replace("＋", "+")
    text = text.replace("－", "-")

    text = re.sub(r"(?i)%p$", "", text)
    text = re.sub(r"(?i)%$", "", text)
    text = re.sub(r"(?i)percent$", "", text)
    text = re.sub(r"(?i)퍼센트$", "", text)

    if text.startswith("(") and text.endswith(")"):
        text = "-" + text[1:-1]

    match = re.search(r"[-+]?\d+(?:\.\d+)?", text)
    if match:
        return match.group(0)

    return "0"


def to_number(value):
    text = normalize_numeric_text(value)
    try:
        num = float(text)
        if num.is_integer():
            return int(num)
        return num
    except Exception:
        return 0


def to_float(value):
    text = normalize_numeric_text(value)
    try:
        return float(text)
    except Exception:
        log(f"[11열 이익율 변환실패] 원본값={repr(value)} / 정규화값={repr(text)}")
        return 0.0


def safe_str(value):
    return str(clean_cell_value(value))


def is_temp_or_hidden_office_file(filename):
    return filename.startswith("~$")


def is_excluded_file(filename):
    return filename.strip().lower() in {f.lower() for f in EXCLUDE_FILENAMES}


def extract_year_from_filename(filename):
    """
    예:
    [현대자동차] 26년_열에너지통합개발 역량 강화 프로젝트_신사업_[착수].pptx
    -> 2026
    """
    name = os.path.splitext(os.path.basename(filename))[0]

    match = re.search(r"(?<!\d)(\d{2})년(?!\d)", name)
    if match:
        yy = int(match.group(1))
        return 2000 + yy

    match = re.search(r"(?<!\d)(20\d{2})(?!\d)", name)
    if match:
        return int(match.group(1))

    return "-"


def extract_part_from_path(filepath):
    """
    파트명 추출 — 판별 규칙은 shared.part_from_path에 한 곳으로 모았다(KPI 추출과 같은 결과를 내야 함).
    폴더명(번호 접두 제거) → 파일명 "_" 항목 중 파트명과 정확히 같은 것(뒤에서부터) → 이름 끝에 가까운 키워드 → '-'
    """
    return shared.part_from_path(filepath, PART_KEYWORDS, FOLDER_PART_MAP)


# =========================
# 엑셀 초기화 / 로드
# =========================
def ensure_workbook(excel_path):
    # 열기에 실패해도 파일을 지우지 않음 — 예전엔 보안 암호화(AIP)로 안 열리면 '손상'으로 보고 지워서 이력이 통째로 사라졌음(2026-11-10).
    # 백업·암호화 복원은 shared.load_output_workbook. 복원도 못 하면 예외 → 추출 중단(기존 이력 보호). 초기화 추출은 새로 시작
    shared.backup_output_file(excel_path)
    wb, status = shared.load_output_workbook(excel_path, log, allow_recreate=RESET_OUTPUT_ON_START)
    if wb is None:
        wb = Workbook()
        default_ws = wb.active
        wb.remove(default_ws)

    if TARGET_SHEET not in wb.sheetnames:
        ws = wb.create_sheet(TARGET_SHEET)
        ws.append(OUTPUT_HEADERS)

    if HISTORY_SHEET not in wb.sheetnames:
        hs = wb.create_sheet(HISTORY_SHEET)
        hs.append(HISTORY_HEADERS)

    apply_sheet_layout(wb[TARGET_SHEET])
    wb.save(excel_path)
    return wb


def reset_output_sheets(wb):
    """
    기존 저장 데이터 삭제 후 새 규칙으로 전체 재추출
    - 취합 시트: 헤더만 남기고 삭제
    - 처리이력 시트: 헤더만 남기고 삭제
    """
    data_ws = get_or_create_sheet(wb, TARGET_SHEET, OUTPUT_HEADERS)
    history_ws = get_or_create_sheet(wb, HISTORY_SHEET, HISTORY_HEADERS)

    if data_ws.max_row > 1:
        data_ws.delete_rows(2, data_ws.max_row - 1)

    if history_ws.max_row > 1:
        history_ws.delete_rows(2, history_ws.max_row - 1)

    for col_idx, header in enumerate(OUTPUT_HEADERS, start=1):
        data_ws.cell(1, col_idx, header)

    for col_idx, header in enumerate(HISTORY_HEADERS, start=1):
        history_ws.cell(1, col_idx, header)

    apply_sheet_layout(data_ws)
    wb.save(TARGET_EXCEL)


def get_or_create_sheet(wb, sheet_name, headers):
    if sheet_name not in wb.sheetnames:
        ws = wb.create_sheet(sheet_name)
        ws.append(headers)

    ws = wb[sheet_name]

    if ws.max_row == 1 and all(ws.cell(1, c).value is None for c in range(1, len(headers) + 1)):
        for i, h in enumerate(headers, start=1):
            ws.cell(1, i, h)

    if ws.max_row == 1 and ws.cell(1, 1).value is None:
        ws.delete_rows(1, 1)
        ws.append(headers)

    return ws


def apply_sheet_layout(data_ws):
    widths = {
        1: 18,   # 프로젝트 코드
        2: 10,   # 연도
        3: 14,   # 파트명
        4: 14,   # 구분
        5: 14,   # 총매출
        6: 14,   # 지출합계
        7: 14,   # 직접원가
        8: 16,   # 직접 인건비
        9: 20,   # 공통원가/관리비
        10: 14,  # 경상 이익
        11: 12,  # 이익율
        12: 24,  # 비고
        13: 28,  # 원본파일명
        14: 20,  # 원본수정일시
        15: 20,  # 반영일시
        16: 60,  # 미수사유
    }

    for col_idx, width in widths.items():
        col_letter = data_ws.cell(row=1, column=col_idx).column_letter
        data_ws.column_dimensions[col_letter].width = width

    data_ws.freeze_panes = "A2"


def apply_number_formats(data_ws):
    for row_num in range(2, data_ws.max_row + 1):
        data_ws.cell(row=row_num, column=11).number_format = "0.00"


# =========================
# 처리이력 관리
# =========================
def load_processed_signatures(history_ws):
    processed = set()
    for row in history_ws.iter_rows(min_row=2, values_only=True):
        signature = row[0]
        status = row[6] if len(row) >= 7 else None
        if signature and status == "SUCCESS":
            processed.add(signature)
    return processed


def append_history(history_ws, signature, path, status, message=""):
    history_ws.append([
        signature,
        os.path.basename(path),
        path,
        file_mtime_str(path) if os.path.exists(path) else "",
        os.path.getsize(path) if os.path.exists(path) else "",
        now_str(),
        status,
        message,
    ])


# =========================
# 취합 시트 인덱스 관리
# =========================
def strip_stage_suffix(filename):
    """파일명에서 착수/완료/제안 등 단계 표시를 제거해 '같은 프로젝트의 다른 단계 파일'인지
    비교할 수 있는 기준 이름을 만든다. (완전한 판별은 아니고 충돌 경고용 휴리스틱)
    shared.py 공용 구현 사용 — extract_kpi_ppt.py/kpi.py와 같은 기준을 쓰도록 통일
    (예전엔 이 파일이 자체 사본을 따로 들고 있었는데 "(수정)" 괄호 표기를 못 벗기는 버그가
    shared.py에도 똑같이 있었지만 여기 사본은 그마저 "보고" 꼬리도 못 벗겨 더 뒤처져 있었음)"""
    return _shared_strip_stage_suffix(normalize_text(filename))


def make_row_key(code, year, part, gubun, filename):
    """프로젝트 코드가 미배정 상태(생성예정/0/미정 등)면 서로 다른 프로젝트가
    같은 값을 쓰더라도 절대 같은 키로 취급하지 않도록 파일명을 키에 포함시킨다."""
    key_code = normalize_text(code)
    key_year = normalize_text(year)
    key_part = normalize_text(part)
    key_gubun = normalize_text(gubun)
    if _is_placeholder(key_code):
        return (key_code, key_year, key_part, key_gubun, strip_stage_suffix(filename))
    return (key_code, key_year, key_part, key_gubun)


def build_data_index(data_ws):
    index_map = {}
    for row_num in range(2, data_ws.max_row + 1):
        code = data_ws.cell(row=row_num, column=1).value
        year = data_ws.cell(row=row_num, column=2).value
        part = data_ws.cell(row=row_num, column=3).value
        gubun = data_ws.cell(row=row_num, column=4).value
        filename = data_ws.cell(row=row_num, column=13).value
        if normalize_text(code) or normalize_text(gubun):
            index_map[make_row_key(code, year, part, gubun, filename)] = row_num
    return index_map


def cleanup_deleted_files(data_ws, history_ws, base_dir):
    """소스 폴더에서 삭제된 파일의 데이터 행을 취합·처리이력 시트에서 자동 제거."""
    current_filenames = set()
    walk_errors = []
    # os.walk는 못 읽는 폴더를 조용히 건너뜀(NAS 권한·연결 문제) — 오류를 모아 두었다가 목록이 불완전하면 정리를 안 함
    for root, _, files in os.walk(base_dir, onerror=walk_errors.append):
        for name in files:
            if os.path.splitext(name)[1].lower() in SUPPORTED_EXTENSIONS:
                if not is_temp_or_hidden_office_file(name):
                    current_filenames.add(name)

    # 취합 시트 — 아래서 위로 순회해야 인덱스 밀림 없이 삭제 가능
    rows_to_delete = [
        row_num
        for row_num in range(2, data_ws.max_row + 1)
        if normalize_text(data_ws.cell(row=row_num, column=13).value) not in current_filenames
        and normalize_text(data_ws.cell(row=row_num, column=13).value) != ""
    ]
    # 안전장치(2026-11-10): 원본 폴더 목록이 불완전하게 읽힌 것 같으면(오류·0개·행의 절반 넘게 사라짐) 삭제하지 않음 —
    # NAS가 잠깐 안 읽혀도 이력이 통째로 지워지던 경로를 막음. 정말 파일을 많이 지운 거라면 초기화 추출로 정리
    total_rows = max(data_ws.max_row - 1, 0)
    if walk_errors or (total_rows and not current_filenames) or (len(rows_to_delete) > 10 and len(rows_to_delete) > total_rows * 0.5):
        log(f"[정리 건너뜀] 원본 폴더 목록이 불완전해 보입니다(읽기 오류 {len(walk_errors)}건, 파일 {len(current_filenames)}개, "
            f"지울 후보 {len(rows_to_delete)}/{total_rows}행) — 기존 이력은 그대로 둡니다")
        return 0
    for row_num in reversed(rows_to_delete):
        data_ws.delete_rows(row_num)
    if rows_to_delete:
        log(f"[정리] 취합 시트 {len(rows_to_delete)}행 제거 (삭제된 파일)")

    # 처리이력 시트 — 삭제된 파일 signature도 지워야 다음 실행 때 재처리됨
    history_rows_to_delete = [
        row_num
        for row_num in range(2, history_ws.max_row + 1)
        if normalize_text(history_ws.cell(row=row_num, column=2).value) not in current_filenames
        and normalize_text(history_ws.cell(row=row_num, column=2).value) != ""
    ]
    for row_num in reversed(history_rows_to_delete):
        history_ws.delete_rows(row_num)
    if history_rows_to_delete:
        log(f"[정리] 처리이력 {len(history_rows_to_delete)}건 제거")

    return len(rows_to_delete)


def upsert_rows(data_ws, rows, conflict_ws=None):
    index_map = build_data_index(data_ws)
    inserted = 0
    updated = 0

    for row_data in rows:
        key = make_row_key(row_data[0], row_data[1], row_data[2], row_data[3], row_data[12])

        if key in index_map:
            row_num = index_map[key]

            existing_filename = normalize_text(data_ws.cell(row=row_num, column=13).value)
            new_filename = normalize_text(row_data[12])
            if existing_filename and new_filename and \
               strip_stage_suffix(existing_filename) != strip_stage_suffix(new_filename):
                log(
                    f"[경고] 코드 충돌 의심 - 서로 다른 파일이 같은 (코드/연도/파트/구분) 키를 공유함: "
                    f"기존='{existing_filename}' 신규='{new_filename}' 키={key[:4]}"
                )
                if conflict_ws is not None:
                    conflict_ws.append([
                        key[0], key[1], key[2], key[3],
                        existing_filename, new_filename, now_str(),
                    ])

            # 비고(12열)는 새 값이 비어있고 기존 값이 있으면 유지 — 완료본이 착수본보다
            # 먼저 처리되어 비고를 채워둔 뒤, 착수본(비고 공백)이 나중에 덮어써 유실되는 것을 방지
            existing_note = normalize_text(data_ws.cell(row=row_num, column=12).value)
            new_note = normalize_text(row_data[11])
            if existing_note and not new_note:
                log(f"[경고] 비고 유지 - 기존='{existing_note}' 신규='' (파일={new_filename})")
                row_data = list(row_data)
                row_data[11] = existing_note

            # 미수사유(16열)도 동일 — 새 값이 비어있으면 기존 값 유지
            existing_reason = normalize_text(data_ws.cell(row=row_num, column=16).value)
            new_reason = normalize_text(row_data[15]) if len(row_data) > 15 else ""
            if existing_reason and not new_reason:
                row_data = list(row_data)
                if len(row_data) <= 15:
                    row_data.append(existing_reason)
                else:
                    row_data[15] = existing_reason

            for col_idx, value in enumerate(row_data, start=1):
                data_ws.cell(row=row_num, column=col_idx, value=value)
            data_ws.cell(row=row_num, column=11).number_format = "0.00"
            updated += 1
        else:
            data_ws.append(row_data)
            new_row_num = data_ws.max_row
            data_ws.cell(row=new_row_num, column=11).number_format = "0.00"
            index_map[key] = new_row_num
            inserted += 1

    return inserted, updated


def delete_rows_of_file(data_ws, filename):
    """취합 시트에서 원본파일명(13열)이 이 파일인 행을 전부 제거 — '선택한 파일만 다시 추출'(REPLACE_FILE_ROWS)용"""
    target = normalize_text(filename)
    rows = [r for r in range(2, data_ws.max_row + 1)
            if normalize_text(data_ws.cell(row=r, column=13).value) == target]
    for r in reversed(rows):
        data_ws.delete_rows(r)
    return len(rows)


def cleanup_stale_rows(data_ws, all_records):
    """PPT 안의 값(코드·연도·파트·구분)이 수정되면 make_row_key() 결과가 바뀌어 upsert_rows()가
    새 행을 추가하고, 옛 키의 행은 그대로 남는다 — 파일명이 그대로라 cleanup_deleted_files()가
    못 잡는다. (실사례: 코드가 H095600126040001 → H095600126050002 로 정정된 제안 보고서 —
    2026-09-16, 옛 코드 행이 안 지워지고 그대로 남아 KPI/재무 코드 불일치로 발견됨)

    KPI 추출(extract_kpi_ppt.py cleanup_stale_rows)과 동일한 방식 — **이번 실행에서 실제로
    행이 나온 파일**에 한해, 이번 실행이 쓰지 않은 (파일명, 코드, 연도, 파트, 구분) 키의 행을
    제거한다. 추출 실패/데이터 없음으로 행이 하나도 안 나온 파일은 손대지 않아 일시적 실패로
    기존 데이터가 사라지지 않게 한다.
    """
    written_keys = set()
    files_with_records = set()
    for row_data in all_records:
        fname = normalize_text(row_data[12]) if len(row_data) > 12 else ""
        if not fname:
            continue
        files_with_records.add(fname)
        written_keys.add(make_row_key(row_data[0], row_data[1], row_data[2], row_data[3], fname))

    rows_to_delete = []
    for row_num in range(2, data_ws.max_row + 1):
        fname = normalize_text(data_ws.cell(row=row_num, column=13).value)
        if fname not in files_with_records:
            continue
        code = data_ws.cell(row=row_num, column=1).value
        year = data_ws.cell(row=row_num, column=2).value
        part = data_ws.cell(row=row_num, column=3).value
        gubun = data_ws.cell(row=row_num, column=4).value
        key = make_row_key(code, year, part, gubun, fname)
        if key not in written_keys:
            rows_to_delete.append(row_num)
            log(
                f"[정리] 옛 키 행 제거 예정: 행={row_num}, 코드={normalize_text(code)}, "
                f"파트={normalize_text(part)}, 단계={normalize_text(gubun)}, 파일={fname}"
            )

    for row_num in reversed(rows_to_delete):
        data_ws.delete_rows(row_num)
    if rows_to_delete:
        log(f"[정리] 취합 시트 {len(rows_to_delete)}행 제거 (PPT 안에서 값이 바뀐 옛 키)")
    return len(rows_to_delete)


# =========================
# PowerPoint 읽기
# =========================
def get_slide_title_text(slide):
    try:
        if slide.Shapes.HasTitle:
            title_shape = slide.Shapes.Title
            if title_shape is not None and hasattr(title_shape, "TextFrame"):
                return normalize_text(title_shape.TextFrame.TextRange.Text)
    except Exception:
        pass

    texts = []
    try:
        for i in range(1, slide.Shapes.Count + 1):
            shp = slide.Shapes(i)
            try:
                if shp.HasTextFrame and shp.TextFrame.HasText:
                    txt = normalize_text(shp.TextFrame.TextRange.Text)
                    if txt:
                        texts.append(txt)
            except Exception:
                continue
    except Exception:
        pass

    return " ".join(texts)


def extract_missed_bid_reason_from_presentation(presentation):
    """전체 슬라이드에서 '★ 미수 사유' 또는 '미수주 사유/과정' 텍스트박스를 찾아 추출.

    PPT 표(재무 데이터 표)가 아닌 별도 텍스트박스에 담긴 미수 사유를 가져온다.
    여러 형태를 허용:
      - ★ 미수 사유 : ...
      - 미수 사유 : ...
      - 미 수주 과정 : ...
    """
    # "미수" + 선택적공백 + "주" + "사유/과정" 패턴 (★/☆ 등 특수문자 앞에 올 수 있음)
    REASON_RE = re.compile(
        r'[★☆▶►→]?\s*미\s*수\s*(?:주\s*)?(?:사유|과정)\s*[:：]?\s*([\s\S]+)',
        re.IGNORECASE,
    )

    try:
        for slide_idx in range(1, presentation.Slides.Count + 1):
            slide = presentation.Slides(slide_idx)
            for i in range(1, slide.Shapes.Count + 1):
                shp = slide.Shapes(i)
                try:
                    if not shp.HasTextFrame:
                        continue
                    raw = shp.TextFrame.TextRange.Text
                    m = REASON_RE.search(raw)
                    if not m:
                        continue
                    reason = m.group(1)
                    # PPT 단락 구분자(\r, \x0b)를 줄바꿈으로 보존 — 대시보드 모달에서
                    # PPT 텍스트박스와 동일하게 줄바꿈되어 보이도록 함(공백으로 뭉개지 않음)
                    reason = reason.replace("\r\n", "\n").replace("\r", "\n").replace("\x0b", "\n")
                    reason = re.sub(r"[ \t]{3,}", " ", reason)
                    reason = re.sub(r"\n{3,}", "\n\n", reason).strip()
                    if len(reason) > 5:
                        return reason[:2000]  # 최대 2000자
                except Exception:
                    continue
    except Exception:
        pass
    return ""


def extract_first_table_from_slide(slide):
    """슬라이드에서 컬럼이 가장 많은 표를 반환 (재무 표는 항상 열이 많음)."""
    best = None
    best_cols = 0
    for i in range(1, slide.Shapes.Count + 1):
        shp = slide.Shapes(i)
        try:
            if shp.HasTable:
                t = shp.Table
                if t.Columns.Count > best_cols:
                    best_cols = t.Columns.Count
                    best = t
        except Exception:
            continue
    return best


def _read_header_row(table):
    """헤더 행(1행) 텍스트를 0-based 인덱스 dict로 반환."""
    headers = {}
    try:
        for c in range(1, table.Columns.Count + 1):
            try:
                txt = normalize_text(table.Cell(1, c).Shape.TextFrame.TextRange.Text)
                headers[c - 1] = txt
            except Exception:
                headers[c - 1] = ""
    except Exception:
        pass
    return headers


def _find_col(headers, keywords):
    """헤더 dict에서 keyword 중 하나를 포함하는 첫 번째 0-based 인덱스 반환. 없으면 -1."""
    for idx, txt in headers.items():
        if any(kw in txt for kw in keywords):
            return idx
    return -1


def extract_rows_from_table(table, source_file, source_mtime):
    extracted = []

    row_count = table.Rows.Count
    col_count = table.Columns.Count

    if col_count < 10:
        raise ValueError(f"표 컬럼 수가 10개 미만입니다. 현재 컬럼 수: {col_count}")

    read_cols = min(col_count, 15)

    # 헤더 행에서 각 컬럼 위치 탐색
    headers = _read_header_row(table)
    idx_profit    = _find_col(headers, ["경상이익", "영업이익", "경상 이익", "영업 이익"])
    idx_rate      = _find_col(headers, ["이익율", "이익률"])
    idx_note      = _find_col(headers, ["비고"])

    # fallback: 컬럼 수 기반 추정 (구 10열 / 신 11열+)
    has_jaegyungbi = col_count >= 11
    offset = 1 if has_jaegyungbi else 0
    if idx_profit < 0: idx_profit = 7 + offset
    if idx_rate   < 0: idx_rate   = 8 + offset
    if idx_note   < 0: idx_note   = 9 + offset

    source_filename = os.path.basename(source_file)
    extracted_year = extract_year_from_filename(source_filename)
    extracted_part = extract_part_from_path(source_file)  # 폴더명 우선, 파일명 차선

    log(
        f"[헤더 감지] 파일={source_filename} / col_count={col_count} / "
        f"경상이익idx={idx_profit} / 이익율idx={idx_rate} / 비고idx={idx_note} / "
        f"headers={dict(list(headers.items())[:12])}"
    )

    for r in range(2, row_count + 1):
        raw_values = []
        for c in range(1, read_cols + 1):
            cell_text = ""
            try:
                cell = table.Cell(r, c)
                cell_text = cell.Shape.TextFrame.TextRange.Text
            except Exception:
                cell_text = ""
            raw_values.append(cell_text)

        def _get(idx):
            return raw_values[idx] if 0 <= idx < len(raw_values) else ""

        row_data = []

        row_data.append(safe_str(_get(0)))              # 1열: 프로젝트 코드
        row_data.append(extracted_year)                  # 2열: 연도
        row_data.append(extracted_part)                  # 3열: 파트명
        row_data.append(safe_str(_get(1)))              # 4열: 구분
        row_data.append(to_number(_get(2)))             # 5열: 총매출
        row_data.append(to_number(_get(3)))             # 6열: 지출합계
        row_data.append(to_number(_get(4)))             # 7열: 직접원가
        row_data.append(to_number(_get(5)))             # 8열: 직접 인건비
        row_data.append(to_number(_get(6)))             # 9열: 공통원가/관리비
        row_data.append(to_number(_get(idx_profit)))    # 10열: 경상 이익

        raw_rate = _get(idx_rate)
        converted_rate = to_float(raw_rate)
        row_data.append(converted_rate)                  # 11열: 이익율

        raw_note = _get(idx_note)
        note_text = clean_note_value(raw_note)
        log(
            f"[비고 확인] 파일={source_filename} / 행={r} / "
            f"비고idx={idx_note} / 원본={repr(raw_note)} / 변환={repr(note_text)}"
        )
        row_data.append(note_text)

        key_project = normalize_text(row_data[0])
        key_gubun = normalize_text(row_data[3])
        if key_project in ("", "0") and key_gubun in ("", "0"):
            continue

        row_data.append(source_filename)              # 13열: 원본파일명
        row_data.append(source_mtime)                 # 14열: 원본수정일시
        row_data.append(now_str())                    # 15열: 반영일시

        extracted.append(row_data)

    return extracted


def is_aip_encrypted(ppt_path):
    """OLE2 시그니처(AIP 암호화) 여부 확인."""
    try:
        with open(ppt_path, "rb") as f:
            return f.read(8) == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
    except Exception:
        return False


def save_as_unprotected(ppt_app, ppt_path, record_path=None):
    """AIP 암호화 파일을 win32com으로 열어 보호 없는 임시 .pptx로 저장.
    SaveAs 실패 시 슬라이드 복붙 방식으로 fallback.
    임시 파일은 로컬 temp 폴더에 생성. 실패 시 None 반환."""
    import tempfile
    tmp_fd, tmp_path = tempfile.mkstemp(suffix=".pptx", prefix="fin_aip_")
    os.close(tmp_fd)
    os.unlink(tmp_path)
    prs = None
    try:
        prs = ppt_app.Presentations.Open(ppt_path, True, False, False)
        # 1차: SaveAs 시도
        try:
            prs.SaveAs(tmp_path, 24)
            log(f"  [AIP] SaveAs 성공: {os.path.basename(tmp_path)}")
            return tmp_path
        except Exception:
            pass

        # 2차: 빈 프레젠테이션에 슬라이드 복붙
        log(f"  [AIP] SaveAs 실패 -> 슬라이드 복붙 방식 시도")
        new_prs = ppt_app.Presentations.Add(WithWindow=False)
        try:
            for i in range(1, prs.Slides.Count + 1):
                prs.Slides(i).Copy()
                new_prs.Slides.Paste()
            new_prs.SaveAs(tmp_path, 24)
            log(f"  [AIP] 복붙 방식 성공: {os.path.basename(tmp_path)}")
            return tmp_path
        except Exception as e2:
            log(f"  [AIP] 복붙 방식도 실패: {e2}")
            # 실패 목록 기록 — --retry 로 재처리 가능
            with open(AIP_FAILED_FILE, "a", encoding="utf-8") as f:
                f.write((record_path or ppt_path) + "\n")
            log(f"  [AIP] 실패 목록에 기록됨: {AIP_FAILED_FILE}")
            return None
        finally:
            try: new_prs.Close()
            except: pass

    except Exception as e:
        log(f"  [AIP] 파일 열기 실패: {e}")
        with open(AIP_FAILED_FILE, "a", encoding="utf-8") as f:
            f.write((record_path or ppt_path) + "\n")
        return None
    finally:
        if prs is not None:
            try:
                prs.Close()
            except Exception:
                pass


def open_presentation_with_retry(ppt_app, ppt_path, max_retries=3, wait_seconds=3):
    """PowerPoint가 직전 파일(특히 AIP 변환) 처리 직후 일시적으로 E_FAIL(-2147467259)을 내는 경우가 있어
    간격을 두고 재시도 — 2026-10-01 정상 pptx가 1초 간격 2회 만에 실패 처리됨(2회·1초 → 3회·3초)"""
    last_error = None
    for attempt in range(1, max_retries + 1):
        try:
            return ppt_app.Presentations.Open(ppt_path, True, False, False)
        except Exception as e:
            last_error = e
            if attempt < max_retries:
                log(f"프레젠테이션 열기 재시도 {attempt}/{max_retries - 1}: {ppt_path}")
                time.sleep(wait_seconds)
            else:
                raise last_error


def extract_financial_rows_from_ppt(ppt_app, ppt_path):
    rows_all = []
    presentation = None
    tmp_path = None
    drm_copy = None

    try:
        # DRM 파일은 NAS 원본을 직접 열지 않고 로컬 사본을 연다(원본 재암호화 방지) — 이하 처리는 사본 기준
        drm_copy = local_copy_if_drm(ppt_path)
        source_path = drm_copy or ppt_path
        if drm_copy:
            log(f"  [DRM] 보안 문서 감지 -> 로컬 사본으로 열기: {os.path.basename(ppt_path)}")

        # AIP 암호화 파일은 보호 없는 임시 파일로 변환 후 처리
        if is_aip_encrypted(source_path):
            log(f"  [AIP] 암호화 감지 -> 임시 파일로 변환: {os.path.basename(ppt_path)}")
            tmp_path = save_as_unprotected(ppt_app, source_path, record_path=ppt_path)
            if tmp_path is None:
                log(f"  [AIP] 변환 실패 -> 건너뜀: {ppt_path}")
                raise AipDecryptError(f"AIP 복호화 실패: {os.path.basename(ppt_path)}")
            actual_path = tmp_path
        else:
            actual_path = source_path

        presentation = open_presentation_with_retry(ppt_app, actual_path)
        src_mtime = file_mtime_str(ppt_path)  # 원본 파일 기준 mtime 유지

        # 미수 사유는 프레젠테이션 전체를 한 번만 스캔 (재무 표 슬라이드와 다른 슬라이드에 있을 수 있음)
        missed_bid_reason = extract_missed_bid_reason_from_presentation(presentation)
        if missed_bid_reason:
            log(f"  [미수사유] 발견 ({len(missed_bid_reason)}자): {missed_bid_reason[:60]}…")

        for slide_idx in range(1, presentation.Slides.Count + 1):
            slide = presentation.Slides(slide_idx)
            title_text = get_slide_title_text(slide)

            if TITLE_KEYWORD not in title_text:
                continue

            table = extract_first_table_from_slide(slide)
            if table is None:
                log(f"표 없음 - 파일: {ppt_path}, 슬라이드: {slide_idx} / 키워드: {TITLE_KEYWORD}")
                continue

            slide_rows = extract_rows_from_table(table, ppt_path, src_mtime)
            for row in slide_rows:
                row.append(missed_bid_reason)   # 16열: 미수사유
            rows_all.extend(slide_rows)

        return rows_all

    finally:
        if presentation is not None:
            try:
                presentation.Close()
            except Exception:
                pass
        for p in (tmp_path, drm_copy):
            if p and os.path.exists(p):
                try:
                    os.remove(p)
                except Exception:
                    pass


# =========================
# 파일 탐색
# =========================
def find_target_ppt_files(base_dir, processed_signatures):
    candidates = []
    excluded_count = 0

    for root, _, files in os.walk(base_dir):
        for name in files:
            if is_temp_or_hidden_office_file(name):
                continue

            ext = os.path.splitext(name)[1].lower()
            if ext not in SUPPORTED_EXTENSIONS:
                continue

            full_path = os.path.join(root, name)

            if os.path.abspath(full_path).lower() == os.path.abspath(TARGET_EXCEL).lower():
                continue

            if is_excluded_file(name):
                log(f"[제외] 제외 파일명 목록에 포함되어 건너뜀: {full_path}")
                excluded_count += 1
                continue

            signature = build_file_signature(full_path)

            if not FORCE_REPROCESS and signature in processed_signatures:
                continue

            candidates.append(full_path)

    candidates.sort(key=lambda x: os.path.getmtime(x), reverse=True)

    if excluded_count > 0:
        log(f"[제외 요약] 제외된 파일 수: {excluded_count}개")

    return candidates


# =========================
# PowerPoint 앱
# =========================
def create_powerpoint_app():
    app = win32com.client.DispatchEx("PowerPoint.Application")
    app.Visible = 1
    time.sleep(1)
    return app


# =========================
# 메인 처리
# =========================
def main():
    if not os.path.isdir(BASE_DIR):
        log(f"[오류] 대상 폴더를 찾을 수 없습니다: {BASE_DIR}")
        log("[안내] 이 PC에서 파일 탐색기로 \\10.206.32.3 에 한 번 접속(로그인)했는지, 폴더 권한이 있는지 확인하세요")
        return 1

    try:
        wb = ensure_workbook(TARGET_EXCEL)
    except Exception as e:
        log(f"[오류] 대상 엑셀 파일을 열거나 생성할 수 없습니다: {e}")
        return 1

    if RESET_OUTPUT_ON_START:
        log("[초기화] 기존 저장 데이터 삭제 후 전체 재추출을 시작합니다.")
        reset_output_sheets(wb)

    data_ws = get_or_create_sheet(wb, TARGET_SHEET, OUTPUT_HEADERS)
    history_ws = get_or_create_sheet(wb, HISTORY_SHEET, HISTORY_HEADERS)
    conflict_ws = get_or_create_sheet(wb, CONFLICT_SHEET, CONFLICT_HEADERS)
    apply_sheet_layout(data_ws)

    if CLEANUP_ONLY:
        removed = cleanup_deleted_files(data_ws, history_ws, BASE_DIR)
        wb.save(TARGET_EXCEL)
        log(f"[완료] 삭제된 파일 정리: 취합 시트 {removed}행 제거 (PPT는 열지 않음)")
        return 0

    # 소스 폴더에 없는 파일 데이터 자동 정리 (파일 삭제 시 엑셀에도 반영)
    if not RETRY_MODE:
        cleanup_deleted_files(data_ws, history_ws, BASE_DIR)
        wb.save(TARGET_EXCEL)

    processed_signatures = load_processed_signatures(history_ws)

    # --retry: aip_failed.txt에 기록된 파일만 재처리
    if RETRY_MODE:
        list_file = ONLY_LIST or AIP_FAILED_FILE
        if not os.path.exists(list_file):
            log("[retry] 실패 목록 파일이 없습니다. 먼저 일반 실행으로 추출하세요.")
            return
        with open(list_file, encoding="utf-8") as f:
            target_files = [p.strip() for p in f if p.strip() and os.path.exists(p.strip())]
        log(f"[retry] {'지정된 실패 파일' if ONLY_LIST else 'AIP 실패 목록'} {len(target_files)}개 재처리 시작")
        # 성공한 파일만 제거 — 재실패 파일은 목록에 남김
        _retry_remaining = list(target_files)
    else:
        target_files = find_target_ppt_files(BASE_DIR, processed_signatures)

    if not target_files:
        apply_number_formats(data_ws)
        wb.save(TARGET_EXCEL)
        log("[완료] 처리할 신규/변경 PowerPoint 파일이 없습니다.")
        return 0

    # 이번 실행에서 재처리되는 파일이 연관된 옛 충돌 기록만 제거 — 재무는 변경분만 증분
    # 재처리라, 전체를 매번 비우면 이번에 안 건드린 파일의 충돌 기록이 같이 사라짐(오탐 방지).
    # 재처리되는 파일 쪽만 지우고 새로 평가 → 해소됐으면 재등록 안 되고, 여전하면 다시 기록됨
    target_basenames = {os.path.basename(p) for p in target_files}
    conflict_rows_to_delete = [
        r for r in range(2, conflict_ws.max_row + 1)
        if conflict_ws.cell(r, 5).value in target_basenames or conflict_ws.cell(r, 6).value in target_basenames
    ]
    for r in reversed(conflict_rows_to_delete):
        conflict_ws.delete_rows(r)

    pythoncom.CoInitialize()
    ppt_app = None

    total_files = 0
    total_success_files = 0
    total_fail_files = 0
    total_inserted = 0
    total_updated = 0
    total_extracted = 0
    all_extracted_records = []  # cleanup_stale_rows용 — 이번 실행에서 실제로 나온 행 전부

    try:
        ppt_app = create_powerpoint_app()
        log(f"[시작] 처리 대상 파일 수: {len(target_files)}")
        log(f"[시작] 추출 키워드: {TITLE_KEYWORD}")
        log(f"[시작] 제외 파일명 목록: {', '.join(EXCLUDE_FILENAMES) if EXCLUDE_FILENAMES else '없음'}")
        log(f"[시작] 파트명 키워드 목록: {', '.join(PART_KEYWORDS)}")
        log(f"[시작] 출력 파일: {TARGET_EXCEL}")

        for ppt_path in target_files:
            # 중간 저장 — 이번에 처리 끝낸 파일(total_files개)의 행·이력이 한 묶음으로 들어간 시점(파일 하나는 항상 끝까지 처리한 뒤)
            if total_files and total_files % CHECKPOINT_EVERY_FILES == 0:
                try:
                    save_workbook_atomic(wb, TARGET_EXCEL)
                    log(f"[중간 저장] {total_files}/{len(target_files)}개 처리")
                except Exception as e:
                    log(f"[경고] 중간 저장 실패(계속 진행): {type(e).__name__}: {e}")
            signature = build_file_signature(ppt_path)
            total_files += 1

            try:
                log(f"[처리중] {ppt_path}")
                extracted_rows = extract_financial_rows_from_ppt(ppt_app, ppt_path)

                if REPLACE_FILE_ROWS:
                    removed = delete_rows_of_file(data_ws, os.path.basename(ppt_path))
                    if removed:
                        log(f"  └ [덮어쓰기] 이 파일의 기존 행 {removed}개 제거 후 새로 반영")

                if not extracted_rows:
                    append_history(
                        history_ws,
                        signature,
                        ppt_path,
                        "SUCCESS",
                        f"조건에 맞는 '{TITLE_KEYWORD}' 표 데이터 없음"
                    )
                    total_success_files += 1
                    log("  └ 추출 데이터 없음")
                    continue

                inserted, updated = upsert_rows(data_ws, extracted_rows, conflict_ws)
                all_extracted_records.extend(extracted_rows)
                total_inserted += inserted
                total_updated += updated
                total_extracted += len(extracted_rows)
                total_success_files += 1

                append_history(
                    history_ws,
                    signature,
                    ppt_path,
                    "SUCCESS",
                    f"추출 {len(extracted_rows)}건 / 추가 {inserted}건 / 갱신 {updated}건"
                )

                log(f"  └ 추출 {len(extracted_rows)}건 / 추가 {inserted}건 / 갱신 {updated}건")

            except Exception as e:
                total_fail_files += 1
                err_msg = f"{type(e).__name__}: {e}"
                append_history(history_ws, signature, ppt_path, "FAIL", err_msg)
                log(f"  └ 오류: {err_msg}")
                log(traceback.format_exc())
                # retry 모드: 재실패 파일은 목록에 유지
                if RETRY_MODE and ppt_path in _retry_remaining:
                    pass  # 목록에 그대로 남김
            else:
                # 성공 시 retry 목록에서 제거
                if RETRY_MODE:
                    _retry_remaining = [p for p in _retry_remaining if p != ppt_path]

        # retry 모드: 최종 실패 파일 목록 다시 저장(대시보드 지정 목록 실행은 AIP 목록을 안 건드림)
        if RETRY_MODE and not ONLY_LIST:
            with open(AIP_FAILED_FILE, "w", encoding="utf-8") as f:
                for p in _retry_remaining:
                    f.write(p + "\n")
            if _retry_remaining:
                log(f"[retry] 재실패 {len(_retry_remaining)}개 → {AIP_FAILED_FILE} 에 유지")
            else:
                log("[retry] 모든 파일 처리 완료 — 실패 목록 초기화")

        stale_removed = 0
        if not RETRY_MODE:
            stale_removed = cleanup_stale_rows(data_ws, all_extracted_records)

        apply_number_formats(data_ws)
        apply_sheet_layout(data_ws)
        # 결과 엑셀이 잠깐 잠겨 있으면(보안 에이전트 등) 몇 번 다시 시도 — 한 번에 죽으면 이번 추출 결과가 사라짐(2026-12-17 KPI에서 발생)
        save_workbook_retry(wb, TARGET_EXCEL, attempts=12, delay=5.0, log=log)

        log("[완료]")
        log(f"- 전체 파일 수: {total_files}")
        log(f"- 성공 파일 수: {total_success_files}")
        log(f"- 실패 파일 수: {total_fail_files}")
        log(f"- 총 추출 건수: {total_extracted}")
        log(f"- 추가 건수: {total_inserted}")
        log(f"- 갱신 건수: {total_updated}")
        log(f"- 정리(옛 키 제거) 건수: {stale_removed}")
        log(f"- 결과 파일: {TARGET_EXCEL}")
        log(f"- 로그 파일: {LOG_FILE}")

        return 0

    finally:
        try:
            apply_number_formats(data_ws)
            wb.save(TARGET_EXCEL)
        except Exception:
            pass

        if ppt_app is not None:
            try:
                ppt_app.Quit()
            except Exception:
                pass

        pythoncom.CoUninitialize()


if __name__ == "__main__":
    sys.exit(main())
