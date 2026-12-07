import type { LobbyGameId } from './lobby-games';

type Vector = [x: number, y: number, z: number];
type Tone = [r: number, g: number, b: number];
type Dot = { position: Vector; color: Tone };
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

  point(position: Vector, color: Tone, jitter = 0.016) {
    const scatter = () => (this.random() - 0.5) * jitter;
    this.dots.push({
      position: this.transform([position[0] + scatter(), position[1] + scatter(), position[2] + scatter()]),
      color: tone(color, 0.60 + this.random() * 0.40),
    });
  }

  line(a: Vector, b: Vector, count: number, color: Tone, jitter = 0.025) {
    for (let i = 0; i < count; i++) this.point(lerp(a, b, (i + this.random()) / count), color, jitter);
  }

  triangle(a: Vector, b: Vector, c: Vector, count: number, color: Tone) {
    for (let i = 0; i < count; i++) {
      const across = Math.sqrt(this.random());
      this.point(lerp(a, lerp(b, c, this.random()), across), color);
    }
  }

  rectangle(a: Vector, b: Vector, c: Vector, d: Vector, count: number, color: Tone) {
    this.triangle(a, b, c, Math.floor(count / 2), color);
    this.triangle(a, d, c, Math.ceil(count / 2), color);
  }

  block(center: Vector, [width, height, depth]: Vector, color: Tone, fill: number, outline: number) {
    const [x, y, z] = center;
    const coordinate = (i: number) => vector(
      x + (i & 1 ? 0.5 : -0.5) * width,
      y + (i & 2 ? 0.5 : -0.5) * height,
      z + (i & 4 ? 0.5 : -0.5) * depth,
    );
    const faces = [[4, 5, 7, 6, 0.64], [0, 4, 6, 2, 0.37], [2, 3, 7, 6, 0.82], [1, 3, 7, 5, 0.46]] as const;
    for (const [a, b, c, d, light] of faces) {
      this.rectangle(coordinate(a), coordinate(b), coordinate(c), coordinate(d), fill, tone(color, light));
    }
    for (let i = 0; i < 8; i++) {
      for (const axis of [1, 2, 4]) {
        if (!(i & axis)) this.line(coordinate(i), coordinate(i | axis), outline, color);
      }
    }
  }

  ring(center: Vector, radius: number, count: number, color: Tone) {
    const [x, y, z] = center;
    for (let i = 0; i < count; i++) {
      const angle = tau * (i + this.random()) / count;
      this.point(vector(x + radius * Math.cos(angle), y, z + radius * Math.sin(angle)), color, 0.024);
    }
  }

  disk(center: Vector, radius: number, height: number, count: number, face: Tone, rim: Tone) {
    const [x, y, z] = center;
    for (let i = 0; i < count; i++) {
      const angle = this.random() * tau;
      const r = radius * Math.sqrt(this.random());
      const px = r * Math.cos(angle);
      const pz = r * Math.sin(angle);
      const lift = height * Math.sqrt(1 - (r / radius) ** 2);
      this.point(vector(x + px, y + lift, z + pz), tone(face, 0.86 - px * 0.14 - pz * 0.17));
    }
    this.ring(center, radius, Math.ceil(count / 3), rim);
    this.ring(vector(x, y - height * 0.5, z), radius * 0.96, Math.ceil(count / 6), tone(rim, 0.66));
  }
}

