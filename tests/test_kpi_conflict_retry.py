"""KPI 선택·실패 재추출(RETRY_MODE)도 다시 처리하는 파일의 옛 '코드충돌' 기록은 지운다(2026-12-16).

예전엔 일반 실행만 시트를 비워, 코드를 고쳐 '선택' 추출해도 옛 충돌이 남아 빨간 "!"가 안 사라졌음."""
import importlib.util
from pathlib import Path

from openpyxl import Workbook

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("_kpi_conflict_under_test", ROOT / "scripts" / "extract_kpi_ppt.py")
k = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(k)


def _sheet(rows):
    ws = Workbook().active
    ws.append(k.CONFLICT_HEADERS)
    for r in rows:
        ws.append(r)
    return ws


def _left(ws):
    return [[c.value for c in row] for row in ws.iter_rows(min_row=2)]


def test_drops_only_rows_naming_a_reprocessed_file():
    ws = _sheet([
        ["E1", "2026년", "완료", "A_완료.pptx", "B_완료.pptx", "t"],   # B가 기존·신규 어느 쪽이든 지움
        ["E2", "2026년", "완료", "C_완료.pptx", "A_완료.pptx", "t"],
        ["E3", "2026년", "착수", "X_착수.pptx", "Y_착수.pptx", "t"],   # 이번에 안 건드린 파일의 기록은 유지
    ])
    assert k.drop_conflict_rows_for_files(ws, ["A_완료.pptx"]) == 2
    assert _left(ws) == [["E3", "2026년", "착수", "X_착수.pptx", "Y_착수.pptx", "t"]]


def test_nothing_to_drop_and_empty_sheet():
    ws = _sheet([["E3", "2026년", "착수", "X.pptx", "Y.pptx", "t"]])
    assert k.drop_conflict_rows_for_files(ws, ["Z.pptx", ""]) == 0
    assert len(_left(ws)) == 1
    assert k.drop_conflict_rows_for_files(_sheet([]), ["Z.pptx"]) == 0
