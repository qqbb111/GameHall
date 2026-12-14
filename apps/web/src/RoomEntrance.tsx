import { Component, createRef, type ReactNode } from 'react';

type Props = { waiting: boolean; practice: boolean; poker: boolean; children: ReactNode };
type Snapshot = {
  seats: Map<number, DOMRect>;
  cloud?: HTMLCanvasElement;
  bounds?: DOMRect;
  background?: string;
  opacity?: number;
};

function seats(root: HTMLElement, waiting: boolean, practice: boolean) {
  const result = new Map<number, HTMLElement>();
  // Local practice compacts the selected bots in ascending seat order.
  const slots = Array.from(root.querySelectorAll<HTMLElement>(waiting
    ? '.lounge-place:not([data-state=empty])' : '.poker-seat'));
  if (waiting && practice) slots.sort((a, b) => Number(!a.matches('[data-state=host],[data-state=practice]')) -
    Number(!b.matches('[data-state=host],[data-state=practice]')));
  slots.forEach((slot, index) => {
    const id = waiting ? practice ? index : Number(slot.dataset.slot) : Number(slot.dataset.seat);
    const target = slot.querySelector<HTMLElement>(waiting ? '.lounge-avatar' : '.portrait,.mine');
    if (target) result.set(id, target);
  });
  return result;
}

const reduced = () => document.hidden || !Element.prototype.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Read positions immediately before React swaps room and table. The overlays
// never change room state, delay a command or keep a previous hand mounted.
export class RoomEntrance extends Component<Props, object, Snapshot | null> {
  private root = createRef<HTMLDivElement>();
  private stop?: () => void;

  override getSnapshotBeforeUpdate(prev: Props): Snapshot | null {
    const root = this.root.current;
    if (!root || prev.waiting === this.props.waiting || reduced() || root.querySelector('.room-main[aria-hidden=true]')) return null;
    const lounge = root.querySelector('.game-lounge');
    if (prev.waiting && !lounge) return null;
    const from: Snapshot = { seats: new Map() };
    if (!prev.poker) {
      if (lounge) from.background = getComputedStyle(lounge).backgroundImage;
      // Reverse from the current mix instead of flashing the page underneath.
      const surface = this.stop && root.querySelector(prev.waiting ? '.cloud-waiting' : '.room-departure');
      if (surface) from.opacity = Number(getComputedStyle(surface).opacity);
      if (!prev.waiting || (from.opacity ?? 1) < 1) return from;
    }
    if (prev.poker) seats(root, prev.waiting, this.props.practice || prev.practice).forEach((node, id) => {
      from.seats.set(id, node.getBoundingClientRect());
    });
    const canvas = root.querySelector<HTMLCanvasElement>('.lounge-cloud canvas');
    if (canvas?.width && canvas.height) {
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      const context = copy.getContext('2d');
      if (!context) return from;
      context.drawImage(canvas, 0, 0);
      from.cloud = copy;
      from.bounds = canvas.getBoundingClientRect();
    }
    return from;
  }

