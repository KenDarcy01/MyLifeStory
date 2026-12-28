// My podcast: each chapter as an episode, made of the person's own recordings. An episode is a list of
// passages, chosen by supabase/functions/mls-episode, and it is put together as it plays: a passage, the
// next one, a question from the narrator, some music. No new sound is ever made from the person's voice.
import { h, icon, say, dialog, show } from './dom.js';
import { clock } from './recorder.js';
import { cloud, wantsWords, wantsEpisodes, setWantsEpisodes, makeEpisode, fetchEpisodes, savePieces, onlineUrl } from './cloud.js';
import { QUESTIONS, THEMES, questionsFor } from './questions.js';
import { CLIPS } from './clips.js';
import * as store from './store.js';

const LOOK_AGAIN = 4000;
const TOO_LONG = 8 * 60000; // Something that takes longer than this has stopped, and can be asked for again.
const GAP = 0.45; // Seconds of quiet between passages.
const SKIP = 15;

export const questionText = Object.fromEntries([...QUESTIONS, ...questionsFor({})].map(({ id, text }) => [id, text]));
export const WHY = {
  off_topic: ['About something else', 'These may belong in another chapter.'],
  repeated: ['You told it more than once', 'Another telling is in the episode.'],
  false_start: ['Begun again', 'These were started and then broken off, or begun again.'],
  not_story: ['Not part of the story', 'Such as talking about the recording itself.'],
  mine: ['Left out by you', ''],
  other: ['Everything else', 'These didn’t find a place.'],
};

let episodes = null; // A Map from chapter id to its episode, once it has been fetched.
let owner;           // Whose they are.
let leaving = [];    // What to stop when the screen changes.
let drawing = 0;     // Goes up with each screen, so that one that was still being prepared isn't shown over it.

export function clean() {
  drawing += 1;
  leaving.forEach((stop) => stop());
  leaving = [];
  return drawing;
}
addEventListener('hashchange', clean);

// Fetches the episodes. Resolves to true if anything is different.
async function fetchAll() {
  const user = cloud.user?.id;
  const rows = await fetchEpisodes();
  if (cloud.user?.id !== user) return false;
  const before = JSON.stringify([...(episodes ?? [])]);
  const had = episodes !== null;
  episodes = new Map(rows.map((row) => [row.chapter_id, row]));
  owner = user;
  return !had || JSON.stringify([...episodes]) !== before;
}

const isWorking = (episode) => episode?.status === 'working' && Date.now() - Date.parse(episode.asked_at) < TOO_LONG;

// Shows what we have straight away, then fetches what is online and calls draw again if it is different.
function keepFresh(draw, always) {
  const here = location.hash;
  let timer;
  let stopped = false;
  leaving.push(() => { stopped = true; clearTimeout(timer); });
  const look = async () => {
    let changed = false;
    try {
      changed = await fetchAll();
    } catch (error) {
      console.warn('Episodes', error);
      if (!stopped && !episodes) draw(true);
    }
    if (stopped || location.hash !== here) return;
    const over = always && episodes && ![...episodes.values()].some(isWorking);
    if ((changed || over) && !document.querySelector('dialog[open]')) draw(); // Not over a message that is open.
    else if (always) timer = setTimeout(look, LOOK_AGAIN);
  };
  if (always) timer = setTimeout(look, LOOK_AGAIN);
  else look();
}

