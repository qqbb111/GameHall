import type { LobbyGameId } from './lobby-games';
import { cardGlyphs } from './lobby-card-glyphs';

type Vector = [x: number, y: number, z: number];
type Tone = [r: number, g: number, b: number];
type Feature = 'outline' | 'glyph' | 'surface' | 'landmark';
type Dot = { position: Vector; color: Tone; feature?: Feature };
type Transform = (v: Vector) => Vector;
export type Cloud = { positions: Float32Array; colors: Float32Array };

const gold: Tone = [0.87, 0.66, 0.36];
const amber: Tone = [0.66, 0.45, 0.24];
const ivory: Tone = [0.94, 0.83, 0.60];
const silver: Tone = [0.72, 0.80, 0.64];
const jade: Tone = [0.35, 0.65, 0.48];
const slate: Tone = [0.32, 0.44, 0.35];
const tau = 2 * Math.PI;

const vector = (x: number, y: number, z = 0): Vector => [x, y, z];
const tone = (color: Tone, amount: number): Tone => [color[0] * amount, color[1] * amount, color[2] * amount];
const axes = [0, 1, 2] as const;
const subtract = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const lerp = (a: Vector, b: Vector, t: number): Vector =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function pose(translation: Vector, pitch = 0, yaw = 0, roll = 0): Transform {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cx = Math.cos(pitch), sx = Math.sin(pitch);
  const cz = Math.cos(roll), sz = Math.sin(roll);
  return ([x, y, z]) => {
    const u = x * cy + z * sy;
    const depth = -x * sy + z * cy;
    const v = y * cx - depth * sx;
    return [u * cz - v * sz + translation[0], u * sz + v * cz + translation[1], y * sx + depth * cx + translation[2]];
  };
}

class Drawing {
  readonly dots: Dot[] = [];
  private seed = 0x417b3257;
  private transform: Transform = (v) => v;

  constructor(readonly compact: boolean) {}

  random() {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  group(transform: Transform, draw: () => void) {
    const parent = this.transform;
    this.transform = (v) => parent(transform(v));
    draw();
    this.transform = parent;
  }

  detail(position: Vector, color: Tone, feature: Feature, jitter = 0.008) {
    const scatter = () => (this.random() - 0.5) * jitter;
    this.dots.push({
      position: this.transform([position[0] + scatter(), position[1] + scatter(), position[2] + scatter()]),
      color: tone(color, 0.87 + this.random() * 0.13),
      feature,
    });
  }

  contour(path: Vector[], color: Tone, spacing = 0.015) {
    const segments = path.map((a, i) => {
      const b = path[(i + 1) % path.length]!;
      return { a, b, length: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) };
    });
    const length = segments.reduce((sum, segment) => sum + segment.length, 0);
    const count = Math.ceil(length / spacing);
    let segment = 0;
    let traversed = 0;
    for (let i = 0; i < count; i++) {
      const distance = (i + 0.5) * length / count;
      while (distance > traversed + segments[segment]!.length) {
        traversed += segments[segment++]!.length;
      }
      const { a, b, length: segmentLength } = segments[segment]!;
      this.detail(lerp(a, b, (distance - traversed) / segmentLength), color, 'outline', 0.005);
    }
  }

  line(a: Vector, b: Vector, count: number, color: Tone, feature: Feature = 'outline') {
    for (let i = 0; i < count; i++) this.detail(lerp(a, b, (i + 0.5) / count), color, feature, 0.005);
  }

  triangle(a: Vector, b: Vector, c: Vector, count: number, color: Tone) {
    for (let i = 0; i < count; i++) {
      const across = Math.sqrt(this.random());
      this.detail(lerp(a, lerp(b, c, this.random()), across), color, 'surface', 0.006);
    }
  }

  rectangle(a: Vector, b: Vector, c: Vector, d: Vector, count: number, color: Tone) {
    this.triangle(a, b, c, Math.floor(count / 2), color);
    this.triangle(a, d, c, Math.ceil(count / 2), color);
  }

