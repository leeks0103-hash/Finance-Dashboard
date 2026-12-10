"""맨아워 PPT 추출(scripts/extract_manhour_ppt.py, 2026-12-09) — 표 해석·증분·덮어쓰기·정리.

합성 PPTX와 임시 폴더·임시 엑셀로만 검증한다(실제 data/·NAS·PowerPoint 무접촉)."""
import importlib.util
import os
from pathlib import Path

import pytest
from openpyxl import load_workbook
from pptx import Presentation
from pptx.util import Inches

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("_extract_manhour_under_test", ROOT / "scripts" / "extract_manhour_ppt.py")
m = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(m)

HEADER = ["프로젝트 코드", "담당자", "과업 내용", "과업 기간", "맨아워(M/M)", "프로젝트 참여 비율", "비고"]
FIN_HEADER = ["프로젝트 코드", "구분", "총 매출", "지출 합계", "직접 원가"]


def mh_grid(code="H99A", people=(("최성현", "총괄", "3", "30%"), ("김덕기", "운영", "7", "70%")), period="2026.04.08 ~\n2026.07.07"):
    return [HEADER] + [[code, p[0], p[1], period, p[2], p[3], "-"] for p in people]


def fin_grid(code="H99A", stages=("제안", "착수")):
    return [FIN_HEADER] + [[code, s, "1,000", "100", "10"] for s in stages]


_NS = ('xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
       'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
       'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"')
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_TREE = ('<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
         '<p:grpSpPr/></p:spTree></p:cSld>')
_SKELETON = {
    "[Content_Types].xml": (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
        '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>'
        '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>'
        '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>'),
    "_rels/.rels": (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                    f'<Relationship Id="rId1" Type="{_REL}/officeDocument" Target="ppt/presentation.xml"/></Relationships>'),
    "ppt/presentation.xml": (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation {_NS}>'
                             '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
                             '<p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>'),
    "ppt/_rels/presentation.xml.rels": (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                                        f'<Relationship Id="rId1" Type="{_REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/></Relationships>'),
    "ppt/slideMasters/slideMaster1.xml": (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster {_NS}>{_TREE}'
                                          '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" '
                                          'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
                                          '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>'),
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                                                     f'<Relationship Id="rId1" Type="{_REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'
                                                     f'<Relationship Id="rId2" Type="{_REL}/theme" Target="../theme/theme1.xml"/></Relationships>'),
    "ppt/slideLayouts/slideLayout1.xml": f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout {_NS} type="blank">{_TREE}</p:sldLayout>',
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                                                     f'<Relationship Id="rId1" Type="{_REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>'),
    "ppt/theme/theme1.xml": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="t"/>',
}


def _blank_presentation():
    """python-pptx 기본 템플릿(default.pptx)에 기대지 않는 빈 프레젠테이션 — 이 PC는 보안 에이전트가 그 템플릿을 제자리 암호화해 못 열었음.
    메모리에서 만들어서 원본 폴더에 부산물 파일이 안 생김."""
    import io
    import zipfile
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, xml in _SKELETON.items():
            z.writestr(name, xml)
    buf.seek(0)
    return Presentation(buf)


def make_pptx(path: Path, slides):
    """slides = [(글상자 글자들, [표 격자들]), ...]"""
    prs = _blank_presentation()
    for texts, grids in slides:
        s = prs.slides.add_slide(prs.slide_layouts[0])
        y = 0.2
        for t in texts:
            tb = s.shapes.add_textbox(Inches(0.5), Inches(y), Inches(8), Inches(0.4))
            tb.text_frame.text = t
            y += 0.5
        for g in grids:
            t = s.shapes.add_table(len(g), len(g[0]), Inches(0.5), Inches(y), Inches(9), Inches(0.3 * len(g))).table
            for r, row in enumerate(g):
                for c, v in enumerate(row):
                    t.cell(r, c).text = v
            y += 0.4 * len(g) + 0.2
    prs.save(str(path))


def standard_slides(code="H99A", name="[정부 A] 26년_테스트_PM", people=None, stages=("제안", "착수")):
    grid = mh_grid(code, **({"people": people} if people else {}))
    return [
        (["[내부용①] 재무관점 필수 데이터", f"프로젝트명 : {name}"], [fin_grid(code, stages)]),
        (["[내부용③]프로젝트 개인별 맨아워", f"프로젝트명 : {name}"], [grid]),
    ]


