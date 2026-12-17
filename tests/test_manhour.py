"""맨아워 탭 백엔드(manhour.py, 2026-12-09) — 담당자별 매출·경상손익 계산과 검증.
총매출·경상손익은 실적현황(당월 추정 매출·경상손익, 프로젝트코드 매칭) — 2026-12-10에 재무 PPT에서 바꿈. 직접원가는 안 씀.

기준 사례는 docs/manhour-spec.md §4: 매출 6,000,000원 프로젝트, 참여비율 10/20/30/40%인데 맨아워 비중은 2.7/4.0/40.0/53.3%.
참여비율 기준 담당 매출 600,000/1,200,000/1,800,000/2,400,000, 맨아워 기준 160,000/240,000/2,400,000/3,200,000.
합성 데이터·임시 파일만 쓴다(실제 data/·NAS 무접촉)."""
import pandas as pd
import pytest

import auth
import manhour as mh

FIN_COLS = ["project_code", "year", "stage", "revenue", "direct_cost", "filename"]   # 시험 데이터(재무 표)·final_finance 전용


@pytest.fixture(autouse=True)
def _no_demo(monkeypatch, tmp_path):
    """실제 data/manhour_demo(시험 데이터)가 있어도 테스트가 흔들리지 않게 시험 폴더를 빈 임시 폴더로."""
    monkeypatch.setattr(mh, "DEMO_DIR", tmp_path / "no_demo")


def fin_df(*rows):
    """재무 표(시험 데이터 전용 final_finance 입력)."""
    return pd.DataFrame([dict(zip(FIN_COLS, r)) for r in rows], columns=FIN_COLS)


def fin(*rows):
    """총매출·경상손익 소스(perf_money 결과 모양) — 행 = (코드, 연도, 진행, 총매출(원), 경상손익(원), 이름)."""
    return {r[0]: {"year": r[1], "stage": r[2], "revenue": r[3], "profit": r[4], "name": r[5], "rows": 1,
                   "perf_year": int(r[1]) if str(r[1]).isdigit() else 0, "perf_month": 12, "source": "perf"} for r in rows}


def row(code, person, mm, pct, name="프로젝트", file="a_착수.pptx", stage="착수", mtime="2026-12-01 10:00:00", task="과업", start="2026-04-20", end="2026-06-20"):
    return {"프로젝트코드": code, "프로젝트명": name, "담당자": person, "과업내용": task, "과업기간": f"{start} ~ {end}", "과업시작": start,
            "과업종료": end, "맨아워": mm, "참여비율": pct, "비고": "-", "파트명": "PM", "보고단계": stage, "파일명": file,
            "최종수정일시": mtime, "처리일시": "2026-12-09 10:00:00"}


PEOPLE = {n: {"team": "1팀", "part": "PM"} for n in ["최성현", "김덕기"]} | {n: {"team": "2팀", "part": "SW"} for n in ["이권성", "어정인"]}
REF_ROWS = [row("H06A", "최성현", 1, 10, "혁신융합대학"), row("H06A", "김덕기", 1.5, 20, "혁신융합대학"),
            row("H06A", "이권성", 15, 30, "혁신융합대학"), row("H06A", "어정인", 20, 40, "혁신융합대학")]
REF_FIN = fin(("H06A", "2026", "착수", 6_000_000, 1_200_000, "혁신융합대학"))   # 경상손익 20%


def model(rows, money, people=PEOPLE):
    return mh.build_model(rows, money, people)


def by_person(m):
    return {l["person"]: l for l in m["lines"]}


# ── 계산: 기준 사례 ────────────────────────────────────────────────────────
def test_reference_case_uses_participation_ratio_and_flags_share_diff():
    m = model(REF_ROWS, REF_FIN)
    p = by_person(m)
    assert [p[n]["rev"] for n in ["최성현", "김덕기", "이권성", "어정인"]] == [600_000, 1_200_000, 1_800_000, 2_400_000]
    # 경상손익도 참여비율대로 배분(프로젝트 경상손익 1,200,000 × 10/20/30/40%)
    assert [p[n]["profit"] for n in ["최성현", "김덕기", "이권성", "어정인"]] == [120_000, 240_000, 360_000, 480_000]
    assert all("dc" not in l for l in m["lines"])                   # 직접원가는 안 씀
    assert round(p["최성현"]["share"], 1) == 2.7 and round(p["어정인"]["share"], 1) == 53.3
    proj = m["projects"]["H06A"]
    assert proj["status"] == "share_diff" and proj["pct_ok"] and not proj["share_ok"]
    assert proj["rev_sum"] == 6_000_000 and proj["rev_ok"]         # Σ담당 매출 = 총매출
    assert all(l["share_diff"] for l in m["lines"])                 # 네 명 모두 비중이 다름


def test_matching_share_is_ok():
    rows = [row("H99A", "최성현", 3, 30), row("H99A", "김덕기", 7, 70)]
    m = model(rows, fin(("H99A", "2026", "착수", 1_000_000, 100_000, "f")))
    assert m["projects"]["H99A"]["status"] == "ok"
    assert not any(l["share_diff"] for l in m["lines"])


def test_final_stage_row_is_used_not_earlier_ones():
    f = fin_df(("H99A", "2026", "제안", 100, 10, "p"), ("H99A", "2026", "완료", 900, 90, "c"), ("H99A", "2026", "착수", 500, 50, "s"))
    got = mh.final_finance(f)["H99A"]
    assert (got["stage"], got["revenue"], got["direct_cost"], got["history_count"]) == ("완료", 900, 90, 3)
    assert got["history_stages"] == ["제안", "착수", "완료"]


def test_same_code_same_stage_takes_later_row_and_additional_stages_rank_after_complete():
    f = fin_df(("H99A", "2026", "착수", 100, 10, "old"), ("H99A", "2026", "착수", 200, 20, "new"))
    assert mh.final_finance(f)["H99A"]["revenue"] == 200
    f2 = fin_df(("H99B", "2026", "완료", 100, 10, "c"), ("H99B", "2026", "추가제안", 150, 15, "ap"))
    assert mh.final_finance(f2)["H99B"]["stage"] == "추가제안"


def test_invalid_finance_year_becomes_unknown():
    assert mh.final_finance(fin_df(("H99A", "-", "착수", 1, 1, "f")))["H99A"]["year"] == mh.UNKNOWN_YEAR
    assert mh.final_finance(fin_df(("H99A", "2026.0", "착수", 1, 1, "f")))["H99A"]["year"] == "2026"


# ── 담당자 합산(가중평균) ──────────────────────────────────────────────────
def test_person_participation_is_revenue_weighted_not_a_simple_average():
    rows = [row("H99A", "최성현", 5, 50), row("H99A", "김덕기", 5, 50, ), row("H99B", "최성현", 1, 10, file="b.pptx"), row("H99B", "김덕기", 9, 90, file="b.pptx")]
    f = fin(("H99A", "2026", "착수", 1000, 100, "a"), ("H99B", "2026", "착수", 3000, 300, "b"))
    m = model(rows, f)
    agg = mh.aggregate_person([l for l in m["lines"] if l["person"] == "최성현"], m["projects"])
    assert agg["rev"] == 800 and agg["profit"] == 80                   # 1000×50% + 3000×10% / 100×50% + 300×10%
    assert agg["profit_rate"] == 10.0                                  # 80 ÷ 800 (합 ÷ 합)
    assert agg["pct_weighted"] == 20.0                                 # 800 ÷ 4000 — 단순 평균(30%)이 아님
    assert agg["projects"] == 2 and agg["mm_sum"] == 6
    assert agg["period_start"] == "2026-04-20" and agg["period_end"] == "2026-06-20"