// A chapter with its recordings and its episode, as far as this device knows.
async function about(id) {
  if (owner !== cloud.user?.id) episodes = null;
  const [chapters, stories, media] = await Promise.all([store.allChapters(), store.allStories(), store.mediaByStory()]);
  const chapter = chapters.find((item) => item.id === id);
  const recordings = stories.filter((story) => story.chapterId === id).flatMap((story) => media.get(story.id) ?? [])
    .filter((item) => item.kind === 'audio');
  const items = new Map(recordings.map((item) => [item.id, item]));
  const episode = episodes?.get(id);
  // A recording that has been deleted, or moved to another chapter, isn't in this episode any more.
  const pieces = (episode?.pieces ?? []).filter((piece) => items.has(piece.media));
  const heard = new Set(episode?.heard);
  return {
    chapter, items, episode, pieces, recordings,
    ready: recordings.filter((item) => item.words?.status === 'done' && item.words.text),
    waiting: recordings.filter((item) => !['done', 'failed'].includes(item.words?.status) && !item.tooBig),
    added: recordings.filter((item) => item.words?.status === 'done' && item.words.text && !heard.has(item.id)),
  };
}

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const lengthOf = (pieces) => pieces.reduce((total, piece) => total + piece.end - piece.start, 0);
export const minutes = (seconds) => (seconds < 60 ? 'Less than a minute' : count(Math.round(seconds / 60), 'minute', 'minutes'));
const opening = (text, most = 90) => (text.length <= most ? text : `${text.slice(0, text.lastIndexOf(' ', most) + 1 || most).trim()}…`);

/* Asking first */

async function answer(value) {
  try {
    await setWantsEpisodes(value);
    return true;
  } catch (error) {
    say(error.message);
    return false;
  }
}

// Asks once whether the written words may be used for this. Resolves to true if they may.
async function mayMake() {
  if (wantsEpisodes() === 'yes') return true;
  const yes = await dialog('ask', (close) => [
    h('h2', { id: 'dialog-title' }, 'Shall we put your episode together?'),
    h('p', {}, 'We’d send this chapter’s written words, titles and dates to a company called Anthropic. Its program, Claude, chooses which parts to play. Your recordings aren’t sent.'),
    h('p', {}, 'You’ll hear only your own words, in your own voice, and you can change what it chose.'),
    h('p', {}, 'Anthropic doesn’t train its programs on your words, and normally deletes them within 30 days.'),
    h('button', { class: 'button', onclick: () => close('yes') }, 'Yes, put it together'),
    h('button', { class: 'button outline', onclick: () => close() }, 'No, thank you'),
  ]) === 'yes';
  return yes && answer('yes');
}

// For the Me tab. Resolves to true if the person stopped it.
export async function stopEpisodes() {
  const sure = await dialog('ask', (close) => [
    h('h2', { id: 'dialog-title' }, 'Stop putting your podcast together?'),
    h('p', {}, 'We won’t send any more of your written words to Anthropic. The episodes you already have will stay.'),
    h('button', { class: 'button', onclick: () => close() }, 'Keep it on'),
    h('button', { class: 'button outline', onclick: () => close('no') }, 'Stop'),
  ]) === 'no';
  return sure && answer('no');
}

async function make(id, again) {
  if (again && !await dialog('ask', (close) => [
    h('h2', { id: 'dialog-title' }, 'Put it together again?'),
    h('p', {}, 'It will use everything in the chapter now. Any changes you made to the order will be lost.'),
    h('button', { class: 'button', onclick: () => close('yes') }, 'Put it together again'),
    h('button', { class: 'button outline', onclick: () => close() }, 'Leave it as it is'),
  ])) return;
  if (!await mayMake()) return;
  try {
    const result = await makeEpisode(id);
    if (result === 'full') { say('That’s a lot of episodes for one month. Please try again in a few weeks.'); return; }
    await fetchAll();
  } catch (error) {
    console.error(error);
    say(navigator.onLine ? 'Sorry, that didn’t work just now. Please try again later.' : 'You don’t seem to be connected to the internet. Please try again when you are.');
    return;
  }
  if (location.hash === `#/episode/${id}`) episodeView(id);
}

/* Playing */

const themeClip = (chapter) => (chapter.title === chapter.theme && CLIPS[`open-${THEMES.indexOf(chapter.theme) + 1}`] ? `open-${THEMES.indexOf(chapter.theme) + 1}` : 'open');
const clip = (name, part) => ({ clip: name, from: 0, to: CLIPS[name], part });
const passage = (piece) => ({ media: piece.media, from: piece.start, to: piece.end, part: piece.part });

