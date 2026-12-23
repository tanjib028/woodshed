// Plays songs with recorded samples, records the microphone, and renders audio files.
import { chordNotes, encodeWav, findSection, meterOf, secondsPerStep, stepCount } from './song.js';
import { loadRecording } from './store.js';

const PRE_ROLL = 0.25;      // seconds kept before a take so its timing can be moved both ways
const LOOKAHEAD = 0.15;
export const MAX_NUDGE = 200;

export const ctx = new AudioContext({ latencyHint: 'interactive' });
// Everything heard passes through here, so the visuals can react to it.
export const analyser = new AnalyserNode(ctx, { fftSize: 4096, smoothingTimeConstant: 0.72 });
analyser.connect(ctx.destination);
const samples = {};         // instrument -> promise of its decoded sounds
const takes = new Map();    // recording id -> AudioBuffer
let manifest;

async function fetchOk(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res;
}
async function decodeAll(tree) {
  if (typeof tree === 'string') return ctx.decodeAudioData(await (await fetchOk(`samples/${encodeURI(tree)}`)).arrayBuffer());
  if (Array.isArray(tree)) return Promise.all(tree.map(decodeAll));
  return Object.fromEntries(await Promise.all(Object.entries(tree).map(async ([k, v]) => [k, await decodeAll(v)])));
}
function loadInstrument(type) {
  return samples[type] ??= (async () => {
    manifest ??= fetchOk('samples/manifest.json').then(r => r.json());
    return decodeAll((await manifest)[type]);
  })().catch(err => { delete samples[type]; manifest = undefined; throw err; });
}
async function loadTake(id) {
  if (takes.has(id)) return;
  const rec = await loadRecording(id);
  if (rec) setTake(rec);
}
function setTake({ id, rate, pcm }) {
  const buffer = ctx.createBuffer(1, pcm.length, rate);
  buffer.getChannelData(0).set(Float32Array.from(pcm, v => v / 32768));
  takes.set(id, buffer);
}
export const takeBuffer = id => takes.get(id);

// Loads everything a song needs. Resolves to the sounds, ready to schedule.
export async function prepare(song) {
  const types = [...new Set(['drums', ...song.tracks.map(t => t.type)])].filter(t => t !== 'mic');
  const loaded = await Promise.all(types.map(loadInstrument));
  await Promise.all(song.sections.flatMap(s => Object.values(s.parts)).filter(p => p.take).map(p => loadTake(p.take.id)));
  return Object.fromEntries(types.map((t, i) => [t, loaded[i]]));
}

