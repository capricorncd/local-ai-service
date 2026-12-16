export type ClipLevel = {gain_db?: number; muted?: boolean};
export type Clip = {start: number; end: number} & ClipLevel;
export type EditState = {clips: Clip[]; fadeIn: number; fadeOut: number; gain: number; muted?: boolean};
export type Segment = {start: number; end: number; clip: Clip; scale: number};
export const MAX_CLIPS = 200;
// Summing split durations can move a boundary by a fraction of a sample.
export const TIME_EPSILON = 1e-8;

export function editPayload(edit: EditState, revision: string) {
 return {
  revision, clips: edit.clips, fade_in: edit.fadeIn, fade_out: edit.fadeOut,
  gain_db: edit.gain, muted: edit.muted,
 };
}

export function masterScale(edit: EditState) {
 return edit.muted ? 0 : 10 ** (edit.gain / 20);
}

function clipScale(clip: Clip) {
 return clip.muted ? 0 : 10 ** ((clip.gain_db ?? 0) / 20);
}

export function buildTimeline(clips: Clip[]): Segment[] {
 let offset = 0;
 return clips.map(clip => {
  const start = offset;
  offset += clip.end - clip.start;
  return {start, end: offset, clip, scale: clipScale(clip)};
 });
}

export function sourceTime(segments: Segment[], time: number) {
 const segment = segments.find(s => time < s.end);
 return segment ? segment.clip.start + (time - segment.start) : segments.at(-1)?.clip.end ?? 0;
}

export function overlaps(s: Segment, from: number, to: number) {
 return Math.min(to, s.end) - Math.max(from, s.start) > TIME_EPSILON;
}

// A null level removes the interval. For a level edit only split at the two
// selection edges, retaining source coordinates and all other clip settings.
export function editInterval(segments: Segment[], from: number, to: number, level: ClipLevel | null): Clip[] {
 const kept: Clip[] = [];
 for (const s of segments) {
  const clip = s.clip;
  if (!overlaps(s, from, to)) {
   kept.push(clip);
   continue;
  }
  const start = from > s.start + TIME_EPSILON ? clip.start + (from - s.start) : clip.start;
  const end = to < s.end - TIME_EPSILON ? clip.start + (to - s.start) : clip.end;
  if (start > clip.start) kept.push({...clip, end: start});
  if (level) kept.push({...clip, start, end, ...level});
  if (end < clip.end) kept.push({...clip, start: end});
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
 const ranges = edit.clips.map(c => ({
  start: Math.round(c.start * rate), end: Math.round(c.end * rate), scale: clipScale(c),
 }));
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
 const parts: BlobPart[] = [header.buffer], gain = masterScale(edit), total = frames / rate;
 let written = 0, lastYield = performance.now();
 for (const range of ranges) {
  const rangeGain = gain * range.scale;
  for (let first = range.start; first < range.end;) {
   signal.throwIfAborted();
   const count = Math.min(65536, range.end - first);
   const pcm = new Int16Array(count * channels);
   for (let i = 0; rangeGain && i < count; i++) {
    const scale = rangeGain * fadeAt((written + i) / rate, total, edit);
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
