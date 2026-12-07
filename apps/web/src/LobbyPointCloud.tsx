import { useEffect, useEffectEvent, useRef, useState } from 'react';
import * as THREE from 'three';
import type { LobbyGameId } from './lobby-games';
import { makeCloud } from './lobby-cloud-geometry';

const desktopPoints = 8000;
const compactPoints = 2500;
const morphDuration = 900;
const compactQuery = '(max-width: 720px), (max-height: 540px)';
const reducedQuery = '(prefers-reduced-motion: reduce)';

const vertexShader = /* glsl */ `
  attribute vec3 dotColor;
  attribute float grain;
  varying vec3 tint;
  varying float opacity;
  uniform float pixelScale;
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * view;
    gl_PointSize = (1.15 + grain * 1.65) * pixelScale;
    tint = dotColor * (1.10 + smoothstep(-11.6, -8.4, view.z) * 0.15);
    opacity = 0.66 + grain * 0.32;
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 tint;
  varying float opacity;
  void main() {
    float radius = length(gl_PointCoord - 0.5) * 2.0;
    float alpha = 1.0 - smoothstep(0.41, 1.0, radius);
    gl_FragColor = vec4(tint, alpha * opacity);
  }
`;

function dotSeed(index: number) {
  const number = Math.sin(index * 17.1327 + 2.8) * 14375.8321;
  return number - Math.floor(number);
}

function frame(width: number, height: number) {
  const aspect = width / height;
  const viewHeight = Math.max(5.66, 7.72 / aspect);
  return { viewWidth: viewHeight * aspect, viewHeight };
}

function createStage(host: HTMLDivElement, canvas: HTMLCanvasElement, selected: LobbyGameId, onLoss: () => void) {
  const context = canvas.getContext('webgl2', {
    alpha: true, antialias: false, powerPreference: 'low-power',
  });
  if (!context) throw new Error('WebGL 2 unavailable');
  const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true });
  renderer.setClearColor(0, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-4, 4, 3, -3, 0.1, 35);
  camera.position.z = 10;
  const pixelScale = { value: 1 };
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false,
    uniforms: { pixelScale },
    vertexShader, fragmentShader,
  });

  const compact = window.matchMedia(compactQuery);
  const reduced = window.matchMedia(reducedQuery);
  let game = selected;
  let capacity = compact.matches ? compactPoints : desktopPoints;
  let geometry = new THREE.BufferGeometry();
  let target = makeCloud(game, capacity);
  let positions = target.positions.slice();
  let colors = target.colors.slice();
  let startPositions = positions.slice();
  let startColors = colors.slice();
  let elapsed = morphDuration;
  let orbitClock = 0;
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

  function animate(now: number) {
    raf = 0;
    if (document.hidden || reduced.matches) return;
    const delta = lastFrame ? Math.min(now - lastFrame, 48) : 0;
    lastFrame = now;
    if (elapsed < morphDuration) {
      elapsed = Math.min(elapsed + delta, morphDuration);
      blend(elapsed / morphDuration);
    }
    orbitClock += delta;
    points.rotation.y = Math.sin(orbitClock / 4800) * 0.074;
    points.rotation.x = Math.sin(orbitClock / 6600) * 0.034;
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

  function syncVisibility() {
    if (document.hidden) stopLoop();
    else if (reduced.matches) draw();
    else startLoop();
  }

  function syncMotion() {
    if (reduced.matches) {
      stopLoop();
      elapsed = morphDuration;
      points.rotation.set(0, 0, 0);
      blend(1);
      draw();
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
    if (capacity !== (compact.matches ? compactPoints : desktopPoints)) {
      const previousCount = capacity;
      const previousPositions = positions;
      const previousColors = colors;
      capacity = compact.matches ? compactPoints : desktopPoints;
      target = makeCloud(game, capacity);
      positions = new Float32Array(capacity * 3);
      colors = new Float32Array(capacity * 3);
      for (let i = 0; i < capacity; i++) {
        const from = Math.floor(i / capacity * previousCount) * 3;
        positions.set(previousPositions.subarray(from, from + 3), i * 3);
        colors.set(previousColors.subarray(from, from + 3), i * 3);
      }
      startPositions = positions.slice();
      startColors = colors.slice();
      elapsed = reduced.matches ? morphDuration : 0;
      createAttributes();
      if (reduced.matches) blend(1);
    }
    const { viewWidth, viewHeight } = frame(width, height);
    camera.left = -viewWidth / 2;
    camera.right = viewWidth / 2;
    camera.top = viewHeight / 2;
    camera.bottom = -viewHeight / 2;
    camera.updateProjectionMatrix();
    const ratio = Math.min(window.devicePixelRatio || 1, compact.matches ? 1.6 : 1.75);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    pixelScale.value = ratio * Math.min(1.15, Math.max(0.85, width / 510));
    draw();
  }

  const observe = new ResizeObserver(resize);
  observe.observe(host);
  const lose = (event: Event) => {
    event.preventDefault();
    stopLoop();
    onLoss();
  };
  canvas.addEventListener('webglcontextlost', lose);
  reduced.addEventListener('change', syncMotion);
  compact.addEventListener('change', resize);
  document.addEventListener('visibilitychange', syncVisibility);

  createAttributes();
  resize();
  startLoop();

  return {
    select(next: LobbyGameId) {
      if (game === next) return;
      game = next;
      target = makeCloud(game, capacity);
      startPositions = positions.slice();
      startColors = colors.slice();
      elapsed = reduced.matches ? morphDuration : 0;
      if (reduced.matches) {
        blend(1);
        draw();
      }
    },
    dispose() {
      stopLoop();
      observe.disconnect();
      canvas.removeEventListener('webglcontextlost', lose);
      reduced.removeEventListener('change', syncMotion);
      compact.removeEventListener('change', resize);
      document.removeEventListener('visibilitychange', syncVisibility);
      geometry.dispose();
      material.dispose();
      renderer.dispose();
    },
  };
}

function StaticCloud({ game }: { game: LobbyGameId }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const draw = () => {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const count = width > 500 ? 5200 : compactPoints;
      const { positions, colors } = makeCloud(game, count);
      const scale = height / frame(width, height).viewHeight;
      for (let i = 0; i < count; i++) {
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
    observer.observe(canvas);
    draw();
    return () => observer.disconnect();
  }, [game]);

  return <canvas ref={ref} />;
}

export default function LobbyPointCloud({ game }: { game: LobbyGameId }) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<ReturnType<typeof createStage> | null>(null);
  const [fallback, setFallback] = useState(false);

  const mountStage = useEffectEvent((onLoss: () => void) => createStage(host.current!, canvas.current!, game, onLoss));

  useEffect(() => {
    if (fallback) return;
    let active = true;
    const useStaticCloud = () => {
      if (active) setFallback(true);
    };
    try {
      stage.current = mountStage(useStaticCloud);
    } catch {
      queueMicrotask(useStaticCloud);
    }
    return () => {
      active = false;
      stage.current?.dispose();
      stage.current = null;
    };
  }, [fallback]);

  useEffect(() => {
    stage.current?.select(game);
  }, [game]);

  return <div className="point-cloud" ref={host} aria-hidden="true" data-renderer={fallback ? 'static' : 'webgl'}>
    {fallback ? <StaticCloud game={game} /> : <canvas ref={canvas} />}
  </div>;
}
