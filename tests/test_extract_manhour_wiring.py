"""관리자 PPT 추출에 맨아워 연결(2026-12-09) — 서버가 스크립트에 넘기는 환경 변수·선택 목록·실행 대상.

실제 스크립트·NAS·PowerPoint는 안 건드림(Popen·추출 현황을 가짜로 바꿔 끼움)."""
import pytest

import app
import extract_alerts


class _FakeProc:
    returncode = 0

    def communicate(self, timeout=None):
        return "", ""


def _env_for(monkeypatch, name, mode):
    seen = {}

    def fake_popen(cmd, **kw):
        seen["cmd"] = cmd
        seen.update(kw["env"])
        return _FakeProc()

    monkeypatch.setattr(app.subprocess, "Popen", fake_popen)
    ok, _ = app._run_extract_script(name, mode)
    assert ok
    return seen


def test_manhour_script_is_registered_and_exists():
    assert app._EXTRACT_SCRIPTS["manhour"] == "extract_manhour_ppt.py"
    assert (app.Path(app.__file__).parent / "scripts" / "extract_manhour_ppt.py").exists()


def test_script_stdout_is_forced_to_utf8_so_korean_log_is_not_garbled(monkeypatch):
    """스크립트 stdout(cp949)을 서버가 utf-8로 읽어 한글이 깨졌음(2026-12-16) — 표준 입출력 인코딩을 맞춰 넘김. PYTHONUTF8은 open() 기본값까지 바꾸므로 안 씀"""
    env = _env_for(monkeypatch, "finance", "incremental")
    assert env["PYTHONIOENCODING"] == "utf-8"


def test_manhour_failed_mode_uses_script_own_history_flag(monkeypatch):
    env = _env_for(monkeypatch, "manhour", "failed")
    assert env["EXTRACT_FAILED_ONLY"] == "1"
    assert "EXTRACT_ONLY_LIST" not in env
    assert env["EXTRACT_CLEANUP_ONLY"] == "0" and env["RESET_OUTPUT_ON_START"] == "0"


@pytest.mark.parametrize("mode", ["incremental", "selected", "reset", "force", "cleanup"])
def test_manhour_other_modes_never_set_failed_only(monkeypatch, mode):
    assert _env_for(monkeypatch, "manhour", mode)["EXTRACT_FAILED_ONLY"] == "0"


@pytest.mark.parametrize("name", ["finance", "kpi"])
def test_other_targets_never_get_failed_only_flag(monkeypatch, name):
    assert _env_for(monkeypatch, name, "failed")["EXTRACT_FAILED_ONLY"] == "0"


def test_manhour_reset_and_cleanup_flags_reach_script(monkeypatch):
    env = _env_for(monkeypatch, "manhour", "reset")
    assert env["RESET_OUTPUT_ON_START"] == "1" and env["FORCE_REPROCESS"] == "1"
    env = _env_for(monkeypatch, "manhour", "cleanup")
    assert env["EXTRACT_CLEANUP_ONLY"] == "1" and env["RESET_OUTPUT_ON_START"] == "0"


def test_selected_list_for_manhour_follows_finance_coverage(monkeypatch):
    import extract_coverage
    cov = {"ok": True, "finance": {"items": [{"file": "a.pptx"}, {"file": "b.pptx"}]}, "kpi": {"items": [{"file": "k.pptx"}]}}
    monkeypatch.setattr(extract_coverage, "coverage", lambda force=False: cov)
    monkeypatch.setattr(extract_coverage, "find_path", lambda f: f"/nas/{f}")
    list_path, note = app._write_selected_list("manhour", ["a.pptx", "k.pptx"])   # k는 KPI에만 있는 파일 → 제외
    try:
        assert list_path is not None
        with open(list_path, encoding="utf-8") as f:
            assert f.read().split() == ["/nas/a.pptx"]
        assert "1개 제외" in note
    finally:
        if list_path:
            import os
            os.remove(list_path)


def test_selected_list_for_manhour_without_matching_files_is_empty(monkeypatch):
    import extract_coverage
    monkeypatch.setattr(extract_coverage, "coverage",
                        lambda force=False: {"ok": True, "finance": {"items": [{"file": "a.pptx"}]}, "kpi": {"items": []}})
    monkeypatch.setattr(extract_coverage, "find_path", lambda f: f"/nas/{f}")
    list_path, _ = app._write_selected_list("manhour", ["zzz.pptx"])
    assert list_path is None


def _run_job(monkeypatch, targets, mode, files=None):
    calls = []
    monkeypatch.setattr(app, "_run_extract_script", lambda name, m, only_list=None: (calls.append((name, m, only_list)) or (True, "ok")))
    monkeypatch.setattr(extract_alerts, "check_now", lambda: None)
    monkeypatch.setattr(app, "load_excel", lambda *a, **k: pytest.fail("맨아워만 돌렸는데 재무 캐시를 다시 읽음"))
    monkeypatch.setattr(app, "load_kpi_excel", lambda *a, **k: pytest.fail("맨아워만 돌렸는데 KPI 캐시를 다시 읽음"))
    app._extract_job(targets, mode, files)
    return calls


def test_failed_job_for_manhour_does_not_build_a_file_list(monkeypatch):
    monkeypatch.setattr(app, "_write_failed_list", lambda t: pytest.fail("맨아워 실패 재추출이 목록 파일을 만듦"))
    calls = _run_job(monkeypatch, ["manhour"], "failed")
    assert calls == [("manhour", "failed", None)]
    assert app._extract_status["ok"] is True


def test_incremental_job_runs_manhour_after_finance_and_kpi(monkeypatch):
    seen = []
    monkeypatch.setattr(app, "_run_extract_script", lambda name, m, only_list=None: (seen.append(name) or (True, "ok")))
    monkeypatch.setattr(extract_alerts, "check_now", lambda: None)
    monkeypatch.setattr(app, "load_excel", lambda *a, **k: None)
    monkeypatch.setattr(app, "load_kpi_excel", lambda *a, **k: None)
    app._extract_job(["finance", "kpi", "manhour"], "incremental")
    assert seen == ["finance", "kpi", "manhour"]


def test_run_endpoint_accepts_manhour_target(monkeypatch, client):
    started = []
    monkeypatch.setattr(app, "_extract_key_valid", lambda req: True)
    monkeypatch.setattr(app.threading, "Thread",
                        lambda target=None, args=(), daemon=None: type("T", (), {"start": lambda self: started.append(args)})())
    with app._extract_lock:
        app._extract_status["running"] = False
    res = client.post("/api/extract/run", json={"targets": ["manhour", "bogus"], "mode": "incremental"})
    try:
        assert res.status_code == 200
        assert started and started[0][0] == ["manhour"]   # 모르는 대상은 걸러짐
    finally:
        with app._extract_lock:
            app._extract_status["running"] = False
