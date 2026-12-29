import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Crown } from 'lucide-react';
import { gemColors, type SplendorView } from '@gamehall/game-core';
import type { CommandAck, GameActionCommand, RoomMemberView } from '@gamehall/protocol';
import { GameSheet } from './GameSurface';
import { total, useGemTransfers } from './splendor-table';
import { SplendorMarket } from './SplendorMarket';
import { SplendorBank } from './SplendorBank';
import { CardDeal, MerchantSheet, NobleSheet, type Deal } from './SplendorSheets';
import { onlineGameHeading, type OnlineGameAvailability } from './online-game-heading';
import './splendor.css';

type Sheet = { kind: 'merchant'; seat: number } | { kind: 'noble'; id?: string } | { kind: 'score' };

export function SplendorGame({ state, mySeat, active, members, onAction, availability, actionPending, actions, result, statusRef }: {
  state: SplendorView; mySeat: number; active: boolean; members: RoomMemberView[];
  availability?: OnlineGameAvailability; actionPending?: boolean;
  onAction: (action: GameActionCommand['action']) => Promise<CommandAck>;
  actions?: ReactNode; result?: string | null; statusRef?: Ref<HTMLDivElement>;
}) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [deal, setDeal] = useState<Deal | null>(null);
  const [reservedArt, setReservedArt] = useState<Record<string, number>>({});
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const myMerchant = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const [error, setError] = useState('');
  const table = useRef<HTMLDivElement>(null);
  useGemTransfers(table, state);

  const me = state.players.find(player => player.seat === mySeat)!;
  const name = (seat: number) => members.find(member => member.seat === seat)?.nickname ?? `玩家 ${seat + 1}`;
  const displayName = (seat: number) => seat === mySeat ? '你' : name(seat);
  const finished = state.phase === 'finished';
  const busy = pending || !!actionPending;
  const myTurn = state.turn === mySeat;
  const canPlay = active && myTurn && !finished && !busy;
  const canAct = canPlay && state.phase === 'action';
  const choosing = canPlay && state.phase === 'choose-noble';
  const eligible = state.nobles.filter(noble => gemColors.every(color => me.bonuses[color] >= noble.requirement[color]));
  const merchant = sheet?.kind === 'merchant' ? state.players.find(player => player.seat === sheet.seat) : null;
  const noble = sheet?.kind === 'noble' ? state.nobles.find(item => item.id === sheet.id) : undefined;
  const turn = !myTurn ? '等待 ' + name(state.turn)
    : state.phase === 'return-tokens' ? `请归还 ${total(me.tokens) - 10} 枚宝石`
      : state.phase === 'choose-noble' ? '请选择一位贵族' : '轮到你行动';
  const status = !finished && availability === undefined && !active && !busy
    ? '对局已暂停' : onlineGameHeading(finished, '商会结算', availability, busy, turn);

  // A turn can remove the initiating button, or close both the purchase and merchant dialogs.
  // Prefer a surviving trigger or the mandatory next action already focused by the bank.
  useLayoutEffect(() => {
    if (busy || !restoreFocus.current) return;
    restoreFocus.current = false;
    if (document.activeElement === document.body) myMerchant.current?.focus({ preventScroll: true });
  }, [busy, deal, sheet]);

  function close() {
    if (sending.current) return;
    setError('');
    if (deal) setDeal(null);
    else setSheet(null);
  }

  async function send(action: GameActionCommand['action']) {
    if (sending.current || !canPlay) return;
    sending.current = true;
    setPending(true);
    setError('');
    try {
      const ack = await onAction(action);
      if (!ack.ok) { setError(ack.error.message); return; }
      if (action.type === 'reserve' && action.source.kind === 'market' && deal) {
        const { cardId } = action.source;
        setReservedArt(previous => ({ ...previous, [cardId]: deal.art }));
      }
      restoreFocus.current = true;
      setDeal(null);
      setSheet(null);
    } catch {
      setError('操作未完成，请检查连接后重试。');
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return <section className="play-stage gem-board" aria-label="璀璨宝石对局">
    <div className="gem-bazaar" ref={table}>
      <SplendorMarket state={state} me={me} canAct={canAct} invited={choosing ? eligible : []}
        onDeal={setDeal} inspect={id => setSheet({ kind: 'noble', id })} />
      <div className="gem-counter">
        <div className="gem-status">
          <h2 aria-live="polite" title={status}>{status}</h2>
          {!finished && <span>{state.finalRound ? '最后一轮' : '目标 15 分'}</span>}
          {actions}
        </div>
        <div className="gem-seatlist" data-count={state.players.length}>
          {state.players.map(player => {
            const label = displayName(player.seat);
            const current = !finished && player.seat === state.turn;
            return <button type="button" key={player.seat} data-seat={player.seat} className={current ? 'gem-seattab gem-active' : 'gem-seattab'}
              ref={player.seat === mySeat ? myMerchant : undefined} aria-current={current || undefined} title={name(player.seat)} aria-haspopup="dialog"
              aria-label={`${label}，${player.score} 分，查看商会`} onClick={() => setSheet({ kind: 'merchant', seat: player.seat })}>
              <i aria-hidden="true">{Array.from(label)[0]}</i><span>{label}</span><b><Crown fill="currentColor" aria-hidden="true" />{player.score}</b>
            </button>;
          })}
        </div>
      </div>
      <SplendorBank key={state.turn + '-' + state.phase} state={state} me={me} canPlay={canPlay} busy={busy} onSend={send}
        viewHand={() => setSheet({ kind: 'merchant', seat: mySeat })} chooseNoble={() => setSheet({ kind: 'noble' })}
        viewScore={() => setSheet({ kind: 'score' })} outcome={result ?? null} statusRef={statusRef} error={!sheet && !deal ? error : ''} />
    </div>

    {merchant && <MerchantSheet player={merchant} reservedArt={reservedArt} name={name(merchant.seat)} mine={merchant.seat === mySeat}
      canAct={canAct} onDeal={setDeal} onClose={close} />}
    {deal && <CardDeal deal={deal} me={me} state={state} canAct={canAct} onClose={close} onSend={send} error={error} />}
    {sheet?.kind === 'noble' && <NobleSheet noble={noble} eligible={eligible} me={me} choosing={choosing}
      onSend={send} onClose={close} error={error} />}
    {sheet?.kind === 'score' && state.result && <GameSheet title="本局分数" className="gem-jewel-panel" onClose={close}>
      {state.result.standings.map(item => <div className="gem-result" key={item.seat}>
        <strong>{name(item.seat)}</strong><span>{item.score} 分 · {item.purchasedCards} 张发展卡</span>
        {state.result?.type === 'completed' && state.result.winners.includes(item.seat) && <b>获胜</b>}
      </div>)}
    </GameSheet>}
  </section>;
}