// Everything an episode plays, one after another.
function running({ chapter, episode, pieces }) {
  const parts = episode.parts.map((part, i) => ({ ...part, i, pieces: pieces.filter((piece) => piece.part === i) })).filter((part) => part.pieces.length);
  return [
    clip(themeClip(chapter), parts[0]?.i),
    ...parts.flatMap((part, n) => [
      n > 0 && clip('bridge', part.i),
      CLIPS[part.question] && clip(part.question, part.i),
      ...part.pieces.map(passage),
    ]),
    clip('close', parts.at(-1)?.i),
  ].filter(Boolean);
}

// Plays a list of parts of sounds as if it were one. draw({ playing, at, total, part, loading }) is told how it goes.
function sequence(list, items, draw) {
  const audio = new Audio(); // One for everything, because iPhones only let a tap start sound once.
  audio.preload = 'auto';
  const starts = [];
  let total = 0;
  for (const segment of list) { starts.push(total); total += segment.to - segment.from; }
  const sources = new Map();
  let now = 0;       // Which part of the list,
  let offset = 0;    // and how far into it, in seconds.
  let playing = false;
  let loading = false;
  let turn = 0;      // Goes up whenever something else is asked for, so that late answers are ignored.
  let timer;

  const tellHow = () => draw({ playing, loading, at: Math.min(total, starts[now] + offset), total, part: list[now].part });

  // Recordings are fetched whole, because only then can every browser start in the middle of one.
  const source = (segment) => {
    if (segment.clip) return `/app/podcast/${segment.clip}.mp3`;
    if (!sources.has(segment.media)) {
      const item = items.get(segment.media);
      const url = item.blob ? URL.createObjectURL(item.blob) : (async () => {
        const file = await fetch(item.url ?? await onlineUrl(item));
        if (!file.ok) throw new Error(`Recording answered ${file.status}`);
        return URL.createObjectURL(await file.blob());
      })();
      sources.set(segment.media, url);
      if (typeof url !== 'string') url.then((ready) => sources.set(segment.media, ready), () => sources.delete(segment.media));
    }
    return sources.get(segment.media);
  };

  const event = (name, most) => new Promise((resolve, reject) => {
    const finish = (work) => () => { clearTimeout(limit); audio.removeEventListener(name, good); audio.removeEventListener('error', bad); work(); };
    const good = finish(resolve);
    const bad = finish(() => reject(audio.error ?? new Error('Sound problem')));
    const limit = setTimeout(finish(() => reject(new Error(`No ${name}`))), most);
    audio.addEventListener(name, good);
    audio.addEventListener('error', bad);
  });

  function halt() {
    turn += 1;
    clearTimeout(timer);
    audio.pause();
    playing = false;
    loading = false;
  }

  function watch(mine) {
    if (mine !== turn) return;
    const segment = list[now];
    offset = Math.max(0, audio.currentTime - segment.from);
    const left = segment.to - audio.currentTime;
    if (left <= 0.015 || audio.ended) { onward(mine); return; }
    if (audio.paused) { halt(); tellHow(); return; } // The phone stopped it, such as for a call.
    tellHow();
    timer = setTimeout(() => watch(mine), Math.min(250, left * 1000));
  }

  function onward(mine) {
    audio.pause();
    if (now + 1 >= list.length) { halt(); now = 0; offset = 0; tellHow(); return; }
    const quiet = list[now].media && list[now + 1].media ? GAP : 0.1;
    now += 1;
    offset = 0;
    timer = setTimeout(() => { if (mine === turn) start(); }, quiet * 1000);
  }

  async function start() {
    clearTimeout(timer);
    turn += 1;
    const mine = turn;
    const segment = list[now];
    const target = segment.from + offset;
    playing = true;
    loading = true;
    tellHow();
    try {
      let url = source(segment);
      if (typeof url !== 'string') url = await url;
      if (mine !== turn) return;
      if (audio.dataset.url !== url) {
        audio.dataset.url = url;
        audio.src = url;
      }
      // Play without sound while finding the place: iPhones load nothing until they are asked to play.
      audio.muted = target > 0.05;
      const began = audio.play();
      if (audio.readyState < 1) await Promise.all([event('loadedmetadata', 20000), began]);
      else await began;
      if (mine !== turn) return;
      if (target > 0.05) {
        // A recording straight from a microphone doesn't know how long it is until it has been looked through.
        if (audio.duration === Infinity) {
          const known = event('durationchange', 20000);
          audio.currentTime = 1e7;
          await known;
          if (mine !== turn) return;
        }
        const found = event('seeked', 20000);
        audio.currentTime = target;
        await found;
        if (mine !== turn) return;
        if (audio.paused) await audio.play(); // It may have reached the end while looking.
        audio.muted = false;
      }
      if (mine !== turn) return;
      loading = false;
      const next = list.slice(now + 1).find((one) => one.media && one.media !== segment.media);
      if (next) Promise.resolve(source(next)).catch(() => {}); // So that it is there in time.
      watch(mine);
    } catch (error) {
      if (mine !== turn || error.name === 'AbortError') return;
      console.error(error);
      audio.dataset.url = '';
      if (segment.clip) { onward(mine); return; } // The narrator and the music can be missed.
      halt();
      tellHow();
      say(items.get(segment.media).blob ? 'Sorry, this recording can’t be played on this device.' : 'A recording couldn’t be fetched. Check that you’re connected to the internet, then try again.');
    }
  }

  const goTo = (seconds, play = playing) => {
    halt();
    const place = Math.min(Math.max(0, seconds), total - 0.05);
    now = starts.findLastIndex((begin) => begin <= place);
    offset = place - starts[now];
    if (play) { dispatchEvent(new CustomEvent('stopaudio', { detail: audio })); start(); } else tellHow();
  };
  const stop = (happened) => { if (playing && happened?.detail !== audio) { halt(); tellHow(); } };
  addEventListener('stopaudio', stop);
  leaving.push(() => {
    halt();
    removeEventListener('stopaudio', stop);
    for (const url of sources.values()) Promise.resolve(url).then((ready) => URL.revokeObjectURL(ready), () => {});
  });
  return {
    total,
    goTo,
    skip: (by) => goTo(starts[now] + offset + by),
    toggle: () => { if (playing) { halt(); tellHow(); } else goTo(starts[now] + offset, true); },
    toPart: (part) => goTo(starts[list.findIndex((segment) => segment.part === part && segment.clip !== 'open' && !segment.clip?.startsWith('open-') && segment.clip !== 'bridge')], true),
  };
}

