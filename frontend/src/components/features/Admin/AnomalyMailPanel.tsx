import { Button, CopyText, Spinner, confirmDialog } from '@/components/ui';
import { openCoverageFileOrAlert } from '@/hooks/useOpenFile';
import { useAnomalyMailViewModel, type AnomalyBatch, type AnomalyGroupRow } from '@/hooks/viewmodels/useAnomalyMailViewModel';
import AnomalyMailPreviewModal from './AnomalyMailPreviewModal';
import styles from './AnomalyMailPanel.module.css';

const shortTime = (s: string) => s.slice(5, 16);   // "MM-DD HH:MM"
const CONTACTS_LIST_ID = 'anomaly-mail-contacts';   // 받는 사람 칸 자동완성(명단 이름) — 카드가 여럿이어도 한 목록을 같이 씀

/**
 * 관리자 기능 > 데이터 이상 안내 메일(2026-12-16) — 빨간 "!"(데이터 이상)에 걸린 보고서의 담당자에게 확인 요청 메일을 Outlook으로 보냄.
 * 1차 유형 = 재무↔KPI 프로젝트 코드 불일치. 담당자별로 묶어 보여 주고, 미리보기를 확인한 뒤 한 명씩(또는 체크해서 한꺼번에, 한 통씩 순서대로) 보냄.
 * 담당자는 서버가 추천(지난번 보낸 사람 > 실적현황 담당자)하지만 보고서 작성자와 다를 수 있어 카드마다 바꿀 수 있음. 서버 anomaly_mail.py
 */