// Tone for each instrument: clear out mud, keep the attack. [filter, Hz, dB]
const TONE = {
  drums: [['peaking', 380, -4], ['peaking', 4500, 3], ['highshelf', 9000, 3]],
  bass: [['highpass', 32, 0], ['peaking', 300, -3], ['peaking', 1800, 4]],
  acoustic: [['highpass', 80, 0], ['highshelf', 5000, 4]],
  electric: [['highpass', 90, 0], ['peaking', 3200, 3]],
  heavy: [['highpass', 75, 0], ['peaking', 420, -3], ['peaking', 2800, 3]],
  piano: [['highpass', 40, 0], ['highshelf', 6000, 3]],
};
// One mixer: track volumes into a limiter. Used for both live playback and export.
class Mixer {
  constructor(context, sounds) {
    this.ctx = context;
    this.sounds = sounds;
    this.gains = new Map();
    this.ringing = new Map();
    this.turn = {};
    this.live = new Set();
    this.out = new GainNode(context, { gain: 0.7 });
    this.out.connect(new DynamicsCompressorNode(context, { threshold: -6, knee: 4, ratio: 12, attack: 0.002, release: 0.12 }))
      .connect(context === ctx ? analyser : context.destination);
  }
  level(track) {
    const target = track.muted ? 0 : track.volume ** 2 * 1.5;
    let node = this.gains.get(track.id);
    if (!node) {
      node = new GainNode(this.ctx, { gain: target });
      (TONE[track.type] ?? []).reduce((from, [type, frequency, gain]) => from.connect(new BiquadFilterNode(this.ctx, { type, frequency, gain })), node).connect(this.out);
      this.gains.set(track.id, node);
    } else if (node.target !== target) node.gain.setTargetAtTime(target, this.ctx.currentTime, 0.015);
    node.target = target;
    return node;
  }
  play(buffer, dest, time, { gain = 1, rate = 1, offset = 0, pan } = {}) {
    const amp = new GainNode(this.ctx, { gain });
    const src = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: rate });
    src.connect(amp);
    (pan ? amp.connect(new StereoPannerNode(this.ctx, { pan })) : amp).connect(dest);
    src.start(time, offset);
    const voice = { src, amp };
    this.live.add(voice);
    src.onended = () => { this.live.delete(voice); amp.disconnect(); };
    return voice;
  }
  // A string or cymbal can only sound once: starting it again damps what was ringing.
  damp(slot, time, voice) {
    const old = this.ringing.get(slot);
    if (old) { old.amp.gain.setTargetAtTime(0, time, 0.02); old.src.stop(time + 0.15); }
    if (voice) this.ringing.set(slot, voice); else this.ringing.delete(slot);
  }
  drum(track, piece, hit, time, gain = 1) {
    const set = this.sounds.drums[piece][hit], id = piece + hit;
    const n = this.turn[id] = ((this.turn[id] ?? -1) + 1) % set.length;   // rotate through different takes
    const voice = this.play(set[n], this.level(track), time, { gain });
    if (piece === 'hat' || piece === 'open') this.damp(`${track.id}:hat`, time, voice);
  }
  pluck(track, midi, time, slot, gain = 1) {
    const set = this.sounds[track.type];
    const from = Object.keys(set).reduce((a, b) => Math.abs(b - midi) < Math.abs(a - midi) ? b : a);
    const rate = 2 ** ((midi - from) / 12), takes = [].concat(set[from]), id = track.type + from;
    if (takes.length < 2) return this.damp(`${track.id}:${slot}`, time, this.play(takes[0], this.level(track), time, { gain, rate }));
    // Two different performances of the note, one on each side, like a double-tracked guitar.
    for (const pan of [-0.8, 0.8]) {
      const n = this.turn[id] = ((this.turn[id] ?? -1) + 1) % takes.length;
      this.damp(`${track.id}:${slot}${pan}`, time, this.play(takes[n], this.level(track), time, { gain: gain * 0.75, rate, pan }));
    }
  }
  strum(track, chord, time, up = false) {
    const notes = chordNotes(chord, track.type), spread = track.type === 'acoustic' || track.type === 'electric' ? 0.011 : 0.002;
    up &&= spread > 0.01;
    if (up) notes.reverse();
    for (let i = 0; i < 6; i++) {
      const slot = `strum${up ? notes.length - 1 - i : i}`;
      if (i < notes.length) this.pluck(track, notes[i], time + i * spread, slot, up ? 0.38 : 0.5);
    }
    if (notes.length === 5) this.damp(`${track.id}:strum5`, time);
  }
  step(song, section, step, time, skipTrack) {
    const [bar, beat] = meterOf(section), inBeat = step % bar % beat;
    for (const track of song.tracks) {
      const part = section.parts[track.id];
      if (!part || track.id === skipTrack) continue;
      if (track.type === 'drums') {
        for (const [key, hit] of Object.entries(part.hits)) {
          const [piece, s] = key.split(':');
          if (+s === step) this.drum(track, piece, hit, time, inBeat ? 0.88 : 1);
        }
      } else if (track.type === 'mic') {
        const buffer = part.take && takes.get(part.take.id);
        if (step === 0 && buffer) this.play(buffer, this.level(track), time, { offset: PRE_ROLL - part.take.nudge / 1000 });
      } else {
        if (part.chords[step]) this.strum(track, part.chords[step], time, inBeat === 2);
        for (const key of Object.keys(part.notes)) {
          const [midi, s] = key.split(':').map(Number);
          if (s === step) this.pluck(track, midi, time, track.type === 'bass' ? 'string' : midi);
        }
      }
    }
  }
  stop() {
    this.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
    for (const { src } of this.live) src.stop(this.ctx.currentTime + 0.15);
  }
}

let current = null;   // what is playing now
export const isPlaying = () => !!current;