def test_person_participation_simple_average_is_a_separate_value_excluding_projects_without_perf():
    # 가중평균(pct_weighted)과 별개의 비교용 단순 평균 — 프로젝트별 참여비율을 프로젝트 수로 나눔, 실적 없는 프로젝트는 분모에서도 뺌
    rows = [row("H99A", "최성현", 5, 50), row("H99A", "김덕기", 5, 50), row("H99B", "최성현", 1, 10, file="b.pptx"), row("H99B", "김덕기", 9, 90, file="b.pptx"),
            row("H99C", "최성현", 1, 3, file="c.pptx"), row("H99C", "김덕기", 1, 97, file="c.pptx")]
    f = fin(("H99A", "2026", "착수", 1000, 100, "a"), ("H99B", "2026", "착수", 3000, 300, "b"))      # H99C는 실적 없음
    m = model(rows, f)
    agg = mh.aggregate_person([l for l in m["lines"] if l["person"] == "최성현"], m["projects"])
    assert agg["pct_simple"] == 30.0 and agg["pct_weighted"] == 20.0   # (50 + 10) ÷ 2 vs 800 ÷ 4000
    assert agg["projects"] == 3                                        # 참여 프로젝트 수에는 실적 없는 것도 셈


def test_person_participation_simple_average_adds_two_lines_of_the_same_project_and_is_none_without_perf():
    rows = [row("H99A", "최성현", 3, 30), row("H99A", "최성현", 1, 20, task="다른 과업"), row("H99A", "김덕기", 6, 50),
            row("H99X", "김덕기", 1, 100, file="x.pptx")]
    m = model(rows, fin(("H99A", "2026", "착수", 1000, 100, "a")))
    assert mh.aggregate_person([l for l in m["lines"] if l["person"] == "최성현"], m["projects"])["pct_simple"] == 50.0   # 한 프로젝트에 줄 둘 → 30 + 20
    assert mh.aggregate_person([l for l in m["lines"] if l["project_key"] == "H99X"], m["projects"])["pct_simple"] is None


def test_person_share_simple_average_differs_from_participation_only_where_share_differs_and_is_none_when_mm_missing():
    # 맨아워 비중 단순 평균 — 프로젝트 A는 참여비율=비중(50/50), B는 참여비율 10 ↔ 비중 20(1:4)
    rows = [row("H99A", "최성현", 5, 50), row("H99A", "김덕기", 5, 50), row("H99B", "최성현", 2, 10, file="b.pptx"), row("H99B", "김덕기", 8, 90, file="b.pptx")]
    f = fin(("H99A", "2026", "착수", 1000, 100, "a"), ("H99B", "2026", "착수", 3000, 300, "b"))
    m = model(rows, f)
    agg = mh.aggregate_person([l for l in m["lines"] if l["person"] == "최성현"], m["projects"])
    assert agg["pct_simple"] == 30.0 and agg["share_simple"] == 35.0   # (50 + 10) ÷ 2 vs (50 + 20) ÷ 2
    assert agg["share_weighted"] == round((500 + 600) / 4000 * 100, 2)   # 가중평균은 따로: 1100 ÷ 4000
    rows[1]["맨아워"] = ""                                              # 참여자 한 명의 맨아워가 비면 비중을 못 구함 → 일부만 평균내지 않고 None
    m2 = model(rows, f)
    agg2 = mh.aggregate_person([l for l in m2["lines"] if l["person"] == "최성현"], m2["projects"])
    assert agg2["share_simple"] is None


def test_person_row_has_total_project_revenue_and_profit_without_applying_ratio():
    """1뎁스 '총 프로젝트 매출·경상손익' = 참여한 프로젝트 자체의 총매출·경상손익 합(참여비율·맨아워 미적용). 개인 담당 값과 나란히 비교하려는 값."""
    rows = [row("H99A", "최성현", 5, 50), row("H99A", "김덕기", 5, 50), row("H99B", "최성현", 1, 10, file="b.pptx"), row("H99B", "김덕기", 9, 90, file="b.pptx")]
    f = fin(("H99A", "2026", "착수", 1000, 100, "a"), ("H99B", "2026", "착수", 3000, 300, "b"))
    m = model(rows, f)
    agg = mh.aggregate_person([l for l in m["lines"] if l["person"] == "최성현"], m["projects"])
    assert agg["total_rev"] == 4000 and agg["total_profit"] == 400     # 1000+3000 / 100+300 — 50%·10%를 곱하기 전
    assert agg["rev"] == 800 and agg["profit"] == 80                   # 개인 담당(×참여비율)은 따로 그대로
    assert agg["rev"] / agg["total_rev"] * 100 == agg["pct_weighted"]  # 총 프로젝트 매출 × 참여비율(가중평균) = 개인 담당 매출


def test_total_project_values_count_each_project_once_and_skip_projects_without_perf():
    rows = [row("H99A", "가", 5, 30), row("H99A", "가", 5, 20, file="x.pptx"), row("H99A", "나", 10, 50), row("H99Z", "가", 5, 100, file="z.pptx")]
    f = fin(("H99A", "2026", "착수", 1000, 100, "a"))                   # H99Z는 실적현황에 없음
    m = model(rows, f)
    agg = mh.aggregate_person([l for l in m["lines"] if l["person"] == "가"], m["projects"])
    assert agg["projects"] == 2
    assert agg["total_rev"] == 1000 and agg["total_profit"] == 100     # 같은 프로젝트 두 줄이어도 한 번만, 실적 없는 프로젝트는 빠짐
    only_nofin = mh.aggregate_person([l for l in m["lines"] if l["project_key"] == "H99Z"], m["projects"])
    assert only_nofin["total_rev"] is None and only_nofin["total_profit"] is None   # 전부 없으면 0이 아니라 값 없음


def test_data_endpoint_returns_total_project_columns_and_sorts_by_them(api):
    d = api("/api/manhour/data", year="2026")
    assert all("total_rev" in r and "total_profit" in r and "profit_rate" in r for r in d["data"])
    assert all("total_dc" not in r and "dc" not in r for r in d["data"])
    asc = api("/api/manhour/data", year="2026", sort_by="total_rev", sort_dir="asc")["data"]
    vals = [r["total_rev"] for r in asc if r["total_rev"] is not None]
    assert vals == sorted(vals)


# ── 상태 우선순위(조용히 틀리지 않기) ───────────────────────────────────────
@pytest.mark.parametrize("rows,fin_df,expected", [
    ([row("H99A", "가", 5, 50), row("H99A", "나", 5, 50)], fin(("H99Z", "2026", "착수", 1, 1, "f")), "no_finance"),
    ([row("H99A", "가", 5, None), row("H99A", "나", 5, 50)], fin(("H99A", "2026", "착수", 1000, 1, "f")), "bad_value"),
    ([row("H99A", "가", "약 5", 50), row("H99A", "나", 5, 50)], fin(("H99A", "2026", "착수", 1000, 1, "f")), "bad_value"),
    ([row("H99A", "가", 5, 40), row("H99A", "나", 5, 50)], fin(("H99A", "2026", "착수", 1000, 1, "f")), "pct_sum"),
    ([row("H99A", "가", 5, 0.4), row("H99A", "나", 5, 0.6)], fin(("H99A", "2026", "착수", 1000, 1, "f")), "pct_sum"),   # 0.4/0.6을 40/60%로 추측하지 않음
    ([row("H99A", "가", 1, 50), row("H99A", "나", 9, 50)], fin(("H99A", "2026", "착수", 1000, 1, "f")), "share_diff"),
    ([row("H99A", "가", 5, 50), row("H99A", "나", 5, 50)], fin(("H99A", "2026", "착수", 1000, 1, "f")), "ok"),
])
def test_status(rows, fin_df, expected):
    assert model(rows, fin_df)["projects"]["H99A"]["status"] == expected


def test_no_finance_lines_have_no_money_but_still_exist():
    m = model([row("H99A", "가", 5, 100)], fin(("H99Z", "2026", "착수", 1, 1, "f")))
    l = m["lines"][0]
    assert l["rev"] is None and l["profit"] is None and not l["calc_ok"]
    assert mh.aggregate_person([l], m["projects"])["rev"] == 0 and mh.aggregate_person([l], m["projects"])["pct_weighted"] is None


