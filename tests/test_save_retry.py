"""결과 엑셀 저장 재시도(2026-12-17) — 자동 추출 중 KPI가 `PermissionError: ... KPI 지표 데이터 추출.xlsx`로 죽어 8분 치 결과가 사라졌음.
파일을 보안 에이전트 등이 잠깐 잡으면 저장이 막히는데, 예전엔 그 한 번에 스크립트 전체가 끝났음. 가짜 워크북·가짜 sleep만 씀(실제 파일·시간 무관)."""
import importlib.util
from pathlib import Path

import pytest

import shared

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("_kpi_save_under_test", ROOT / "scripts" / "extract_kpi_ppt.py")
k = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(k)


class FlakyWb:
    """앞의 fail번은 PermissionError, 그다음부터 저장됨. only=경로를 주면 그 경로만 막힘"""
    def __init__(self, fail, only=None, exc=PermissionError, errno_=13):
        self.fail, self.only, self.exc, self.errno_ = fail, only, exc, errno_
        self.calls, self.saved = [], []

    def save(self, path):
        self.calls.append(str(path))
        if (self.only is None or str(path) == self.only) and len(self.calls) <= self.fail:
            raise self.exc(self.errno_, "시험용 저장 오류")
        self.saved.append(str(path))


@pytest.fixture(autouse=True)
def _no_sleep(monkeypatch):
    slept = []
    monkeypatch.setattr(shared.time, "sleep", lambda s: slept.append(s))
    return slept


def test_retries_a_locked_file_until_it_can_be_written(_no_sleep):
    wb, logs = FlakyWb(fail=2), []
    shared.save_workbook_retry(wb, "x.xlsx", attempts=5, delay=3.0, log=logs.append)
    assert wb.saved == ["x.xlsx"] and len(wb.calls) == 3 and _no_sleep == [3.0, 3.0]
    assert any("3번째 시도에서 저장됨" in m for m in logs)


def test_gives_up_with_the_last_permission_error_after_all_attempts(_no_sleep):
    wb = FlakyWb(fail=99)
    with pytest.raises(PermissionError):
        shared.save_workbook_retry(wb, "x.xlsx", attempts=3, delay=1.0)
    assert len(wb.calls) == 3 and _no_sleep == [1.0, 1.0]       # 마지막 시도 뒤엔 쉬지 않음


def test_other_errors_are_not_retried(_no_sleep):
    wb = FlakyWb(fail=99, exc=OSError, errno_=28)          # 디스크 가득(ENOSPC) — 잠금이 아니라 재시도해도 소용없는 오류
    with pytest.raises(OSError) as e:
        shared.save_workbook_retry(wb, "x.xlsx", attempts=5)
    assert not isinstance(e.value, PermissionError) and len(wb.calls) == 1 and _no_sleep == []


def test_progress_save_never_kills_the_extraction(tmp_path):
    wb = FlakyWb(fail=99)
    k.save_progress(wb, tmp_path / "r.xlsx")                    # 계속 잠겨 있어도 예외 없이 지나감(추출 계속)
    assert wb.saved == [] and len(wb.calls) == 4


def test_final_save_keeps_the_results_in_a_rescue_copy_when_the_file_stays_locked(tmp_path):
    target = tmp_path / "KPI 지표 데이터 추출.xlsx"
    wb = FlakyWb(fail=99, only=str(target))
    with pytest.raises(PermissionError):
        k.save_final(wb, target)                                # 오류로 끝내되
    assert len(wb.saved) == 1 and "저장실패" in wb.saved[0]     # 결과는 따로 저장해 둠(8분 치 작업을 잃지 않게)
    assert Path(wb.saved[0]).parent == tmp_path


def test_final_save_succeeds_after_a_transient_lock(tmp_path):
    target = tmp_path / "r.xlsx"
    wb = FlakyWb(fail=3)
    k.save_final(wb, target)
    assert wb.saved == [str(target)]
