"""실적 엑셀 양식이 바뀌어도 사람 손 없이 따라가기 — 새 열 자동 추가(extra__)·열 끼어듦/순서 뒤바뀜 복구·전면 개편 시 멈춤 (2026-12-16).

합성 xlsx(openpyxl)로 실제 10월 집계 시트와 같은 배치(머리글 11~12행, 데이터 13행~, 매출행+원가행 2행)를 만든다.
운영 data/ 파일은 안 건드림 — 상태·학습 맵·기준 스냅샷 경로를 전부 tmp_path로 바꿔치기한다.
"""
import json

import pandas as pd
import pytest
from openpyxl import Workbook

import perf_autoupdate as pa
import performance as P

N_PAIRS = 60   # validate()가 매출행 50개 이상을 요구
SHEET = "2026년 (10월 집계)"            # 코드에 맵(_PERF_COL_MAP_OCT)이 있는 시트
NEW_SHEET = "2026년 (11월 집계)"        # 처음 보는 시트 이름 — 자동 정렬 경로


def _make_workbook(path, sheet=SHEET, pos=None, extras=(), labels=None):
    """pos: 원래 열 번호 → 새 열 번호(없으면 그대로). extras: [(열 번호, 머리글, 값)] — 새로 생긴 열.
    labels: 원래 열 번호 → 머리글(없으면 H<번호>). 매핑 안 된 열(옛 보조 열)에도 머리글을 둬서 실제 시트처럼 만듦"""
    cmap = P._PERF_COL_MAP_OCT
    idx = {name: i for i, name in cmap.items()}
    width = max(cmap) + 1
    pos = pos or {}
    new_of = lambda i: pos.get(i, i)   # noqa: E731
    wb = Workbook()
    ws = wb.active
    ws.title = sheet

    def put(row, i, value):
        ws.cell(row=row, column=new_of(i) + 1, value=value)

    for i in range(width):
        put(12, i, (labels or {}).get(i, f"H{i}"))
    for col, label, _ in extras:
        ws.cell(row=12, column=col + 1, value=label)

    r = 13
    for p in range(N_PAIRS):
        common = {"team": "SW팀" if p % 3 else "기획팀", "part": "① 파트가" if p % 2 == 0 else "② 파트나", "use_yn": "사용",
                  "progress": "착수", "project_code": f"E{p:010d}01", "project_name": f"프로젝트{p}", "manager": "담당"}
        rev = dict(common, category="매출", plan_initial=100.0, jun_check_total=120.0, plan_diff_amount=20.0, profit_gross=70.0,
                   cost_direct=50.0, cost_labor=10.0, cost_overhead=5.0, cost_mgmt=8.0, operating_profit=47.0, profit_rate_raw=47 / 120)
        cost = dict(common, category="원가", plan_initial=40.0, jun_check_total=50.0, plan_diff_amount=10.0)
        for rec, months in ((rev, [10.0] * 12), (cost, [4.0] * 10 + [5.0, 5.0])):
            for name, val in rec.items():
                put(r, idx[name], val)
            for m, v in enumerate(months):
                put(r, idx[f"chk_m{m + 1:02d}"], v)
            for col, _, value in extras:
                ws.cell(row=r, column=col + 1, value=value)
            r += 1
    wb.save(path)