  facesCamera(a: Vector, b: Vector, c: Vector, center: Vector) {
    const u = subtract(b, a);
    const v = subtract(c, a);
    const normal = vector(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    const outward = axes.reduce<number>((sum, axis) => sum + normal[axis] * (a[axis] - center[axis]), 0);
    const depth = this.transform(normal)[2] - this.transform(vector(0, 0))[2];
    return depth * Math.sign(outward) > 0.00001;
  }

  block(center: Vector, [width, height, depth]: Vector, color: Tone, fill: number, outline: number,
    edgeFeature: Feature = 'outline') {
    const [x, y, z] = center;
    const corners = Array.from({ length: 8 }, (_, i) => vector(
      x + (i & 1 ? 0.5 : -0.5) * width,
      y + (i & 2 ? 0.5 : -0.5) * height,
      z + (i & 4 ? 0.5 : -0.5) * depth,
    ));
    const faces = [
      [0.44, [4, 5, 7, 6]], [0.34, [0, 4, 6, 2]], [0.56, [2, 3, 7, 6]],
      [0.40, [1, 3, 7, 5]], [0.37, [0, 1, 3, 2]], [0.30, [0, 1, 5, 4]],
    ] as const;
    const edges = new Set<number>();
    for (const [shade, face] of faces) {
      const [a, b, c, d] = face;
      const [firstCorner, secondCorner, thirdCorner, fourthCorner] = [corners[a]!, corners[b]!, corners[c]!, corners[d]!];
      if (!this.facesCamera(firstCorner, secondCorner, thirdCorner, center)) continue;
      this.rectangle(firstCorner, secondCorner, thirdCorner, fourthCorner, fill, tone(color, shade));
      for (let j = 0; j < face.length; j++) {
        const first = face[j]!, next = face[(j + 1) % face.length]!;
        const key = Math.min(first, next) * 8 + Math.max(first, next);
        if (edges.has(key)) continue;
        edges.add(key);
        this.line(corners[first]!, corners[next]!, outline, tone(color, 0.91), edgeFeature);
      }
    }
  }

  ring(center: Vector, radius: number, count: number, color: Tone, feature: Feature = 'outline') {
    for (const point of circlePath(center, radius, false, count)) this.detail(point, color, feature, 0.004);
  }

  disk(center: Vector, radius: number, height: number, count: number, face: Tone, rim: Tone) {
    const [x, y, z] = center;
    const rimPoints = this.compact ? 28 : 68;
    this.ring(center, radius, rimPoints, rim, 'landmark');
    for (const [angle, radial] of diskSamples(this, count)) {
      const r = radius * radial;
      const px = r * Math.cos(angle), pz = r * Math.sin(angle);
      const lift = height * Math.sqrt(1 - radial ** 2);
      this.detail(vector(x + px, y + lift, z + pz), tone(face, 0.81 - px * 0.14 - pz * 0.17), 'glyph');
    }
  }
}

function diskSamples(d: Drawing, count: number): [angle: number, radial: number][] {
  // Stratify both axes, then shuffle the radial strata to avoid visible spiral bands.
  const strata = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(d.random() * (i + 1));
    [strata[i], strata[j]] = [strata[j]!, strata[i]!];
  }
  return strata.map((stratum, i) => [tau * (i + d.random()) / count, Math.sqrt((stratum + d.random()) / count)]);
}

function board(d: Drawing, size: number, divisions: number, intersections: boolean) {
  d.block(vector(0, -0.17, 0), vector(size, 0.34, size), amber, d.compact ? 88 : 410, d.compact ? 21 : 78);
  d.block(vector(0, -0.39, 0), vector(size * 0.98, 0.09, size * 0.98), tone(gold, 0.72),
    d.compact ? 22 : 65, d.compact ? 13 : 49);
  const playable = size / 2 - 0.29;
  const lines = intersections ? divisions - 1 : divisions;
  const samples = d.compact ? 19 : 54;
  for (let i = 0; i <= lines; i++) {
    const p = (2 * i / lines - 1) * playable;
    const color = tone(gold, i === 0 || i === lines ? 0.77 : 0.58);
    d.line(vector(-playable, 0.026, p), vector(playable, 0.026, p), samples, color, 'landmark');
    d.line(vector(p, 0.026, -playable), vector(p, 0.026, playable), samples, color, 'landmark');
  }
  return (cell: number) => (2 * (cell + Number(!intersections) / 2) / lines - 1) * playable;
}

function gomoku(d: Drawing) {
  d.group(pose(vector(0, -0.10), 0.65, 0.50, -0.065), () => {
    const cell = board(d, 5.3, 15, true);
    const run = [[4, 9], [5, 8], [6, 7], [7, 6], [8, 5]] as const;
    for (const [x, z] of run) d.disk(vector(cell(x), 0.12, cell(z)), 0.162, 0.095, 340, ivory, gold);
    for (const [x, z] of [[3, 9], [5, 6], [6, 6], [7, 8], [9, 5], [10, 6], [8, 9]] as const) {
      d.disk(vector(cell(x), 0.10, cell(z)), 0.165, 0.087, 298, slate, silver);
    }
    for (const x of [3, 7, 11]) {
      for (const z of [3, 7, 11]) d.ring(vector(cell(x), 0.035, cell(z)), 0.038, d.compact ? 10 : 24, gold);
    }
  });
}

function reversi(d: Drawing) {
  d.group(pose(vector(0, 0), 0.70, 0.40, -0.10), () => {
    const cell = board(d, 5.0, 8, false);
    const layout = ['........', '....o...', '..oxo...', '..xoxo..', '.xxoxo..', '...xoo..', '....x...', '........'];
    layout.forEach((row, z) => [...row].forEach((piece, x) => {
      if (piece !== '.') d.disk(vector(cell(x), 0.11, cell(z)), 0.234, 0.078, 383, piece === 'o' ? ivory : jade, piece === 'o' ? gold : silver);
    }));
  });
}

