"""맨아워 탭 AI 현황 인사이트(2026-12-10) — 지표는 전부 Python이 계산, 개인 이름은 AI에 안 넘김, 시험 데이터는 분석 안 함, 캐시.

H-Chat·실제 data/는 안 건드림(_call_hchat·캐시 파일·모델을 바꿔 끼움)."""
import json

import pandas as pd
import pytest

import ai_insight as ai
import manhour as mh

PEOPLE = {"최성현": {"team": "1팀", "part": "PM"}, "김덕기": {"team": "1팀", "part": "PM"},
          "이권성": {"team": "2팀", "part": "SW"}, "어정인": {"team": "2팀", "part": "SW"}}


def _row(code, person, mm, pct, name="혁신융합대학"):
    return {"프로젝트코드": code, "프로젝트명": name, "담당자": person, "과업내용": "과업", "과업기간": "2026-04-01 ~ 2026-06-30", "과업시작": "2026-04-01",
            "과업종료": "2026-06-30", "맨아워": mm, "참여비율": pct, "비고": "-", "파트명": "PM", "보고단계": "착수", "파일명": f"{code}.pptx",
            "최종수정일시": "2026-12-01 10:00:00", "처리일시": "2026-12-09 10:00:00"}


def _model():
    rows = [_row("H06A", "최성현", 1, 10), _row("H06A", "김덕기", 1.5, 20), _row("H06A", "이권성", 15, 30), _row("H06A", "어정인", 20, 40),   # 상이
            _row("H06B", "최성현", 5, 50, "정상 프로젝트"), _row("H06B", "이권성", 5, 50, "정상 프로젝트")]                                      # 정상
    # 총매출·경상손익 = 실적현황 값(원) — H06A 경상손익 20%, H06B 25%
    money = {code: {"year": "2026", "stage": "착수", "revenue": rev, "profit": profit, "name": code, "rows": 1, "perf_year": 2026, "perf_month": 9, "source": "perf"}
             for code, rev, profit in [("H06A", 600_000_000, 120_000_000), ("H06B", 200_000_000, 50_000_000)]}
    return mh.build_model(rows, money, PEOPLE)


def test_metrics_are_precomputed_in_eok_and_never_contain_person_names():
    m = ai._build_manhour_metrics(_model())
    text = json.dumps(m, ensure_ascii=False)
    for name in PEOPLE:
        assert name not in text                                   # 개인 이름은 AI에 안 넘김(개인 비교·평가 방지)
    assert m["기준연도"] == "2026"
    # 담당 매출 합 = 6억×100% + 2억×(50+50)% = 8억, 경상손익 1.2억 + 0.5억 = 1.7억 — 이미 억 단위로 환산돼서 전달
    assert m["전체"]["담당매출_억"] == 8.0 and m["전체"]["담당경상손익_억"] == 1.7
    # 1.7 ÷ 8 = 21.25% → 화면(소수 첫째 자리)과 같게 반올림해 21.3 (파이썬 round였다면 21.2)
    assert m["전체"]["손익률_퍼센트"] == 21.3 and m["전체"]["프로젝트수"] == 2 and m["전체"]["참여인원"] == 4
    assert "직접원가" not in text.replace("직접원가는 이 탭에서 다루지 않음", "")           # 직접원가는 안 넘김(산식 설명의 '다루지 않음' 문장만 예외)
    assert "실적현황" in m["금액출처"]
    teams = {t["팀"]: t for t in m["팀별"]}
    assert teams["1팀"]["담당매출_억"] == round((600_000_000 * 0.3 + 200_000_000 * 0.5) / 1e8, 2) and teams["1팀"]["인원"] == 2
    assert teams["2팀"]["담당매출_억"] == round((600_000_000 * 0.7 + 200_000_000 * 0.5) / 1e8, 2)
    assert {(p["팀"], p["파트"]) for p in m["파트별"]} == {("1팀", "PM"), ("2팀", "SW")}


def test_input_validation_section_counts_statuses_and_names_projects_to_check():
    v = ai._build_manhour_metrics(_model())["입력검증"]
    assert v["정상_프로젝트"] == 1 and v["맨아워비중과_참여비율상이"] == 1 and v["실적현황에_없음"] == 0
    assert v["프로젝트명_불일치(코드오타의심)"] == 0 and v["실적매출_0원"] == 0
    assert v["확인필요_프로젝트"] == [{"프로젝트": "혁신융합대학", "상태": mh.STATUS_LABELS["share_diff"]}]
    assert v["합계검증_담당매출합_eq_총매출"] == "일치"
    assert ai._build_manhour_metrics(_model())["팀파트_미지정_인원"] == 0


