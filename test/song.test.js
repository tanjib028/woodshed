import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as S from '../public/song.js';

test('chords are correct and playable on the recorded strings', () => {
  for (let root = 0; root < 12; root++) for (const minor of [false, true]) {
    const notes = S.chordNotes(S.chordId(root, minor));
    assert.deepEqual([...new Set(notes.map(n => S.mod12(n - root)))].sort((a, b) => a - b), [0, minor ? 3 : 4, 7]);
    assert.ok(notes[0] >= 40 && notes.at(-1) <= 76);
  }
});
test('C major offers the familiar chords and only in-key notes', () => {
  const song = S.blankSong(), part = S.partOf(song.sections[0], song.tracks[2]);
  assert.deepEqual(S.chordRows(song, part).map(S.chordName), ['C', 'Dm', 'Em', 'F', 'G', 'Am']);
  assert.ok(S.noteRows(song, song.tracks[1], part).every(n => [0, 2, 4, 5, 7, 9, 11].includes(n % 12)));
});
test('changing key moves notes and chords, and stays in range', () => {
  for (let key = 0; key < 12; key++) {
    const song = S.exampleSong(), bass = song.tracks[1], verse = song.sections[0];
    const before = Object.keys(verse.parts[bass.id].notes);
    S.changeKey(song, key);
    const after = Object.keys(verse.parts[bass.id].notes);
    assert.equal(after.length, before.length);
    after.forEach((k, i) => {
      const [n, s] = k.split(':').map(Number), [was, step] = before[i].split(':').map(Number);
      assert.equal(s, step); assert.equal(S.mod12(n - was), key); assert.ok(n >= 26 && n <= 41);
    });
    assert.equal(parseInt(verse.parts[song.tracks[2].id].chords[0]), key);
  }
});
test('every beat uses real drum recordings that exist', () => {
  const m = JSON.parse(readFileSync('public/samples/manifest.json'));
  for (const beat in S.BEATS) for (const [k, hit] of Object.entries(S.beatHits(beat, S.newSection('x', 1)))) assert.ok(m.drums[k.split(':')[0]][hit].length, k);
  const files = Object.values(m).flatMap(function flat(v) { return typeof v === 'string' ? [v] : Object.values(v).flatMap(flat); });
  assert.ok(files.length > 90);
  files.forEach(f => assert.ok(existsSync(`public/samples/${f}`), f));
});
test('wav header and samples', () => {
  const v = new DataView(S.encodeWav([Float32Array.of(0, 1), Float32Array.of(-2, 0)], 44100));
  assert.equal(v.byteLength, 52); assert.equal(v.getUint32(40, true), 8);
  assert.deepEqual([44, 46, 48, 50].map(i => v.getInt16(i, true)), [0, -32767, 32767, 0]);
});
test('odd time: beats fill the bar and changing time keeps notes in their bar', () => {
  const s = S.newSection('x', 2); s.meter = '11/8';
  const hits = Object.keys(S.beatHits('Metal', s)).map(k => +k.split(':')[1]);
  assert.ok(Math.max(...hits) < 44 && hits.includes(22) && hits.includes(16));
  s.parts.a = { hits: { 'kick:22': 'loud', 'kick:20': 'soft' }, notes: { '40:23': 1 }, chords: { 22: '2m' } };
  S.changeMeter(s, '7/8');
  assert.deepEqual(s.parts.a, { hits: { 'kick:14': 'loud' }, notes: { '40:15': 1 }, chords: { 14: '2m' } });
});
test('heavy example fits its bars and instruments; power chords have no third', () => {
  const song = S.heavySong();
  for (const sec of song.sections) for (const t of song.tracks) for (const k in sec.parts[t.id]?.notes) {
    const [n, s] = k.split(':').map(Number), r = S.INSTRUMENTS[t.type];
    assert.ok(n >= r.low && n <= r.high && s < S.stepCount(sec), `${t.type} ${k}`);
  }
  assert.deepEqual(S.chordNotes('2', 'heavy'), [38, 45, 50]);
});