type CardGlyph = keyof typeof cardGlyphs;
type Suit = 'spade' | 'diamond' | 'heart' | 'club';
type Card = {
  transform: Transform;
  rank: Exclude<CardGlyph, Suit>;
  suit: Suit;
  color: Tone;
};

function glyph(d: Drawing, token: CardGlyph, [x, y, z]: Vector, height: number, count: number, color: Tone) {
  const paths = cardGlyphs[token];
  const width = Math.max(...paths.flatMap((path) => path.map(([px]) => px)));
  // Even-odd scanlines keep holes open and reserve samples for fine strokes without rejection.
  const rows = 56;
  const spans: { y: number; left: number; length: number }[] = [];
  let total = 0;
  for (let row = 0; row < rows; row++) {
    const rowY = (row + 0.5) / rows;
    const intersections: number[] = [];
    for (const path of paths) {
      for (let i = 0; i < path.length; i++) {
        const [ax, ay] = path[i]!, [bx, by] = path[(i + 1) % path.length]!;
        if ((ay > rowY) !== (by > rowY)) intersections.push(ax + (rowY - ay) / (by - ay) * (bx - ax));
      }
    }
    intersections.sort((a, b) => a - b);
    for (let i = 0; i < intersections.length; i += 2) {
      const length = intersections[i + 1]! - intersections[i]!;
      spans.push({ y: rowY, left: intersections[i]!, length });
      total += length;
    }
  }
  let traversed = 0;
  let index = 0;
  for (let i = 0; i < count; i++) {
    const distance = (i + 0.15 + d.random() * 0.7) * total / count;
    while (distance > traversed + spans[index]!.length) traversed += spans[index++]!.length;
    const span = spans[index]!;
    const px = span.left + distance - traversed - width / 2;
    const py = span.y - 0.5 + (d.random() - 0.5) / rows;
    d.detail(vector(x + px * height, y + py * height, z), color, 'glyph', 0.005);
  }
}

function roundedRectangle(width: number, height: number, radius: number, z = 0): Vector[] {
  const path: Vector[] = [];
  for (const [index, [sx, sy]] of ([[1, 1], [-1, 1], [-1, -1], [1, -1]] as const).entries()) {
    for (let i = 0; i <= 8; i++) {
      const angle = (index + i / 8) * tau / 4;
      path.push(vector(
        sx * (width / 2 - radius) + radius * Math.cos(angle),
        sy * (height / 2 - radius) + radius * Math.sin(angle), z,
      ));
    }
  }
  return path;
}

function insideRoundRect(x: number, y: number, width: number, height: number, radius: number) {
  const dx = Math.max(0, Math.abs(x) - width / 2 + radius);
  const dy = Math.max(0, Math.abs(y) - height / 2 + radius);
  return dx * dx + dy * dy <= radius * radius;
}

const cardWidth = 1.73;
const cardHeight = 2.51;
const cardRadius = 0.15;

function hidesCardPoint(transform: Transform) {
  const origin = transform(vector(0, 0, 0.017));
  const xAxis = subtract(transform(vector(1, 0, 0.017)), origin);
  const yAxis = subtract(transform(vector(0, 1, 0.017)), origin);
  const determinant = xAxis[0] * yAxis[1] - yAxis[0] * xAxis[1];
  return ([x, y, z]: Vector) => {
    const dx = x - origin[0], dy = y - origin[1];
    const localX = (dx * yAxis[1] - dy * yAxis[0]) / determinant;
    const localY = (dy * xAxis[0] - dx * xAxis[1]) / determinant;
    const faceZ = origin[2] + localX * xAxis[2] + localY * yAxis[2];
    const orbitMargin = 0.085 * Math.max(0, faceZ - z) + 0.012;
    return faceZ > z + 0.01 && insideRoundRect(localX, localY,
      cardWidth + orbitMargin * 2, cardHeight + orbitMargin * 2, cardRadius + orbitMargin);
  };
}

function cards(d: Drawing, entries: Card[], numbersOnly = false) {
  const occluders = entries.map(({ transform }) => hidesCardPoint(transform));
  for (const [i, { transform, rank, suit, color }] of entries.entries()) {
    const first = d.dots.length;
    d.group(transform, () => {
      d.contour(roundedRectangle(cardWidth, cardHeight, cardRadius, 0.017), color, 0.011);
      for (let j = 0; j < 1250; j++) {
        const x = (d.random() - 0.5) * (cardWidth - 0.09), y = (d.random() - 0.5) * (cardHeight - 0.09);
        if (insideRoundRect(x, y, cardWidth - 0.105, cardHeight - 0.105, cardRadius)) {
          d.detail(vector(x, y), tone(color, 0.27 - y * 0.028), 'surface', 0.004);
        }
      }
      if (numbersOnly) {
        glyph(d, rank, vector(-0.11, 0.13, 0.035), 0.95, 790, color);
        glyph(d, suit, vector(-0.10, -0.63, 0.035), 0.27, 205, tone(color, 0.83));
      } else {
        glyph(d, rank, vector(-0.53, 0.88, 0.035), 0.43, 340, color);
        glyph(d, suit, vector(-0.53, 0.52, 0.035), 0.18, 118, tone(color, 0.84));
        glyph(d, suit, vector(0.04, -0.18, 0.035), 0.99, 900, color);
      }
    });
    const frontCards = occluders.slice(i + 1);
    if (frontCards.length) {
      let visible = first;
      for (let point = first; point < d.dots.length; point++) {
        const dot = d.dots[point]!;
        if (!frontCards.some((hides) => hides(dot.position))) d.dots[visible++] = dot;
      }
      d.dots.length = visible;
    }
  }
}