// getSong is called on every step, so edits are heard straight away.
export async function play(getSong, { sectionId, record, onEnd }) {
  stop();
  const run = current = { queue: [], onEnd };
  try {
    const [sounds] = await Promise.all([prepare(getSong()), ctx.resume()]);
    if (current !== run) return;
    const mixer = run.mixer = new Mixer(ctx, sounds);
    let time = ctx.currentTime + 0.1, place = 0, step = 0;
    if (record) {
      const beat = secondsPerStep(getSong()) * 4;
      const count = { id: 'count-in', volume: 0.8, muted: false };
      for (let i = 0; i < 4; i++) {
        mixer.drum(count, 'hat', 'loud', time);
        run.queue.push({ time, countIn: 4 - i });
        time += beat;
      }
      run.start = time;
    }
    const tick = () => {
      getSong().tracks.forEach(t => mixer.level(t));   // volume and mute apply at once
      while (time < ctx.currentTime + LOOKAHEAD) {
        const song = getSong(), id = sectionId ?? song.order[place], section = findSection(song, id);
        if (!section) { run.end = time; break; }
        run.queue.push({ time, step, steps: stepCount(section), sectionId: id, place: sectionId ? null : place });
        mixer.step(song, section, step, time, record);
        time += secondsPerStep(song);
        if (++step >= stepCount(section)) {
          step = 0;
          place++;
          if (record) { run.end = time; break; }
        }
      }
      if (run.end) {
        clearInterval(run.timer);
        run.timer = setTimeout(() => current === run && stop(), (run.end - ctx.currentTime + (record ? 0.6 : 3)) * 1000);
      }
    };
    // A late timer must not bunch up missed steps.
    run.timer = setInterval(() => { if (time < ctx.currentTime) time = ctx.currentTime + 0.05; tick(); }, 25);
    tick();
    return run;
  } catch (err) {
    if (current === run) stop();
    throw err;
  }
}
export function stop() {
  const run = current;
  if (!run) return;
  current = null;
  clearInterval(run.timer);
  run.mixer?.stop();
  run.onEnd?.();
}
// What the listener is hearing right now.
export function position() {
  if (!current) return null;
  const heard = ctx.currentTime - (ctx.outputLatency || 0), q = current.queue;
  while (q.length > 1 && q[1].time <= heard) q.shift();
  return q[0]?.time <= heard ? { ...q[0], since: heard - q[0].time } : null;
}

let auditioner;
export async function audition(song, track, what) {
  const [sounds] = await Promise.all([prepare(song), ctx.resume()]);
  auditioner ??= new Mixer(ctx, sounds);
  auditioner.sounds = sounds;
  const audible = { ...track, muted: false }, now = ctx.currentTime;
  if (what.piece) auditioner.drum(audible, what.piece, what.hit, now);
  else if (what.chord) auditioner.strum(audible, what.chord, now);
  else auditioner.pluck(audible, what.midi, now, 'string');
}

// Counts in, records one pass of a section, and resolves to the recording (or null if stopped early).
export async function recordTake(getSong, sectionId, trackId, onLevel) {
  await ctx.resume();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  let source, node;
  try {
    await ctx.audioWorklet.addModule('recorder-worklet.js');
    source = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, 'recorder', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    const chunks = [];
    node.port.onmessage = ({ data }) => {
      chunks.push(data);
      onLevel(data.data.reduce((m, v) => Math.max(m, Math.abs(v)), 0));
    };
    source.connect(node);
    let ended;
    const finished = new Promise(ok => { ended = ok; });
    const run = await play(getSong, { sectionId, record: trackId, onEnd: () => ended() });
    if (!run) return null;
    await finished;
    if (!run.end || ctx.currentTime < run.end) return null;
    const delay = (ctx.outputLatency || ctx.baseLatency || 0) + (stream.getAudioTracks()[0].getSettings().latency || 0);
    const from = Math.round((run.start + delay - PRE_ROLL) * ctx.sampleRate);
    const pcm = new Int16Array(Math.round((run.end - run.start + PRE_ROLL + 0.3) * ctx.sampleRate));
    let peak = 0;
    for (const { frame, data } of chunks)
      for (let i = 0; i < data.length; i++) {
        const at = frame + i - from;
        if (at < 0 || at >= pcm.length) continue;
        peak = Math.max(peak, Math.abs(data[i]));
        pcm[at] = Math.max(-1, Math.min(1, data[i])) * 32767;
      }
    const rec = { id: crypto.randomUUID(), songId: getSong().id, rate: ctx.sampleRate, pcm };
    setTake(rec);
    return { rec, peak };
  } finally {
    source?.disconnect();
    node?.port.close();
    stream.getTracks().forEach(t => t.stop());
  }
}

export async function renderWav(song) {
  const sounds = await prepare(song);
  const sections = song.order.map(id => findSection(song, id));
  const length = sections.reduce((n, s) => n + stepCount(s), 0) * secondsPerStep(song);
  const offline = new OfflineAudioContext(2, Math.ceil((length + 3) * 44100), 44100);
  const mixer = new Mixer(offline, sounds);
  let time = 0;
  for (const section of sections)
    for (let s = 0; s < stepCount(section); s++) { mixer.step(song, section, s, time); time += secondsPerStep(song); }
  const out = await offline.startRendering();
  const channels = [out.getChannelData(0), out.getChannelData(1)];
  let peak = 0;
  for (const c of channels) for (const v of c) peak = Math.max(peak, Math.abs(v));
  if (peak) for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= 0.89 / peak;
  return encodeWav(channels, 44100);
}
