# Woodshed

Make songs in the browser with recordings of real instruments.

**Start:** double-click `Start Woodshed.command`, or run `npm start` and open http://127.0.0.1:5173
**Test:** `npm test`

`public/` is a plain static site with no build step. Microphone recording needs `localhost` or HTTPS.

- `song.js`: song data, chords, keys, beats, WAV writing
- `engine.js`: playback, microphone recording, export
- `store.js`: songs and recordings saved in IndexedDB
- `visuals.js`: visuals that react to your song or to an audio file you load (it stays on your device)
- `app.js`: the interface

## Sounds

- Drums: [MuldjordKit](https://github.com/sfzinstruments/DrumGizmo.MuldjordKit) by Lars Muldjord for DrumGizmo, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), mixed and trimmed
- Piano: [Salamander Grand Piano](https://github.com/sfzinstruments/SalamanderGrandPiano) by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), trimmed
- Bass: [FreePats electric bass YR](https://github.com/freepats/electric-bass-YR), CC0
- Acoustic guitar: [FreePats Spanish classical guitar](https://github.com/freepats/spanish-classical-guitar), CC0
- Clean guitar: [FreePats FSBS clean](https://github.com/freepats/electric-guitar-FSBS-clean), CC0
- Heavy guitar: [FreePats FSBS dist2](https://github.com/freepats/electric-guitar-FSBS-dist2), CC0

`scripts/build-samples.py` rebuilds them: it only mixes microphones, trims, fades and sets levels.
