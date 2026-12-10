"""맨아워 탭 시험 데이터 만들기 (프로토타입, 2026-12-09).

테스트 PPT 폴더(기본 Desktop\\test)의 PPT에서 ① 맨아워 표(extract_manhour_ppt 그대로) ② 같은 PPT의 재무 표(모든 보고단계 행) ③ 담당자 팀·파트(아래 DEMO_PEOPLE)를
`data/manhour_demo/`에 만든다. manhour.py는 **실제 맨아워 추출 파일이 없을 때만** 이 폴더를 읽고 화면에 '시험 데이터'를 표시한다(실제 파일이 생기면 자동으로 무시).
실제 data/의 재무·KPI·맨아워 파일은 건드리지 않는다(여기서 만드는 건 manhour_demo/ 안의 파일뿐). NAS는 접근하지 않음.

사용: python scripts/make_manhour_demo.py [PPT 폴더]
"""
import importlib.util
import json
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


def main(src: Path) -> int:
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
    (DEMO_DIR / "people.json").write_text(json.dumps(DEMO_PEOPLE, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[DONE] 시험 데이터: {DEMO_DIR} (재무 {len(fin)}행, 담당자 {len(DEMO_PEOPLE)}명)")
    return 0


if __name__ == "__main__":
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / "Desktop" / "test"
    sys.exit(main(folder))