// The big player at the top of an episode.
export function episodePlayer(all) {
  const list = running(all);
  const { chapter, episode, items } = all;
  const button = h('button', { class: 'dot large play' });
  const place = h('input', { type: 'range', min: 0, step: 1, 'aria-label': 'Place in the episode' });
  const [gone, whole] = [h('span'), h('span')];
  const title = h('p', { class: 'sub strong', 'aria-live': 'polite' });
  let dragging = false;
  let shown;
  const playerOf = sequence(list, items, ({ playing, loading, at, total, part }) => {
    const state = loading ? 'loading' : playing ? 'playing' : 'paused';
    if (shown !== state) {
      shown = state;
      button.replaceChildren(icon(playing ? 'pause' : 'play', 34));
      button.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      button.setAttribute('aria-busy', String(loading));
      if (navigator.mediaSession) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    }
    if (!dragging) place.value = at;
    gone.textContent = clock(at);
    place.setAttribute('aria-valuetext', `${clock(at)} of ${clock(total)}`);
    const name = episode.parts[part]?.title ?? '';
    if (title.textContent !== name) title.textContent = name;
  });
  place.max = Math.floor(playerOf.total);
  whole.textContent = clock(playerOf.total);
  place.addEventListener('input', () => { dragging = true; gone.textContent = clock(Number(place.value)); });
  place.addEventListener('change', () => { dragging = false; playerOf.goTo(Number(place.value)); });
  button.addEventListener('click', playerOf.toggle);
  // The buttons on the lock screen.
  if (navigator.mediaSession && window.MediaMetadata) {
    const session = navigator.mediaSession;
    session.metadata = new MediaMetadata({ title: chapter.title, artist: 'My life story', artwork: [{ src: '/app/icons/icon-512.png', sizes: '512x512', type: 'image/png' }] });
    const actions = { play: playerOf.toggle, pause: playerOf.toggle, seekbackward: () => playerOf.skip(-SKIP), seekforward: () => playerOf.skip(SKIP) };
    const set = (on) => { for (const [name, work] of Object.entries(actions)) try { session.setActionHandler(name, on ? work : null); } catch { /* Not on this device. */ } };
    set(true);
    leaving.push(() => { set(false); session.metadata = null; });
  }
  playerOf.goTo(0, false);
  const jump = (by, image, label) => h('button', { class: 'dot pale', 'aria-label': label, onclick: () => playerOf.skip(by) }, icon(image, 26));
  return {
    toPart: playerOf.toPart,
    box: h('section', { class: 'hero listen' }, title,
      h('div', { class: 'controls' }, jump(-SKIP, 'rewind', `Back ${SKIP} seconds`), button, jump(SKIP, 'forward', `On ${SKIP} seconds`)),
      place, h('div', { class: 'pair sub' }, gone, whole)),
  };
}

