import * as S from './song.js';
import * as store from './store.js';
import * as audio from './engine.js';
import * as visuals from './visuals.js';

const $ = sel => document.querySelector(sel);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const range = n => [...Array(n).keys()];

let song, committed;
let undo = [], redo = [];
const ui = { place: 0, open: null, scope: 'section', hit: 'loud', view: {}, recording: false, exporting: false };

const section = () => S.findSection(song, song.order[ui.place]);
const trackById = id => song.tracks.find(t => t.id === id);

// ---------- Saving and undo ----------
let saveTimer;
async function saveNow() {
  clearTimeout(saveTimer);
  try { await store.saveSong(song); } catch { notify('This browser could not save your song. Export it before closing the page.'); }
}
function touched() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 300);
}
// Call after changing `song`: records an undo step, saves, redraws.
function commit() {
  const now = JSON.stringify(song);
  if (now !== committed) {
    undo.push(committed);
    if (undo.length > 100) undo.shift();
    redo = [];
    committed = now;
    touched();
  }
  render();
}
function travel(from, to) {
  if (!from.length || ui.recording) return;
  to.push(committed);
  committed = from.pop();
  song = JSON.parse(committed);
  audio.prepare(song).catch(loadFailed);
  touched();
  render();
}
async function openSong(next) {
  audio.stop();
  if (song) await saveNow();
  song = next;
  committed = JSON.stringify(song);
  undo = []; redo = [];
  ui.place = 0;
  ui.open = song.tracks[0]?.id;
  localStorage.setItem('woodshed-song', song.id);
  await saveNow();
  render();
  audio.prepare(song).then(render, loadFailed);
}

let noticeTimer;
function notify(text) {
  const el = $('#notice');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { el.hidden = true; }, 7000);
}
const loadFailed = () => notify('The instrument sounds could not be loaded. Check that the app is still running, then reload the page.');

// ---------- Drawing ----------
const press = (label, action, on, data = '') => `<button data-do="${action}" ${data} aria-pressed="${!!on}">${label}</button>`;
const option = (value, label, chosen) => `<option value="${value}" ${value == chosen ? 'selected' : ''}>${label}</option>`;

function topView() {
  const busy = ui.recording ? 'disabled' : '';
  return `
    <button class="play" data-do="play" title="Space bar">${audio.isPlaying() ? '■ Stop' : '▶ Play'}</button>
    <button class="record" data-do="record" ${busy}>Record</button>
    <span class="seg" role="group" aria-label="What to play">
      ${press('This section', 'scope', ui.scope === 'section', `data-v="section" ${busy}`)}${press('Whole song', 'scope', ui.scope === 'song', `data-v="song" ${busy}`)}
    </span>
    <label>Speed <input class="tempo" type="number" min="40" max="220" value="${song.tempo}" data-set="tempo" ${busy}></label>
    <label>Key <select data-set="key" ${busy}>${S.KEYS.map((k, i) => option(i, k, song.key)).join('')}</select></label>
    <select data-set="scale" aria-label="Notes to show" ${busy}>${option('major', 'Major', song.scale)}${option('minor', 'Minor', song.scale)}${option('all', 'All notes', song.scale)}</select>
    <button class="push" data-do="undo" ${undo.length && !ui.recording ? '' : 'disabled'}>Undo</button>
    <button data-do="redo" ${redo.length && !ui.recording ? '' : 'disabled'}>Redo</button>
    <input class="name" type="text" maxlength="60" aria-label="Song name" value="${esc(song.name)}" data-set="name">
    <button data-do="visuals" ${busy}>Visuals</button>
    <button data-do="songs" ${busy}>My songs</button>
    <button data-do="export" ${ui.exporting || ui.recording ? 'disabled' : ''}>${ui.exporting ? 'Exporting…' : 'Export'}</button>`;
}

