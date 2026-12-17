import { useCallback, useMemo, useState } from 'react';
import { anomalyMailErrorText, useAnomalyMail } from '@/hooks/useAnomalyMail';
import type { AnomalyMailFile, AnomalyMailGroup, AnomalyMailPreview } from '@/types/anomalyMail.types';

/** 화면에 그릴 파일 한 줄 — 체크 여부·코드 문구까지 계산해 둠 */
export interface AnomalyFileRow extends AnomalyMailFile {
  checked: boolean;
  financeText: string;
  kpiText: string;
}

/** 화면에 그릴 담당자 카드 — 서버가 정한 담당자 위에 관리자가 고른 담당자를 덮어 씀 */
export interface AnomalyGroupRow {
  key: string;
  /** 받는 사람 칸에 보이는 글자(입력 중 그대로) */
  ownerInput: string;
  /** 지금 받는 사람 이름(관리자가 적은 값 > 서버가 정한 값, 앞뒤 공백 뗌), 없으면 '' */
  ownerName: string;
  /** 이름을 적었는데 명단에 없음 */
  ownerUnknown: boolean;
  ownerMail: string;
  note: string;
  /** 관리자가 바꿨으면 true — 안내 문구가 서버 것과 달라지므로 */
  changed: boolean;
  candidates: string[];
  files: AnomalyFileRow[];
  /** 보낼 파일(체크됨) 수 */
  checkedCount: number;
  /** 체크된 것 중 이미 같은 내용으로 보낸 파일 수 — 다시 보내는 것 */
  resendCount: number;
  canSend: boolean;
  /** 호칭 칸에 보이는 글자(입력 중 그대로) — 비우면 '님' */
  titleInput: string;
  /** 참조 칸에 보이는 글자(입력 중 그대로, 쉼표 구분) */
  ccInput: string;
  /** 참조로 들어갈 이름들(받는 사람 본인·중복 제외) */
  ccNames: string[];
}

/** 한 통 = 받는 사람 한 명 + 그 사람에게 갈 파일들 */
export interface AnomalyBatch {
  owner: string;
  mail: string;
  title: string;
  cc: string[];
  files: string[];
  resendCount: number;
}

export interface AnomalySendProgress { done: number; total: number; current: string }
export interface AnomalySendResult { sent: string[]; failed: { owner: string; error: string }[]; draft: boolean }

const codesText = (codes: string[]) => (codes.length ? codes.join(', ') : '-');

/** 참조 칸 글자 → 이름 목록(쉼표·세미콜론·줄바꿈 구분, 공백·중복·받는 사람 본인 제외). 서버 anomaly_mail.clean_cc와 같은 규칙 */
export const parseCcNames = (text: string, owner = ''): string[] => {
  const out: string[] = [];
  for (const raw of text.split(/[,;，、\n]/)) {
    const n = raw.trim();
    if (n && n !== owner && !out.includes(n)) out.push(n);
  }
  return out;
};

/**
 * 데이터 이상 안내 메일(2026-12-16) — 담당자 지정·파일 체크·미리보기·한 통씩 순차 발송을 맡는다(컴포넌트는 그리기만).
 * 담당자는 서버가 추천한 사람(지난번 보낸 사람 > 실적현황 담당자)이지만 틀릴 수 있어 카드마다 바꿀 수 있음.
 * 여러 카드를 한꺼번에 보낼 땐 받는 사람이 같은 카드끼리 한 통으로 합침. 서버는 한 번에 한 통만 받으므로 순서대로 한 통씩 호출하고,
 * 하나가 실패하면 거기서 멈춤(이미 간 메일은 서버 기록에 남음)
 */
