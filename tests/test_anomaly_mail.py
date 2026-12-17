"""데이터 이상 안내 메일(anomaly_mail.py, 2026-12-16) — 가짜 Outlook·임시 폴더만 씀(실제 메일·data/·NAS 무접촉)."""
import re
import sys
import types

import pandas as pd
import pytest
from openpyxl import Workbook

import anomaly_mail as AM
import auth
import secret_mail as SM

OWNER_A, MAIL_A = "김가나", "a@example.com"
OWNER_B, MAIL_B = "이다라", "b@example.com"
CODE1, CODE2, CODE3 = "E111111111111", "E222222222222", "E333333333333"
OUTSIDE, MAIL_OUT = "박소민", "park@example.com"   # 명단에 없는 담당자
PATH_ROOT = "\\\\NAS\\보고서\\"   # \\NAS\보고서\


def _item(file, fin, kpi, pending=False, acked=False, sig="s1"):
    return {"file": file, "finance_codes": fin, "kpi_codes": kpi, "pending": pending, "acked": acked, "sig": sig}


class FakeMail:
    def __init__(self, log):
        self.log = log
        self.To = self.Subject = self.Body = self.HTMLBody = None

    def Send(self):
        self.log.append(("send", self))

    def Save(self):
        self.log.append(("save", self))


class FakeOutlook:
    def __init__(self):
        self.log = []

    def CreateItem(self, kind):
        return FakeMail(self.log)


@pytest.fixture
def env(monkeypatch, tmp_path, client):
    """목록·담당자·명단·Outlook을 전부 가짜로 — 시험마다 필요한 것만 바꿔 씀"""
    monkeypatch.setattr(AM, "SENT_PATH", str(tmp_path / "sent.json"))
    state = types.SimpleNamespace(
        items=[_item("A.pptx", [CODE1], [CODE2])],
        index={CODE1: {OWNER_A}, CODE2: {OWNER_A}},
        contacts={OWNER_A: MAIL_A, OWNER_B: MAIL_B},
        ambiguous=set(),
        outlook=FakeOutlook(),
    )
    monkeypatch.setattr(AM, "collect_code_mismatch", lambda: [dict(i) for i in state.items])
    monkeypatch.setattr(AM, "manager_index", lambda: (state.index, None))
    monkeypatch.setattr(AM, "load_contacts", lambda: (state.contacts, state.ambiguous, None))
    monkeypatch.setattr(SM, "outlook_app", lambda: state.outlook)
    monkeypatch.setattr(SM, "default_account", lambda o: "sender@example.com")
    fake_com = types.SimpleNamespace(CoInitialize=lambda: None, CoUninitialize=lambda: None)
    monkeypatch.setitem(sys.modules, "pythoncom", fake_com)
    monkeypatch.setattr(AM, "_sender_name", lambda: "홍길동")
    monkeypatch.setattr(AM, "source_path", lambda f: PATH_ROOT + f)   # 원본 NAS 경로 — 실제 폴더를 훑지 않게 가짜

    # 명단 밖 사람은 Outlook 주소록에서 이름으로 찾음 — 가짜 주소록(OUTSIDE 이름만 있음)
    def fake_lookup(name):
        if name == OUTSIDE:
            return MAIL_OUT
        raise AM.MailFieldError(f"Outlook 주소록에서 '{name}'을(를) 한 명으로 찾지 못했습니다")
    monkeypatch.setattr(AM, "lookup_outlook", fake_lookup)
    state.client = client
    return state


# ── 보내는 사람 이름 ────────────────────────────────────────
@pytest.mark.parametrize("who,roster,expected", [
    ({"emp_no": "1001", "name": "홍길동"}, {}, "홍길동"),                 # .env에 이름이 있으면 그대로
    ({"emp_no": "1001", "name": "1001"}, {"1001": "손호성"}, "손호성"),   # 이름이 사번이면(.env에 이름 없음) 명단에서
    ({"emp_no": "1002", "name": "1002"}, {"1002": "이권성"}, "이권성"),   # 책임님이 로그인하면 책임님 이름
    ({"emp_no": "1003", "name": "1003"}, {}, ""),                         # 끝내 모르면 사번을 넣지 않고 빈 값(화면에서 입력해야 보낼 수 있음)
    ({}, {}, ""),
])
def test_sender_name_never_falls_back_to_an_employee_number(monkeypatch, who, roster, expected):
    import shared
    monkeypatch.setattr(AM, "current_admin", lambda: who or None)
    monkeypatch.setattr(shared, "_roster_names", lambda: roster)
    assert AM._sender_name() == expected