def test_empty_model_has_no_metrics():
    assert ai._build_manhour_metrics({"lines": [], "projects": {}}) == {}


def test_prompt_explains_allocated_profit_and_forbids_individual_comparison_and_guessing():
    p = ai._MANHOUR_SYSTEM_PROMPT
    assert "배분값" in p and "실적현황의 당월 추정" in p and "직접원가는 이 탭에 없으니" in p       # 경상손익은 배분한 값이고 직접원가는 안 다룸
    assert "개인 이름은 전달되지 않습니다" in p and "추측하지 마세요" in p and "참여비율 기준으로 계산된 값" in p
    assert "손익·이익률을 언급하거나 계산하지 마세요" not in p                                     # 옛 '손익 금지' 문구가 남아 있으면 모순


# ── 분석 함수: 캐시·시험 데이터 ──────────────────────────────────────────
@pytest.fixture
def env(monkeypatch, tmp_path):
    monkeypatch.setattr(ai, "_CACHE_FILE", str(tmp_path / "cache.json"))
    monkeypatch.setattr(mh, "demo_active", lambda: False)
    monkeypatch.setattr(mh, "get_model", _model)
    monkeypatch.setattr(ai, "_manhour_data_key", lambda: "KEY1")
    calls = []
    monkeypatch.setattr(ai, "_call_hchat", lambda system, user, max_tokens=1600: (calls.append((system, user)) or "분석문"))
    return calls


def test_analysis_calls_hchat_once_then_reuses_cache_until_data_changes_or_forced(env, monkeypatch):
    first = ai.get_manhour_analysis()
    assert first["text"] == "분석문" and first["data_key"] == "KEY1" and len(env) == 1
    system, user = env[0]
    assert system == ai._MANHOUR_SYSTEM_PROMPT and "최성현" not in user and "담당매출_억" in user and "담당경상손익_억" in user
    ai.get_manhour_analysis()
    assert len(env) == 1                                           # 같은 원본이면 H-Chat 안 부름
    monkeypatch.setattr(ai, "_manhour_data_key", lambda: "KEY2")
    ai.get_manhour_analysis()
    assert len(env) == 2                                           # 원본이 바뀌면 다시
    import time; time.sleep(1.1)
    ai.get_manhour_analysis(force=True)
    assert len(env) == 3                                           # 강제 재분석


def test_demo_data_is_never_analyzed_or_cached(env, monkeypatch):
    monkeypatch.setattr(mh, "demo_active", lambda: True)
    r = ai.get_manhour_analysis()
    assert "분석할 수 없습니다" in r["text"] and r["generated_at"] is None
    assert env == [] and ai._load_cache().get("manhour") is None


def test_no_data_returns_message_without_calling_hchat(env, monkeypatch):
    monkeypatch.setattr(mh, "get_model", lambda: {"lines": [], "projects": {}})
    r = ai.get_manhour_analysis()
    assert "분석할 수 없습니다" in r["text"] and env == []


def test_route_returns_analysis_and_maps_failure_to_502(client, env, monkeypatch):
    assert client.get("/api/ai/manhour").get_json()["text"] == "분석문"
    monkeypatch.setattr(ai, "_call_hchat", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("H_CHAT_API_KEY가 설정되지 않았습니다")))
    monkeypatch.setattr(ai, "_manhour_data_key", lambda: "KEY-NEW")
    r = client.get("/api/ai/manhour")
    assert r.status_code == 502 and "H_CHAT_API_KEY" in r.get_json()["error"]


def test_manhour_download_is_listed_and_served(client, monkeypatch, tmp_path):
    import downloads
    f = tmp_path / "맨아워 데이터 추출.xlsx"
    f.write_bytes(b"PK\x03\x04dummy")
    monkeypatch.setitem(downloads._FILES["manhour"], "resolve", lambda: str(f))
    item = {i["key"]: i for i in client.get("/api/download").get_json()["files"]}["manhour"]
    assert item["label"] == "맨아워 데이터" and item["available"] is True and item["generated"] is False
    r = client.get("/api/download/manhour")
    assert r.status_code == 200 and r.data.startswith(b"PK")
    monkeypatch.setitem(downloads._FILES["manhour"], "resolve", lambda: str(tmp_path / "없음.xlsx"))
    assert client.get("/api/download/manhour").status_code == 404
