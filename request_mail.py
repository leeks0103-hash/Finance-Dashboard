"""업데이트 요청 알림 메일 — 2026-12-17

사용자가 '업데이트 요청'을 남기면(extract_requests.api_request) 서버가 **이 서버 PC의 Outlook 기본 계정으로 그 계정 본인에게**
메일 한 통을 보냄("내가 나한테"). 헤더의 노란 "!"는 관리자가 대시보드를 열어 봐야만 보여서, 자리를 비운 사이 온 요청을 놓치지 않게 하려는 것.
관리자 기능 > 알림 탭에서 끌 수 있음(설정 `data/request_mail.json`, 서버 PC마다 따로 — 자동 추출 설정과 같은 방식).

안전 규칙
 · 요청 저장이 먼저, 메일은 **실패해도 요청에 영향 없음**(Outlook이 없거나 꺼져 있거나 보안 창이 떠도 요청 API는 바로 응답) — 별도 스레드에서 보냄
 · 받는 사람은 요청에서 안 받음 — 항상 Outlook 기본 계정 주소(요청자가 주소를 정할 수 없음)
 · 같은 파일은 DEDUPE_SEC 안에 다시 요청해도 메일은 한 번만(연타·여러 명이 같은 파일을 요청해도 메일함이 안 넘치게). 요청 자체는 그대로 저장됨
 · 메일에는 파일명·요청자 이름·시각·원본 수정 여부만 — 금액 등 데이터 없음
 · 끄면(enabled=False) Outlook을 아예 열지 않음
"""
import json
import logging
import os
import threading
import time
from datetime import datetime
from pathlib import Path

from flask import Blueprint, jsonify, request

from auth import admin_required

logger = logging.getLogger(__name__)
mail_bp = Blueprint("request_mail", __name__)

_PATH = Path(__file__).parent / "data" / "request_mail.json"
_lock = threading.Lock()
DEDUPE_SEC = 600          # 같은 파일 요청 메일 최소 간격(10분)
_recent: dict[str, float] = {}   # 파일명 → 마지막으로 메일 보낸 monotonic 시각

SUBJECT_PREFIX = "[대시보드] PPT 업데이트 요청"


def _read() -> dict:
    try:
        data = json.loads(_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except FileNotFoundError:
        return {}
    except Exception:
        logger.warning("업데이트 요청 메일 설정을 못 읽음 — 기본값 사용: %s", _PATH)
        return {}


def _write(data: dict) -> None:
    _PATH.parent.mkdir(exist_ok=True)
    tmp = _PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, _PATH)


def is_enabled() -> bool:
    """기본 켜짐 — 파일이 없거나 깨져도 켜짐(요청을 놓치는 쪽이 더 나쁨). 끈 값만 존중"""
    with _lock:
        return _read().get("enabled") is not False


def get_settings() -> dict:
    with _lock:
        data = _read()
    last = data.get("last") if isinstance(data.get("last"), dict) else None
    return {"enabled": data.get("enabled") is not False, "last": last}


def set_enabled(enabled: bool) -> dict:
    with _lock:
        data = _read()
        data["enabled"] = bool(enabled)
        _write(data)
    return get_settings()


def _record_result(ok: bool, message: str, file: str) -> None:
    """마지막 발송 결과 — 조용히 실패하는 걸 화면에서 알아볼 수 있게(받는 주소는 남기지 않음)"""
    try:
        with _lock:
            data = _read()
            data["last"] = {"at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "ok": ok,
                            "message": message[:200], "file": file[:300]}
            _write(data)
    except Exception:
        logger.exception("업데이트 요청 메일 결과 기록 실패")


def build_message(file: str, by: str, at: str, state: dict) -> dict:
    """보낼 메일 — 발송과 테스트가 같이 씀. state = extract_requests._file_state 결과(바뀜 여부)"""
    changed = state.get("changed")
    if changed is True:
        changed_text = "예 — 마지막 추출 이후 원본이 수정됨"
    elif changed is False:
        changed_text = "아니오 — 마지막 추출 이후 원본이 안 바뀜(저장을 깜빡했을 수 있음)"
    else:
        changed_text = "알 수 없음(원본 위치를 못 찾음)"
    body = (
        f"{by or '누군가'}님이 PPT 업데이트(재추출)를 요청했습니다.\n"
        f"\n"
        f"파일: {file}\n"
        f"요청 시각: {at}\n"
        f"원본 수정 여부: {changed_text}\n"
        f"  · 원본 수정 시각: {state.get('modified') or '-'}\n"
        f"  · 마지막 추출: {state.get('last_extracted') or '-'}\n"
        f"\n"
        f"처리: 관리자 기능 > 데이터 > PPT 추출에서 '선택' 방식으로 이 파일을 골라 추출하세요."
        f" (요청 목록은 대시보드 상단 바의 노란 \"!\")\n"
        f"\n"
        f"이 메일은 업데이트 요청이 들어올 때 서버가 자동으로 보냅니다."
        f" 끄기: 관리자 기능 > 알림 > 업데이트 요청 메일\n"
    )
    return {"subject": f"{SUBJECT_PREFIX} — {file}"[:200], "body": body}


