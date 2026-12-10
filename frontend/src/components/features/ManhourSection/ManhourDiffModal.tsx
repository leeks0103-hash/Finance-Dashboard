import { Modal, ModalBadge, Spinner } from '@/components/ui';
import { useManhourDiffViewModel } from '@/hooks/viewmodels/useManhourDetailViewModel';
import { useUiStore } from '@/store';
import { formatBillionOrRaw, formatHeadcount, wonTitle } from '@/utils/format';
import styles from './ManhourTable.module.css';

interface Props {
  code: string;
  year: string;
  onClose: () => void;
}

const pct = (v: number | null) => (v == null ? '-' : `${Math.round(v * 100) / 100}%`);

/**
 * "상이" 팝업 — 맨아워 비중과 참여비율이 다른 프로젝트의 참여자별 비교.
 * 계산은 참여비율 기준(결정 1)이고, 맨아워 기준으로 했다면 얼마였을지를 옆에 보여 줘서 PPT 입력 오류인지 판단하게 한다.
 */
const ManhourDiffModal = ({ code, year, onClose }: Props) => {
  const { data, isLoading, isError } = useManhourDiffViewModel(code, year);
  const raw = useUiStore(s => s.showRawValues);   // W 단축키 — 표 금액 원 단위
  const won = (v: number | null) => (v == null ? '-' : formatBillionOrRaw(v, raw));
  const diffText = (v: number | null) => (v == null ? '-' : `${v > 0 ? '+' : ''}${formatBillionOrRaw(v, raw)}`);
  return (
    <Modal
      title="맨아워 비중 vs 참여비율"
      onClose={onClose}
      width={1260}
      sub={data && (
        <>
          <span>{data.project_name || data.code}</span>
          <ModalBadge>{data.status_label}</ModalBadge>
          <ModalBadge>총매출 {won(data.total_revenue)}</ModalBadge>
          <ModalBadge>총 경상손익 {won(data.total_profit)}</ModalBadge>
        </>
      )}
    >
      {isLoading && <Spinner size="sm" fullPage={false} label="" />}
      {isError && <p className={styles.emptyNote}>비교 정보를 불러오지 못했습니다.</p>}
      {data && (
        <>
          {data.issue && <p className={styles.diffNote} style={{ margin: '0 0 10px', color: 'var(--loss)' }}>{data.status_label} — {data.issue}</p>}
          <table className={styles.diffTable}>
            <thead>
              <tr>
                <th>담당자</th><th>팀·파트</th><th>맨아워</th><th>맨아워 비중</th><th>참여비율</th>
                <th>담당 매출<br /><small>참여비율 기준(적용)</small></th><th>담당 매출<br /><small>맨아워 기준</small></th><th>매출 차이</th>
                <th>담당 경상손익<br /><small>참여비율 기준(적용)</small></th><th>담당 경상손익<br /><small>맨아워 기준</small></th><th>경상손익 차이</th>
              </tr>
            </thead>
            <tbody>
              {data.people.map(p => (
                <tr key={p.person} className={p.share_diff ? styles.diffRow : undefined}>
                  <td>{p.person}</td>
                  <td>{p.team} · {p.part}</td>
                  <td>{p.mm == null ? '-' : `${formatHeadcount(p.mm)} M/M`}</td>
                  <td>{pct(p.share)}</td>
                  <td>{pct(p.pct)}</td>
                  <td title={wonTitle(p.rev_by_pct)}>{won(p.rev_by_pct)}</td>
                  <td title={wonTitle(p.rev_by_mm)}>{won(p.rev_by_mm)}</td>
                  <td title={wonTitle(p.diff)} className={p.share_diff ? styles.diffNum : undefined}>{diffText(p.diff)}</td>
                  <td title={wonTitle(p.profit_by_pct)}>{won(p.profit_by_pct)}</td>
                  <td title={wonTitle(p.profit_by_mm)}>{won(p.profit_by_mm)}</td>
                  <td title={wonTitle(p.profit_diff)} className={p.share_diff ? styles.diffNum : undefined}>{diffText(p.profit_diff)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}>합계</td>
                <td>{formatHeadcount(data.mm_sum)} M/M</td>
                <td>100%</td>
                <td>{pct(data.pct_sum)}</td>
                <td title={wonTitle(data.totals.rev_by_pct)}>{won(data.totals.rev_by_pct)}</td>
                <td title={wonTitle(data.totals.rev_by_mm)}>{won(data.totals.rev_by_mm)}</td>
                <td>-</td>
                <td title={wonTitle(data.totals.profit_by_pct)}>{won(data.totals.profit_by_pct)}</td>
                <td title={wonTitle(data.totals.profit_by_mm)}>{won(data.totals.profit_by_mm)}</td>
                <td>-</td>
              </tr>
            </tfoot>
          </table>
          <p className={styles.diffNote}>
            {data.people.some(p => p.share_diff)
              ? '표의 금액은 참여비율로 계산한 값이 화면에 쓰입니다. 두 기준의 합계는 같지만 사람마다 다르면, PPT의 참여비율 또는 맨아워 입력을 확인해 주세요.'
              : '맨아워 비중과 참여비율이 참여자 전원에게서 일치합니다. 화면의 담당 매출은 참여비율로 계산한 값입니다.'}
          </p>
        </>
      )}
    </Modal>
  );
};

export default ManhourDiffModal;
