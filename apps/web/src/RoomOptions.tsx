import { Check, DoorOpen, Ellipsis, Link2, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { GameGuide, type GuideGame } from './GameGuide';
import { ThemeToggle } from './Theme';
import './room-options.css';

export function RoomOptions({ gameId, practice, inviteCode, canLeave, onLeave }: {
  gameId: GuideGame; practice?: boolean | undefined; inviteCode?: string | undefined;
  canLeave?: boolean; onLeave?: ((trigger: HTMLElement) => void) | undefined;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const transferFocus = useRef(false);
  const [copy, setCopy] = useState<'copied' | 'manual' | null>(null);
  const invitation = inviteCode ? `${window.location.origin}${window.location.pathname}?room=${inviteCode}` : '';

  async function copyInvitation() {
    try {
      await navigator.clipboard.writeText(invitation);
      if (dialog.current?.open) setCopy('copied');
    } catch {
      if (dialog.current?.open) setCopy('manual');
    }
  }

  return <>
    <button ref={trigger} type="button" className="ui-button is-quiet room-options-trigger" aria-label="房间选项" title="房间选项"
      aria-haspopup="dialog" aria-controls={id} onClick={() => { setCopy(null); dialog.current?.showModal(); }}><Ellipsis size={20} aria-hidden="true" /></button>
    <dialog ref={dialog} id={id} className="ui-dialog room-options" aria-labelledby={`${id}-title`}
      onClose={() => {
        if (!transferFocus.current) trigger.current?.focus({ preventScroll: true });
        transferFocus.current = false;
      }} onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="room-options-content">
        <h2 id={`${id}-title`}>房间选项</h2>
        <button className="ui-button is-quiet ui-dialog-close" type="button" aria-label="关闭房间选项" onClick={() => dialog.current?.close()}><X size={18} aria-hidden="true" /></button>
        <div className="room-options-actions">
          <GameGuide gameId={gameId} practice={practice ?? false} showLabel />
          <ThemeToggle menu />
          {inviteCode && <div className="room-options-invite">
            <button type="button" className="ui-button is-quiet" onClick={() => void copyInvitation()} aria-label="复制邀请链接">
              {copy === 'copied' ? <Check size={18} aria-hidden="true" /> : <Link2 size={18} aria-hidden="true" />}
              <span>{copy === 'copied' ? '链接已复制' : '复制邀请链接'}</span><small>{inviteCode}</small>
            </button>
            {copy === 'manual' && <input className="ui-input" aria-label="手动复制邀请链接" value={invitation} readOnly ref={element => { element?.focus(); element?.select(); }} />}
            <span className="sr-only" role="status">{copy === 'copied' && '链接已复制'}</span>
          </div>}
          {onLeave && <button className="ui-button is-quiet room-options-leave" type="button" disabled={!canLeave} onClick={() => {
            transferFocus.current = true;
            dialog.current?.close();
            if (trigger.current) onLeave(trigger.current);
          }}><DoorOpen size={18} aria-hidden="true" />离开房间</button>}
        </div>
      </div>
    </dialog>
  </>;
}
