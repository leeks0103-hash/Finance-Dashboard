import { Button } from '@/components/ui';
import { useUiStore } from '@/store';
import styles from './AdminSections.module.css';

interface Option<V extends string> { id: V; label: string }

interface PickerProps<V extends string> {
  title:   string;
  aria:    string;
  options: readonly Option<V>[];
  value:   V;
  onPick:  (v: V) => void;
  hint:    string;
}

/** 보기 방식 하나를 고르는 묶음 — 세그먼트 버튼 + 한 줄 설명 */
function Picker<V extends string>({ title, aria, options, value, onPick, hint }: PickerProps<V>) {
  return (
    <section className={styles.group}>
      <span className={styles.label}>{title}</span>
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
      <span className={styles.hint}>{hint}</span>
    </section>
  );
}

const RATE_VIEWS = [
  { id: 'floating', label: '막대 위 수치' },
  { id: 'line',     label: '꺾은선' },
] as const;
const COST_VIEWS = [
  { id: 'bars',     label: '막대' },
  { id: 'dumbbell', label: '덤벨' },
] as const;
const ACHIEVE_VIEWS = [
  { id: 'bars', label: '막대' },
  { id: 'rose', label: '장미' },
] as const;

const SAVED = '이 브라우저에만 저장되며 다른 사람 화면에는 적용되지 않습니다';

/**
 * 관리자 기능 > 그래픽 탭(2026-12-16 요청) — 소유자(`useIsOwner`)에게만 탭이 보임. 실적 탭 차트 보기 방식을 고른다.
 * 예전엔 각 차트 카드 왼쪽 아래의 토글 칩(CostRateSwitch·CostChartSwitch·PartAchievementChart)이었으나 메인 탭에서 모두 뺌.
 *  · 진도율(월별 실적 추이) 원가율 — 막대 위 수치 / 꺾은선
 *  · 원가분석(파트별 추정 매출/원가) — 막대 / 덤벨
 *  · 파트별 매출 실적 진행 현황 — 막대 / 장미
 * 고른 값은 이 브라우저에만 저장(ui.store) — 소유자가 아닌 사람은 저장값과 상관없이 늘 기본(막대)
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
      <Picker title="진도율(월별 실적 추이) — 원가율 표시" aria="원가율 표시 방식"
        options={RATE_VIEWS} value={rate} onPick={setRate}
        hint={`${rate === 'line' ? '차트 안 맨 위쪽 띠에 월별 원가율 꺾은선과 수치를 그립니다. 막대 위에는 원가율이 안 나옵니다' : '원가 막대 위에 "(54.8%)"처럼 원가율을 따로 표시합니다(기본)'}. ${SAVED}`} />
      <Picker title="원가분석(파트별 추정 매출/원가)" aria="원가분석 보기 방식"
        options={COST_VIEWS} value={cost} onPick={setCost}
        hint={`${cost === 'dumbbell' ? '파트마다 한 줄 — 왼쪽 끝 총원가(직접·공통), 오른쪽 점 매출, 사이 선이 이익입니다' : '파트별 매출 막대와 원가(직접원가+공통원가) 누적 막대로 봅니다(기본)'}. ${SAVED}`} />
      <Picker title="파트별 매출 실적 진행 현황" aria="파트별 매출 실적 진행 현황 보기 방식"
        options={ACHIEVE_VIEWS} value={achieve} onPick={setAchieve}
        hint={`${achieve === 'rose' ? '파트별 달성률을 꽃잎 길이로 그린 장미(폴라) 차트입니다' : '파트별 진행률을 가로 막대로 봅니다(기본)'}. ${SAVED}`} />
    </>
  );
};

export default AdminGraphicSection;
