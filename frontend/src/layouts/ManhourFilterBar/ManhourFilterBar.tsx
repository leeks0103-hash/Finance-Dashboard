import { useEffect } from 'react';
import { Button, FilterChip, FilterSelect, Skeleton } from '@/components/ui';
import { useManhourFilterViewModel } from '@/hooks/viewmodels/useManhourFilterViewModel';
import type { ManhourPerson } from '@/types/manhour.types';
import styles from './ManhourFilterBar.module.css';

const TEAM_SKELETON = [34, 150, 170, 120];

/** 맨아워 필터바 — 연도(셀렉트) · 팀(칩) · 파트(칩) · 담당자(이름 검색). 진행단계 필터는 없음(총매출·경상손익을 실적현황 당월 추정 기준으로 쓰므로) */
const ManhourFilterBar = () => {
  const vm = useManhourFilterViewModel();
  const p = vm.person;

  // 키보드로 고른 줄이 목록 밖으로 밀려나지 않게 따라감(jsdom엔 scrollIntoView가 없어 ?.)
  useEffect(() => {
    if (p.open && p.activeIndex >= 0) document.getElementById(`manhour-person-opt-${p.activeIndex}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [p.open, p.activeIndex]);

  // index = 화면에 보이는 순서(같은 범위 안 사람 → 다른 팀·파트 사람) — Enter·방향키가 쓰는 위치와 같음
  const option = (person: ManhourPerson, index: number) => (
    <Button key={person.name} unstyled role="option" id={`manhour-person-opt-${index}`} aria-selected={vm.who === person.name}
      className={`${styles.option} ${p.activeIndex === index ? styles.optionActive : ''}`}
      onMouseDown={e => e.preventDefault()} onClick={() => p.pick(person)}>
      <span>{person.name}</span>
      <small>{person.team} · {person.part}{person.ambiguous ? ' · 팀 확인 필요' : ''}</small>
    </Button>
  );

  return (
    <div className={styles.panel}>
      <FilterSelect label="연도" value={vm.year} onChange={vm.setYear} options={vm.years} allLabel={null} ariaLabel="연도" width={84} />

      {/* 팀·파트 칩은 경영실적 필터바와 같은 규칙 — "전체"는 모든 파트가 켜졌을 때만 켜지고, 파트는 여러 개를 켜고 끌 수 있음 */}
      <div className={styles.field}>
        <span className={styles.label}>팀</span>
        <div className={styles.group}><div className={styles.chips}>
          {!vm.ready && TEAM_SKELETON.map(w => <Skeleton key={w} className={styles.chipSkeleton} style={{ width: w }} />)}
          {vm.ready && <>
            <FilterChip label="전체" checked={!vm.team && vm.allPartsSelected} onChange={() => vm.handleTeamChange('')} />
            {vm.teams.map(t => <FilterChip key={t} label={t} checked={vm.team === t} onChange={() => vm.handleTeamChange(t)} />)}
          </>}
        </div></div>
      </div>

      <div className={styles.field}>
        <span className={styles.label}>파트</span>
        <div className={styles.group}><div className={styles.chips}>
          {vm.ready && <>
            <FilterChip label="전체" checked={vm.allPartsSelected} onChange={vm.toggleAllParts} />
            {vm.parts.map(x => <FilterChip key={x} label={x} checked={vm.partOn(x)} onChange={() => vm.togglePart(x)} />)}
          </>}
        </div></div>
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="manhour-person-q">담당자</label>
        <div className={styles.combo}>
          <input id="manhour-person-q" className={styles.input} type="text" placeholder="이름 검색" autoComplete="off"
            role="combobox" aria-expanded={p.open} aria-controls="manhour-person-list" aria-autocomplete="list"
            aria-activedescendant={p.open && p.activeIndex >= 0 ? `manhour-person-opt-${p.activeIndex}` : undefined}
            value={p.inputValue} onChange={e => p.onInput(e.target.value)} onFocus={p.onFocus} onBlur={p.onBlur}
            onKeyDown={p.onKeyDown} />
          {vm.who && <Button unstyled className={styles.clear} aria-label="담당자 선택 해제" onClick={p.clear}>✕</Button>}
          {p.open && (
            <div id="manhour-person-list" className={styles.list} role="listbox">
              {p.inScope.map((x, i) => option(x, i))}
              {p.other.length > 0 && <div className={styles.sep}>다른 팀·파트 — 누르면 팀·파트 칩이 그 사람 것으로 바뀝니다</div>}
              {p.other.map((x, i) => option(x, p.inScope.length + i))}
              {p.inScope.length === 0 && p.other.length === 0 && <div className={styles.none}>일치하는 이름이 없습니다</div>}
            </div>
          )}
        </div>
      </div>

      <span className={styles.meta}>
        {vm.demo && <span className={styles.demo} title="실제 맨아워 추출 파일이 아직 없어 시험 PPT(테스트 폴더)의 데이터를 보여 주는 중입니다">시험 데이터</span>}
        {vm.unassignedCount > 0 && <span className={styles.warn} title="팀·파트가 명단에 없는 담당자 — 관리자가 명단을 채우면 사라집니다">팀·파트 미지정 {vm.unassignedCount}명</span>}
        {vm.updatedAt && <span>데이터 기준 {vm.updatedAt}</span>}
      </span>
    </div>
  );
};

export default ManhourFilterBar;
