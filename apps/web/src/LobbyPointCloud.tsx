import { useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import * as THREE from 'three';
import type { LobbyGameId } from './lobby-games';
import { makeCloud } from './lobby-cloud-geometry';
import { sceneDuration } from './lobby-transition';
import type { SceneTransition } from './lobby-transition';

export type PointCloudControl = {
  select: (game: LobbyGameId, transition: SceneTransition) => void;
  settle: () => void;
};

const tau = 2 * Math.PI;
const desktopPoints = 8000;
const compactPoints = 2500;
const compactQuery = '(max-width: 720px), (max-height: 540px)';
const reducedQuery = '(prefers-reduced-motion: reduce)';

// The next layout effect can claim this canvas within the same commit.
// Dispose it in the next microtask if the destination isn't a waiting room.
type Departure = {
  surface: ReturnType<typeof createSurface>;
  lobby: ReturnType<typeof captureLobby>;
  bounds: DOMRect; worldPerPixel: number; dotSize: number; orbitClock: number;
};
let departure: Departure | null = null;
const travelMs = 660;

// Keep a non-interactive copy of the outgoing type and background just long
// enough for them to fade underneath the live canvas. Never copy a dialog.
function captureLobby(host: HTMLElement) {
  const lobby = host.closest<HTMLElement>('.point-lobby');
  if (!lobby || document.querySelector('.point-lobby-backdrop')) return null;
  const bounds = lobby.getBoundingClientRect();
  const copy = lobby.cloneNode(true) as HTMLElement;
  copy.querySelector('.point-cloud')?.remove();
  copy.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  copy.classList.add('leaving-lobby');
  copy.style.width = bounds.width + 'px';
  copy.style.height = bounds.height + 'px';
  return { copy, bounds };
}

function placeLobby(snapshot: ReturnType<typeof captureLobby>, host: HTMLElement, target: DOMRect) {
  if (!snapshot) return;
  const { copy, bounds } = snapshot;
  copy.style.left = (bounds.left - target.left) + 'px';
  copy.style.top = (bounds.top - target.top) + 'px';
  if (!copy.isConnected) host.prepend(copy);
}

function glide(canvas: HTMLCanvasElement, shell: HTMLElement | null, dx: number, dy: number, t: number) {
  // Peak speed comes about a third of the way in. Ease out without bouncing.
  const u = 1 - (1 - t) ** 3 * (1 + 3 * t);
  const arc = 4 * u * (1 - u);
  const lift = Math.min(31, Math.hypot(dx, dy) * .068) * arc;
  shell?.style.setProperty('--arrival', u.toFixed(4));
  canvas.style.translate = (dx * (1 - u)) + 'px ' + (dy * (1 - u) - lift) + 'px';
  return { u, arc };
}

function resample(source: Float32Array, count: number) {
  const buffer = new Float32Array(count * 3);
  const ratio = source.length / (count * 3);
  for (let i = 0; i < count; i++) {
    const from = Math.floor(i * ratio) * 3;
    buffer.set(source.subarray(from, from + 3), i * 3);
  }
  return buffer;
}

const vertexShader = /* glsl */ `
  attribute vec3 dotColor;
  attribute float grain;
  varying vec3 tint;
  varying float opacity;
  uniform float pixelScale;
  uniform float brightness;
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * view;
    gl_PointSize = (1.15 + grain * 1.65) * pixelScale;
    tint = dotColor * brightness * (1.10 + smoothstep(-11.6, -8.4, view.z) * 0.15);
    opacity = 0.66 + grain * 0.32;
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 tint;
  varying float opacity;
  void main() {
    float radius = length(gl_PointCoord - 0.5) * 2.0;
    float alpha = 1.0 - smoothstep(0.41, 1.0, radius);
    if (alpha < 0.06) discard;
    gl_FragColor = vec4(tint, alpha * opacity);
  }
`;

function dotSeed(index: number) {
  const number = Math.sin(index * 17.1327 + 2.8) * 14375.8321;
  return number - Math.floor(number);
}

function pointCount(compact: boolean, waiting: boolean, pokerTable: boolean) {
  // The lounge gives the model a smaller fraction of the screen. Keep the
  // fine board edges and facets when downsampling it into a narrow column.
  if (compact) return waiting && !pokerTable ? 4_800 : compactPoints;
  return pokerTable ? 12_000 : desktopPoints;
}

function model(game: LobbyGameId, count: number, pokerTable: boolean) {
  const source = makeCloud(game, count);
  if (!pokerTable) return source;
  // A warmer brass and ivory palette without modifying the lobby cache.
  const colors = source.colors.slice();
  for (let i = 0; i < colors.length; i += 3) {
    const warm = colors[i + 1]! < colors[i]! * .815;
    const value = Math.min(1, colors[i]! * 1.14);
    colors[i] = value;
    colors[i + 1] = value * (warm ? .756 : .92);
    colors[i + 2] = value * (warm ? .402 : .73);
  }
  return { positions: source.positions, colors };
}

function frame(width: number, height: number, pokerTable: boolean) {
  const aspect = width / height;
  const viewHeight = pokerTable ? Math.max(5.77, 6.1 / aspect) : Math.max(5.66, 7.72 / aspect);
  return { viewWidth: viewHeight * aspect, viewHeight };
}

function createSurface() {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', {
    alpha: true, antialias: false, powerPreference: 'low-power', preserveDrawingBuffer: true,
  });
  if (!context) throw new Error('WebGL 2 unavailable');
  const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true });
  renderer.setClearColor(0, 0);
  const pixelScale = { value: 1 };
  const brightness = { value: 1 };
  const material = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { pixelScale, brightness },
    vertexShader, fragmentShader,
  });

  return { canvas, renderer, material, pixelScale, brightness,
    dispose() { material.dispose(); renderer.dispose(); } };
}