def test_mm_total_zero_is_a_value_problem_with_a_reason_not_a_silent_share_diff():
    """맨아워 합이 0이면 비중을 못 구함 — 예전엔 줄별 근거 없이 '상이'였음. 이제 값 확인 필요 + 사유."""
    m = model([row("H99A", "가", 0, 50), row("H99A", "나", 0, 50)], fin(("H99A", "2026", "착수", 1000, 1, "f")))
    p = m["projects"]["H99A"]
    assert p["status"] == "bad_value" and "맨아워 합이 0" in p["issue"]
    assert all(l["share"] is None and l["rev_mm"] is None and not l["share_diff"] for l in m["lines"])


# ── 같은 코드의 여러 PPT ───────────────────────────────────────────────────
def test_most_advanced_manhour_file_wins_per_code():
    rows = [row("H99A", "가", 1, 100, file="a_착수.pptx", stage="착수"), row("H99A", "나", 1, 100, file="a_완료.pptx", stage="완료")]
    sel = mh.select_manhour_rows(rows)
    assert [r["담당자"] for r in sel] == ["나"] and sel[0]["_other_files"] == 1


def test_same_stage_tie_goes_to_latest_modified():
    rows = [row("H99A", "가", 1, 100, file="a1.pptx", mtime="2026-12-01 09:00:00"), row("H99A", "나", 1, 100, file="a2.pptx", mtime="2026-12-02 09:00:00")]
    assert [r["담당자"] for r in mh.select_manhour_rows(rows)] == ["나"]


def test_placeholder_codes_from_different_files_are_different_projects():
    rows = [row("생성예정", "가", 1, 100, file="x.pptx"), row("생성예정", "나", 1, 100, file="y.pptx")]
    assert len(mh.select_manhour_rows(rows)) == 2
    m = model(rows, fin())
    assert len(m["projects"]) == 2 and {p["status"] for p in m["projects"].values()} == {"no_finance"}


def test_blank_code_or_person_rows_are_dropped():
    assert mh.select_manhour_rows([row("", "가", 1, 100), row("H99A", "", 1, 100)]) == []


# ── 담당자 명단 ────────────────────────────────────────────────────────────
def test_seed_people_most_frequent_combo_excludes_placeholder_and_flags_multi_team():
    perf = pd.DataFrame({"manager": ["가", "가", "가", "없음", "나", "나"],
                         "team": ["T1", "T1", "T2", "T1", "T2", "T3"],
                         "part": ["① AIㆍDS", "① AIㆍDS", "② SW", "① AIㆍDS", "⑥ PM", "⑥ PM"]})
    s = mh.seed_people_from_perf(perf)
    assert "없음" not in s
    assert (s["가"]["team"], s["가"]["part"], s["가"]["ambiguous"]) == ("T1", "AIㆍDS", True)   # 원문자 뗌
    assert s["나"]["ambiguous"] is True and s["나"]["source"] == "perf"
    assert mh.seed_people_from_perf(pd.DataFrame()) == {} and mh.seed_people_from_perf(None) == {}


def test_overrides_beat_perf_seed_and_unknown_people_are_unassigned(monkeypatch, tmp_path):
    monkeypatch.setattr(mh, "PEOPLE_PATH", tmp_path / "people.json")
    monkeypatch.setattr(mh, "_perf_df", lambda: pd.DataFrame({"manager": ["가"], "team": ["T1"], "part": ["① SW"]}))
    assert mh.effective_people()["가"]["source"] == "perf"
    mh.write_people_overrides({"가": {"team": "T9", "part": "PM"}}, "1234")
    assert mh.effective_people()["가"] == {"team": "T9", "part": "PM", "source": "admin", "ambiguous": False}
    m = mh.build_model([row("H99A", "모르는사람", 1, 100)], fin(("H99A", "2026", "착수", 100, 10, "f")), mh.effective_people())
    assert (m["lines"][0]["team"], m["lines"][0]["part"]) == (mh.UNASSIGNED, mh.UNASSIGNED)


def test_perf_failure_does_not_break_the_tab(monkeypatch, tmp_path):
    monkeypatch.setattr(mh, "PEOPLE_PATH", tmp_path / "people.json")
    monkeypatch.setattr(mh, "_perf_df", lambda: (_ for _ in ()).throw(RuntimeError("엑셀 못 읽음")))
    assert mh.effective_people() == {}


@pytest.mark.parametrize("raw", [None, [], {"가": "T1"}, {"": {"team": "T"}}, {"가": {"team": "x" * 41}}, {f"n{i}": {"team": "T"} for i in range(501)}])
def test_validate_people_rejects_bad_input(raw):
    assert mh.validate_people(raw)[1]


def test_validate_people_normalizes():
    out, err = mh.validate_people({" 가 ": {"team": " T1 ", "part": "① SW"}})
    assert err is None and out == {"가": {"team": "T1", "part": "SW"}}


# ── API ───────────────────────────────────────────────────────────────────
@pytest.fixture
def api(client, monkeypatch, tmp_path):
    state = {"rows": REF_ROWS + [row("H99A", "최성현", 3, 30, "기술 콘텐츠", file="b_착수.pptx"), row("H99A", "김덕기", 7, 70, "기술 콘텐츠", file="b_착수.pptx")],
             "fin": {**REF_FIN, **fin(("H99A", "2026", "착수", 1_000_000, 100_000, "기술 콘텐츠"))}}
    monkeypatch.setattr(mh, "EXCEL_PATH", str(tmp_path / "none.xlsx"))
    monkeypatch.setattr(mh, "PEOPLE_PATH", tmp_path / "people.json")
    monkeypatch.setattr(mh, "_load_rows", lambda: state["rows"])
    monkeypatch.setattr(mh, "_money", lambda: state["fin"])
    monkeypatch.setattr(mh, "_perf_base", lambda: (2026, 12))
    monkeypatch.setattr(mh, "_perf_df", lambda: pd.DataFrame({"manager": list(PEOPLE), "team": [PEOPLE[n]["team"] for n in PEOPLE], "part": [PEOPLE[n]["part"] for n in PEOPLE]}))

    def get(path, **q):
        r = client.get(path, query_string=q)
        assert r.status_code == 200, r.get_data(as_text=True)
        return r.get_json()
    get.client, get.state = client, state
    return get


def test_summary_levels_follow_team_and_part_filters(api):
    s = api("/api/manhour/summary", year="2026")
    assert s["level"] == "team" and {r["label"] for r in s["chart"]["rows"]} == {"1팀", "2팀"}
    assert api("/api/manhour/summary", year="2026", team="1팀")["level"] == "part"
    s = api("/api/manhour/summary", year="2026", team="1팀", part="PM")
    assert s["level"] == "person" and {r["label"] for r in s["chart"]["rows"]} == {"최성현", "김덕기"}
    s = api("/api/manhour/summary", year="2026", who="최성현")
    assert s["level"] == "project" and {r["label"] for r in s["chart"]["rows"]} == {"혁신융합대학", "기술 콘텐츠"}


def test_part_filter_takes_several_parts_and_the_level_follows_the_chips(api):
    # 파트 칩 여러 개(경영실적과 같은 다중 선택, 2026-12-10) — part를 반복해서 받음
    s = api("/api/manhour/summary", year="2026", part=["PM", "SW"])
    assert s["level"] == "part"                                         # 파트 여럿 → 파트별(팀 없이도)
    assert {r["label"] for r in s["chart"]["rows"]} == {"1팀 · PM", "2팀 · SW"}
    assert {c["person"] for c in s["persons"]} == set(PEOPLE)
    s = api("/api/manhour/summary", year="2026", part=["PM"])           # 파트 하나 → 개인별
    assert s["level"] == "person" and {r["label"] for r in s["chart"]["rows"]} == {"최성현", "김덕기"}
    s = api("/api/manhour/summary", year="2026", part=["PM"], who="최성현")
    assert s["level"] == "project"                                      # 담당자가 우선
    d = api("/api/manhour/data", year="2026", part=["PM", "SW"], page_size=50)
    assert {r["person"] for r in d["data"]} == set(PEOPLE)
    d = api("/api/manhour/data", year="2026", part=["SW"], page_size=50)
    assert {r["person"] for r in d["data"]} == {"이권성", "어정인"}


