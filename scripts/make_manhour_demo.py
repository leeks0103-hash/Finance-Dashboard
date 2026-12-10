"""맨아워 탭 시험 데이터 만들기 (프로토타입, 2026-12-09).

테스트 PPT 폴더(기본 Desktop\\test)의 PPT에서 ① 맨아워 표(extract_manhour_ppt 그대로) ② 같은 PPT의 재무 표(모든 보고단계 행) ③ 담당자 팀·파트(아래 DEMO_PEOPLE)를
`data/manhour_demo/`에 만든다. manhour.py는 **실제 맨아워 추출 파일이 없을 때만** 이 폴더를 읽고 화면에 '시험 데이터'를 표시한다(실제 파일이 생기면 자동으로 무시).
실제 data/의 재무·KPI·맨아워 파일은 건드리지 않는다(여기서 만드는 건 manhour_demo/ 안의 파일뿐). NAS는 접근하지 않음.

사용: python scripts/make_manhour_demo.py [PPT 폴더] [--dummy N]
  --dummy N : 화면에 데이터가 많을 때의 모양을 보려고 더미 프로젝트 N개(기본 0)와 더미 담당자 12명을 덧붙인다(2026-12-10).
              실적현황에 실제로 있는 프로젝트코드를 써서 금액이 나오고, 일부는 일부러 상이·합계 불일치·프로젝트명 불일치·실적 없음으로 만든다. 값은 시드 고정(항상 같음).
"""
import importlib.util
import json
import random
import re
import shutil
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import paths  # noqa: E402

_spec = importlib.util.spec_from_file_location("extract_manhour_ppt", ROOT / "scripts" / "extract_manhour_ppt.py")
em = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(em)

DEMO_DIR = Path(paths.DATA_DIR) / "manhour_demo"

# 시험용 담당자 팀·파트 — 실제 명단이 아님(실제 명단은 관리자가 채움)
DEMO_PEOPLE = {
    "최성현": {"team": "기술교육사업기획팀", "part": "PM"},
    "김덕기": {"team": "기술교육사업기획팀", "part": "PM"},
    "이권성": {"team": "SW 기술교육팀", "part": "SW"},
    "어정인": {"team": "전동화/모빌리티 기술교육팀", "part": "미래모빌리티"},
}

# 더미 담당자 — 이름만 봐도 가짜임(실제 명단 아님). 조직은 utils/manhourOrg.ts의 팀·파트 조합 그대로
DUMMY_PEOPLE = {}
_ORG = [("기술교육사업기획팀", "PM"), ("기술교육사업기획팀", "신사업"), ("기술교육사업기획팀", "K뉴딜TF"),
        ("전동화/모빌리티 기술교육팀", "전동화ㆍ차량개발"), ("전동화/모빌리티 기술교육팀", "미래모빌리티"), ("전동화/모빌리티 기술교육팀", "K뉴딜TF"),
        ("SW 기술교육팀", "SW"), ("SW 기술교육팀", "AIㆍDS"), ("SW 기술교육팀", "K뉴딜TF")]
for _i in range(12):
    _t, _p = _ORG[_i % len(_ORG)]
    DUMMY_PEOPLE[f"시험{_i + 1:02d}"] = {"team": _t, "part": _p}

FIN_COLS = ["project_code", "year", "part", "stage", "revenue", "expenditure", "direct_cost", "note", "filename"]


def _finance_rows(path: Path) -> list:
    """PPT의 재무 표(머리글에 '구분'·'매출') → 보고단계별 행. 같은 PPT에 단계마다 한 줄씩 있음."""
    from pptx import Presentation
    year_m = re.search(r"(\d{2})년", path.name)
    year = f"20{year_m.group(1)}" if year_m else "-"
    part = em.normalize_text(em._shared.part_from_path(str(path), em.PART_KEYWORDS, em.FOLDER_PART_MAP))
    rows = []
    for slide in Presentation(str(path)).slides:
        for g in em._pptx_slide_data(slide)[1]:
            if not em.stage_values_from_grid(g):
                continue
            head = [em.normalize_for_match(h) for h in g[0]]
            col = lambda kw: next((i for i, h in enumerate(head) if kw in h), None)   # noqa: E731
            c_code, c_stage, c_rev, c_exp, c_dc = col("프로젝트코드"), col("구분"), col("매출"), col("지출"), col("직접원가")
            for r in g[1:]:
                num = lambda c: float(em.parse_number(r[c]) or 0) if c is not None and isinstance(em.parse_number(r[c]), (int, float)) else 0.0   # noqa: E731
                rows.append({"project_code": r[c_code] if c_code is not None else "", "year": year, "part": part, "stage": em.normalize_text(r[c_stage]),
                             "revenue": num(c_rev), "expenditure": num(c_exp), "direct_cost": num(c_dc), "note": "", "filename": path.name})
    return rows


