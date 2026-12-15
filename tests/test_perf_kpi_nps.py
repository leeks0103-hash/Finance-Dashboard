"""프로젝트 상세 맨 끝 '교육만족도(NPS)' 열 — KPI 취합 '26년 실적(프로젝트)' NPS를 프로젝트코드로 붙임(2026-12-15)."""
import io
import json

import pandas as pd
import pytest
from openpyxl import load_workbook

import finance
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


def test_most_advanced_stage_value_is_used(kpi_rows):
    kpi_rows([
        ["E111111111111", "2026년", "SW", "착수", "70"],
        ["E111111111111", "2026년", "SW", "완료", "80"],
    ])
    assert kpi.nps_actual_by_code() == {"E111111111111": {"value": 80.0, "stage": "완료"}}


def test_same_rule_as_kpi_summary_latest_stage_empty_means_no_value(kpi_rows):
    # 가장 진행된 단계(완료)가 미입력이면 이전 단계(착수) 값을 끌어오지 않는다 — KPI 집계와 같은 숫자
    kpi_rows([
        ["E111111111111", "2026년", "SW", "착수", "70"],
        ["E111111111111", "2026년", "SW", "완료", "N"],
    ])
    assert kpi.nps_actual_by_code() == {}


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


@pytest.fixture(autouse=True)
def finance_done(monkeypatch):
    """재무 이력에 '완료' 보고가 있는 코드 — 기본은 테스트에서 쓰는 두 코드 모두 완료. 테스트가 finance_done.codes로 바꿈"""
    state = {"codes": ["E111111111111", "E222222222222"], "stage": "완료"}
    monkeypatch.setattr(finance, "get_df", lambda: pd.DataFrame({"project_code": state["codes"], "stage": state["stage"]}))
    return state


def _perf_rows():
    return pd.DataFrame({
        "project_code": ["E111111111111", "E222222222222", "생성예정", " E111111111111 "],
        "operating_profit": [1, 2, 3, 4],
    })


def test_attach_maps_by_code_and_leaves_others_empty(monkeypatch):
    monkeypatch.setattr(kpi, "nps_actual_by_code", lambda year=None: {"E111111111111": {"value": 77.5, "stage": "중간"}})
    out = P._attach_kpi_nps(_perf_rows())
    # 빈 칸은 NaN/None — /api/performance/data가 JSON으로 보낼 때 null로 바꿈
    assert [None if pd.isna(v) else v for v in out["kpi_nps"]] == [77.5, None, None, 77.5]
    assert [None if pd.isna(v) else v for v in out["kpi_nps_stage"]] == ["중간", None, None, "중간"]


def test_only_projects_with_a_finance_completion_report_get_nps(monkeypatch, finance_done):
    monkeypatch.setattr(kpi, "nps_actual_by_code", lambda year=None: {
        "E111111111111": {"value": 77.5, "stage": "완료"}, "E222222222222": {"value": 80.0, "stage": "착수"}})
    finance_done["codes"] = ["E111111111111"]                       # 222는 재무 이력에 완료 보고가 없음
    out = P._attach_kpi_nps(_perf_rows())
    assert [None if pd.isna(v) else v for v in out["kpi_nps"]] == [77.5, None, None, 77.5]
    assert out["kpi_nps_stage"].iloc[1] is None or pd.isna(out["kpi_nps_stage"].iloc[1])


def test_other_finance_stages_do_not_count_as_completed(monkeypatch, finance_done):
    monkeypatch.setattr(kpi, "nps_actual_by_code", lambda year=None: {"E111111111111": {"value": 77.5, "stage": "완료"}})
    for stage in ("착수", "중간", "추가완료"):
        finance_done["stage"] = stage
        assert P._attach_kpi_nps(_perf_rows())["kpi_nps"].isna().all(), stage


def test_unreadable_finance_leaves_the_column_empty(monkeypatch):
    monkeypatch.setattr(kpi, "nps_actual_by_code", lambda year=None: {"E111111111111": {"value": 77.5, "stage": "완료"}})
    def boom():
        raise RuntimeError("재무 못 읽음")
    monkeypatch.setattr(finance, "get_df", boom)
    assert P._attach_kpi_nps(_perf_rows())["kpi_nps"].isna().all()


def test_attach_passes_the_perf_sheet_year(monkeypatch):
    seen = {}
    monkeypatch.setattr(P, "_perf_current_year", 2026)
    monkeypatch.setattr(kpi, "nps_actual_by_code", lambda year=None: seen.setdefault("y", year) and {})
    P._attach_kpi_nps(_perf_rows())
    assert seen["y"] == 2026


def test_attach_survives_unreadable_kpi(monkeypatch):
    def boom(year=None):
        raise RuntimeError("KPI 못 읽음")
    monkeypatch.setattr(kpi, "nps_actual_by_code", boom)
    out = P._attach_kpi_nps(_perf_rows())
    assert out["kpi_nps"].isna().all() and len(out) == 4     # 표는 그대로, 열만 비움


def test_column_filter_and_sort_work_with_missing_values(monkeypatch):
    monkeypatch.setattr(kpi, "nps_actual_by_code", lambda year=None: {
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
    monkeypatch.setattr(kpi, "nps_actual_by_code", lambda year=None: {"E111111111111": {"value": 60.9, "stage": "완료"}})
    rows = P._attach_kpi_nps(_perf_rows())
    ws = load_workbook(io.BytesIO(build_project_detail_xlsx(rows, ""))).active
    heads = [c.value for c in ws[5]]
    col = heads.index("NPS") + 1
    assert heads.index("NPS") < heads.index("확인 사항")
    assert ws.cell(6, col).value == 60.9          # 61로 잘리지 않음
    assert ws.cell(7, col).value is None          # KPI에 없으면 빈 칸