def test_filter_lines_still_accepts_a_single_part_string():
    lines = [{"year": "2026", "team": "1팀", "part": "PM", "person": "가"}, {"year": "2026", "team": "2팀", "part": "SW", "person": "나"}]
    assert [l["person"] for l in mh.filter_lines(lines, part="SW")] == ["나"]
    assert [l["person"] for l in mh.filter_lines(lines, part=["PM", "SW"])] == ["가", "나"]
    assert len(mh.filter_lines(lines, part=[])) == 2 and len(mh.filter_lines(lines, part="")) == 2


def test_summary_kpis_for_scope_and_for_person(api):
    k = api("/api/manhour/summary", year="2026")["kpis"]
    assert k["mode"] == "scope" and k["revenue"] == 7_000_000 and k["profit"] == 1_300_000   # 6,000,000 + 1,000,000 / 1,200,000 + 100,000
    assert k["profit_rate"] == round(1_300_000 / 7_000_000 * 100, 2) and "direct_cost" not in k and "direct_cost_rate" not in k
    assert k["people"] == 4 and k["projects"] == 2 and k["rev_per_head"] == 1_750_000
    assert k["valid_projects"] == 1 and k["status_counts"]["share_diff"] == 1
    assert [b["status"] for b in k["bad_projects"]] == ["share_diff"]
    p = api("/api/manhour/summary", year="2026", who="최성현")["kpis"]
    assert p["mode"] == "person" and p["revenue"] == 900_000 and p["projects"] == 2        # 600,000 + 300,000
    assert p["profit"] == 150_000 and p["profit_rate"] == round(150_000 / 900_000 * 100, 2)
    assert p["rev_of_projects_pct"] == round(900_000 / 7_000_000 * 100, 2) and p["lines"] == 2 and p["valid_lines"] == 1
    assert {(s["stage"], s["count"]) for s in p["stage_counts"]} == {("착수", 2)}
    assert p["share_diff_projects"] == ["혁신융합대학"]


def test_recon_is_exact_when_complete_and_unconfirmed_when_scoped(api):
    r = api("/api/manhour/summary", year="2026")["chart"]["recon"]
    assert r["complete"] and r["ok"] is True and r["rev_sum"] == r["project_total"] == 7_000_000 and r["diff"] == 0
    r = api("/api/manhour/summary", year="2026", team="1팀")["chart"]["recon"]
    assert r["complete"] is False and r["ok"] is None and r["rev_sum"] < r["project_total"]   # 한 팀만 보면 총매출과 안 맞는 게 정상


def test_recon_flags_missing_perf_as_unconfirmed(api):
    api.state["fin"] = REF_FIN                                   # H99A 실적현황에 없음
    r = api("/api/manhour/summary")["chart"]["recon"]
    assert r["ok"] is None


def test_person_cards_share_one_scale_and_contribution(api):
    s = api("/api/manhour/summary", year="2026")
    cards = {c["person"]: c for c in s["persons"]}
    assert cards["어정인"]["rev"] == 2_400_000 and cards["어정인"]["contribution"] == round(2_400_000 / 7_000_000 * 100, 2)
    assert cards["최성현"]["projects"] == 2 and cards["최성현"]["mm"] == 4
    assert s["scale"]["rev_max"] == 2_400_000 and s["scale"]["profit_max"] == 480_000 and "dc_max" not in s["scale"]
    assert cards["어정인"]["profit"] == 480_000 and cards["어정인"]["bars"][0]["profit"] == 480_000
    assert s["persons"][0]["person"] == "어정인"                    # 담당 매출 큰 순
    who = api("/api/manhour/summary", year="2026", who="최성현")
    assert len(who["persons"]) == 4                              # 사람을 골라도 카드는 그대로(고른 사람 강조는 화면)


def test_data_first_depth_rows_sort_search_and_page(api):
    d = api("/api/manhour/data", year="2026")
    assert d["total"] == 4 and d["data"][0]["person"] == "어정인"
    row_ = {r["person"]: r for r in d["data"]}["최성현"]
    assert row_["rev"] == 900_000 and row_["profit"] == 120_000 + 30_000 and row_["pct_weighted"] == round(900_000 / 7_000_000 * 100, 2)
    assert row_["profit_rate"] == round(150_000 / 900_000 * 100, 2) and row_["total_profit"] == 1_300_000
    assert (row_["projects"], row_["mm_sum"], row_["bad_projects"]) == (2, 4, 1)
    assert [r["person"] for r in api("/api/manhour/data", year="2026", sort_by="person", sort_dir="asc")["data"]] == ["김덕기", "어정인", "이권성", "최성현"]
    assert {r["person"] for r in api("/api/manhour/data", year="2026", search="기술 콘텐츠")["data"]} == {"최성현", "김덕기"}
    page = api("/api/manhour/data", year="2026", page_size=2, page=2, sort_by="person", sort_dir="asc")
    assert page["total"] == 4 and [r["person"] for r in page["data"]] == ["이권성", "최성현"]
    assert {r["team"] for r in api("/api/manhour/data", year="2026", team="2팀")["data"]} == {"2팀"}


def test_data_projects_second_depth_with_basis(api):
    d = api("/api/manhour/data/projects", year="2026", who="최성현")
    assert d["total"] == 2
    ref = next(r for r in d["data"] if r["code"] == "H06A")
    assert (ref["rev"], ref["profit"], ref["pct"], ref["mm"]) == (600_000, 120_000, 10, 1)
    assert ref["profit_rate"] == 20.0 and "dc" not in ref
    assert ref["status"] == "share_diff" and ref["share_diff"] and round(ref["share"], 1) == 2.7
    b = ref["basis"]
    assert (b["total_revenue"], b["total_profit"], b["profit_rate"], b["pct_sum"], b["mm_sum"], b["rev_sum"], b["rev_ok"]) == (6_000_000, 1_200_000, 20.0, 100, 37.5, 6_000_000, True)
    assert (b["perf_progress"], b["perf_rows"], b["perf_name"], b["perf_year"], b["perf_month"]) == ("착수", 1, "혁신융합대학", 2026, 12)
    assert b["manhour_file"] == "a_착수.pptx" and b["manhour_stage"] == "착수"
    assert not any(k in b for k in ("direct_cost", "direct_cost_zero", "finance_stage", "finance_file", "finance_history"))
    assert [r["rev"] for r in d["data"]] == sorted([r["rev"] for r in d["data"]], reverse=True)


def test_data_projects_requires_who(api):
    assert api.client.get("/api/manhour/data/projects").status_code == 400


def test_unknown_profit_is_none_not_zero(api):
    """실적에 경상손익 칸이 비어 있으면 0원이 아니라 값 없음 — 합계·손익률도 None(0원·0%로 보이지 않게)."""
    api.state["fin"] = {"H06A": {**REF_FIN["H06A"], "profit": None}, "H99A": {**REF_FIN["H06A"], "revenue": 1_000_000, "profit": None}}
    d = api("/api/manhour/data/projects", year="2026", who="최성현")
    assert all(r["profit"] is None and r["profit_rate"] is None for r in d["data"])
    k = api("/api/manhour/summary", year="2026")["kpis"]
    assert k["revenue"] == 7_000_000 and k["profit"] is None and k["profit_rate"] is None
    row_ = {r["person"]: r for r in api("/api/manhour/data", year="2026")["data"]}["최성현"]
    assert row_["profit"] is None and row_["total_profit"] is None and row_["profit_rate"] is None


def test_negative_profit_is_kept_and_scale_uses_absolute_value(api):
    api.state["fin"] = {"H06A": {**REF_FIN["H06A"], "profit": -600_000}, "H99A": {**REF_FIN["H06A"], "revenue": 1_000_000, "profit": 100_000}}
    s = api("/api/manhour/summary", year="2026")
    cards = {c["person"]: c for c in s["persons"]}
    assert cards["어정인"]["profit"] == -240_000 and cards["어정인"]["profit_rate"] == -10.0        # -600,000 × 40% / 2,400,000
    assert s["scale"]["profit_max"] == 240_000                                                     # 부호를 뗀 최댓값(막대 폭용)
    assert s["kpis"]["profit"] == -500_000 and s["kpis"]["profit_rate"] == round(-500_000 / 7_000_000 * 100, 2)