function createStage(host: HTMLDivElement, selected: LobbyGameId, waiting: boolean, onLoss: () => void) {
  const pokerTable = waiting && selected === 'texas-holdem';
  const compact = window.matchMedia(compactQuery);
  const reduced = window.matchMedia(reducedQuery);
  let origin = waiting && !document.hidden && !reduced.matches ? departure : null;
  const surface = origin?.surface ?? createSurface();
  if (origin) departure = null;
  const { canvas, renderer, material, pixelScale, brightness } = surface;
  host.append(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-4, 4, 3, -3, 0.1, 35);
  camera.position.z = 10;
  material.depthTest = material.depthWrite = !pokerTable;
  const lounge = host.closest<HTMLElement>('.game-lounge');
  const shell = host.closest<HTMLElement>('.cloud-waiting');
  let elapsedTravel = 0;
  let dx = 0, dy = 0, dotSize = 0;
  let game = selected;
  const budget = () => pointCount(compact.matches, waiting, pokerTable);
  let capacity = budget();
  let geometry = new THREE.BufferGeometry();
  const loadCloud = () => model(game, capacity, pokerTable);
  let target = loadCloud();
  let positions = target.positions.slice();
  let colors = target.colors.slice();
  let startPositions = positions;
  let startColors = colors;
  let transition: SceneTransition | null = null;
  const startRotation = { x: 0, y: 0 };
  let orbitClock = origin?.orbitClock ?? 0;
  let worldPerPixel = 0;
  let lastFrame = 0;
  let raf = 0;
  let width = 0;
  let height = 0;
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);

  function createAttributes() {
    geometry.dispose();
    geometry = new THREE.BufferGeometry();
    const grain = Float32Array.from({ length: capacity }, (_, i) => dotSeed(i));
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('dotColor', new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('grain', new THREE.BufferAttribute(grain, 1));
    points.geometry = geometry;
  }

  function poseAt(progress: number) {
    if (reduced.matches) {
      points.rotation.set(0, 0, 0);
      points.position.y = 0;
      brightness.value = 1;
      return;
    }
    const grid = game === 'connect-four';
    const yaw = grid ? Math.sin(orbitClock * tau / 12000) * (2 * Math.PI / 180) : Math.sin(orbitClock / 4800) * 0.074;
    const pitch = grid ? 0 : Math.sin(orbitClock / 6600) * 0.034;
    const eased = progress * progress * (3 - 2 * progress);
    points.rotation.y = startRotation.y + (yaw - startRotation.y) * eased;
    points.rotation.x = startRotation.x + (pitch - startRotation.x) * eased;
    points.position.y = Math.sin(orbitClock * tau / 9600) * 1.9 * worldPerPixel;
    brightness.value = 1 + Math.sin(orbitClock * tau / 10800) * 0.054;
  }

  function draw() {
    if (!width || !height || document.hidden) return;
    renderer.render(scene, camera);
  }

  function blend(progress: number) {
    const eased = progress * progress * (3 - 2 * progress);
    const arch = Math.sin(Math.PI * progress);
    const swirling = arch * (0.57 + 0.35 * Math.sin(Math.PI * progress));
    const grain = geometry.getAttribute('grain').array;
    for (let i = 0; i < capacity; i++) {
      const p = i * 3;
      const x = startPositions[p]!, y = startPositions[p + 1]!, z = startPositions[p + 2]!;
      const seed = grain[i]!;
      const direction = seed * 2 - 1;
      const curl = swirling * direction;
      const spread = arch * (0.15 + seed * 0.20);
      positions[p] = x + (target.positions[p]! - x) * eased + y * curl * 0.58 + x * spread * 0.27;
      positions[p + 1] = y + (target.positions[p + 1]! - y) * eased - x * curl * 0.36 + Math.sin(x + seed * 8) * spread;
      positions[p + 2] = z + (target.positions[p + 2]! - z) * eased + curl * 0.65;
      for (let channel = p; channel < p + 3; channel++) {
        colors[channel] = startColors[channel]! + (target.colors[channel]! - startColors[channel]!) * eased;
      }
    }
    geometry.getAttribute('position').needsUpdate = true;
    geometry.getAttribute('dotColor').needsUpdate = true;
  }

  function endArrival() {
    if (!origin) return;
    origin.lobby?.copy.remove();
    origin = null;
    lounge?.removeAttribute('data-arriving');
    shell?.style.removeProperty('--arrival');
    canvas.style.removeProperty('translate');
    canvas.style.removeProperty('width');
    canvas.style.removeProperty('height');
    camera.zoom = 1;
    resize();
  }

  function travel(t: number) {
    if (!origin) return;
    const { u, arc } = glide(canvas, shell, dx, dy, t);
    if (u >= .36 && origin.lobby) {
      origin.lobby.copy.remove();
      origin.lobby = null;
    }
    camera.zoom = THREE.MathUtils.lerp(worldPerPixel / origin.worldPerPixel, 1, u);
    camera.updateProjectionMatrix();
    pixelScale.value = THREE.MathUtils.lerp(origin.dotSize, dotSize, u);
    poseAt(1);
    // Bank gently as a single solid board. No particle displacement.
    points.rotation.y -= THREE.MathUtils.clamp(dx / 8800, -.058, .058) * arc;
    points.position.y /= camera.zoom;
  }

  function advance(now: number) {
    if (origin) {
      const t = elapsedTravel / travelMs;
      if (t >= 1) endArrival();
      else travel(t);
      return;
    }
    if (!transition) {
      poseAt(1);
      return;
    }
    const elapsed = Math.min(sceneDuration, Math.max(0, now - transition.startedAt));
    blend(elapsed / sceneDuration);
    poseAt(elapsed / sceneDuration);
    transition.update(elapsed);
    if (elapsed === sceneDuration) transition = null;
  }

  function animate(now: number) {
    raf = 0;
    if (document.hidden || reduced.matches) return;
    const delta = lastFrame ? now - lastFrame : 0;
    lastFrame = now;
    if (origin) elapsedTravel += Math.min(delta, 80);
    orbitClock += Math.min(delta, 48);
    advance(now);
    draw();
    raf = requestAnimationFrame(animate);
  }

  function startLoop() {
    if (!raf && !document.hidden && !reduced.matches) {
      lastFrame = 0;
      raf = requestAnimationFrame(animate);
    }
  }

  function stopLoop() {
    cancelAnimationFrame(raf);
    raf = 0;
    lastFrame = 0;
  }

  function settle() {
    endArrival();
    if (transition) {
      blend(1);
      const current = transition;
      transition = null;
      current.update(sceneDuration);
    }
    poseAt(1);
    draw();
  }

  function syncVisibility() {
    if (document.hidden) stopLoop();
    else {
      settle();
      startLoop();
    }
  }

  function syncMotion() {
    if (reduced.matches) {
      stopLoop();
      settle();
    } else {
      orbitClock = 0;
      startLoop();
    }
  }

  function resize() {
    const rect = host.getBoundingClientRect();
    width = rect.width;
    height = rect.height;
    if (!width || !height) return;
    if (capacity !== budget()) {
      if (origin) return endArrival();
      capacity = budget();
      target = loadCloud();
      positions = target.positions.slice();
      colors = target.colors.slice();
      if (transition) {
        startPositions = resample(startPositions, capacity);
        startColors = resample(startColors, capacity);
      }
      createAttributes();
      advance(performance.now());
    }
    const { viewHeight } = frame(width, height, pokerTable);
    worldPerPixel = viewHeight / height;
    // Move a model-sized surface, keeping full resolution at both endpoints.
    const w = origin ? Math.max(width, origin.bounds.width) : width;
    const h = origin ? Math.max(height, origin.bounds.height) : height;
    if (origin) {
      dx = origin.bounds.left + origin.bounds.width / 2 - rect.left - width / 2;
      dy = origin.bounds.top + origin.bounds.height / 2 - rect.top - height / 2;
      placeLobby(origin.lobby, host, rect);
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
    }
    camera.left = -w * worldPerPixel / 2;
    camera.right = -camera.left;
    camera.top = h * worldPerPixel / 2;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    const ratio = Math.min(window.devicePixelRatio || 1, compact.matches ? 1.6 : 1.75);
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
    if (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio)) renderer.setSize(w, h, false);
    dotSize = ratio * (waiting ? Math.max(pokerTable ? .78 : .9, Math.min(1.39, height / viewHeight * .011 + .34))
      : Math.min(1.15, Math.max(0.85, width / 510)));
    pixelScale.value = dotSize;
    if (origin) travel(elapsedTravel / travelMs);
    else poseAt(1);
    draw();
  }

  const observe = new ResizeObserver(resize);
  observe.observe(host);
  const lose = (event: Event) => {
    event.preventDefault();
    stopLoop();
    settle();
    onLoss();
  };
  canvas.addEventListener('webglcontextlost', lose);
  reduced.addEventListener('change', syncMotion);
  compact.addEventListener('change', resize);
  document.addEventListener('visibilitychange', syncVisibility);

  createAttributes();
  if (origin) lounge?.setAttribute('data-arriving', '');
  resize();
  startLoop();

  return {
    select(next: LobbyGameId, timing: SceneTransition) {
      startRotation.x = points.rotation.x;
      startRotation.y = points.rotation.y;
      game = next;
      target = loadCloud();
      startPositions = positions.slice();
      startColors = colors.slice();
      transition = timing;
      if (reduced.matches || document.hidden) settle();
    },
    settle,
    dispose() {
      stopLoop();
      observe.disconnect();
      const bounds = !waiting && !reduced.matches && !document.hidden && worldPerPixel
        && !renderer.getContext().isContextLost() ? host.getBoundingClientRect() : null;
      canvas.remove();
      origin?.lobby?.copy.remove();
      lounge?.removeAttribute('data-arriving');
      shell?.style.removeProperty('--arrival');
      canvas.removeEventListener('webglcontextlost', lose);
      reduced.removeEventListener('change', syncMotion);
      compact.removeEventListener('change', resize);
      document.removeEventListener('visibilitychange', syncVisibility);
      geometry.dispose();
      if (bounds?.width && bounds.height) {
        departure = { surface, bounds, worldPerPixel, dotSize, orbitClock, lobby: captureLobby(host) };
        queueMicrotask(() => {
          if (departure?.surface !== surface) return;
          departure = null;
          surface.dispose();
        });
      } else surface.dispose();
    },
  };
}