// A round button that plays one passage.
export function pieceDot(piece, items) {
  const button = h('button', { class: 'dot' });
  const { toggle, goTo } = sequence([passage(piece)], items, ({ playing }) => {
    button.replaceChildren(icon(playing ? 'stop' : 'play', 26));
    button.setAttribute('aria-label', `${playing ? 'Stop' : 'Play'}: ${opening(piece.text, 40)}`);
  });
  goTo(0, false);
  button.addEventListener('click', toggle);
  return button;
}

/* The screens */

// On My book, for someone who has asked for their recordings to be written down, which an episode needs.
export function podcastRow(media) {
  const any = wantsWords() === 'yes' && [...media.values()].flat().some((item) => item.kind === 'audio' && item.syncedAt);
  return any && h('a', { class: 'row white', href: '#/podcast' }, icon('headphones', 28),
    h('span', { class: 'grow' }, h('b', {}, 'My podcast'), h('span', { class: 'sub' }, 'Hear your chapters as episodes')), icon('next', 24, 2.6));
}

const signInFirst = (title, back) => show({ title, back }, h('h1', {}, title),
  h('p', { class: 'note' }, 'Your episodes are kept online. Sign in to make them and hear them.'),
  h('a', { class: 'button', href: '#/account' }, 'Sign in or make an account'));

export async function podcastView() {
  const mine = clean();
  const back = { href: '#/book', label: 'My book' };
  if (!cloud.user) { signInFirst('My podcast', back); return; }
  const chapters = await store.allChapters();
  const all = await Promise.all(chapters.map((chapter) => about(chapter.id)));
  if (mine !== drawing) return;
  const state = ({ episode, pieces, recordings, ready }) => {
    const used = pieces.filter((piece) => piece.part !== null);
    if (isWorking(episode)) return 'Being put together…';
    if (used.length) return `Ready to hear, ${minutes(lengthOf(used)).toLowerCase()}`;
    if (!recordings.length) return 'Nothing recorded yet';
    if (!ready.length) return `${count(recordings.length, 'recording', 'recordings')}, not written down yet`;
    return `${count(recordings.length, 'recording', 'recordings')}, ready to put together`;
  };
  show({ title: 'My podcast', back },
    h('h1', {}, 'My podcast'),
    h('p', {}, 'Each chapter can be an episode: your own voice, with a narrator asking the questions. Only you can hear it.'),
    h('ol', { class: 'list' }, all.map((one, i) => h('li', {}, h('a', {
      class: one.pieces.length ? 'row' : 'row white', href: `#/episode/${one.chapter.id}`,
    }, h('span', { class: 'number' }, String(i + 1)),
    h('span', { class: 'grow' }, h('b', {}, one.chapter.title), h('span', { class: 'sub' }, state(one))), icon('next', 24, 2.6))))),
    !chapters.length && h('a', { class: 'button', href: '#/choose' }, 'Choose my chapters'));
  keepFresh(() => podcastView(), all.some((one) => isWorking(one.episode)));
}

