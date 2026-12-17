import pandas as pd
import pytest

import auth
import finance
from app import app as flask_app


def _refuse_real_mail(msg):
    raise RuntimeError("테스트에서는 실제 메일을 보내지 않음")


@pytest.fixture(autouse=True)
def _no_real_request_mail(tmp_path, monkeypatch):
    """업데이트 요청 알림 메일(request_mail)이 어떤 테스트에서도 진짜 Outlook을 열거나 data/ 설정 파일을 건드리지 않게(2026-12-17)"""
    import request_mail
    monkeypatch.setattr(request_mail, "_PATH", tmp_path / "request_mail.json")
    monkeypatch.setattr(request_mail, "_deliver", _refuse_real_mail)
    request_mail._recent.clear()


@pytest.fixture
def client(monkeypatch):
    # 데이터 API는 로그인해야 열림(2026-10-13) — 테스트는 로그인된 것으로
    monkeypatch.setattr(auth, "is_logged_in", lambda req=None: True)
    monkeypatch.setattr(auth, "is_admin", lambda req=None: True)
    flask_app.testing = True
    with flask_app.test_client() as c:
        yield c


@pytest.fixture
def make_finance_excel(tmp_path):
    """finance.EXCEL_COLS 순서의 row 리스트를 받아 '취합' 시트 xlsx 파일을 만들고 경로를 반환."""
    def _make(rows, filename="test.xlsx"):
        df = pd.DataFrame(rows, columns=finance.EXCEL_COLS)
        path = tmp_path / filename
        df.to_excel(path, sheet_name="취합", index=False, engine="openpyxl")
        return str(path)
    return _make


@pytest.fixture
def load_finance_fixture(monkeypatch, make_finance_excel):
    """rows를 임시 엑셀로 만들어 finance.EXCEL_PATH를 그쪽으로 돌리고 load_excel()을 실행."""
    def _load(rows, filename="test.xlsx"):
        path = make_finance_excel(rows, filename)
        monkeypatch.setattr(finance, "EXCEL_PATH", path)
        return finance.load_excel()
    return _load