# ── 표 해석 ────────────────────────────────────────────────────────────────
def test_header_mapping_ignores_spacing_and_needs_required_columns():
    r, cols = m.find_manhour_layout(mh_grid())
    assert r == 0 and cols == {"code": 0, "person": 1, "task": 2, "period": 3, "mm": 4, "pct": 5, "note": 6}
    assert m.find_manhour_layout([["프로젝트 코드", "담당자", "과업 내용"]]) is None   # 맨아워·참여비율 열이 없으면 맨아워 표가 아님
    assert m.find_manhour_layout(fin_grid()) is None


def test_header_may_be_on_second_row():
    grid = [["제목", "", "", "", "", "", ""]] + mh_grid()
    assert m.find_manhour_layout(grid)[0] == 1
    assert len(m.parse_manhour_grid(grid)) == 2


def test_parse_rows_values_and_period():
    recs = m.parse_manhour_grid(mh_grid())
    assert [r["person"] for r in recs] == ["최성현", "김덕기"]
    assert recs[0]["mm"] == 3 and recs[0]["pct"] == 30 and recs[1]["mm"] == 7 and recs[1]["pct"] == 70
    assert recs[0]["period"] == "2026.04.08 ~ 2026.07.07"       # 줄바꿈은 한 칸 공백으로
    assert (recs[0]["start"], recs[0]["end"]) == ("2026-04-08", "2026-07-07")
    assert recs[0]["task"] == "총괄" and recs[0]["note"] == "-"


def test_merged_code_total_row_and_blank_person():
    grid = [HEADER,
            ["H99A", "가", "", "", "1", "50%", ""],
            ["", "나", "", "", "1", "50%", ""],         # 세로 병합 — 위 코드를 이어 씀
            ["", "", "", "", "", "", ""],               # 빈 행
            ["", "합계", "", "", "2", "100%", ""],       # 합계 행은 건너뜀
            ["H99B", "다", "", "", "4", "100%", ""]]
    assert [(r["code"], r["person"]) for r in m.parse_manhour_grid(grid)] == [("H99A", "가"), ("H99A", "나"), ("H99B", "다")]


def test_unreadable_numbers_stay_text_and_ratios_are_not_guessed():
    grid = [HEADER,
            ["H99A", "가", "", "", "약 3", "30 %", ""],
            ["H99A", "나", "", "", "-", "0.3", ""],      # '-'는 빈 값, 0.3은 30%로 추측하지 않음
            ["H99A", "다", "", "", "2.25", "12.5%", ""]]
    a, b, c = m.parse_manhour_grid(grid)
    assert a["mm"] == "약 3" and a["pct"] == 30
    assert b["mm"] is None and b["pct"] == 0.3
    assert c["mm"] == 2.25 and c["pct"] == 12.5


@pytest.mark.parametrize("text,expected", [
    ("2026.04.08 ~ 2026.07.07", ("2026-04-08", "2026-07-07")),
    ("2026-4-8 ~ 2026-7-7", ("2026-04-08", "2026-07-07")),
    ("2026.04.08", ("2026-04-08", "")),
    ("2026.13.45 ~ 2026.07.07", ("2026-07-07", "")),      # 없는 날짜는 버리고 읽히는 것만
    ("상시", ("", "")),
    ("", ("", "")),
])
def test_parse_period(text, expected):
    assert m.parse_period(text) == expected


# ── 슬라이드 분석 ──────────────────────────────────────────────────────────
def test_analyze_slides_stage_name_and_filtering():
    stage, recs = m.analyze_slides([
        (["프로젝트명 : [정부 A] 26년_테스트"], [fin_grid(stages=("제안", "착수", "완료"))]),
        (["[내부용③]프로젝트 개인별 맨아워"], [mh_grid()]),
        (["다른 슬라이드"], [mh_grid(code="H99ZZ")]),      # '맨아워' 글이 없는 슬라이드의 표는 안 읽음
    ])
    assert stage == "완료"
    assert {r["code"] for r in recs} == {"H99A"} and len(recs) == 2
    assert all(r["project_name"] == "[정부 A] 26년_테스트" for r in recs)   # 같은 슬라이드에 이름이 없으면 다른 슬라이드에서


def test_stage_in_parentheses_and_unknown():
    assert m._pick_latest_stage(["착수", "중간 (상반기)"]) == "중간"
    assert m._pick_latest_stage(["", "기타"]) is None