def _append_dummy(manhour_xlsx: Path, n: int) -> list:
    """맨아워 취합 시트에 더미 프로젝트 n개를 덧붙임. 처음 n-4개는 정상, 나머지 4개는 일부러 문제 있는 입력(상이·합계 불일치·프로젝트명 불일치·실적 없음)."""
    import auth
    auth.login_required = lambda *a, **k: False
    import manhour as mh
    import performance as P
    from openpyxl import load_workbook

    money = mh.perf_money(P.get_perf_df(), *mh._perf_base())
    used = set(em_codes(manhour_xlsx))
    pool = sorted([(c, v) for c, v in money.items() if c not in used and v["revenue"] > 5e7], key=lambda t: -t[1]["revenue"])
    rnd = random.Random(20261210)
    step = max(1, len(pool) // max(1, n))
    picks = [pool[min(i * step, len(pool) - 1)] for i in range(n)]       # 큰 프로젝트부터 작은 프로젝트까지 고르게
    people = list(DUMMY_PEOPLE) + list(DEMO_PEOPLE)
    wb = load_workbook(manhour_xlsx)
    ws = wb["취합"]
    headers = [c.value for c in ws[1]]
    made = []
    for i, (code, v) in enumerate(picks):
        kind = "ok" if i < n - 4 else ["share_diff", "pct_sum", "name_mismatch", "no_perf"][i - (n - 4)]
        k = rnd.randint(3, 6)
        team = rnd.sample(people, k)
        cuts = sorted(rnd.sample(range(5, 95), k - 1))
        pcts = [b - a for a, b in zip([0] + cuts, cuts + [100])]          # 합 100인 정수 %
        scale = rnd.choice([10, 20, 40])
        mms = [round(p * scale / 100, 2) for p in pcts]                       # 맨아워 ∝ 참여비율(정상 입력 — 반올림 오차로 '상이'가 되지 않게 정확히 비례)
        if kind == "share_diff":
            mms[0] = round(mms[0] * 3 + 1, 1)                                # 한 명의 맨아워만 크게 어긋나게
        if kind == "pct_sum":
            pcts[-1] -= 10
        pname = v["name"]
        if kind == "name_mismatch":
            pname = "[정부 산업부] ’26년_완전히 다른 프로젝트 이름"
        if kind == "no_perf":
            code = f"E99960012699{i:04d}"                                   # 실적에 없는 정식 형식 코드
            pname = f"[협력사] 26년_더미 신규 프로젝트 {i}"
        month = rnd.randint(1, 6)
        for who, pct, mm in zip(team, pcts, mms):
            row = {"프로젝트코드": code, "프로젝트명": pname, "담당자": who, "과업내용": rnd.choice(["기획", "운영", "콘텐츠 개발", "강사 관리", "성과 분석"]),
                   "과업기간": f"2026-{month:02d}-01 ~ 2026-{month + 5:02d}-30", "과업시작": f"2026-{month:02d}-01", "과업종료": f"2026-{month + 5:02d}-30",
                   "맨아워": mm, "참여비율": pct, "비고": "더미", "파트명": "PM", "보고단계": "착수", "파일명": f"더미_{i + 1:02d}_{kind}.pptx",
                   "최종수정일시": "2026-12-01 10:00:00", "처리일시": "2026-12-10 10:00:00"}
            ws.append([row.get(h, "") for h in headers])
        made.append((code, kind, k))
    wb.save(manhour_xlsx)
    return made


def em_codes(manhour_xlsx: Path) -> list:
    from openpyxl import load_workbook
    ws = load_workbook(manhour_xlsx, read_only=True)["취합"]
    head = [c for c in next(ws.iter_rows(max_row=1, values_only=True))]
    i = head.index("프로젝트코드")
    return [r[i] for r in ws.iter_rows(min_row=2, values_only=True) if r[i]]


def main(src: Path, dummy: int = 0) -> int:
    if not src.exists():
        print(f"[ERROR] 폴더 없음: {src}")
        return 1
    if DEMO_DIR.exists():
        shutil.rmtree(DEMO_DIR)
    DEMO_DIR.mkdir(parents=True)

    out = DEMO_DIR / "맨아워 데이터 추출.xlsx"
    rc = em.run(src, out)   # 일반 추출과 같은 코드·같은 파서
    if rc != 0:
        return rc

    fin = []
    for p in sorted(src.iterdir()):
        if em.is_valid_ppt(p) and p.suffix.lower() == ".pptx":
            fin += _finance_rows(p)
    with pd.ExcelWriter(DEMO_DIR / "재무 데이터.xlsx", engine="openpyxl") as w:
        pd.DataFrame(fin, columns=FIN_COLS).to_excel(w, sheet_name="취합", index=False)
    people = dict(DEMO_PEOPLE)
    if dummy > 0:
        made = _append_dummy(out, dummy)
        people.update(DUMMY_PEOPLE)
        for code, kind, k in made:
            print(f"  더미 {code} {kind} (참여 {k}명)")
    (DEMO_DIR / "people.json").write_text(json.dumps(people, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[DONE] 시험 데이터: {DEMO_DIR} (재무 {len(fin)}행, 담당자 {len(people)}명, 더미 프로젝트 {dummy}개)")
    return 0


if __name__ == "__main__":
    args = sys.argv[1:]
    dummy_n = 0
    if "--dummy" in args:
        i = args.index("--dummy")
        dummy_n = int(args[i + 1]) if i + 1 < len(args) else 10
        del args[i:i + 2]
    folder = Path(args[0]) if args else Path.home() / "Desktop" / "test"
    sys.exit(main(folder, dummy_n))
