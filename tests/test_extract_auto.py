"""PPT 자동 추출 예약(2026-12-15) — 언제 도는지·안전 규칙·설정 API."""
from datetime import datetime

import pytest

import app as app_module
import auth
import extract_auto as EA


@pytest.fixture(autouse=True)
def tmp_files(monkeypatch, tmp_path):
    monkeypatch.setattr(EA, "_STATE_PATH", tmp_path / "extract_auto.json")
    monkeypatch.setattr(EA, "_SETTINGS_PATH", tmp_path / "extract_auto_settings.json")


ON = {"enabled": True, "days": [0, 1, 2, 3, 4], "times": ["12:00"]}
MON_NOON = datetime(2026, 12, 14, 12, 0)      # 2026-12-14 = 월요일


def test_defaults_are_off_weekdays_noon():
    assert EA.read_settings() == {"enabled": False, "days": [0, 1, 2, 3, 4], "times": ["12:00"]}
    assert EA.due(MON_NOON, EA.read_state()) is None                    # 꺼짐이면 절대 안 돎


def test_due_only_within_grace_after_the_slot():
    st = EA.read_state()
    assert EA.due(datetime(2026, 12, 14, 11, 59), st, ON) is None       # 아직 예정 전
    assert EA.due(MON_NOON, st, ON) == MON_NOON
    assert EA.due(datetime(2026, 12, 14, 13, 29), st, ON) == MON_NOON    # grace(90분) 안
    assert EA.due(datetime(2026, 12, 14, 13, 31), st, ON) is None       # 근무 중간에 서버를 켰을 때 뒤늦게 안 돎


def test_not_on_unselected_days():
    assert EA.due(datetime(2026, 12, 13, 12, 5), EA.read_state(), ON) is None   # 일요일


def test_long_result_message_keeps_the_end_where_the_failure_reason_is():
    """재무 로그가 길어도 뒤에 붙는 '[kpi] 실패 exit …'·중지 문구가 잘리지 않아야 한다(2026-12-16 사유를 못 봤음)"""
    long_msg = "[finance] 완료\n" + ("로그 한 줄\n" * 400) + "[kpi] 실패\nexit 1\nTraceback ... PermissionError: 저장 실패"
    EA.record_result(False, long_msg, MON_NOON)
    saved = EA.read_state()["message"]
    assert len(saved) <= EA.MSG_MAX
    assert saved.startswith("[finance] 완료")          # 앞(어느 대상이 돌았나)도 남김
    assert saved.endswith("PermissionError: 저장 실패")  # 끝(사유)도 남김
    assert EA.clip_message("짧은 메시지") == "짧은 메시지"


def test_a_slot_is_started_once_even_if_it_failed():
    EA.write_settings({"enabled": True})
    started = []
    def starter(on_started):
        on_started(); started.append(1); return True
    assert EA.tick(starter, MON_NOON) is True
    EA.record_result(False, "열기 실패", MON_NOON)
    assert EA.tick(starter, datetime(2026, 12, 14, 12, 30)) is False    # 같은 예정은 자동 재시도 없음
    assert len(started) == 1
    assert EA.read_state()["ok"] is False and EA.read_state()["last_slot"] == "2026-12-14 12:00"


def test_busy_extraction_does_not_consume_the_slot(monkeypatch):
    EA.write_settings({"enabled": True})
    calls = []
    def busy(on_started):
        calls.append(1); return False                                   # 누가 수동 추출 중 — on_started 안 부름
    assert EA.tick(busy, MON_NOON) is False
    assert EA.read_state()["last_slot"] is None                         # 기록 안 됨 → 다음 확인에 다시
    def free(on_started):
        on_started(); return True
    assert EA.tick(free, datetime(2026, 12, 14, 12, 1)) is True


def test_second_slot_of_the_day_runs_after_the_first():
    cfg = {"enabled": True, "days": [0], "times": ["08:00", "12:00"]}
    EA.record_start("2026-12-14 08:00", datetime(2026, 12, 14, 8, 0))
    assert EA.due(datetime(2026, 12, 14, 8, 30), EA.read_state(), cfg) is None
    assert EA.due(MON_NOON, EA.read_state(), cfg) == MON_NOON


