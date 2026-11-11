import { ArrowLeft } from 'lucide-react';

export function PracticeHeader({ title, backLabel, onBack }: { title: string; backLabel: string | undefined; onBack: () => void }) {
  return <header className="practice-header">
    <h1 tabIndex={-1}>{title}</h1>
    {backLabel && <button className="ui-button practice-back" type="button" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" />{backLabel}</button>}
  </header>;
}