// Without WebGL, carry the rendered board across the same path at low cost.
let still: { bounds: DOMRect; lobby: ReturnType<typeof captureLobby> } | null = null;
function StaticCloud({ game, waiting }: { game: LobbyGameId; waiting: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const canvas = ref.current!;
    if (typeof ResizeObserver === 'undefined') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const compact = window.matchMedia(compactQuery);
    const reduced = window.matchMedia(reducedQuery);
    const host = canvas.parentElement!;
    const lounge = host.closest<HTMLElement>('.game-lounge');
    const shell = host.closest<HTMLElement>('.cloud-waiting');
    const draw = () => {
      const { width, height } = host.getBoundingClientRect();
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const pokerTable = waiting && game === 'texas-holdem';
      const count = pointCount(compact.matches, waiting, pokerTable);
      const { positions, colors } = model(game, count, pokerTable);
      const scale = height / frame(width, height, pokerTable).viewHeight;
      const order = Array.from({ length: count }, (_, i) => i);
      order.sort((a, b) => positions[a * 3 + 2]! - positions[b * 3 + 2]!);
      for (const i of order) {
        const at = i * 3;
        const radius = 0.42 + 0.55 * dotSeed(i);
        ctx.fillStyle = 'rgba(' + Math.round(colors[at]! * 281) + ',' +
          Math.round(colors[at + 1]! * 281) + ',' + Math.round(colors[at + 2]! * 281) + ',.87)';
        ctx.beginPath();
        ctx.arc(width / 2 + positions[at]! * scale, height / 2 - positions[at + 1]! * scale, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    const observer = new ResizeObserver(draw);
    observer.observe(host);
    compact.addEventListener('change', draw);
    draw();
    let raf = 0;
    const snapshot = waiting ? still : null;
    const end = () => {
      cancelAnimationFrame(raf);
      snapshot?.lobby?.copy.remove();
      lounge?.removeAttribute('data-arriving');
      shell?.style.removeProperty('--arrival');
      canvas.style.removeProperty('translate');
      canvas.style.removeProperty('scale');
    };
    if (snapshot && lounge && !document.hidden && !reduced.matches) {
      const from = snapshot.bounds;
      const to = host.getBoundingClientRect();
      placeLobby(snapshot.lobby, host, to);
      const dx = from.left + from.width / 2 - to.left - to.width / 2;
      const dy = from.top + from.height / 2 - to.top - to.height / 2;
      const zoom = (from.height / frame(from.width, from.height, false).viewHeight) /
        (to.height / frame(to.width, to.height, game === 'texas-holdem').viewHeight);
      const start = performance.now();
      lounge.setAttribute('data-arriving', '');
      const move = (now: number) => {
        const t = Math.max(0, (now - start) / travelMs);
        if (t >= 1 || reduced.matches || document.hidden) return end();
        const { u } = glide(canvas, shell, dx, dy, t);
        if (u >= .36) snapshot.lobby?.copy.remove();
        canvas.style.scale = String(THREE.MathUtils.lerp(zoom, 1, u));
        raf = requestAnimationFrame(move);
      };
      move(start);
    }
    return () => {
      if (!waiting && !reduced.matches && !document.hidden) {
        still = { bounds: host.getBoundingClientRect(), lobby: captureLobby(host) };
        requestAnimationFrame(() => { still = null; });
      }
      end();
      observer.disconnect();
      compact.removeEventListener('change', draw);
    };
  }, [game, waiting]);

  return <canvas ref={ref} />;
}

export default function LobbyPointCloud({ game, ref, waiting = false }: { game: LobbyGameId; waiting?: boolean; ref?: Ref<PointCloudControl> }) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<ReturnType<typeof createStage> | null>(null);
  const [fallback, setFallback] = useState(false);

  const mountStage = useEffectEvent((onLoss: () => void) => createStage(host.current!, game, waiting, onLoss));

  useLayoutEffect(() => {
    if (fallback) return;
    let active = true;
    const showStaticCloud = () => {
      if (active) setFallback(true);
    };
    try {
      stage.current = mountStage(showStaticCloud);
    } catch {
      showStaticCloud();
    }
    return () => {
      active = false;
      stage.current?.dispose();
      stage.current = null;
    };
  }, [fallback]);

  useImperativeHandle(ref, () => ({
    select(next, transition) {
      if (stage.current) stage.current.select(next, transition);
      else transition.update(sceneDuration);
    },
    settle() { stage.current?.settle(); },
  }), []);

  return <div className="point-cloud" ref={host} aria-hidden="true" data-renderer={fallback ? 'static' : 'webgl'}>
    {fallback && <StaticCloud game={game} waiting={waiting} />}
  </div>;
}
