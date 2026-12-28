// Puts an episode together as one sound, without a narrator: music that fades under the person's voice,
// voices brought to the same loudness, and long silences shortened. It is made on the phone, and nothing is sent.
const RATE = 32000;
const LOUDNESS = 0.1;    // What the voice is brought to.
const LONGEST = 1.1;     // Silences longer than this, in seconds,
const SHORTENED = 0.7;   // are made this long.
const EDGE = 0.04;       // How long each cut takes to fade.
const STEP = 0.02;

const bytes = async (url) => {
  const file = await fetch(url);
  if (!file.ok) throw new Error(`Sound answered ${file.status}`);
  return file.arrayBuffer();
};

// How loud each fiftieth of a second is.
function envelope(sound, from, to) {
  const data = sound.getChannelData(0);
  const size = Math.round(STEP * sound.sampleRate);
  const levels = [];
  for (let at = Math.round(from * sound.sampleRate); at < Math.min(data.length, to * sound.sampleRate); at += size) {
    let sum = 0;
    const end = Math.min(data.length, at + size);
    for (let i = at; i < end; i += 1) sum += data[i] ** 2;
    levels.push(Math.sqrt(sum / Math.max(1, end - at)));
  }
  return levels;
}

// The stretches of a passage to play, with long silences shortened, and the loudness it needs.
export function stretches(sound, from, to) {
  const levels = envelope(sound, from, to);
  const sorted = [...levels].sort((a, b) => a - b);
  const speech = sorted[Math.floor(sorted.length * 0.85)] || 0;
  const quiet = Math.max(speech * 0.08, (sorted[Math.floor(sorted.length * 0.05)] || 0) * 1.5);
  const loud = levels.filter((level) => level > speech * 0.3);
  const usual = Math.sqrt(loud.reduce((sum, level) => sum + level ** 2, 0) / Math.max(1, loud.length));
  const parts = [];
  let begin = from;
  let since = -1;
  for (let i = 0; i <= levels.length; i += 1) {
    if (levels[i] < quiet) { if (since < 0) since = i; continue; }
    if (since >= 0) {
      const long = (i - since) * STEP;
      if (long > LONGEST && since > 0 && i < levels.length) {
        parts.push([begin, from + since * STEP + SHORTENED / 2]);
        begin = from + i * STEP - SHORTENED / 2;
      }
      since = -1;
    }
  }
  parts.push([begin, Math.min(to, sound.duration)]);
  return { parts, gain: Math.min(8, LOUDNESS / (usual || LOUDNESS)) };
}

function wav(sound) {
  const data = sound.getChannelData(0);
  let peak = 0;
  for (const value of data) peak = Math.max(peak, Math.abs(value));
  const scale = Math.min(1.6, 0.92 / (peak || 1)) * 32767;
  const file = new DataView(new ArrayBuffer(44 + data.length * 2));
  const text = (at, word) => [...word].forEach((letter, i) => file.setUint8(at + i, letter.charCodeAt(0)));
  text(0, 'RIFF'); file.setUint32(4, 36 + data.length * 2, true); text(8, 'WAVEfmt ');
  file.setUint32(16, 16, true); file.setUint16(20, 1, true); file.setUint16(22, 1, true);
  file.setUint32(24, RATE, true); file.setUint32(28, RATE * 2, true); file.setUint16(32, 2, true); file.setUint16(34, 16, true);
  text(36, 'data'); file.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i += 1) file.setInt16(44 + i * 2, data[i] * scale, true);
  return new Blob([file], { type: 'audio/wav' });
}

// Resolves to { blob, seconds, starts }, where starts says when each part begins.
export async function smooth({ parts, pieces, links }) {
  const reader = new OfflineAudioContext(1, 1, RATE);
  const load = async (url) => reader.decodeAudioData(await bytes(url));
  const media = [...new Set(pieces.map((piece) => piece.media))];
  const [open, bridge, close, ...voices] = await Promise.all([
    ...['open', 'bridge', 'close'].map((name) => load(`/app/podcast/${name}.mp3`)), ...media.map((id) => load(links[id]))]);
  const recordings = new Map(media.map((id, i) => [id, voices[i]]));

  // First decide when everything plays, then make it.
  const music = [[open, 0]];
  const spoken = [];
  const starts = [];
  let now = 5.4; // The music is fading by then.
  parts.forEach((part, n) => {
    if (n) {
      music.push([bridge, now + 0.3]);
      now += 0.3 + bridge.duration - 1.5;
    }
    starts.push(n ? now - bridge.duration + 1.2 : 0);
    pieces.filter((piece) => piece.part === n).forEach((piece, i) => {
      if (i) now += 0.35;
      const { parts: runs, gain } = stretches(recordings.get(piece.media), piece.start, piece.end);
      for (const [from, to] of runs) {
        spoken.push({ sound: recordings.get(piece.media), at: now, from, long: to - from, gain });
        now += to - from - EDGE; // Each one fades into the next.
      }
      now += EDGE;
    });
  });
  music.push([close, now + 0.2]);
  const seconds = now + 0.2 + close.duration;

  const studio = new OfflineAudioContext(1, Math.ceil(seconds * RATE), RATE);
  const rumble = new BiquadFilterNode(studio, { type: 'highpass', frequency: 75 });
  const even = new DynamicsCompressorNode(studio, { threshold: -20, ratio: 2.5, attack: 0.01, release: 0.25, knee: 12 });
  rumble.connect(even).connect(studio.destination);
  for (const { sound, at, from, long, gain } of spoken) {
    const source = new AudioBufferSourceNode(studio, { buffer: sound });
    const fade = new GainNode(studio, { gain: 0 });
    fade.gain.setValueAtTime(0, at);
    fade.gain.linearRampToValueAtTime(gain, at + EDGE);
    fade.gain.setValueAtTime(gain, at + long - EDGE);
    fade.gain.linearRampToValueAtTime(0, at + long);
    source.connect(fade).connect(rumble);
    source.start(at, from, long);
  }
  for (const [sound, at] of music) {
    const source = new AudioBufferSourceNode(studio, { buffer: sound });
    source.connect(studio.destination);
    source.start(at);
  }
  return { blob: wav(await studio.startRendering()), seconds, starts };
}
