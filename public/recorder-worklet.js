// Passes raw microphone audio to the page, stamped with the audio clock.
registerProcessor('recorder', class extends AudioWorkletProcessor {
  process([input]) {
    if (input[0]) this.port.postMessage({ frame: currentFrame, data: input[0].slice() });
    return true;
  }
});