function sectionView() {
  const s = section(), busy = ui.recording ? 'disabled' : '';
  return `
    <div class="order" role="group" aria-label="Song order">
      ${song.order.map((id, i) => press(esc(S.findSection(song, id).name), 'pick', i === ui.place, `data-v="${i}" ${busy}`)).join('')}
      <button class="add" data-do="new-section" ${busy}>+ New section</button>
    </div>
    <div class="tools">
      <label>Editing <input type="text" maxlength="30" value="${esc(s.name)}" data-set="section-name" aria-label="Section name"></label>
      <span class="seg" role="group" aria-label="Section length">${[1, 2, 4, 8].map(n => press(`${n} bar${n > 1 ? 's' : ''}`, 'bars', s.bars === n, `data-v="${n}" ${busy}`)).join('')}</span>
      <label>Time <select data-set="meter" ${busy}>${Object.keys(S.METERS).map(m => option(m, m, s.meter ?? '4/4')).join('')}</select></label>
      <span class="gap"></span>
      <button data-do="move" data-v="-1" aria-label="Move section earlier" ${ui.place ? busy : 'disabled'}>←</button>
      <button data-do="move" data-v="1" aria-label="Move section later" ${ui.place < song.order.length - 1 ? busy : 'disabled'}>→</button>
      <button data-do="repeat" title="Play this same section again later in the song" ${busy}>Repeat</button>
      <button data-do="copy" title="Make a separate copy you can change" ${busy}>Copy to edit</button>
      <button data-do="drop-section" ${song.order.length > 1 ? busy : 'disabled'}>Remove</button>
    </div>`;
}

