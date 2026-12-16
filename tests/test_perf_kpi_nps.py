"""프로젝트 상세 맨 끝 '교육만족도(NPS)' 열 — KPI 취합 '26년 실적(프로젝트)' NPS를 프로젝트코드로 붙임(2026-12-15)."""
import io
import json

import pandas as pd
import pytest
from openpyxl import load_workbook

import kpi
import performance as P
from perf_export import build_project_detail_xlsx
from shared import sort_frame

COLS = ["프로젝트코드", "수행연도", "파트명", "보고단계", "NPS_PJ실적"]


@pytest.fixture
def kpi_rows(monkeypatch):
    """KPI 취합 원본(raw)을 실제 집계 규칙(_build_agg_df)에 통과시켜 dedup 결과로 심는다 — 단계 규칙까지 함께 검증"""
    def load(rows):
        raw = pd.DataFrame(rows, columns=COLS)
        monkeypatch.setattr(kpi, "get_kpi_df", lambda: raw)
        monkeypatch.setattr(kpi, "_kpi_dedup_df", kpi._build_agg_df(raw))
    return load


def test_only_the_completed_report_counts(kpi_rows):
    kpi_rows([
        ["E111111111111", "2026년", "SW", "착수", "70"],
        ["E111111111111", "2026년", "SW", "완료", "80"],
        ["E222222222222", "2026년", "SW", "착수", "65"],          # 완료 보고가 없으면(조기입력) 안 넘김
        ["E333333333333", "2026년", "SW", "중간", "55"],
        ["E444444444444", "2026년", "SW", "완료", "90"],
        ["E444444444444", "2026년", "SW", "추가완료", "40"],       # 추가완료가 더 진행된 단계여도 '완료' 행 값을 씀
    ])
    assert kpi.nps_actual_by_code() == {
        "E111111111111": {"value": 80.0, "stage": "완료"},
        "E444444444444": {"value": 90.0, "stage": "완료"},
    }


def test_completed_report_without_a_value_is_empty_not_filled_from_other_stages(kpi_rows):
    kpi_rows([
        ["E111111111111", "2026년", "SW", "착수", "70"],
        ["E111111111111", "2026년", "SW", "완료", "N"],
    ])
    assert kpi.nps_actual_by_code() == {}


def test_two_completed_rows_take_the_first_one_with_a_value(kpi_rows):
    kpi_rows([
        ["E111111111111", "2026년", "SW", "완료", "N"],
        ["E111111111111", "2026년", "SW", "완료", "72"],
    ])
    assert kpi.nps_actual_by_code() == {"E111111111111": {"value": 72.0, "stage": "완료"}}


def test_empty_zero_hyphen_temp_codes_and_extra_proposal_are_skipped(kpi_rows):
    kpi_rows([
        ["E000000000001", "2026년", "SW", "완료", "N"],
        ["E000000000002", "2026년", "SW", "완료", "0"],
        ["E000000000003", "2026년", "SW", "완료", "-"],
        ["생성예정", "2026년", "SW", "완료", "90"],
        ["E000000000004", "2026년", "SW", "추가제안", "90"],
        ["E000000000005", "2026년", "SW", "완료", "60.9"],
    ])
    assert kpi.nps_actual_by_code() == {"E000000000005": {"value": 60.9, "stage": "완료"}}


def test_year_filter_keeps_only_that_year(kpi_rows):
    kpi_rows([
        ["E111111111111", "2025년", "SW", "완료", "50"],
        ["E222222222222", "2026년", "SW", "완료", "60"],
    ])
    assert set(kpi.nps_actual_by_code(2026)) == {"E222222222222"}
    assert set(kpi.nps_actual_by_code()) == {"E111111111111", "E222222222222"}


def test_rise_mega_codes_keep_their_own_row_value(kpi_rows):
    kpi_rows([[c, "2026년", "SW", "완료", "60.9"] for c in kpi._RISE_MEGA_CODES])
    assert set(kpi.nps_actual_by_code()) == set(kpi._RISE_MEGA_CODES)


def test_completed_codes_include_empty_nps_but_not_other_stages(kpi_rows):
    kpi_rows([
        ["E111111111111", "2026년", "SW", "완료", "N"],            # 완료 보고는 있으나 NPS 미입력 → 포함(화면 미실시)
        ["E222222222222", "2026년", "SW", "착수", "70"],            # 완료 보고 없음 → 제외
        ["E333333333333", "2025년", "SW", "완료", "60"],
        ["생성예정", "2026년", "SW", "완료", "90"],                 # 임시 코드 제외
        ["E444444444444", "2026년", "SW", "추가완료", "90"],        # 정확히 '완료'만
    ])
    assert kpi.nps_completed_codes(2026) == {"E111111111111"}
    assert kpi.nps_completed_codes() == {"E111111111111", "E333333333333"}


def _perf_rows():
    return pd.DataFrame({
        "project_code": ["E111111111111", "E222222222222", "생성예정", " E111111111111 "],
        "progress": ["완료", "완료", "완료", "완료"],
        "operating_profit": [1, 2, 3, 4],
    })


