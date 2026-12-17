"""업데이트 요청 알림 메일(request_mail.py) — Outlook은 절대 열지 않고 가짜 발송 함수로만 검증"""
import pytest

import auth
import extract_requests
import request_mail as RM


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setattr(RM, "_PATH", tmp_path / "request_mail.json")
    monkeypatch.setattr(extract_requests, "_PATH", tmp_path / "extract_requests.json")
    RM._recent.clear()
    yield
    RM._recent.clear()


class Sink:
    """가짜 Outlook — 보낸 메일을 모아 둠"""
    def __init__(self, fail=False):
        self.sent, self.fail = [], fail

    def __call__(self, msg):
        if self.fail:
            raise RuntimeError("Outlook이 꺼져 있음")
        self.sent.append(msg)
        return "me@example.com"


AT = "2026-12-17 10:00:00"
STATE = lambda f: {"modified": "2026-12-17 09:30:00", "last_extracted": "2026-12-16 12:00:00", "changed": True}  # noqa: E731


# ── 설정 ────────────────────────────────────────────────────────────
def test_default_is_on_even_without_a_file_or_with_a_broken_one(tmp_path):
    assert RM.is_enabled() is True
    RM._PATH.write_text("{깨진 json", encoding="utf-8")
    assert RM.is_enabled() is True           # 깨져도 켜짐 — 요청을 놓치는 쪽이 더 나쁨


def test_off_is_respected_and_roundtrips():
    assert RM.set_enabled(False)["enabled"] is False
    assert RM.is_enabled() is False
    assert RM.set_enabled(True)["enabled"] is True


# ── 보내기 ──────────────────────────────────────────────────────────
def test_sends_one_mail_with_file_requester_time_and_changed_state():
    sink = Sink()
    assert RM.notify("A_완료.pptx", "홍길동", AT, deliver=sink, state_fn=STATE) is True
    (m,) = sink.sent
    assert "A_완료.pptx" in m["subject"] and m["subject"].startswith(RM.SUBJECT_PREFIX)
    assert "홍길동" in m["body"] and AT in m["body"] and "원본이 수정됨" in m["body"]
    assert "알림 > 업데이트 요청 메일" in m["body"]          # 끄는 곳을 메일에 밝힘
    assert RM.get_settings()["last"]["ok"] is True


def test_body_tells_unchanged_and_unknown_source_states():
    unchanged = RM.build_message("f.pptx", "누군가", AT, {"changed": False})["body"]
    unknown = RM.build_message("f.pptx", "", AT, {})["body"]
    assert "안 바뀜" in unchanged
    assert "알 수 없음" in unknown and "누군가님" in unknown     # 이름이 비어도 문장이 깨지지 않음


def test_off_means_outlook_is_never_touched():
    RM.set_enabled(False)
    sink = Sink()
    assert RM.notify("A.pptx", "홍길동", AT, deliver=sink, state_fn=STATE) is False
    assert sink.sent == []


def test_same_file_within_window_mails_once_but_other_files_still_mail():
    sink = Sink()
    assert RM.notify("A.pptx", "갑", AT, deliver=sink, state_fn=STATE) is True
    assert RM.notify("A.pptx", "을", AT, deliver=sink, state_fn=STATE) is False   # 연타·여러 명이 같은 파일
    assert RM.notify("B.pptx", "을", AT, deliver=sink, state_fn=STATE) is True
    assert [m["subject"].split("— ")[-1] for m in sink.sent] == ["A.pptx", "B.pptx"]


def test_same_file_mails_again_after_the_window(monkeypatch):
    sink = Sink()
    clock = {"t": 1000.0}
    monkeypatch.setattr(RM.time, "monotonic", lambda: clock["t"])
    RM.notify("A.pptx", "갑", AT, deliver=sink, state_fn=STATE)
    clock["t"] += RM.DEDUPE_SEC + 1
    assert RM.notify("A.pptx", "갑", AT, deliver=sink, state_fn=STATE) is True
    assert len(sink.sent) == 2


