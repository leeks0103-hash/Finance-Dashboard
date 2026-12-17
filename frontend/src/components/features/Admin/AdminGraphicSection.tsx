import { Button } from '@/components/ui';
import { useUiStore } from '@/store';
import styles from './AdminSections.module.css';

/** desc = 그 방식을 고르면 화면에 어떻게 보이는지(선택 여부와 상관없이 항상 보여 서로 비교할 수 있게) */
interface Option<V extends string> { id: V; label: string; desc: string }

interface PickerProps<V extends string> {
  title:   string;
  aria:    string;
  /** 어느 화면의 어느 카드에 적용되는지 */
  where:   string;
  options: readonly Option<V>[];
  value:   V;
  onPick:  (v: V) => void;
}

/** 보기 방식 하나를 고르는 묶음 — 적용 위치 + 세그먼트 버튼 + 방식별 화면 설명(선택된 것 강조) */
function Picker<V extends string>({ title, aria, where, options, value, onPick }: PickerProps<V>) {
  return (
    <section className={styles.group}>
      <span className={styles.label}>{title}</span>
      <span className={styles.hint}>{where}</span>
      <div className={styles.segment} role="group" aria-label={aria}>
        {options.map(o => (
          <Button key={o.id} variant="ghost" size="sm"
            className={`${styles.segBtn} ${value === o.id ? styles.segActive : ''}`}
            aria-pressed={value === o.id}
            onClick={() => onPick(o.id)}>
            {o.label}
          </Button>
        ))}
      </div>
      <ul className={styles.optList} aria-label={`${title} 방식별 화면`}>
        {options.map(o => (
          <li key={o.id}
            className={`${styles.optItem} ${value === o.id ? styles.optItemActive : ''}`}
            aria-current={value === o.id ? 'true' : undefined}>
            <span className={styles.optName}>{o.label}{o.id === options[0].id ? ' · 기본' : ''}</span>
            <span className={styles.optDesc}>{o.desc}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const RATE_VIEWS = [
  { id: 'floating', label: '막대 위 수치',
    desc: '원가 막대 바로 위에 "(54.8%)"처럼 월별 원가율 숫자를 붙여 보여줍니다.' },
  { id: 'line',     label: '꺾은선',
    desc: '차트 맨 위쪽 띠에 월별 원가율을 꺾은선과 수치로 그립니다. 막대 위에는 원가율이 나오지 않습니다.' },
] as const;
const COST_VIEWS = [
  { id: 'bars',     label: '막대',
    desc: '파트마다 매출 막대와, 직접원가+공통원가를 두 색으로 쌓은 원가 막대를 나란히 보여줍니다.' },
  { id: 'dumbbell', label: '덤벨',
    desc: '파트마다 한 줄 — 왼쪽 끝 막대가 총원가(직접·공통 두 색), 오른쪽 점이 매출, 사이 굵은 선이 이익입니다(원가가 매출보다 크면 빨강).' },
] as const;
const ACHIEVE_VIEWS = [
  { id: 'bars', label: '막대',
    desc: '파트마다 가로 막대 한 줄 — 연간 추정 매출 대비 누계 매출 진행률과 금액을 함께 보여줍니다.' },
  { id: 'rose', label: '장미',
    desc: '파트마다 꽃잎 하나 — 꽃잎이 길수록 진행률이 높고, 30·60·100% 점선 원이 기준선입니다. 파트명·수치는 바깥에 표시됩니다.' },
] as const;

/**
 * 관리자 기능 > 그래픽 탭(2026-12-16 요청) — 관리자에게 탭이 보임(2026-12-17: 소유자 한 명에서 관리자 전체로). 실적 탭 차트 보기 방식을 고른다.
 * 예전엔 각 차트 카드 왼쪽 아래의 토글 칩(CostRateSwitch·CostChartSwitch·PartAchievementChart)이었으나 메인 탭에서 모두 뺌.
 *  · 진도율(월별 실적 추이) 원가율 — 막대 위 수치 / 꺾은선
 *  · 원가분석(파트별 추정 매출/원가) — 막대 / 덤벨
 *  · 파트별 매출 실적 진행 현황 — 막대 / 장미
 * 방식마다 화면에 어떻게 보이는지 한 줄씩 항상 보여 줌(2026-12-17 요청 — 선택된 것만 설명하던 것을 보강).
 * 고른 값은 이 브라우저에만 저장(ui.store) — 관리자가 아닌 사람은 저장값과 상관없이 늘 기본(막대)
 */
const AdminGraphicSection = () => {
  const rate = useUiStore(s => s.costRateView);
  const setRate = useUiStore(s => s.setCostRateView);
  const cost = useUiStore(s => s.costView);
  const setCost = useUiStore(s => s.setCostView);
  const achieve = useUiStore(s => s.achieveView);
  const setAchieve = useUiStore(s => s.setAchieveView);
  return (
    <>
      <span className={styles.hint}>
        고른 방식은 <b>이 브라우저의 관리자 화면에만</b> 적용되고 저장됩니다. 일반 회원과 다른 브라우저에서는 항상 기본 방식으로 보입니다.
      </span>
      <Picker title="진도율(월별 실적 추이) — 원가율 표시" aria="원가율 표시 방식"
        where="경영실적 탭 > 진도율(월별 실적 추이) 카드"
        options={RATE_VIEWS} value={rate} onPick={setRate} />
      <Picker title="원가분석(파트별 추정 매출/원가)" aria="원가분석 보기 방식"
        where="경영실적 탭 > 원가분석 카드"
        options={COST_VIEWS} value={cost} onPick={setCost} />
      <Picker title="파트별 매출 실적 진행 현황" aria="파트별 매출 실적 진행 현황 보기 방식"
        where="경영실적 탭 > 파트별 매출 실적 진행 현황 카드"
        options={ACHIEVE_VIEWS} value={achieve} onPick={setAchieve} />
    </>
  );
};

export default AdminGraphicSection;
