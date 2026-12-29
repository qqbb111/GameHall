import type { GameActionCommand } from '@gamehall/protocol';
import { useState } from 'react';
import { Crown, Minus, Plus } from 'lucide-react';
import {
  canAffordSplendorCard, gemColors, legalSplendorPayment, tokenColors,
  type GemColor, type SplendorNoble, type SplendorPlayerView, type SplendorView, type SplendorCardSource,
} from '@gamehall/game-core';
import { GameAction, GameSheet } from './GameSurface';
import { describeCost, emptyTokens, gemNames, total } from './splendor-table';
import { CardArt, CardOffer, GemMark, NobleCrest } from './GemMark';

export type Deal = { source: SplendorCardSource; art: number };
type Transaction = { onSend: (action: GameActionCommand['action']) => void; onClose: () => void; error: string };

export function CardDeal({ deal, me, state, canAct, onClose, onSend, error }: Transaction & {
  deal: Deal; me: SplendorPlayerView; state: SplendorView; canAct: boolean;
}) {
  const { source, art } = deal;
  const card = source.kind === 'deck' ? null
    : (source.kind === 'reserved' ? me.reserved : state.market[source.tier])?.find(item => item.id === source.cardId);
  const price = (color: GemColor) => Math.max(0, (card?.cost[color] ?? 0) - me.bonuses[color]);
  const maximum = (color: GemColor) => Math.min(me.tokens[color], price(color));
  const [colored, setColored] = useState(() => {
    const values = emptyTokens();
    for (const color of gemColors) values[color] = maximum(color);
    return values;
  });
  const required = gemColors.reduce((sum, color) => sum + price(color), 0);
  const payment = { ...colored, gold: required - total(colored) };
  const held = source.kind === 'reserved';
  const blind = source.kind === 'deck';
  const full = me.reservedCount >= 3;
  const title = blind ? `保留第 ${source.tier} 阶顶牌` : card ? gemNames[card.bonus] + ['', '矿场', '工坊', '宫殿'][card.tier] : '卡牌详情';
  const receivesGold = state.supply.gold > 0;
  return <GameSheet className={card ? 'gem-jewel-panel gem-deal' : 'gem-jewel-panel'} title={title} initialFocus=".game-cap button" onClose={onClose} footer={<>
    {!held && <GameAction className={blind ? 'game-solid' : ''} disabled={!canAct || full || (!blind && !card)}
      aria-label={blind ? '确认盲抽保留' : receivesGold ? '确认保留，获得 1 黄金' : '确认保留'}
      onClick={() => onSend({ type: 'reserve', source })}>
      {blind ? '盲抽保留' : '保留'}{receivesGold && ' · 黄金 +1'}
    </GameAction>}
    {card && !blind && <GameAction className="game-solid" disabled={!canAct || !legalSplendorPayment(me, card, payment)}
      onClick={() => onSend({ type: 'purchase', source, payment })}>确认购买</GameAction>}
  </>}>
    {blind ? <p>保留后，仅你能看到这张牌。已保留 {me.reservedCount} / 3 张。</p> : !card ?
      <p role="status">这张发展卡已经不在原来的位置。</p> : <>
        <div className="gem-transaction">
          <div className="gem-larger"><CardArt card={card} art={art} /></div>
          <div>
            <h3>{card.points} 声望分</h3>
            <p>{gemNames[card.bonus]}永久折扣 +1</p>
            <small>{held ? '来自保留牌' : `第 ${card.tier} 阶市场`} · {card.id}</small>
          </div>
        </div>
        <div className="gem-bill">
          <div className="gem-invoice"><span>宝石</span><span>费用</span><span>折扣</span><span>持有</span><span>支付</span></div>
          {gemColors.filter(color => card.cost[color]).map(color => <div className="gem-invoice" key={color}>
            <span title={gemNames[color]}><GemMark color={color} /><span className="sr-only">{gemNames[color]}</span></span>
            <b>{card.cost[color]}</b><b>{me.bonuses[color]}</b><b>{me.tokens[color]}</b>
            <div className="gem-stepper">
              <button type="button" aria-label={'少用一枚' + gemNames[color]} disabled={!canAct || !colored[color]}
                onClick={() => setColored({ ...colored, [color]: colored[color] - 1 })}><Minus /></button>
              <output aria-label={'支付' + gemNames[color]}>{colored[color]}</output>
              <button type="button" aria-label={'多用一枚' + gemNames[color]} disabled={!canAct || colored[color] >= maximum(color)}
                onClick={() => setColored({ ...colored, [color]: colored[color] + 1 })}><Plus /></button>
            </div>
          </div>)}
        </div>
        <div className="gem-pay-summary"><span>折后 {required} 枚</span>
          <span><GemMark color="gold" /> 黄金 {payment.gold} / {me.tokens.gold}</span>
        </div>
        {payment.gold > me.tokens.gold && <p role="status" className="gem-warn">
          {canAffordSplendorCard(me, card) ? '黄金不足，请增加普通宝石支付。' : `还差 ${payment.gold - me.tokens.gold} 枚宝石，可稍后购买。`}
        </p>}
      </>}
    {!held && !receivesGold && <p>黄金已取完，保留时无法获得黄金。</p>}
    {!held && full && <p className="gem-warn">保留牌已满</p>}
    {error && <p className="gem-warn" role="alert">{error}</p>}
  </GameSheet>;
}