def _patch_kpi(monkeypatch, nps, done=None):
    monkeypatch.setattr(kpi, "nps_actual_by_code", lambda year=None: nps)
    monkeypatch.setattr(kpi, "nps_completed_codes", lambda year=None: set(nps) if done is None else set(done))


def test_attach_maps_by_code_and_leaves_others_empty(monkeypatch):
    _patch_kpi(monkeypatch, {"E111111111111": {"value": 77.5, "stage": "완료"}})
    out = P._attach_kpi_nps(_perf_rows())
    # 빈 칸은 NaN/None — /api/performance/data가 JSON으로 보낼 때 null로 바꿈
    assert [None if pd.isna(v) else v for v in out["kpi_nps"]] == [77.5, None, None, 77.5]
    assert [None if pd.isna(v) else v for v in out["kpi_nps_stage"]] == ["완료", None, None, "완료"]


def test_perf_progress_is_ignored_only_kpi_completion_counts(monkeypatch):
    """실적 엑셀 진행이 '착수'여도 KPI가 완료면 NPS가 붙는다(2026-12-16). KPI에 완료 보고가 없으면 진행이 완료여도 안 붙음"""
    _patch_kpi(monkeypatch, {"E111111111111": {"value": 77.5, "stage": "완료"}})
    rows = _perf_rows()
    rows["progress"] = ["착수", "완료", "완료", "추가완료"]
    out = P._attach_kpi_nps(rows)
    assert [None if pd.isna(v) else v for v in out["kpi_nps"]] == [77.5, None, None, 77.5]
    assert [None if pd.isna(v) else v for v in out["kpi_nps_stage"]] == ["완료", None, None, "완료"]


def test_kpi_completed_without_value_is_marked_done_with_no_score(monkeypatch):
    # 222는 KPI 완료 보고는 있는데 NPS 미입력 → 점수 None + stage '완료'(화면·엑셀 미실시)
    _patch_kpi(monkeypatch, {"E111111111111": {"value": 77.5, "stage": "완료"}}, done={"E111111111111", "E222222222222"})
    out = P._attach_kpi_nps(_perf_rows())
    assert pd.isna(out["kpi_nps"].iloc[1]) and out["kpi_nps_stage"].iloc[1] == "완료"


def test_attach_passes_the_perf_sheet_year(monkeypatch):
    seen = {}
    monkeypatch.setattr(P, "_perf_current_year", 2026)
    monkeypatch.setattr(kpi, "nps_actual_by_code", lambda year=None: seen.setdefault("y", year) and {})
    monkeypatch.setattr(kpi, "nps_completed_codes", lambda year=None: seen.setdefault("y2", year) and set())
    P._attach_kpi_nps(_perf_rows())
    assert seen["y"] == 2026 and seen["y2"] == 2026


def test_attach_survives_unreadable_kpi(monkeypatch):
    def boom(year=None):
        raise RuntimeError("KPI 못 읽음")
    monkeypatch.setattr(kpi, "nps_actual_by_code", boom)
    out = P._attach_kpi_nps(_perf_rows())
    assert out["kpi_nps"].isna().all() and len(out) == 4     # 표는 그대로, 열만 비움


def test_column_filter_and_sort_work_with_missing_values(monkeypatch):
    _patch_kpi(monkeypatch, {
        "E111111111111": {"value": 60.9, "stage": "완료"}, "E222222222222": {"value": 85.0, "stage": "완료"}})
    rows = P._attach_kpi_nps(_perf_rows())
    spec = json.dumps([{"id": "kpi_nps", "type": "number", "unit": "score", "min": 70, "max": None}])
    assert P.apply_column_filters(rows, spec)["project_code"].tolist() == ["E222222222222"]
    spec = json.dumps([{"id": "kpi_nps", "type": "number", "unit": "score", "min": None, "max": 61}])
    assert P.apply_column_filters(rows, spec)["project_code"].str.strip().tolist() == ["E111111111111", "E111111111111"]
    # 값 없는 행은 방향과 상관없이 맨 뒤
    assert sort_frame(rows, "kpi_nps", "desc")["kpi_nps"].tolist()[:1] == [85.0]
    assert sort_frame(rows, "kpi_nps", "asc")["kpi_nps"].tolist()[:2] == [60.9, 60.9]


def test_export_has_the_column(monkeypatch):
    _patch_kpi(monkeypatch, {"E111111111111": {"value": 60.9, "stage": "완료"}}, done={"E111111111111", "E222222222222"})
    rows = P._attach_kpi_nps(_perf_rows())
    rows["progress"] = ["착수", "착수", "완료", "완료"]   # 진행은 안 봄 — 첫 줄은 진행이 착수여도 KPI 완료라 값이 나옴
    ws = load_workbook(io.BytesIO(build_project_detail_xlsx(rows, ""))).active
    heads = [c.value for c in ws[5]]
    col = heads.index("NPS") + 1
    assert heads.index("NPS") < heads.index("확인 사항")
    assert ws.cell(6, col).value == 60.9          # 61로 잘리지 않음
    assert ws.cell(7, col).value == "미실시"      # KPI 완료 보고는 있는데 NPS 미입력 → 미실시
    assert ws.cell(8, col).value == "-"           # KPI에 완료 보고가 없으면 하이픈(진행이 완료여도)
