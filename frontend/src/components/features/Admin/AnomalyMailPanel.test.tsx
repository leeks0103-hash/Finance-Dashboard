import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { confirmDialog } from '@/components/ui';
import AnomalyMailPanel from './AnomalyMailPanel';
import type { AnomalyMailList } from '@/types/anomalyMail.types';

vi.mock('@/components/ui', async importOriginal => ({
  ...(await importOriginal<typeof import('@/components/ui')>()),
  confirmDialog: vi.fn(),
}));

// 서버·쿼리 없이 패널 + ViewModel만 — 훅은 가짜(호출 내용을 검사). data는 같은 참조를 돌려줘야 ViewModel 메모가 안 흔들림
const send = vi.fn();
const preview = vi.fn();
const refresh = vi.fn();
let data: AnomalyMailList;
vi.mock('@/hooks/useAnomalyMail', () => ({
  anomalyMailErrorText: (e: unknown) => (e instanceof Error ? e.message : '실패'),
  useAnomalyMail: () => ({
    data, isLoading: false, isFetching: false, loadError: null, refetch: vi.fn(), refresh,
    preview: { mutateAsync: preview, isPending: false },
    send: { mutateAsync: send },
  }),
}));
// 파일·폴더 바로가기는 실제 API·확인창 없이 호출 여부만 — 서버 열기 흐름은 useOpenFile.test가 다룸
const openFile = vi.fn();
const openFolder = vi.fn();
vi.mock('@/hooks/useOpenFile', () => ({
  openCoverageFileOrAlert: Object.assign((f: string) => openFile(f), { openFolder: (f: string) => openFolder(f) }),
}));
vi.mock('./AnomalyMailPreviewModal', () => ({ default: () => <div>미리보기 창</div> }));

const file = (name: string, over = {}) => ({
  file: name, finance_codes: ['E111111111111'], kpi_codes: ['E222222222222'], pending: false, acked: false, sent: null, ...over,
});
const make = (): AnomalyMailList => ({
  ok: true, sender: 'admin@example.com', sender_error: null, sender_name: '홍길동', required: ['받는사람', '보낸사람'], errors: [],
  intro: '{받는사람}, 안녕하세요.\n기술교육사업기획팀 {보낸사람}입니다.',
  contacts: [{ name: '김가나', mail: 'a@example.com' }, { name: '이다라', mail: 'b@example.com' }],
  groups: [
    { key: 'owner:김가나', owner: { name: '김가나', mail: 'a@example.com' }, note: '실적현황 담당자', title: '', cc: [], candidates: ['김가나'],
      files: [file('A1.pptx'), file('A2.pptx', { sent: { at: '2026-12-16 10:00:00', to: 'a@example.com' } })] },
    { key: 'file:N.pptx', owner: null, note: '실적현황에서 담당자를 찾지 못했습니다 — 직접 지정해야 합니다', title: '', cc: [], candidates: [],
      files: [file('N.pptx', { kpi_codes: ['(생성 필요)'], pending: true })] },
  ],
});

/** n번째 담당자 카드 — 카드마다 같은 이름의 버튼이 있어 범위를 좁혀서 찾음 */
const card = (n: number) => within(screen.getAllByRole('listitem').filter(li => li.className.includes('card'))[n]);

beforeEach(() => {
  data = make();
  send.mockReset(); send.mockResolvedValue({ ok: true });
  preview.mockReset(); refresh.mockReset(); openFile.mockReset(); openFolder.mockReset();
  vi.mocked(confirmDialog).mockReset(); vi.mocked(confirmDialog).mockResolvedValue(true);
});

