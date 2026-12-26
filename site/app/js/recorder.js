import { h, icon } from './dom.js';

// AAC in MP4 plays everywhere, so prefer it. Browsers that can't make it use WebM.
const TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'];

export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export function micProblem(error) {
  if (error?.name === 'NotAllowedError') {
    return 'MyLifeStory needs your permission to use the microphone. Press the button again and choose Allow. If you aren’t asked, turn the microphone on for MyLifeStory or your browser in your device’s settings.';
  }
  if (error?.name === 'NotFoundError') return 'No microphone was found on this device. You can type your answer instead.';
  return 'The microphone didn’t start. Close MyLifeStory, open it and try again. If that doesn’t help, restart your device, or type your answer instead.';
}

// Opens the listening screen. Resolves to { blob, seconds, interrupted } when the person finishes.
export async function record(question) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Recording is not supported');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });

  let recorder;
  try {
    const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
    recorder.start(1000);
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    throw error;
  }

  const chunks = [];
  const started = performance.now();
  let interrupted = false;
  let wakeLock;
  let audio;

  const time = h('p', { class: 'time' }, '0:00');
  const bars = Array.from({ length: 17 }, () => h('span'));
  const finish = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  const dialog = h('dialog', { class: 'listening', 'aria-labelledby': 'listening-title' },
    h('h2', { id: 'listening-title' }, question),
    h('div', { class: 'wave', 'aria-hidden': 'true' }, bars),
    time,
    h('p', { class: 'calm' }, 'I’m listening. Take your time.'),
    h('button', { class: 'button big', onclick: finish }, icon('stop'), 'I’ve finished'));
  // The Escape key or back gesture saves the recording instead of losing it.
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(); });
  dialog.addEventListener('close', finish);
  document.body.append(dialog);
  dialog.showModal();

  const interrupt = () => { interrupted = true; finish(); };
  const onHide = () => { if (document.hidden) interrupt(); };
  document.addEventListener('visibilitychange', onHide);
  stream.getAudioTracks()[0].addEventListener('ended', interrupt);
  navigator.wakeLock?.request('screen').then((lock) => {
    if (recorder.state === 'inactive') lock.release(); else wakeLock = lock;
  }, () => {});

  // The moving bars show the person that they can be heard. Recording works without them.
  let level = () => 0;
  try {
    audio = new AudioContext();
    const analyser = audio.createAnalyser();
    analyser.fftSize = 512;
    audio.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    level = () => {
      analyser.getByteTimeDomainData(samples);
      return Math.min(1, Math.max(...samples.map((s) => Math.abs(s - 128))) / 50);
    };
  } catch { /* no bars */ }
  const levels = new Array(bars.length).fill(0);
  const ticker = setInterval(() => {
    time.textContent = clock((performance.now() - started) / 1000);
    levels.push(level());
    levels.shift();
    bars.forEach((bar, i) => { bar.style.height = `${8 + levels[i] * 56}px`; });
  }, 100);

  return new Promise((resolve, reject) => {
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onerror = interrupt;
    recorder.onstop = () => {
      clearInterval(ticker);
      document.removeEventListener('visibilitychange', onHide);
      stream.getTracks().forEach((track) => track.stop());
      audio?.close();
      wakeLock?.release();
      dialog.close();
      dialog.remove();
      const blob = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type || 'audio/mp4' });
      if (blob.size) resolve({ blob, seconds: (performance.now() - started) / 1000, interrupted });
      else reject(new Error('The recording was empty'));
    };
  });
}
