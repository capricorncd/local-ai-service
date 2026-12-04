export type Clip = {start: number; end: number};
export type EditState = {clips: Clip[]; fadeIn: number; fadeOut: number; gain: number};
export type Segment = Clip & {sourceStart: number; sourceEnd: number};

export function buildTimeline(clips: Clip[]): Segment[] {
 let offset = 0;
 return clips.map(clip => {
  const start = offset;
  offset += clip.end - clip.start;
  return {start, end: offset, sourceStart: clip.start, sourceEnd: clip.end};
 });
}

export function sourceTime(segments: Segment[], time: number) {
 const segment = segments.find(s => time < s.end);
 return segment ? segment.sourceStart + (time - segment.start) : segments.at(-1)?.sourceEnd ?? 0;
}

export function editedTime(segments: Segment[], time: number) {
 const segment = segments.find(s => time < s.sourceEnd);
 return segment ? segment.start + Math.max(0, time - segment.sourceStart) : segments.at(-1)?.end ?? 0;
}

export function removeInterval(segments: Segment[], from: number, to: number): Clip[] {
 const kept: Clip[] = [];
 for (const s of segments) {
  if (to <= s.start || from >= s.end) {
   kept.push({start: s.sourceStart, end: s.sourceEnd});
   continue;
  }
  if (from > s.start) kept.push({start: s.sourceStart, end: s.sourceStart + (from - s.start)});
  if (to < s.end) kept.push({start: s.sourceStart + (to - s.start), end: s.sourceEnd});
 }
 return kept;
}

export function fadeAt(time: number, total: number, edit: EditState) {
 return Math.max(0, Math.min(1, edit.fadeIn ? time / edit.fadeIn : 1, edit.fadeOut ? (total - time) / edit.fadeOut : 1));
}

// Create the native player's WAV directly from the retained source samples.
// Yield between blocks so a later edit can cancel an obsolete render on long songs.
export async function renderEditedWav(buffer: AudioBuffer, edit: EditState, signal: AbortSignal) {
 const rate = buffer.sampleRate, channels = buffer.numberOfChannels;
 const samples = Array.from({length: channels}, (_, c) => buffer.getChannelData(c));
 const ranges = edit.clips.map(c => ({start: Math.round(c.start * rate), end: Math.round(c.end * rate)}));
 const frames = ranges.reduce((n, range) => n + (range.end - range.start), 0);
 const size = frames * channels * 2;
 const header = new DataView(new ArrayBuffer(44));
 const tag = (offset: number, value: string) => {
  for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i));
 };
 tag(0, 'RIFF'); header.setUint32(4, size + 36, true); tag(8, 'WAVE'); tag(12, 'fmt ');
 header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, channels, true);
 header.setUint32(24, rate, true); header.setUint32(28, rate * channels * 2, true);
 header.setUint16(32, channels * 2, true); header.setUint16(34, 16, true); tag(36, 'data'); header.setUint32(40, size, true);
 const parts: BlobPart[] = [header.buffer], gain = 10 ** (edit.gain / 20), total = frames / rate;
 let written = 0, lastYield = performance.now();
 for (const range of ranges) {
  for (let first = range.start; first < range.end;) {
   signal.throwIfAborted();
   const count = Math.min(65536, range.end - first);
   const pcm = new Int16Array(count * channels);
   for (let i = 0; i < count; i++) {
    const scale = gain * fadeAt((written + i) / rate, total, edit);
    for (let c = 0; c < channels; c++) {
     const sample = Math.max(-1, Math.min(1, samples[c][first + i] * scale));
     pcm[i * channels + c] = sample * (sample < 0 ? 32768 : 32767);
    }
   }
   parts.push(new Blob([pcm.buffer]));
   first += count;
   written += count;
   if (performance.now() - lastYield > 16) {
    await new Promise(resolve => setTimeout(resolve, 0));
    lastYield = performance.now();
   }
  }
 }
 return new Blob(parts, {type: 'audio/wav'});
}