def test_failure_never_raises_is_recorded_and_allows_an_immediate_retry():
    bad = Sink(fail=True)
    assert RM.notify("A.pptx", "갑", AT, deliver=bad, state_fn=STATE) is False     # 예외가 밖으로 안 나옴
    last = RM.get_settings()["last"]
    assert last["ok"] is False and "Outlook이 꺼져 있음" in last["message"]
    good = Sink()
    assert RM.notify("A.pptx", "갑", AT, deliver=good, state_fn=STATE) is True      # 실패한 건 중복으로 막지 않음
    assert RM.get_settings()["last"]["ok"] is True


def test_state_lookup_failure_still_sends_without_state():
    def boom(_):
        raise OSError("NAS 안 읽힘")
    sink = Sink()
    assert RM.notify("A.pptx", "갑", AT, deliver=sink, state_fn=boom) is True
    assert "알 수 없음" in sink.sent[0]["body"]


def test_recipient_is_never_taken_from_the_request():
    # 발송 함수가 받는 건 제목·본문뿐 — 받는 주소를 정할 입력이 없음(주소는 Outlook 기본 계정)
    sink = Sink()
    RM.notify("A.pptx", "갑@evil.example", AT, deliver=sink, state_fn=STATE)
    assert set(sink.sent[0]) == {"subject", "body"}


# ── 스레드 입구 ──────────────────────────────────────────────────────
def test_notify_async_starts_no_thread_when_off_and_one_when_on(monkeypatch):
    started = []

    class FakeThread:
        def __init__(self, target, args, name, daemon):
            started.append((target, args, name, daemon))

        def start(self):
            pass
    monkeypatch.setattr(RM.threading, "Thread", FakeThread)
    RM.set_enabled(False)
    RM.notify_async("A.pptx", "갑", AT)
    assert started == []
    RM.set_enabled(True)
    RM.notify_async("A.pptx", "갑", AT)
    assert len(started) == 1 and started[0][1] == ("A.pptx", "갑", AT) and started[0][3] is True


# ── API ─────────────────────────────────────────────────────────────
def test_settings_api_needs_admin_and_validates(client, monkeypatch):
    assert client.get("/api/settings/request-mail").get_json()["enabled"] is True
    r = client.put("/api/settings/request-mail", json={"enabled": False})
    assert r.get_json()["enabled"] is False and RM.is_enabled() is False
    assert client.put("/api/settings/request-mail", json={"enabled": "no"}).status_code == 400
    assert client.put("/api/settings/request-mail", json={}).status_code == 400
    monkeypatch.setattr(auth, "is_admin", lambda req=None: False)
    assert client.get("/api/settings/request-mail").status_code == 403
    assert client.put("/api/settings/request-mail", json={"enabled": True}).status_code == 403
    assert RM.is_enabled() is False                      # 거절된 요청은 값을 안 바꿈


def test_posting_a_request_saves_it_and_triggers_one_notification(client, monkeypatch):
    calls = []
    monkeypatch.setattr(RM, "notify_async", lambda f, by, at: calls.append((f, by, at)))
    r = client.post("/api/extract-requests", json={"file": "A_완료.pptx"})
    assert r.get_json()["ok"] is True
    assert extract_requests._read().get("A_완료.pptx")
    assert len(calls) == 1 and calls[0][0] == "A_완료.pptx" and calls[0][2] == r.get_json()["request"]["at"]


def test_request_is_saved_even_if_starting_the_mail_blows_up(client, monkeypatch):
    def boom(*a):
        raise RuntimeError("스레드를 못 만듦")
    monkeypatch.setattr(RM, "notify_async", boom)
    r = client.post("/api/extract-requests", json={"file": "A.pptx"})
    assert r.status_code == 200 and r.get_json()["ok"] is True
    assert "A.pptx" in extract_requests._read()
