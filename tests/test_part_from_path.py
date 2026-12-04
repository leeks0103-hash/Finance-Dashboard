"""shared.part_from_path — PPT 경로에서 파트명 판별 (재무·KPI 추출 공용)."""
import pytest

import shared

KEYWORDS = ["신사업", "PM", "전차", "미모", "AI", "SW", "K뉴딜TF"]
FOLDER_MAP = {
    "AI교육파트": "AI",
    "SW교육파트": "SW",
    "교육사업PM파트": "PM",
    "신사업기획파트": "신사업",
    "미래모빌리티교육파트": "미모",
    "전동화&차량개발교육파트": "전차",
    "K뉴딜 아카데미 TF": "K뉴딜TF",
}


def part(path):
    return shared.part_from_path(path, KEYWORDS, FOLDER_MAP)


@pytest.mark.parametrize(
    "path, expected",
    [
        # 제보 사례(E125600126110001): 이름에 'PM부문'이 들어 있어도 파트는 '_전차_' 항목
        (r"X:\보고\(HMC RnD) 26년_해외연구소 PM부문 실무역량 강화 교육_전차_착수.pptx", "전차"),
        # 'AI DC'의 AI가 아니라 '_SW_' 항목
        (r"X:\보고\AI DC 운영인력 양성_SW_착수.pptx", "SW"),
        # 폴더가 우선 — 번호 접두("3. ")는 떼고 대조
        (r"X:\보고\3. 전동화&차량개발교육파트\(HMC RnD) 해외연구소 PM부문 교육_착수.pptx", "전차"),
        (r"X:\보고\2. SW교육파트\a_AI_b.pptx", "SW"),
        # 파트가 정확히 같은 항목이 없으면 이름 끝에 가까운 키워드
        (r"X:\보고\AI 활용 SW개발 교육 운영 완료.pptx", "SW"),
        (r"X:\보고\foo_PM_완료.pptx", "PM"),
        (r"X:\보고\키워드 없음.pptx", "-"),
    ],
)
def test_part_from_path(path, expected):
    assert part(path) == expected