def test_summary_reports_the_perf_base_month(api):
    assert api("/api/manhour/summary", year="2026")["base"]["perf"] == {"year": 2026, "month": 12}


def test_profit_rate_is_a_weighted_average_over_known_lines_only():
    """손익률은 Σ손익 ÷ Σ매출(가중평균). 손익을 모르는 프로젝트의 매출이 분모에만 들어가 비율이 낮아지면 안 됨."""
    rows = [row("H99A", "가", 1, 100), row("H99B", "가", 1, 100, file="b.pptx"), row("H99C", "가", 1, 100, file="c.pptx")]
    money = fin(("H99A", "2026", "착수", 1000, 100, "a"), ("H99B", "2026", "착수", 3000, -300, "b"))
    money["H99C"] = {**fin(("H99C", "2026", "착수", 5000, 0, "c"))["H99C"], "profit": None}
    m = model(rows, money)
    agg = mh.aggregate_person(m["lines"], m["projects"])
    assert agg["rev"] == 9000 and agg["profit"] == -200
    assert agg["profit_rate"] == round(-200 / 4000 * 100, 2)           # H99C(손익 모름)의 매출 5,000은 분모에서 뺌 — 단순 평균(10%·-10%)도 아님


# ── 맨아워 기준(비교용) — 참여비율은 안 씀 ──────────────────────────────────
def _mm_two_projects():
    """A(매출 1000·경상손익 100): 가 1 M/M·나 1 M/M / B(3000·300): 가 1·다 9 — 가의 참여비율은 일부러 50%로 다르게(맨아워 비중과 구분)."""
    rows = [row("H99A", "가", 1, 50), row("H99A", "나", 1, 50), row("H99B", "가", 1, 50, file="b.pptx"), row("H99B", "다", 9, 50, file="b.pptx")]
    return rows, fin(("H99A", "2026", "착수", 1000, 100, "a"), ("H99B", "2026", "착수", 3000, 300, "b"))


def test_mm_based_person_total_is_summed_per_project_not_a_ratio_of_total_manhours():
    rows, money = _mm_two_projects()
    m = model(rows, money)
    agg = mh.aggregate_person([l for l in m["lines"] if l["person"] == "가"], m["projects"])
    # 프로젝트별: 1000 × 1/2 + 3000 × 1/10 = 500 + 300. 지름길(가의 맨아워 2 ÷ 전체 12 = 16.7% × 4000 ≈ 667)이 아님
    assert agg["rev_mm"] == 800 and agg["profit_mm"] == 80
    assert agg["share_weighted"] == 20.0                               # 800 ÷ 4000 — 맨아워 합계 옆 '맨아워 비율'(가중평균)
    assert agg["rev"] == 2000 and agg["pct_weighted"] == 50.0          # 참여비율 기준은 그대로(PPT 참여비율 50%·50%)
    assert agg["mm_sum"] == 2


def test_mm_based_values_do_not_use_the_participation_ratio_at_all():
    rows, money = _mm_two_projects()
    base = model(rows, money)
    changed = model([{**r, "참여비율": 25} if r["담당자"] == "가" else r for r in rows], money)       # 가의 참여비율만 바꿈
    pick = lambda m: mh.aggregate_person([l for l in m["lines"] if l["person"] == "가"], m["projects"])   # noqa: E731
    assert pick(base)["rev_mm"] == pick(changed)["rev_mm"] == 800 and pick(base)["rev"] != pick(changed)["rev"]


def test_mm_based_is_none_when_any_participant_manhour_is_missing_so_shares_are_not_inflated():
    rows, money = _mm_two_projects()
    rows = [r if r["담당자"] != "다" else {**r, "맨아워": None} for r in rows]      # B의 다 맨아워가 비면 가의 비중(1 ÷ 합)이 부풀려짐
    m = model(rows, money)
    agg = mh.aggregate_person([l for l in m["lines"] if l["person"] == "가"], m["projects"])
    assert agg["rev_mm"] is None and agg["profit_mm"] is None and agg["share_weighted"] is None   # 일부(A 500)만 더해 작아 보이게 하지 않음
    assert agg["rev"] == 2000                                                                  # 참여비율 기준은 영향 없음
    only_a = mh.aggregate_person([l for l in m["lines"] if l["person"] == "나"], m["projects"])
    assert only_a["rev_mm"] == 500                                                             # 문제 없는 프로젝트만 참여한 사람은 그대로


def test_mm_based_skips_projects_without_perf_and_is_none_when_all_missing():
    rows = [row("H99A", "가", 1, 50), row("H99A", "나", 1, 50), row("H99Z", "가", 1, 100, file="z.pptx")]
    m = model(rows, fin(("H99A", "2026", "착수", 1000, 100, "a")))                          # H99Z는 실적현황에 없음
    agg = mh.aggregate_person([l for l in m["lines"] if l["person"] == "가"], m["projects"])
    assert agg["rev_mm"] == 500 and agg["profit_mm"] == 50                                    # 실적 없는 프로젝트는 참여비율 합계처럼 빠짐
    nofin = mh.aggregate_person([l for l in m["lines"] if l["project_key"] == "H99Z"], m["projects"])
    assert nofin["rev_mm"] is None and nofin["profit_mm"] is None and nofin["share_weighted"] is None


def test_mm_based_profit_is_none_when_project_profit_is_unknown_but_revenue_is_not():
    rows = [row("H99A", "가", 1, 50), row("H99A", "나", 1, 50)]
    money = {"H99A": {**fin(("H99A", "2026", "착수", 1000, 100, "a"))["H99A"], "profit": None}}
    m = model(rows, money)
    agg = mh.aggregate_person([l for l in m["lines"] if l["person"] == "가"], m["projects"])
    assert agg["rev_mm"] == 500 and agg["profit_mm"] is None


def test_data_endpoint_returns_mm_based_columns_and_diff_has_profit_for_both_bases(api):
    d = api("/api/manhour/data", year="2026")
    assert all({"rev_mm", "profit_mm", "share_weighted"} <= set(r) for r in d["data"])
    row_ = {r["person"]: r for r in d["data"]}["최성현"]
    # H06A(6,000,000·경상손익 1,200,000): 최성현 1 ÷ 37.5 / H99A(1,000,000·100,000): 최성현 3 ÷ 10
    assert row_["rev_mm"] == round(6_000_000 / 37.5 + 300_000, 2) and row_["profit_mm"] == round(1_200_000 / 37.5 + 30_000, 2)
    assert row_["share_weighted"] == round(row_["rev_mm"] / 7_000_000 * 100, 2)
    asc = api("/api/manhour/data", year="2026", sort_by="share_weighted", sort_dir="asc")["data"]
    vals = [r["share_weighted"] for r in asc if r["share_weighted"] is not None]
    assert vals == sorted(vals)
    pop = api("/api/manhour/diff", code="H06A", year="2026")
    p = {x["person"]: x for x in pop["people"]}
    assert pop["total_profit"] == 1_200_000
    assert (p["최성현"]["profit_by_pct"], p["최성현"]["profit_by_mm"], p["최성현"]["profit_diff"]) == (120_000, 32_000, -88_000)
    assert pop["totals"]["profit_by_pct"] == 1_200_000 and pop["totals"]["profit_by_mm"] == 1_200_000     # 두 기준 모두 합은 프로젝트 경상손익


def test_all_project_totals_count_each_project_once_ignore_team_part_person_filters_and_report_missing(api):
    """'모든 사람이 진행한 전체 프로젝트' 총매출·경상손익 — 연도만 적용, 필터로는 안 변함, 프로젝트마다 한 번씩."""
    base = api("/api/manhour/summary", year="2026")["base"]["all_projects"]
    # H06A 6,000,000·1,200,000 + H99A 1,000,000·100,000 — 참여자가 4명이어도 프로젝트당 한 번
    assert base == {"projects": 2, "missing": 0, "total_revenue": 7_000_000, "total_profit": 1_300_000}
    for q in ({"team": "1팀"}, {"team": "1팀", "part": "PM"}, {"who": "최성현"}):
        assert api("/api/manhour/summary", year="2026", **q)["base"]["all_projects"] == base      # 필터를 바꿔도 같은 값
    api.state["rows"] = api.state["rows"] + [row("H99Z", "최성현", 1, 100, "실적 없는 프로젝트", file="z.pptx")]
    # 실적에 없는 프로젝트도 PPT 과업 시작일의 연도(2026)로 잡혀 기본 화면에서 건수(missing)로 드러남(예전엔 '미상'이라 사라졌음)
    got = api("/api/manhour/summary", year="2026")["base"]["all_projects"]
    assert got["projects"] == 3 and got["missing"] == 1 and got["total_revenue"] == 7_000_000
    assert api("/api/manhour/summary", year="2026")["kpis"]["status_counts"]["no_finance"] == 1
    api.state["rows"] = []
    assert api("/api/manhour/summary", year="2026")["base"]["all_projects"] == {"projects": 0, "missing": 0, "total_revenue": None, "total_profit": None}


