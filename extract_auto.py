"""PPT 자동 추출(2026-12-15) — 관리자가 정한 시각에 서버가 증분 추출(재무·KPI·맨아워)을 대신 실행.

관리자 기능 > PPT 추출의 '증분' 버튼을 정해진 시각에 대신 눌러 주는 것뿐 — 실행은 app._extract_job을 그대로 씀
(진행 잠금·시작 때 data/backup 복사·암호화 복원·캐시 갱신·알림 다시 세기·DRM 로컬 사본 규칙이 전부 같음).
안전 규칙:
  · 기본 **꺼짐**(서버를 띄우는 PC마다 data/extract_auto_settings.json이 따로라, 관리자가 켠 PC에서만 돎)
  · 예정 시각에서 GRACE_SEC 안에서만 시작 — 서버를 근무 중간에 켰을 때 놓친 예정을 뒤늦게 돌려 PowerPoint 창이 뜨는 일 방지
  · 예정마다 **한 번만** 시도(실패해도 자동 재시도 없음, 다음 예정에 다시) — 이미 다른 추출이 도는 중이면 grace 안에서 매 분 다시 확인
  · 결과(성공·실패·메시지 앞부분)는 data/extract_auto.json에 남겨 관리자 화면에 보임
"""
import json
import logging
import os
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path

from extract_alerts import MAX_TIMES as _ALERT_MAX_TIMES  # noqa: F401  (시각 형식 검증은 알림 설정과 같은 규칙을 씀)
from extract_alerts import _clean_days, _clean_times, _parse

logger = logging.getLogger(__name__)

_STATE_PATH = Path(__file__).parent / "data" / "extract_auto.json"
_SETTINGS_PATH = Path(__file__).parent / "data" / "extract_auto_settings.json"
AUTO_NAME = "자동 추출"        # 진행 상태의 실행자 이름 — 화면 문구에 그대로 쓰임
TARGETS = ("finance", "kpi", "manhour")
MODE = "incremental"
MAX_TIMES = 2                 # 하루 최대 횟수 — 근무 중 PowerPoint가 자주 뜨지 않게
GRACE_SEC = 90 * 60           # 예정 시각 뒤 이 시간 안에서만 시작
_TICK_SEC = 60
MSG_MAX = 600

DEFAULT_SETTINGS = {"enabled": False, "days": [0, 1, 2, 3, 4], "times": ["12:00"]}
_lock = threading.Lock()
_started = False


# ── 설정 ───────────────────────────────────────────────────────────────────

