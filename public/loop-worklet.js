// Hands over the microphone exactly as it arrives, stamped with the audio clock, so a recording can be lined up with the beat.
registerProcessor('loop-recorder', class extends AudioWorkletProcessor {
  process([input]) {
    if (input[0]) {
      const mix = new Float32Array(input[0].length);
      for (const side of input) for (let i = 0; i < mix.length; i++) mix[i] += side[i] / input.length;
      this.port.postMessage({ at: currentFrame, mix }, [mix.buffer]);
    }
    return true;
  }
});