def _deliver(msg: dict) -> str:
    """Outlook 기본 계정으로 그 계정 본인에게 — 받는 주소를 돌려줌(호출한 스레드에서 CoInitialize 필요)"""
    import secret_mail as SM
    outlook = SM.outlook_app()
    to = SM.default_account(outlook)
    if not to:
        raise RuntimeError("Outlook에 보내는 계정이 없습니다")
    SM.send_mail(outlook, to=to, subject=msg["subject"], body=msg["body"])
    return to


def _should_send(file: str, now: float) -> bool:
    """같은 파일을 DEDUPE_SEC 안에 다시 보내지 않음 — 보내기로 정하는 순간 시각을 기록(동시 요청도 한 번만)"""
    with _lock:
        last = _recent.get(file)
        if last is not None and now - last < DEDUPE_SEC:
            return False
        _recent[file] = now
        if len(_recent) > 500:   # 오래 떠 있는 서버에서 무한히 안 쌓이게
            for f in [f for f, t in _recent.items() if now - t >= DEDUPE_SEC]:
                _recent.pop(f, None)
        return True


def notify(file: str, by: str, at: str, *, deliver=None, state_fn=None) -> bool:
    """메일 한 통 보내기(동기) — 보냈으면 True. 어떤 실패도 예외로 안 던지고 결과만 기록.
    deliver·state_fn은 테스트에서 가짜로 바꿔 끼우는 자리"""
    try:
        if not is_enabled():
            return False
        if not _should_send(file, time.monotonic()):
            logger.info("[업데이트 요청 메일] 같은 파일 최근에 보냄 — 건너뜀: %s", file)
            return False
        try:
            if state_fn is None:
                from extract_requests import _file_state, _processed
                state = _file_state(file, _processed())
            else:
                state = state_fn(file)
        except Exception:
            logger.warning("[업데이트 요청 메일] 원본 상태 확인 실패 — 상태 없이 보냄", exc_info=True)
            state = {}
        msg = build_message(file, by, at, state)
        (deliver or _deliver)(msg)
        _record_result(True, "발송 완료", file)
        logger.info("[업데이트 요청 메일] 발송 완료: %s", file)
        return True
    except Exception as e:  # noqa: BLE001 — Outlook COM 오류(com_error 등)는 종류가 다양함
        logger.warning("[업데이트 요청 메일] 발송 실패: %s — %s", file, e)
        # 실패했으니 같은 파일을 곧바로 다시 요청하면 한 번 더 시도하게
        with _lock:
            _recent.pop(file, None)
        _record_result(False, f"발송 실패: {e}", file)
        return False


def _run(file: str, by: str, at: str) -> None:
    try:
        import pythoncom
        pythoncom.CoInitialize()      # COM은 스레드마다 초기화(secret_mail 작업 스레드와 같은 방식)
    except Exception:
        pythoncom = None
    try:
        notify(file, by, at)
    finally:
        if pythoncom is not None:
            try:
                pythoncom.CoUninitialize()
            except Exception:
                pass


def notify_async(file: str, by: str, at: str) -> None:
    """요청 API가 부르는 입구 — 꺼져 있으면 스레드도 안 만들고, 켜져 있어도 응답을 기다리게 하지 않음"""
    if not is_enabled():
        return
    threading.Thread(target=_run, args=(file, by, at), name="request-mail", daemon=True).start()


@mail_bp.route("/api/settings/request-mail", methods=["GET"])
@admin_required
def api_get():
    return jsonify({"ok": True, **get_settings()})


@mail_bp.route("/api/settings/request-mail", methods=["PUT"])
@admin_required
def api_put():
    """{enabled: bool} — 켬/끔"""
    enabled = (request.get_json(silent=True) or {}).get("enabled")
    if not isinstance(enabled, bool):
        return jsonify({"ok": False, "error": "enabled는 true/false여야 합니다"}), 400
    return jsonify({"ok": True, **set_enabled(enabled)})