def read_settings() -> dict:
    """저장된 일정. 파일이 없거나 깨졌거나 값이 이상하면 항목별로 기본값(꺼짐·평일·12:00)"""
    out = {k: (list(v) if isinstance(v, list) else v) for k, v in DEFAULT_SETTINGS.items()}
    try:
        saved = json.loads(_SETTINGS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return out
    if not isinstance(saved, dict):
        return out
    if isinstance(saved.get("enabled"), bool):
        out["enabled"] = saved["enabled"]
    if (d := _clean_days(saved.get("days"))) is not None:
        out["days"] = d
    if (t := _clean_times(saved.get("times"))) is not None and len(t) <= MAX_TIMES:
        out["times"] = t
    return out


def write_settings(patch: dict) -> dict:
    """바꾼 항목만 받아 검증 후 저장. 잘못된 값이면 ValueError(메시지는 화면에 그대로 보여도 됨)"""
    if not isinstance(patch, dict):
        raise ValueError("잘못된 요청입니다")
    with _lock:
        cur = read_settings()
        for k, v in patch.items():
            if k == "enabled":
                if not isinstance(v, bool):
                    raise ValueError("사용 여부는 true/false여야 합니다")
                cur[k] = v
            elif k == "days":
                days = _clean_days(v)
                if days is None:
                    raise ValueError("요일은 월~일(0~6) 중 하나 이상이어야 합니다")
                cur[k] = days
            elif k == "times":
                times = _clean_times(v)
                if times is None or len(times) > MAX_TIMES:
                    raise ValueError(f"실행 시각은 HH:MM(24시간제) 1~{MAX_TIMES}개여야 합니다")
                cur[k] = times
            else:
                raise ValueError(f"알 수 없는 설정: {k}")
        _write_json(_SETTINGS_PATH, cur)
    logger.info("[자동 추출 설정] 변경 %s", cur)
    return cur


# ── 실행 기록 ──────────────────────────────────────────────────────────────

def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def read_state() -> dict:
    """마지막 자동 실행 기록 — last_slot(마지막으로 시작한 예정 'YYYY-MM-DD HH:MM')·started_at·finished_at·ok·message"""
    base = {"last_slot": None, "started_at": None, "finished_at": None, "ok": None, "message": ""}
    try:
        data = json.loads(_STATE_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            base.update({k: data[k] for k in base if k in data})
    except (OSError, ValueError):
        pass
    return base


def record_start(slot: str, now: datetime) -> None:
    with _lock:
        _write_json(_STATE_PATH, {"last_slot": slot, "started_at": now.strftime("%Y-%m-%d %H:%M:%S"),
                                  "finished_at": None, "ok": None, "message": ""})


MSG_HEAD = 150   # 길면 앞 이만큼 + 뒷부분을 남김


def clip_message(message: str) -> str:
    """결과 메시지를 MSG_MAX자로 줄임 — 앞(어느 대상이 돌았나)과 **끝**을 남김. 실패·중지 사유(`[kpi] 실패 exit …`·traceback)는
    대상별 로그 뒤, 메시지 끝에 붙어서 앞부분만 자르면 정작 사유가 사라졌음(2026-12-16 KPI 추출이 끊긴 이유를 못 봄)"""
    message = message or ""
    if len(message) <= MSG_MAX:
        return message
    tail = MSG_MAX - MSG_HEAD - 3
    return message[:MSG_HEAD] + "\n…\n" + message[-tail:]


def record_result(ok: bool, message: str, now: "datetime | None" = None) -> None:
    now = now or datetime.now()
    with _lock:
        st = read_state()
        st.update({"finished_at": now.strftime("%Y-%m-%d %H:%M:%S"), "ok": bool(ok), "message": clip_message(message)})
        _write_json(_STATE_PATH, st)


# ── 언제 도나 ──────────────────────────────────────────────────────────────

def _slots_of_day(day: datetime, settings: dict) -> "list[datetime]":
    if day.weekday() not in settings["days"]:
        return []
    return [datetime.combine(day.date(), datetime.strptime(t, "%H:%M").time()) for t in settings["times"]]


def current_slot(now: datetime, settings: dict) -> "datetime | None":
    """오늘 예정 시각 중 지금까지 지난 가장 늦은 것 — 오늘이 선택한 요일이 아니거나 아직 하나도 안 지났으면 None"""
    passed = [s for s in _slots_of_day(now, settings) if s <= now]
    return max(passed) if passed else None


def due(now: datetime, state: dict, settings: "dict | None" = None) -> "datetime | None":
    """지금 시작해야 할 예정 시각(없으면 None). 켜져 있고, 예정이 지났고, grace 안이고, 그 예정으로 아직 시작한 적이 없을 때"""
    st = settings or read_settings()
    if not st["enabled"]:
        return None
    slot = current_slot(now, st)
    if slot is None or (now - slot).total_seconds() > GRACE_SEC:
        return None
    return None if state.get("last_slot") == slot.strftime("%Y-%m-%d %H:%M") else slot


def next_run(now: datetime, settings: "dict | None" = None) -> "str | None":
    """다음 예정 시각(YYYY-MM-DD HH:MM) — 끔이면 None"""
    st = settings or read_settings()
    if not st["enabled"]:
        return None
    for add in range(0, 8):
        day = now + timedelta(days=add)
        for s in sorted(_slots_of_day(day, st)):
            if s > now:
                return s.strftime("%Y-%m-%d %H:%M")
    return None


def status() -> dict:
    """관리자 화면용 — 설정 + 마지막 실행 + 다음 예정(서버가 계산)"""
    st = read_settings()
    return {"settings": st, "state": read_state(), "next_run": next_run(datetime.now(), st)}


# ── 스레드 ─────────────────────────────────────────────────────────────────

def tick(starter, now: "datetime | None" = None) -> bool:
    """한 번 확인 — 시작할 예정이 있으면 starter(on_started)로 시작: 추출 작업을 띄우고 True, 이미 다른 추출이 돌면 False.
    starter는 작업 스레드를 띄우기 **직전에** on_started()를 불러야 함 — 그 예정을 '했음'으로 기록(작업이 아주 빨리 끝나도 결과 기록이
    시작 기록에 덮이지 않게 순서 고정). 다른 추출이 돌고 있으면 기록하지 않아 grace 안에서 다음 확인에 다시"""
    now = now or datetime.now()
    slot = due(now, read_state())
    if slot is None:
        return False
    label = slot.strftime("%Y-%m-%d %H:%M")
    if not starter(lambda: record_start(label, now)):
        return False
    logger.info("[자동 추출] %s 예정분 시작", slot.strftime("%Y-%m-%d %H:%M"))
    return True


def _loop(starter) -> None:
    while True:
        try:
            tick(starter)
        except Exception:   # noqa: BLE001 — 예약 스레드가 죽으면 다음 예정부터 영영 안 돎
            logger.exception("자동 추출 예약 확인 실패")
        time.sleep(_TICK_SEC)


def start_scheduler(starter) -> None:
    """예약 스레드 시작(한 번만). starter(on_started): 추출을 띄우는 함수 — 띄웠으면 True, 이미 실행 중이면 False"""
    global _started
    with _lock:
        if _started:
            return
        _started = True
    threading.Thread(target=_loop, args=(starter,), name="extract-auto", daemon=True).start()