# ── 담당자 찾기 ─────────────────────────────────────────────
def test_owner_names_uses_formal_codes_of_both_sides():
    index = {CODE1: {OWNER_A}, CODE2: {OWNER_B}}
    it = _item("A.pptx", [CODE1], [CODE2])
    assert AM.owner_names(it, index) == [OWNER_A, OWNER_B]
    assert AM.owner_names(_item("B.pptx", ["(생성 필요)"], [CODE3]), index) == []   # 임시 코드·색인에 없는 코드
    assert AM.owner_names(_item("C.pptx", [CODE1 + " (SW)"], []), index) == [OWNER_A]   # 괄호 꼬리표가 붙어도 정식 코드로


def test_manager_index_skips_placeholders_and_blank_codes(monkeypatch):
    df = pd.DataFrame({"project_code": [CODE1, CODE1, "생성예정", CODE2, CODE3],
                       "manager": [OWNER_A, OWNER_B, OWNER_A, "없음", ""]})
    import performance
    monkeypatch.setattr(performance, "get_perf_df", lambda view="actual": df)
    index, err = AM.manager_index()
    assert err is None and index == {CODE1: {OWNER_A, OWNER_B}}


def test_manager_index_reports_unreadable_perf(monkeypatch):
    import performance

    def boom(view="actual"):
        raise RuntimeError("못 읽음")
    monkeypatch.setattr(performance, "get_perf_df", boom)
    index, err = AM.manager_index()
    assert index == {} and "못 읽어" in err


# ── 묶음 ───────────────────────────────────────────────────
def test_groups_resolved_by_owner_and_unresolved_one_per_file(env):
    env.items = [_item("A1.pptx", [CODE1], [CODE2]), _item("A2.pptx", [CODE1], []),
                 _item("N.pptx", [CODE3], []),                      # 실적에 코드 없음 → 미확정
                 _item("M.pptx", [CODE1], ["E999999999999"])]
    env.index = {CODE1: {OWNER_A}, "E999999999999": {OWNER_B}, CODE2: {OWNER_A}}   # M은 담당자 둘 → 미확정
    groups = AM.build_groups()["groups"]
    resolved = [g for g in groups if g["owner"]]
    assert [(g["owner"]["name"], [f["file"] for f in g["files"]]) for g in resolved] == [(OWNER_A, ["A1.pptx", "A2.pptx"])]
    unresolved = {g["files"][0]["file"]: g for g in groups if not g["owner"]}
    assert set(unresolved) == {"N.pptx", "M.pptx"}
    assert "찾지 못" in unresolved["N.pptx"]["note"] and "여러 명" in unresolved["M.pptx"]["note"]
    assert unresolved["M.pptx"]["candidates"] == [OWNER_A, OWNER_B]
    assert [g["owner"] is None for g in groups] == [False, True, True]   # 확정된 담당자 먼저


def test_owner_not_in_roster_or_ambiguous_name_is_unresolved(env):
    # 명단에 없는 담당자도 기본 받는 사람으로 쓰되(주소는 보낼 때 Outlook 주소록에서) 메일 칸은 비어 있음
    env.contacts = {OWNER_B: MAIL_B}
    g = AM.build_groups()["groups"][0]
    assert g["owner"] == {"name": OWNER_A, "mail": ""} and "명단에 없음" in g["note"]
    assert g["candidates"] == [OWNER_A]                 # 추천은 명단 여부와 상관없이 실적현황 담당자 전부
    env.contacts, env.ambiguous = {OWNER_B: MAIL_B}, {OWNER_A}
    assert "둘 이상" in AM.build_groups()["groups"][0]["note"]