export const useAnomalyMailViewModel = (enabled: boolean) => {
  const mail = useAnomalyMail(enabled);
  const [ownerPick, setOwnerPick] = useState<Record<string, string>>({});
  const [filePick, setFilePick] = useState<Record<string, boolean>>({});
  const [titlePick, setTitlePick] = useState<Record<string, string>>({});
  const [ccPick, setCcPick] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState(false);
  // 보낸 사람 이름 — 관리자가 고치기 전까지는 서버가 준 로그인한 관리자 이름(본인일 수도 책임님일 수도 있음)
  const [senderPick, setSenderPick] = useState<string | null>(null);
  const [progress, setProgress] = useState<AnomalySendProgress | null>(null);
  const [result, setResult] = useState<AnomalySendResult | null>(null);
  const [preview, setPreview] = useState<AnomalyMailPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const sender = (senderPick ?? mail.data?.sender_name ?? '').trim();
  const senderValid = sender.length > 0;
  const contacts = useMemo(() => mail.data?.contacts ?? [], [mail.data]);
  const mailOf = useMemo(() => new Map(contacts.map(c => [c.name, c.mail])), [contacts]);

  const groups: AnomalyGroupRow[] = useMemo(() => (mail.data?.groups ?? []).map((g: AnomalyMailGroup) => {
    // 받는 사람 칸에 적은(또는 서버가 추천한) 값 — 입력 중엔 있는 그대로 보여 주고 판단은 앞뒤 공백을 뗀 값으로
    const ownerInput = ownerPick[g.key] ?? g.owner?.name ?? '';
    const ownerName = ownerInput.trim();
    const files: AnomalyFileRow[] = g.files.map(f => ({
      ...f,
      // 기본 체크 = 아직 안 보냈고 담당자가 '수정 완료'를 표시하지 않은 것
      checked: filePick[f.file] ?? (!f.sent && !f.acked),
      financeText: codesText(f.finance_codes),
      kpiText: codesText(f.kpi_codes),
    }));
    const checked = files.filter(f => f.checked);
    // 재시작 전 옛 서버는 cc를 안 줌 — 패널이 깨지지 않게 빈 목록으로
    const ccInput = ccPick[g.key] ?? (g.cc ?? []).join(', ');
    return {
      key: g.key,
      ownerInput,
      ownerName,
      // 명단에 있으면 명단의 메일, 서버가 지난번 보낸 사람으로 정한 명단 밖 사람이면 그때 주소, 그 밖은 빈 값(보낼 때 Outlook 주소록에서 찾음)
      ownerMail: mailOf.get(ownerName) ?? (ownerName === g.owner?.name ? g.owner.mail : ''),
      // 명단에 없는 이름 — 오류가 아님(명단 밖 담당자에게도 보냄). 보낼 때 Outlook 주소록에서 이름으로 찾고, 못 찾으면 서버가 이유를 알려 줌
      ownerUnknown: ownerName !== '' && !mailOf.has(ownerName),
      titleInput: titlePick[g.key] ?? g.title,
      ccInput,
      ccNames: parseCcNames(ccInput, ownerName),
      note: g.note,
      changed: ownerName !== (g.owner?.name ?? ''),
      candidates: g.candidates,
      files,
      checkedCount: checked.length,
      resendCount: checked.filter(f => f.sent).length,
      // 필수값 — 받는 사람(명단에 있는 사람)·보낸 사람 이름·보낼 파일이 모두 있어야 보낼 수 있음(서버도 같은 검사로 거절)
      canSend: !!ownerName && checked.length > 0 && senderValid,
    };
  }), [mail.data, ownerPick, titlePick, ccPick, filePick, mailOf, senderValid]);

  const setOwner = useCallback((key: string, name: string) => setOwnerPick(prev => ({ ...prev, [key]: name })), []);
  const setTitle = useCallback((key: string, title: string) => setTitlePick(prev => ({ ...prev, [key]: title })), []);
  const setCc = useCallback((key: string, text: string) => setCcPick(prev => ({ ...prev, [key]: text })), []);
  const toggleFile = useCallback((file: string, checked: boolean) => setFilePick(prev => ({ ...prev, [file]: checked })), []);

  /** 카드들에서 받는 사람이 같은 것끼리 합쳐 한 통씩 — 담당자가 없는 카드·체크한 파일이 없는 카드는 뺌 */
  const batchesOf = useCallback((rows: AnomalyGroupRow[]): AnomalyBatch[] => {
    const byOwner = new Map<string, AnomalyBatch>();
    for (const g of rows) {
      if (!g.canSend) continue;
      const checked = g.files.filter(f => f.checked);
      const b = byOwner.get(g.ownerName) ?? { owner: g.ownerName, mail: g.ownerMail, title: '', cc: [], files: [], resendCount: 0 };
      b.title = b.title || g.titleInput.trim();   // 같은 사람의 카드가 여럿이면 먼저 적힌 호칭
      b.cc = [...new Set([...b.cc, ...g.ccNames])];   // 참조는 카드들의 합집합(한 통으로 합치니 어느 카드의 참조도 빠지지 않게)
      b.files.push(...checked.map(f => f.file));
      b.resendCount += checked.filter(f => f.sent).length;
      byOwner.set(g.ownerName, b);
    }
    return [...byOwner.values()];
  }, []);

  const allBatches = useMemo(() => batchesOf(groups), [groups, batchesOf]);

  const sending = progress !== null;

  const runBatches = useCallback(async (batches: AnomalyBatch[]) => {
    if (!batches.length || sending) return;
    setResult(null);
    const sent: string[] = [];
    const failed: { owner: string; error: string }[] = [];
    for (let i = 0; i < batches.length; i += 1) {
      const b = batches[i];
      setProgress({ done: i, total: batches.length, current: b.owner });
      try {
        await mail.send.mutateAsync({ owner: b.owner, title: b.title, cc: b.cc, sender, files: b.files, draft, resend: b.resendCount > 0 });
        sent.push(b.owner);
      } catch (e) {
        failed.push({ owner: b.owner, error: anomalyMailErrorText(e) });
        break;   // 한 통이 실패하면 이어 보내지 않음 — 원인(Outlook 꺼짐·이미 고쳐진 파일 등)을 보고 다시
      }
    }
    setProgress(null);
    setResult({ sent, failed, draft });
    // 보낸 파일은 기본 체크에서 빠지도록 직접 고른 체크는 비우고(서버 기록이 '보냄'을 말해 줌) 목록을 다시 받음
    setFilePick({});
    await mail.refresh();
  }, [draft, mail, sending, sender]);

  const openPreview = useCallback(async (row: AnomalyGroupRow) => {
    setPreviewError(null);
    const files = row.files.filter(f => f.checked).map(f => f.file);
    try {
      setPreview(await mail.preview.mutateAsync({ owner: row.ownerName, title: row.titleInput.trim(), cc: row.ccNames, sender, files }));
    } catch (e) {
      setPreviewError(anomalyMailErrorText(e));
    }
  }, [mail.preview, sender]);

  const closePreview = useCallback(() => { setPreview(null); setPreviewError(null); }, []);

  return {
    isLoading: mail.isLoading,
    isFetching: mail.isFetching,
    loadError: mail.loadError,
    refetch: mail.refetch,
    senderAccount: mail.data?.sender ?? null,
    senderError: mail.data?.sender_error ?? null,
    sender,
    setSender: setSenderPick,
    senderValid,
    /** 메일 서두 — 서버 문구의 {보낸사람}을 입력한 이름으로, {받는사람}은 자리 표시로 바꿔 보여 줌(보기용 — 실제 메일은 서버가 채움) */
    introPreview: (mail.data?.intro ?? '').replace('{보낸사람}', sender || '(보낸 사람)').replace('{받는사람}', '(받는 사람)'),
    errors: mail.data?.errors ?? [],
    contacts,
    groups,
    allBatches,
    totalFiles: groups.reduce((n, g) => n + g.files.length, 0),
    setOwner,
    toggleFile,
    setTitle,
    setCc,
    draft,
    setDraft,
    sending,
    progress,
    result,
    dismissResult: () => setResult(null),
    batchesOf,
    runBatches,
    preview,
    previewError,
    isPreviewing: mail.preview.isPending,
    openPreview,
    closePreview,
  };
};