const PROBLEMS = {
  nothing: 'There isn’t enough in this chapter for an episode yet. Record a little more, then try again.',
  long: 'This chapter is too long for one episode. Move some of it to another chapter, then try again.',
  again: 'It couldn’t be put together this time. Please try again.',
};

export async function episodeView(id, offline) {
  const mine = clean();
  const back = { href: '#/podcast', label: 'My podcast' };
  const all = await about(id);
  if (mine !== drawing) return;
  const { chapter, episode, pieces, recordings, ready, waiting, added } = all;
  if (!chapter) { location.replace('#/podcast'); return; }
  if (!cloud.user) { signInFirst(chapter.title, back); return; }
  const head = { title: chapter.title, back };
  const heading = h('h1', {}, chapter.title);
  const redraw = (failed) => episodeView(id, failed === true);

  if (!episodes) {
    show(head, heading, h('p', { class: 'note' }, offline
      ? 'Your episodes couldn’t be fetched. Check that you’re connected to the internet, then open this again.' : 'One moment…'));
    if (!offline) keepFresh(redraw);
    return;
  }
  if (isWorking(episode)) {
    show(head, heading, h('div', { class: 'stack centre middle' }, h('div', { class: 'wave busy', 'aria-hidden': 'true' }, [24, 44, 66, 38, 58, 30].map((tall) => h('span', { style: `height: ${tall}px` }))),
      h('h2', {}, 'Putting your episode together'),
      h('p', {}, 'It takes a minute or two. You can leave this screen, and it will be here when you come back.')));
    keepFresh(redraw, true);
    return;
  }

  const used = pieces.filter((piece) => piece.part !== null);
  const problem = episode?.status === 'failed' || episode?.status === 'working';
  if (!used.length) {
    const nothing = !recordings.length;
    show(head, heading,
      problem && h('p', { class: 'note strong' }, PROBLEMS[episode.problem] ?? PROBLEMS.again),
      nothing ? [h('p', { class: 'note' }, 'There’s nothing recorded in this chapter yet.'), h('a', { class: 'button', href: `#/chapter/${id}` }, 'Go to the chapter')]
        : [
          h('p', {}, 'We can join your recordings into one episode. It keeps to the subject, puts things in order, and leaves out what you said twice. You can change what it chose.'),
          wantsWords() !== 'yes' ? [
            h('p', { class: 'note' }, 'First your recordings need to be written down, so that the right parts can be found.'),
            h('p', {}, 'You can switch that on under Me, with “Write down what I say”.'),
            h('a', { class: 'button', href: '#/me' }, 'Go to Me'),
          ] : [
            waiting.length > 0 && h('p', { class: 'note' }, `${count(waiting.length, 'recording is', 'recordings are')} still being written down. ${ready.length ? 'You can wait, or start with the others.' : 'Please come back in a few minutes.'}`),
            h('button', { class: 'button', disabled: !ready.length, onclick: () => make(id) }, 'Put my episode together'),
          ],
        ]);
    const written = () => { if (!document.querySelector('dialog[open]')) episodeView(id); };
    addEventListener('wordschange', written);
    leaving.push(() => removeEventListener('wordschange', written));
    keepFresh(redraw);
    return;
  }

  const { box, toPart } = episodePlayer(all);
  const out = pieces.filter((piece) => piece.part === null);
  const parts = episode.parts.map((part, i) => ({ ...part, i, long: lengthOf(used.filter((piece) => piece.part === i)) })).filter((part) => part.long);
  show(head, heading, box,
    problem && h('p', { class: 'note strong' }, `${PROBLEMS[episode.problem] ?? PROBLEMS.again} Your earlier episode is still here.`),
    added.length > 0 && h('section', { class: 'panel' },
      h('p', {}, `You’ve added ${count(added.length, 'recording', 'recordings')} since this was put together.`),
      h('button', { class: 'button small', onclick: () => make(id, true) }, 'Put it together again')),
    h('h2', {}, 'In this episode'),
    h('ol', { class: 'list' }, parts.map((part) => h('li', {}, h('button', { class: 'row', onclick: () => toPart(part.i) },
      icon('play', 24), h('span', { class: 'grow' }, h('b', {}, part.title),
        h('span', { class: 'sub' }, [questionText[part.question], minutes(part.long)].filter(Boolean).map((line) => h('span', { class: 'sub' }, line)))))))),
    h('ul', { class: 'list' },
      h('li', {}, h('a', { class: 'row white', href: `#/arrange/${id}` }, icon('pencil', 26), h('b', { class: 'grow' }, 'Change what’s in it'), icon('next', 24, 2.6))),
      out.length > 0 && h('li', {}, h('a', { class: 'row white', href: `#/leftout/${id}` }, h('span', { class: 'number coral' }, String(out.length)),
        h('span', { class: 'grow' }, h('b', {}, 'Left out'), h('span', { class: 'sub' }, 'Hear it, or put it back')), icon('next', 24, 2.6)))),
    !added.length && h('button', { class: 'button plain small', onclick: () => make(id, true) }, icon('again', 20), 'Put it together again'),
    h('p', { class: 'sub' }, 'The narrator is a computer voice. Everything else is you.'));
  keepFresh(redraw);
}

