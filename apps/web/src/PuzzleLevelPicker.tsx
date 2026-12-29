import { useRef, useState, type Ref } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { GameSheet } from './GameSurface';
import './puzzle-levels.css';

type Level = { id: string; title: string; detail: string; best?: string | undefined };

export function PuzzleLevelPicker({ game, levels, current, headingRef, heading, onSelect }: {
  game: string; levels: Level[]; current: number; headingRef: Ref<HTMLHeadingElement>;
  heading: string; onSelect: (levelId: string, origin: HTMLButtonElement) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const title = levels[current]!.title;
  return <>
    <h2 ref={headingRef} tabIndex={-1} className="game-level-heading" aria-label={heading}>
      <button className="game-level-title" type="button" ref={trigger} aria-haspopup="dialog"
        aria-label={`选择关卡，当前第 ${current + 1} 关 ${title}`} onClick={() => setOpen(true)}>
        <b>第 {String(current + 1).padStart(2, '0')} 关</b><span>{title}</span><ChevronDown aria-hidden="true" />
      </button>
    </h2>
    {open && <GameSheet title="选择关卡" className="game-levels" initialFocus="[aria-current]" onClose={() => setOpen(false)}>
      <nav className="game-levelgrid" aria-label={`${game}关卡选择`}>
        {levels.map(({ id, title, detail, best }, index) =>
          <button key={id} className="game-levelpick" type="button" aria-current={index === current ? 'step' : undefined}
            aria-label={`第 ${index + 1} 关 ${title} ${detail}${best ? ' 已通关 最佳 ' + best : ''}`}
            onClick={() => {
              setOpen(false);
              if (index !== current) onSelect(id, trigger.current!);
            }}>
            <b>{String(index + 1).padStart(2, '0')}</b>
            <span>{title}<small>{best ? `最佳 ${best}` : detail}</small></span>
            {best && <Check aria-hidden="true" />}
          </button>)}
      </nav>
    </GameSheet>}
  </>;
}
