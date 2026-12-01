import { DoorOpen, Ellipsis, X } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { GameGuide } from './GameGuide';
import { ThemeToggle } from './Theme';
import type { GameId } from '@gamehall/protocol';

export function GomokuMobileOptions({ invite, canLeave, onLeave, gameId = 'gomoku', onResign, canResign }: {
  invite: ReactNode; canLeave: boolean; onLeave: (trigger: HTMLElement) => void;
  gameId?: GameId; onResign?: ((trigger: HTMLElement) => void) | undefined; canResign?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} type="button" className="ui-button is-quiet gomoku-options-trigger"
      aria-label="房间选项" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}><Ellipsis size={20} /></button>
    <dialog ref={dialog} className="ui-dialog gomoku-mobile-options" aria-labelledby="gomoku-options-title"
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
      <div>
        <h2 id="gomoku-options-title">房间选项</h2>
        <button className="ui-button is-quiet ui-dialog-close" type="button" aria-label="关闭房间选项" onClick={() => dialog.current?.close()}><X size={18} /></button>
        {invite}
        <div className="gomoku-option-actions">
          <GameGuide gameId={gameId} showLabel /><ThemeToggle showLabel />
          {onResign && <button className="ui-button is-quiet is-resign" type="button" disabled={!canResign} onClick={() => {
            dialog.current?.close();
            if (trigger.current) onResign(trigger.current);
          }}>认输</button>}
          <button className="ui-button is-quiet" type="button" disabled={!canLeave} onClick={() => {
            dialog.current?.close();
            if (trigger.current) onLeave(trigger.current);
          }}><DoorOpen size={18} />离开房间</button>
        </div>
      </div>
    </dialog>
  </>;
}