def test_sent_marker_only_when_issue_signature_is_unchanged(env):
    AM.mark_sent([_item("A.pptx", [CODE1], [CODE2], sig="s1")], MAIL_A, "관리자")
    assert AM.build_groups()["groups"][0]["files"][0]["sent"]["to"] == MAIL_A
    env.items = [_item("A.pptx", [CODE1], ["E999999999999"], sig="s2")]   # 이상 내용이 바뀜 → 다시 보낼 수 있음
    assert AM.build_groups()["groups"][0]["files"][0]["sent"] is None


def test_previous_recipient_beats_perf_manager(env):
    """실적현황 담당자(프로젝트 담당)가 보고서 작성자가 아닐 수 있어 — 지난번에 관리자가 골라 보낸 사람이 기본"""
    AM.mark_sent([_item("A.pptx", [CODE1], [CODE2], sig="old")], MAIL_B, "관리자", OWNER_B)
    g = AM.build_groups()["groups"][0]
    assert g["owner"]["name"] == OWNER_B and "지난번" in g["note"]
    env.contacts = {OWNER_A: MAIL_A}                  # 지난번 사람이 명단에 없어도(밖 사람) 그때 보낸 주소와 함께 기본값
    g = AM.build_groups()["groups"][0]
    assert g["owner"] == {"name": OWNER_B, "mail": MAIL_B}


def test_previous_title_is_remembered_as_the_default(env):
    AM.mark_sent([_item("A.pptx", [CODE1], [CODE2], sig="old")], MAIL_OUT, "관리자", OUTSIDE, "매니저님")
    g = AM.build_groups()["groups"][0]
    assert g["owner"] == {"name": OUTSIDE, "mail": MAIL_OUT} and g["title"] == "매니저님"


# ── 문구 ───────────────────────────────────────────────────
def test_render_lists_every_file_and_escapes_html():
    items = [_item("<b>x</b>&.pptx", [CODE1, CODE2], ["(생성 필요)"]), _item("B.pptx", [], [CODE3])]
    subject, html_body, text = AM.render_code_mismatch(items, {"받는사람": "김가나 매니저님", "보낸사람": "홍길동"})
    assert "코드" in subject
    assert "기술교육사업기획팀 홍길동입니다" in html_body and "기술교육사업기획팀 홍길동입니다" in text
    # 받는 사람 자리가 이름+호칭으로 채워지고, 호칭과 '안녕하세요'는 같은 줄(줄바꿈으로 갈라지면 안 됨) — 소개는 그다음 줄
    assert text.startswith("김가나 매니저님, 안녕하세요.\n기술교육사업기획팀 홍길동입니다.\n\n아래 보고서의")
    assert "<p>김가나 매니저님, 안녕하세요.<br>기술교육사업기획팀 홍길동입니다.</p>" in html_body
    assert "님,\n안녕하세요" not in text and "님,<br>안녕하세요" not in html_body
    assert "<b>x</b>" not in html_body and "&lt;b&gt;x&lt;/b&gt;&amp;.pptx" in html_body
    assert f"{CODE1}, {CODE2}" in html_body and "(생성 필요)" in html_body
    assert text.count("재무 코드:") == 2 and "재무 코드: -" in text   # 코드가 없으면 하이픈
    ths = re.findall(r"<th style=\"([^\"]*)\"", html_body)
    assert len(ths) == 5 and all("text-align:center" in t for t in ths)   # 표 머리글은 전부 가운데 정렬
    assert "파일 경로" in html_body and text.count("파일 경로: -") == 2    # 경로를 모르면 하이픈


# ── 필수값: 받는 사람·보낸 사람 ───────────────────────────────
def test_fill_replaces_placeholders_and_escapes_html_values():
    t = "{받는사람}님 / {보낸사람}"
    assert AM.fill(t, {"받는사람": "A<b>", "보낸사람": "B"}, ("받는사람", "보낸사람")) == "A<b>님 / B"
    assert AM.fill(t, {"받는사람": "A<b>", "보낸사람": "B"}, ("받는사람", "보낸사람"), escape=True) == "A&lt;b&gt;님 / B"


@pytest.mark.parametrize("values", [{"받는사람": "", "보낸사람": "홍"}, {"받는사람": "김", "보낸사람": "  "}, {"받는사람": "김"}])
def test_fill_refuses_when_a_required_field_is_empty(values):
    with pytest.raises(AM.MailFieldError, match="채워야"):
        AM.fill("{받는사람} {보낸사람}", values, ("받는사람", "보낸사람"))