def test_weighted_denominators_count_each_project_once_even_when_a_person_has_two_lines():
    """같은 사람이 한 프로젝트에 두 줄(과업 둘, 30%+20%)이어도 분모(프로젝트 총매출)는 한 번 — 예전엔 두 번 들어가 가중평균이 절반(25%)으로 나왔음."""
    rows = [row("H99A", "가", 5, 30, task="설계"), row("H99A", "가", 5, 20, task="개발"), row("H99A", "나", 10, 50)]
    m = model(rows, fin(("H99A", "2026", "착수", 1000, 100, "a")))
    mine = [l for l in m["lines"] if l["person"] == "가"]
    agg = mh.aggregate_person(mine, m["projects"])
    assert agg["rev"] == 500 and agg["total_rev"] == 1000
    assert agg["pct_weighted"] == 50.0                                  # 500 ÷ 1000 (예전: 500 ÷ 2000 = 25.0)
    assert agg["share_weighted"] == 50.0                                # 맨아워 기준도 (5+5)/20 = 50%
    k = mh.build_kpis(mine, m["projects"], "가")
    assert k["participating_total_revenue"] == 1000 and k["rev_of_projects_pct"] == 50.0


# ── 2026-12-10 검증 보강: 프로젝트명 대조 · 연도 · 허용 오차 · 값 범위 · 실적 매출 0 ──────────────
def _perf_money(code, name, revenue=1000, profit=100, names=None):
    return {code: {**fin((code, "2026", "착수", revenue, profit, name))[code], "names": names if names is not None else [name]}}


@pytest.mark.parametrize("ppt,perf,expected,hint", [
    ("[정부 교육부] ’26년_혁신융합대학 온라인 플랫폼&콘텐츠 운영", "[정부 교육부] 26년_혁신융합대학 온라인 플랫폼&콘텐츠 운영_", "ok", False),       # 같은 프로젝트(표기만 다름)
    ("[정부 산업부] ’26년_기업인재개발기관 지정 신청_PM", "[정부 고용부] 26년_K뉴딜 아카데미_신사업", "name_mismatch", True),                        # 시험 PPT에서 실제로 걸린 경우(유사도 ~0.08)
    ("(HMC) 26년_제조SW아카데미_미모", "[HMC 제조솔루션본부] 26년 미래모빌리티_통합계약_", "ok", True),                                           # 이름이 꽤 달라 참고 표시만(상태는 그대로)
])
def test_project_name_check_flags_code_typos_without_false_alarms_on_renamed_projects(ppt, perf, expected, hint):
    m = model([row("H99A", "가", 1, 100, name=ppt)], _perf_money("H99A", perf))
    p = m["projects"]["H99A"]
    assert p["status"] == expected and p["name_hint"] is hint
    if expected == "name_mismatch":
        assert "프로젝트코드 오타" in p["issue"] and p["name_sim"] < mh.NAME_MISMATCH
        assert m["lines"][0]["rev"] == 1000                       # 금액은 계산돼 있되(합계에 들어감) 상태로 경고


def test_project_name_check_uses_the_closest_name_when_the_perf_code_has_several_rows_and_skips_unknown_names():
    money = _perf_money("H99A", "[고객] 26년_완전히 다른 이름", names=["[고객] 26년_완전히 다른 이름", "[정부 교육부] 26년_혁신융합대학 온라인 플랫폼"])
    assert model([row("H99A", "가", 1, 100, name="[정부 교육부] ’26년_혁신융합대학 온라인 플랫폼 운영")], money)["projects"]["H99A"]["status"] == "ok"
    assert model([row("H99A", "가", 1, 100, name="")], money)["projects"]["H99A"]["name_sim"] is None          # PPT 프로젝트명이 비면 비교하지 않음
    assert model([row("H99A", "가", 1, 100, name="x")], fin(("H99A", "2026", "착수", 1000, 100, "a")))["projects"]["H99A"]["status"] == "ok"   # 실적 이름 정보가 없으면(시험 데이터) 비교 안 함


def test_zero_revenue_perf_project_is_flagged_not_shown_as_normal():
    p = model([row("H99A", "가", 1, 100)], fin(("H99A", "2026", "드롭", 0, 0, "x")))["projects"]["H99A"]
    assert p["status"] == "zero_revenue" and "0원" in p["issue"]


@pytest.mark.parametrize("mm_pct,expected", [
    (((1, 33), (1, 33), (1, 34)), "ok"),            # 정수 %로 반올림하고 합을 100에 맞춘 입력(비중 33.33 vs 34 = 0.67%p) — 예전엔 '상이'
    (((1, 33.3), (1, 33.3), (1, 33.3)), "ok"),      # 합 99.9 — 예전엔 '합 ≠ 100%'
    (((1, 40), (1.5, 60)), "ok"),                   # 1 : 1.5 = 40% : 60% — 정확히 같음
    (((1, 33), (1, 33), (1, 33)), "pct_sum"),       # 합 99%는 진짜 어긋남
    (((1, 32), (1, 33), (1, 35)), "share_diff"),    # 비중 33.33 vs 35는 1.67%p — 반올림으로 설명이 안 되는 차이
    (((3, 25), (2, 55), (2, 20)), "share_diff"),    # 비중 42.86/28.57/28.57 vs 25/55/20 — 크게 다름
])
def test_tolerances_accept_rounded_percentages_but_catch_real_differences(mm_pct, expected):
    rows = [row("H99A", f"사람{i}", mm, pct) for i, (mm, pct) in enumerate(mm_pct)]
    assert model(rows, fin(("H99A", "2026", "착수", 1000, 100, "a")))["projects"]["H99A"]["status"] == expected


def test_money_reconciliation_tolerates_the_same_rounding_as_the_percentage_sum():
    """참여비율 33.3×3(합 99.9)을 정상으로 받았으면 Σ담당 매출 ≠ 총매출(0.1%)도 합계 검증에서 정상이어야 함 — 예전엔 1원 오차라 ✗였음."""
    m = model([row("H99A", n, 1, 33.3) for n in "가나다"], fin(("H99A", "2026", "착수", 5_000_000_000, 100, "a")))
    assert m["projects"]["H99A"]["status"] == "ok" and m["projects"]["H99A"]["rev_ok"] is True
    r = mh.reconcile(m["lines"], m["projects"], m["lines"])
    assert r["ok"] is True and r["diff"] == pytest.approx(-5_000_000.0, rel=1e-6)   # 0.1% = 500만원 부족(안 나눠진 몫)이지만 허용 범위
    m2 = model([row("H99A", n, 1, 30) for n in "가나다"], fin(("H99A", "2026", "착수", 5_000_000_000, 100, "a")))
    assert m2["projects"]["H99A"]["status"] == "pct_sum" and m2["projects"]["H99A"]["rev_ok"] is False


@pytest.mark.parametrize("pct,mm,reason", [
    (-10, 5, "범위 밖"), (110, 5, "범위 밖"), (50, -1, "음수"), ("1,5", 5, "숫자로 읽지 못함"), (50, "1,5", "숫자로 읽지 못함"),
    (float("nan"), 5, "숫자로 읽지 못함"), (50, float("inf"), "숫자로 읽지 못함"), (None, 5, "빈 칸"), (50, None, "빈 칸"),
])
def test_out_of_range_and_unreadable_values_become_value_problems_with_a_reason(pct, mm, reason):
    rows = [row("H99A", "가", mm, pct), row("H99A", "나", 5, 50)]
    p = model(rows, fin(("H99A", "2026", "착수", 1000, 100, "a")))["projects"]["H99A"]
    assert p["status"] == "bad_value" and reason in p["issue"] and "가:" in p["issue"]


