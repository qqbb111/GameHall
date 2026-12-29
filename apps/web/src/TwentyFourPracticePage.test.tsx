import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { TwentyFourPracticePage } from './TwentyFourPracticePage';
import { fixturePack } from './twenty-four-fixture';
import { readTwentyFourSnapshot, writeTwentyFourDraft, writeTwentyFourProgress } from './twenty-four-store';
import * as store from './twenty-four-store';
import { captureStorageTimers, holdFirstWriteCompletion } from './idb-late-ack.test-helper';
import { newTwentyFourProgress } from './twenty-four-practice';
import { PackGenerator } from './twenty-four-pack';
import { mockGameDialogs } from './test-game-dialog';

mockGameDialogs();
const pack = fixturePack();
class PackWorkerMock {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  postMessage({ requestId }: { requestId: number }) { queueMicrotask(() => { if (!this.terminated) this.onmessage?.({ data: { requestId, pack } } as MessageEvent); }); }
  terminate() { this.terminated = true; }
}
beforeEach(() => { vi.stubGlobal('Worker', PackWorkerMock); window.sessionStorage.clear(); });
afterEach(() => { cleanup(); window.sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function start(mode: 'practice' | 'challenge' = 'practice', answer: 'cards' | 'keyboard' = 'keyboard') {
  render(<TwentyFourPracticePage onExit={vi.fn()} />);
  await screen.findByRole('button', { name: '开始练习' });
  if (mode === 'challenge') fireEvent.click(screen.getByLabelText('60 秒挑战'));
  fireEvent.click(screen.getByRole('button', { name: '开始练习' }));
  await screen.findByLabelText('24 点单人题面');
  if (answer === 'keyboard') selectKeyboard();
}

function selectKeyboard() { fireEvent.click(screen.getByRole('button', { name: '键盘输入' })); }
function availableCards() { return within(screen.getByRole('group', { name: '可用数字' })).getAllByRole('button'); }

describe('24 点单人流程', () => {
  it('等待房开局续接未完成题组，遇到已结算题组先设置新组，直达仍可查看结果', async () => {
    const existing = newTwentyFourProgress('challenge', pack);
    const savedChallenge = await writeTwentyFourProgress(existing, null, () => true);
    if (savedChallenge.kind !== 'saved') throw new Error('seed failed');
    const fromWaiting = <TwentyFourPracticePage resumeUnfinishedOnly onExit={vi.fn()} />;
    const resuming = render(fromWaiting);
    expect(await screen.findByRole('heading', { name: '第 1 / 10 题' })).toBeVisible();
    expect(screen.getByRole('button', { name: '继续' })).toBeEnabled();
    resuming.unmount();

    const complete = { ...existing, phase: 'finished' as const, finishReason: 'time' as const, remainingMs: 0 };
    const result = await writeTwentyFourProgress(complete, savedChallenge.token, () => true);
    if (result.kind !== 'saved') throw new Error('seed failed');
    const setup = render(fromWaiting);
    expect(await screen.findByRole('button', { name: '开始练习' })).toBeEnabled();
    expect(screen.queryByRole('heading', { name: '本组结算' })).not.toBeInTheDocument();
    expect(await readTwentyFourSnapshot()).toMatchObject({ kind: 'valid', token: result.token, progress: complete });
    setup.unmount();

    const reopened = render(<TwentyFourPracticePage onExit={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: '本组结算' })).toBeVisible();
    reopened.unmount();
    render(fromWaiting);
    fireEvent.click(await screen.findByRole('button', { name: '开始练习' }));
    expect(await screen.findByRole('heading', { name: '第 1 / 10 题' })).toBeVisible();
    await waitFor(async () => expect(await readTwentyFourSnapshot()).toMatchObject({ kind: 'valid', progress: { mode: 'practice', phase: 'playing' } }));
  });

  it('明确开始、继续与下一题后聚焦可操作目标，恢复通知不抢焦点', async () => {
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    const startButton = await screen.findByRole('button', { name: '开始练习' });
    startButton.focus();
    fireEvent.click(startButton);
    await screen.findByRole('group', { name: '可用数字' });
    await waitFor(() => expect(availableCards()[0]).toHaveFocus());
    selectKeyboard();
    const input = screen.getByRole('textbox', { name: '输入算式' });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: '7+' } });
    (input as HTMLInputElement).setSelectionRange(1, 1);
    fireEvent.click(screen.getByRole('button', { name: '暂停' }));
    const resumeButton = screen.getByRole('button', { name: '继续' });
    resumeButton.focus();
    fireEvent.click(resumeButton);
    expect(input).toHaveFocus();
    expect((input as HTMLInputElement).selectionStart).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: '提示一步' }));
    fireEvent.click(screen.getByRole('button', { name: '查看完整答案' }));
    fireEvent.click(screen.getByRole('button', { name: '暂停' }));
    screen.getByRole('button', { name: '继续' }).focus();
    fireEvent.click(screen.getByRole('button', { name: '继续' }));
    expect(screen.getByRole('button', { name: '下一题' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: '下一题' }));
    expect(screen.getByLabelText('输入算式')).toHaveFocus();
    screen.getAllByRole('button', { name: '返回等待房' })[0]!.focus();
    fireEvent(window, new Event('focus'));
    expect(screen.getAllByRole('button', { name: '返回等待房' })[0]).toHaveFocus();
  });
  it('题组异步生成期间用户移焦或页面隐藏后不抢焦点', async () => {
    let finish: ((value: typeof pack) => void) | undefined;
    vi.spyOn(PackGenerator.prototype, 'generate').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    const startButton = await screen.findByRole('button', { name: '开始练习' });
    startButton.focus();
    fireEvent.click(startButton);
    const exitButton = screen.getByRole('button', { name: '返回等待房' });
    exitButton.focus();
    await act(async () => { finish?.(pack); });
    expect(exitButton).toHaveFocus();
    expect(availableCards()[0]).not.toHaveFocus();
  });
  it('生成期间点击不可聚焦空白也取消自动聚焦', async () => {
    let finish: ((value: typeof pack) => void) | undefined;
    vi.spyOn(PackGenerator.prototype, 'generate').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    const startButton = await screen.findByRole('button', { name: '开始练习' });
    startButton.focus();
    fireEvent.click(startButton);
    fireEvent.pointerDown(screen.getByRole('heading', { name: '24 点 · 单人练习' }));
    await act(async () => { finish?.(pack); });
    expect(availableCards()[0]).not.toHaveFocus();
  });
  it('题组生成完成时若页面已隐藏，不聚焦输入', async () => {
    let finish: ((value: typeof pack) => void) | undefined;
    vi.spyOn(PackGenerator.prototype, 'generate').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    const startButton = await screen.findByRole('button', { name: '开始练习' });
    startButton.focus();
    fireEvent.click(startButton);
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    visible.mockReturnValue('visible');
    await act(async () => { finish?.(pack); });
    expect(availableCards()[0]).not.toHaveFocus();
  });
  it('点牌草稿和键盘草稿分别保留，刷新后可续算并撤销', async () => {
    await start('challenge', 'cards');
    expect(screen.queryByRole('textbox', { name: '输入算式' })).not.toBeInTheDocument();
    const first = availableCards()[0]!;
    const second = availableCards()[1]!;
    const sum = pack[0]!.cards[0].rank + pack[0]!.cards[1].rank;
    fireEvent.click(first);
    fireEvent.click(screen.getByRole('button', { name: '加' }));
    fireEvent.click(second);
    expect(availableCards()).toHaveLength(3);
    expect(screen.getByRole('button', { name: `合并结果 ${sum}` })).toBeInTheDocument();
    selectKeyboard();
    fireEvent.change(screen.getByRole('textbox', { name: '输入算式' }), { target: { value: '8+' } });
    fireEvent.click(screen.getByRole('button', { name: '点牌计算' }));
    expect(screen.getByRole('button', { name: `合并结果 ${sum}` })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '暂停' }));
    await waitFor(async () => expect((await readTwentyFourSnapshot()).kind).toBe('valid'));
    cleanup();
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('已暂停，点击继续后作答');
    expect(screen.getByRole('button', { name: `合并结果 ${sum}` })).toBeDisabled();
    expect(screen.getByRole('button', { name: '撤销一步' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '继续' }));
    fireEvent.click(screen.getByRole('button', { name: '撤销一步' }));
    expect(availableCards()).toHaveLength(4);
    selectKeyboard();
    expect(screen.getByRole('textbox', { name: '输入算式' })).toHaveValue('8+');
  });
  it('错答即时说明且保留草稿；提示后正确计参考，答案揭晓后由玩家手动进入下一题', async () => {
    await start();
    const input = screen.getByLabelText('输入算式');
    fireEvent.change(input, { target: { value: '1+1+1+1' } });
    fireEvent.click(screen.getByRole('button', { name: '提交答案' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/必须恰好使用题面上的四张牌各一次|结果不是 24/);
    expect(input).toHaveValue('1+1+1+1');
    fireEvent.click(screen.getByRole('button', { name: '提示一步' }));
    expect(screen.getByText('一种可行解法的步骤')).toBeInTheDocument();
    const hintDialog = screen.getByRole('dialog', { name: '一种可行解法的步骤' });
    expect(within(hintDialog).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(within(hintDialog).getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByRole('button', { name: '提示一步' }));
    expect(within(screen.getByRole('dialog')).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '再看一步' }));
    expect(within(screen.getByRole('dialog')).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }));
    const submitted = `(${pack[0]!.solution})`;
    fireEvent.change(input, { target: { value: submitted } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByText('参考解出')).toBeInTheDocument();
    expect(screen.getByText(`${submitted} = 24`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下一题' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '下一题' }));
    expect(screen.getByText('第 2 / 10 题')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '提示一步' }));
    fireEvent.click(screen.getByRole('button', { name: '查看完整答案' }));
    expect(screen.getByText('已查看答案')).toBeInTheDocument();
    expect(screen.getByText(`${pack[1]!.solution} = 24`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '题组设置' }));
    expect(screen.getByText('独立解出 0')).toBeInTheDocument();
  });
  it('十题逐题揭晓后结算，可再生成一组', async () => {
    await start();
    for (let index = 0; index < 10; index++) {
      fireEvent.click(screen.getByRole('button', { name: '提示一步' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '查看完整答案' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: '查看完整答案' }));
      fireEvent.click(await screen.findByRole('button', { name: index === 9 ? '查看本组结果' : '下一题' }));
    }
    expect(screen.getByText('10 题完成')).toBeInTheDocument();
    expect(document.activeElement).not.toBe(screen.queryByLabelText('输入算式'));
    expect(screen.getByText(/查看答案 10 题/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '再来一组' }));
    await screen.findByText('第 1 / 10 题');
  });
  it('暂停与隐藏停止挑战计时，恢复后按单调时钟到期并禁用提交', async () => {
    await start('challenge');
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    expect(document.visibilityState).toBe('hidden');
    fireEvent(document, new Event('visibilitychange'));
    expect(screen.getByText('已暂停，点击继续后作答')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交答案' })).toBeDisabled();
    visible.mockReturnValue('visible');
    fireEvent.click(screen.getByRole('button', { name: '继续' }));
    now.mockReturnValue(61_001);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '提示一步' })); });
    expect(screen.getByText('时间到，本组结束')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '提交答案' })).not.toBeInTheDocument();
  });
  it('两个只读恢复页中关闭已暂停的一个，不改共享 token，也不挡另一页继续', async () => {
    const initial = newTwentyFourProgress('challenge', pack);
    const saved = await writeTwentyFourProgress({ ...initial, remainingMs: 16_500 }, null, () => true);
    if (saved.kind !== 'saved') throw new Error('seed failed');
    const write = vi.spyOn(store, 'writeTwentyFourProgress');
    const first = render(<TwentyFourPracticePage onExit={vi.fn()} />);
    const second = render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await waitFor(() => expect(within(second.container).getByText('已暂停，点击继续后作答')).toBeInTheDocument());
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    fireEvent(window, new Event('pagehide'));
    first.unmount();
    expect(write).not.toHaveBeenCalled();
    expect(store.readTwentyFourDraft()).toBeNull();
    expect((await readTwentyFourSnapshot()).token).toBe(saved.token);
    visible.mockReturnValue('visible');
    fireEvent.focus(window);
    expect(within(second.container).getByRole('button', { name: '继续' })).toBeEnabled();
    expect(within(second.container).queryByText('另一窗口的 24 点进度已改变')).not.toBeInTheDocument();
  });
  it('已暂停挑战遇到外窗更新会存本标签分支，刷新后仍可比较旧草稿与剩余时间', async () => {
    const local = { ...newTwentyFourProgress('challenge', pack), draft: '(13-10)*', remainingMs: 49_500 };
    const base = await writeTwentyFourProgress(local, null, () => true);
    if (base.kind !== 'saved') throw new Error('seed failed');
    const view = render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('已暂停，点击继续后作答');
    expect(store.readTwentyFourDraft()).toBeNull();
    const foreign = { ...local, draft: '(13-10)*7', hints: 1, remainingMs: 48_800 };
    const saved = await writeTwentyFourProgress(foreign, base.token, () => true);
    if (saved.kind !== 'saved') throw new Error('foreign save failed');
    const write = vi.spyOn(store, 'writeTwentyFourProgress');
    fireEvent.focus(window);
    await screen.findByText('另一窗口的 24 点进度已改变');
    expect(store.readTwentyFourDraft()).toMatchObject({ progress: local, baseToken: base.token });
    expect(write).not.toHaveBeenCalled();
    view.unmount();
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('另一窗口的 24 点进度已改变');
    expect(screen.getByRole('region', { name: '当前标签预览' })).toHaveTextContent('(13-10)*');
    expect(screen.getByRole('region', { name: '当前标签预览' })).toHaveTextContent('49.5 秒');
    expect(screen.getByRole('region', { name: '共享存档预览' })).toHaveTextContent('(13-10)*7');
    expect(screen.getByRole('region', { name: '共享存档预览' })).toHaveTextContent('48.8 秒');
    expect((await readTwentyFourSnapshot()).token).toBe(saved.token);
    expect(write).not.toHaveBeenCalled();
  });
  it('已结算结果遇到外窗更新会保留本标签统计，刷新和离开均不写共享存档', async () => {
    const initial = newTwentyFourProgress('challenge', pack);
    const local = { ...initial, phase: 'finished' as const, finishReason: 'time' as const, remainingMs: 0,
      index: 1, answers: [{ kind: 'revealed' as const, expression: null, hints: 0 }] };
    const base = await writeTwentyFourProgress(local, null, () => true);
    if (base.kind !== 'saved') throw new Error('seed failed');
    const view = render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('时间到，本组结束');
    const foreign = { ...initial, phase: 'finished' as const, finishReason: 'time' as const, remainingMs: 0 };
    const saved = await writeTwentyFourProgress(foreign, base.token, () => true);
    if (saved.kind !== 'saved') throw new Error('foreign save failed');
    const write = vi.spyOn(store, 'writeTwentyFourProgress');
    fireEvent.focus(window);
    await screen.findByText('另一窗口的 24 点进度已改变');
    expect(store.readTwentyFourDraft()).toMatchObject({ progress: local, baseToken: base.token });
    view.unmount();
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('另一窗口的 24 点进度已改变');
    expect(screen.getByRole('region', { name: '当前标签预览' })).toHaveTextContent('1/10 题');
    expect(screen.getByRole('region', { name: '共享存档预览' })).toHaveTextContent('0/10 题');
    fireEvent(window, new Event('pagehide'));
    expect((await readTwentyFourSnapshot()).token).toBe(saved.token);
    expect(write).not.toHaveBeenCalled();
  });
  it('未开始和已结算页面隐藏、离开、卸载不生成新存档', async () => {
    const write = vi.spyOn(store, 'writeTwentyFourProgress');
    const empty = render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await within(empty.container).findByRole('button', { name: '开始练习' });
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    fireEvent(window, new Event('pagehide'));
    empty.unmount();
    expect(write).not.toHaveBeenCalled();
    expect(store.readTwentyFourDraft()).toBeNull();
    visible.mockReturnValue('visible');
    const initial = newTwentyFourProgress('practice', pack);
    const done = { ...initial, answers: pack.map((hand) => ({ kind: 'independent' as const, expression: hand.solution, hints: 0 })),
      index: 10, phase: 'finished' as const, finishReason: 'complete' as const };
    const saved = await writeTwentyFourProgress(done, null, () => true);
    if (saved.kind !== 'saved') throw new Error('seed failed');
    write.mockClear();
    const finished = render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await within(finished.container).findByText('10 题完成');
    visible.mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    fireEvent(window, new Event('pagehide'));
    finished.unmount();
    expect(write).not.toHaveBeenCalled();
    expect(store.readTwentyFourDraft()).toBeNull();
    expect((await readTwentyFourSnapshot()).token).toBe(saved.token);
  });
  it('运行中的挑战隐藏时只做一次准确 checkpoint，随后的 pagehide 不重写终局', async () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    await start('challenge');
    await waitFor(async () => expect((await readTwentyFourSnapshot()).kind).toBe('valid'));
    fireEvent.change(screen.getByLabelText('输入算式'), { target: { value: '8+' } });
    clock = 12_000;
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(async () => {
      const latest = await readTwentyFourSnapshot();
      expect(latest.kind === 'valid' && latest.progress.remainingMs).toBe(48_000);
      expect(latest.kind === 'valid' && latest.progress.draft).toBe('8+');
    });
    const saved = await readTwentyFourSnapshot();
    fireEvent(window, new Event('pagehide'));
    expect((await readTwentyFourSnapshot()).token).toBe(saved.token);
    visible.mockReturnValue('visible');
  });
  it('挑战在隐藏瞬间到期只写一次终局，pagehide 与卸载不再续写', async () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const view = render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByRole('button', { name: '开始练习' });
    fireEvent.click(screen.getByLabelText('60 秒挑战'));
    fireEvent.click(screen.getByRole('button', { name: '开始练习' }));
    await screen.findByLabelText('24 点单人题面');
    await waitFor(async () => expect((await readTwentyFourSnapshot()).kind).toBe('valid'));
    clock = 61_000;
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByText('时间到，本组结束');
    await waitFor(async () => {
      const current = await readTwentyFourSnapshot();
      expect(current.kind === 'valid' && current.progress.phase).toBe('finished');
    });
    const terminal = await readTwentyFourSnapshot();
    expect(terminal.kind === 'valid' && terminal.progress.phase).toBe('finished');
    fireEvent(window, new Event('pagehide'));
    view.unmount();
    expect((await readTwentyFourSnapshot()).token).toBe(terminal.token);
    expect(store.readTwentyFourDraft()).toBeNull();
    visible.mockReturnValue('visible');
  });
  it('有草稿重开需确认；Esc 与背景取消，继续原题', async () => {
    await start();
    fireEvent.change(screen.getByLabelText('输入算式'), { target: { value: '8+' } });
    fireEvent.click(screen.getByRole('button', { name: '题组设置' }));
    fireEvent.click(screen.getByRole('button', { name: '重新开始' }));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText('输入算式')).toHaveValue('8+');
    fireEvent.click(screen.getByRole('button', { name: '题组设置' }));
    fireEvent.click(screen.getByRole('button', { name: '重新开始' }));
    fireEvent.mouseDown(screen.getByRole('alertdialog').parentElement!);
    fireEvent.click(screen.getByRole('alertdialog').parentElement!);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
  it('刷新恢复完整题组与草稿，挑战默认暂停', async () => {
    const first = render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByRole('button', { name: '开始练习' });
    fireEvent.click(screen.getByLabelText('60 秒挑战'));
    fireEvent.click(screen.getByRole('button', { name: '开始练习' }));
    await screen.findByLabelText('24 点单人题面');
    selectKeyboard();
    fireEvent.change(screen.getByLabelText('输入算式'), { target: { value: '8+' } });
    first.unmount();
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('已暂停，点击继续后作答')).toBeInTheDocument());
    expect(screen.getByLabelText('输入算式')).toHaveValue('8+');
    expect(screen.getByRole('button', { name: '提交答案' })).toBeDisabled();
  });
  it('另一窗口写入后暂停当前题组，玩家明确选择共享进度', async () => {
    await start();
    fireEvent.change(screen.getByLabelText('输入算式'), { target: { value: '7+(3*' } });
    await waitFor(async () => {
      const saved = await readTwentyFourSnapshot();
      expect(saved.kind === 'valid' && saved.progress.draft).toBe('7+(3*');
    });
    const prior = await readTwentyFourSnapshot();
    if (prior.kind !== 'valid') throw new Error('missing saved progress');
    const elsewhere = { ...prior.progress, draft: '7+(3*6' };
    expect((await writeTwentyFourProgress(elsewhere, prior.token, () => true)).kind).toBe('saved');
    fireEvent(window, new Event('focus'));
    const conflict = await screen.findByText('另一窗口的 24 点进度已改变');
    const currentPreview = screen.getByRole('region', { name: '当前标签预览' });
    const sharedPreview = screen.getByRole('region', { name: '共享存档预览' });
    expect(currentPreview).toHaveTextContent('7+(3*');
    expect(sharedPreview).toHaveTextContent('7+(3*6');
    expect(currentPreview).toHaveTextContent('第 1 题');
    expect(sharedPreview).toHaveTextContent('第 1 题');
    expect(currentPreview).not.toHaveTextContent(pack[9]!.solution);
    expect(sharedPreview.querySelectorAll('button,input')).toHaveLength(0);
    expect(conflict.closest('.solo-conflict')).toHaveTextContent('选择前不会覆盖另一窗口');
    expect(screen.getByRole('button', { name: '提交答案' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '接着共享进度' }));
    await waitFor(() => expect(screen.getByLabelText('输入算式')).toHaveValue('7+(3*6'));
    expect(screen.getByText('已暂停，点击继续后作答')).toBeInTheDocument();
  });
  it('冲突预览区分挑战阶段、提示与剩余时间，不展示未来解法', async () => {
    const initial = newTwentyFourProgress('challenge', pack);
    const shared = { ...initial, phase: 'answered' as const, answers: [{ kind: 'revealed' as const, expression: null, hints: 2 }], remainingMs: 12_300 };
    const saved = await writeTwentyFourProgress(shared, null, () => true);
    if (saved.kind !== 'saved') throw new Error('seed failed');
    writeTwentyFourDraft({ progress: { ...initial, draft: '7+', hints: 2, remainingMs: 24_500 }, baseToken: null });
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('另一窗口的 24 点进度已改变');
    const localPreview = screen.getByRole('region', { name: '当前标签预览' });
    const sharedPreview = screen.getByRole('region', { name: '共享存档预览' });
    expect(localPreview).toHaveTextContent('作答中');
    expect(localPreview).toHaveTextContent('已看 2/3 步');
    expect(localPreview).toHaveTextContent('24.5 秒');
    expect(sharedPreview).toHaveTextContent('已作答，待下一题');
    expect(sharedPreview).toHaveTextContent('12.3 秒');
    expect(sharedPreview).not.toHaveTextContent(pack[9]!.solution);
    expect(sharedPreview.querySelectorAll('button,input')).toHaveLength(0);
  });
  it('冲突期间只读追踪共享新版；选择时若再次变化，先展示新版而不丢本标签草稿', async () => {
    const initial = newTwentyFourProgress('practice', pack);
    const first = await writeTwentyFourProgress({ ...initial, draft: '2*(9-' }, null, () => true);
    if (first.kind !== 'saved') throw new Error('seed failed');
    const local = { ...initial, draft: '7+(3*' };
    const pendingToken = 'idb:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    writeTwentyFourDraft({ progress: local, baseToken: null, pendingToken });
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('另一窗口的 24 点进度已改变');
    const sharedPreview = screen.getByRole('region', { name: '共享存档预览' });
    const second = await writeTwentyFourProgress({ ...initial, draft: '2*(9-4)+' }, first.token, () => true);
    if (second.kind !== 'saved') throw new Error('second save failed');
    fireEvent.focus(window);
    await waitFor(() => expect(sharedPreview).toHaveTextContent('2*(9-4)+'));
    expect(screen.getByRole('region', { name: '当前标签预览' })).toHaveTextContent('7+(3*');
    expect(store.readTwentyFourDraft()?.progress.draft).toBe('7+(3*');
    expect(store.readTwentyFourDraft()?.pendingToken).toBe(pendingToken);

    const third = await writeTwentyFourProgress({ ...initial, draft: '2*(9-4)+6' }, second.token, () => true);
    if (third.kind !== 'saved') throw new Error('third save failed');
    fireEvent.click(screen.getByRole('button', { name: '接着共享进度' }));
    await waitFor(() => expect(sharedPreview).toHaveTextContent('2*(9-4)+6'));
    expect(screen.getByText('共享进度又有更新，请按新预览选择。')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '当前标签预览' })).toHaveTextContent('7+(3*');
    expect(store.readTwentyFourDraft()?.progress.draft).toBe('7+(3*');
    expect(store.readTwentyFourDraft()?.pendingToken).toBe(pendingToken);
    expect((await readTwentyFourSnapshot()).token).toBe(third.token);
    fireEvent.click(screen.getByRole('button', { name: '接着共享进度' }));
    await waitFor(() => expect(screen.getByLabelText('输入算式')).toHaveValue('2*(9-4)+6'));
    expect(screen.queryByText('另一窗口的 24 点进度已改变')).not.toBeInTheDocument();
    expect(store.readTwentyFourDraft()).toBeNull();
  });
  it('冲突的较慢旧读取不能覆盖较新的共享预览', async () => {
    const initial = newTwentyFourProgress('practice', pack);
    const first = await writeTwentyFourProgress(initial, null, () => true);
    if (first.kind !== 'saved') throw new Error('seed failed');
    writeTwentyFourDraft({ progress: { ...initial, draft: '本标签' }, baseToken: null });
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('另一窗口的 24 点进度已改变');
    const newer = { ...initial, draft: '共享新版' };
    const second = await writeTwentyFourProgress(newer, first.token, () => true);
    if (second.kind !== 'saved') throw new Error('second save failed');
    let resolveOld: ((snapshot: store.Snapshot) => void) | undefined;
    vi.spyOn(store, 'readTwentyFourSnapshot')
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce({ kind: 'valid', progress: newer, token: second.token });
    fireEvent.focus(window);
    fireEvent.focus(window);
    await waitFor(() => expect(screen.getByRole('region', { name: '共享存档预览' })).toHaveTextContent('共享新版'));
    await act(async () => { resolveOld?.({ kind: 'valid', progress: initial, token: first.token }); });
    expect(screen.getByRole('region', { name: '共享存档预览' })).toHaveTextContent('共享新版');
    expect(screen.getByRole('region', { name: '当前标签预览' })).toHaveTextContent('本标签');
  });
  it('选择时发现未见新版后，先前的后台读取不能把预览倒退', async () => {
    const initial = newTwentyFourProgress('practice', pack);
    const first = await writeTwentyFourProgress(initial, null, () => true);
    if (first.kind !== 'saved') throw new Error('seed failed');
    writeTwentyFourDraft({ progress: { ...initial, draft: 'local' }, baseToken: null });
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('另一窗口的 24 点进度已改变');
    const newer = { ...initial, draft: 'newer' };
    const second = await writeTwentyFourProgress(newer, first.token, () => true);
    if (second.kind !== 'saved') throw new Error('second save failed');
    let finishOld: ((snapshot: store.Snapshot) => void) | undefined;
    const read = vi.spyOn(store, 'readTwentyFourSnapshot')
      .mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
      .mockResolvedValueOnce({ kind: 'valid', progress: newer, token: second.token });
    fireEvent.focus(window);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: '接着共享进度' }));
    await waitFor(() => expect(screen.getByRole('region', { name: '共享存档预览' })).toHaveTextContent('newer'));
    await act(async () => { finishOld?.({ kind: 'valid', progress: initial, token: first.token }); });
    expect(screen.getByRole('region', { name: '共享存档预览' })).toHaveTextContent('newer');
    expect(screen.getByRole('region', { name: '当前标签预览' })).toHaveTextContent('local');
  });
  it('共享读取失败或记录消失时保留本标签进度，退出后迟到选择不会清草稿', async () => {
    const initial = newTwentyFourProgress('practice', pack);
    const first = await writeTwentyFourProgress(initial, null, () => true);
    if (first.kind !== 'saved') throw new Error('seed failed');
    writeTwentyFourDraft({ progress: { ...initial, draft: 'local' }, baseToken: null });
    const onExit = vi.fn();
    const view = render(<TwentyFourPracticePage onExit={onExit} />);
    await screen.findByText('另一窗口的 24 点进度已改变');
    const read = vi.spyOn(store, 'readTwentyFourSnapshot').mockResolvedValueOnce({ kind: 'unavailable', token: null })
      .mockResolvedValueOnce({ kind: 'empty', token: null });
    fireEvent.click(screen.getByRole('button', { name: '接着共享进度' }));
    expect(await screen.findByText('共享进度暂不可读取，请稍后重试。')).toBeInTheDocument();
    expect(store.readTwentyFourDraft()?.progress.draft).toBe('local');
    fireEvent.click(screen.getByRole('button', { name: '接着共享进度' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '接着共享进度' })).not.toBeInTheDocument());
    expect(screen.getByText('共享：暂无记录')).toBeInTheDocument();
    expect(store.readTwentyFourDraft()?.progress.draft).toBe('local');
    read.mockRestore();
    const second = await writeTwentyFourProgress({ ...initial, draft: 'new' }, first.token, () => true);
    if (second.kind !== 'saved') throw new Error('second save failed');
    fireEvent.focus(window);
    await waitFor(() => expect(screen.getByRole('button', { name: '接着共享进度' })).toBeInTheDocument());
    let finish: ((snapshot: store.Snapshot) => void) | undefined;
    vi.spyOn(store, 'readTwentyFourSnapshot').mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: '接着共享进度' }));
    fireEvent.click(screen.getAllByRole('button', { name: '返回等待房' })[0]!);
    view.unmount();
    await act(async () => { finish?.({ kind: 'valid', progress: { ...initial, draft: 'new' }, token: second.token }); });
    expect(onExit).toHaveBeenCalledOnce();
    expect(store.readTwentyFourDraft()?.progress.draft).toBe('local');
  });
  it('连续两次选择共享进度时，较早的迟到读取不能覆盖较新选择', async () => {
    const initial = newTwentyFourProgress('practice', pack);
    const shared = { ...initial, draft: '共享草稿' };
    const saved = await writeTwentyFourProgress(shared, null, () => true);
    if (saved.kind !== 'saved') throw new Error('seed failed');
    writeTwentyFourDraft({ progress: { ...initial, draft: '本标签草稿' }, baseToken: null });
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('另一窗口的 24 点进度已改变');
    let finishOld: ((snapshot: store.Snapshot) => void) | undefined;
    const read = vi.spyOn(store, 'readTwentyFourSnapshot')
      .mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
      .mockResolvedValueOnce({ kind: 'valid', progress: shared, token: saved.token });
    fireEvent.click(screen.getByRole('button', { name: '接着共享进度' }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: '接着共享进度' }));
    await waitFor(() => expect(screen.getByLabelText('输入算式')).toHaveValue('共享草稿'));
    await act(async () => { finishOld?.({ kind: 'valid', progress: initial, token: saved.token }); });
    expect(screen.getByLabelText('输入算式')).toHaveValue('共享草稿');
    expect(screen.queryByText('另一窗口的 24 点进度已改变')).not.toBeInTheDocument();
  });
  it('同内容草稿即使带旧 token 也使用共享最新 token，继续编辑正常保存', async () => {
    const same = newTwentyFourProgress('practice', pack);
    const first = await writeTwentyFourProgress(same, null, () => true);
    if (first.kind !== 'saved') throw new Error('first save failed');
    const latest = await writeTwentyFourProgress(same, first.token, () => true);
    if (latest.kind !== 'saved') throw new Error('second save failed');
    writeTwentyFourDraft({ progress: same, baseToken: first.token });
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('已暂停，点击继续后作答');
    expect(screen.queryByText('另一窗口的 24 点进度已改变')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '继续' }));
    selectKeyboard();
    fireEvent.change(screen.getByLabelText('输入算式'), { target: { value: '1+' } });
    await waitFor(async () => {
      const saved = await readTwentyFourSnapshot();
      expect(saved.kind === 'valid' && saved.progress.draft).toBe('1+');
    });
    expect(screen.queryByText('另一窗口的 24 点进度已改变')).not.toBeInTheDocument();
  });
  it('StrictMode effect 重放后仍可连续保存两次草稿', async () => {
    const initial = newTwentyFourProgress('practice', pack);
    const saved = await writeTwentyFourProgress(initial, null, () => true);
    expect(saved.kind).toBe('saved');
    render(<StrictMode><TwentyFourPracticePage onExit={vi.fn()} /></StrictMode>);
    await screen.findByText('已暂停，点击继续后作答');
    fireEvent.click(screen.getByRole('button', { name: '继续' }));
    selectKeyboard();
    const input = screen.getByLabelText('输入算式');
    for (const draft of ['1+', '1+2']) {
      fireEvent.change(input, { target: { value: draft } });
      await waitFor(async () => {
        const latest = await readTwentyFourSnapshot();
        expect(latest.kind === 'valid' && latest.progress.draft).toBe(draft);
      });
    }
    expect(screen.queryByText('另一窗口的 24 点进度已改变')).not.toBeInTheDocument();
  });
  it('丢失写入回执且暂时读不到共享库时保留 pending 草稿，之后认出本页 UUID 并继续 CAS', async () => {
    const initial = newTwentyFourProgress('practice', pack);
    const base = await writeTwentyFourProgress(initial, null, () => true);
    if (base.kind !== 'saved') throw new Error('seed failed');
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('已暂停，点击继续后作答');
    fireEvent.click(screen.getByRole('button', { name: '继续' }));
    selectKeyboard();
    await screen.findByText('进度已保存');
    const own = 'idb:11111111-1111-4111-8111-111111111111';
    const next = 'idb:22222222-2222-4222-8222-222222222222';
    const write = vi.spyOn(store, 'writeTwentyFourProgress')
      .mockImplementationOnce(async (_progress, _expected, _current, onAttempt) => { onAttempt?.(own); return { kind: 'uncertain', token: own }; })
      .mockResolvedValueOnce({ kind: 'saved', token: next });
    const read = vi.spyOn(store, 'readTwentyFourSnapshot')
      .mockResolvedValueOnce({ kind: 'unavailable', token: null })
      .mockResolvedValueOnce({ kind: 'valid', progress: initial, token: own });
    const input = screen.getByLabelText('输入算式');
    fireEvent.change(input, { target: { value: '1+' } });
    await waitFor(() => expect(store.readTwentyFourDraft()?.pendingToken).toBe(own));
    fireEvent.change(input, { target: { value: '1+2' } });
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    expect(write).toHaveBeenCalledTimes(1);
    expect(store.readTwentyFourDraft()?.progress.draft).toBe('1+2');
    fireEvent.change(input, { target: { value: '1+2+' } });
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(write.mock.calls[1]?.[1]).toBe(own);
    expect(screen.queryByText('另一窗口的 24 点进度已改变')).not.toBeInTheDocument();
  });
  it('刷新后 pending 草稿遇到本页 UUID 可继续；遇到外窗 UUID 仍提示冲突', async () => {
    const initial = newTwentyFourProgress('practice', pack);
    const own = 'idb:33333333-3333-4333-8333-333333333333';
    const foreign = 'idb:44444444-4444-4444-8444-444444444444';
    writeTwentyFourDraft({ progress: { ...initial, draft: '8+' }, baseToken: null, pendingToken: own });
    const read = vi.spyOn(store, 'readTwentyFourSnapshot').mockResolvedValueOnce({ kind: 'valid', progress: initial, token: own });
    const first = render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('已暂停，点击继续后作答');
    expect(store.readTwentyFourDraft()).toMatchObject({ baseToken: own, progress: { draft: '8+' } });
    expect(screen.queryByText('另一窗口的 24 点进度已改变')).not.toBeInTheDocument();
    first.unmount();
    writeTwentyFourDraft({ progress: { ...initial, draft: '8+' }, baseToken: null, pendingToken: own });
    read.mockResolvedValueOnce({ kind: 'valid', progress: initial, token: foreign });
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('另一窗口的 24 点进度已改变');
    expect(store.readTwentyFourDraft()?.pendingToken).toBe(own);
    expect(screen.getByRole('button', { name: '继续' })).toBeDisabled();
  });
  it('写入已提交但 ACK 尚未返回时卸载，刷新仍凭写前记录的 UUID 恢复而不自冲突', async () => {
    const initial = newTwentyFourProgress('practice', pack);
    const base = await writeTwentyFourProgress(initial, null, () => true);
    if (base.kind !== 'saved') throw new Error('seed failed');
    const first = render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('已暂停，点击继续后作答');
    const actualWrite = store.writeTwentyFourProgress;
    const writes: Array<ReturnType<typeof writeTwentyFourProgress>> = [];
    vi.spyOn(store, 'writeTwentyFourProgress').mockImplementation((...args) => {
      const write = actualWrite(...args);
      writes.push(write);
      return write;
    });
    const held = holdFirstWriteCompletion();
    const timers = captureStorageTimers();
    fireEvent.click(screen.getByRole('button', { name: '继续' }));
    selectKeyboard();
    fireEvent.change(screen.getByLabelText('输入算式'), { target: { value: '8+' } });
    await vi.waitFor(() => expect(held()).toBe(true));
    let committed = await readTwentyFourSnapshot();
    await vi.waitFor(async () => { committed = await readTwentyFourSnapshot(); expect(committed.token).not.toBe(base.token); });
    expect(store.readTwentyFourDraft()?.pendingToken).toBe(committed.token);
    first.unmount();
    render(<TwentyFourPracticePage onExit={vi.fn()} />);
    await screen.findByText('已暂停，点击继续后作答');
    expect(screen.getByLabelText('输入算式')).toHaveValue('8+');
    expect(screen.queryByText('另一窗口的 24 点进度已改变')).not.toBeInTheDocument();
    expect(writes).toHaveLength(1);
    await act(async () => { timers[1]!(); expect(await writes[0]).toMatchObject({ kind: 'saved', token: committed.token }); });
    expect(store.readTwentyFourDraft()).toMatchObject({ baseToken: committed.token, progress: { draft: '8+' } });
  });
});
