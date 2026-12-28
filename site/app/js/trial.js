// A page for listening to trial episodes with a private link. Only for the preview: don't merge this.
// The key is after the # in the link, so it isn't sent to the website, only to the function that checks it.
import { h, icon, show } from './dom.js';
import { THEMES } from './questions.js';
import { episodePlayer, pieceDot, clean, WHY, minutes, lengthOf, questionText } from './podcast.js';

const FUNCTION = 'https://fpgrghfzlpfxoshlamjo.supabase.co/functions/v1/mls-trial';
const key = location.hash.slice(1);

const tell = (text) => show({ title: 'Trial episodes' }, h('h1', {}, 'Trial episodes'), h('p', { class: 'note' }, text));

function list(data) {
  clean();
  show({ title: 'Trial episodes' }, h('h1', {}, 'Trial episodes'),
    h('p', { class: 'sub' }, 'Made from real recordings. The narrator is a computer voice.'),
    h('ul', { class: 'list' }, data.episodes.map((episode) => h('li', {}, h('button', { class: 'row white', onclick: () => one(data, episode) },
      icon('headphones', 28), h('span', { class: 'grow' }, h('b', {}, episode.title),
        h('span', { class: 'sub' }, minutes(lengthOf(episode.pieces.filter((piece) => piece.part !== null))))), icon('next', 24, 2.6))))));
  scrollTo(0, 0);
}

function one(data, episode) {
  clean();
  const items = new Map(episode.pieces.map((piece) => [piece.media, { id: piece.media, url: data.links[piece.media] }]));
  const used = episode.pieces.filter((piece) => piece.part !== null);
  const out = episode.pieces.filter((piece) => piece.part === null);
  const chapter = { title: episode.title, theme: THEMES.includes(episode.title) ? episode.title : '' };
  const { box, toPart } = episodePlayer({ chapter, episode, pieces: used, items });
  show({ title: episode.title }, h('h1', {}, episode.title), box,
    h('h2', {}, 'In this episode'),
    h('ol', { class: 'list' }, episode.parts.map((part, i) => h('li', {}, h('button', { class: 'row', onclick: () => toPart(i) },
      icon('play', 24), h('span', { class: 'grow' }, h('b', {}, part.title),
        h('span', { class: 'sub' }, [questionText[part.question], minutes(lengthOf(used.filter((piece) => piece.part === i)))].filter(Boolean).map((line) => h('span', { class: 'sub' }, line)))))))),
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
