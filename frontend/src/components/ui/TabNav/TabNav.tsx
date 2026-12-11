import { Button } from '@/components/ui/Button';
import styles from './TabNav.module.css';

export type TabId = 'finance' | 'kpi' | 'performance' | 'satisfaction' | 'manhour';

interface Tab {
  id: TabId;
  label: string;
}

// 'finance'(구 재무 데이터 탭)는 /finance URL로 직접 접근은 유지하되 네비게이션에서는 제외 — 재무현황(실적 데이터 기반)으로 통합
const TABS: Tab[] = [
  { id: 'performance',  label: '경영실적/재무데이터' },
  { id: 'kpi',          label: 'KPI/경영현황' },
  // 맨아워 탭은 프로토타입 단계라 네비게이션에서 잠시 내림(2026-12-11 요청) — 아래 한 줄 주석을 풀면 복구(관리자에게만 보이는 규칙·서버 403은 그대로)
  // { id: 'manhour',      label: '맨아워' },
  // 데이터 소스·파이프라인 미정이라 네비게이션에서 잠시 내림 (아래 한 줄 주석 해제하면 복구)
  // { id: 'satisfaction', label: '강사만족도' },
];

interface Props {
  active:   TabId;
  onChange: (id: TabId) => void;
  /** 이 사람에게 안 보일 탭(예: 맨아워는 관리자만, 2026-12-11) — 판단은 호출하는 쪽이 하고 여기선 그리기만 */
  hiddenTabs?: TabId[];
}

const TabNav = ({ active, onChange, hiddenTabs = [] }: Props) => (
  <nav className={styles.nav} role="tablist">
    {TABS.filter(tab => !hiddenTabs.includes(tab.id)).map(tab => (
      <Button
        key={tab.id}
        unstyled
        role="tab"
        aria-selected={active === tab.id}
        className={`${styles.tab} ${active === tab.id ? styles.active : ''}`}
        onClick={() => onChange(tab.id)}
      >
        {tab.label}
      </Button>
    ))}
  </nav>
);

export default TabNav;