function circlePath(center: Vector, radius: number, vertical: boolean, count = 72) {
  return Array.from({ length: count }, (_, i) => {
    const angle = tau * i / count;
    const along = radius * Math.sin(angle);
    return vector(center[0] + radius * Math.cos(angle),
      center[1] + (vertical ? along : 0), center[2] + (vertical ? 0 : along));
  });
}

function chipStack(d: Drawing, x: number, z: number, layers: number, color: Tone) {
  const radius = 0.40;
  const step = 0.113;
  const thickness = 0.074;
  const top = (layers - 1) * step + thickness;
  for (let i = 0; i < layers; i++) {
    const y = i * step;
    const edge = tone(color, i === layers - 1 ? 1.0 : 0.83);
    d.contour(circlePath(vector(x, y, z), radius * 0.975, false), tone(edge, 0.59), 0.020);
    d.contour(circlePath(vector(x, y + thickness, z), radius, false), edge, 0.015);
    for (let j = 0; j < 116; j++) {
      const angle = (j + d.random()) * tau / 116;
      d.detail(vector(x + radius * Math.cos(angle), y + thickness * d.random(), z + radius * Math.sin(angle)),
        tone(edge, 0.45 + 0.18 * Math.max(0, Math.sin(angle))), 'surface');
    }
  }
  for (let i = 0; i < 400; i++) {
    const angle = i * 2.399963;
    const r = radius * 0.96 * Math.sqrt((i + 0.5) / 400);
    d.detail(vector(x + r * Math.cos(angle), top + 0.004, z + r * Math.sin(angle)),
      tone(color, 0.65 - (r / radius) * 0.20), 'surface', 0.011);
  }
  d.contour(circlePath(vector(x, top + 0.008, z), radius * 0.74, false), tone(color, 0.83), 0.015);
}

function holdem(d: Drawing) {
  cards(d, [
    { transform: pose(vector(-0.83, 0.52, -0.22), -0.09, -0.19, 0.22), rank: 'A', suit: 'spade', color: ivory },
    { transform: pose(vector(0.83, 0.52, 0.13), -0.10, 0.17, -0.16), rank: 'K', suit: 'heart', color: gold },
  ]);
  d.group(pose(vector(0.16, -1.31, 0.57), 0.58, -0.15), () => {
    chipStack(d, -1.37, 0.34, 4, gold);
    chipStack(d, 0.11, 0.61, 6, ivory);
    chipStack(d, 1.48, 0.26, 3, gold);
  });
}

function twentyFour(d: Drawing) {
  const faces = [['8', 'diamond'], ['3', 'club'], ['7', 'heart'], ['2', 'spade']] as const;
  cards(d, faces.map(([rank, suit], i) => {
    const x = i - 1.5;
    return {
      transform: pose(vector(x * 1.345, 0.02 - x * x * 0.13, i * 0.22), -0.08, x * 0.115, -x * 0.162),
      rank, suit, color: i % 2 ? ivory : gold,
    };
  }), true);
}

