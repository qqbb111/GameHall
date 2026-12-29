import { BrandMark } from './BrandMark';
import { PracticeRoomLink } from './PracticeArrival';
import { ArrowLeft } from 'lucide-react';
import type { GuideGame } from './GameGuide';
import { RoomHeader } from './RoomHeader';
import { RoomOptions } from './RoomOptions';

export function PracticeHeader({ title, gameId, backLabel, onBack, inviteCode, returning }: {
  title: string; gameId: GuideGame; backLabel: string; onBack: () => void; inviteCode?: string | undefined; returning?: boolean | undefined;
}) {
  const puzzle = gameId === 'lights-out' || gameId === 'sokoban';
  const label = puzzle ? '单人解谜' : gameId === 'twenty-four' ? '单人练习'
    : gameId === 'connect-four' || gameId === 'reversi' || gameId === 'dots-and-boxes' ? '电脑练习' : null;
  return <RoomHeader className="practice-header" title={label
    ? <div className="tabletop-title"><BrandMark /><h1 tabIndex={-1} aria-label={title}>{puzzle || gameId === 'twenty-four' ? title.split(' · ')[0] : title}</h1><span>{label}</span></div>
    : <h1 tabIndex={-1}>{title}</h1>} actionsClass="practice-header-actions" actions={<>
    <RoomOptions gameId={gameId} practice inviteCode={inviteCode} />
    <PracticeRoomLink>
      <button className="ui-button is-quiet room-return-trigger practice-back" type="button" disabled={returning}
        onClick={onBack} aria-label={backLabel} title={backLabel}><ArrowLeft size={17} aria-hidden="true" /></button>
    </PracticeRoomLink>
  </>} />;
}
