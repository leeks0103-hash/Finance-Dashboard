import { useEffect, useRef, useState } from 'react';
import { confirmDialog } from '@/utils/dialog';
import type { useExtractJob } from '@/hooks/useExtractJob';
import type { ExtractTarget, ExtractMode } from '@/types/extract.types';

export const EXTRACT_TARGET_LABEL: Record<ExtractTarget, string> = { finance: '재무', kpi: 'KPI', manhour: '맨아워' };

/** 방식 선택 버튼에 나오는 것만 — 'failed'(실패 파일만)는 추출 현황 카드의 버튼으로 따로 실행 */
/** 'force'(전체)는 버튼째 주석 처리(2026-10-20) — 다시 쓰려면 아래 Exclude에서 빼고 EXTRACT_MODE_INFO 주석 해제 */
/** 'cleanup'(삭제된 파일 정리)도 추출 현황 카드의 버튼으로 따로 실행 */
export type PickMode = Exclude<ExtractMode, 'failed' | 'force' | 'cleanup'>;
/** 지금 안 쓰는 방식 — 버튼은 보이되 못 누름. 다시 쓰려면 여기서 빼기 (2026-10-19엔 'force'가 여기 있었음) */
export const DISABLED_MODES: ReadonlySet<PickMode> = new Set<PickMode>();
export const EXTRACT_MODE_INFO: Record<PickMode, { label: string; desc: string }> = {
  // 버튼 순서 = 이 객체의 키 순서. '선택'을 가장 많이 써서 맨 앞으로(2026-12-10 요청)·처음 열 때 기본 선택도 '선택'(2026-12-11)
  selected: {
    label: '선택',
    desc: '아래에서 고른 파일만 다시 읽습니다. 고른 파일 이름으로 남아 있던 기존 행은 지우고 새로 넣어(덮어쓰기) PPT에서 지운 행·바뀐 코드·지운 비고까지 그대로 반영합니다. 파일을 열지 못하면 기존 행은 그대로 둡니다. 다른 파일은 건드리지 않습니다. 빨간 행(!)은 데이터 이상(상단 "!" 배지)에 걸린 파일로 목록 맨 위에 모아 둡니다. PPT를 고친 뒤 골라서 다시 추출하세요. 담당자가 "!" 목록에서 "수정 완료"를 누른 파일은 파란 "✓ 수정 완료" 배지가 붙고 빨간 행 중 맨 위로 옵니다. 그 파일만 골라 다시 추출하면 됩니다(다시 추출하면 배지는 저절로 사라짐).',
  },
  incremental: {
    label: '증분',
    desc: '이전에 처리한 적 없는 새 파일 · 내용이 바뀐 파일만 골라서 반영합니다. 기존 데이터는 그대로 유지. 평소엔 이 방식을 씁니다.',
  },
  // force: {
  //   label: '전체',
  //   desc: '기존 데이터는 지우지 않되, 모든 PPT 파일을 처음부터 다시 읽어 반영합니다. 추출 로직 자체를 고친 뒤 이미 처리된 파일에도 새 로직을 다시 적용하고 싶을 때 씁니다. 파일 수가 많으면 시간이 오래 걸립니다.',
  // },
  reset: {
    label: '초기화',
    desc: '기존 추출 데이터를 전부 지우고 모든 PPT 파일을 처음부터 다시 추출합니다.',
  },
};
export const PICK_MODES = Object.keys(EXTRACT_MODE_INFO) as PickMode[];

/** 진행·완료 문구에 붙일 작업 이름 — 방식 선택 줄(기본 '증분')은 버튼으로 시작한 작업(실패 재추출·삭제된 파일 정리)과 무관해서,
 *  정리를 눌렀는데 "증분이 돈다"로 보였음(2026-12-09). 서버가 알려 주는 실제 mode로 표시 */
const JOB_LABEL: Record<ExtractMode, string> = {
  incremental: '증분 추출', force: '전체 추출', reset: '초기화 추출', selected: '선택 추출',
  failed: '실패 파일 다시 추출', cleanup: '삭제된 파일 정리',
};
export const jobLabel = (mode: ExtractMode | null | undefined): string => (mode ? JOB_LABEL[mode] : '') || '추출';