function waveSvg(take, steps) {
  const buffer = audio.takeBuffer(take.id);
  if (!buffer) return '';
  const data = buffer.getChannelData(0), n = 200, from = Math.round((0.25 - take.nudge / 1000) * buffer.sampleRate);
  const span = Math.round(steps * S.secondsPerStep(song) * buffer.sampleRate) / n;
  const peaks = range(n).map(i => {
    let m = 0;
    for (let j = Math.floor(from + i * span); j < from + (i + 1) * span; j += 8) m = Math.max(m, Math.abs(data[j] ?? 0));
    return m;
  });
  const top = Math.max(0.05, ...peaks);
  return `<svg viewBox="0 0 ${n} 100" preserveAspectRatio="none" aria-hidden="true">${peaks.map((p, i) => { const h = Math.max(1, p / top * 90); return `<rect x="${i}" y="${50 - h / 2}" width=".7" height="${h}"/>`; }).join('')}</svg>`;
}
function miniView(track, part, steps) {
  if (track.type === 'mic') return part.take ? waveSvg(part.take, steps) : '';
  const marks = [];
  if (track.type === 'drums') {
    for (const key in part.hits) { const [p, s] = key.split(':'); marks.push([+s, S.DRUMS.findIndex(d => d[0] === p) * 9.6 + 2, 7, 0.8]); }
  } else {
    const { low, high } = S.INSTRUMENTS[track.type];
    for (const s in part.chords) marks.push([+s, 25, 50, 0.8]);
    for (const key in part.notes) { const [n, s] = key.split(':').map(Number); marks.push([s, (high - n) / (high - low) * 86 + 2, 10, 0.8]); }
  }
  return `<svg viewBox="0 0 ${steps} 100" preserveAspectRatio="none" aria-hidden="true">${marks.map(([x, y, h, w]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`).join('')}</svg>`;
}

const viewOf = track => S.INSTRUMENTS[track.type].chords ? ui.view[track.id] ?? 'chords' : 'notes';
function gridRows(track, part) {
  if (track.type === 'drums') return S.DRUMS.map(([id, label]) => ({ id, label, at: s => part.hits[`${id}:${s}`] }));
  if (viewOf(track) === 'chords') return S.chordRows(song, part, track.type).map(id => ({ id, label: S.chordName(id, track.type), at: s => part.chords[s] === id }));
  return S.noteRows(song, track, part).map(id => ({ id, label: S.noteName(id), at: s => part.notes[`${id}:${s}`] }));
}
const beatAt = s => { const [bar, beat] = S.meterOf(section()); return { bar: Math.floor(s / bar) + 1, beat: Math.floor(s % bar / beat) + 1, sub: s % bar % beat, size: beat }; };
const cellClass = (state, s) => `cell${beatAt(s).beat % 2 ? '' : ' b'}${state ? ' on' : ''}${state === 'soft' ? ' soft' : ''}`;
function gridView(track, part, steps) {
  const { size } = beatAt(0);
  const count = range(steps / size).map(i => { const b = beatAt(i * size); return `<span class="count ${b.beat === 1 ? 'bar' : ''}" style="grid-column:span ${size}">${b.beat > 1 ? b.beat : size > 2 ? `Bar ${b.bar}` : 1}</span>`; }).join('');
  const rows = gridRows(track, part).map((row, r) => `
    <button class="label" data-do="hear" data-row="${row.id}" title="Hear it">${row.label}</button>${range(steps).map(s => {
      const state = row.at(s), b = beatAt(s);
      return `<button class="${cellClass(state, s)}" data-row="${row.id}" data-s="${s}" data-r="${r}" tabindex="${r || s ? -1 : 0}" aria-pressed="${!!state}" aria-label="${row.label}, bar ${b.bar} beat ${b.beat}${(b.size === 4 ? ['', ' e', ' and', ' a'] : ['', ' and'])[b.sub]}"></button>`;
    }).join('')}`).join('');
  return `<div class="scroll"><div class="grid" data-track="${track.id}" style="--steps:${steps}"><span></span>${count}${rows}</div></div>`;
}
function micView(part, steps) {
  if (ui.recording) return `
    <div class="wave big" id="count">Getting ready…</div>
    <div class="meter"><i></i></div><button data-do="play">Stop without keeping</button>`;
  return `
    <p class="hint">Records your voice or instrument over this section, after a count of four. Wear headphones so the microphone hears only you.</p>
    <div class="wave">${part.take ? waveSvg(part.take, steps) : 'Nothing recorded in this section yet'}</div>
    <div class="tools">
      <button data-do="record">${part.take ? 'Record again' : 'Record'}</button>
      ${part.take ? `<span class="gap"></span>
        <button data-do="nudge" data-v="-10" ${part.take.nudge <= -audio.MAX_NUDGE ? 'disabled' : ''}>Earlier</button>
        <button data-do="nudge" data-v="10" ${part.take.nudge >= audio.MAX_NUDGE ? 'disabled' : ''}>Later</button>
        <span>${part.take.nudge ? `Moved ${Math.abs(part.take.nudge)} ms ${part.take.nudge < 0 ? 'earlier' : 'later'}` : 'If it sounds out of time, move it'}</span>
        <span class="gap"></span><button data-do="drop-take">Delete recording</button>` : ''}
      <button data-do="drop-track" class="link">Remove microphone</button>
    </div>`;
}
function trackView(track) {
  const s = section(), part = S.partOf(s, track), steps = S.stepCount(s), open = ui.open === track.id, name = S.INSTRUMENTS[track.type].name;
  let edit = '';
  if (open && track.type === 'mic') edit = micView(part, steps);
  else if (open) {
    const drums = track.type === 'drums';
    edit = `<div class="tools">
      ${drums ? `<span class="seg" role="group" aria-label="How hard to hit">${press('Loud hit', 'hit', ui.hit === 'loud', 'data-v="loud"')}${press('Soft hit', 'hit', ui.hit === 'soft', 'data-v="soft"')}</span>
        <span class="gap"></span><span>Start from a beat:</span>${Object.keys(S.BEATS).map(b => `<button data-do="beat" data-v="${b}">${b}</button>`).join('')}` : ''}
      ${S.INSTRUMENTS[track.type].chords ? `<span class="seg" role="group" aria-label="What to play">${press('Strum chords', 'view', viewOf(track) === 'chords', 'data-v="chords"')}${press('Pick notes', 'view', viewOf(track) === 'notes', 'data-v="notes"')}</span>` : ''}
      <span class="gap"></span><button data-do="clear">Clear</button>
      <button data-do="drop-track" class="link">Remove ${name.toLowerCase()}</button>
    </div>${gridView(track, part, steps)}`;
  }
  return `<section class="track ${track.muted ? 'muted' : ''}" data-type="${track.type}" data-id="${track.id}">
    <div class="head">
      <button class="open" data-do="open" aria-expanded="${open}">${name}</button>
      ${press('Mute', 'mute', track.muted)}
      <input type="range" min="0" max="1" step="0.01" value="${track.volume}" data-set="volume" aria-label="${name} volume">
      <button class="mini" data-do="open" tabindex="-1" aria-label="Open ${name}">${miniView(track, part, steps)}</button>
    </div>${open ? `<div class="edit">${edit}</div>` : ''}</section>`;
}

const focusKey = el => el && el !== document.body && [el.closest('[data-id]')?.dataset.id, el.dataset.do, el.dataset.set, el.dataset.v, el.dataset.row, el.dataset.s].join('|');
function render() {
  ui.place = Math.min(ui.place, song.order.length - 1);
  const focused = focusKey(document.activeElement), scroll = $('.scroll')?.scrollLeft;
  $('#top').innerHTML = topView();
  $('#main').innerHTML = `${sectionView()}${song.tracks.map(trackView).join('')}
    <div class="tools"><span>Add:</span>${Object.entries(S.INSTRUMENTS).map(([t, i]) => `<button data-do="add-track" data-v="${t}" ${ui.recording ? 'disabled' : ''}>${i.name}</button>`).join('')}</div>`;
  if (scroll) $('.scroll')?.scrollTo(scroll, 0);
  if (focused) [...document.querySelectorAll('button, input, select')].find(el => focusKey(el) === focused)?.focus({ preventScroll: true });
}

function drawPosition() {
  const pos = audio.position(), here = pos?.steps && pos.sectionId === section()?.id;
  document.body.classList.toggle('running', !!here);
  if (here) document.body.style.setProperty('--pos', Math.min(1, (pos.step + pos.since / S.secondsPerStep(song)) / pos.steps));
  document.querySelectorAll('.order [data-do=pick]').forEach((el, i) => el.classList.toggle('sounding', pos?.place === i));
  const count = $('#count');
  if (count && pos) count.textContent = pos.countIn ? `Starting in ${pos.countIn}` : 'Recording';
  if (audio.isPlaying()) requestAnimationFrame(drawPosition);
}

// ---------- Actions ----------
async function togglePlay() {
  if (audio.isPlaying()) return audio.stop();
  const started = audio.play(() => song, {
    sectionId: ui.scope === 'section' ? section().id : null,
    onEnd: () => { render(); drawPosition(); drawVisualControls(); },
  });
  render();
  requestAnimationFrame(drawPosition);
  await started.catch(loadFailed);
}
function hear(track, row, hit = 'loud') {
  if (audio.isPlaying()) return;
  const what = track.type === 'drums' ? { piece: row, hit } : viewOf(track) === 'chords' ? { chord: row } : { midi: +row };
  audio.audition(song, track, what).catch(loadFailed);
}
async function record() {
  let track = trackById(ui.open);
  if (track?.type !== 'mic') track = song.tracks.find(t => t.type === 'mic') ?? S.addTrack(song, 'mic');
  ui.open = track.id;
  ui.recording = true;
  commit();
  const target = section().id;
  try {
    const watch = () => { if (ui.recording) { drawPosition(); if (!audio.isPlaying()) requestAnimationFrame(watch); } };
    watch();
    const result = await audio.recordTake(() => song, target, track.id, level => $('.meter')?.style.setProperty('--level', Math.min(1, level * 1.5)));
    if (result) {
      await store.saveRecording(result.rec);
      S.partOf(S.findSection(song, target), track).take = { id: result.rec.id, nudge: 0 };
      notify(result.peak < 0.01 ? 'The microphone heard almost nothing. Check that the right one is selected and turned up.' : 'Recorded. Press Play to hear it with the band.');
    }
  } catch (err) {
    notify(err.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for this page in your browser settings, then press Record again.'
      : err.name === 'NotFoundError' ? 'No microphone was found. Plug one in, then press Record again.'
      : err.name === 'QuotaExceededError' ? 'There is no space left to save this recording. Delete an old song and try again.'
      : `Recording did not work: ${err.message}`);
  } finally {
    ui.recording = false;
    commit();
  }
}
async function exportAudio() {
  ui.exporting = true;
  render();
  try {
    const url = URL.createObjectURL(new Blob([await audio.renderWav(song)], { type: 'audio/wav' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${song.name.replace(/[\\/:*?"<>|]/g, '').trim() || 'song'}.wav` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    notify('Exported. The audio file is in your downloads.');
  } catch (err) { notify(`Export did not work: ${err.message}`); }
  ui.exporting = false;
  render();
}
async function showSongs() {
  await saveNow();
  const songs = await store.listSongs();
  $('#dialog').innerHTML = `<h2>My songs</h2><ul>${songs.map(s => `<li>
      <button class="grow" data-do="load-song" data-v="${s.id}">${esc(s.name)}${s.id === song.id ? ' (open now)' : ''}</button>
      <button data-do="delete-song" data-v="${s.id}" aria-label="Delete ${esc(s.name)}" ${s.id === song.id ? 'disabled' : ''}>Delete</button></li>`).join('')}</ul>
    <p class="hint">Songs are kept in this browser, on this device. Clearing the browser's data removes them.</p>
    <button data-do="new-song">New song</button> <button data-do="heavy-song">New from heavy example</button> <button data-do="close">Close</button>`;
  if (!$('#dialog').open) $('#dialog').showModal();
}
function showCredits() {
  $('#dialog').innerHTML = `<h2>Who played them</h2>
    <p><b>Drums:</b> MuldjordKit by Lars Muldjord for DrumGizmo, mixed and trimmed for Woodshed. <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></p>
    <p><b>Piano:</b> Salamander Grand Piano by Alexander Holm, trimmed for Woodshed. <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a></p>
    <p><b>Bass:</b> Yamaha RBX bass, recorded by Andrea Biasior for FreePats.</p>
    <p><b>Acoustic guitar:</b> Spanish classical guitar, recorded by Roberto for FreePats.</p>
    <p><b>Clean and heavy electric guitar:</b> FSBS guitar, from FreePats.</p>
    <p class="hint">You can use your songs however you like, including selling them. The guitars and bass are public domain (CC0). If you publish a song with the drums or piano, credit their makers as above.</p><button data-do="close">Close</button>`;
  $('#dialog').showModal();
}