@pytest.fixture
def iso(tmp_path, monkeypatch):
    monkeypatch.setattr(pa, "_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(pa, "STATUS_PATH", str(tmp_path / "status.json"))
    monkeypatch.setattr(pa, "REF_PATH", str(tmp_path / "ref.json"))
    monkeypatch.setattr(P, "PERF_LEARNED_MAPS_PATH", str(tmp_path / "learned.json"))
    monkeypatch.setattr(pa, "ai_summary", lambda *a, **k: "")
    monkeypatch.setattr(pa, "ai_fill_missing", lambda *a, **k: {})   # 네트워크(H-chat) 금지
    return tmp_path


def _baseline(tmp_path):
    """지난달 정상 파일 — 기준 머리글 스냅샷이 저장됨. 파일은 치워 둠(직전 파일이 없어도 따라가야 함)"""
    base = tmp_path / "base.xlsx"
    _make_workbook(base)
    st = pa.prepare(str(base), None)[4]
    assert st["ok"] and st["method"] == "기존 매핑"
    base.unlink()


class TestNewColumnsAreAddedAutomatically:
    def test_column_appended_at_the_end_of_a_known_sheet(self, iso):
        """열 번호 맨 끝에 덧붙은 열 — 기존 맵으로 그대로 읽히지만(검증 통과) 새 열은 '추가 열'로 같이 읽음"""
        _baseline(iso)
        f = iso / "appended.xlsx"
        _make_workbook(f, extras=[(110, "신규 점검항목", 5.0)])
        df, sheet, year, month, st = pa.prepare(str(f), None)
        assert st["ok"] and st["method"] == "기존 매핑 + 새 열 1개"
        assert st["new_columns"] == ["신규 점검항목"]
        assert "extra__신규 점검항목" in df.columns
        assert set(df["extra__신규 점검항목"].dropna()) == {5}
        # 파일 전용으로 학습돼 다음 읽기(캐시 갱신)에서도 추가 열이 읽힘
        assert "extra__신규 점검항목" in P.perf_col_map(SHEET, str(f)).values()
        again, *_ = P.read_perf_frame(str(f), SHEET)
        assert "extra__신규 점검항목" in again.columns

    def test_new_sheet_name_carries_the_extra_column_forward_to_next_month(self, iso):
        _baseline(iso)
        f1 = iso / "nov.xlsx"
        _make_workbook(f1, sheet=NEW_SHEET, extras=[(110, "비고2", "메모")])
        df1, *_, st1 = pa.prepare(str(f1), None)
        assert st1["ok"] and st1["method"].startswith("자동 정렬") and st1["new_columns"] == ["비고2"]
        assert df1["extra__비고2"].iloc[0] == "메모"
        # 다음 달 시트 — 같은 머리글의 추가 열은 새 열이 아니라 기존 열로 따라가고, 값도 계속 읽힘
        f1.unlink()
        f2 = iso / "dec.xlsx"
        _make_workbook(f2, sheet="2026년 (12월 집계)", extras=[(110, "비고2", "메모2")])
        df2, *_, st2 = pa.prepare(str(f2), None)
        assert st2["ok"] and not st2.get("new_columns")
        assert df2["extra__비고2"].iloc[0] == "메모2"

    def test_dates_and_blanks_in_extra_columns_become_json_safe_values(self):
        from datetime import datetime
        clean = P._clean_extra_value
        assert clean(None) is None and clean(float("nan")) is None and clean("  ") is None
        assert clean(3.0) == 3 and isinstance(clean(3.0), int) and clean(2.5) == 2.5
        assert clean(datetime(2026, 12, 16, 9, 30)) == "2026-12-16"
        assert clean("  메모 ") == "메모"
        assert clean(pd.Timestamp("2026-01-02")) == "2026-01-02"


class TestFormatOverhaulsAreFollowed:
    def test_column_inserted_in_the_middle_of_a_known_sheet_is_healed(self, iso):
        """같은 시트 이름('10월 집계')인데 R열 앞에 열이 끼어 뒤가 밀림 — 예전엔 검증 실패로 직전 파일에 멈췄지만 이제 머리글 대조로 복구"""
        _baseline(iso)
        shifted = {i: i + 1 for i in range(17, max(P._PERF_COL_MAP_OCT) + 1)}
        f = iso / "shifted.xlsx"
        _make_workbook(f, pos=shifted, extras=[(17, "신규열", 1.0)])
        df, sheet, year, month, st = pa.prepare(str(f), None)
        assert st["ok"] and st["method"].startswith("자동 정렬(복구")
        assert all(c["ok"] for c in st["checks"])
        assert df[df["category"] == "매출"]["jun_check_total"].sum() == 120 * N_PAIRS
        assert st["new_columns"] == ["신규열"]
        # 이 파일 전용 맵만 바뀌고 시트 이름 기준 맵(옛 파일용)은 그대로
        expected = {(i + 1 if i >= 17 else i): name for i, name in P._PERF_COL_MAP_OCT.items()}
        got = {k: v for k, v in P.perf_col_map(SHEET, str(f)).items() if not pa.is_extra(v)}
        assert got == expected
        assert P.perf_col_map(SHEET) == P._PERF_COL_MAP_OCT

    def test_columns_reordered_are_found_by_header_text(self, iso):
        """열 순서가 통째로 뒤바뀜(앞쪽 열 묶음이 맨 뒤로 이동) — 위치가 아니라 머리글 글자로 찾음"""
        _baseline(iso)
        last = max(P._PERF_COL_MAP_OCT)
        block = range(60, 75)   # 한 묶음을 맨 끝 뒤로 이동
        pos = {i: last + 1 + (i - 60) for i in block}
        pos.update({i: i - 15 for i in range(75, last + 1)})   # 그 뒤 열들은 앞으로 당겨짐
        f = iso / "reordered.xlsx"
        _make_workbook(f, pos=pos)
        df, *_, st = pa.prepare(str(f), None)
        assert st["ok"]
        assert df[df["category"] == "매출"]["jun_check_total"].sum() == 120 * N_PAIRS
        assert any("순서가 바뀐 열을 머리글로 찾음" in c for c in st["changes"]), st["changes"]
        assert not st.get("new_columns")   # 위치만 옮겨진 열은 새 열이 아님

    def test_total_overhaul_stops_with_reason_instead_of_wrong_numbers(self, iso):
        """열 위치도 머리글도 거의 다 바뀐 개편 — 틀린 숫자를 내보내지 않고 이유를 남기며 멈춤(화면은 직전 파일 유지).
        (머리글만 바뀌고 값 위치는 그대로면 기존 맵이 계산식 검증을 통과하니 정상 반영 — 검증이 최종 판단이라서)"""
        _baseline(iso)
        last = max(P._PERF_COL_MAP_OCT)
        reverse = {i: last - i for i in range(last + 1)}   # 열 순서를 통째로 뒤집음
        f = iso / "overhaul.xlsx"
        _make_workbook(f, pos=reverse, labels={i: f"완전히새로운{i * 7}" for i in range(last + 1)})
        with pytest.raises(ValueError):
            pa.prepare(str(f), None)
        st = pa.read_status()
        assert st["ok"] is False and st["error"]
        assert not st.get("new_columns")   # 양식이 통째로 바뀌었으면 가짜 새 열을 만들지 않음

    def test_header_text_changes_alone_do_not_block_when_the_numbers_still_check_out(self, iso):
        _baseline(iso)
        f = iso / "relabeled.xlsx"
        _make_workbook(f, labels={i: f"바뀐머리글{i}" for i in range(max(P._PERF_COL_MAP_OCT) + 1)})
        st = pa.prepare(str(f), None)[4]
        assert st["ok"] and not st.get("new_columns")


class TestFailureDiagnosis:
    """실패했을 때 상태에 '어디서 막혔나·못 찾은 열 후보·검증 일치율·조치'가 남아 코드를 고치는 사람이 바로 이어받을 수 있다(2026-12-16)"""

    def test_validation_failure_keeps_per_check_rates_and_next_steps(self, iso, monkeypatch):
        _baseline(iso)
        f = iso / "broken.xlsx"
        _make_workbook(f)
        monkeypatch.setattr(pa, "validate", lambda df, view="actual": [
            {"name": "매출이익 = 연간 합계 − 직접원가", "rate": 31.5, "ok": False}, {"name": "파트 채워짐", "rate": 100.0, "ok": True}])
        with pytest.raises(ValueError):
            pa.prepare(str(f), None)
        st = pa.read_status()
        assert st["ok"] is False
        assert [(c["name"], c["rate"], c["ok"]) for c in st["checks"]][0] == ("매출이익 = 연간 합계 − 직접원가", 31.5, False)
        notes = "\n".join(st["changes"])
        assert "막힌 단계: 계산식 검증 실패" in notes
        assert "매출이익 = 연간 합계 − 직접원가 31.5%" in notes
        assert "95%" in notes and "다시 시도" in notes

    def test_overhaul_failure_says_where_it_stopped(self, iso):
        _baseline(iso)
        last = max(P._PERF_COL_MAP_OCT)
        f = iso / "overhaul.xlsx"
        _make_workbook(f, pos={i: last - i for i in range(last + 1)}, labels={i: f"완전히새로운{i * 7}" for i in range(last + 1)})
        with pytest.raises(ValueError):
            pa.prepare(str(f), None)
        notes = "\n".join(pa.read_status()["changes"])
        assert "막힌 단계:" in notes and "열 맞춤 기준:" in notes
        assert "다시 시도" in notes

    def test_missing_required_columns_list_reference_header_and_close_candidates(self):
        ref_labels = ["프로젝트 / 프로젝트명", "합계 / 연간 추정", "관리비 / 관리비"]
        ref_map = {0: "project_name", 1: "jun_check_total", 2: "cost_mgmt"}
        new_labels = ["프로젝트 / 프로젝트명", "합계 / 연간 추정 (변경)", "판관비 / 총괄"]
        ctx = {"lack": ["jun_check_total", "cost_mgmt"], "ref_labels": ref_labels, "ref_map": ref_map, "new_labels": new_labels,
               "col_map": {0: "project_name"}, "ref_desc": "10월 집계"}
        notes = pa.failure_notes(ctx, {"file": "새.xlsx", "sheet": "2026년 (11월 집계)"})
        text = "\n".join(notes)
        assert "막힌 단계: 필수 열 2개를 못 찾음" in text
        assert "열 맞춤 기준: 10월 집계" in text
        assert "못 찾은 열 jun_check_total: 기준 머리글 '합계 / 연간 추정' → 새 시트 후보 B열 '합계 / 연간 추정 (변경)'" in text
        assert "못 찾은 열 cost_mgmt" in text and "check_perf_headers.py" in text
        assert "기준에 없던 새 머리글: B열" in text   # 머리글 글자만 — 금액·이름 데이터 없음

    def test_no_reference_sheet_is_reported(self):
        notes = pa.failure_notes({"no_ref": True}, {"file": "새.xlsx", "sheet": "S"})
        assert notes[0] == "막힌 단계: 열 맞출 기준 시트가 없음"


class TestFindNewColumns:
    def test_only_headers_missing_from_the_reference_are_new(self):
        ref = ["A", "B", "C"]
        new = ["C", "A", "B", "D", ""]   # 순서가 바뀐 건 새 열이 아님, 빈 머리글은 무시
        assert pa.find_new_columns(ref, new, {0: "x"}) == {3: "extra__D"}

    def test_mapped_columns_and_duplicate_labels(self):
        ref = ["A", "B", "C", "D", "E"]
        new = ["A", "B", "C", "D", "E", "N", "N"]
        out = pa.find_new_columns(ref, new, {})
        assert list(out.values()) == ["extra__N", "extra__N (2)"]

    def test_month_numbers_are_ignored_like_the_rest_of_alignment(self):
        assert pa.find_new_columns(["9월 점검 / 합계", "X"], ["10월 점검 / 합계", "X"], {}) == {}

    def test_guards_against_a_mostly_different_sheet_and_against_floods(self):
        assert pa.find_new_columns(["A", "B", "C", "D", "E"], ["A", "Z1", "Z2", "Z3", "Z4"], {}) == {}
        ref = [f"R{i}" for i in range(10)]
        assert pa.find_new_columns(ref, ref + [f"N{i}" for i in range(pa.MAX_EXTRA_COLS + 1)], {}) == {}


class TestExtrasInOutputs:
    def test_extra_cols_listing_and_excel_export(self, iso):
        from perf_export import build_project_detail_xlsx
        from openpyxl import load_workbook
        import io
        _baseline(iso)
        f = iso / "appended.xlsx"
        _make_workbook(f, extras=[(110, "신규 점검항목", 5.0)])
        df, *_ = pa.prepare(str(f), None)
        assert P._extra_cols(df) == [{"key": "extra__신규 점검항목", "label": "신규 점검항목"}]
        rows = df[df["category"] == "매출"].copy()
        rows["_row_num"] = rows.index
        rows["fin_mismatch"] = [[] for _ in range(len(rows))]
        wb = load_workbook(io.BytesIO(build_project_detail_xlsx(rows, "테스트")))
        ws = wb["프로젝트 상세"]
        headers = [c.value for c in ws[5]]
        assert headers[-1] == "신규 점검항목"
        assert ws.cell(6, len(headers)).value == 5
