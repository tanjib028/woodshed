// Full-screen visuals that react to whatever is playing: your song, or an audio file from your device.
import { ctx, analyser } from './engine.js';

const RINGS = 44, POINTS = 72;
const root = document.querySelector('#visuals'), canvas = root.querySelector('canvas'), g = canvas.getContext('2d');
const player = root.querySelector('audio');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const freq = new Uint8Array(analyser.frequencyBinCount);
let history = [], sparks = [], split = 0, low = 0, average = 0, corner = 0, lastHit = 0, turn = 0, last = 0, fileUrl;
export let corners = 11;
export const setCorners = n => { corners = n; corner = 0; };
export const hasFile = () => !!fileUrl;
export const isOpen = () => !root.hidden;

let connected = false;
export async function loadFile(file) {
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = URL.createObjectURL(file);      // stays on this device; nothing is uploaded
  player.src = fileUrl;
  if (!connected) { ctx.createMediaElementSource(player).connect(analyser); connected = true; }
  await ctx.resume();
  await player.play();
}
export function unloadFile() {
  player.pause();
  player.removeAttribute('src');
  player.load();
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = undefined;
}
export async function toggleFile() { await ctx.resume(); return player.paused ? player.play() : player.pause(); }

// Average loudness (0 to 1) between two frequencies.
function band(from, to) {
  const hz = ctx.sampleRate / analyser.fftSize, a = Math.max(1, Math.round(from / hz)), b = Math.max(a + 1, Math.round(to / hz));
  let sum = 0;
  for (let i = a; i < b; i++) sum += freq[i];
  return sum / (b - a) / 255;
}

function listen(now, dt) {
  analyser.getByteFrequencyData(freq);
  const ring = new Float32Array(POINTS);
  for (let i = 0; i < POINTS; i++) { const f = 45 * 200 ** (i / POINTS); ring[i] = band(f, f * 1.08) ** 1.6; }
  history.unshift(ring);
  history.length = Math.min(history.length, RINGS * 2);
  const kick = band(40, 130), loud = band(60, 6000);
  if (kick > 0.35 && kick > low * 1.12 && now - lastHit > 140) {
    lastHit = now;
    corner = (corner + 1) % corners;
    for (let i = 0; i < 14; i++) sparks.push({ y: (Math.random() - 0.5) * 1.6, x: 0, v: (Math.random() - 0.5) * 0.9, life: 1 });
  }
  low += (kick - low) * Math.min(1, dt * 9);
  average += (loud - average) * Math.min(1, dt * 0.8);
  split += (average * 0.42 + low * 0.1 - split) * Math.min(1, dt * 3);
  turn += dt * (calm.matches ? 0.01 : 0.03 + average * 0.12);
}

function draw(now) {
  if (root.hidden) return;
  requestAnimationFrame(draw);
  const dt = Math.min(0.05, (now - last) / 1000), scale = Math.min(2, devicePixelRatio);
  last = now;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) { canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale); }
  listen(now, dt);
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.fillStyle = '#0d1413';
  g.fillRect(0, 0, w, h);
  g.translate(w / 2, h / 2);
  const size = Math.min(w, h) * 0.46, gap = size * split;

  // One body of growth rings, cut down the middle. Loud passages push the halves apart.
  for (const side of [-1, 1]) {
    g.save();
    g.translate(side * gap, side * gap * 0.18);
    for (let r = RINGS - 1; r >= 0; r--) {
      const ring = history[r * 2];
      if (!ring) continue;
      const base = size * (0.1 + 0.9 * r / RINGS), fade = 1 - r / RINGS;
      g.beginPath();
      for (let i = 0; i < POINTS; i++) {
        const angle = -Math.PI / 2 + Math.PI * i / (POINTS - 1);
        const wobble = Math.sin(angle * 5 + turn * 9 + r * 0.16) * size * 0.012;
        const radius = base + wobble + ring[i] * size * 0.17 * (0.35 + fade);
        const x = side * Math.cos(angle) * radius, y = -side * Math.sin(angle) * radius;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.strokeStyle = side < 0 ? `hsl(${14 + r * 0.7} 95% ${42 + fade * 26}%)` : `hsl(${174 + r * 0.8} 62% ${34 + fade * 28}%)`;
      g.globalAlpha = 0.18 + fade * 0.75;
      g.lineWidth = 0.8 + fade * 1.8;
      g.stroke();
    }
    g.restore();
  }
  g.globalAlpha = 1;

  // Dust thrown out of the cut on each low hit.
  sparks = sparks.filter(s => (s.life -= dt * 0.8) > 0);
  g.fillStyle = '#f3e3c8';
  for (const s of sparks) {
    s.x += s.v * dt;
    g.globalAlpha = s.life * 0.8;
    g.beginPath(); g.arc(s.x * size, s.y * size, 1 + s.life * 1.8, 0, 7); g.fill();
  }
  g.globalAlpha = 1;

  // The count: one point per beat of the bar, stepping round on each low hit.
  const orbit = Math.min(Math.min(w, h) * 0.485, size * 1.06);
  for (let i = 0; i < corners; i++) {
    const angle = i / corners * Math.PI * 2 - Math.PI / 2, on = i === corner;
    g.beginPath();
    g.arc(Math.cos(angle) * orbit, Math.sin(angle) * orbit, on ? 5 + low * 7 : 2.5, 0, 7);
    g.fillStyle = on ? '#f3e3c8' : '#5d706d';
    g.fill();
  }
}

export function show() {
  root.hidden = false;
  history = []; sparks = [];
  last = performance.now();
  requestAnimationFrame(draw);
}
export function hide() {
  player.pause();
  root.hidden = true;
  if (document.fullscreenElement) document.exitFullscreen();
}