def test_percent_sign_and_plain_numbers_still_parse():
    assert mh._num_pm("40%") == 40 and mh._num_pm(" 12.5 ") == 12.5 and mh._num_pm(7) == 7.0 and mh._num_pm("1,5") is None
    assert mh._num_pm("nan") is None and mh._num_pm(float("inf")) is None and mh._num_pm("") is None


def test_unmatched_projects_take_their_year_from_the_ppt_so_they_stay_visible_in_the_default_year():
    f = fin(("H99A", "2026", "착수", 1000, 100, "a"))
    m = model([row("H99Z", "가", 1, 100, file="z.pptx", start="2025-10-01", end="2026-03-31")], f)
    assert m["projects"]["H99Z"]["year"] == "2025" and m["projects"]["H99Z"]["status"] == "no_finance"      # 과업 시작일의 연도
    m = model([row("H99Z", "가", 1, 100, file="26년_신규_착수.pptx", start="", end="")], f)
    assert m["projects"]["H99Z"]["year"] == "2026"                                                         # 시작일이 없으면 파일명의 '26년'
    m = model([row("H99Z", "가", 1, 100, file="신규.pptx", start="", end="")], f)
    assert m["projects"]["H99Z"]["year"] == mh.UNKNOWN_YEAR                                                # 단서가 전혀 없을 때만 미상
    assert model([row("H99A", "가", 1, 100, start="2025-01-01")], f)["projects"]["H99A"]["year"] == "2026"  # 실적에 맞춘 프로젝트는 금액의 연도(실적 시트 연도)


def test_status_label_for_missing_perf_says_perf_not_finance():
    assert mh.STATUS_LABELS["no_finance"] == "실적 없음"


# ── 실적현황 매칭(perf_money) ────────────────────────────────────────────────
def perf_frame(*rows):
    cols = ["project_code", "project_name", "category", "progress", "jun_check_total", "operating_profit"]
    return pd.DataFrame([dict(zip(cols, r)) for r in rows], columns=cols)


def test_perf_money_matches_by_code_uses_revenue_rows_and_converts_thousand_won_to_won():
    df = perf_frame(("E126600126010001", "프로젝트", "매출", "착수", 1_000_000, 200_000),    # 천원 → 10억 / 2억
                    ("E126600126010001", "프로젝트", "원가", "착수", 600_000, 0))            # 원가행은 안 씀(원가행의 BA~BG는 0)
    got = mh.perf_money(df, 2026, 9)["E126600126010001"]
    assert got["revenue"] == 1_000_000_000 and got["profit"] == 200_000_000
    assert (got["stage"], got["rows"], got["name"], got["year"], got["perf_year"], got["perf_month"]) == ("착수", 1, "프로젝트", "2026", 2026, 9)


def test_perf_money_sums_rows_with_the_same_code_and_takes_the_most_advanced_progress():
    df = perf_frame(("E126600126010001", "K뉴딜 SW", "매출", "착수", 100, 10), ("E126600126010001", "K뉴딜 EM", "매출", "완료", 200, -30))
    got = mh.perf_money(df, 2026, 9)["E126600126010001"]
    assert got["revenue"] == 300_000 and got["profit"] == -20_000 and got["rows"] == 2 and got["stage"] == "완료"


def test_perf_money_skips_placeholder_codes_and_unfilled_profit_is_none():
    df = perf_frame(("생성예정", "임시", "매출", "제안", 100, 10), ("E126600126010002", "정식", "매출", "제안", 500, None))
    got = mh.perf_money(df, 2026, 9)
    assert list(got) == ["E126600126010002"]                       # 임시 코드는 프로젝트가 여럿일 수 있어 안 맞춤 → '실적 없음'
    assert got["E126600126010002"]["profit"] is None               # 경상손익 칸이 비면 0이 아니라 값 없음


def test_perf_money_does_not_treat_a_project_name_as_a_code():
    """실적은 프로젝트코드가 빈 행을 프로젝트명으로 채워 둠 — 그 이름이 '코드'로 매칭되면 안 됨."""
    df = perf_frame(("[정부 고용부] 26년_K뉴딜 아카데미_신사업", "이름뿐인 행", "매출", "착수", 100, 10), ("E126600126010003", "정식", "매출", "착수", 100, 10))
    assert list(mh.perf_money(df, 2026, 9)) == ["E126600126010003"]


def test_perf_money_handles_empty_and_missing_columns():
    assert mh.perf_money(None) == {} and mh.perf_money(pd.DataFrame()) == {}
    assert mh.perf_money(pd.DataFrame({"project_code": ["E126600126010001"]})) == {}


def test_demo_mode_prefers_perf_values_for_codes_that_exist_in_perf(monkeypatch, tmp_path):
    """시험 데이터 모드라도 실적현황에 있는 코드는 실적 값(경상손익 포함), 없는 시험 코드만 시험 재무 표의 매출(경상손익 없음)."""
    demo = tmp_path / "demo"
    _write_demo(demo)
    monkeypatch.setattr(mh, "DEMO_DIR", demo)
    monkeypatch.setattr(mh, "EXCEL_PATH", str(tmp_path / "real.xlsx"))
    monkeypatch.setattr(mh, "_perf_base", lambda: (2026, 10))
    monkeypatch.setattr(mh, "_perf_df", lambda: perf_frame(("E126600126010001", "실적 프로젝트", "매출", "착수", 10, 1)))
    got = mh._money()
    assert got["H99D"]["profit"] is None and got["H99D"]["revenue"] == 1000 and got["H99D"]["source"] == "demo"
    assert got["E126600126010001"]["profit"] == 1000 and got["E126600126010001"]["source"] == "perf"
    monkeypatch.setattr(mh, "_perf_df", lambda: (_ for _ in ()).throw(RuntimeError("엑셀 못 읽음")))
    assert set(mh._money()) == {"H99D"}                              # 실적을 못 읽어도 시험 데이터는 그대로


def test_money_comes_from_perf_and_failure_leaves_everything_unmatched(monkeypatch):
    monkeypatch.setattr(mh, "_perf_base", lambda: (2026, 9))
    monkeypatch.setattr(mh, "_perf_df", lambda: perf_frame(("E126600126010001", "p", "매출", "착수", 10, 1)))
    assert mh._money()["E126600126010001"]["revenue"] == 10_000
    monkeypatch.setattr(mh, "_perf_df", lambda: (_ for _ in ()).throw(RuntimeError("엑셀 못 읽음")))
    assert mh._money() == {}                                       # 탭은 뜨고 프로젝트는 전부 '실적 없음'으로 드러남


def test_diff_popup_both_bases(api):
    d = api("/api/manhour/diff", code="H06A", year="2026")
    assert d["status"] == "share_diff" and d["total_revenue"] == 6_000_000 and d["mm_sum"] == 37.5 and d["pct_sum"] == 100
    p = {x["person"]: x for x in d["people"]}
    assert (p["최성현"]["rev_by_pct"], p["최성현"]["rev_by_mm"]) == (600_000, 160_000)
    assert (p["어정인"]["rev_by_pct"], p["어정인"]["rev_by_mm"]) == (2_400_000, 3_200_000)
    assert p["이권성"]["diff"] == 600_000 and p["최성현"]["diff"] == -440_000
    assert d["totals"] == {"rev_by_pct": 6_000_000, "rev_by_mm": 6_000_000, "profit_by_pct": 1_200_000, "profit_by_mm": 1_200_000}
    assert api.client.get("/api/manhour/diff", query_string={"code": "NOPE"}).status_code == 404


