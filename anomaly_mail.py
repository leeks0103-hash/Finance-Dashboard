"""
데이터 이상 안내 메일 — 2026-12-16

빨간 "!"(데이터 이상)에 걸린 보고서의 담당자에게 확인 요청 메일을 보냄. 1차 유형 = 재무↔KPI 프로젝트코드 불일치(`code_mismatch`).
관리자가 담당자별로 묶인 목록을 보고 미리보기를 확인한 뒤 **한 명씩** [보내기] — 자동 발송 없음.

- 담당자 = 지난번에 그 파일로 메일을 보낸 사람 > 실적현황 엑셀 `manager`(파일의 재무·KPI 정식 코드로 찾아 1명으로 모일 때만).
  실적현황 담당자는 프로젝트 담당이라 보고서 작성자와 다를 수 있어 **추천일 뿐** — 화면에서 누구든 바꿀 수 있고, 없거나 여러 명이거나
  명단에 없으면 미확정이라 관리자가 직접 지정해야 보낼 수 있음.
- 수신 주소 = 명단 엑셀(`data/사용자 목록/…`)의 이름→EMAIL, 없으면 Outlook 주소록. **요청에 주소를 받지 않고 이름만 받음**(임의 주소 불가).
  참조(CC)도 같은 규칙 — 받는 사람과 같은 메일 한 통에 CC로 붙고(`cc` 이름 목록, 최대 10명), 지난번 참조가 파일의 다음 기본값.
- 발송 직전에 서버가 이상을 다시 계산 — 이미 고쳐졌거나 대상이 아닌 파일은 거절. 보낸 기록은 data/anomaly_mail_sent.json
  (`{파일명: {sig, to, at, by}}`, sig = 그 파일의 이상 내용 서명 — 같은 내용으로 이미 보냈으면 '보냄', 내용이 바뀌면 다시 보낼 수 있음).
- 발송은 secret_mail과 같은 Outlook COM(`secret_mail.send_mail`) — 서버 PC Outlook 기본 계정이 보내는 사람.
- 유형을 늘릴 땐 TEMPLATES에 템플릿 하나 + 그 유형의 대상 추출 함수 하나를 추가(코드 충돌·완료보고 이상·실적↔재무 상이 등).
"""
import html
import json
import logging
import os
import re
import threading
from datetime import datetime

from flask import Blueprint, jsonify, request

import secret_mail as SM
from auth import admin_required, current_admin

logger = logging.getLogger(__name__)

SENT_PATH = os.path.join(SM.ROOT, "data", "anomaly_mail_sent.json")
SENDER_TEAM = "기술교육사업기획팀"
_sent_lock = threading.Lock()
_send_lock = threading.Lock()   # Outlook COM은 한 번에 한 통씩
_CODE_PREFIX_RE = re.compile(r"[A-Za-z]\d{10,}")

anomaly_mail_bp = Blueprint("anomaly_mail", __name__)

# app.py가 서버 시작 때 넘겨 주는 데이터 이상 함수들 — 서버는 `python app.py`(__main__)로 떠서 여기서 `import app`을 하면
# app 모듈이 한 번 더 로드되므로(상태·잠금이 둘로 갈림) 직접 import하지 않고 주입받음
_deps: dict = {}


def configure(**funcs) -> None:
    """collect_health·issue_map·apply_exceptions·valid_acks·signature (app.py의 _collect_health 등)"""
    _deps.update(funcs)


