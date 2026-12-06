import { useEffect, useState } from 'react';
import type { BoardBotGameId } from '@gamehall/protocol';
import { readPokerPractice } from './poker-practice';
import { readSoloDraft, readSoloSnapshot } from './solo-progress';
import { readSharedSoloSnapshot } from './solo-shared-store';
import { readTwentyFourDraft, readTwentyFourSnapshot } from './twenty-four-store';

type WaitingPracticeGameId = BoardBotGameId | 'texas-holdem' | 'twenty-four';

async function hasUnfinishedPractice(gameId: WaitingPracticeGameId): Promise<boolean> {
  if (gameId === 'texas-holdem') {
    const match = readPokerPractice();
    return match !== null && match.state.phase !== 'finished';
  }
  if (gameId === 'twenty-four') {
    const shared = await readTwentyFourSnapshot();
    const saved = readTwentyFourDraft()?.progress ?? (shared.kind === 'valid' ? shared.progress : null);
    return saved !== null && saved.phase !== 'finished';
  }
  const shared = await readSharedSoloSnapshot(gameId);
  const snapshot = shared.read.kind === 'unavailable' ? readSoloSnapshot(gameId) : shared;
  const saved = readSoloDraft(gameId)?.progress ?? (snapshot.read.kind === 'valid' ? snapshot.read.progress : null);
  return saved?.state.phase === 'playing';
}

export function WaitingRoomPracticeAction({ gameId, disabled, onPractice }: {
  gameId: WaitingPracticeGameId;
  disabled: boolean;
  onPractice: () => void;
}) {
  const [unfinished, setUnfinished] = useState(false);

  useEffect(() => {
    let revision = 0;
    const refresh = () => {
      const current = ++revision;
      void hasUnfinishedPractice(gameId).then((saved) => {
        if (current === revision) setUnfinished(saved);
      });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      revision++;
      window.removeEventListener('focus', refresh);
    };
  }, [gameId]);

  if (gameId === 'twenty-four') {
    return <button type="button" className="ui-button ready-button" disabled={disabled} onClick={onPractice}>
      {unfinished ? '继续单人练习' : '单人练习'}
    </button>;
  }
  return unfinished && <button type="button" className="ui-button is-quiet waiting-practice-action" disabled={disabled} onClick={onPractice}>
    继续本机对局
  </button>;
}