describe('AnomalyMailPanel — 데이터 이상 안내 메일(2026-12-16)', () => {
  it('담당자별 카드·코드·보냄 표시를 보여 주고, 이미 보낸 파일과 미확정 담당자는 기본으로 체크하지 않거나 막는다', () => {
    render(<AnomalyMailPanel />);
    expect(screen.getByText('A1.pptx')).toBeInTheDocument();
    expect(screen.getByText('코드 미발급')).toBeInTheDocument();
    expect(screen.getByText(/보냄 12-16 10:00/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /A1\.pptx/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /A2\.pptx/ })).not.toBeChecked();   // 이미 보냄
    // 담당자가 없는 카드는 보낼 수 없음
    expect(card(1).getByRole('button', { name: /건 보내기/ })).toBeDisabled();
    expect(card(0).getByRole('button', { name: '1건 보내기' })).toBeEnabled();
    expect(screen.getByText(/지정하지 않은 건 1건/)).toBeInTheDocument();
  });

  it('보내기 전에 확인창을 거치고, 취소하면 서버를 부르지 않는다', async () => {
    vi.mocked(confirmDialog).mockResolvedValueOnce(false);
    render(<AnomalyMailPanel />);
    fireEvent.click(card(0).getByRole('button', { name: '1건 보내기' }));
    await waitFor(() => expect(confirmDialog).toHaveBeenCalledTimes(1));
    expect(vi.mocked(confirmDialog).mock.calls[0][0]).toContain('김가나 (a@example.com)');
    expect(send).not.toHaveBeenCalled();
  });

  it('확인하면 받는 사람 이름과 체크한 파일만 보낸다(주소는 안 보냄) 그리고 끝나면 목록을 다시 받는다', async () => {
    render(<AnomalyMailPanel />);
    fireEvent.click(card(0).getByRole('button', { name: '1건 보내기' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith({ owner: '김가나', title: '', cc: [], sender: '홍길동', files: ['A1.pptx'], draft: false, resend: false });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(await screen.findByText(/보냄 1명/)).toBeInTheDocument();
  });

  it('이미 보낸 파일을 체크해 보내면 resend로 보내고 확인창에 다시 가는 건수를 알린다', async () => {
    render(<AnomalyMailPanel />);
    fireEvent.click(screen.getByRole('checkbox', { name: /A2\.pptx/ }));
    fireEvent.click(card(0).getByRole('button', { name: '2건 보내기' }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(vi.mocked(confirmDialog).mock.calls[0][0]).toContain('1건은 같은 내용으로 이미 보낸 적이 있어');
    expect(send).toHaveBeenCalledWith({ owner: '김가나', title: '', cc: [], sender: '홍길동', files: ['A1.pptx', 'A2.pptx'], draft: false, resend: true });
  });

  it('미확정 담당자를 직접 고르면 보낼 수 있고, 같은 사람이 여러 카드면 한 통으로 합친다', async () => {
    render(<AnomalyMailPanel />);
    const selects = screen.getAllByRole('combobox', { name: '받는 사람' });
    fireEvent.change(selects[1], { target: { value: '김가나' } });     // N.pptx도 김가나에게
    fireEvent.click(screen.getByRole('button', { name: /체크한 건 모두 보내기 \(1명\)/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith({ owner: '김가나', title: '', cc: [], sender: '홍길동', files: ['A1.pptx', 'N.pptx'], draft: false, resend: false });
  });

  it('서버가 추천한 담당자도 바꿀 수 있다(실적현황 담당자 ≠ 보고서 작성자)', async () => {
    render(<AnomalyMailPanel />);
    fireEvent.change(screen.getAllByRole('combobox', { name: '받는 사람' })[0], { target: { value: '이다라' } });
    expect(screen.getByText('b@example.com')).toBeInTheDocument();
    fireEvent.click(card(0).getByRole('button', { name: '1건 보내기' }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0].owner).toBe('이다라');
  });

  it('임시보관함 모드는 draft로 보낸다', async () => {
    render(<AnomalyMailPanel />);
    fireEvent.click(screen.getByRole('checkbox', { name: /임시보관함에만 저장/ }));
    fireEvent.click(card(0).getByRole('button', { name: '1건 보내기' }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0].draft).toBe(true);
    expect(vi.mocked(confirmDialog).mock.calls[0][0]).toContain('보내지는 않습니다');
  });

  it('한 통이 실패하면 거기서 멈추고 이유를 보여 준다', async () => {
    data.groups[1].owner = { name: '이다라', mail: 'b@example.com' };
    send.mockRejectedValueOnce(new Error('Outlook이 꺼져 있습니다'));
    render(<AnomalyMailPanel />);
    fireEvent.click(screen.getByRole('button', { name: /체크한 건 모두 보내기 \(2명\)/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Outlook이 꺼져 있습니다/)).toBeInTheDocument();
    expect(send).toHaveBeenCalledTimes(1);        // 두 번째 사람에게는 안 감
  });

  it('미리보기는 지금 체크한 파일로 서버에 요청한다', async () => {
    preview.mockResolvedValue({ ok: true, to: 'a@example.com', cc: [], owner: '김가나', subject: 's', html: '<p>x</p>', text: 'x', count: 1 });
    render(<AnomalyMailPanel />);
    fireEvent.click(screen.getAllByRole('button', { name: '미리보기' })[0]);
    expect(await screen.findByText('미리보기 창')).toBeInTheDocument();
    expect(preview).toHaveBeenCalledWith({ owner: '김가나', title: '', cc: [], sender: '홍길동', files: ['A1.pptx'] });
  });

  it('보낸 사람은 로그인한 관리자 이름이 기본으로 들어 있고, 메일 서두에 반영되어 보인다', () => {
    render(<AnomalyMailPanel />);
    expect(screen.getByRole('textbox', { name: '보낸 사람' })).toHaveValue('홍길동');
    expect(screen.getByText(/\(받는 사람\), 안녕하세요\.\s*기술교육사업기획팀 홍길동입니다/)).toBeInTheDocument();
  });

  it('보낸 사람을 비우면 필수값 안내가 뜨고 어느 메일도 보낼·미리볼 수 없다 / 다른 이름(책임님)을 적으면 그 이름으로 간다', async () => {
    render(<AnomalyMailPanel />);
    const input = screen.getByRole('textbox', { name: '보낸 사람' });
    fireEvent.change(input, { target: { value: '  ' } });
    expect(screen.getByText(/이름을 입력해야 보낼 수 있습니다/)).toBeInTheDocument();
    expect(input).toBeInvalid();
    expect(card(0).getByRole('button', { name: '1건 보내기' })).toBeDisabled();
    expect(card(0).getByRole('button', { name: '미리보기' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /체크한 건 모두 보내기/ })).toBeDisabled();
    expect(send).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '이권성' } });
    fireEvent.click(card(0).getByRole('button', { name: '1건 보내기' }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0].sender).toBe('이권성');
  });

  it('받는 사람은 직접 적는 칸이고 명단 이름을 자동완성으로 돕는다', async () => {
    const { container } = render(<AnomalyMailPanel />);
    const input = screen.getAllByRole('combobox', { name: '받는 사람' })[1] as HTMLInputElement;   // 미확정 카드(N.pptx)
    expect(input.tagName).toBe('INPUT');
    expect(input).toHaveValue('');
    const list = container.querySelector(`datalist#${input.getAttribute('list')}`)!;
    expect([...list.querySelectorAll('option')].map(o => o.getAttribute('value'))).toEqual(['김가나', '이다라']);

    fireEvent.change(input, { target: { value: '이다라' } });             // 직접 적은 이름 → 명단에서 메일을 찾아 보여 줌
    expect(screen.getByText('b@example.com')).toBeInTheDocument();
    fireEvent.click(card(1).getByRole('button', { name: '1건 보내기' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0]).toMatchObject({ owner: '이다라', files: ['N.pptx'] });
  });

  it('명단에 없는 사람(박소민 매니저님)도 이름과 호칭을 적어 보낼 수 있다 — 주소는 서버가 Outlook 주소록에서 찾는다', async () => {
    render(<AnomalyMailPanel />);
    const input = screen.getAllByRole('combobox', { name: '받는 사람' })[1];
    fireEvent.change(input, { target: { value: '박소민' } });
    expect(input).not.toBeInvalid();
    expect(screen.getByText(/명단에 없는 사람 — 보낼 때 Outlook 주소록에서/)).toBeInTheDocument();
    expect(card(1).getByRole('button', { name: '1건 보내기' })).toBeEnabled();
    fireEvent.change(card(1).getByRole('textbox', { name: '호칭' }), { target: { value: '매니저님' } });
    fireEvent.click(card(1).getByRole('button', { name: '1건 보내기' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0]).toMatchObject({ owner: '박소민', title: '매니저님', files: ['N.pptx'] });
  });

  it('호칭을 안 적으면 빈 값으로 보내고(서버가 님을 붙임), 지난번 호칭이 기본으로 들어 있다', async () => {
    data.groups[0].title = '책임님';
    render(<AnomalyMailPanel />);
    expect(card(0).getByRole('textbox', { name: '호칭' })).toHaveValue('책임님');
    expect(card(1).getByRole('textbox', { name: '호칭' })).toHaveValue('');
    fireEvent.change(card(0).getByRole('textbox', { name: '호칭' }), { target: { value: '' } });
    fireEvent.click(card(0).getByRole('button', { name: '1건 보내기' }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0].title).toBe('');
  });

  it('실적현황 담당자가 여럿이면 추천 이름 버튼으로 한 번에 채운다', () => {
    data.groups[1].candidates = ['김가나', '이다라'];
    render(<AnomalyMailPanel />);
    fireEvent.click(card(1).getByRole('button', { name: '이다라' }));
    expect(screen.getAllByRole('combobox', { name: '받는 사람' })[1]).toHaveValue('이다라');
  });

  it('받는 사람을 비우면 그 카드는 보낼 수 없다(필수)', () => {
    render(<AnomalyMailPanel />);
    fireEvent.change(screen.getAllByRole('combobox', { name: '받는 사람' })[0], { target: { value: '' } });
    expect(card(0).getByRole('button', { name: /건 보내기/ })).toBeDisabled();
  });

  it('참조(CC)는 이름만 적고(쉼표로 여러 명) 받는 사람 본인·중복은 빼서 보낸다, 지난번 참조가 기본값이다', async () => {
    data.groups[0].cc = ['이다라'];
    render(<AnomalyMailPanel />);
    const cc = card(0).getByRole('combobox', { name: '참조' });
    expect(cc).toHaveValue('이다라');
    fireEvent.change(cc, { target: { value: '이다라, 박소민 ,이다라, 김가나' } });   // 중복·받는 사람 본인(김가나)은 뺌
    fireEvent.click(card(0).getByRole('button', { name: '1건 보내기' }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0].cc).toEqual(['이다라', '박소민']);
    expect(vi.mocked(confirmDialog).mock.calls[0][0]).toContain('참조 이다라, 박소민');
  });

  it('참조는 미리보기 요청에도 들어가고, 같은 사람의 카드를 한 통으로 합치면 참조도 합집합이 된다', async () => {
    data.groups[1].owner = { name: '김가나', mail: 'a@example.com' };
    data.groups[0].cc = ['이다라'];
    preview.mockResolvedValue({ ok: true, to: 'a@example.com', cc: [], owner: '김가나', subject: 's', html: '', text: '', count: 1 });
    render(<AnomalyMailPanel />);
    fireEvent.change(card(1).getByRole('combobox', { name: '참조' }), { target: { value: '박소민' } });
    fireEvent.click(card(0).getByRole('button', { name: '미리보기' }));
    await waitFor(() => expect(preview).toHaveBeenCalled());
    expect(preview.mock.calls[0][0].cc).toEqual(['이다라']);
    fireEvent.click(screen.getByRole('button', { name: /체크한 건 모두 보내기 \(1명\)/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0].cc).toEqual(['이다라', '박소민']);
  });

  it('파일명 옆에 파일·폴더 바로가기 버튼이 있고, 눌러도 체크박스는 토글되지 않는다', () => {
    render(<AnomalyMailPanel />);
    const row = screen.getByRole('checkbox', { name: /A1\.pptx/ }).closest('div')!;
    expect(within(row).getByRole('button', { name: '파일 바로가기' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: '폴더 바로가기' })).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: '폴더 바로가기' }));
    fireEvent.click(within(row).getByRole('button', { name: '파일 바로가기' }));
    expect(openFolder).toHaveBeenCalledWith('A1.pptx');
    expect(openFile).toHaveBeenCalledWith('A1.pptx');
    expect(screen.getByRole('checkbox', { name: /A1\.pptx/ })).toBeChecked();
  });

  it('보낼 이상이 없으면 안내 문구만 보인다', () => {
    data = { ...make(), groups: [] };
    render(<AnomalyMailPanel />);
    expect(screen.getByText(/보낼 데이터 이상.*없습니다/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /모두 보내기/ })).toBeNull();
  });
});