// Changes the pieces here straight away, and then online.
async function change(id, pieces) {
  const episode = episodes.get(id);
  const before = episode.pieces;
  episode.pieces = pieces;
  try {
    await savePieces(id, pieces);
    return true;
  } catch (error) {
    console.error(error);
    if (episodes?.get(id) === episode) episode.pieces = before;
    say('Sorry, that couldn’t be saved. Check that you’re connected to the internet, then try again.');
    return false;
  }
}

// Arranging and the left-out list need the episode. Without one, go to the page that fetches it.
async function made(id) {
  const mine = clean();
  const all = await about(id);
  if (mine !== drawing) return null;
  if (all.chapter && cloud.user && all.pieces.length && !isWorking(all.episode)) return all;
  location.replace(all.chapter ? `#/episode/${id}` : '#/podcast');
  return null;
}

export async function arrangeView(id) {
  const all = await made(id);
  if (!all) return;
  const { chapter, episode, pieces, items } = all;
  const order = pieces.filter((piece) => piece.part !== null).sort((a, b) => a.part - b.part);
  let saving = false;
  const again = async (next, message, focus) => {
    if (saving) return;
    saving = true;
    const place = scrollY;
    const saved = await change(id, next);
    if (location.hash !== `#/arrange/${id}`) return;
    await arrangeView(id);
    scrollTo(0, place);
    const button = document.getElementById(focus);
    (button && !button.disabled ? button : document.getElementById('main')).focus({ preventScroll: true });
    if (saved && message) say(message);
  };
  // Moving past the first or last passage of a part moves it into the part before or after.
  const move = (piece, by) => {
    const at = order.indexOf(piece);
    const other = order[at + by];
    const next = [...order];
    if (other.part === piece.part) { next[at] = other; next[at + by] = piece; } else next[at] = { ...piece, part: other.part };
    // Everything else, such as what is left out, stays after them in the list.
    const moved = new Set(order.map((one) => one.id));
    again([...next, ...episode.pieces.filter((one) => !moved.has(one.id))], null, `${by < 0 ? 'up' : 'down'}-${piece.id}`);
  };
  const leaveOut = (piece) => again(episode.pieces.map((one) => (one.id === piece.id ? { ...one, part: null, why: 'mine' } : one)), 'It’s left out. You’ll find it under “Left out”.');
  const arrow = (piece, by, name) => h('button', {
    class: 'side arrow', id: `${name}-${piece.id}`, disabled: !order[order.indexOf(piece) + by], 'aria-label': `Move ${name}: ${opening(piece.text, 40)}`, onclick: () => move(piece, by),
  }, icon(name, 24, 2.6));
  show({
    title: 'Change what’s in it', back: { href: `#/episode/${id}`, label: chapter.title },
    bar: h('div', { class: 'bar' }, h('a', { class: 'button', href: `#/episode/${id}` }, 'Done')),
  },
  h('h1', {}, 'Change what’s in it'),
  h('p', { class: 'sub' }, 'Use the arrows to change the order. Leaving something out never deletes your recording.'),
  episode.parts.map((part, i) => {
    const inside = order.filter((piece) => piece.part === i);
    return inside.length > 0 && [h('h3', { class: 'day' }, part.title), h('ol', { class: 'list wide' }, inside.map((piece) => h('li', { class: 'row piece' },
      pieceDot(piece, items),
      h('div', { class: 'grow' }, h('p', {}, opening(piece.text)), h('p', { class: 'sub' }, clock(piece.end - piece.start))),
      h('div', { class: 'moves' }, arrow(piece, -1, 'up'), arrow(piece, 1, 'down'),
        h('button', { class: 'button plain small', disabled: order.length < 2, onclick: () => leaveOut(piece) }, 'Leave it out')))))];
  }));
}

