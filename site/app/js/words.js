// Turning recordings into written words. The work is done online by supabase/functions/mls-transcribe,
// and only for people who have said yes. This asks them, and fetches the words when they are ready.
import { h, icon, say, dialog } from './dom.js';
import { cloud, wantsWords, setWantsWords, writeOut, fetchWords } from './cloud.js';
import * as store from './store.js';

const SOON = 5000;
const LATER = 60000;
const MUCH_LATER = 30 * 60000;

let timer;
let wait = SOON;
let busy = false;
let notBefore = 0; // After a problem, saving something else shouldn't start another try straight away.
let checked = false; // The first time after opening, always ask, so that nothing is left behind at the service.

// Asks whether to write down what the person says, or whether to stop. Resolves to true if that changed.
export async function askWords() {
  const on = wantsWords() === 'yes';
  const answer = await dialog('ask', (close) => (on ? [
    h('h2', { id: 'dialog-title' }, 'Stop writing down what you say?'),
    h('p', {}, 'We won’t send any more of your recordings to be written down. The words you already have will stay.'),
    h('button', { class: 'button', onclick: () => close() }, 'Keep writing it down'),
    h('button', { class: 'button outline', onclick: () => close('no') }, 'Stop'),
  ] : [
    h('h2', { id: 'dialog-title' }, 'Shall we write down what you say?'),
    h('p', {}, 'We can write out your recordings for your book, including the ones you’ve already made.'),
    h('p', {}, 'We’d send them to a company called AssemblyAI, whose computers in Europe write down the words. Its staff would only see them to fix a fault.'),
    h('p', {}, 'It doesn’t train its computers on them, and deletes its copies within two days. You can stop at any time, under “Me”.'),
    h('button', { class: 'button', onclick: () => close('yes') }, 'Yes, write it down'),
    h('button', { class: 'button outline', onclick: () => close('no') }, 'No, thank you'),
  ]));
  if (!answer) return false;
  try {
    await setWantsWords(answer);
  } catch (error) {
    say(error.message);
    return false;
  }
  dispatchEvent(new Event('wordschange'));
  if (answer === 'yes') {
    say('We’ll write down what you’ve said. The words appear under each recording.');
    notBefore = 0;
    run();
  }
  return true;
}

// On My book, for someone who has recordings saved online and hasn't been asked yet.
export function wordsOffer(media) {
  const any = [...media.values()].flat().some((item) => item.kind === 'audio' && item.syncedAt);
  if (!cloud.user || wantsWords() || !any) return null;
  const row = h('button', { class: 'row white', onclick: async () => { if (await askWords()) row.remove(); } },
    icon('lines', 28), h('span', { class: 'grow' }, h('b', {}, 'See your words written down'),
      h('span', { class: 'sub' }, 'From your recordings')), icon('next', 24, 2.6));
  return row;
}

// For a recording that couldn't be written down.
export async function tryAgain(id) {
  say('Trying again…');
  await store.keepWords([{ id, status: 'working', text: '' }]);
  dispatchEvent(new Event('wordschange'));
  notBefore = 0;
  await run(id);
}

async function run(again) {
  clearTimeout(timer);
  const user = cloud.user?.id;
  if (busy || !user || !navigator.onLine || Date.now() < notBefore) return;
  const waiting = await store.unwritten();
  if (wantsWords() === 'yes' ? !waiting.length && checked : checked || !wantsWords()) return;
  busy = true;
  let next = 0;
  try {
    const { working, left, full, trouble } = await writeOut(again);
    const words = await fetchWords(waiting.map((item) => item.id));
    if (cloud.user?.id !== user) return; // Signed out while waiting.
    checked = !working;
    if (await store.keepWords(words)) {
      wait = SOON;
      dispatchEvent(new Event('wordschange'));
    }
    if (trouble) next = MUCH_LATER / 6;
    else if (working || (left && !full)) { next = wait; wait = Math.min(LATER, wait * 1.5); }
    else if (full) next = MUCH_LATER;
  } catch (error) {
    console.warn('Words', error);
    next = MUCH_LATER;
  } finally {
    busy = false;
  }
  if (next > LATER) notBefore = Date.now() + next;
  if (next) timer = setTimeout(run, next);
}

export function startWords() {
  // Each time everything has been saved online, there may be a new recording to write down.
  addEventListener('cloudsaved', () => { wait = SOON; run(); });
}