# ── 실제 PPTX 읽기 ─────────────────────────────────────────────────────────
def test_read_via_pptx_roundtrip(tmp_path):
    p = tmp_path / "a.pptx"
    make_pptx(p, standard_slides(stages=("제안", "착수", "완료")))
    stage, recs = m.read_via_pptx(p)
    assert stage == "완료" and len(recs) == 2
    assert recs[0]["project_name"] == "[정부 A] 26년_테스트_PM" and recs[1]["pct"] == 70


def test_read_via_pptx_without_manhour_slide(tmp_path):
    p = tmp_path / "b.pptx"
    make_pptx(p, [(["[내부용①] 재무"], [fin_grid()])])
    assert m.read_via_pptx(p) == ("착수", [])


# ── 실행(증분·덮어쓰기·정리) ───────────────────────────────────────────────
def _setup(tmp_path, files):
    src = tmp_path / "src"
    src.mkdir()
    for name, slides in files.items():
        make_pptx(src / name, slides)
    return src, tmp_path / "out.xlsx"


def _data(out):
    ws = load_workbook(out)[m.DATA_SHEET_NAME]
    head = [c.value for c in ws[1]]
    return [dict(zip(head, [c.value for c in r])) for r in ws.iter_rows(min_row=2)]


def _hist(out):
    ws = load_workbook(out)[m.HISTORY_SHEET_NAME]
    return [(r[0].value, r[5].value) for r in ws.iter_rows(min_row=2)]


def test_run_extracts_rows_with_part_and_stage(tmp_path):
    src, out = _setup(tmp_path, {"(정부 A) 26년_테스트_PM_착수.pptx": standard_slides()})
    assert m.run(src, out) == 0
    rows = _data(out)
    assert len(rows) == 2
    r = rows[0]
    assert (r["프로젝트코드"], r["담당자"], r["맨아워"], r["참여비율"]) == ("H99A", "최성현", 3, 30)
    assert (r["과업시작"], r["과업종료"], r["보고단계"], r["파트명"]) == ("2026-04-08", "2026-07-07", "착수", "PM")
    assert r["프로젝트명"] == "[정부 A] 26년_테스트_PM" and r["파일명"] == "(정부 A) 26년_테스트_PM_착수.pptx"
    assert _hist(out) == [("(정부 A) 26년_테스트_PM_착수.pptx", "처리완료")]


def test_unchanged_file_is_skipped_and_changed_file_replaces_its_rows(tmp_path, monkeypatch):
    name = "(정부 A) 26년_테스트_PM_착수.pptx"
    src, out = _setup(tmp_path, {name: standard_slides()})
    m.run(src, out)
    # 변경 없음 → PPT를 다시 열지 않음
    monkeypatch.setattr(m, "read_ppt", lambda p: pytest.fail("변경 없는 파일을 다시 읽음"))
    m.run(src, out)
    assert len(_data(out)) == 2 and len(_hist(out)) == 1
    monkeypatch.undo()
    # 사람이 바뀐 새 내용(파일 크기·수정시각이 달라짐) → 그 파일의 옛 행은 지워지고 새 행만
    make_pptx(src / name, standard_slides(people=(("최성현", "총괄", "1", "100%"),)))
    st = (src / name).stat()
    os.utime(src / name, (st.st_atime, st.st_mtime + 60))
    m.run(src, out)
    rows = _data(out)
    assert [(r["담당자"], r["참여비율"]) for r in rows] == [("최성현", 100)]
    assert [s for _, s in _hist(out)] == ["처리완료", "처리완료"]


def test_failed_file_keeps_old_rows_and_is_retried(tmp_path, monkeypatch):
    name = "(정부 A) 26년_테스트_PM_착수.pptx"
    src, out = _setup(tmp_path, {name: standard_slides()})
    m.run(src, out)
    st = (src / name).stat()
    os.utime(src / name, (st.st_atime, st.st_mtime + 60))   # 바뀐 것으로 보이게
    monkeypatch.setattr(m, "read_ppt", lambda p: (_ for _ in ()).throw(RuntimeError("열기 실패")))
    assert m.run(src, out) == 0
    assert len(_data(out)) == 2                              # 실패해도 옛 행 보존
    assert _hist(out)[-1][1] == "실패"
    monkeypatch.undo()
    m.run(src, out)                                          # 실패는 '처리완료'가 아니라서 다음에 다시 시도
    assert _hist(out)[-1][1] == "처리완료"


