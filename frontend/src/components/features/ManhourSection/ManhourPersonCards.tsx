import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { Button, ChartCard } from '@/components/ui';
import { useChartPalette } from '@/hooks/useChartPalette';
import { BAR_LIMIT, splitBars } from '@/utils/manhourCards';
import type { ManhourCardView } from '@/hooks/viewmodels/useManhourViewModel';
import styles from './Manhour.module.css';

interface Props {
  cards: ManhourCardView[];
  /** 고른 담당자 — 카드는 그대로 두고 이 사람만 강조 */
  focus: string;
  onPick: (name: string) => void;
}

type Bar = ManhourCardView['bars'][number];

const RevRow = ({ b }: { b: Bar }) => (
  <span className={styles.miniRow} title={b.revTitle ? `${b.name}
${b.revTitle}` : b.name}>
    <span className={styles.miniName}>{b.name}</span>
    <span className={styles.miniTrack}><i className={styles.miniRev} style={{ width: `${b.revW}%` }} /></span>
    <span className={styles.miniVal}>{b.rev}</span>
  </span>
);

const ProfitRow = ({ b, gain }: { b: Bar; gain: string }) => (
  <span className={styles.miniRow} title={b.profitTitle ? `${b.name}
${b.profitTitle}` : b.name}>
    <span className={styles.miniName}>{b.name}</span>
    <span className={styles.miniTrack}><i className={b.profitNeg ? styles.miniLoss : styles.miniProfit} style={{ width: `${b.profitW}%`, ...(b.profitNeg ? {} : { background: gain }) }} /></span>
    <span className={`${styles.miniVal} ${b.profitNeg ? styles.miniValLoss : ''}`}>{b.profit}</span>
  </span>
);

const Chevron = () => (
  <svg className={styles.barsChevron} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M2.5 4.5 6 8l3.5-3.5" />
  </svg>
);

/**
 * 개인별 카드 — 참여 프로젝트·맨아워·참여 기여도·손익률 + 프로젝트별 담당 매출·경상손익 막대(카드끼리 같은 눈금, 경상손익 음수는 손실색).
 * 직접원가 막대는 주석 처리(2026-12-10, 실적 기준 전환) — 복구하려면 아래 JSX 주석과 splitBars의 dc 목록(dcW)을 되살릴 것.
 * 카드 껍데기는 다른 탭 차트와 같은 공용 ChartCard(테두리·둥글기·여백·호버 그림자) — 확대 버튼은 차트가 아니라 끔.
 * ChartCard가 div라 그 안에 button을 못 넣어, 바깥을 role="button" 래퍼로 두고 Enter·Space도 클릭으로 처리.
 * 사람이 많아져도 페이지가 길어지지 않게 카드는 전부 그리되 한 줄 높이의 1.25배까지만 보이고 그 안에서 스크롤(2026-12-10 요청 — 예전 "8명씩 더 보기"를 대체).
 * 담당자를 골랐는데 스크롤 밖에 있으면 그 카드가 보이는 위치로 스크롤(scrollIntoView).
 * 한 사람의 프로젝트가 많아도 카드가 길어지지 않게 막대는 처음 BAR_LIMIT(5)개만, 카드 안 "외 N건 더 보기"로 펼침(매출·경상손익 목록 각각 자기 값 큰 순, splitBars).
 * 펼침·접힘은 나머지 막대를 항상 그려 두고 래퍼 높이만 0 ↔ 내용 높이로 전환(2026-12-15 — 예전엔 목록을 갈아 끼워 카드 높이가 뚝 바뀜). 펼친 뒤 "접기" 버튼이 스크롤 영역 밖으로 밀리면 보이는 위치로 스크롤.
 */
