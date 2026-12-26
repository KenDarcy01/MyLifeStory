import { h, icon } from './dom.js';

// Safari and iPhones record best as AAC. Elsewhere, AAC comes from the computer's own encoder, which has
// given silent recordings on Windows, so use the encoder built into the browser instead.
const APPLE = /^Apple/.test(navigator.vendor);
const TYPES = APPLE
  ? ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus']
  : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=opus', 'audio/mp4'];
// Echo cancelling is for calls. Nothing plays while recording, and on some computers it silences the
// microphone. iPhones also use it to bring up quiet voices, so keep it there.
const SOUND = { echoCancellation: APPLE, noiseSuppression: true, autoGainControl: true };

export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export function micProblem(error) {
  if (error?.name === 'NotAllowedError') {
    return 'MyLifeStory needs your permission to use the microphone. Press the button again and choose Allow. If you aren’t asked, turn the microphone on for MyLifeStory or your browser in your device’s settings.';
  }
  if (error?.name === 'NotFoundError') return 'No microphone was found on this device. You can type your answer instead.';
  return 'The microphone didn’t start. Close MyLifeStory, open it and try again. If that doesn’t help, restart your device, or type your answer instead.';
}

const CHOSEN = 'mls-microphone';
const HEARD = 0.015; // How loud a sound must be, from 0 to 1, to count as someone talking.

// Opens the listening screen. Resolves to { blob, seconds, interrupted, checked } when the person finishes.
// checked resolves later, to true if the recording has no sound in it.
export async function record(question) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Recording is not supported');
  for (;;) {
    const result = await listen(question);
    if (!result.tryAgain) return result;
  }
}

// The microphones to choose from. Windows lists its default ones twice, under these extra names.
async function microphones() {
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  return devices.filter((device) => device.kind === 'audioinput' && device.label && !['default', 'communications'].includes(device.deviceId));
}

// Checks the finished recording itself, because sound can be lost after the microphone.
// Resolves to undefined if this browser can't tell.
async function isSilent(blob, seconds) {
  if (seconds > 600) return undefined; // Unpacking a long recording needs too much memory.
  let audio;
  try {
    audio = new AudioContext();
    const sound = await audio.decodeAudioData(await blob.arrayBuffer());
    return sound.getChannelData(0).every((sample) => Math.abs(sample) < HEARD);
  } catch {
    return undefined;
  } finally {
    audio?.close();
  }
}

async function listen(question) {
  const chosen = localStorage.getItem(CHOSEN);
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { ...SOUND, ...(chosen && { deviceId: { ideal: chosen } }) },
  });
  const track = stream.getAudioTracks()[0];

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
  let tryAgain = false;
  let heard = false;
  let wakeLock;
  let audio;

  const time = h('p', { class: 'time' }, '0:00');
  const bars = Array.from({ length: 17 }, () => h('span'));
  const finish = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  const hearing = h('p', { class: 'hearing' }, 'I’m listening. Take your time.');
  const help = h('div', { class: 'cant-hear', role: 'status' });
  const dialog = h('dialog', { class: 'listening', 'aria-labelledby': 'listening-title' },
    h('h2', { id: 'listening-title' }, question),
    h('div', { class: 'wave', 'aria-hidden': 'true' }, bars),
    time,
    hearing,
    help,
    h('button', { class: 'button big', onclick: finish }, icon('stop'), 'I’ve finished'));
  // The Escape key or back gesture saves the recording instead of losing it.
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(); });
  dialog.addEventListener('close', finish);
  document.body.append(dialog);
  dialog.showModal();

  const interrupt = () => { interrupted = true; finish(); };
  const onHide = () => { if (document.hidden) interrupt(); };
  document.addEventListener('visibilitychange', onHide);
  track.addEventListener('ended', interrupt);
  navigator.wakeLock?.request('screen').then((lock) => {
    if (recorder.state === 'inactive') lock.release(); else wakeLock = lock;
  }, () => {});

  // The moving bars show the person that they can be heard. Recording works without them.
  let level = () => 0;
  try {
    audio = new AudioContext();
    const analyser = audio.createAnalyser();
    analyser.fftSize = 2048;
    audio.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    level = () => {
      analyser.getFloatTimeDomainData(samples);
      return samples.reduce((loudest, sample) => Math.max(loudest, Math.abs(sample)), 0);
    };
  } catch { /* no bars */ }

  // Says so if nothing can be heard, and offers the other microphones.
  const explain = async () => {
    const others = await microphones();
    if (heard || recorder.state === 'inactive') return;
    const choice = h('select', {
      id: 'microphone',
      onchange: () => {
        localStorage.setItem(CHOSEN, choice.value);
        tryAgain = true;
        finish();
      },
    }, others.map((device) => h('option', { value: device.deviceId }, device.label)));
    choice.value = track.getSettings().deviceId;
    if (choice.selectedIndex < 0) choice.value = others.find((device) => track.label.includes(device.label))?.deviceId ?? '';
    help.replaceChildren(...[
      h('p', {}, h('strong', {}, 'I can’t hear you yet.'), ' If you’re already talking, check that your microphone is plugged in and switched on.'),
      others.length > 1 && h('label', { for: 'microphone' }, 'Or choose a different microphone'),
      others.length > 1 && choice,
    ].filter(Boolean));
  };

  const levels = new Array(bars.length).fill(0);
  let quietFor = 0;
  let heardAt = -Infinity;
  const ticker = setInterval(() => {
    time.textContent = clock((performance.now() - started) / 1000);
    // Browsers can hold back sound processing, which would look like silence.
    const working = audio?.state === 'running';
    if (audio && !working) audio.resume().catch(() => {});
    const loudness = working ? level() : 0;
    if (loudness > HEARD) {
      heard = true;
      heardAt = performance.now();
      help.replaceChildren();
    } else if (working && !heard) {
      quietFor += 1;
      if (quietFor === 50) explain(); // 5 seconds
    }
    // Stays on through the short gaps between words.
    const hears = performance.now() - heardAt < 1500;
    if (hears !== hearing.classList.contains('on')) {
      hearing.classList.toggle('on', hears);
      hearing.textContent = hears ? 'I can hear you' : 'I’m listening. Take your time.';
    }
    levels.push(Math.min(1, Math.sqrt(loudness) * 1.3)); // Quiet voices should still move the bars.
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
      const seconds = (performance.now() - started) / 1000;
      if (tryAgain) resolve({ tryAgain });
      else if (blob.size) resolve({ blob, seconds, interrupted, checked: isSilent(blob, seconds) });
      else reject(new Error('The recording was empty'));
    };
  });
}