function connectFour(d: Drawing, count: number) {
  const compact = count <= 2500;
  d.group(pose(vector(0, 0.04), 0, -Math.PI * 8 / 180), () => {
    const space = 0.64, width = 4.74, height = 4.08, radius = 0.223;
    const front = 0.18, back = -0.12;
    const face = tone(jade, 0.58);
    d.contour(roundedRectangle(width, height, 0.14, front), tone(gold, compact ? 1 : 0.87), compact ? 0.040 : 0.021);
    if (!compact) {
      d.contour(roundedRectangle(width - 0.15, height - 0.15, 0.09, front + 0.005), tone(jade, 0.78), 0.036);
      d.contour(roundedRectangle(width, height, 0.14, back), tone(amber, 0.63), 0.031);
    }
    const punched = (x: number, y: number) => {
      const dx = x - space * Math.max(-3, Math.min(3, Math.round(x / space)));
      const dy = y - space * (Math.max(-3, Math.min(2, Math.round(y / space - 0.5))) + 0.5);
      return Math.hypot(dx, dy) < radius + 0.019;
    };
    for (let i = 0; i < (compact ? 420 : 4400); i++) {
      const x = width * (d.random() - 0.5), y = height * (d.random() - 0.5);
      if (insideRoundRect(x, y, width, height, 0.14) && !punched(x, y)) {
        d.detail(vector(x, y, front), face, 'surface', 0.012);
      }
    }
    const foot = roundedRectangle(width + 0.29, 0.17, 0.075, 0.34);
    const footPath = (depth: number) => foot.map(([x, y, z]) => vector(x, y - height / 2 - 0.06, z + depth));
    if (!compact) d.contour(footPath(-0.58), tone(amber, 0.84), 0.025);
    d.contour(footPath(0), gold, compact ? 0.052 : 0.018);
    for (let i = 0; i < (compact ? 42 : 380); i++) {
      d.detail(vector((d.random() - 0.5) * (width + 0.22), -height / 2 + 0.025, -0.24 + 0.58 * d.random()),
        tone(amber, 0.65), 'surface');
    }
    const warm = new Set(['0,0', '1,1', '2,2', '3,3', '2,0', '5,0', '6,0']);
    const bright = new Set(['1,0', '2,1', '3,0', '3,1', '3,2', '4,0', '5,1']);
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 7; col++) {
        const x = (col - 3) * space, y = (row - 2.5) * space;
        const key = [col, row].join(',');
        const occupied = warm.has(key) || bright.has(key);
        if (compact) {
          const rim = circlePath(vector(x, y, front + 0.006), radius, true, 32);
          const rimColor = tone(silver, occupied ? 0.74 : 0.93);
          for (const point of rim) d.detail(point, rimColor, 'landmark', 0.004);
        } else {
          d.contour(circlePath(vector(x, y, front + 0.006), radius, true), tone(silver, 0.70), 0.022);
        }
        if (occupied) {
          const color = warm.has(key) ? gold : ivory;
          if (!compact) d.contour(circlePath(vector(x, y, front - 0.030), radius * 0.81, true), tone(color, 0.96), 0.021);
          const samples = compact ? 45 : 235;
          for (const [angle, radial] of diskSamples(d, samples)) {
            const r = radius * 0.78 * radial;
            d.detail(vector(x + r * Math.cos(angle), y + r * Math.sin(angle), front - 0.035),
              tone(color, (compact ? 0.98 : 0.78) - 0.15 * r / radius), 'glyph', 0.006);
          }
        } else {
          for (let i = 0; i < (compact ? 5 : 73); i++) {
            const angle = (0.38 + d.random()) * Math.PI;
            const z = front - 0.025 - (front - back - 0.045) * d.random();
            d.detail(vector(x + radius * Math.cos(angle), y + radius * Math.sin(angle), z),
              tone(jade, 0.49 + z * 0.44), 'surface', 0.012);
          }
        }
      }
    }
  });
}

function gem(d: Drawing, size: number, color: Tone, density: number) {
  const makeRing = (radius: number, y: number, rotation: number) => Array.from({ length: 8 }, (_, i) => {
    const a = i / 8 * tau + rotation;
    return vector(radius * Math.cos(a) * size, y * size, radius * Math.sin(a) * size);
  });
  const crown = makeRing(0.53, 0.49, Math.PI / 8);
  const belt = makeRing(1, 0.06, 0);
  const tip = vector(0, -0.98 * size, 0);
  const top = vector(0, 0.49 * size, 0);
  const vertices = [...crown, ...belt, tip, top];
  const edges = new Map<number, { first: number; next: number; faces: number }>();
  function facet(indices: [number, number, number], amount: number, shade: number) {
    const [firstIndex, secondIndex, thirdIndex] = indices;
    const a = vertices[firstIndex]!, b = vertices[secondIndex]!, c = vertices[thirdIndex]!;
    if (!d.facesCamera(a, b, c, vector(0, 0))) return;
    d.triangle(a, b, c, Math.round(density * amount), tone(color, shade));
    for (let j = 0; j < indices.length; j++) {
      const first = indices[j]!, next = indices[(j + 1) % indices.length]!;
      if (first === 17 || next === 17) continue;
      const key = Math.min(first, next) * vertices.length + Math.max(first, next);
      const existing = edges.get(key);
      if (existing) existing.faces++;
      else edges.set(key, { first, next, faces: 1 });
    }
  }
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    const light = [0.68, 0.51, 0.40, 0.53, 0.68, 0.43, 0.39, 0.59][i]!;
    facet([17, i, j], 0.58, 0.56);
    facet([i, i + 8, j + 8], 1, light);
    facet([i, j, j + 8], 0.76, light * 0.78);
    facet([i + 8, j + 8, 16], 1, light * 0.65);
  }
  for (const { first, next, faces } of edges.values()) {
    const a = vertices[first]!, b = vertices[next]!;
    const length = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const silhouette = faces === 1 && !(first < 8 && next < 8);
    const major = silhouette || (first < 8) === (next < 8);
    const count = Math.ceil(length * (d.compact ? 23 : 57));
    d.line(a, b, count, tone(color, silhouette ? 1 : major ? 0.84 : 0.69), silhouette ? 'landmark' : 'outline');
  }
}