function board(d: Drawing, size: number, divisions: number, intersections: boolean) {
  d.block(vector(0, -0.20, 0), vector(size, 0.40, size), amber, 310, 95);
  d.block(vector(0, -0.43, 0), vector(size * 0.98, 0.09, size * 0.98), gold, 85, 70);
  const inset = size / 2 - 0.11;
  for (const v of [-inset, inset]) {
    d.line(vector(-inset, 0.025, v), vector(inset, 0.025, v), 125, gold);
    d.line(vector(v, 0.025, -inset), vector(v, 0.025, inset), 125, gold);
  }
  const playable = size / 2 - 0.34;
  const lines = intersections ? divisions - 1 : divisions;
  for (let i = 0; i <= lines; i++) {
    const p = (2 * i / lines - 1) * playable;
    d.line(vector(-playable, 0.03, p), vector(playable, 0.03, p), 145, amber, 0.048);
    d.line(vector(p, 0.03, -playable), vector(p, 0.03, playable), 145, amber, 0.048);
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
      for (const z of [3, 7, 11]) d.ring(vector(cell(x), 0.035, cell(z)), 0.035, 30, gold);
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

const glyphs = {
  A: [[[0, 0], [0.5, 1], [1, 0]], [[0.25, 0.42], [0.75, 0.42]]],
  K: [[[0, 0], [0, 1]], [[1, 1], [0, 0.5], [1, 0]]],
  '8': [[[0.5, 0.50], [0.09, 0.62], [0.03, 0.82], [0.23, 0.98], [0.75, 0.98], [0.94, 0.82], [0.91, 0.63], [0.5, 0.5], [0.11, 0.39], [0, 0.20], [0.21, 0.02], [0.78, 0.02], [1, 0.19], [0.9, 0.39], [0.5, 0.5]]],
  '7': [[[0, 1], [1, 1], [0.25, 0]]],
  '3': [[[0, 0.95], [0.74, 0.98], [0.95, 0.79], [0.74, 0.57], [0.39, 0.54], [0.77, 0.51], [1, 0.28], [0.88, 0.11], [0.66, 0.02], [0.12, 0.04], [0, 0.15]]],
  '2': [[[0, 0.80], [0.15, 0.96], [0.78, 0.98], [1, 0.81], [0.96, 0.65], [0, 0.15], [0, 0], [1, 0]]],
} satisfies Record<string, [number, number][][]>;

type CardRank = keyof typeof glyphs;

function rank(d: Drawing, value: CardRank, x: number, y: number, size: number, color: Tone) {
  for (const path of glyphs[value]) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1]!;
      const b = path[i]!;
      const start = vector(x + a[0] * size * 0.67, y + a[1] * size, 0.075);
      const end = vector(x + b[0] * size * 0.67, y + b[1] * size, 0.075);
      d.line(start, end, Math.ceil(140 * Math.hypot(end[0] - start[0], end[1] - start[1])), color, 0.032);
    }
  }
}

function suit(d: Drawing, type: 'spade' | 'diamond' | 'heart' | 'club', center: Vector, size: number, color: Tone) {
  const [x, y, z] = center;
  const diamond = (u: number, v: number) => Math.abs(u) + Math.abs(v) * 0.75 < 0.73;
  const heart = (u: number, v: number) => {
    const a = u * 1.2, b = v * 1.14 + 0.13;
    return (a * a + b * b - 1) ** 3 - a * a * b ** 3 < 0;
  };
  const circle = (u: number, v: number, a: number, b: number) => (u - a) ** 2 + (v - b) ** 2 < 0.35 ** 2;
  for (let i = 0; i < 2500; i++) {
    const u = d.random() * 2 - 1, v = d.random() * 2 - 1;
    const stem = v < -0.12 && v > -0.72 && Math.abs(u) < 0.10 + (-v) ** 3 * 0.38;
    const inside = type === 'diamond' ? diamond(u, v)
      : type === 'heart' ? heart(u, v)
      : type === 'spade' ? (v > -0.4 && heart(u, -v)) || stem
      : circle(u, v, 0, 0.34) || circle(u, v, -0.27, -0.03) || circle(u, v, 0.27, -0.03) || stem;
    if (inside) d.point(vector(x + u * size, y + v * size, z), color, 0.024);
  }
}

