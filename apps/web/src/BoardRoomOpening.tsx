import { useState, type Ref } from 'react';
import type { BoardBotGameId, BoardBotLevel, BoardRoomSetup } from '@gamehall/protocol';
import { BoardOpeningChoices } from './BoardOpeningChoices';

export function BoardRoomOpening({ gameId, initialLevel, busy, online, headingRef, onBack, onStart }: {
  gameId: BoardBotGameId;
  initialLevel: BoardBotLevel;
  busy: boolean;
  online: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  onBack: () => void;
  onStart: (setup: BoardRoomSetup) => void;
}) {
  const [starter, setStarter] = useState<BoardRoomSetup['starter']>('human');
  const [level, setLevel] = useState(initialLevel);
  const panel = gameId === 'gomoku' ? 'practice-preferences' : gameId === 'connect-four' ? 'tabletop-panel'
    : gameId === 'reversi' ? 'tabletop-panel reversi-panel' : 'tabletop-panel dots-panel';
  return <form className={`board-room-opening ${panel}`}
    aria-labelledby="board-room-opening-title"
    onSubmit={(event) => {
      event.preventDefault();
      if (!busy && online) onStart({ starter, level });
    }}>
    <h1 id="board-room-opening-title" tabIndex={-1} ref={headingRef}>开局设置</h1>
    <fieldset className="board-room-opening-fields" disabled={busy}>
      <BoardOpeningChoices gameId={gameId} starter={starter} difficulty={level}
        onStarter={setStarter} onDifficulty={setLevel} modelSource="server" />
    </fieldset>
    <div className="board-room-opening-actions">
      <button className="ui-button" type="button" disabled={busy} onClick={onBack}>返回等待房</button>
      <button className="ui-button is-primary" type="submit" disabled={!online} aria-disabled={busy || undefined}>
        {busy ? '正在开局…' : '开始对局'}
      </button>
    </div>
  </form>;
}
