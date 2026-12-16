export const WAVE_WARNING_PEAK = 10 ** (-6 / 20);
export const WAVE_COLORS = {
  plot: '#102f52', bar: '#098cc5', warning: '#eaa044', clipping: '#ef5c5d',
  fadeIn: '#7ed1ec', fadeOut: '#b4baff',
};

export function waveformPeaks(buffer: AudioBuffer) {
  const bins = Math.min(65536, buffer.length);
  const peaks = new Float32Array(bins);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) {
      const bin = Math.floor(i * bins / samples.length);
      peaks[bin] = Math.max(peaks[bin], Math.abs(samples[i]));
    }
  }
  return peaks;
}
