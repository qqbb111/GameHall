import { pathAroundCardSlots } from './poker-chip-path';

function center(node: Element) {
  const bounds = node.getBoundingClientRect();
  return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
}

export function movePokerDealer(table: HTMLDivElement, previous: number, destination: number, clockwiseSeats: readonly number[]) {
  const anchor = (seat: number) => table.querySelector<HTMLElement>(`[data-dealer-anchor="${seat}"]`);
  const start = anchor(previous);
  const end = anchor(destination);
  const button = end?.querySelector<HTMLElement>('.poker-dealer-button');
  const startIndex = clockwiseSeats.indexOf(previous);
  if (startIndex < 0 || !start || !end || !button?.animate) return;
  const clockwise = [...clockwiseSeats.slice(startIndex + 1), ...clockwiseSeats.slice(0, startIndex)];
  const stopIndex = clockwise.indexOf(destination);
  if (stopIndex < 0) return;
  const waypoints = clockwise.slice(0, stopIndex + 1).map(anchor);
  const cards = [...table.querySelectorAll('.poker-community, .poker-hole-cards')].map((slot) => slot.getBoundingClientRect());
  const clearance = end.getBoundingClientRect().width / 2 + 2;
  const path = [center(start)];
  for (const waypoint of waypoints) {
    if (!waypoint) return;
    const route = pathAroundCardSlots(path.at(-1)!, center(waypoint), cards, clearance);
    if (!route.length) return;
    path.push(...route.slice(1));
  }
  const lengths = path.slice(1).map((point, index) => Math.hypot(point.x - path[index]!.x, point.y - path[index]!.y));
  const total = lengths.reduce((sum, piece) => sum + piece, 0);
  if (total === 0) return;
  const target = center(end);
  const scale = table.getBoundingClientRect().width / table.offsetWidth || 1;
  let traveled = 0;
  const frames = path.map((point, index) => {
    traveled += lengths[index - 1] ?? 0;
    return {
      offset: traveled / total,
      transform: `translate(${(point.x - target.x) / scale}px, ${(point.y - target.y) / scale}px)`,
    };
  });
  const animation = button.animate(frames, { duration: Math.min(720, 480 + stopIndex * 60), easing: 'ease-out', fill: 'backwards' });
  const stop = () => {
    window.removeEventListener('resize', stop);
    animation.onfinish = null;
    animation.cancel();
  };
  window.addEventListener('resize', stop);
  animation.onfinish = stop;
  return stop;
}