def test_file_without_manhour_slide_clears_its_old_rows(tmp_path):
    name = "(정부 A) 26년_테스트_PM_착수.pptx"
    src, out = _setup(tmp_path, {name: standard_slides()})
    m.run(src, out)
    make_pptx(src / name, [(["[내부용①] 재무"], [fin_grid()])])
    st = (src / name).stat()
    os.utime(src / name, (st.st_atime, st.st_mtime + 60))
    m.run(src, out)
    assert _data(out) == []
    assert _hist(out)[-1] == (name, "처리완료")


def test_deleted_source_file_rows_are_cleaned(tmp_path):
    keep, gone = "(정부 A) 26년_A_PM_착수.pptx", "(정부 B) 26년_B_PM_착수.pptx"
    src, out = _setup(tmp_path, {keep: standard_slides("H99A"), gone: standard_slides("H99B")})
    m.run(src, out)
    assert {r["프로젝트코드"] for r in _data(out)} == {"H99A", "H99B"}
    (src / gone).unlink()
    m.run(src, out)
    assert {r["프로젝트코드"] for r in _data(out)} == {"H99A"}


def test_cleanup_safety_valve_when_folder_listing_is_empty(tmp_path):
    name = "(정부 A) 26년_테스트_PM_착수.pptx"
    src, out = _setup(tmp_path, {name: standard_slides()})
    m.run(src, out)
    (src / name).unlink()                                    # 폴더가 비어 읽히는 상황(NAS 순단 등)
    m.run(src, out)
    assert len(_data(out)) == 2                              # 이력 보존


def test_cleanup_only_never_opens_ppt(tmp_path, monkeypatch):
    keep, gone = "(정부 A) 26년_A_PM_착수.pptx", "(정부 B) 26년_B_PM_착수.pptx"
    src, out = _setup(tmp_path, {keep: standard_slides("H99A"), gone: standard_slides("H99B")})
    m.run(src, out)
    (src / gone).unlink()
    monkeypatch.setattr(m, "read_ppt", lambda p: pytest.fail("정리 모드가 PPT를 열었음"))
    monkeypatch.setattr(m, "get_file_meta", lambda p: pytest.fail("정리 모드가 파일 메타를 읽었음"))
    assert m.run(src, out, cleanup_only=True) == 0
    assert {r["프로젝트코드"] for r in _data(out)} == {"H99A"}


def test_only_list_reprocesses_those_files_and_skips_cleanup(tmp_path):
    a, b = "(정부 A) 26년_A_PM_착수.pptx", "(정부 B) 26년_B_PM_착수.pptx"
    src, out = _setup(tmp_path, {a: standard_slides("H99A"), b: standard_slides("H99B")})
    m.run(src, out)
    (src / b).unlink()                                       # 사라진 파일 — 부분 실행은 정리하지 않음
    lst = tmp_path / "only.txt"
    lst.write_text(str(src / a) + "\n", encoding="utf-8")
    m.run(src, out, only_list=str(lst))
    assert {r["프로젝트코드"] for r in _data(out)} == {"H99A", "H99B"}
    assert [n for n, _ in _hist(out)].count(a) == 2          # 변경 없어도 지정 파일은 다시 읽음


def test_missing_source_folder_is_an_error_not_a_silent_success(tmp_path):
    assert m.run(tmp_path / "nope", tmp_path / "out.xlsx") == 1
    assert not (tmp_path / "out.xlsx").exists()


def test_part_comes_from_folder_name(tmp_path):
    src = tmp_path / "src" / "3. 전동화&차량개발교육파트"
    src.mkdir(parents=True)
    make_pptx(src / "(정부 A) 26년_PM부문_착수.pptx", standard_slides())
    out = tmp_path / "out.xlsx"
    m.run(tmp_path / "src", out)
    assert {r["파트명"] for r in _data(out)} == {"전차"}


# ── 전체 다시(force) · 실패만 다시(failed_only) ─────────────────────────────
def test_force_rereads_unchanged_files(tmp_path, monkeypatch):
    name = "(정부 A) 26년_테스트_PM_착수.pptx"
    src, out = _setup(tmp_path, {name: standard_slides()})
    m.run(src, out)
    calls = []
    real = m.read_ppt
    monkeypatch.setattr(m, "read_ppt", lambda p: (calls.append(p), real(p))[1])
    m.run(src, out)                    # 증분 — 변경 없으니 안 읽음
    assert calls == []
    m.run(src, out, force=True)        # 전체 다시 — 비우지 않고 전부 읽음
    assert len(calls) == 1 and len(_data(out)) == 2