function card(d: Drawing, value: CardRank, kind: 'spade' | 'diamond' | 'heart' | 'club', color: Tone, numbersOnly = false) {
  const width = 1.70, height = 2.53, radius = 0.12;
  const hw = width / 2, hh = height / 2;
  const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]] as const;
  for (const [index, [sx, sy]] of corners.entries()) {
    for (let i = 0; i < 38; i++) {
      const angle = index * tau / 4 + i / 38 * tau / 4;
      d.point(vector(sx * (hw - radius) + radius * Math.cos(angle), sy * (hh - radius) + radius * Math.sin(angle), 0.045), color, 0.025);
    }
    d.line(vector(sx * hw, -hh + radius, 0.045), vector(sx * hw, hh - radius, 0.045), 112, color, 0.025);
    d.line(vector(-hw + radius, sy * hh, 0.045), vector(hw - radius, sy * hh, 0.045), 100, color, 0.025);
  }
  d.rectangle(vector(-hw + 0.1, -hh + 0.1), vector(hw - 0.1, -hh + 0.1),
    vector(hw - 0.1, hh - 0.1), vector(-hw + 0.1, hh - 0.1), 350, tone(color, 0.30));
  rank(d, value, -0.68, 0.68, 0.45, color);
  if (numbersOnly) {
    rank(d, value, -0.26, -0.39, 0.78, color);
    suit(d, kind, vector(0.30, -0.83, 0.075), 0.13, tone(color, 0.80));
  } else {
    suit(d, kind, vector(0.03, -0.13, 0.075), 0.58, color);
    suit(d, kind, vector(-0.54, 0.55, 0.075), 0.12, tone(color, 0.72));
  }
}

function holdem(d: Drawing) {
  d.group(pose(vector(-0.73, 0.43, -0.30), -0.09, -0.24, 0.27), () => card(d, 'A', 'spade', ivory));
  d.group(pose(vector(0.84, 0.47, 0.12), -0.10, 0.21, -0.20), () => card(d, 'K', 'heart', gold));
  d.group(pose(vector(0.18, -1.12, 0.51), 0.55, -0.15), () => {
    for (const [x, z, count] of [[-1.34, 0.31, 4], [0.17, 0.66, 7], [1.45, 0.33, 3]] as const) {
      for (let i = 0; i < count; i++) {
        const y = i * 0.105;
        d.ring(vector(x, y, z), 0.395, 155, i % 2 ? amber : gold);
        for (let tick = 0; tick < 9; tick++) {
          const angle = tick * tau / 9;
          const px = x + 0.397 * Math.cos(angle), pz = z + 0.397 * Math.sin(angle);
          d.line(vector(px, y - 0.015, pz), vector(px, y + 0.085, pz), 9, ivory);
        }
      }
      d.disk(vector(x, count * 0.105, z), 0.39, 0.036, 210, amber, ivory);
      d.ring(vector(x, count * 0.105 + 0.03, z), 0.29, 115, gold);
    }
  });
}

function twentyFour(d: Drawing) {
  const cards = [['8', 'diamond'], ['3', 'club'], ['7', 'heart'], ['2', 'spade']] as const;
  for (const [i, [value, suit]] of cards.entries()) {
    const x = i - 1.5;
    d.group(pose(vector(x * 1.21, 0.25 - x * x * 0.17, i * 0.13), -0.1, x * 0.15, -x * 0.17),
      () => card(d, value, suit, i % 2 ? ivory : gold, true));
  }
}