def test_fill_refuses_leftover_placeholders():
    with pytest.raises(AM.MailFieldError, match="채우지 못한"):
        AM.fill("{받는사람} {모르는자리}", {"받는사람": "김"}, ("받는사람",))


@pytest.mark.parametrize("bad", ["", "  ", "9026704", "홍길동\n숨은 줄", "<script>", "가" * 21])
def test_person_name_must_be_a_real_name(bad):
    with pytest.raises(AM.MailFieldError):
        AM.clean_person(bad, "보낸 사람")


def test_send_and_preview_need_a_sender_name_and_never_fill_it_from_login_when_blank(env):
    ok = {"owner": OWNER_A, "files": ["A.pptx"], "sender": "홍길동"}
    p = env.client.post("/api/anomaly-mail/preview", json=ok).get_json()
    assert p["sender"] == "홍길동" and "홍길동입니다" in p["html"] and "홍길동입니다" in p["text"]
    # 화면에서 고친 이름(로그인한 관리자와 다른 사람)이 미리보기 본문에 그대로 반영됨
    p = env.client.post("/api/anomaly-mail/preview", json={**ok, "sender": "이권성"}).get_json()
    assert "이권성입니다" in p["html"] and "홍길동입니다" not in p["html"]
    for blank in ("", "   "):
        for url in ("/api/anomaly-mail/preview", "/api/anomaly-mail/send"):
            r = env.client.post(url, json={**ok, "sender": blank})
            assert r.status_code == 400 and "보낸 사람" in r.get_json()["error"]
    assert env.outlook.log == []                        # 화면에서 비웠으면 로그인 이름(홍길동)으로 대신 보내지 않음
    # 요청에 sender 키 자체가 없으면 로그인한 관리자 이름
    assert env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "files": ["A.pptx"]}).get_json()["ok"]
    assert "홍길동입니다" in env.outlook.log[0][1].HTMLBody


def test_send_needs_unknown_login_name_to_be_typed(env, monkeypatch):
    monkeypatch.setattr(AM, "_sender_name", lambda: "")          # 이름을 끝내 못 찾는 관리자
    r = env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "files": ["A.pptx"]})
    assert r.status_code == 400 and "보낸 사람" in r.get_json()["error"] and env.outlook.log == []
    r = env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "files": ["A.pptx"], "sender": "이권성"})
    assert r.get_json()["ok"] and "이권성입니다" in env.outlook.log[0][1].HTMLBody


# ── 명단 밖 받는 사람(Outlook 주소록) · 호칭 ──────────────────────
def test_recipient_outside_the_roster_is_found_in_the_outlook_address_book(env):
    body = {"owner": OUTSIDE, "title": "매니저님", "files": ["A.pptx"]}
    p = env.client.post("/api/anomaly-mail/preview", json=body).get_json()
    assert p["to"] == MAIL_OUT and p["source"] == "Outlook 주소록" and p["title"] == "매니저님"
    assert p["text"].startswith("박소민 매니저님, 안녕하세요.\n") and "<p>박소민 매니저님, 안녕하세요.<br>" in p["html"]
    assert env.client.post("/api/anomaly-mail/send", json=body).get_json()["ok"]
    assert env.outlook.log[0][1].To == MAIL_OUT
    rec = AM.load_sent()["A.pptx"]
    assert rec["owner"] == OUTSIDE and rec["title"] == "매니저님" and rec["to"] == MAIL_OUT


def test_roster_member_uses_the_roster_address_and_default_title_is_nim(env):
    p = env.client.post("/api/anomaly-mail/preview", json={"owner": OWNER_A, "files": ["A.pptx"]}).get_json()
    assert p["to"] == MAIL_A and p["source"] == "명단"
    assert p["text"].startswith("김가나님, 안녕하세요.\n")                   # 호칭을 안 적으면 '님'


@pytest.mark.parametrize("bad", ["매니저님\n숨은줄", "<b>", "가" * 11, "12"])
def test_title_must_be_a_short_word(bad):
    with pytest.raises(AM.MailFieldError):
        AM.clean_title(bad)


