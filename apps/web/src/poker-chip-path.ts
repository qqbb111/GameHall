export type Point = { x: number; y: number };
type Bounds = Pick<DOMRectReadOnly, 'left' | 'top' | 'right' | 'bottom'>;

function axisInterval(start: number, end: number, low: number, high: number): [number, number] {
  if (start === end) return start > low && start < high ? [-Infinity, Infinity] : [Infinity, -Infinity];
  const a = (low - start) / (end - start);
  const b = (high - start) / (end - start);
  return [Math.min(a, b), Math.max(a, b)];
}

function crossesCards(from: Point, to: Point, box: Bounds): boolean {
  const [x1, x2] = axisInterval(from.x, to.x, box.left, box.right);
  const [y1, y2] = axisInterval(from.y, to.y, box.top, box.bottom);
  return Math.max(0, x1, y1) < Math.min(1, x2, y2);
}

const distance = (from: Point, to: Point) => Math.hypot(to.x - from.x, to.y - from.y);
const length = (path: Point[]) => path.slice(1).reduce((total, point, index) => total + distance(path[index]!, point), 0);

export function chipPath(from: Point, to: Point, cards: Bounds | undefined, clearance: number): Point[] {
  if (!cards || cards.left === cards.right) return [from, to];
  const box = { left: cards.left - clearance, right: cards.right + clearance, top: cards.top - clearance, bottom: cards.bottom + clearance };
  if (!crossesCards(from, to, box)) return [from, to];
  const originInside = (point: Point) => point.x > box.left && point.x < box.right && point.y > box.top && point.y < box.bottom;
  const start = originInside(from) ? exitBox(from, box) : from;
  const end = originInside(to) ? exitBox(to, box) : to;
  const corners = [
    { x: box.left, y: box.top }, { x: box.right, y: box.top },
    { x: box.right, y: box.bottom }, { x: box.left, y: box.bottom },
  ];
  const candidates = [[start, end], ...corners.flatMap((corner, index) => [
    [start, corner, end],
    [start, corner, corners[(index + 1) % 4]!, end],
    [start, corner, corners[(index + 3) % 4]!, end],
  ])];
  const route = candidates
    .filter((path) => path.slice(1).every((point, index) => !crossesCards(path[index]!, point, box)))
    .sort((left, right) => length(left) - length(right))[0] ?? [start, end];
  return [from, ...route, to].filter((point, index, path) => index === 0 || distance(path[index - 1]!, point) > 0);
}

function exitBox(point: Point, box: Bounds): Point {
  return [
    { x: box.left, y: point.y }, { x: box.right, y: point.y },
    { x: point.x, y: box.top }, { x: point.x, y: box.bottom },
  ].sort((left, right) => distance(point, left) - distance(point, right))[0]!;
}

export function pathAroundCardSlots(from: Point, to: Point, slots: readonly Bounds[], clearance: number): Point[] {
  const boxes = slots.filter((box) => box.left < box.right && box.top < box.bottom).map((box) => ({
    left: box.left - clearance, right: box.right + clearance,
    top: box.top - clearance, bottom: box.bottom + clearance,
  }));
  const visible = (a: Point, b: Point) => boxes.every((box) => !crossesCards(a, b, box));
  if (visible(from, to)) return [from, to];
  const corners = boxes.flatMap(({ left, right, top, bottom }) =>
    [{ x: left, y: top }, { x: right, y: top }, { x: left, y: bottom }, { x: right, y: bottom }]);
  const contains = (box: Bounds, point: Point) =>
    point.x > box.left && point.x < box.right && point.y > box.top && point.y < box.bottom;
  const outside = (point: Point) => boxes.every((box) => !contains(box, point));
  const leave = (point: Point) => {
    if (outside(point)) return point;
    const edges = boxes.filter((box) => contains(box, point)).flatMap(({ left, right, top, bottom }) =>
      [{ x: left, y: point.y }, { x: right, y: point.y }, { x: point.x, y: top }, { x: point.x, y: bottom }]);
    return [...edges, ...corners].filter(outside).sort((a, b) => distance(point, a) - distance(point, b))[0]!;
  };
  const nodes = [leave(from), leave(to), ...corners.filter(outside)];
  const remaining = new Set(nodes.keys());
  const previous = new Map<number, number>();
  const distances = nodes.map((_, index) => index === 0 ? 0 : Infinity);
  // Only connect corners with a clear sightline, then take the shortest way around all the cards.
  while (remaining.size) {
    let current = -1;
    let closest = Infinity;
    for (const index of remaining) {
      if (distances[index]! >= closest) continue;
      current = index;
      closest = distances[index]!;
    }
    if (current < 0 || current === 1) break;
    remaining.delete(current);
    const point = nodes[current]!;
    for (const index of remaining) {
      const next = nodes[index]!;
      const onward = closest + distance(point, next);
      if (onward >= distances[index]! || !visible(point, next)) continue;
      distances[index] = onward;
      previous.set(index, current);
    }
  }
  if (!previous.has(1)) return [];
  const path = [to, nodes[1]!];
  for (let index = previous.get(1); index !== undefined; index = previous.get(index)) path.push(nodes[index]!);
  path.push(from);
  return path.reverse().filter((point, index) => index === 0 || distance(path[index - 1]!, point) > 0);
}

export function chipKeyframes(path: Point[], fromScale: number, fromShift = 0, toShift = 0): Keyframe[] {
  const total = length(path);
  let progress = 0;
  return path.map((point, index) => {
    if (index > 0) progress += distance(path[index - 1]!, point);
    const offset = total ? progress / total : index / Math.max(1, path.length - 1);
    const scale = fromScale + (1 - fromScale) * offset;
    const x = point.x + fromShift + (toShift - fromShift) * offset;
    return {
      offset, opacity: 1,
      transform: 'translate(' + x + 'px, ' + point.y + 'px) translate(-50%, -50%) scale(' + scale + ')',
    };
  });
}