  override componentDidUpdate(prev: Props, _state: object, from?: Snapshot | null) {
    if (prev.waiting === this.props.waiting) return;
    this.stop?.();
    const root = this.root.current;
    if (!root || !from) return;
    const { waiting, poker } = this.props;
    const practice = this.props.practice || prev.practice;
    const running: Animation[] = [];
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let backdrop: HTMLDivElement | undefined;
    let raf = 0;
    const start = performance.now();
    const end = () => {
      window.cancelAnimationFrame(raf);
      from.cloud?.remove();
      backdrop?.remove();
      for (const animation of running) animation.cancel();
      motion.removeEventListener('change', end);
      document.removeEventListener('visibilitychange', end);
      window.removeEventListener('resize', end);
      delete this.stop;
    };
    this.stop = end;
    window.addEventListener('resize', end);
    motion.addEventListener('change', end);
    document.addEventListener('visibilitychange', end);
    function move(el: Element, frames: Keyframe[], duration: number, delay = 0, easing = 'cubic-bezier(.32,.04,.18,1)') {
      running.push(el.animate(frames, { duration, delay, fill: 'both', easing }));
    }
    const finish = () => Promise.allSettled(running.map(a => a.finished)).then(() => { if (this.stop === end) end(); });
    const fade = [{ opacity: 0 }, { opacity: 1 }];
    if (from.cloud && from.bounds) {
      const { x, y, width, height } = from.bounds;
      Object.assign(from.cloud.style, { position: 'fixed', zIndex: 8, pointerEvents: 'none',
        left: x + 'px', top: y + 'px', width: width + 'px', height: height + 'px' });
      from.cloud.setAttribute('aria-hidden', 'true');
    }
    if (!poker) {
      // Practice can open on settings, a saved board, or a loading status.
      // Keep the departing model on its own opaque surface until it is gone.
      if (!waiting) {
        backdrop = document.createElement('div');
        backdrop.className = 'room-departure';
        backdrop.setAttribute('aria-hidden', 'true');
        if (from.background) backdrop.style.backgroundImage = from.background;
        root.appendChild(backdrop);
        const retreat = from.cloud ? 120 : 0;
        if (from.cloud) {
          backdrop.appendChild(from.cloud);
          move(from.cloud, [{ opacity: 1, scale: 1 }, { opacity: 0, scale: .88 }], retreat, 0, 'ease-in');
        }
        move(backdrop, [{ opacity: from.opacity ?? 1 }, { opacity: 0 }], 230, retreat);
      } else {
        const room = root.querySelector('.cloud-waiting');
        const cloud = room?.querySelector('.lounge-cloud');
        // Tint the first frame so the bare page background never flashes.
        if (room) move(room, [{ opacity: from.opacity ?? .18 }, { opacity: 1 }], 255);
        if (cloud) move(cloud, [{ scale: .88 }, { scale: 1 }], 385);
      }
      void finish();
      return;
    }
    const play = () => {
      if (reduced()) return end();
      const target = root.querySelector<HTMLElement>(waiting ? '.lounge-body' : '.poker-stage');
      if (!target) {
        // The server can deliver the room and first game snapshot separately.
        if (performance.now() - start < 350) raf = window.requestAnimationFrame(play);
        else end();
        return;
      }
      const zoom = Number(target.style.zoom) || Number(getComputedStyle(target).zoom) || 1;
      seats(root, waiting, practice).forEach((el, id) => {
        const a = from.seats.get(id);
        if (!a?.width) return;
        const b = el.getBoundingClientRect();
        const dx = (a.x + a.width / 2 - b.x - b.width / 2) / zoom;
        const dy = (a.y + a.height / 2 - b.y - b.height / 2) / zoom;
        move(el, [{ translate: dx + 'px ' + dy + 'px', scale: Math.min(1.25, a.width / b.width) }, { translate: '0 0', scale: 1 }], 420);
      });
      const board = target.querySelector('.board')?.getBoundingClientRect();
      if (from.cloud && from.bounds && board) {
        root.appendChild(from.cloud);
        const src = from.bounds;
        const dx = board.left + board.width / 2 - src.left - src.width / 2;
        const dy = board.top + board.height / 2 - src.top - src.height / 2;
        move(from.cloud, [{ opacity: 1 }, { opacity: .68, offset: .59 },
          { opacity: 0, transform: `translate(${dx}px,${dy}px) scale(.32) rotate(-9deg)` }], 530);
      }
      if (waiting) {
        const cloud = target.querySelector('.lounge-cloud');
        if (cloud) move(cloud, [{ opacity: 0, scale: .45, rotate: '-9deg' }, { opacity: 1, scale: 1, rotate: '0deg' }], 505);
      }
      root.querySelectorAll(waiting ? '.lounge-identity,.lounge-title,.lounge-dock' : '.board,.poker-actions,.poker-hand-meta')
        .forEach(node => move(node, fade, 290, 115));
      void finish();
    };
    play();
  }

  override componentWillUnmount() { this.stop?.(); }

  override render() {
    return <div ref={this.root} style={{ display: 'contents' }}>{this.props.children}</div>;
  }
}