const actions = {
  play: togglePlay, record, songs: showSongs, credits: showCredits, export: exportAudio,
  undo: () => travel(undo, redo),
  redo: () => travel(redo, undo),
  scope: v => { audio.stop(); ui.scope = v; render(); },
  pick(v) { const looping = audio.isPlaying() && ui.scope === 'section'; if (looping) audio.stop(); ui.place = +v; render(); if (looping) togglePlay(); },
  'new-section'() {
    const s = S.newSection(`Section ${song.sections.length + 1}`, section().bars);
    song.sections.push(s); song.order.splice(ui.place + 1, 0, s.id); ui.place++; commit();
  },
  repeat() { song.order.splice(ui.place + 1, 0, section().id); ui.place++; commit(); },
  copy() {
    const s = { ...structuredClone(section()), id: S.newId() };
    s.name = `${s.name.slice(0, 25)} copy`;
    song.sections.push(s); song.order.splice(ui.place + 1, 0, s.id); ui.place++; commit();
  },
  move(v) { const [id] = song.order.splice(ui.place, 1); ui.place += +v; song.order.splice(ui.place, 0, id); commit(); },
  'drop-section'() {
    const [id] = song.order.splice(ui.place, 1);
    if (!song.order.includes(id)) song.sections = song.sections.filter(s => s.id !== id);
    if (ui.scope === 'section') audio.stop();
    commit();
  },
  bars(v) { section().bars = +v; commit(); },   // notes past the end are kept, in case it is made longer again
  open(_, track) { if (!ui.recording) { ui.open = ui.open === track.id ? null : track.id; render(); } },
  mute(_, track) { track.muted = !track.muted; commit(); },
  hit(v) { ui.hit = v; render(); },
  view(v, track) { ui.view[track.id] = v; render(); },
  beat(v, track) { S.partOf(section(), track).hits = S.beatHits(v, section()); commit(); },
  clear(_, track) {
    const part = S.partOf(section(), track);
    part[track.type === 'drums' ? 'hits' : viewOf(track)] = {};
    commit();
  },
  nudge(v, track) { S.partOf(section(), track).take.nudge += +v; commit(); },
  'drop-take'(_, track) { S.partOf(section(), track).take = null; commit(); },
  'drop-track'(_, track) { song.tracks = song.tracks.filter(t => t !== track); commit(); notify('Removed. Press Undo to bring it back.'); },
  'add-track'(v) { ui.open = S.addTrack(song, v).id; commit(); audio.prepare(song).catch(loadFailed); },
  hear(_, track, el) { hear(track, el.dataset.row, ui.hit); },
  close: () => $('#dialog').close(),
  async 'new-song'() { await openSong(S.blankSong()); $('#dialog').close(); },
  async 'heavy-song'() { await openSong(S.heavySong()); $('#dialog').close(); },
  async 'load-song'(v) { const s = await store.loadSong(v); if (s) await openSong(s); $('#dialog').close(); },
  async 'delete-song'(v, _, el) {
    if (!confirm(`${el.getAttribute('aria-label')}? This also deletes its recordings and cannot be undone.`)) return;
    await store.deleteSong(v); showSongs();
  },
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-do]');
  if (el && !el.disabled) actions[el.dataset.do](el.dataset.v, trackById(el.closest('[data-id]')?.dataset.id), el);
});

