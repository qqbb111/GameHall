import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { RoomSnapshot } from '@gamehall/protocol';
import './practice-arrival.css';

const Waiting = createContext<{ label: string; onReturn: () => void } | null>(null);

export function PracticeRoomLink({ children, full = false }: { children?: ReactNode; full?: boolean }) {
  const waiting = useContext(Waiting);
  if (!waiting) return children ?? null;
  return <button type="button" className={full ? 'arrival-link is-full' : 'arrival-link'}
    aria-label="回房间" title={waiting.label} onClick={waiting.onReturn}>
    {full && <span>{waiting.label}</span>}回房间<ChevronRight aria-hidden="true" size={16} />
  </button>;
}

function ArrivalDialog({ title, message, stay, onReturn }: {
  title: string; message: string; stay: () => void; onReturn: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.focus({ preventScroll: true });
    return () => node.close();
  }, []);
  return <dialog className="practice-arrival" ref={dialog} aria-labelledby="arrival-title" aria-describedby="arrival-copy"
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); stay(); }}>
    <div aria-hidden="true" className="arrival-art">
      <i /><i />
      <svg viewBox="0 0 16 20"><path d="M8 0Q9 9 16 10Q9 11 8 20Q7 11 0 10Q7 9 8 0" /></svg>
      <svg viewBox="0 0 16 20"><path d="M8 0Q9 9 16 10Q9 11 8 20Q7 11 0 10Q7 9 8 0" /></svg>
    </div>
    <h2 id="arrival-title">{title}</h2>
    <p id="arrival-copy">{message}</p>
    <div className="arrival-actions" onClickCapture={event => {
      // A tap aimed at the board as the notice appears must not send the player back.
      if (event.detail && dialog.current?.getAnimations().some(animation => animation.playState === 'running')) {
        event.stopPropagation();
      }
    }}>
      <button type="button" onClick={stay}>继续练习</button>
      <button type="button" onClick={onReturn}>回房间</button>
    </div>
  </dialog>;
}

export function PracticeArrival({ room, busy, onReturn, children }: {
  room: RoomSnapshot | null; busy: boolean; onReturn: () => void; children: ReactNode;
}) {
  const [seen, setSeen] = useState<string[]>([]);
  const guests = (room?.members ?? []).filter(member => member.seat !== room?.mySeat && member.online);
  const keys = guests.map(member => member.seat + ':' + member.nickname);
  // Forget departures without re-prompting for the guests still waiting.
  const remaining = seen.filter(key => keys.includes(key));
  if (remaining.length !== seen.length) setSeen(remaining);
  const arrivals = guests.filter((_, index) => !seen.includes(keys[index]!));
  const show = !busy && arrivals.length > 0;
  const label = guests.length === 1 ? guests[0]!.nickname + '在等你' : guests.length + ' 位好友在等你';
  const title = arrivals.length === 1 ? arrivals[0]!.nickname : arrivals.length + ' 位好友';
  const message = room?.gameId === 'twenty-four' ? '回房间前可以先完成这道题。'
    : room?.gameId === 'texas-holdem' ? '回房间前可以先打完这一手。'
    : '这盘练习会保留，回来可以接着下。';
  return <Waiting.Provider value={!busy && !show && guests.length ? { label, onReturn } : null}>
    {children}
    {show && <ArrivalDialog title={title + '已加入等待房'} message={message}
      stay={() => setSeen(keys)} onReturn={onReturn} />}
  </Waiting.Provider>;
}