const AnomalyMailPanel = () => {
  const vm = useAnomalyMailViewModel(true);

  const confirmAndSend = async (batches: AnomalyBatch[]) => {
    if (!batches.length || vm.sending) return;
    const files = batches.reduce((n, b) => n + b.files.length, 0);
    const again = batches.reduce((n, b) => n + b.resendCount, 0);
    const lines = batches.map(b => `· ${b.owner} (${b.mail}) — ${b.files.length}건${b.cc.length ? ` · 참조 ${b.cc.join(', ')}` : ''}`).join('\n');
    const ok = await confirmDialog(
      vm.draft
        ? `${batches.length}명 분량(${files}건)을 Outlook 임시보관함에만 저장합니다. 보내지는 않습니다.\n\n${lines}`
        : `${batches.length}명에게 확인 요청 메일(${files}건)을 한 통씩 차례로 보냅니다.\n보내는 계정: ${vm.senderAccount ?? '(확인 못 함)'}\n보낸 사람: ${vm.sender}\n\n${lines}`
          + (again ? `\n\n이 중 ${again}건은 같은 내용으로 이미 보낸 적이 있어 한 번 더 갑니다.` : '')
          + '\n\n보낸 메일은 되돌릴 수 없습니다.',
      {
        title: vm.draft ? '임시보관함에 저장' : '안내 메일 보내기',
        confirmText: vm.draft ? '저장' : `${batches.length}명에게 보내기`,
        danger: !vm.draft,
        icon: 'mail',
      },
    );
    if (ok) void vm.runBatches(batches);
  };

  const renderGroup = (g: AnomalyGroupRow) => (
    <li key={g.key} className={styles.card}>
      <div className={styles.cardHead}>
        <div className={styles.ownerBox}>
          <label className={styles.ownerLabel}>
            <span>받는 사람 <span className={styles.req} aria-hidden>*</span></span>
            {/* 직접 적는 칸 — 이름을 치면 명단이 자동완성으로 뜸(datalist). 주소는 적지 않고 명단의 이름으로만 찾음 */}
            <input className={styles.ownerInput} type="text" list={CONTACTS_LIST_ID}
              value={g.ownerInput} placeholder="받는 사람 이름" maxLength={20} disabled={vm.sending}
              aria-label="받는 사람" aria-required
              onChange={e => vm.setOwner(g.key, e.target.value)} />
          </label>
          {/* 호칭 — 명단에 직급이 없어 직접 적음(예: 매니저님·책임님). 비우면 '님' — 메일 첫 줄이 '박소민 매니저님,' / '박소민님,' */}
          <label className={styles.ownerLabel}>
            <span>호칭</span>
            <input className={styles.titleInput} type="text" value={g.titleInput} placeholder="님" maxLength={10}
              disabled={vm.sending} aria-label="호칭" onChange={e => vm.setTitle(g.key, e.target.value)} />
          </label>
          {/* 참조(CC) — 받는 사람처럼 이름만(쉼표로 여러 명). 주소는 서버가 명단·Outlook 주소록에서 찾음. 지난번에 넣은 사람이 기본값 */}
          <label className={styles.ownerLabel}>
            <span>참조</span>
            <input className={styles.ccInput} type="text" list={CONTACTS_LIST_ID} value={g.ccInput}
              placeholder="참조 이름 (여러 명은 쉼표로)" disabled={vm.sending} aria-label="참조"
              onChange={e => vm.setCc(g.key, e.target.value)} />
          </label>
          {g.candidates.length > 0 && (
            <span className={styles.suggest}>
              <span className={styles.muted}>추천</span>
              {g.candidates.map(n => (
                <Button key={n} variant="ghost" size="sm" disabled={vm.sending || g.ownerName === n}
                  onClick={() => vm.setOwner(g.key, n)}>{n}</Button>
              ))}
            </span>
          )}
          <span className={styles.ownerMail}>
            {!g.ownerName
              ? '(받는 사람을 적어야 보낼 수 있습니다)'
              : g.ownerMail || (g.ownerUnknown ? '명단에 없는 사람 — 보낼 때 Outlook 주소록에서 이름으로 찾습니다(미리보기에서 주소를 확인하세요)' : '')}
          </span>
          {/* 서버가 정한 담당자를 관리자가 바꿨으면 서버의 설명(근거)은 더 이상 맞지 않아 숨김 */}
          {!g.changed && g.note && <span className={styles.note}>{g.note}</span>}
        </div>
        <div className={styles.cardActions}>
          <Button variant="ghost" size="sm" disabled={!g.canSend || vm.sending} loading={vm.isPreviewing}
            onClick={() => void vm.openPreview(g)}>미리보기</Button>
          <Button variant="primary" size="sm" disabled={!g.canSend || vm.sending}
            onClick={() => void confirmAndSend(vm.batchesOf([g]))}>
            {g.checkedCount}건 보내기
          </Button>
        </div>
      </div>
      <ul className={styles.files}>
        {g.files.map(f => (
          <li key={f.file}>
            {/* <label>이 아니라 div — 파일명 옆 ↗·폴더 버튼을 눌렀을 때 체크박스가 같이 토글되지 않게(label 안의 클릭은 체크박스로 넘어감) */}
            <div className={styles.file}>
              <input type="checkbox" checked={f.checked} disabled={vm.sending} aria-label={f.file}
                onChange={e => vm.toggleFile(f.file, e.target.checked)} />
              {/* 클릭 = 파일명 복사, ↗ = 원본 열기, 폴더 버튼 = 탐색기에서 파일 선택 — 추출 현황과 같은 열기(폴더에서 찾은 경로라 처리이력에 없어도 열림) */}
              <span className={styles.fileName}><CopyText text={f.file} truncate onOpen={openCoverageFileOrAlert} /></span>
              <span className={styles.code} title="재무 표 프로젝트 코드"><em>재무</em> {f.financeText}</span>
              <span className={styles.code} title="KPI 표 프로젝트 코드"><em>KPI</em> {f.kpiText}</span>
              <span className={styles.tags}>
                {f.pending && <span className={styles.tag} title="KPI 쪽 코드가 아직 발급되지 않음">코드 미발급</span>}
                {f.acked && <span className={styles.tag} title="담당자가 수정 완료를 표시함 — 다시 추출되면 사라집니다">수정 완료 표시</span>}
                {f.sent && <span className={`${styles.tag} ${styles.tagSent}`} title={`${f.sent.to}에게 ${f.sent.at}`}>보냄 {shortTime(f.sent.at)}</span>}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </li>
  );

  const pct = vm.progress ? Math.round((vm.progress.done / vm.progress.total) * 100) : 0;
  const unresolved = vm.groups.filter(g => !g.ownerName).length;

  return (
    <div className={styles.body}>
      {vm.isLoading && <Spinner size="md" fullPage={false} label="이상 목록·담당자·Outlook 확인 중…" />}
      {vm.loadError && (
        <span className={styles.error}>
          {vm.loadError} <Button variant="ghost" size="sm" onClick={vm.refetch}>다시 확인</Button>
        </span>
      )}

      {!vm.isLoading && !vm.loadError && (
        <>
          <dl className={styles.info}>
            <dt>보내는 계정</dt>
            <dd>{vm.senderAccount
              ? <b>{vm.senderAccount}</b>
              : <span className={styles.error}>{vm.senderError ?? 'Outlook 계정을 찾지 못함'}</span>}
              <span className={styles.muted}> (이 서버 PC Outlook 기본 계정)</span></dd>
            {/* 필수 — 메일 첫 줄에 들어가는 이름(본인일 수도 책임님일 수도). 비우면 어느 메일도 못 보냄(서버도 거절) */}
            <dt>보낸 사람 <span className={styles.req} aria-hidden>*</span></dt>
            <dd>
              <input className={`${styles.senderInput} ${vm.senderValid ? '' : styles.senderInvalid}`} type="text" value={vm.sender}
                placeholder="보내는 사람 이름" maxLength={20} disabled={vm.sending} aria-label="보낸 사람" aria-required
                aria-invalid={!vm.senderValid} onChange={e => vm.setSender(e.target.value)} />
              {!vm.senderValid && <span className={styles.error}> 이름을 입력해야 보낼 수 있습니다</span>}
            </dd>
            <dt>메일 서두</dt><dd className={styles.intro}>{vm.introPreview}</dd>
            <dt>대상</dt>
            <dd>재무 표와 KPI 표의 프로젝트 코드가 다른 보고서 {vm.totalFiles}건
              <span className={styles.muted}> · 원본 폴더에 없는 파일·관리자 예외 처리한 파일은 제외</span></dd>
          </dl>
          {vm.errors.map(e => <span key={e} className={styles.error}>{e}</span>)}

          {vm.progress && (
            <div className={styles.progress}>
              <span>{vm.draft ? '저장 중' : '보내는 중'} {vm.progress.done + 1}/{vm.progress.total}
                <span className={styles.muted}>: {vm.progress.current}</span></span>
              <div className={styles.bar}><div className={styles.barFill} style={{ width: `${pct}%` }} /></div>
            </div>
          )}
          {vm.result && (
            <div className={vm.result.failed.length ? styles.resultBad : styles.result}>
              <div className={styles.resultHead}>
                <span>
                  {vm.result.draft ? '임시보관함 저장' : '보냄'} {vm.result.sent.length}명
                  {vm.result.failed.length > 0 && ` / 실패 ${vm.result.failed.length}명 — 거기서 멈췄습니다`}
                </span>
                <Button variant="ghost" size="sm" onClick={vm.dismissResult}>닫기</Button>
              </div>
              {vm.result.failed.map(f => <div key={f.owner}>{f.owner}: {f.error}</div>)}
            </div>
          )}

          {vm.groups.length > 0 ? (
            <>
              <div className={styles.toolbar}>
                <label className={styles.draft} title="실제로 보내지 않고 Outlook 임시보관함에 저장 — 서식·받는 사람을 눈으로 확인할 때">
                  <input type="checkbox" checked={vm.draft} onChange={e => vm.setDraft(e.target.checked)} disabled={vm.sending} />
                  임시보관함에만 저장(시험)
                </label>
                <span className={styles.spacer} />
                {unresolved > 0 && <span className={styles.warn}>받는 사람을 지정하지 않은 건 {unresolved}건</span>}
                <Button variant="ghost" size="sm" loading={vm.isFetching} disabled={vm.sending} onClick={vm.refetch}>새로고침</Button>
                <Button variant={vm.draft ? 'primary' : 'danger'} size="sm" loading={vm.sending}
                  disabled={!vm.allBatches.length || vm.sending || (!vm.draft && !vm.senderAccount)}
                  onClick={() => void confirmAndSend(vm.allBatches)}>
                  체크한 건 모두 보내기 ({vm.allBatches.length}명)
                </Button>
              </div>
              <datalist id={CONTACTS_LIST_ID}>
                {vm.contacts.map(c => <option key={c.name} value={c.name} />)}
              </datalist>
              <ul className={styles.cards}>{vm.groups.map(renderGroup)}</ul>
              <span className={styles.muted}>
                받는 사람은 실적현황 엑셀의 담당자(프로젝트 담당)로 추천한 값이라 보고서를 쓴 사람과 다를 수 있습니다 — 메일을 보내기 전에 확인하고 바꿔 주세요.
                같은 사람이 여러 카드에 있으면 체크한 건 모두 보내기에서 한 통으로 합쳐집니다.
              </span>
            </>
          ) : (
            <span className={styles.muted}>지금 안내 메일을 보낼 데이터 이상(재무↔KPI 코드 불일치)이 없습니다.</span>
          )}
        </>
      )}

      {vm.previewError && <span className={styles.error}>{vm.previewError}</span>}
      {vm.preview && <AnomalyMailPreviewModal preview={vm.preview} sender={vm.senderAccount} onClose={vm.closePreview} />}
    </div>
  );
};

export default AnomalyMailPanel;