def test_next_run():
    assert EA.next_run(datetime(2026, 12, 14, 9, 0), ON) == "2026-12-14 12:00"
    assert EA.next_run(datetime(2026, 12, 14, 12, 0), ON) == "2026-12-15 12:00"      # 지금 예정 시각이면 다음 날
    assert EA.next_run(datetime(2026, 12, 18, 13, 0), ON) == "2026-12-21 12:00"      # 금요일 지나면 월요일
    assert EA.next_run(MON_NOON, {**ON, "enabled": False}) is None


def test_write_settings_validates_and_keeps_other_values():
    assert EA.write_settings({"enabled": True})["times"] == ["12:00"]
    assert EA.write_settings({"times": ["07:30", "13:00"]})["times"] == ["07:30", "13:00"]
    for bad in ({"times": ["07:30", "13:00", "15:00"]}, {"times": ["25:00"]}, {"days": []}, {"days": [7]},
                {"enabled": "yes"}, {"mode": "x"}):
        with pytest.raises(ValueError):
            EA.write_settings(bad)
    assert EA.read_settings()["times"] == ["07:30", "13:00"]            # 잘못된 값은 저장 안 됨


def test_corrupt_files_fall_back(tmp_path):
    EA._SETTINGS_PATH.write_text("{깨짐", encoding="utf-8")
    EA._STATE_PATH.write_text("[]", encoding="utf-8")
    assert EA.read_settings()["enabled"] is False
    assert EA.read_state()["last_slot"] is None


# ── API / 실행 연결 ─────────────────────────────────────────────────────────

@pytest.fixture
def client(monkeypatch):
    app_module.app.testing = True
    monkeypatch.setattr(auth, "is_logged_in", lambda req=None: True)
    state = {"admin": True}
    monkeypatch.setattr(app_module, "is_admin", lambda req=None: state["admin"])
    c = app_module.app.test_client()
    c.state = state
    return c


def test_api_needs_admin_and_roundtrips(client):
    client.state["admin"] = False
    assert client.get("/api/settings/extract-auto").status_code == 403
    assert client.put("/api/settings/extract-auto", json={"enabled": True}).status_code == 403
    client.state["admin"] = True
    r = client.put("/api/settings/extract-auto", json={"enabled": True, "times": ["12:30"]}).get_json()
    assert r["ok"] and r["settings"]["enabled"] and r["settings"]["times"] == ["12:30"] and r["next_run"]
    assert client.put("/api/settings/extract-auto", json={"times": ["99:99"]}).status_code == 400
    assert client.get("/api/settings/extract-auto").get_json()["settings"]["times"] == ["12:30"]


def test_auto_starter_runs_all_targets_incrementally_and_records_result(monkeypatch):
    seen = {}
    def fake_job(targets, mode, files=None):
        seen["args"] = (list(targets), mode)
        with app_module._extract_lock:
            app_module._extract_status.update({"running": False, "ok": True, "message": "[finance] 완료"})
    monkeypatch.setattr(app_module, "_extract_job", fake_job)
    monkeypatch.setitem(app_module._extract_status, "running", False)
    started = []
    assert app_module._start_auto_extract(lambda: started.append(1)) is True
    import threading
    for t in threading.enumerate():
        if t.name == "auto-extract":
            t.join(5)
    assert started == [1]
    assert seen["args"] == (["finance", "kpi", "manhour"], "incremental")
    assert EA.read_state()["ok"] is True and "완료" in EA.read_state()["message"]


def test_auto_starter_refuses_while_another_extraction_runs(monkeypatch):
    monkeypatch.setitem(app_module._extract_status, "running", True)
    started = []
    assert app_module._start_auto_extract(lambda: started.append(1)) is False
    assert started == []                                                # 예정을 '했음'으로 기록하지 않음
