// Song data and music theory. Pure functions, no audio and no DOM.
// Time signature: [steps in a bar, steps in a beat]. A step is a sixteenth note.
export const METERS = { '4/4': [16, 4], '3/4': [12, 4], '5/4': [20, 4], '6/8': [12, 2], '7/8': [14, 2], '11/8': [22, 2] };
export const meterOf = section => METERS[section.meter ?? '4/4'];
export const KEYS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], all: [...Array(12).keys()] };
// [semitones above the key, is minor]
const CHORDS = {
  major: [[0, false], [2, true], [4, true], [5, false], [7, false], [9, true]],
  minor: [[0, true], [3, false], [5, true], [7, true], [8, false], [10, false]],
};

export const INSTRUMENTS = {
  drums: { name: 'Drums' },
  bass: { name: 'Bass', low: 26, high: 41 },
  acoustic: { name: 'Acoustic guitar', low: 40, high: 76, chords: true },
  electric: { name: 'Clean electric guitar', low: 40, high: 76, chords: true },
  heavy: { name: 'Heavy guitar', low: 38, high: 76, chords: true },
  piano: { name: 'Grand piano', low: 36, high: 84, chords: true },
  mic: { name: 'Microphone' },
};
export const DRUMS = [
  ['china', 'China'], ['crash', 'Crash'], ['bell', 'Ride bell'], ['ride', 'Ride'], ['open', 'Open hi-hat'], ['hat', 'Hi-hat'],
  ['htom', 'High tom'], ['ltom', 'Low tom'], ['snare', 'Snare'], ['kick', 'Kick'],
];
// One bar each; "s" marks a soft hit.
export const BEATS = {
  Rock: { kick: '0 8 10', snare: '4 12', hat: '0 2 4 6 8 10 12 14' },
  Pop: { kick: '0 6 8', snare: '4 12', hat: '0 2s 4 6s 8 10s 12', open: '14' },
  Funk: { kick: '0 3 10', snare: '4 7s 9s 12 15s', hat: '0 2 4 6 8 10 12 14' },
  Metal: { kick: '0 2 3 6 8 10 11 14', snare: '4 12', china: '0 4 8 12' },
  Toms: { kick: '0 6 10', snare: '12', ltom: '2 3s 8 11s', htom: '5 14 15s', bell: '0 4 8' },
  Slow: { kick: '0 10', snare: '8', ride: '0 4 8 12' },
};

export const newId = () => crypto.randomUUID();
export const mod12 = n => ((n % 12) + 12) % 12;
export const noteName = midi => KEYS[mod12(midi)] + (Math.floor(midi / 12) - 1);
export const stepCount = section => section.bars * meterOf(section)[0];
export const secondsPerStep = song => 60 / song.tempo / 4;
export const findSection = (song, id) => song.sections.find(s => s.id === id);

export function partOf(section, track) {
  return section.parts[track.id] ??= { hits: {}, notes: {}, chords: {}, take: null };
}

// Beats are written in 4/4; other bars cut them short or carry on from the top.
export function beatHits(name, section) {
  const hits = {}, [bar] = meterOf(section);
  for (let start = 0; start < stepCount(section); start += bar)
    for (const [piece, steps] of Object.entries(BEATS[name]))
      for (const s of steps.split(' '))
        for (let at = parseInt(s); at < bar; at += 16) hits[`${piece}:${start + at}`] = s.endsWith('s') ? 'soft' : 'loud';
  return hits;
}

// Keeps everything in its bar. Whatever falls past the end of a shorter bar is dropped.
export function changeMeter(section, meter) {
  const [was] = meterOf(section);
  section.meter = meter;
  const [bar] = meterOf(section);
  const move = s => s % was < bar ? Math.floor(s / was) * bar + s % was : null;
  const remap = (items, split) => Object.fromEntries(Object.entries(items).flatMap(([key, v]) => {
    const [head, s] = split ? key.split(':') : ['', key], to = move(+s);
    return to === null ? [] : [[split ? `${head}:${to}` : to, v]];
  }));
  for (const part of Object.values(section.parts))
    Object.assign(part, { hits: remap(part.hits, true), notes: remap(part.notes, true), chords: remap(part.chords) });
}

// Rows on the note grid: notes in the key, plus any already used, highest first.
export function noteRows(song, track, part) {
  const { low, high } = INSTRUMENTS[track.type];
  const used = new Set(Object.keys(part.notes).map(k => parseInt(k)));
  const rows = [];
  for (let n = high; n >= low; n--)
    if (used.has(n) || SCALES[song.scale].includes(mod12(n - song.key))) rows.push(n);
  return rows;
}

export const chordId = (root, minor) => `${mod12(root)}${minor ? 'm' : ''}`;
export const chordName = (id, type) => KEYS[parseInt(id)] + (type === 'heavy' ? '5' : id.endsWith('m') ? 'm' : '');
export function chordRows(song, part, type) {
  const inKey = (CHORDS[song.scale] ?? CHORDS.major).map(([n, minor]) => chordId(song.key + n, minor && type !== 'heavy'));
  return [...new Set([...inKey, ...Object.values(part.chords)])];
}

// Guitar barre shapes: root on the low E string up to G♯, otherwise on the A string.
// Heavy guitar plays power chords (root, fifth, octave) up from a low D.
export function chordNotes(id, type) {
  if (type === 'heavy') return [0, 7, 12].map(n => 38 + mod12(parseInt(id) - 2) + n);
  const root = parseInt(id), third = id.endsWith('m') ? 15 : 16;
  const onE = 40 + mod12(root - 4);
  return onE <= 44
    ? [0, 7, 12, third, 19, 24].map(n => onE + n)
    : [0, 7, 12, third, 19].map(n => onE + n);
}