function splendor(d: Drawing) {
  d.group(pose(vector(-0.25, 0.36), 0.28, 0.21, -0.10), () => gem(d, 1.98, ivory, 255));
  d.group(pose(vector(-2.03, -0.79, 0.73), 0.43, 0.45, 0.27), () => gem(d, 0.65, silver, 71));
  d.group(pose(vector(1.75, -1.03, 0.86), 0.48, -0.30, -0.18), () => gem(d, 0.89, gold, 109));
  d.group(pose(vector(2.06, 0.56, -0.27), 0.43, 0.45, 0.27), () => gem(d, 0.50, jade, 57));
}

function dotsAndBoxes(d: Drawing) {
  d.group(pose(vector(0, 0), 0.20, -0.20, -0.09), () => {
    const step = 0.88;
    const point = (x: number, y: number, z = 0) => vector((x - 2.5) * step, (y - 2) * step, z);
    const horizontal = new Set(['0,0', '2,0', '3,0', '0,1', '1,1', '2,1', '3,1', '1,2', '2,2', '4,2', '0,3', '1,3', '3,3', '4,3', '2,4', '3,4']);
    const vertical = new Set(['0,0', '1,0', '3,0', '4,0', '1,1', '2,1', '3,1', '5,1', '0,2', '1,2', '2,2', '4,2', '5,2', '2,3', '3,3', '4,3']);
    for (let x = 0; x < 6; x++) {
      for (let y = 0; y < 5; y++) {
        const key = [x, y].join(',');
        const h = horizontal.has(key), v = vertical.has(key);
        const placed = d.compact ? 42 : 119;
        const missing = d.compact ? 10 : 26;
        if (x < 5) d.line(point(x, y), point(x + 1, y), h ? placed : missing,
          h ? gold : tone(silver, 0.42), h ? 'landmark' : 'outline');
        if (y < 4) d.line(point(x, y), point(x, y + 1), v ? placed : missing,
          v ? silver : tone(silver, 0.42), v ? 'landmark' : 'outline');
        const origin = point(x, y, 0.025);
        for (const [angle, radial] of diskSamples(d, d.compact ? 22 : 80)) {
          const r = 0.075 * radial;
          d.detail(vector(origin[0] + r * Math.cos(angle), origin[1] + r * Math.sin(angle), origin[2]), ivory, 'landmark');
        }
      }
    }
    for (const [x, y] of [[0, 0], [3, 0], [1, 1], [2, 1], [4, 2], [3, 3]] as const) {
      const [a, b] = point(x, y);
      const margin = 0.09;
      d.rectangle(vector(a + margin, b + margin), vector(a + step - margin, b + margin),
        vector(a + step - margin, b + step - margin), vector(a + margin, b + step - margin), d.compact ? 94 : 295, tone(gold, 0.29));
    }
  });
}

function pawn(d: Drawing, x: number, z: number, color: Tone) {
  const levels: [number, number][] = [[0.0, 0.33], [0.08, 0.35], [0.16, 0.31], [0.23, 0.23], [0.39, 0.16], [0.61, 0.12],
    [0.70, 0.16], [0.78, 0.18], [0.86, 0.242], [1.02, 0.252], [1.16, 0.19], [1.25, 0.04]];
  for (let i = 1; i < levels.length; i++) {
    const [bottom, r0] = levels[i - 1]!, [top, r1] = levels[i]!;
    for (let j = 0; j < 222; j++) {
      const t = d.random(), a = d.random() * tau;
      const r = r0 + (r1 - r0) * t;
      d.detail(vector(x + r * Math.cos(a), bottom + (top - bottom) * t, z + r * Math.sin(a)),
        tone(color, 0.71 + 0.16 * Math.cos(a + 1.8)), 'glyph');
    }
    for (const angle of [0.48, 0.48 + Math.PI]) {
      d.line(vector(x + r0 * Math.cos(angle), bottom, z + r0 * Math.sin(angle)),
        vector(x + r1 * Math.cos(angle), top, z + r1 * Math.sin(angle)),
        d.compact ? 5 : 13, tone(color, 0.93), 'landmark');
    }
  }
  d.ring(vector(x, 0.085, z), 0.35, d.compact ? 30 : 76, color, 'landmark');
}

function quoridor(d: Drawing) {
  d.group(pose(vector(0, -0.16), 0.70, 0.48, -0.08), () => {
    board(d, 5.1, 9, false);
    pawn(d, -1.15, 0.49, ivory);
    pawn(d, 1.32, -1.08, jade);
    for (const [x, z, alongX] of [[-0.74, -0.60, 1], [0.98, 0.24, 0], [0.12, 1.17, 1], [-1.40, -0.84, 0], [0.11, -1.48, 1]] as const) {
      d.block(vector(x, 0.23, z), vector(alongX ? 1.0 : 0.095, 0.47, alongX ? 0.095 : 1.0), gold, 158, d.compact ? 10 : 31, 'landmark');
    }
  });
}