/** 삭제된 파일 정리 결과 한 줄 — 서버 메시지(스크립트 출력)에서 "삭제된 파일 정리: 취합 시트 N행 제거"만 뽑아 대상별로 이어 붙임 */
export const cleanupSummary = (message: string | undefined): string => {
  const parts = [...(message ?? '').matchAll(/삭제된 파일 정리: ([^\n(]*)/g)].map(m => m[1].trim()).filter(Boolean);
  return parts.join(' / ');
};

/**
 * 관리자 페이지 > PPT 추출(2026-10-23 모달에서 페이지로) — 대상·방식·선택 파일 상태와 실행/중지/실패 재시도 핸들러.
 * extractJob은 호출하는 쪽(AdminPage)이 하나만 만들어 넘김 — 메뉴의 "추출 중…" 표시와 같은 인증·진행 상태를 봐야 해서.
 * initialSelected = 노란 "!"(업데이트 요청)에서 넘어온 파일들 — 이 파일들을 고른 채 '선택' 방식으로 시작(2026-10-21).
 * 추출이 이미 돌고 있으면 그 작업의 대상·방식으로 시작해 화면이 실제 작업과 어긋나지 않게 한다.
 */
export const useAdminExtractViewModel = (extractJob: ReturnType<typeof useExtractJob>, initialSelected?: string[]) => {
  const running = extractJob.isRunning ? extractJob.status : undefined;
  const [targets, setTargets] = useState<ExtractTarget[]>(() => running?.targets ?? ['finance', 'kpi']);
  const [mode, setMode] = useState<PickMode>(
    () => !running && initialSelected?.length ? 'selected'
      : (running?.mode && running.mode in EXTRACT_MODE_INFO && !DISABLED_MODES.has(running.mode as PickMode) ? running.mode as PickMode : 'selected'),   // 처음 열면 '선택' 방식(가장 많이 써서, 2026-12-11 요청 — 예전 기본은 '증분')
  );
  // mode=selected — 다시 추출할 파일명(원본 폴더 기준)
  const [selectedFiles, setSelectedFiles] = useState<string[]>(() => initialSelected ?? []);
  const locked = extractJob.isRunning || extractJob.isStarting;

  // '선택' 추출이 성공으로 끝나면 담아 둔 파일 체크를 풀어 줌(2026-10-30 — 끝났는데도 그대로 체크돼 있다는 지적).
  // 시작할 때의 완료 시각(finished_at)을 기억해 두고, 멈춘 상태에서 그 값이 바뀌면 방금 끝난 것 —
  // 폴링 사이에 시작·종료된 짧은 작업도 놓치지 않음(useExtractJob의 캐시 무효화와 같은 방식). 실패·중지면 재시도하기 좋게 체크 유지
  const selectedRunRef = useRef<{ finishedAt: string | null | undefined } | null>(null);
  const jobStatus = extractJob.status;
  useEffect(() => {
    const pending = selectedRunRef.current;
    if (!pending || !jobStatus || jobStatus.running) return;
    if (jobStatus.finished_at === pending.finishedAt) return;
    selectedRunRef.current = null;
    if (jobStatus.ok) setSelectedFiles([]);
  }, [jobStatus]);

  const toggleTarget = (t: ExtractTarget) => {
    setTargets(prev => prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]);
  };

  // 고른 파일만 다시 추출 — 방식 버튼의 '선택'과 추출 현황의 "선택한 N개 다시 추출"이 같이 씀(2026-10-29).
  // 방식이 증분 등으로 바뀌어 있어도 이쪽은 항상 '선택'으로 보냄(추출 현황에서 체크한 파일을 증분으로 돌리는 사고 방지)
  const runSelected = async () => {
    if (targets.length === 0 || locked || selectedFiles.length === 0) return;
    const targetLabel = targets.map(t => EXTRACT_TARGET_LABEL[t]).join(' + ');
    const shown = selectedFiles.slice(0, 8).map(f => `· ${f}`).join('\n');
    const more = selectedFiles.length > 8 ? `\n· 외 ${selectedFiles.length - 8}개` : '';
    const selMsg = `${targetLabel}: 고른 파일 ${selectedFiles.length}개를 다시 추출합니다.\n\n${shown}${more}\n\n`
      + '이 파일 이름으로 남은 기존 행은 지우고 새로 넣습니다. 다른 파일과 같은 (코드/연도/단계) 행이 있으면 이번 값으로 덮어씁니다.';
    if (!await confirmDialog(selMsg, { title: '선택한 파일 다시 추출', confirmText: '다시 추출' })) return;
    selectedRunRef.current = { finishedAt: extractJob.status?.finished_at };
    extractJob.run({ targets, mode: 'selected', files: selectedFiles });
  };

  // 추출 현황 목록의 체크박스 → '선택' 방식으로 보내고 그 카드의 대상(재무/KPI)도 켬(안 켜면 파일 고르기 표에서 못 고르는 파일이라)
  const pickFromCoverage = (files: string[], target: ExtractTarget, on: boolean) => {
    if (locked) return;
    if (on) {
      setMode('selected');
      setTargets(prev => (prev.includes(target) ? prev : [...prev, target]));
      setSelectedFiles(prev => [...prev, ...files.filter(f => !prev.includes(f))]);
    } else {
      setSelectedFiles(prev => prev.filter(f => !files.includes(f)));
    }
  };

  const run = async () => {
    if (targets.length === 0 || locked) return;
    // 어떤 방식이든 실제로 PPT를 다시 읽어 엑셀을 덮어쓰는 작업이라, 무슨 대상을 어떤 방식으로
    // 돌리는지 한 번 보여주고 확인받는다(2026-09-23 — "당연히 물어볼 줄 알았지" 피드백,
    // 이전엔 reset일 때만 확인해서 증분/전체재처리는 바로 실행돼버렸음)
    const targetLabel = targets.map(t => EXTRACT_TARGET_LABEL[t]).join(' + ');
    const modeInfo = EXTRACT_MODE_INFO[mode];
    if (mode === 'selected') { await runSelected(); return; }
    const msg =`${targetLabel} 데이터를 "${modeInfo.label}" 방식으로 추출합니다.\n\n${modeInfo.desc}`;
    if (!await confirmDialog(msg, { danger: mode === 'reset' })) return;
    extractJob.run({ targets, mode });
  };

  // 중지도 확인받음 — 예전엔 "의도적 클릭이라 생략"했지만(2026-09-23) 실행 버튼 바로 옆이라 잘못 누르기 쉽고,
  // 중지하면 마지막 저장 지점까지만 반영돼 다시 돌려야 해서(2026-09-30 요청)
  const cancel = async () => {
    const ok = await confirmDialog(
      '진행 중인 PPT 데이터 추출을 정말 중지할까요?\n\n마지막으로 저장된 지점까지만 반영되고, 나머지는 다시 추출해야 합니다.',
      { title: '추출 중지', danger: true, confirmText: '중지', cancelText: '계속 진행' },
    );
    if (ok) extractJob.cancel();
  };

  // 추출 현황 카드의 "실패 N개 다시 추출" — 실패한 파일만 다시 읽음(DRM 파일도 시도 — 원본 대신 로컬 사본을 엶)
  const retryFailed = async (target: ExtractTarget) => {
    if (locked) return;
    const ok = await confirmDialog(
      `${EXTRACT_TARGET_LABEL[target]} 추출에서 실패한 파일만 다시 추출합니다.\n\n`
      + '다른 파일과 기존 데이터는 그대로 둡니다. DRM(문서보안) 암호화 파일도 시도하며, 원본은 건드리지 않고 복사본으로 엽니다.',
      { title: '실패 파일 다시 추출', confirmText: '다시 추출', cancelText: '취소' },
    );
    if (ok) extractJob.run({ targets: [target], mode: 'failed' });
  };

  // 추출 현황 카드의 "삭제된 파일 N건 정리" — 원본 폴더에 없는 파일(지워졌거나 이름이 바뀜)의 옛 행을 지움(2026-12-09).
  // 선택·실패 재추출은 이 정리를 안 해서, 몇 번을 다시 추출해도 남아 "!" 코드 불일치로 계속 보였음. PPT는 열지 않고 목록만 읽음.
  // 서버는 폴더 목록을 못 읽었거나 지울 게 지나치게 많으면(절반 넘게) 안전을 위해 건너뜀 — 그땐 결과 메시지에 "[정리 건너뜀]"이 보임
  const cleanupDeleted = async (target: ExtractTarget, files: string[]) => {
    if (locked || files.length === 0) return;
    const shown = files.slice(0, 8).map(f => `· ${f}`).join('\n');
    const more = files.length > 8 ? `\n· 외 ${files.length - 8}개` : '';
    const ok = await confirmDialog(
      `${EXTRACT_TARGET_LABEL[target]} 데이터에서 원본 폴더에 없는 파일 ${files.length}개의 행을 지웁니다.\n\n${shown}${more}\n\n`
      + '파일이 지워졌거나 이름이 바뀐 것이라 대시보드에 옛 숫자만 남아 있는 상태입니다. PPT는 열지 않고, 다른 파일은 건드리지 않습니다. '
      + '이름이 바뀐 거라면 새 이름의 파일은 따로 추출돼야 숫자가 들어옵니다. 지운 행은 되돌릴 수 없지만 결과 엑셀은 실행 직전에 data/backup에 복사됩니다.',
      { title: '삭제된 파일 정리', confirmText: '정리', cancelText: '취소', danger: true },
    );
    if (ok) extractJob.run({ targets: [target], mode: 'cleanup' });
  };

  return {
    targets, toggleTarget,
    mode, setMode,
    selectedFiles, setSelectedFiles,
    locked,
    run, runSelected, pickFromCoverage, cancel, retryFailed, cleanupDeleted,
  };
};
