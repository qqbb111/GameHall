import { ArrowLeft } from 'lucide-react';
import { GameGuide } from './GameGuide';
import { ThemeToggle } from './Theme';
import type { GuideGame } from './GameGuide';

export function PracticeHeader({ title, gameId, backLabel, onBack }: { title: string; gameId: GuideGame; backLabel: string | undefined; onBack: () => void }) {
  return <header className="practice-header">
    <h1 tabIndex={-1}>{title}</h1>
    <div className="practice-header-actions">
      <GameGuide gameId={gameId} practice />
      <ThemeToggle />
      {backLabel && <button className="ui-button practice-back" type="button" onClick={onBack} aria-label={backLabel} title={backLabel}><ArrowLeft size={16} aria-hidden="true" /><span>{backLabel}</span></button>}
    </div>
  </header>;
}