export async function leftOutView(id) {
  const all = await made(id);
  if (!all) return;
  const { chapter, episode, pieces, items } = all;
  const out = pieces.filter((piece) => piece.part === null);
  if (!out.length) { location.replace(`#/episode/${id}`); return; }
  // It goes back beside what was said just before or after it in the same recording, or else at the end.
  const putBack = async (piece) => {
    const used = pieces.filter((one) => one.part !== null);
    const near = used.filter((one) => one.media === piece.media)
      .sort((a, b) => Math.abs(a.start - piece.start) - Math.abs(b.start - piece.start))[0];
    const last = used.reduce((most, one) => Math.max(most, one.part), 0);
    const { why, ...rest } = piece;
    const back = { ...rest, part: near?.part ?? last };
    const others = episode.pieces.filter((one) => one.id !== piece.id);
    const at = near ? others.findIndex((one) => one.id === near.id) + (near.start < piece.start ? 1 : 0) : others.length;
    const saved = await change(id, [...others.slice(0, at), back, ...others.slice(at)]);
    if (location.hash !== `#/leftout/${id}`) return;
    const place = scrollY;
    await leftOutView(id);
    scrollTo(0, place);
    document.getElementById('main').focus({ preventScroll: true });
    if (saved) say(`It’s back, in “${episode.parts[back.part].title}”.`);
  };
  show({ title: 'Left out', back: { href: `#/episode/${id}`, label: chapter.title } },
    h('h1', {}, 'Left out'),
    h('p', { class: 'sub' }, 'These aren’t in the episode. They’re still safe in your book.'),
    Object.entries(WHY).map(([why, [title, detail]]) => {
      const some = out.filter((piece) => (WHY[piece.why] ? piece.why : 'other') === why);
      return some.length > 0 && [h('div', {}, h('h2', {}, title), detail && h('p', { class: 'sub' }, detail)), h('ul', { class: 'list wide' }, some.map((piece) => h('li', { class: 'row piece' },
        pieceDot(piece, items),
        h('div', { class: 'grow' }, h('p', {}, opening(piece.text)), h('p', { class: 'sub' }, clock(piece.end - piece.start))),
        h('div', { class: 'moves' }, h('button', { class: 'button outline small', onclick: () => putBack(piece) }, 'Put it back')))))];
    }));
}