# =========================================
# 보낸 기록
# =========================================
def load_sent() -> dict:
    try:
        with open(SENT_PATH, encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def mark_sent(items: list, to: str, by: str, owner: str = "", title: str = "", cc: "list | None" = None) -> str:
    """보낸 파일마다 {sig, to, owner, title, cc, at, by} 기록(원자적 저장) — owner(받는 사람 이름)·title(호칭)·cc(참조 이름들)는 다음에 그 파일의 기본값으로 씀"""
    at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with _sent_lock:
        sent = load_sent()
        for it in items:
            sent[it["file"]] = {"sig": it["sig"], "to": to, "owner": owner, "title": title, "cc": list(cc or []),
                                "at": at, "by": by}
        os.makedirs(os.path.dirname(SENT_PATH), exist_ok=True)
        tmp = SENT_PATH + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(sent, f, ensure_ascii=False, indent=2)
        os.replace(tmp, SENT_PATH)
    return at


# =========================================
# 이상 목록(재무↔KPI 코드 불일치) · 담당자
# =========================================
def collect_code_mismatch() -> list:
    """지금 메일 대상인 재무↔KPI 코드 불일치 파일 — [{file, finance_codes, kpi_codes, pending, acked, sig}].
    원본 폴더에 없는 파일(missing)·관리자 예외 처리한 파일은 뺌. '수정 완료' 표시(acked)는 목록엔 남기고 표시만."""
    d = _deps
    collected = d["collect_health"]()
    if collected is None:
        return []
    rows, conflicts, anomalies, read_failures = collected
    issue_map = d["issue_map"](rows, conflicts, anomalies)
    active = d["apply_exceptions"](issue_map, can_prune=not read_failures)
    acks = d["valid_acks"]()
    out = []
    for r in rows:
        f = r["file"]
        if r.get("missing") or f in active:
            continue
        # 서명은 이 유형(row|…)의 이상만 — 같은 파일에 다른 유형 이상이 생겨도 이 메일이 '다시 보낼 대상'이 되지 않게
        sig = d["signature"]([it for it in issue_map.get(f, []) if it[0].startswith("row|")])
        out.append({"file": f, "finance_codes": list(r["finance_codes"]), "kpi_codes": list(r["kpi_codes"]),
                    "pending": bool(r.get("pending")), "acked": f in acks, "sig": sig})
    return out


def manager_index() -> "tuple[dict, str | None]":
    """정식 프로젝트코드 → 실적현황 담당자(manager) 이름 집합. 자리표시 이름('없음' 등)은 뺌.
    → (색인, 오류 문구 — 실적 엑셀을 못 읽으면 빈 색인 + 사유)"""
    import manhour as MH
    import performance
    try:
        df = performance.get_perf_df()
    except Exception as e:  # noqa: BLE001
        logger.warning("데이터 이상 안내 메일 — 실적 엑셀을 못 읽음: %s", e)
        return {}, f"실적현황 엑셀을 못 읽어 담당자를 자동으로 찾지 못했습니다 ({e})"
    index: dict = {}
    if df is None or len(df) == 0 or not {"project_code", "manager"} <= set(df.columns):
        return index, None
    for code, mgr in zip(df["project_code"], df["manager"]):
        m = _CODE_PREFIX_RE.match(MH.norm_code(code))
        name = MH._s(mgr)
        if m and name and name not in MH._NAME_PLACEHOLDERS:
            index.setdefault(m.group(0), set()).add(name)
    return index, None


def owner_names(item: dict, index: dict) -> list:
    """파일의 재무·KPI 정식 코드로 찾은 담당자 이름들(정렬)"""
    names: set = set()
    for code in list(item["finance_codes"]) + list(item["kpi_codes"]):
        m = _CODE_PREFIX_RE.match(re.sub(r"\s*\(", " (", str(code).strip()))
        if m:
            names |= index.get(m.group(0), set())
    return sorted(names)


def load_contacts() -> "tuple[dict, set, str | None]":
    """명단 → ({이름: 메일}, 이름이 겹쳐 모호한 이름 집합, 오류 문구). 모호한 이름은 {이름: 메일}에서 뺌"""
    path = SM.latest_roster_path()
    if not path:
        return {}, set(), "data/사용자 목록/ 에 현대엔지비사용자목록_*.xlsx 가 없습니다"
    try:
        people = SM.read_contacts(path)
    except SM.RosterError as e:
        return {}, set(), str(e)
    except Exception as e:  # noqa: BLE001
        return {}, set(), f"명단 엑셀을 못 읽었습니다. Excel로 열려 있거나 보호(AIP)가 걸렸는지 확인하세요 ({e})"
    count: dict = {}
    for p in people:
        count[p["name"]] = count.get(p["name"], 0) + 1
    ambiguous = {n for n, c in count.items() if c > 1}
    return {p["name"]: p["mail"] for p in people if p["name"] not in ambiguous}, ambiguous, None


# =========================================
# 템플릿 — 유형별 문구 (render → subject, html, text)
# =========================================
def _codes_text(codes: list) -> str:
    return ", ".join(str(c) for c in codes) if codes else "-"


def _admin_display_name(who: dict) -> str:
    """로그인한 관리자의 사람 이름. auth는 .env에 이름이 없으면 사번을 이름 자리에 채우므로(`사번:비밀번호`만 적힌 계정)
    이름이 사번과 같으면 '이름 없음'으로 보고 명단 엑셀(사번→이름)에서 찾음 — 메일 첫 줄에 사번이 나가지 않게(2026-12-16). 끝내 모르면 ''"""
    emp = str(who.get("emp_no") or "").strip()
    name = str(who.get("name") or "").strip()
    if name and name != emp:
        return name
    if emp:
        try:
            from shared import _roster_names
            return _roster_names().get(emp, "").strip()
        except Exception:  # noqa: BLE001
            return ""
    return ""


def _sender_name() -> str:
    """보내는 관리자 이름(누구든 로그인한 사람: 본인일 수도 책임님일 수도) — 화면의 '보낸 사람' 칸 기본값. 모르면 ''"""
    return _admin_display_name(current_admin() or {})


class MailFieldError(ValueError):
    """필수 칸이 비었거나 형식이 틀림 — 메시지는 그대로 화면에 보임"""


_PERSON_RE = re.compile(r"^[가-힣A-Za-z][가-힣A-Za-z .·-]{0,19}$")


def clean_person(value, label: str) -> str:
    """보낸·받는 사람 이름 검사 — 비었거나 사번 같은 숫자, 줄바꿈·특수문자가 든 값은 거절(본문 첫 줄에 그대로 들어가므로)"""
    v = str(value or "").strip()
    if not v:
        raise MailFieldError(f"{label}을(를) 입력해야 보낼 수 있습니다")
    if not _PERSON_RE.match(v):
        raise MailFieldError(f"{label}은(는) 사람 이름(한글·영문 20자 이하)으로 적어 주세요: {v[:20]!r}")
    return v


_TITLE_RE = re.compile(r"^[가-힣A-Za-z]{1,10}$")


def clean_title(value) -> str:
    """호칭(직급) — 비어 있으면 기본 '님'. 명단에 직급이 없어 관리자가 적음(예: 매니저님·책임님). 한글·영문 10자 이하"""
    v = str(value or "").strip()
    if v and not _TITLE_RE.match(v):
        raise MailFieldError(f"호칭은 한글·영문 10자 이하로 적어 주세요(예: 매니저님): {v[:10]!r}")
    return v


MAX_CC = 10
_CC_SPLIT_RE = re.compile(r"[,;，、\n]")


def clean_cc(value, owner: str = "") -> list:
    """참조(CC) 이름들 — 문자열(쉼표·세미콜론·줄바꿈 구분) 또는 목록. 받는 사람과 같은 규칙으로 이름만 받음(주소 모양은 거절).
    중복·받는 사람 본인은 조용히 뺌, 비어 있으면 []. 최대 MAX_CC명"""
    if isinstance(value, str):
        parts = _CC_SPLIT_RE.split(value)
    elif isinstance(value, (list, tuple)):
        parts = [p for v in value for p in _CC_SPLIT_RE.split(str(v or ""))]
    else:
        parts = []
    names: list = []
    for p in parts:
        if not p.strip():
            continue
        n = clean_person(p, "참조")
        if n != owner and n not in names:
            names.append(n)
    if len(names) > MAX_CC:
        raise MailFieldError(f"참조는 {MAX_CC}명까지 지정할 수 있습니다")
    return names


def address_name(name: str, title: str) -> str:
    """메일 첫 줄에 들어갈 받는 사람 표기 — 호칭이 있으면 '박소민 매니저님', 없으면 '박소민님'"""
    return f"{name} {title}" if title else f"{name}님"


def lookup_outlook(name: str) -> str:
    """명단에 없는 사람 — Outlook 주소록(회사 전체)에서 이름으로 찾아 메일 주소를 돌려줌. 못 찾거나 같은 이름이 여럿이면 MailFieldError.
    (이름이 하나로 정해질 때만 Resolved — 동명이인을 아무에게나 보내지 않게)"""
    try:
        import pythoncom
        pythoncom.CoInitialize()
        try:
            rec = SM.outlook_app().Session.CreateRecipient(name)
            rec.Resolve()
            if not rec.Resolved:
                raise MailFieldError(f"Outlook 주소록에서 '{name}'을(를) 한 명으로 찾지 못했습니다(없거나 같은 이름이 여럿) — 이름을 정확히 적어 주세요")
            smtp = ""
            try:
                smtp = rec.AddressEntry.GetExchangeUser().PrimarySmtpAddress   # Exchange 사용자 → SMTP 주소
            except Exception:  # noqa: BLE001 — 외부 연락처 등은 Address가 곧 주소
                pass
            smtp = smtp or str(rec.Address or "")
            if not SM._EMAIL_RE.match(smtp):
                raise MailFieldError(f"'{name}'의 메일 주소를 Outlook에서 읽지 못했습니다({smtp or '주소 없음'})")
            return smtp
        finally:
            pythoncom.CoUninitialize()
    except MailFieldError:
        raise
    except Exception as e:  # noqa: BLE001
        raise MailFieldError(f"Outlook에서 '{name}'의 주소를 찾지 못했습니다. Outlook이 켜져 있는지 확인하세요 ({str(e)[:120]})")


# 유형별 문구 — {받는사람}·{보낸사람}은 str.replace로 채우는 자리(시크릿 키 메일의 {url}{emp}{key}와 같은 방식).
# {받는사람}은 '이름 + 호칭'으로 채워짐(address_name — '박소민 매니저님' / 호칭을 안 적으면 '박소민님').
# required에 적은 자리는 값이 비면 메일을 못 만듦(보내기·미리보기 모두 거절). 문구를 바꾸려면 이 상수만 고침(자리 이름은 그대로)
CODE_MISMATCH_TEXT = {
    "subject": "[확인 요청] 보고서 재무·KPI 프로젝트 코드 불일치",
    # 첫 줄은 '받는 사람, 안녕하세요.'가 한 줄로 이어져야 함(호칭 뒤에서 줄바꿈하면 안 됨 — 2026-12-17 지적), 소개는 그다음 줄
    "intro": ("{받는사람}, 안녕하세요.\n"
              f"{SENDER_TEAM} {{보낸사람}}입니다.\n"
              "\n"
              "아래 보고서의 재무 표와 KPI 표의 프로젝트 코드가 서로 다르게 입력되어 확인 부탁드립니다."),
    "outro": "감사합니다.",
    "required": ("받는사람", "보낸사람"),
}
_PLACEHOLDER_RE = re.compile(r"\{[^{}\s]+\}")


def fill(template: str, values: dict, required: tuple, escape: bool = False) -> str:
    """문구의 {자리}를 값으로 바꿈. 필수 자리가 비었거나 채우지 못한 자리가 남으면 MailFieldError.
    escape=True면 HTML 본문용으로 값을 이스케이프(값은 사용자가 고르거나 입력한 것)"""
    missing = [k for k in required if not str(values.get(k) or "").strip()]
    if missing:
        raise MailFieldError(f"{', '.join(missing)}을(를) 채워야 보낼 수 있습니다")
    out = template
    for k, v in values.items():
        out = out.replace("{" + k + "}", html.escape(str(v)) if escape else str(v))
    left = _PLACEHOLDER_RE.findall(out)
    if left:
        raise MailFieldError(f"채우지 못한 자리가 있습니다: {', '.join(left)}")
    return out


def render_code_mismatch(items: list, values: dict) -> "tuple[str, str, str]":
    """재무 표와 KPI 표의 프로젝트코드가 다른 보고서 — 담당자 한 명에게 갈 한 통(파일이 여러 개면 표로 묶음).
    values = {"받는사람", "보낸사람"}. 평문(text)은 HTML을 못 보는 환경 대비. 표 값은 전부 이스케이프(파일명·코드는 사용자 입력)"""
    t = CODE_MISMATCH_TEXT
    req = t["required"]
    subject = fill(t["subject"], values, req)
    intro_text = fill(t["intro"], values, req)
    intro_html = "".join(
        "<p>" + "<br>".join(para.split("\n")) + "</p>"
        for para in fill(t["intro"], values, req, escape=True).split("\n\n"))
    th = "border:1px solid #bbb;background:#f2f2f2;padding:4px 8px;text-align:center;font-weight:bold"   # 머리글은 전부 가운데 정렬(2026-12-16 요청)
    td = "border:1px solid #bbb;padding:4px 8px;vertical-align:top"
    td_path = td + ";word-break:break-all"   # 긴 NAS 경로는 칸 안에서 줄바꿈
    head = "".join(f'<th style="{th}">{h}</th>' for h in ("No", "파일명", "파일 경로", "재무 코드", "KPI 코드"))
    body_rows = "".join(
        f'<tr><td style="{td}">{n}</td><td style="{td}">{html.escape(it["file"])}</td>'
        f'<td style="{td_path}">{html.escape(it.get("path") or "-")}</td>'
        f'<td style="{td}">{html.escape(_codes_text(it["finance_codes"]))}</td>'
        f'<td style="{td}">{html.escape(_codes_text(it["kpi_codes"]))}</td></tr>'
        for n, it in enumerate(items, 1))
    html_body = (
        '<div style="font-family:\'Malgun Gothic\',sans-serif;font-size:10pt">'
        f'{intro_html}<table style="border-collapse:collapse;font-size:10pt"><tr>{head}</tr>{body_rows}</table>'
        f'<p>{html.escape(t["outro"])}</p></div>')
    lines = [intro_text, ""]
    for n, it in enumerate(items, 1):
        lines += [f"{n}. {it['file']}", f"   파일 경로: {it.get('path') or '-'}",
                  f"   재무 코드: {_codes_text(it['finance_codes'])}",
                  f"   KPI 코드: {_codes_text(it['kpi_codes'])}"]
    lines += ["", t["outro"]]
    return subject, html_body, "\n".join(lines)


TEMPLATES = {"code_mismatch": render_code_mismatch}


# =========================================
# 목록·미리보기·발송
# =========================================
def build_groups() -> dict:
    """화면용 — 담당자별로 묶은 목록(미확정 담당자는 파일마다 따로)"""
    items = collect_code_mismatch()
    index, owner_error = manager_index()
    contacts, ambiguous, roster_error = load_contacts()
    sent = load_sent()
    groups: dict = {}
    for it in items:
        names = owner_names(it, index)
        owner, note = None, ""
        prev_rec = sent.get(it["file"]) or {}
        prev = prev_rec.get("owner") or ""
        if prev:
            # 실적현황 담당자(프로젝트 담당)는 보고서를 쓴 사람과 다를 수 있어, 지난번에 관리자가 골라 보낸 사람을 우선(명단 밖 사람이면 그때 보낸 주소)
            owner = {"name": prev, "mail": contacts.get(prev) or prev_rec.get("to") or ""}
            note = "지난번에 안내 메일을 보낸 담당자"
        elif len(names) == 1:
            n = names[0]
            if n in contacts:
                owner, note = {"name": n, "mail": contacts[n]}, "실적현황 담당자(보고서 작성자와 다를 수 있음)"
            elif n in ambiguous:
                note = f"담당자 '{n}' 이름이 명단에 둘 이상이라 직접 지정해야 합니다"
            else:
                # 명단 밖 담당자 — 주소는 보낼 때 Outlook 주소록에서 이름으로 찾음
                owner, note = {"name": n, "mail": ""}, "실적현황 담당자(명단에 없음 — 보낼 때 Outlook 주소록에서 찾음)"
        elif len(names) > 1:
            note = f"실적현황에서 담당자가 여러 명({', '.join(names)}) — 직접 지정해야 합니다"
        else:
            note = "실적현황에서 담당자를 찾지 못했습니다 — 직접 지정해야 합니다"
        s = sent.get(it["file"])
        item = {"file": it["file"], "finance_codes": it["finance_codes"], "kpi_codes": it["kpi_codes"],
                "pending": it["pending"], "acked": it["acked"],
                "sent": {"at": s["at"], "to": s["to"]} if s and s.get("sig") == it["sig"] else None}
        key = f"owner:{owner['name']}" if owner else f"file:{it['file']}"
        prev_cc = prev_rec.get("cc")
        g = groups.setdefault(key, {"key": key, "owner": owner, "note": note, "title": prev_rec.get("title") or "",
                                    "cc": [str(n) for n in prev_cc] if isinstance(prev_cc, list) else [],
                                    "candidates": list(names), "files": []})
        g["files"].append(item)
    ordered = sorted(groups.values(), key=lambda g: (g["owner"] is None, (g["owner"] or {}).get("name", ""),
                                                     g["files"][0]["file"]))
    return {"groups": ordered, "contacts": [{"name": n, "mail": m} for n, m in sorted(contacts.items())],
            "errors": [e for e in (owner_error, roster_error) if e]}


def source_path(filename: str) -> str:
    """파일명 → 원본 보고서의 전체 경로(NAS) — 추출 현황이 원본 폴더를 훑어 찾은 경로(첫 호출은 폴더를 훑어 몇 초 걸릴 수 있음).
    폴더에 못 가거나 못 찾으면 '' — 메일엔 '-'로 나가고 보내기는 막지 않음(경로는 안내용)"""
    try:
        import extract_coverage
        return extract_coverage.find_path(filename) or ""
    except Exception as e:  # noqa: BLE001
        logger.warning("데이터 이상 안내 메일 — 원본 경로를 못 찾음 (%s): %s", filename, e)
        return ""


def _resolve_address(name: str, contacts: dict) -> "tuple[str, str]":
    """이름 → (메일 주소, 출처). 명단에 있으면 명단의 메일, 없으면 Outlook 주소록에서 이름으로 찾음(못 찾으면 MailFieldError)"""
    if name in contacts:
        return contacts[name], "명단"
    return lookup_outlook(name), "Outlook 주소록"


def _prepare(owner: str, files: list, sender: "str | None" = None, title: str = "",
             cc=None) -> "tuple[dict | None, tuple | None]":
    """보낼 메일 만들기 — (결과, 오류). 결과 = {to, cc, items, subject, html, text}. 항상 지금 데이터로 다시 계산.
    받는 사람·참조 주소: 명단에 있으면 명단의 메일, 없으면 Outlook 주소록에서 이름으로 찾음(2026-12-17 — 명단 밖 담당자에게도 보내야 함).
    참조(cc)도 이름만 받음 — 주소를 직접 받지 않는 규칙은 받는 사람과 같음"""
    files = [str(f) for f in dict.fromkeys(files or []) if str(f).strip()]
    try:
        owner = clean_person(owner, "받는 사람")
        title = clean_title(title)
        cc_names = clean_cc(cc, owner)
        # 요청에 보낸 사람이 있으면(비어 있어도) 그 값만 씀 — 화면에서 비운 걸 서버가 로그인 이름으로 대신 채워 보내지 않게. 키 자체가 없을 때만 로그인한 관리자 이름
        sender = clean_person(_sender_name() if sender is None else sender, "보낸 사람")
    except MailFieldError as e:
        return None, (str(e), 400)
    if not files:
        return None, ("보낼 파일이 없습니다", 400)
    current = {it["file"]: it for it in collect_code_mismatch()}
    gone = [f for f in files if f not in current]
    if gone:
        return None, ("이미 고쳐졌거나 메일 대상이 아닌 파일이 있습니다(목록을 새로고침하세요): " + ", ".join(gone), 409)
    items = [{**current[f], "path": source_path(f)} for f in files]
    contacts, ambiguous, _roster_err = load_contacts()   # 명단을 못 읽어도 Outlook 주소록으로 계속
    try:
        to, source = _resolve_address(owner, contacts)
        cc_list: list = []
        seen = {to.lower()}
        for n in cc_names:
            mail, src = _resolve_address(n, contacts)
            if mail.lower() in seen:   # 받는 사람·다른 참조와 같은 주소(동명 별칭 등)는 한 번만
                continue
            seen.add(mail.lower())
            cc_list.append({"name": n, "mail": mail, "source": src})
    except MailFieldError as e:
        return None, (str(e), 400)
    try:
        subject, html_body, text = TEMPLATES["code_mismatch"](
            items, {"받는사람": address_name(owner, title), "보낸사람": sender})
    except MailFieldError as e:
        return None, (str(e), 400)
    return {"to": to, "source": source, "cc": cc_list, "owner": owner, "title": title, "sender": sender, "items": items,
            "subject": subject, "html": html_body, "text": text}, None


@anomaly_mail_bp.route("/api/anomaly-mail", methods=["GET"])
@admin_required
def api_list():
    """담당자별 이상 목록 + 명단 + 보내는 계정"""
    sender, sender_error = None, None
    try:
        import pythoncom
        pythoncom.CoInitialize()
        try:
            sender = SM.default_account(SM.outlook_app())
        finally:
            pythoncom.CoUninitialize()
    except Exception as e:  # noqa: BLE001 — Outlook이 꺼져 있어도 목록·미리보기는 보게
        sender_error = f"Outlook에 연결하지 못했습니다. Outlook이 켜져 있는지 확인하세요 ({e})"
    return jsonify({"ok": True, "sender": sender, "sender_error": sender_error,
                    "sender_name": _sender_name(), "intro": CODE_MISMATCH_TEXT["intro"],
                    "required": list(CODE_MISMATCH_TEXT["required"]), **build_groups()})


@anomaly_mail_bp.route("/api/anomaly-mail/preview", methods=["POST"])
@admin_required
def api_preview():
    body = request.get_json(silent=True) or {}
    made, err = _prepare(body.get("owner"), body.get("files"), body.get("sender"), body.get("title"), body.get("cc"))
    if err:
        return jsonify({"ok": False, "error": err[0]}), err[1]
    return jsonify({"ok": True, "to": made["to"], "cc": made["cc"], "owner": made["owner"], "title": made["title"], "source": made["source"], "sender": made["sender"], "subject": made["subject"],
                    "html": made["html"], "text": made["text"], "count": len(made["items"])})


@anomaly_mail_bp.route("/api/anomaly-mail/send", methods=["POST"])
@admin_required
def api_send():
    """{owner: 받는 사람 이름, cc?: [참조 이름], sender: 보낸 사람 이름, files: [파일명], draft?: bool, resend?: bool} — 한 사람에게 한 통(참조는 같은 메일에 CC). 받는 사람·보낸 사람은 필수(비면 400).
    같은 이상 내용으로 이미 보낸 파일이 있으면 resend가 true일 때만(두 번 눌러 중복 발송 방지). draft면 임시보관함에만 저장하고 기록 안 함"""
    body = request.get_json(silent=True) or {}
    made, err = _prepare(body.get("owner"), body.get("files"), body.get("sender"), body.get("title"), body.get("cc"))
    if err:
        return jsonify({"ok": False, "error": err[0]}), err[1]
    draft = bool(body.get("draft"))
    if not draft and not body.get("resend"):
        sent = load_sent()
        already = [it["file"] for it in made["items"] if (sent.get(it["file"]) or {}).get("sig") == it["sig"]]
        if already:
            return jsonify({"ok": False, "already": already,
                            "error": "이미 같은 내용으로 안내 메일을 보낸 파일이 있습니다: " + ", ".join(already)}), 409
    if not _send_lock.acquire(blocking=False):
        return jsonify({"ok": False, "error": "다른 메일을 보내는 중입니다. 잠시 뒤 다시 시도하세요"}), 409
    try:
        import pythoncom
        pythoncom.CoInitialize()
        try:
            SM.send_mail(SM.outlook_app(), to=made["to"], cc="; ".join(c["mail"] for c in made["cc"]),
                         subject=made["subject"], body=made["text"], html_body=made["html"], draft=draft)
        finally:
            pythoncom.CoUninitialize()
    except Exception as e:  # noqa: BLE001
        logger.warning("데이터 이상 안내 메일 실패 → %s: %s", made["owner"], e)
        return jsonify({"ok": False, "error": f"메일을 보내지 못했습니다. Outlook이 켜져 있는지 확인하세요 ({str(e)[:200]})"}), 500
    finally:
        _send_lock.release()
    who = current_admin() or {}
    at = None
    if not draft:
        at = mark_sent(made["items"], made["to"], who.get("name") or who.get("emp_no") or "", made["owner"], made["title"],
                       [c["name"] for c in made["cc"]])
    logger.info("[데이터 이상 안내 메일] %s → %s (참조 %d명, %d건)%s", who.get("emp_no", ""), made["owner"], len(made["cc"]),
                len(made["items"]), " [임시보관함]" if draft else "")
    return jsonify({"ok": True, "draft": draft, "sent_at": at, "to": made["to"], "cc": [c["mail"] for c in made["cc"]],
                    "count": len(made["items"])})