const ManhourPersonCards = ({ cards, focus, onPick }: Props) => {
  const palette = useChartPalette();   // 경상손익(이익) 막대 색 = gain — 훅은 조기 return보다 앞에
  const scrollRef = useRef<HTMLDivElement>(null);
  // 프로젝트 막대를 전부 펼친 사람들 — 카드마다 따로
  const [openBars, setOpenBars] = useState<Set<string>>(() => new Set());
  const toggleBars = (name: string) => setOpenBars(prev => { const n = new Set(prev); if (n.has(name)) n.delete(name); else n.add(name); return n; });
  // 펼치기 — 높이가 커지는 동안(전환 0.25초)이 지난 뒤 "접기" 버튼이 영역 밖으로 밀려났으면 보이게 스크롤(펼친 카드는 영역보다 길 수 있어 카드 전체가 아니라 눌렀던 버튼 기준)
  const onToggle = (e: MouseEvent<HTMLButtonElement>, name: string, willOpen: boolean) => {
    e.stopPropagation();   // 카드 전체가 클릭하면 담당자를 고르는 버튼이라 이벤트가 위로 올라가지 않게
    const btn = e.currentTarget;
    toggleBars(name);
    if (willOpen) window.setTimeout(() => btn.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }), 280);
  };
  // 담당자를 고르면(차트·검색·카드 클릭) 그 카드가 스크롤 영역 안에서 보이는 위치로 — 2줄 밖에 있어도 강조된 카드를 놓치지 않게
  useEffect(() => {
    if (!focus) return;
    const el = [...(scrollRef.current?.querySelectorAll<HTMLElement>('[data-person]') ?? [])].find(n => n.dataset.person === focus);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [focus]);
  if (cards.length === 0) return <p className={styles.emptyText}>이 범위에 참여한 사람이 없습니다.</p>;

  const onKey = (e: KeyboardEvent<HTMLDivElement>, name: string) => {
    if (e.target !== e.currentTarget) return;   // 카드 안 다른 요소의 키 입력은 무시
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(name); }
  };

  return (
    <>
    {/* 카드는 전부 그리되 2줄 높이까지만 보이고 안에서 스크롤(사람이 30·100명이 돼도 페이지가 길어지지 않게, 2026-12-10 요청) */}
    <div className={styles.cardScroll} ref={scrollRef} tabIndex={0} aria-label={`개인별 카드 ${cards.length}명`}>
    <div className={styles.cardGrid}>
      {cards.map((c, idx) => {
        const open = openBars.has(c.person);
        const full = splitBars(c.bars, true);                 // 매출·경상손익 각각 자기 값 큰 순 전체
        const hidden = Math.max(0, c.bars.length - BAR_LIMIT);
        return (
        <div key={c.person} data-person={c.person} role="button" tabIndex={0} aria-pressed={focus === c.person} title="누르면 이 담당자만 봅니다"
          style={{ '--i': idx } as CSSProperties}
          className={`${styles.pcard} ${focus === c.person ? styles.pcardFocus : ''}`}
          onClick={() => onPick(c.person)} onKeyDown={e => onKey(e, c.person)}>
          <ChartCard expandable={false}>
            <ChartCard.Title>
              <span className={styles.pcardHead}>
                <b className={styles.pcardName}>{c.person}</b>
                <span className={styles.tag}>{c.team}</span>
                <span className={styles.tag}>{c.part}</span>
              </span>
            </ChartCard.Title>
            <ChartCard.Body>
              <span className={styles.pcardBody}>
                <span className={styles.metrics}>
                  <span><small>참여 프로젝트</small><b>{c.projects}건</b></span>
                  <span><small>맨아워</small><b>{c.mm}</b></span>
                  <span title="담당 매출 ÷ 선택 범위 전체 매출"><small>참여 기여도</small><b>{c.contribution}</b></span>
                  <span title="담당 경상손익 ÷ 담당 매출 — 프로젝트 경상손익을 참여비율로 배분한 값 기준"><small>손익률</small><b>{c.profitRate}</b></span>
                </span>
                <span className={`${styles.barGroup} ${open ? styles.barGroupOpen : ''}`}>
                  <small>프로젝트별 담당 매출</small>
                  {full.rev.slice(0, BAR_LIMIT).map(b => <RevRow key={`r-${b.key}`} b={b} />)}
                  {hidden > 0 && (
                    <span className={styles.extra} aria-hidden={!open}>
                      <span className={styles.extraInner}>{full.rev.slice(BAR_LIMIT).map(b => <RevRow key={`r-${b.key}`} b={b} />)}</span>
                    </span>
                  )}
                </span>
                {/* 직접원가 주석 처리(2026-12-10) — 실적 기준으로 전환
                <span className={styles.barGroup}>
                  <small>프로젝트별 담당 직접원가</small>
                  {sb.dc.map(b => (
                    <span key={`d-${b.key}`} className={styles.miniRow} title={b.dcTitle ? `${b.name}
${b.dcTitle}` : b.name}>
                      <span className={styles.miniName}>{b.name}</span>
                      <span className={styles.miniTrack}><i className={styles.miniDc} style={{ width: `${b.dcW}%` }} /></span>
                      <span className={styles.miniVal}>{b.dc}</span>
                    </span>
                  ))}
                </span> */}
                <span className={`${styles.barGroup} ${open ? styles.barGroupOpen : ''}`}>
                  <small>프로젝트별 담당 경상손익</small>
                  {full.profit.slice(0, BAR_LIMIT).map(b => <ProfitRow key={`p-${b.key}`} b={b} gain={palette.gain} />)}
                  {hidden > 0 && (
                    <span className={styles.extra} aria-hidden={!open}>
                      <span className={styles.extraInner}>{full.profit.slice(BAR_LIMIT).map(b => <ProfitRow key={`p-${b.key}`} b={b} gain={palette.gain} />)}</span>
                    </span>
                  )}
                </span>
                {hidden > 0 && (
                  <Button unstyled className={styles.barsToggle}
                    aria-expanded={open}
                    onClick={e => onToggle(e, c.person, !open)}>
                    {open ? '접기' : `외 ${hidden}건 더 보기`}
                    <Chevron />
                  </Button>
                )}
              </span>
            </ChartCard.Body>
          </ChartCard>
        </div>
        );
      })}
    </div>
    </div>
    <div className={styles.moreRow}><span className={styles.moreInfo}>총 {cards.length}명{cards.length > 3 ? ' — 위 영역을 스크롤하면 더 보입니다' : ''}</span></div>
    </>
  );
};

export default ManhourPersonCards;
