"""삭제된 파일 정리(cleanup 모드, 2026-12-09) + 추출 현황의 숨김 파일 표시.

선택·실패 재추출은 '원본 폴더에 없는 파일의 옛 행' 정리를 건너뛰어, 이름이 바뀐 파일의 행이 몇 번을 다시 추출해도 남았음.
관리자가 그 정리만 따로 돌릴 수 있게 한 모드 — PPT는 열지 않고 임시 폴더·엑셀로만 검증(실제 data/·NAS 무접촉)."""
import importlib.util
import logging
import os
import sys
from pathlib import Path

import pytest
from openpyxl import load_workbook

import app
import extract_coverage as ec

ROOT = Path(__file__).resolve().parent.parent


def _load_script(name: str):
    spec = importlib.util.spec_from_file_location(f"_cleanup_test_{name}", ROOT / "scripts" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# ── 서버: 모드 등록 + 스크립트에 넘기는 환경 변수 ─────────────────────────────────────────
class _FakeProc:
    returncode = 0

    def communicate(self, timeout=None):
        return "", ""


def _env_for(monkeypatch, mode):
    seen = {}

    def fake_popen(cmd, **kw):
        seen.update(kw["env"])
        return _FakeProc()

    monkeypatch.setattr(app.subprocess, "Popen", fake_popen)
    ok, _ = app._run_extract_script("finance", mode)
    assert ok
    return seen


def test_cleanup_is_a_valid_mode():
    assert "cleanup" in app._EXTRACT_MODES


def test_cleanup_mode_sets_only_the_cleanup_flag(monkeypatch):
    env = _env_for(monkeypatch, "cleanup")
    assert env["EXTRACT_CLEANUP_ONLY"] == "1"
    # 다시 읽기·초기화·덮어쓰기는 전혀 켜지면 안 됨
    assert env["FORCE_REPROCESS"] == "0" and env["RESET_OUTPUT_ON_START"] == "0"
    assert env["EXTRACT_REPLACE_FILE_ROWS"] == "0"
    assert "EXTRACT_ONLY_LIST" not in env


@pytest.mark.parametrize("mode", ["incremental", "selected", "reset", "force", "failed"])
def test_other_modes_never_set_cleanup_flag(monkeypatch, mode):
    assert _env_for(monkeypatch, mode)["EXTRACT_CLEANUP_ONLY"] == "0"


# ── 재무 스크립트: 정리만 하고 끝냄 ───────────────────────────────────────────────────────
def _finance_setup(tmp_path, src_files, data_files):
    m = _load_script("extract_financial_ppt")
    src = tmp_path / "src"
    src.mkdir()
    for n in src_files:
        (src / n).write_bytes(b"x")
    out = str(tmp_path / "out.xlsx")
    monkeypatch_attrs = {"BASE_DIR": str(src), "TARGET_EXCEL": out, "CLEANUP_ONLY": True,
                         "RESET_OUTPUT_ON_START": False, "RETRY_MODE": False, "log": lambda *a, **k: None}
    for k, v in monkeypatch_attrs.items():
        setattr(m, k, v)
    wb = m.ensure_workbook(out)
    data_ws, hist_ws = wb[m.TARGET_SHEET], wb[m.HISTORY_SHEET]
    for n in data_files:
        row = [""] * len(m.OUTPUT_HEADERS)
        row[0], row[12] = "E1", n
        data_ws.append(row)
        h = [""] * len(m.HISTORY_HEADERS)
        h[1] = n
        hist_ws.append(h)
    wb.save(out)
    return m, out


def _names(path, sheet, col):
    wb = load_workbook(path)
    try:
        return [r[col] for r in wb[sheet].iter_rows(min_row=2, values_only=True) if r[col]]
    finally:
        wb.close()


def test_finance_cleanup_removes_only_files_missing_from_folder(tmp_path):
    m, out = _finance_setup(tmp_path, src_files=["keep.pptx", "renamed_new.pptx"],
                            data_files=["keep.pptx", "old_name.pptx"])
    assert m.main() == 0
    assert _names(out, m.TARGET_SHEET, 12) == ["keep.pptx"]
    assert _names(out, m.HISTORY_SHEET, 1) == ["keep.pptx"]   # 처리이력의 옛 이름도 같이 — 아니면 다음 증분에서 재처리 판단이 꼬임


def test_finance_cleanup_never_opens_powerpoint_or_extracts(tmp_path, monkeypatch):
    m, out = _finance_setup(tmp_path, src_files=["keep.pptx"], data_files=["keep.pptx", "gone.pptx"])
    monkeypatch.setattr(m, "create_powerpoint_app", lambda: pytest.fail("정리 모드가 PowerPoint를 띄움"))
    monkeypatch.setattr(m, "find_target_ppt_files", lambda *a, **k: pytest.fail("정리 모드가 파일 처리를 시작함"))
    assert m.main() == 0


def test_finance_cleanup_keeps_everything_when_folder_listing_looks_empty(tmp_path):
    """폴더 목록이 비어 읽힌 것(NAS 일시 장애)으로 이력이 통째로 지워지면 안 됨 — 기존 안전장치가 그대로 적용"""
    m, out = _finance_setup(tmp_path, src_files=[], data_files=["a.pptx", "b.pptx"])
    assert m.main() == 0
    assert _names(out, m.TARGET_SHEET, 12) == ["a.pptx", "b.pptx"]


# ── KPI 스크립트 ─────────────────────────────────────────────────────────────────────────
def test_kpi_cleanup_removes_only_files_missing_from_folder(tmp_path, monkeypatch):
    m = _load_script("extract_kpi_ppt")
    src = tmp_path / "src"
    src.mkdir()
    (src / "keep_신사업_착수.pptx").write_bytes(b"x")
    out = tmp_path / "kpi.xlsx"
    monkeypatch.setattr(m, "ROOT_DIR", src)
    monkeypatch.setattr(m, "TARGET_EXCEL_PATH", out)
    monkeypatch.setattr(m, "CLEANUP_ONLY", True)
    monkeypatch.setattr(m, "RETRY_MODE", False)
    monkeypatch.setattr(m, "logger", logging.getLogger("test_kpi_cleanup"))   # 실제 로그 파일에 안 씀
    monkeypatch.setattr(m, "process_single_file", lambda *a, **k: pytest.fail("정리 모드가 PPT 처리를 시작함"))
    # 파일마다 메타(stat)를 읽고 정렬하면 NAS에서 4분 넘게 걸림(2026-12-09 실측) — 이름만 뽑는 빠른 경로여야 함
    monkeypatch.setattr(m, "get_all_target_files", lambda *a, **k: pytest.fail("정리 모드가 파일 메타를 전부 읽음(느림)"))

    wb = m.load_or_create_workbook(out)
    ws = m.get_or_create_sheet(wb, m.DATA_SHEET_NAME)
    m.ensure_data_sheet_layout(ws)
    for n in ("keep_신사업_착수.pptx", "old_name.pptx"):
        r = ws.max_row + 1
        ws.cell(row=r, column=m.FILENAME_COL, value=n)
    wb.save(out)

    assert m.main() in (0, None)
    wb2 = load_workbook(out)
    try:
        left = [wb2[m.DATA_SHEET_NAME].cell(row=r, column=m.FILENAME_COL).value
                for r in range(2, wb2[m.DATA_SHEET_NAME].max_row + 1)]
    finally:
        wb2.close()
    assert left == ["keep_신사업_착수.pptx"]


# ── 추출 현황: 숨김·시스템 속성 파일 표시 ────────────────────────────────────────────────
@pytest.mark.skipif(sys.platform != "win32", reason="숨김·시스템 속성은 Windows 파일 속성")
def test_file_stats_flags_hidden_and_system_files(tmp_path):
    import ctypes
    plain, hid, sysf = tmp_path / "plain.pptx", tmp_path / "hid.pptx", tmp_path / "sys.pptx"
    for f in (plain, hid, sysf):
        f.write_bytes(b"x")
    assert ctypes.windll.kernel32.SetFileAttributesW(str(hid), 0x2)
    assert ctypes.windll.kernel32.SetFileAttributesW(str(sysf), 0x4)
    try:
        mtimes, hidden = ec._file_stats([str(plain), str(hid), str(sysf), str(tmp_path / "missing.pptx")])
    finally:
        for f in (hid, sysf):
            ctypes.windll.kernel32.SetFileAttributesW(str(f), 0x80)   # 지울 수 있게 일반 속성으로
    assert hidden == {"hid.pptx", "sys.pptx"}
    assert set(mtimes) == {"plain.pptx", "hid.pptx", "sys.pptx"}   # 못 읽는 파일은 건너뜀, 기존 수정 시각 동작은 그대로


def test_source_coverage_marks_hidden_independently_of_status(monkeypatch, tmp_path):
    import pandas as pd
    excel = tmp_path / "out.xlsx"
    excel.write_bytes(b"")
    hist = pd.DataFrame([["a.pptx", "SUCCESS", "추출 1건", "2026-12-01 10:00:00", ""]],
                        columns=["파일명", "처리상태", "메시지", "처리일시", "전체경로"])
    data = pd.DataFrame({"원본파일명": ["a.pptx"]})
    sheets = {"처리이력": hist, "취합": data}
    monkeypatch.setitem(ec.SOURCES["finance"], "excel", str(excel))
    monkeypatch.setattr(ec, "read_sheet_cached", lambda path, sheet: sheets.get(sheet))
    res = ec._source_coverage("finance", ["a.pptx", "b.pptx"], None, {"a.pptx"})
    by = {it["file"]: it for it in res["items"]}
    assert by["a.pptx"]["hidden"] is True and by["a.pptx"]["status"] == "extracted"   # 반영 상태는 정상인 채 숨김 표시
    assert by["b.pptx"]["hidden"] is False
    assert res["hidden_count"] == 1
    assert res["counts"]["extracted"] == 1   # 숨김은 상태 집계(counts)에 안 섞임


def test_source_coverage_without_hidden_info_marks_nothing(monkeypatch, tmp_path):
    import pandas as pd
    excel = tmp_path / "out.xlsx"
    excel.write_bytes(b"")
    monkeypatch.setitem(ec.SOURCES["finance"], "excel", str(excel))
    monkeypatch.setattr(ec, "read_sheet_cached", lambda path, sheet: pd.DataFrame(
        columns=["파일명", "처리상태", "메시지", "처리일시", "전체경로"] if sheet == "처리이력" else ["원본파일명"]))
    res = ec._source_coverage("finance", ["a.pptx"])
    assert res["hidden_count"] == 0 and res["items"][0]["hidden"] is False