function crate(d: Drawing, center: Vector, size: number, color: Tone) {
  const [x, y, z] = center;
  const w = size / 2;
  d.block(center, [size, size, size], color, 365, d.compact ? 15 : 48, 'landmark');
  const braces: [Vector, Vector, Vector, Vector][] = [
    [vector(x - w, y - w, z + w), vector(x + w, y - w, z + w),
      vector(x + w, y + w, z + w), vector(x - w, y + w, z + w)],
    [vector(x + w, y - w, z + w), vector(x + w, y - w, z - w),
      vector(x + w, y + w, z - w), vector(x + w, y + w, z + w)],
    [vector(x - w, y - w, z - w), vector(x - w, y - w, z + w),
      vector(x - w, y + w, z + w), vector(x - w, y + w, z - w)],
  ];
  for (const [a, b, c, e] of braces) {
    if (!d.facesCamera(a, b, c, center)) continue;
    const samples = d.compact ? 23 : 61;
    d.line(lerp(a, c, 0.10), lerp(a, c, 0.90), samples, tone(color, 0.88), 'landmark');
    d.line(lerp(b, e, 0.10), lerp(b, e, 0.90), samples, tone(color, 0.80), 'landmark');
  }
  for (const offset of [-0.37, 0.37]) {
    d.line(vector(x - w * 0.86, y + w, z + offset * w), vector(x + w * 0.86, y + w, z + offset * w),
      d.compact ? 17 : 73, tone(color, 0.70));
  }
}

function sokoban(d: Drawing) {
  d.group(pose(vector(0, -0.48), 0.49, -0.41, -0.045), () => {
    d.block(vector(0, -0.87, 0), vector(5.45, 0.18, 3.86), amber, 210, 95);
    for (let i = -2; i <= 2; i++) d.line(vector(i, -0.77, -1.81), vector(i, -0.77, 1.81), 100, tone(amber, 0.60));
    for (let i = -1; i <= 1; i++) d.line(vector(-2.63, -0.77, i), vector(2.63, -0.77, i), 140, tone(amber, 0.60));
    crate(d, vector(-1.14, -0.05, -0.28), 1.43, gold);
    crate(d, vector(0.40, -0.05, -0.40), 1.43, amber);
    crate(d, vector(-1.14, 1.39, -0.28), 1.43, ivory);
    crate(d, vector(1.54, -0.20, 0.91), 1.16, gold);
    d.ring(vector(-0.22, -0.75, 1.12), 0.31, d.compact ? 42 : 120, silver, 'landmark');
  });
}

function lightsOut(d: Drawing) {
  d.group(pose(vector(0, 0), 0.83, 0.32, -0.10), () => {
    d.block(vector(0, -0.23, 0), vector(4.90, 0.36, 4.90), amber, d.compact ? 100 : 430, d.compact ? 35 : 122);
    d.block(vector(0, -0.47, 0), vector(4.88, 0.09, 4.88), tone(gold, 0.76),
      d.compact ? 30 : 94, d.compact ? 26 : 88);
    const on = new Set(['0,1', '1,1', '1,2', '2,1', '2,2', '3,2', '3,3', '4,3']);
    for (let x = 0; x < 5; x++) {
      for (let z = 0; z < 5; z++) {
        const lit = on.has([x, z].join(','));
        const px = (x - 2) * 0.91, pz = (z - 2) * 0.91;
        const height = lit ? 0.21 : 0.12;
        const half = 0.355;
        const capRadius = lit ? 0.238 : 0.183;
        const frameColor = lit ? tone(gold, 0.88) : tone(silver, 0.74);
        const samplePerSide = d.compact ? 8 : 21;
        const corners = [vector(px - half, height, pz - half), vector(px + half, height, pz - half),
          vector(px + half, height, pz + half), vector(px - half, height, pz + half)] as const;
        for (let side = 0; side < 4; side++) {
          d.line(corners[side]!, corners[(side + 1) % 4]!, samplePerSide, frameColor, 'landmark');
        }
        // Two facing sides suggest thickness. All the top-face edges have their own budget.
        const [a, , c, e] = corners;
        const lower = ([tx, , tz]: Vector) => vector(tx, -0.022, tz);
        const sideSamples = d.compact ? 13 : 80;
        const panelColor = tone(frameColor, 0.44);
        d.rectangle(c, e, lower(e), lower(c), sideSamples, panelColor);
        d.rectangle(e, a, lower(a), lower(e), sideSamples, tone(panelColor, 0.80));
        const topSamples = d.compact ? 21 : 154;
        for (let i = 0; i < topSamples; i++) {
          const dx = (2 * d.random() - 1) * half;
          const dz = (2 * d.random() - 1) * half;
          if (Math.hypot(dx, dz) > capRadius + 0.025) {
            d.detail(vector(px + dx, height, pz + dz), tone(panelColor, 0.78), 'surface');
          }
        }
        const capColor = lit ? ivory : tone(jade, 0.91);
        const capY = height + 0.043;
        const rimPoints = d.compact ? (lit ? 28 : 18) : (lit ? 62 : 45);
        d.ring(vector(px, capY, pz), capRadius, rimPoints, capColor, 'landmark');
        const capSamples = d.compact ? (lit ? 39 : 18) : (lit ? 147 : 76);
        for (const [angle, radial] of diskSamples(d, capSamples)) {
          const r = capRadius * 0.94 * radial;
          d.detail(vector(px + r * Math.cos(angle), capY + 0.018 * (1 - radial ** 2), pz + r * Math.sin(angle)),
            tone(capColor, lit ? 0.91 - radial * 0.14 : 0.43), 'glyph');
        }
      }
    }
  });
}