def test_title_can_be_blank():
    assert AM.clean_title("") == "" and AM.clean_title(None) == "" and AM.clean_title(" 책임님 ") == "책임님"


def test_lookup_outlook_resolves_one_person_or_refuses(monkeypatch):
    class Rec:
        def __init__(self, resolved, smtp="", addr=""):
            self.Resolved, self.Address = resolved, addr
            self.AddressEntry = types.SimpleNamespace(GetExchangeUser=lambda: types.SimpleNamespace(PrimarySmtpAddress=smtp))

        def Resolve(self):
            pass

    recs = {"유일": Rec(True, "u@example.com"), "여럿": Rec(False), "외부": Rec(True, "", "ext@example.com")}
    outlook = types.SimpleNamespace(Session=types.SimpleNamespace(CreateRecipient=lambda n: recs[n]))
    monkeypatch.setattr(SM, "outlook_app", lambda: outlook)   # env 픽스처를 안 써서 진짜 lookup_outlook을 직접 호출
    monkeypatch.setitem(sys.modules, "pythoncom", types.SimpleNamespace(CoInitialize=lambda: None, CoUninitialize=lambda: None))
    assert AM.lookup_outlook("유일") == "u@example.com"
    assert AM.lookup_outlook("외부") == "ext@example.com"                   # 외부 연락처는 Address가 곧 주소
    with pytest.raises(AM.MailFieldError, match="한 명으로 찾지 못"):
        AM.lookup_outlook("여럿")                                           # 없거나 동명이인 — 아무에게나 보내지 않음


# ── 참조(CC) ────────────────────────────────────────────────
def test_cc_names_are_split_cleaned_and_deduped():
    assert AM.clean_cc(None) == [] and AM.clean_cc("") == [] and AM.clean_cc([]) == []
    assert AM.clean_cc("이다라, 박소민;이다라\n 김가나 ", owner="김가나") == ["이다라", "박소민"]   # 중복·받는 사람 본인 제외
    assert AM.clean_cc(["이다라", "박소민, 최가온"]) == ["이다라", "박소민", "최가온"]


@pytest.mark.parametrize("bad", ["x@evil.com", "이다라<b>", "12345"])
def test_cc_must_be_names_not_addresses(bad):
    with pytest.raises(AM.MailFieldError):
        AM.clean_cc(bad)


def test_cc_has_a_limit():
    with pytest.raises(AM.MailFieldError, match="참조는"):
        AM.clean_cc([f"사람{chr(0xAC00 + i)}" for i in range(AM.MAX_CC + 1)])


def test_cc_is_put_on_the_same_mail_and_resolved_from_roster_or_outlook(env):
    body = {"owner": OWNER_A, "cc": [OWNER_B, OUTSIDE], "files": ["A.pptx"]}
    p = env.client.post("/api/anomaly-mail/preview", json=body).get_json()
    assert p["cc"] == [{"name": OWNER_B, "mail": MAIL_B, "source": "명단"},
                       {"name": OUTSIDE, "mail": MAIL_OUT, "source": "Outlook 주소록"}]
    assert env.client.post("/api/anomaly-mail/send", json=body).get_json()["cc"] == [MAIL_B, MAIL_OUT]
    m = env.outlook.log[0][1]
    assert m.To == MAIL_A and m.CC == f"{MAIL_B}; {MAIL_OUT}"
    assert AM.load_sent()["A.pptx"]["cc"] == [OWNER_B, OUTSIDE]


def test_no_cc_leaves_the_field_empty(env):
    env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "files": ["A.pptx"]})
    assert env.outlook.log[0][1].CC == "" and AM.load_sent()["A.pptx"]["cc"] == []


def test_cc_with_the_same_address_as_the_recipient_or_another_cc_is_dropped_once(env):
    env.contacts["김가나(별칭)"] = MAIL_A
    r = env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "cc": ["김가나(별칭)", OWNER_B], "files": ["A.pptx"]})
    assert r.status_code == 400        # 이름 형식(괄호)은 거절 — 주소 중복 제거는 아래 경우로
    env.contacts["김가나별칭"] = MAIL_A
    r = env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "cc": ["김가나별칭", OWNER_B, "이다라"], "files": ["A.pptx"]})
    assert r.get_json()["cc"] == [MAIL_B]                                  # 받는 사람과 같은 주소·같은 사람 두 번은 한 번만