document.addEventListener('input', e => {
  if (e.target.dataset.set !== 'volume') return;
  trackById(e.target.closest('[data-id]').dataset.id).volume = +e.target.value;
});
document.addEventListener('change', e => {
  const { set } = e.target.dataset, v = e.target.value;
  if (!set) return;
  if (set === 'tempo') {
    song.tempo = Math.min(220, Math.max(40, Math.round(+v) || song.tempo));
    if (song.sections.some(s => Object.values(s.parts).some(p => p.take))) notify('Your recordings keep their original speed. Record them again to match.');
  }
  if (set === 'key') S.changeKey(song, +v);
  if (set === 'scale') song.scale = v;
  if (set === 'meter') S.changeMeter(section(), v);
  if (set === 'name') song.name = v.trim() || 'New song';
  if (set === 'section-name') section().name = v.trim() || section().name;
  commit();
});

// ---------- Visuals ----------
function drawVisualControls() {
  $('#visuals [data-do=visuals-play]').hidden = visuals.hasFile();
  $('#visuals [data-do=visuals-play]').textContent = audio.isPlaying() ? '■ Stop my song' : '▶ Play my song';
  $('#visuals audio').hidden = $('#visuals [data-do=visuals-mine]').hidden = !visuals.hasFile();
}
Object.assign(actions, {
  visuals() { visuals.show(); drawVisualControls(); $('#visuals [data-do=visuals-close]').focus(); },
  'visuals-close'() { visuals.hide(); $('#top [data-do=visuals]').focus(); },
  'visuals-play'() { if (visuals.hasFile()) visuals.toggleFile(); else { ui.scope = audio.isPlaying() ? ui.scope : 'song'; togglePlay(); } drawVisualControls(); },
  'visuals-mine'() { visuals.unloadFile(); $('#file').value = ''; $('#file-name').textContent = 'Load a song file'; drawVisualControls(); },
  'visuals-full': () => document.fullscreenElement ? document.exitFullscreen() : $('#visuals').requestFullscreen(),
});
$('#corners').addEventListener('change', e => visuals.setCorners(+e.target.value));
$('#file').addEventListener('change', async e => {
  const [file] = e.target.files;
  if (!file) return;
  audio.stop();
  $('#file-name').textContent = file.name;
  try { await visuals.loadFile(file); } catch {
    actions['visuals-mine']();
    notify('This file could not be played. Use an MP3, M4A or WAV you own; downloads from streaming apps are locked.');
  }
  drawVisualControls();
});