def test_options_years_teams_parts_and_unassigned(api):
    api.state["rows"] = api.state["rows"] + [row("H06A", "신입", 1, 0, "혁신융합대학")]
    o = api("/api/manhour/options")
    assert o["years"] == ["2026"] and o["teams"] == ["1팀", "2팀", "미지정"]
    assert o["parts_by_team"]["1팀"] == ["PM"] and o["unassigned"] == ["신입"]
    assert next(p for p in o["persons"] if p["name"] == "최성현")["projects"] == 2


def test_empty_state_keeps_the_same_shape(api):
    full = api("/api/manhour/summary", year="2026")
    api.state["rows"] = []
    empty = api("/api/manhour/summary", year="2026")
    assert set(empty) == set(full) and set(empty["kpis"]) == set(full["kpis"]) and set(empty["chart"]) == set(full["chart"])
    assert empty["base"]["empty"] is True and empty["persons"] == [] and empty["chart"]["rows"] == []
    assert api("/api/manhour/data")["data"] == [] and api("/api/manhour/options")["years"] == []


def test_people_endpoints_read_for_everyone_write_for_admin_only(api, monkeypatch):
    got = api("/api/settings/manhour-people")
    assert got["people"]["최성현"]["source"] == "perf"
    r = api.client.put("/api/settings/manhour-people", json={"people": {"최성현": {"team": "9팀", "part": "AI"}}})
    assert r.status_code == 200 and r.get_json()["count"] == 1
    assert api("/api/settings/manhour-people")["people"]["최성현"] == {"team": "9팀", "part": "AI", "source": "admin", "ambiguous": False}
    assert api("/api/manhour/summary", year="2026", team="9팀")["kpis"]["people"] == 1       # 고친 명단이 바로 집계에 반영
    assert api.client.put("/api/settings/manhour-people", json={"people": "x"}).status_code == 400
    monkeypatch.setattr(auth, "is_admin", lambda req=None: False)
    assert api.client.put("/api/settings/manhour-people", json={"people": {}}).status_code == 403


# ── 관리자 한정(2026-12-11) ────────────────────────────────────────────────
MANHOUR_URLS = ["/api/manhour/options", "/api/manhour/summary", "/api/manhour/data", "/api/manhour/data/projects?who=최성현",
                "/api/manhour/diff?code=H06A", "/api/settings/manhour-people"]


@pytest.mark.parametrize("url", MANHOUR_URLS)
def test_manhour_is_admin_only(api, monkeypatch, url):
    monkeypatch.setattr(auth, "is_admin", lambda req=None: False)          # 로그인은 했지만 관리자가 아닌 사람
    r = api.client.get(url)
    assert r.status_code == 403 and r.get_json() == {"ok": False, "error": "관리자만 볼 수 있습니다"}


@pytest.mark.parametrize("url", MANHOUR_URLS)
def test_manhour_is_open_to_any_admin(api, url):
    assert api.client.get(url).status_code == 200                           # 관리자라면 사번과 상관없이(소유자 한 명 제한은 거둠)


def test_manhour_ai_and_download_are_admin_only(client, monkeypatch):
    monkeypatch.setattr(auth, "is_admin", lambda req=None: False)
    r = client.get("/api/ai/manhour")
    assert r.status_code == 403 and r.get_json()["error"] == "관리자만 볼 수 있습니다"
    assert client.get("/api/download/manhour").status_code == 403
    assert "manhour" not in {f["key"] for f in client.get("/api/download").get_json()["files"]}
    monkeypatch.setattr(auth, "is_admin", lambda req=None: True)
    assert "manhour" in {f["key"] for f in client.get("/api/download").get_json()["files"]}


# ── 시험 데이터(프로토타입) 폴백 ────────────────────────────────────────────
def _write_demo(d, with_people=True):
    import json
    d.mkdir(parents=True)
    pd.DataFrame([row("H99D", "시험가", 3, 30, "시험"), row("H99D", "시험나", 7, 70, "시험")], columns=mh._MH_COLS).to_excel(d / mh.DEMO_MANHOUR_NAME, sheet_name="취합", index=False)
    pd.DataFrame([["H99D", "2026", "착수", 1000, 100, "x"]], columns=FIN_COLS).to_excel(d / mh.DEMO_FINANCE_NAME, sheet_name="취합", index=False)
    if with_people:
        (d / mh.DEMO_PEOPLE_NAME).write_text(json.dumps({"시험가": {"team": "시험팀", "part": "PM"}}, ensure_ascii=False), encoding="utf-8")


def test_demo_data_is_used_only_when_real_file_is_missing(monkeypatch, tmp_path):
    demo = tmp_path / "demo"
    _write_demo(demo)
    monkeypatch.setattr(mh, "DEMO_DIR", demo)
    monkeypatch.setattr(mh, "EXCEL_PATH", str(tmp_path / "real.xlsx"))
    monkeypatch.setattr(mh, "PEOPLE_PATH", tmp_path / "people.json")
    monkeypatch.setattr(mh, "_perf_df", lambda: pd.DataFrame())
    assert mh.demo_active()
    m = mh.get_model()                                         # 시험 맨아워 + 시험 재무 + 시험 명단
    assert {l["person"] for l in m["lines"]} == {"시험가", "시험나"}
    assert m["projects"]["H99D"]["status"] == "ok" and m["projects"]["H99D"]["total_revenue"] == 1000
    assert m["projects"]["H99D"]["total_profit"] is None            # 시험 데이터엔 경상손익이 없음(재무 표의 매출만)
    people = mh.effective_people()
    assert people["시험가"]["source"] == "demo" and by_person(m)["시험가"]["team"] == "시험팀" and by_person(m)["시험나"]["team"] == mh.UNASSIGNED
    # 관리자 수정이 시험 명단보다 우선
    mh.write_people_overrides({"시험가": {"team": "관리자팀", "part": "SW"}}, "1")
    assert mh.effective_people()["시험가"]["source"] == "admin"
    # 실제 추출 파일이 생기면 시험 데이터는 자동으로 무시
    (tmp_path / "real.xlsx").write_bytes(b"x")
    assert not mh.demo_active()


def test_demo_data_stays_on_while_the_real_file_has_no_rows_and_yields_once_it_has(monkeypatch, tmp_path):
    """2026-12-17: 추출을 돌렸는데 PPT에 맨아워 슬라이드가 아직 없어 0행인 실제 파일이 생기면 시험 데이터가 꺼져 화면이 비었음"""
    demo = tmp_path / "demo"
    _write_demo(demo)
    monkeypatch.setattr(mh, "DEMO_DIR", demo)
    real = tmp_path / "real.xlsx"
    monkeypatch.setattr(mh, "EXCEL_PATH", str(real))
    pd.DataFrame([], columns=mh._MH_COLS).to_excel(real, sheet_name="취합", index=False)   # 머리글만 있는 빈 취합
    assert mh.demo_active()
    pd.DataFrame([row("H1", "가", 1, 100)], columns=mh._MH_COLS).to_excel(real, sheet_name="취합", index=False)
    import os as _os
    _os.utime(real, (_os.path.getmtime(real) + 5, _os.path.getmtime(real) + 5))             # 수정 시각이 바뀐 새 파일
    assert not mh.demo_active()                                                              # 실제 데이터가 한 행이라도 있으면 실제 데이터
    # 시험 데이터가 없으면 비어 있어도 켜지지 않음, 못 읽는 파일은 비었다고 단정하지 않음
    monkeypatch.setattr(mh, "DEMO_DIR", tmp_path / "nothing")
    assert not mh.demo_active()


def test_demo_flag_reaches_the_api(client, monkeypatch, tmp_path):
    demo = tmp_path / "demo"
    _write_demo(demo)
    monkeypatch.setattr(mh, "DEMO_DIR", demo)
    monkeypatch.setattr(mh, "EXCEL_PATH", str(tmp_path / "real.xlsx"))
    monkeypatch.setattr(mh, "PEOPLE_PATH", tmp_path / "people.json")
    monkeypatch.setattr(mh, "_perf_df", lambda: pd.DataFrame())
    assert client.get("/api/manhour/summary").get_json()["base"]["demo"] is True
    assert client.get("/api/manhour/options").get_json()["demo"] is True


def test_demo_flag_is_false_without_demo_data(api):
    assert api("/api/manhour/summary")["base"]["demo"] is False