def test_cc_never_accepts_a_raw_address_or_unfindable_name(env):
    for cc in (["x@evil.com"], ["없는사람"]):
        r = env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "cc": cc, "files": ["A.pptx"]})
        assert r.status_code == 400 and env.outlook.log == []


def test_previous_cc_is_remembered_as_the_default(env):
    env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "cc": [OWNER_B], "files": ["A.pptx"], "resend": True})
    assert env.client.get("/api/anomaly-mail").get_json()["groups"][0]["cc"] == [OWNER_B]


# ── 파일 경로 ──────────────────────────────────────────────
def test_render_shows_the_source_path_in_the_table_and_plain_text():
    path = PATH_ROOT + "<폴더>\\A.pptx"
    items = [{**_item("A.pptx", [CODE1], [CODE2]), "path": path}]
    _s, html_body, text = AM.render_code_mismatch(items, {"받는사람": "김가나님", "보낸사람": "홍길동"})
    assert "파일 경로" in html_body and PATH_ROOT + "&lt;폴더&gt;\\A.pptx" in html_body   # HTML에선 이스케이프됨
    assert f"   파일 경로: {path}" in text


def test_preview_and_send_include_the_source_path(env):
    p = env.client.post("/api/anomaly-mail/preview", json={"owner": OWNER_A, "files": ["A.pptx"]}).get_json()
    assert PATH_ROOT + "A.pptx" in p["html"] and PATH_ROOT + "A.pptx" in p["text"]
    env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "files": ["A.pptx"]})
    assert PATH_ROOT + "A.pptx" in env.outlook.log[0][1].HTMLBody


def test_unknown_source_path_does_not_block_sending(env, monkeypatch):
    monkeypatch.setattr(AM, "source_path", lambda f: "")
    p = env.client.post("/api/anomaly-mail/preview", json={"owner": OWNER_A, "files": ["A.pptx"]}).get_json()
    assert "파일 경로: -" in p["text"]                                  # 경로를 모르면 하이픈으로 나가고 보내기는 막지 않음
    r = env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "files": ["A.pptx"]})
    assert r.get_json()["ok"] and len(env.outlook.log) == 1


def test_source_path_falls_back_to_blank_when_the_folder_is_unreachable(monkeypatch):
    import extract_coverage

    def boom(name):
        raise OSError("NAS 접근 불가")
    monkeypatch.setattr(extract_coverage, "find_path", boom)
    assert AM.source_path("A.pptx") == ""


# ── API: 목록·미리보기·발송 ───────────────────────────────────
def test_list_returns_groups_contacts_and_sender(env):
    d = env.client.get("/api/anomaly-mail").get_json()
    assert d["ok"] and d["sender"] == "sender@example.com" and d["sender_name"] == "홍길동"
    assert "{받는사람}" in d["intro"] and "{보낸사람}" in d["intro"] and d["required"] == ["받는사람", "보낸사람"]
    assert d["groups"][0]["owner"] == {"name": OWNER_A, "mail": MAIL_A}
    assert {c["name"] for c in d["contacts"]} == {OWNER_A, OWNER_B}


def test_preview_matches_what_is_sent(env):
    p = env.client.post("/api/anomaly-mail/preview", json={"owner": OWNER_A, "files": ["A.pptx"]}).get_json()
    assert p["ok"] and p["to"] == MAIL_A and "A.pptx" in p["html"]
    assert env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "files": ["A.pptx"]}).get_json()["ok"]
    kind, m = env.outlook.log[0]
    assert kind == "send" and m.To == MAIL_A and m.Subject == p["subject"] and m.HTMLBody == p["html"]


def test_send_records_and_blocks_duplicate_until_resend(env):
    body = {"owner": OWNER_A, "files": ["A.pptx"]}
    r = env.client.post("/api/anomaly-mail/send", json=body)
    assert r.get_json()["ok"] and AM.load_sent()["A.pptx"]["to"] == MAIL_A and AM.load_sent()["A.pptx"]["owner"] == OWNER_A
    dup = env.client.post("/api/anomaly-mail/send", json=body)
    assert dup.status_code == 409 and dup.get_json()["already"] == ["A.pptx"]
    assert len(env.outlook.log) == 1                                   # 두 번째는 보내지 않음
    assert env.client.post("/api/anomaly-mail/send", json={**body, "resend": True}).get_json()["ok"]
    assert len(env.outlook.log) == 2