const drawGame: Record<LobbyGameId, (drawing: Drawing, count: number) => void> = {
  gomoku, 'texas-holdem': holdem, 'connect-four': connectFour, splendor, reversi,
  'dots-and-boxes': dotsAndBoxes, 'twenty-four': twentyFour, quoridor, sokoban, 'lights-out': lightsOut,
};

const cache = new Map<string, Cloud>();

function interleave(x: number) {
  x = (x | (x << 8)) & 0x00ff00ff;
  x = (x | (x << 4)) & 0x0f0f0f0f;
  x = (x | (x << 2)) & 0x33333333;
  return (x | (x << 1)) & 0x55555555;
}

function spatialIndex(position: Vector) {
  const x = Math.round((position[0] + 4) / 8 * 1023);
  const y = Math.round((position[1] + 3) / 6 * 1023);
  return interleave(x) | (interleave(y) << 1);
}

const features = ['outline', 'glyph', 'surface'] as const;

const featureRatios: Record<LobbyGameId, readonly [number, number]> = {
  gomoku: [0.28, 0.49],
  'texas-holdem': [0.38, 0.31],
  'connect-four': [0.43, 0.30],
  splendor: [0.39, 0],
  reversi: [0.27, 0.49],
  'dots-and-boxes': [0.25, 0],
  'twenty-four': [0.26, 0.42],
  quoridor: [0.18, 0.54],
  sokoban: [0.34, 0],
  'lights-out': [0.17, 0.49],
};

function reserveFeatures(dots: Dot[], count: number, [outline, glyph]: readonly [number, number]) {
  const landmarks = dots.filter((dot) => dot.feature === 'landmark');
  if (landmarks.length >= count) {
    return Array.from({ length: count }, (_, i) => landmarks[Math.floor((i + 0.5) * landmarks.length / count)]!);
  }
  const pools = features.map((feature) => dots.filter((dot) => dot.feature === feature));
  const remainingBudget = count - landmarks.length;
  const budget: Vector = [Math.round(remainingBudget * outline), Math.round(remainingBudget * glyph), 0];
  budget[2] = remainingBudget - budget[0] - budget[1];
  const quotas = pools.map((pool, i) => Math.min(pool.length, budget[i]!));
  let remaining = remainingBudget - quotas.reduce((sum, value) => sum + value, 0);
  for (const i of [2, 0, 1]) {
    const available = Math.min(remaining, pools[i]!.length - quotas[i]!);
    quotas[i] = quotas[i]! + available;
    remaining -= available;
  }
  // Each pool is in drawing order, so systematic sampling preserves the spacing
  // of repeated rims and contours before the final spatial sort for morphing.
  return landmarks.concat(pools.flatMap((pool, i) => {
    const quota = quotas[i]!;
    return Array.from({ length: quota }, (_, j) => pool[Math.floor((j + 0.5) * pool.length / quota)]!);
  }));
}

export function makeCloud(game: LobbyGameId, count: number): Cloud {
  const key = game + '/' + count;
  const existing = cache.get(key);
  if (existing) return existing;

  const drawing = new Drawing(count <= 2500);
  drawGame[game](drawing, count);
  const min: Vector = [Infinity, Infinity, Infinity];
  const max: Vector = [-Infinity, -Infinity, -Infinity];
  for (const { position } of drawing.dots) {
    for (const axis of axes) {
      min[axis] = Math.min(min[axis], position[axis]);
      max[axis] = Math.max(max[axis], position[axis]);
    }
  }
  const center = vector((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
  const scale = Math.min(6.66 / (max[0] - min[0]), 4.85 / (max[1] - min[1]));
  const ratios = game === 'connect-four' && count <= 2500
    ? [0.26, 0.545] as const : featureRatios[game];
  const dots = reserveFeatures(drawing.dots, count, ratios);
  const sorted = dots.map(({ position, color }) => {
    const p = vector((position[0] - center[0]) * scale, (position[1] - center[1]) * scale, (position[2] - center[2]) * scale);
    return { p, color, index: spatialIndex(p) };
  }).sort((a, b) => a.index - b.index);

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const dot = sorted[i]!;
    positions.set(dot.p, i * 3);
    colors.set(dot.color, i * 3);
  }
  const cloud = { positions, colors };
  cache.set(key, cloud);
  return cloud;
}