// Moves every note and chord with the key; notes that leave the instrument's range shift an octave.
export function changeKey(song, key) {
  const up = mod12(key - song.key), delta = up > 6 ? up - 12 : up;
  song.key = key;
  for (const section of song.sections)
    for (const track of song.tracks) {
      const part = section.parts[track.id], range = INSTRUMENTS[track.type];
      if (!part || !range.low) continue;
      part.notes = Object.fromEntries(Object.keys(part.notes).map(k => {
        let [n, step] = k.split(':').map(Number);
        n += delta;
        if (n < range.low) n += 12;
        if (n > range.high) n -= 12;
        return [`${n}:${step}`, 1];
      }));
      for (const s in part.chords)
        part.chords[s] = chordId(parseInt(part.chords[s]) + delta, part.chords[s].endsWith('m'));
    }
}

const newTrack = type => ({ id: newId(), type, volume: 0.8, muted: false });
export const newSection = (name, bars = 2) => ({ id: newId(), name, bars, parts: {} });
export function addTrack(song, type) {
  const track = newTrack(type);
  song.tracks.push(track);
  return track;
}

export function blankSong() {
  const verse = newSection('Verse');
  return {
    id: newId(), name: 'New song', tempo: 100, key: 0, scale: 'major',
    tracks: ['drums', 'bass', 'acoustic'].map(newTrack), sections: [verse], order: [verse.id],
  };
}

export function exampleSong() {
  const song = blankSong(), [drums, bass, acoustic] = song.tracks, electric = addTrack(song, 'electric');
  song.name = 'Example song';
  electric.volume = 0.55;
  const fill = (section, beat, bassLine, chords, lead) => {
    partOf(section, drums).hits = beatHits(beat, section);
    for (const [s, n] of bassLine) partOf(section, bass).notes[`${n}:${s}`] = 1;
    for (const [s, c] of chords) partOf(section, acoustic).chords[s] = c;
    for (const [s, n] of lead) partOf(section, electric).notes[`${n}:${s}`] = 1;
  };
  const roots = (line) => line.flatMap(([bar, n]) => [0, 6, 8, 14].map(s => [bar * 16 + s, n]));
  const strums = (line) => line.flatMap(([bar, c]) => [0, 4, 6, 10, 12].map(s => [bar * 16 + s, c]));
  const verse = song.sections[0], chorus = newSection('Chorus', 4);
  verse.bars = 4;
  song.sections.push(chorus);
  fill(verse, 'Pop', roots([[0, 36], [1, 31], [2, 33], [3, 29]]),
    [[0, '0'], [16, '7'], [32, '9m'], [48, '5']], []);
  fill(chorus, 'Rock', roots([[0, 29], [1, 36], [2, 31], [3, 33]]),
    strums([[0, '5'], [1, '0'], [2, '7'], [3, '9m']]),
    [[0, 69], [6, 67], [8, 65], [16, 67], [22, 64], [32, 62], [38, 64], [40, 67], [48, 64], [56, 60]]);
  partOf(chorus, drums).hits['crash:0'] = 'loud';
  song.order = [verse.id, chorus.id, verse.id, chorus.id];
  return song;
}

// An original riff: a verse in 5/4 and a chorus in 7/8.
export function heavySong() {
  const song = blankSong(), [drums, bass] = song.tracks;
  Object.assign(song, { name: 'Heavy example', tempo: 112, key: 2, scale: 'minor' });
  song.tracks.pop();
  const heavy = addTrack(song, 'heavy'), piano = addTrack(song, 'piano');
  heavy.volume = 0.7; piano.volume = 0.6;
  const verse = song.sections[0], chorus = newSection('Chorus', 4);
  Object.assign(verse, { bars: 4, meter: '5/4' });
  chorus.meter = '7/8';
  song.sections.push(chorus);
  song.order = [verse.id, chorus.id, verse.id, chorus.id];
  const line = (section, bar, notes) => { for (const [s, n] of notes) {
    partOf(section, heavy).notes[`${n}:${bar * meterOf(section)[0] + s}`] = 1;
    partOf(section, bass).notes[`${n - 12}:${bar * meterOf(section)[0] + s}`] = 1;
  } };
  for (let bar = 0; bar < 4; bar++)
    line(verse, bar, bar % 2 ? [[0, 38], [3, 38], [5, 46], [8, 45], [10, 38], [13, 41], [16, 43], [18, 40]]
      : [[0, 38], [3, 38], [5, 41], [8, 38], [10, 38], [13, 45], [16, 43], [18, 41]]);
  partOf(verse, drums).hits = beatHits('Toms', verse);
  partOf(verse, piano).notes = { '74:0': 1, '69:10': 1, '70:40': 1, '69:50': 1 };
  [2, 10, 5, 0].forEach((root, bar) => {
    for (const s of [0, 3, 6, 10]) partOf(chorus, heavy).chords[bar * 14 + s] = chordId(root, false);
    for (const s of [0, 3, 6, 10, 12]) partOf(chorus, bass).notes[`${26 + mod12(root - 2)}:${bar * 14 + s}`] = 1;
  });
  partOf(chorus, drums).hits = { ...beatHits('Metal', chorus), 'crash:0': 'loud' };
  return song;
}

export function encodeWav(channels, rate) {
  const n = channels[0].length, size = n * channels.length * 2;
  const view = new DataView(new ArrayBuffer(44 + size));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + size, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels.length, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * channels.length * 2, true);
  view.setUint16(32, channels.length * 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, size, true);
  let at = 44;
  for (let i = 0; i < n; i++)
    for (const c of channels) { view.setInt16(at, Math.max(-1, Math.min(1, c[i])) * 32767, true); at += 2; }
  return view.buffer;
}
