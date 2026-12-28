// A page for listening to trial episodes with a private link. Only for the preview: don't merge this.
// The key is after the # in the link, so it isn't sent to the website, only to the function that checks it.
import { h, icon, show } from './dom.js';
import { THEMES } from './questions.js';
import { smooth } from './smooth.js';
import { clock } from './recorder.js';
import { episodePlayer, pieceDot, clean, WHY, minutes, lengthOf, questionText } from './podcast.js';

const FUNCTION = 'https://fpgrghfzlpfxoshlamjo.supabase.co/functions/v1/mls-trial';
const key = location.hash.slice(1);

const tell = (text) => show({ title: 'Trial episodes' }, h('h1', {}, 'Trial episodes'), h('p', { class: 'note' }, text));

function list(data) {
  clean();
  show({ title: 'Trial episodes' }, h('h1', {}, 'Trial episodes'),
    h('p', { class: 'sub' }, 'Made from real recordings, without an interviewer. You can hear the first version from each episode.'),
    h('ul', { class: 'list' }, data.episodes.map((episode) => h('li', {}, h('button', { class: 'row white', onclick: () => one(data, episode) },
      icon('headphones', 28), h('span', { class: 'grow' }, h('b', {}, episode.title),
        h('span', { class: 'sub' }, minutes(lengthOf(episode.pieces.filter((piece) => piece.part !== null))))), icon('next', 24, 2.6))))));
  scrollTo(0, 0);
}

// A player for an episode that has been put together as one sound.
function onePlayer(made, parts) {
  const audio = new Audio(URL.createObjectURL(made.blob));
  const button = h('button', { class: 'dot large play' });
  const place = h('input', { type: 'range', min: 0, max: Math.floor(made.seconds), step: 1, value: 0, 'aria-label': 'Place in the episode' });
  const gone = h('span');
  const title = h('p', { class: 'sub strong' });
  let dragging = false;
  const draw = () => {
    button.replaceChildren(icon(audio.paused ? 'play' : 'pause', 34));
    button.setAttribute('aria-label', audio.paused ? 'Play' : 'Pause');
    if (!dragging) { place.value = audio.currentTime; gone.textContent = clock(audio.currentTime); }
    title.textContent = parts[made.starts.findLastIndex((start) => start <= audio.currentTime + 0.1)]?.title ?? '';
  };
  for (const name of ['play', 'pause', 'timeupdate', 'seeked', 'ended']) audio.addEventListener(name, draw);
  button.addEventListener('click', () => {
    if (!audio.paused) { audio.pause(); return; }
    dispatchEvent(new CustomEvent('stopaudio', { detail: audio }));
    audio.play();
  });
  place.addEventListener('input', () => { dragging = true; gone.textContent = clock(Number(place.value)); });
  place.addEventListener('change', () => { dragging = false; audio.currentTime = Number(place.value); });
  addEventListener('stopaudio', (event) => { if (event.detail !== audio) audio.pause(); });
  draw();
  const jump = (by, image, label) => h('button', { class: 'dot pale', 'aria-label': label, onclick: () => { audio.currentTime = Math.max(0, audio.currentTime + by); } }, icon(image, 26));
  return {
    toPart: (n) => { audio.currentTime = made.starts[n]; if (audio.paused) button.click(); },
    box: h('section', { class: 'hero listen' }, title,
      h('div', { class: 'controls' }, jump(-15, 'rewind', 'Back 15 seconds'), button, jump(15, 'forward', 'On 15 seconds')),
      place, h('div', { class: 'pair sub' }, gone, h('span', {}, clock(made.seconds)))),
  };
}

const ready = new Map(); // Episodes that have been put together.

async function one(data, episode, first) {
  dispatchEvent(new CustomEvent('stopaudio', {})); // Stops what is playing.
  clean();
  const items = new Map(episode.pieces.map((piece) => [piece.media, { id: piece.media, url: data.links[piece.media] }]));
  const used = episode.pieces.filter((piece) => piece.part !== null);
  const out = episode.pieces.filter((piece) => piece.part === null);
  const chapter = { title: episode.title, theme: THEMES.includes(episode.title) ? episode.title : '' };
  let player;
  if (first) player = episodePlayer({ chapter, episode, pieces: used, items });
  else {
    try {
      if (!ready.has(episode)) {
        show({ title: episode.title }, h('h1', {}, episode.title), h('p', { class: 'note' }, 'Putting it together. This takes a few seconds…'));
        ready.set(episode, await smooth({ parts: episode.parts, pieces: used, links: data.links }));
      }
      player = onePlayer(ready.get(episode), episode.parts);
    } catch (error) {
      console.error(error);
      tell('Sorry, that didn’t work on this device. Please close the page and try the link again.');
      return;
    }
  }
  const { box, toPart } = player;
  show({ title: episode.title }, h('h1', {}, episode.title), box,
    h('button', { class: 'button outline small', onclick: () => one(data, episode, !first) }, first ? 'Hear it without the interviewer' : 'Hear the first version, with the interviewer'),
    h('h2', {}, 'In this episode'),
    h('ol', { class: 'list' }, episode.parts.map((part, i) => h('li', {}, h('button', { class: 'row', onclick: () => toPart(i) },
      icon('play', 24), h('span', { class: 'grow' }, h('b', {}, part.title),
        h('span', { class: 'sub' }, [first && questionText[part.question], minutes(lengthOf(used.filter((piece) => piece.part === i)))].filter(Boolean).map((line) => h('span', { class: 'sub' }, line)))))))),
    h('h2', {}, 'Left out'),
    out.length ? h('ul', { class: 'list' }, out.map((piece) => h('li', { class: 'row white' }, pieceDot(piece, items),
      h('span', { class: 'grow' }, h('b', {}, (WHY[piece.why] ?? WHY.other)[0]), h('span', { class: 'sub' }, piece.text))))) : h('p', {}, 'Nothing. Everything recorded is in the episode.'),
    h('button', { class: 'button outline', onclick: () => list(data) }, 'All the episodes'));
  scrollTo(0, 0);
}

async function open() {
  if (!key) { tell('This link isn’t complete.'); return; }
  tell('One moment…');
  try {
    const answer = await fetch(FUNCTION, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, action: 'listen' }) });
    const data = await answer.json();
    if (!answer.ok) { tell(data.error); return; }
    if (!data.episodes.length) { tell('There are no episodes yet.'); return; }
    list(data);
  } catch (error) {
    console.error(error);
    tell('The episodes couldn’t be fetched. Check that you’re connected to the internet, then try again.');
  }
}
open();
