"""프로젝트 상세 엑셀 '재무 보고단계' 열 — 재무 이력(2뎁스)에 어떤 보고단계가 있는지(2026-12-15)."""
import io

import pandas as pd
from openpyxl import load_workbook

from perf_export import build_project_detail_xlsx, finance_code_stages, _finance_stages

FIN = pd.DataFrame({
    "project_code": ["E111111111111", "E111111111111", "E111111111111", "E111111111111", "E222222222222", "E333333333333_SW"],
    "stage":        ["완료", "착수", "중간", "중간", "제안", "착수"],
})


def test_stages_are_unique_and_in_report_order():
    st = finance_code_stages(FIN)
    assert st["E111111111111"] == ["착수", "중간", "완료"]          # 입력 순서(완료 먼저)와 상관없이 보고단계 순서, 중간 중복 제거
    assert st["E222222222222"] == ["제안"]


def test_lookup_matches_like_the_screen_and_ignores_placeholders():
    st, cache = finance_code_stages(FIN), {}
    assert _finance_stages("E111111111111", st, cache) == "착수 · 중간 · 완료"
    assert _finance_stages(" E111111111111 ", st, cache) == "착수 · 중간 · 완료"
    assert _finance_stages("생성예정", st, cache) == ""              # 임시 코드는 비움(화면 숫자 배지와 같은 기준)
    assert _finance_stages("E999999999999", st, cache) == ""         # 재무 이력 없음
    assert _finance_stages("E333333333333", st, cache) == "착수"     # 붙여 만든 코드(_SW)도 화면 2뎁스처럼 부분일치


def test_unreadable_or_empty_finance_gives_empty_map():
    assert finance_code_stages(pd.DataFrame()) == {}
    assert finance_code_stages(pd.DataFrame({"project_code": ["E1"]})) == {}


def test_export_has_the_column_before_the_memo_column():
    rows = pd.DataFrame({"project_code": ["E111111111111", "E222222222222", "생성예정"], "progress": ["완료", "제안", "제안"]})
    ws = load_workbook(io.BytesIO(build_project_detail_xlsx(rows, "", fin_stages=finance_code_stages(FIN)))).active
    heads = [c.value for c in ws[5]]
    col = heads.index("재무 보고단계") + 1
    assert heads.index("재무 보고단계") < heads.index("확인 사항")
    got = [ws.cell(r, col).value for r in (6, 7, 8)]
    assert got[:2] == ["착수 · 중간 · 완료", "제안"] and got[2] in (None, "")      # 임시 코드는 빈 칸


def test_export_without_finance_data_still_builds():
    rows = pd.DataFrame({"project_code": ["E111111111111"], "progress": ["완료"]})
    ws = load_workbook(io.BytesIO(build_project_detail_xlsx(rows, ""))).active
    assert ws.cell(6, [c.value for c in ws[5]].index("재무 보고단계") + 1).value in (None, "")


# ── 두 번째 시트 '재무 이력' ────────────────────────────────────────────────

FIN2 = pd.DataFrame({
    "project_code": ["E111111111111", "E111111111111", "E222222222222"],
    "year": ["2026", "2026", "2026"], "part": ["SW", "SW", "PM"],
    "stage": ["착수", "완료", "제안"],
    "revenue": [1000, 900, 500], "expenditure": [700, 0, 300], "direct_cost": [600, 650, 250], "labor_cost": [50, 0, 10],
    "overhead": [20, 0, 5], "operating_profit": [330, 0, 235], "profit_rate": [33.0, 0, 47.0],
    "note": ["", "", ""], "filename": ["a_착수.pptx", "a_완료.pptx", "b_제안.pptx"],
    "processed_at": ["2026-12-01", "2026-12-02", "2026-12-03"], "reflected_at": ["", "", ""],
})


def _two_sheets():
    rows = pd.DataFrame({
        "project_code": ["E111111111111", "생성예정", "E222222222222", "E111111111111"],   # 마지막은 같은 코드 한 번 더
        "project_name": ["프로젝트A", "임시", "프로젝트B", "프로젝트A(2)"], "progress": ["완료"] * 4})
    return load_workbook(io.BytesIO(build_project_detail_xlsx(rows, "", fin_stages=finance_code_stages(FIN2), fin_df=FIN2)))


def test_second_sheet_has_every_finance_row_linked_by_no_and_code():
    wb = _two_sheets()
    assert wb.sheetnames == ["프로젝트 상세", "재무 이력"]
    ws = wb["재무 이력"]
    heads = [c.value for c in ws[1]]
    assert heads[:4] == ["NO.", "프로젝트코드", "프로젝트명", "보고단계"]
    body = [[c.value for c in r] for r in ws.iter_rows(min_row=2)]
    assert [(b[0], b[1], b[2], b[3]) for b in body] == [
        (1, "E111111111111", "프로젝트A", "착수"), (1, "E111111111111", "프로젝트A", "완료"),
        (3, "E222222222222", "프로젝트B", "제안")]              # 임시 코드 제외, 같은 코드는 처음 한 번만(NO.는 1뎁스 시트의 번호)
    rev = heads.index("매출")
    assert [b[rev] for b in body] == [1000, 900, 500]            # 원 단위 그대로


def test_completed_stage_zero_fields_are_blank_but_other_stages_keep_zero():
    ws = _two_sheets()["재무 이력"]
    heads = [c.value for c in ws[1]]
    done = [c.value for c in ws[3]]                               # 완료 행
    assert done[heads.index("지출")] is None and done[heads.index("인건비")] is None and done[heads.index("이익율")] is None
    assert done[heads.index("매출")] == 900 and done[heads.index("직접원가")] == 650   # 완료가 채우는 값은 그대로
    start = [c.value for c in ws[2]]
    assert start[heads.index("지출")] == 700 and start[heads.index("이익율")] == 33.0


def test_no_finance_frame_means_no_second_sheet():
    rows = pd.DataFrame({"project_code": ["E111111111111"], "progress": ["완료"]})
    assert load_workbook(io.BytesIO(build_project_detail_xlsx(rows, ""))).sheetnames == ["프로젝트 상세"]