def test_failed_only_retries_only_files_whose_latest_history_is_failure(tmp_path, monkeypatch):
    a, b = "(정부 A) 26년_A_PM_착수.pptx", "(정부 B) 26년_B_PM_착수.pptx"
    src, out = _setup(tmp_path, {a: standard_slides("H99A"), b: standard_slides("H99B")})
    real = m.read_ppt

    def flaky(p):
        if p.name == b:
            raise RuntimeError("열기 실패")
        return real(p)
    monkeypatch.setattr(m, "read_ppt", flaky)
    m.run(src, out)
    assert dict(_hist(out)) == {a: "처리완료", b: "실패"}
    monkeypatch.setattr(m, "read_ppt", real)
    seen = []
    monkeypatch.setattr(m, "read_ppt", lambda p: (seen.append(p.name), real(p))[1])
    m.run(src, out, failed_only=True)
    assert seen == [b]                                               # 성공한 A는 건드리지 않음
    assert {r["프로젝트코드"] for r in _data(out)} == {"H99A", "H99B"}
    assert _hist(out)[-1] == (b, "처리완료")
    seen.clear()
    m.run(src, out, failed_only=True)                                # 이제 실패가 없음 — 아무것도 안 읽음
    assert seen == []


def test_failed_only_does_not_clean_up_deleted_files(tmp_path, monkeypatch):
    a, b = "(정부 A) 26년_A_PM_착수.pptx", "(정부 B) 26년_B_PM_착수.pptx"
    src, out = _setup(tmp_path, {a: standard_slides("H99A"), b: standard_slides("H99B")})
    m.run(src, out)
    (src / b).unlink()
    m.run(src, out, failed_only=True)
    assert {r["프로젝트코드"] for r in _data(out)} == {"H99A", "H99B"}   # 부분 실행은 정리 안 함


# ── 서버(app.py) 연결 ─────────────────────────────────────────────────────
def test_server_knows_the_manhour_script_and_its_env(monkeypatch):
    import app
    assert app._EXTRACT_SCRIPTS["manhour"] == "extract_manhour_ppt.py"
    seen = {}

    class P:
        returncode = 0
        def communicate(self, timeout=None): return "", ""
    monkeypatch.setattr(app.subprocess, "Popen", lambda cmd, **kw: (seen.update(kw["env"]), seen.__setitem__("cmd", cmd), P())[2])
    for mode, expect in [("incremental", "0"), ("failed", "1"), ("reset", "0"), ("cleanup", "0")]:
        assert app._run_extract_script("manhour", mode)[0]
        assert seen["EXTRACT_FAILED_ONLY"] == expect
        assert str(seen["cmd"][1]).endswith("extract_manhour_ppt.py")
    app._run_extract_script("manhour", "force")
    assert seen["FORCE_REPROCESS"] == "1"
    app._run_extract_script("manhour", "reset")
    assert seen["RESET_OUTPUT_ON_START"] == "1" and seen["FORCE_REPROCESS"] == "1"
    app._run_extract_script("finance", "failed")                      # 다른 대상은 이 플래그를 켜지 않음
    assert seen["EXTRACT_FAILED_ONLY"] == "0"


def test_selected_mode_for_manhour_uses_the_finance_file_list(monkeypatch, tmp_path):
    import app
    import extract_coverage as ec
    monkeypatch.setattr(ec, "coverage", lambda force=False: {"ok": True, "finance": {"items": [{"file": "a.pptx"}, {"file": "b.pptx"}]}, "kpi": {"items": []}})
    monkeypatch.setattr(ec, "find_path", lambda f: str(tmp_path / f))
    list_path, note = app._write_selected_list("manhour", ["a.pptx", "없는.pptx"])
    try:
        assert Path(list_path).read_text(encoding="utf-8").split() == [str(tmp_path / "a.pptx")]
        assert "1개 제외" in note
    finally:
        os.remove(list_path)


def test_failed_mode_for_manhour_runs_without_a_list(monkeypatch):
    import app
    calls = []
    monkeypatch.setattr(app, "_run_extract_script", lambda name, mode, only_list=None: (calls.append((name, mode, only_list)), (True, "ok"))[1])
    monkeypatch.setattr(app, "_write_failed_list", lambda t: pytest.fail("맨아워 실패 재추출이 목록 파일을 만들려 했음"))
    import extract_alerts
    monkeypatch.setattr(extract_alerts, "check_now", lambda: None)
    app._extract_job(["manhour"], "failed")
    assert calls == [("manhour", "failed", None)]