function connectFour(d: Drawing) {
  d.group(pose(vector(0, 0.04), -0.12, -0.30, -0.055), () => {
    const space = 0.64, width = 4.72, height = 4.04, radius = 0.224;
    d.block(vector(0, -height / 2 - 0.12, 0.02), vector(width + 0.34, 0.20, 0.79), gold, 180, 93);
    const punched = (x: number, y: number) => {
      const dx = x - space * Math.round(x / space);
      const dy = y - space * (Math.round(y / space - 0.5) + 0.5);
      return Math.abs(x) < space * 3.45 && Math.abs(y) < space * 2.94 && Math.hypot(dx, dy) < radius;
    };
    for (let i = 0; i < 5700; i++) {
      const x = width * (d.random() - 0.5), y = height * (d.random() - 0.5);
      if (!punched(x, y)) d.point(vector(x, y, 0.14), tone(jade, 0.58), 0.022);
    }
    const corners = [vector(-width / 2, -height / 2, 0.15), vector(width / 2, -height / 2, 0.15),
      vector(width / 2, height / 2, 0.15), vector(-width / 2, height / 2, 0.15)];
    for (let i = 0; i < 4; i++) d.line(corners[i]!, corners[(i + 1) % 4]!, 225, amber);
    const warm = new Set(['0,0', '1,1', '2,2', '3,3', '2,0', '5,0', '6,0']);
    const bright = new Set(['1,0', '2,1', '3,0', '3,1', '3,2', '4,0', '5,1']);
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 7; col++) {
        const key = [col, row].join(',');
        d.group(pose(vector((col - 3) * space, (row - 2.5) * space, 0.14), Math.PI / 2), () => {
          d.ring(vector(0, 0, 0), radius, 125, tone(silver, 0.72));
          d.ring(vector(0, -0.075, 0), radius * 0.9, 47, tone(jade, 0.58));
          if (warm.has(key) || bright.has(key)) {
            const color = warm.has(key) ? gold : silver;
            d.disk(vector(0, 0.02, 0), radius * 0.85, 0.022, 220, color, color);
          }
        });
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
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    const light = [0.74, 0.60, 0.45, 0.54, 0.79, 0.48, 0.47, 0.70][i]!;
    const crownStart = crown[i]!, crownEnd = crown[j]!;
    const beltStart = belt[i]!, beltEnd = belt[j]!;
    d.triangle(top, crownStart, crownEnd, Math.round(density * 0.44), tone(color, 0.72));
    d.triangle(crownStart, beltStart, beltEnd, density, tone(color, light));
    d.triangle(crownStart, crownEnd, beltEnd, Math.round(density * 0.7), tone(color, light * 0.75));
    d.triangle(beltStart, beltEnd, tip, density, tone(color, light * 0.70));
    d.line(crownStart, crownEnd, Math.ceil(density * 0.32), color);
    d.line(crownStart, beltStart, Math.ceil(density * 0.38), color);
    d.line(crownStart, beltEnd, Math.ceil(density * 0.33), tone(color, 0.80));
    d.line(beltStart, beltEnd, Math.ceil(density * 0.48), color);
    d.line(beltStart, tip, Math.ceil(density * 0.56), color);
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
        if (x < 5) d.line(point(x, y), point(x + 1, y), h ? 205 : 21, h ? gold : slate, h ? 0.045 : 0.015);
        if (y < 4) d.line(point(x, y), point(x, y + 1), v ? 205 : 21, v ? silver : slate, v ? 0.045 : 0.015);
        const origin = point(x, y, 0.024);
        for (let i = 0; i < 105; i++) {
          const a = d.random() * tau, r = 0.074 * Math.sqrt(d.random());
          d.point(vector(origin[0] + r * Math.cos(a), origin[1] + r * Math.sin(a), origin[2]), ivory);
        }
      }
    }
    for (const [x, y] of [[0, 0], [3, 0], [1, 1], [2, 1], [4, 2], [3, 3]] as const) {
      const [a, b] = point(x, y);
      const margin = 0.09;
      d.rectangle(vector(a + margin, b + margin), vector(a + step - margin, b + margin),
        vector(a + step - margin, b + step - margin), vector(a + margin, b + step - margin), 180, tone(gold, 0.46));
    }
  });
}

function pawn(d: Drawing, x: number, z: number, color: Tone) {
  const levels = [[0.0, 0.33], [0.08, 0.35], [0.16, 0.31], [0.23, 0.23], [0.39, 0.16], [0.61, 0.12],
    [0.70, 0.16], [0.78, 0.18], [0.86, 0.242], [1.02, 0.252], [1.16, 0.19], [1.25, 0.04]] as const;
  for (let i = 1; i < levels.length; i++) {
    const [bottom, r0] = levels[i - 1]!, [top, r1] = levels[i]!;
    for (let j = 0; j < 222; j++) {
      const t = d.random(), a = d.random() * tau;
      const r = r0 + (r1 - r0) * t;
      d.point(vector(x + r * Math.cos(a), bottom + (top - bottom) * t, z + r * Math.sin(a)), tone(color, 0.78 + 0.18 * Math.cos(a + 1.8)));
    }
  }
  d.ring(vector(x, 0.085, z), 0.35, 154, color);
}