def test_send_groups_several_files_into_one_mail(env):
    env.items = [_item("A1.pptx", [CODE1], [CODE2]), _item("A2.pptx", [CODE1], [])]
    r = env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "files": ["A1.pptx", "A2.pptx"]})
    assert r.get_json()["count"] == 2 and len(env.outlook.log) == 1
    assert "A1.pptx" in env.outlook.log[0][1].HTMLBody and "A2.pptx" in env.outlook.log[0][1].HTMLBody
    assert set(AM.load_sent()) == {"A1.pptx", "A2.pptx"}


def test_draft_saves_without_sending_or_recording(env):
    r = env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "files": ["A.pptx"], "draft": True})
    assert r.get_json()["draft"] is True and env.outlook.log[0][0] == "save"
    assert AM.load_sent() == {}


def test_send_never_accepts_a_raw_address_or_unfindable_name(env):
    r = env.client.post("/api/anomaly-mail/send", json={"owner": "x@evil.com", "files": ["A.pptx"]})
    assert r.status_code == 400 and env.outlook.log == []                 # 주소를 이름 자리에 적는 건 형식에서 거절
    r = env.client.post("/api/anomaly-mail/send", json={"owner": "없는사람", "files": ["A.pptx"]})
    assert r.status_code == 400 and "주소록" in r.get_json()["error"] and env.outlook.log == []
    r = env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "to": "x@evil.com", "files": ["A.pptx"]})
    assert r.get_json()["ok"] and env.outlook.log[0][1].To == MAIL_A   # 요청의 to는 무시


def test_send_rejects_files_that_are_no_longer_anomalies(env):
    r = env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "files": ["A.pptx", "고쳐진.pptx"]})
    assert r.status_code == 409 and "고쳐진.pptx" in r.get_json()["error"] and env.outlook.log == []


def test_send_requires_owner_and_files(env):
    assert env.client.post("/api/anomaly-mail/send", json={"files": ["A.pptx"]}).status_code == 400
    assert env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "files": []}).status_code == 400


def test_outlook_failure_is_reported_and_not_recorded(env, monkeypatch):
    def boom():
        raise RuntimeError("Outlook 꺼짐")
    monkeypatch.setattr(SM, "outlook_app", boom)
    r = env.client.post("/api/anomaly-mail/send", json={"owner": OWNER_A, "files": ["A.pptx"]})
    assert r.status_code == 500 and "Outlook" in r.get_json()["error"] and AM.load_sent() == {}


@pytest.mark.parametrize("method,url", [("get", "/api/anomaly-mail"), ("post", "/api/anomaly-mail/preview"),
                                        ("post", "/api/anomaly-mail/send")])
def test_admin_only(env, monkeypatch, method, url):
    monkeypatch.setattr(auth, "is_admin", lambda req=None: False)
    r = getattr(env.client, method)(url, json={}) if method == "post" else env.client.get(url)
    assert r.status_code == 403 and env.outlook.log == []


# ── 공용 발송·명단 읽기(기존 시크릿 키 메일 회귀) ─────────────────
def test_secret_mail_send_one_still_sends_plain_body():
    o = FakeOutlook()
    SM.send_one(o, {"emp": "1", "name": "n", "mail": "x@example.com", "key": "KEY123"})
    kind, m = o.log[0]
    assert kind == "send" and m.To == "x@example.com" and "KEY123" in m.Body and m.HTMLBody is None


def test_read_contacts_needs_no_secret_key_column(tmp_path):
    wb = Workbook()
    ws = wb.active
    ws.append(["사용자명", "EMAIL"])
    ws.append([OWNER_A, MAIL_A])
    ws.append(["메일없음", "형식이상"])
    ws.append(["", "z@example.com"])
    path = tmp_path / "명단.xlsx"
    wb.save(path)
    assert SM.read_contacts(str(path)) == [{"name": OWNER_A, "mail": MAIL_A}]