// Clicking a square adds or removes it; dragging paints the same change along.
function setCell(cell, on) {
  const track = trackById(cell.closest('.grid').dataset.track), part = S.partOf(section(), track), { row, s } = cell.dataset;
  const draw = (el, state) => { el.className = cellClass(state, +s); el.setAttribute('aria-pressed', !!state); };
  if (track.type === 'drums') {
    if (on) part.hits[`${row}:${s}`] = ui.hit; else delete part.hits[`${row}:${s}`];
    draw(cell, on && ui.hit);
  } else if (viewOf(track) === 'chords') {
    if (on) part.chords[s] = row; else delete part.chords[s];
    cell.closest('.grid').querySelectorAll(`[data-s="${s}"]`).forEach(el => draw(el, on && el === cell));
  } else {
    if (track.type === 'bass' && on) {   // a bass line is one note at a time
      for (const key in part.notes) if (key.endsWith(`:${s}`)) delete part.notes[key];
      cell.closest('.grid').querySelectorAll(`[data-s="${s}"]`).forEach(el => draw(el, false));
    }
    if (on) part.notes[`${row}:${s}`] = 1; else delete part.notes[`${row}:${s}`];
    draw(cell, on);
  }
  if (on) hear(track, row, ui.hit);
}
const isOn = cell => cell.classList.contains('on') &&
  (trackById(cell.closest('.grid').dataset.track).type !== 'drums' || cell.classList.contains('soft') === (ui.hit === 'soft'));