function quoridor(d: Drawing) {
  d.group(pose(vector(0, -0.16), 0.70, 0.48, -0.08), () => {
    board(d, 5.1, 9, false);
    pawn(d, -1.15, 0.49, ivory);
    pawn(d, 1.32, -1.08, jade);
    for (const [x, z, alongX] of [[-0.74, -0.60, 1], [0.98, 0.24, 0], [0.12, 1.17, 1], [-1.40, -0.84, 0], [0.11, -1.48, 1]] as const) {
      d.block(vector(x, 0.23, z), vector(alongX ? 1.0 : 0.095, 0.47, alongX ? 0.095 : 1.0), gold, 158, 38);
    }
  });
}

function crate(d: Drawing, center: Vector, size: number, color: Tone) {
  const [x, y, z] = center;
  const w = size / 2;
  d.block(center, [size, size, size], color, 365, 128);
  for (const sign of [-1, 1]) {
    const v = vector(x + sign * w, y + w * 0.84, z + w * 0.86);
    d.line(v, vector(x + sign * w, y - w * 0.84, z - w * 0.86), 134, color, 0.046);
    d.line(vector(x + sign * w, y - w * 0.84, z + w * 0.86), vector(x + sign * w, y + w * 0.84, z - w * 0.86), 134, color, 0.046);
    d.line(vector(x + w * 0.84, y + sign * w * 0.84, z + w), vector(x - w * 0.84, y - sign * w * 0.84, z + w), 151, color, 0.047);
  }
  for (const offset of [-0.42, 0.42]) {
    d.line(vector(x - w * 0.88, y + w, z + offset * w), vector(x + w * 0.88, y + w, z + offset * w), 145, tone(color, 0.81));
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
    d.ring(vector(-0.22, -0.75, 1.12), 0.31, 154, silver);
  });
}

function lightsOut(d: Drawing) {
  d.group(pose(vector(0, 0), 0.83, 0.32, -0.10), () => {
    d.block(vector(0, -0.25, 0), vector(4.95, 0.44, 4.95), amber, 260, 128);
    d.block(vector(0, -0.49, 0), vector(4.91, 0.075, 4.91), gold, 180, 112);
    const on = new Set(['0,1', '1,1', '1,2', '2,1', '2,2', '3,2', '3,3', '4,3']);
    for (let x = 0; x < 5; x++) {
      for (let z = 0; z < 5; z++) {
        const lit = on.has([x, z].join(','));
        const px = (x - 2) * 0.91, pz = (z - 2) * 0.91;
        d.block(vector(px, 0.09 + (lit ? 0.09 : 0), pz), vector(0.75, lit ? 0.34 : 0.18, 0.75),
          lit ? gold : jade, lit ? 82 : 37, lit ? 29 : 19);
        d.disk(vector(px, lit ? 0.36 : 0.19, pz), 0.23, 0.035, lit ? 289 : 85,
          lit ? ivory : slate, lit ? ivory : jade);
        if (lit) d.ring(vector(px, 0.36, pz), 0.28, 88, gold);
      }
    }
  });
}

const drawGame: Record<LobbyGameId, (drawing: Drawing) => void> = {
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

export function makeCloud(game: LobbyGameId, count: number): Cloud {
  const key = game + '/' + count;
  const existing = cache.get(key);
  if (existing) return existing;

  const drawing = new Drawing();
  drawGame[game](drawing);
  const min: Vector = [Infinity, Infinity, Infinity];
  const max: Vector = [-Infinity, -Infinity, -Infinity];
  for (const { position } of drawing.dots) {
    for (const axis of [0, 1, 2] as const) {
      min[axis] = Math.min(min[axis], position[axis]);
      max[axis] = Math.max(max[axis], position[axis]);
    }
  }
  const center = vector((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
  const scale = Math.min(6.66 / (max[0] - min[0]), 4.85 / (max[1] - min[1]));
  const sorted = drawing.dots.map(({ position, color }) => {
    const p = vector((position[0] - center[0]) * scale, (position[1] - center[1]) * scale, (position[2] - center[2]) * scale);
    return { p, color, index: spatialIndex(p) };
  }).sort((a, b) => a.index - b.index);

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const dot = sorted[Math.floor((i + drawing.random()) / count * sorted.length)]!;
    positions.set(dot.p, i * 3);
    colors.set(dot.color, i * 3);
  }
  const cloud = { positions, colors };
  cache.set(key, cloud);
  return cloud;
}