export function MerchantSheet({ player, name, mine, reservedArt, canAct, onDeal, onClose }: {
  player: SplendorPlayerView; name: string; mine: boolean; reservedArt: Record<string, number>;
  canAct: boolean; onDeal: (deal: Deal) => void; onClose: () => void;
}) {
  const reserved = mine ? player.reserved : undefined;
  return <GameSheet className="gem-jewel-panel" title={mine ? '你的商会' : name + '的商会'} onClose={onClose}>
    <div className="gem-resume">
      <span><Crown size={18} aria-hidden="true" />{player.score} 分</span>
      <span>发展卡 {player.purchased.length}</span><span>贵族 {player.nobles.length}</span>
    </div>
    <div className="gem-profile" aria-label="商会资产">
      <div className="gem-assets"><span>{total(player.tokens)}/10</span><span>持有</span><span>折扣</span></div>
      {tokenColors.map(color => <section key={color} className="gem-assets" aria-label={gemNames[color] + '持有数量'}>
        <span title={gemNames[color]}><GemMark color={color} /></span>
        <b>{player.tokens[color]}</b><b>{color === 'gold' ? '—' : player.bonuses[color]}</b>
      </section>)}
    </div>
    <h3>保留牌 {player.reservedCount} / 3</h3>
    {reserved?.length ? <div className="gem-private-cards">{reserved.map(card => {
      const art = reservedArt[card.id] ?? Number(card.id.split('-')[1]) % 4;
      return <CardOffer key={card.id} card={card} art={art} affordable={canAct && canAffordSplendorCard(player, card)}
        onOpen={() => onDeal({ source: { kind: 'reserved', cardId: card.id }, art })} />;
    })}</div> : <p>{player.reservedCount ? '仅该玩家可见' : '暂无保留牌'}</p>}
    {(player.purchased.length > 0 || player.nobles.length > 0) && <details className="gem-collection">
      <summary>已购发展卡与贵族</summary>
      {player.purchased.map(card => <div key={card.id}><span>{card.id}</span><span>{gemNames[card.bonus]} +1</span><span>{card.points} 分</span></div>)}
      {player.nobles.map(noble => <div key={noble.id}><span>{noble.id}</span><span>贵族</span><span>{noble.points} 分</span></div>)}
    </details>}
  </GameSheet>;
}

export function NobleSheet({ noble, eligible, me, choosing, onSend, onClose, error }: Transaction & {
  noble: SplendorNoble | undefined; eligible: SplendorNoble[]; me: SplendorPlayerView; choosing: boolean;
}) {
  return <GameSheet title={noble ? '贵族来访' : '选择一位贵族'} className="gem-jewel-panel" onClose={onClose}
    footer={noble && choosing && eligible.includes(noble) &&
      <GameAction className="game-solid" onClick={() => onSend({ type: 'chooseNoble', nobleId: noble.id })}>选择这位贵族</GameAction>}>
    {noble ? <>
      <p>满足以下永久折扣要求，可获得 {noble.points} 声望分。</p>
      {gemColors.filter(color => noble.requirement[color]).map(color => <div key={color} className="gem-needed">
        <GemMark color={color} /><span>{gemNames[color]}</span><b>{me.bonuses[color]} / {noble.requirement[color]}</b>
      </div>)}
    </> : <div className="gem-choices">{eligible.map(item => <button key={item.id} className="gem-noble" type="button"
      disabled={!choosing} onClick={() => onSend({ type: 'chooseNoble', nobleId: item.id })}
      aria-label={`选择贵族 ${item.id}，3 分，要求 ${describeCost(item.requirement)}`}><NobleCrest noble={item} /></button>)}</div>}
    {error && <p className="gem-warn" role="alert">{error}</p>}
  </GameSheet>;
}