let paint = null;
document.addEventListener('pointerdown', e => {
  const cell = e.target.closest('.cell');
  if (!cell || e.button || e.pointerType === 'touch') return;
  paint = { on: !isOn(cell), row: cell.dataset.row };
  setCell(cell, paint.on);
});
document.addEventListener('pointerover', e => {
  const cell = e.target.closest?.('.cell');
  if (paint && cell && cell.dataset.row === paint.row && isOn(cell) !== paint.on) setCell(cell, paint.on);
});
const endPaint = () => { if (paint) { paint = null; commit(); } };
document.addEventListener('pointerup', endPaint);
document.addEventListener('pointercancel', endPaint);
document.addEventListener('click', e => {   // touch and keyboard; the mouse was handled on the way down
  const cell = e.target.closest('.cell');
  if (cell && (e.detail === 0 || e.pointerType === 'touch')) { setCell(cell, !isOn(cell)); commit(); }
});

// Space plays the song, except for someone moving between buttons with the keyboard.
let keyboardNav = false;
const setNav = on => { keyboardNav = on; document.body.classList.toggle('mouse', !on); };
document.addEventListener('pointerdown', () => setNav(false), true);
document.addEventListener('keydown', e => {
  if (e.key === 'Tab' || e.key.startsWith('Arrow')) setNav(true);
  const el = e.target, typing = el.matches('input:not([type=range]), select');
  if ($('#dialog').open) return;
  if (visuals.isOpen()) {
    if (e.key === 'Escape') actions['visuals-close']();
    else if (e.key === ' ' && !el.matches('button, input, select, audio')) { e.preventDefault(); if (!e.repeat) actions['visuals-play'](); }
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing) {
    e.preventDefault();
    e.shiftKey ? actions.redo() : actions.undo();
  } else if (e.key === ' ' && !typing && !(keyboardNav && el.matches('button'))) {
    e.preventDefault();
    if (!e.repeat) togglePlay();
  } else if (el.matches('.cell') && e.key.startsWith('Arrow')) {
    e.preventDefault();
    const [dr, ds] = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    const next = el.closest('.grid').querySelector(`[data-r="${+el.dataset.r + dr}"][data-s="${+el.dataset.s + ds}"]`);
    if (next) { el.tabIndex = -1; next.tabIndex = 0; next.focus(); }
  }
});
document.addEventListener('keyup', e => {   // a mouse-focused button must not also react to the space bar
  if (e.key === ' ' && !keyboardNav && e.target.matches('button')) e.preventDefault();
});
document.addEventListener('visibilitychange', () => { if (document.hidden && song) saveNow(); });

// ---------- Start ----------
try {
  const last = localStorage.getItem('woodshed-song');
  await openSong((last && await store.loadSong(last)) || (await store.listSongs())[0] || S.exampleSong());
  navigator.storage?.persist?.();
} catch {
  if (!song) { song = S.exampleSong(); committed = JSON.stringify(song); ui.open = song.tracks[0].id; }
  render();
  notify('This browser is blocking storage, so songs will not be saved. Private windows often do this.');
}
