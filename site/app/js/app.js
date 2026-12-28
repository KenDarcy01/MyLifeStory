import { h, icon, say, ask, askText, dialog, show } from './dom.js';
import { startInstall, installReminder } from './install.js';
import { QUESTIONS, questionsFor } from './questions.js';
import { record, clock, micProblem } from './recorder.js';
import { cloud, startCloud, knownAccount, firstName, arrivedFrom, onlineUrl, wantsWords } from './cloud.js';
import { accountView, signInView, passwordView, arrivedView, meView, savedOnline, drawSavedOnline } from './account.js';
import { started, markStarted, welcomeView, installView, beginView, chooseView } from './setup.js';
import { startWords, tryAgain } from './words.js';
import { podcastView, episodeView, arrangeView, leftOutView, podcastRow } from './podcast.js';
import { readView, ideaView, finishView, readyToRead, isFinished, chapterRow, watchWritten } from './review.js';
import * as store from './store.js';

// The app has two levels: the book (a list of chapters), and a chapter. Everything said, written or added
// to a chapter is shown on the chapter's own page, grouped by day. One thing in a chapter is a "memory":
// a title with any number of recordings, photos, videos and some writing. In the code and the database a
// memory is called a story.

let leaveView = () => {};
let urls = [];
let releases = []; // Stops whatever is playing, when the view changes.
const skips = {}; // How many times the person has asked for another question, for each set of questions.
const noQuestion = new Set(); // Chapters where the person asked for no question, until the app is closed.
const fresh = new Set(); // Memories made by "Write" just now. One left empty is removed again.
let arrived = arrivedFrom; // Set when the app was opened from a link in an email.

// Photos and videos are shown through temporary addresses, released when the view changes.
function urlFor(blob) {
  const url = URL.createObjectURL(blob);
  urls.push(url);
  return url;
}

/* Words for times and amounts */

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const daysAgo = (days) => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days); };
const timeOfDay = (time) => new Date(time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const dayAndMonth = () => new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long' });

// "Today", "Yesterday" or "Monday 14 December"
function dayName(time) {
  if (sameDay(time, Date.now())) return 'Today';
  if (sameDay(time, daysAgo(1))) return 'Yesterday';
  const date = new Date(time);
  return date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

// "today", "yesterday", "on Thursday" or "on 14 December"
function lastAdded(time) {
  if (sameDay(time, Date.now())) return 'today';
  if (sameDay(time, daysAgo(1))) return 'yesterday';
  const date = new Date(time);
  return time > daysAgo(6).getTime()
    ? `on ${date.toLocaleDateString(undefined, { weekday: 'long' })}`
    : `on ${date.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}`;
}

function length(seconds) {
  const minutes = Math.round(seconds / 60);
  if (seconds < 60) return 'less than a minute';
  if (minutes < 60) return count(minutes, 'minute', 'minutes');
  return `${count(Math.floor(minutes / 60), 'hour', 'hours')}${minutes % 60 ? ` ${count(minutes % 60, 'minute', 'minutes')}` : ''}`;
}
const totalSeconds = (recordings) => recordings.reduce((total, item) => total + (item.seconds ?? 0), 0);

// "2 recordings, 9 minutes" and "3 photos", for a list of recordings, photos and videos.
function contents(items) {
  const recordings = items.filter((item) => item.kind === 'audio');
  const total = (kind, one, many) => { const n = items.filter((item) => item.kind === kind).length; return n > 0 && count(n, one, many); };
  return [recordings.length > 0 && `${count(recordings.length, 'recording', 'recordings')}, ${length(totalSeconds(recordings))}`,
    total('photo', 'photo', 'photos'), total('video', 'video', 'videos')].filter(Boolean);
}

// Does something that saves, and says so if it doesn't work.
async function saving(work) {
  try { return await work(); } catch (error) { console.error(error); say(store.saveProblem(error)); return undefined; }
}

/* Adding to a memory */

// Records, then saves it in the memory that getStory gives. getStory is called only once there is something
// to save, so empty memories aren't left behind. Resolves to { story, item, silent, interrupted }, or to
// undefined if nothing was saved.
async function recordInto(title, getStory) {
  let recording;
  try {
    recording = await record(title);
  } catch (error) {
    say(micProblem(error));
    return undefined;
  }
  return saving(async () => {
    const story = await getStory();
    const item = await store.addMedia(story.id, { kind: 'audio', blob: recording.blob, seconds: recording.seconds });
    return { story, item, silent: await recording.checked, interrupted: recording.interrupted };
  });
}

const NO_SOUND = 'There’s no sound in it. Check your microphone, then try again.';
const STOPPED_EARLY = 'The recording stopped early. What you said up to then is saved.';
const recordedMessage = ({ silent, interrupted }) => (silent ? `Your recording is saved, but ${NO_SOUND.replace('There', 'there')}` : interrupted ? STOPPED_EARLY : 'Your recording is saved.');

let picks = 0;
// A button that opens the phone's photos and videos. What is chosen is saved in the memory that getStory
// gives, and then done(story) is called.
function photosButton(look, content, getStory, done) {
  const id = `pick-${picks += 1}`;
  const input = h('input', {
    type: 'file', accept: 'image/*,video/*', multiple: true, class: 'hidden-input', id,
    onchange: async () => {
      const files = [...input.files];
      const usable = files.filter((file) => /^(image|video)\//.test(file.type));
      input.value = '';
      if (!files.length) return;
      if (!usable.length) { say('Please choose photos or videos.'); return; }
      say('Saving…');
      let story;
      let saved = 0;
      try {
        story = await getStory();
        for (const file of usable) {
          await store.addMedia(story.id, { kind: file.type.startsWith('video') ? 'video' : 'photo', blob: file, name: file.name });
          saved += 1;
        }
        say(saved < files.length ? `Saved ${saved} of ${files.length}. The others weren’t photos or videos.`
          : saved === 1 ? 'Saved.' : `All ${saved} are saved.`);
      } catch (error) {
        say((saved ? `Saved ${saved} of ${files.length}. ` : '') + store.saveProblem(error));
      }
      if (story) done(story);
    },
  });
  return h('span', { class: 'pick' }, input, h('label', { class: look, for: id }, content));
}

// Opens a memory ready for typing. If nothing is typed, the memory is removed again.
async function write(getStory) {
  const story = await saving(getStory);
  if (!story) return;
  const media = await store.mediaFor(story.id);
  if (!story.text && !media.length) fresh.add(story.id);
  location.hash = `#/memory/${story.id}/write`;
}

// The three ways to add something, always at the bottom of the screen.
const addBar = ({ onWrite, onRecord, photos }) => h('div', { class: 'bar' },
  h('button', { class: 'side', onclick: onWrite }, icon('pencil', 24), 'Write'),
  h('button', { class: 'button tomato record', onclick: onRecord }, icon('mic', 30), 'Record'),
  photosButton('side', [icon('photo', 24), 'Photos'], photos.getStory, photos.done));

/* Listening back */

// Plays recordings one after another. draw(playing) is told which one is playing, or -1 for none.
function player(items, draw) {
  const audio = new Audio(); // One for all of them, because iPhones only let a tap start sound once.
  let playing = -1;
  const stop = () => { playing = -1; audio.pause(); draw(playing); };
  const play = async (index) => {
    playing = index;
    draw(playing);
    const item = items[index];
    try {
      const url = item.blob ? urlFor(item.blob) : await onlineUrl(item);
      if (playing !== index) return; // Stopped while waiting.
      audio.src = url;
      await audio.play();
    } catch (error) {
      if (error.name === 'AbortError' || playing !== index) return; // Stopped before it began.
      console.error(error);
      stop();
      say(item.blob ? 'Sorry, this recording can’t be played on this device.' : 'This recording couldn’t be fetched. Check that you’re connected to the internet, then try again.');
    }
  };
  audio.addEventListener('ended', () => { if (playing + 1 < items.length) play(playing + 1); else stop(); });
  addEventListener('stopaudio', stop);
  const release = () => { stop(); removeEventListener('stopaudio', stop); };
  releases.push(release);
  return {
    toggle: () => {
      if (playing >= 0) { stop(); return; }
      dispatchEvent(new Event('stopaudio')); // Only one thing plays at a time.
      play(0);
    },
    release,
  };
}

// A round button that plays, for a row in a list.
function playDot(items, name) {
  const button = h('button', { class: 'dot', 'aria-label': `Play ${name}` }, icon('play', 26));
  const { toggle } = player(items, (playing) => {
    button.replaceChildren(icon(playing < 0 ? 'play' : 'stop', 26));
    button.setAttribute('aria-label', `${playing < 0 ? 'Play' : 'Stop'} ${name}`);
  });
  button.addEventListener('click', toggle);
  return button;
}

// A button with words, such as "Hear it all (12:40)".
function playPill(items, name) {
  const total = items.every((item) => item.seconds != null) ? ` (${clock(totalSeconds(items))})` : '';
  const image = h('span', { class: 'row-icon' }, icon('play', 22));
  const label = h('span', {}, name + total);
  const { toggle } = player(items, (playing) => {
    image.replaceChildren(icon(playing < 0 ? 'play' : 'stop', 22));
    label.textContent = playing < 0 ? name + total : items.length > 1 ? `Stop (${playing + 1} of ${items.length})` : 'Stop';
  });
  return h('button', { class: 'button outline small', onclick: toggle }, image, label);
}

/* A sitting: recording, then being offered the next thing to talk about, as often as the person likes */

// A target is somewhere a recording can go: { title, getStory }, with question: true if title is a question.
const questionTarget = (question, chapterId) => ({
  question: true,
  title: question.text,
  getStory: async () => store.addStory({
    questionId: question.id, title: question.text, chapterId: chapterId ?? (await store.chapterForTheme(question.theme)).id,
  }),
});

// Says the recording is saved and offers what could come next. Resolves to the target the person chose,
// to 'done' if they have had enough, or to null if they just closed it.
async function savedSheet({ story, item, silent, interrupted }, next) {
  const chapter = (await store.allChapters()).find((one) => one.id === story.chapterId);
  const targets = await next();
  let at = 0;
  let chosen = null;
  const listen = playPill([item], 'Listen back');
  const offer = h('div', { class: 'stack' });
  const result = await dialog('sheet', (close) => {
    const choose = (target) => { chosen = target; close('next'); };
    const draw = () => {
      const target = targets[at % targets.length];
      offer.replaceChildren(...(target.question ? [
        h('section', { class: 'panel' },
          h('p', { class: 'sub strong' }, 'Ready for another?'),
          h('h2', {}, target.title),
          targets.filter((one) => one.question).length > 1 && h('button', {
            class: 'button plain small', onclick: () => { do at += 1; while (!targets[at % targets.length].question); draw(); },
          }, icon('again', 20), 'Another question')),
        h('button', { class: 'button tomato record', onclick: () => choose(target) }, icon('mic', 30), 'Record my answer'),
      ] : [
        h('button', { class: 'button tomato record', onclick: () => choose(target) }, icon('mic', 30), 'Record some more'),
      ]));
    };
    if (targets.length) draw();
    return [
      h('div', { class: 'saved-head' }, h('span', { class: `dot large ${silent ? 'peach' : 'sun'}` }, icon(silent ? 'mic' : 'check', 36, silent ? 2.2 : 3)),
        h('div', {}, h('h2', { id: 'dialog-title' }, chapter ? `Saved in ${chapter.title}` : 'Saved'),
          h('p', { class: 'sub' }, `${length(item.seconds ?? 0)}, just now`))),
      silent && h('p', { class: 'note strong' }, NO_SOUND),
      !silent && interrupted && h('p', { class: 'note' }, STOPPED_EARLY),
      !silent && listen,
      offer,
      h('button', { class: 'button outline', onclick: () => close('done') }, 'That’s enough for today'),
    ];
  });
  dispatchEvent(new Event('stopaudio'));
  return result === 'next' ? chosen : result === 'done' ? 'done' : null;
}

// Records into the target, then keeps going for as long as the person chooses another.
// next() gives the targets to offer after each recording.
async function sitting(target, next) {
  while (target) {
    const here = location.hash;
    const result = await recordInto(target.title, target.getStory);
    if (!result) return;
    // Someone who moved to another screen while recording has finished here. It is saved all the same.
    if (location.hash !== here) { say(recordedMessage(result)); return; }
    await render(); // Shows it on the page behind.
    target = await savedSheet(result, next);
    if (target === 'done') { location.hash = '#/book'; return; }
  }
}

// The next unanswered question. key says which set it is from, for "Another question".
const pick = (key, open) => open[(skips[key] ?? 0) % open.length];
const another = (key, open, label) => open.length > 1 && h('button', {
  class: 'button plain small', onclick: () => { skips[key] = (skips[key] ?? 0) + 1; render(); },
}, icon('again', 20), label);

/* My book */

const homeView = () => (started() ? bookView() : welcomeView());

async function bookView() {
  const [chapters, stories, media, reminder] = await Promise.all([store.allChapters(), store.allStories(), store.mediaByStory(), installReminder()]);
  const known = new Set(chapters.map((chapter) => chapter.id));
  const loose = stories.filter((story) => !known.has(story.chapterId));
  const name = firstName();

  // What is in each chapter, and when it was last added to.
  const about = new Map(chapters.map((chapter) => [chapter.id, { items: [], writing: 0, latest: 0 }]));
  for (const story of stories) {
    const chapter = about.get(story.chapterId);
    if (!chapter) continue;
    const items = media.get(story.id) ?? [];
    chapter.items.push(...items);
    if (story.text.trim()) chapter.writing += 1;
    chapter.latest = Math.max(chapter.latest, story.createdAt, items.at(-1)?.createdAt ?? 0);
  }
  const summary = ({ items, writing }) => [...contents(items), !items.length && writing > 0 && 'Some writing'].filter(Boolean).join(', ') || 'Not started yet';
  const latest = chapters.filter((chapter) => about.get(chapter.id).latest).sort((a, b) => about.get(b.id).latest - about.get(a.id).latest)[0];

  const hero = (small, title, detail, href, button) => h('section', { class: 'hero' },
    h('p', { class: 'sub strong' }, small), h('h2', {}, title), detail && h('p', { class: 'sub' }, detail),
    h('a', { class: 'button', href }, button));

  const ready = readyToRead(chapters);
  show({ title: 'My book', tab: 'book' },
    reminder,
    h('div', {}, h('h1', {}, name ? `${name}’s story` : 'My life story'), savedOnline(true)),
    ready ? hero('Your book', ready.title, ready.detail, ready.href, ready.button)
      : latest ? hero('Carry on where you left off', latest.title, `You last added to it ${lastAdded(about.get(latest.id).latest)}`, `#/chapter/${latest.id}`, [icon('mic', 28), 'Carry on'])
      : chapters.length ? hero('A good place to start', chapters[0].title, 'Your first chapter', `#/chapter/${chapters[0].id}`, [icon('mic', 28), 'Start this chapter'])
        : loose.length ? hero('Your book has no chapters yet', 'Choose your chapters', 'Then you can put what you’ve said into them.', '#/choose', 'Choose my chapters')
          : hero('Your book is empty', 'How would you like to begin?', null, '#/begin', 'Begin my story'),
    chapters.length > 0 && [
      h('div', { class: 'heading' }, h('h2', {}, 'My chapters'), h('a', { class: 'button plain small', href: '#/order' }, 'Change')),
      h('ol', { class: 'list' }, chapters.map((chapter, i) => h('li', {}, h('a', {
        class: about.get(chapter.id).latest ? 'row' : 'row white', href: `#/chapter/${chapter.id}`,
      }, h('span', { class: 'number' }, String(i + 1)),
      h('span', { class: 'grow' }, h('b', {}, chapter.title), h('span', { class: 'sub' }, isFinished(chapter.id) ? '✓ Finished' : summary(about.get(chapter.id)))),
      icon('next', 24, 2.6))))),
    ],
    podcastRow(media),
    loose.length > 0 && looseRow(loose.length));
  lookForChapters();
}

// Draws the screen again if a chapter has been written, or changed, since we last looked.
const lookForChapters = () => { watchWritten(() => { if (idle()) render(); }); };

const looseRow = (n) => h('a', { class: 'row white dashed', href: '#/loose' },
  h('span', { class: 'number coral' }, String(n)),
  h('span', { class: 'grow' }, h('b', {}, 'Not in a chapter yet'), h('span', { class: 'sub' }, n === 1 ? '1 memory waiting' : `${n} memories waiting`)),
  icon('next', 24, 2.6));

/* A chapter */

// One row for each day that something was added to a memory, newest first.
function timeline(stories, media) {
  const rows = new Map();
  const rowFor = (story, time) => {
    const key = `${story.id} ${new Date(time).toDateString()}`;
    if (!rows.has(key)) rows.set(key, { story, time, items: [], written: false });
    const row = rows.get(key);
    row.time = Math.max(row.time, time);
    return row;
  };
  for (const story of stories) {
    const items = media.get(story.id) ?? [];
    for (const item of items) rowFor(story, item.createdAt).items.push(item);
    // Writing has no date of its own, so it is shown with the day the memory was begun.
    if (story.text.trim() || !items.length) rowFor(story, story.createdAt).written = Boolean(story.text.trim());
  }
  return [...rows.values()].sort((a, b) => b.time - a.time);
}

function timelineRow({ story, time, items, written }) {
  const recordings = items.filter((item) => item.kind === 'audio');
  const pictures = items.filter((item) => item.kind !== 'audio');
  const detail = [
    recordings.length === 1 ? `${length(recordings[0].seconds ?? 0)}, ${timeOfDay(recordings[0].createdAt)}` : null,
    ...(recordings.length === 1 ? contents(pictures) : contents(items)),
    written && (items.length ? 'and some writing' : 'Written down'),
  ].filter(Boolean).join(', ').replace(', and', ' and') || 'Nothing in it yet';
  return h('li', { class: 'row' },
    recordings.length ? playDot(recordings, story.title)
      : h('span', { class: 'dot pale' }, icon(pictures.length ? 'photo' : 'pencil', 26)),
    h('a', { class: 'grow open', href: `#/memory/${story.id}` },
      h('span', { class: 'grow' }, h('span', { class: 'title' }, story.title), h('span', { class: 'sub' }, detail)),
      icon('next', 22, 2.6)));
}

// The rows under a heading for each day.
const byDay = (rows) => rows.reduce((days, row) => {
  if (!days.length || !sameDay(row.time, days.at(-1).time)) days.push({ time: row.time, rows: [] });
  days.at(-1).rows.push(row);
  return days;
}, []).map((day) => [h('h3', { class: 'day' }, dayName(day.time)), h('ul', { class: 'list' }, day.rows.map((row) => timelineRow(row)))]);

// People come back to a chapter many times, so this stays open after each recording, ready for the next.
async function chapterView(id) {
  const chapters = await store.allChapters();
  const chapter = chapters.find((item) => item.id === id);
  if (!chapter) { location.replace('#/book'); return; }
  const stories = (await store.allStories()).filter((story) => story.chapterId === id);
  const media = await store.mediaByStory();
  const recordings = stories.flatMap((story) => media.get(story.id) ?? []).filter((item) => item.kind === 'audio')
    .sort((a, b) => a.createdAt - b.createdAt);
  const days = new Set(recordings.map((item) => new Date(item.createdAt).toDateString())).size;

  const open = async () => {
    const answered = new Set((await store.allStories()).filter((story) => story.chapterId === id).map((story) => story.questionId));
    return questionsFor(chapter).filter((item) => !answered.has(item.id));
  };
  const questions = await open();
  const question = !noQuestion.has(id) && questions.length > 0 && pick(id, questions);

  // Things added without a question on the same day are kept together.
  const title = `${chapter.title}, ${dayAndMonth()}`.slice(0, 300);
  const today = {
    title: chapter.title,
    getStory: async () => (await store.allStories()).find((story) => story.chapterId === id && !story.questionId && story.title === title
      && sameDay(story.createdAt, Date.now())) || store.addStory({ chapterId: id, title }),
  };
  const target = question ? questionTarget(question, id) : today;
  // After each recording: the chapter's other questions, or simply more talking.
  const next = async () => {
    const left = (await open()).map((item) => questionTarget(item, id));
    return left.length && !noQuestion.has(id) ? left : [today];
  };

  const rows = timeline(stories, media);
  show({
    title: chapter.title,
    back: { href: '#/book', label: 'My book' },
    right: h('span', { class: 'sub strong' }, `Chapter ${chapters.indexOf(chapter) + 1} of ${chapters.length}`),
    bar: addBar({
      onWrite: () => write(target.getStory),
      onRecord: () => sitting(target, next),
      photos: { getStory: today.getStory, done: () => render() },
    }),
  },
  h('h1', {}, chapter.title),
  h('div', { class: 'chapter-head' },
    h('p', { class: 'sub' }, recordings.length
      ? [`${count(recordings.length, 'recording', 'recordings')}${days > 1 ? ` over ${days} days` : ''}`, h('br'), `${length(totalSeconds(recordings))} so far`]
      : 'Nothing recorded yet'),
    recordings.length > 1 && playPill(recordings, 'Hear it all')),
  question ? h('section', { class: 'prompt' },
    h('p', { class: 'sub strong' }, 'Something to talk about'),
    h('h2', {}, question.text),
    h('div', { class: 'pair' }, another(id, questions, 'Another question') || h('span'),
      h('button', { class: 'button plain small', onclick: () => { noQuestion.add(id); render(); } }, 'No question')))
    : questions.length > 0 && h('button', { class: 'button plain small start', onclick: () => { noQuestion.delete(id); render(); } }, icon('question', 22), 'Give me a question'),
  chapterRow(id, recordings),
  rows.length ? byDay(rows)
    : h('p', { class: 'note' }, 'This chapter is waiting for its first memory. Press Record and start talking, or write, or add a photo.'));
  lookForChapters();
}

/* One memory */

const LONG = 400; // Letters. Longer words are folded away until the person asks for them.

// What was said in a recording, under its row. addToWriting is called with the words.
function drawWords(box, item, isWritten, addToWriting) {
  const { status, text } = item.words ?? {};
  const small = (label, onclick, props) => h('button', { class: 'button plain small', onclick, ...props }, label);
  box.replaceChildren(...(() => {
    if (status === 'done' && text) {
      const long = text.length > LONG;
      const words = h('p', { class: 'said' }, text);
      const fold = long && small('Read it all', () => {
        const open = words.textContent !== text;
        words.textContent = open ? text : start;
        fold.textContent = open ? 'Show less' : 'Read it all';
        fold.setAttribute('aria-expanded', String(open));
      }, { 'aria-expanded': 'false' });
      const start = `${text.slice(0, text.lastIndexOf(' ', LONG) + 1 || LONG).trim()}…`;
      if (long) words.textContent = start;
      return [words, h('div', { class: 'choices' }, fold, !isWritten(text) && small('Add to my writing', () => addToWriting(text)))];
    }
    if (status === 'done') return [h('p', { class: 'sub' }, 'No words were heard in this recording.')];
    // Someone who has said no can still read what was written down before.
    if (wantsWords() !== 'yes') return [];
    if (status === 'failed') return [h('p', { class: 'sub' }, 'This one couldn’t be written down.'), small('Try again', () => tryAgain(item.id))];
    if (item.tooBig) return [];
    return [h('p', { class: 'sub' }, 'The words will appear here when they’re ready.')];
  })());
  box.hidden = !box.childNodes.length;
}

function recordingRow(item, remove) {
  return h('li', { class: 'row' }, playDot([item], `the recording from ${dayName(item.createdAt)}`),
    h('span', { class: 'grow' }, h('span', { class: 'title' }, `${dayName(item.createdAt)}, ${timeOfDay(item.createdAt)}`),
      h('span', { class: 'sub' }, item.seconds == null ? 'Recording' : length(item.seconds)),
      item.tooBig && tooBig('recording')),
    h('button', { class: 'button plain small', onclick: () => remove(item, 'recording') }, 'Delete'));
}

const tooBig = (what) => h('span', { class: 'too-big' }, `This ${what} is too large to save online. It’s only on this device.`);

function pictureTile(item, remove) {
  const what = item.kind === 'video' ? 'video' : 'photo';
  const media = what === 'video'
    ? h('video', { controls: true, playsinline: true, preload: 'metadata', 'aria-label': item.name || 'Video' })
    : h('img', { alt: item.name || 'Photo' });
  const explain = (text) => media.replaceWith(h('p', { class: 'unseen' }, text));
  media.addEventListener('error', () => explain(`This ${what} is saved, but this device can’t show it.`));
  if (item.blob) media.src = urlFor(item.blob);
  else {
    onlineUrl(item).then((url) => { media.src = url; },
      () => explain(`This ${what} is saved online. Connect to the internet to see it.`));
  }
  return h('li', {}, media, item.tooBig && tooBig(what),
    h('button', { class: 'button plain small', onclick: () => remove(item, what) }, `Delete ${what}`));
}

// A box whose words save themselves shortly after each pause, and straight away when leaving.
function savedText(input, saved, status, save) {
  let last = saved;
  let timer;
  const flush = async () => {
    clearTimeout(timer);
    const value = input.value;
    if (value === last) return;
    last = value;
    try {
      await save(value);
      status.textContent = 'Your words are saved.';
    } catch (error) {
      last = null; // Not saved, so try again on the next change.
      status.textContent = store.saveProblem(error);
    }
  };
  input.addEventListener('input', () => { status.textContent = ''; clearTimeout(timer); timer = setTimeout(flush, 600); });
  input.addEventListener('blur', flush);
  return flush;
}

// Asks which chapter. Resolves to its id, to 'none' for no chapter, or to '' if the person changes their mind.
const chooseChapter = (chapters, current) => dialog('ask', (close) => [
  h('h2', { id: 'dialog-title' }, 'Which chapter does it belong in?'),
  h('ol', { class: 'list' }, chapters.map((chapter, i) => h('li', {}, h('button', {
    class: chapter.id === current ? 'row' : 'row white', onclick: () => close(chapter.id), 'aria-current': chapter.id === current && 'true',
  }, h('span', { class: 'number' }, String(i + 1)), h('b', { class: 'grow' }, chapter.title), chapter.id === current && h('span', { class: 'sub' }, 'It’s here'))))),
  current && h('button', { class: 'button outline', onclick: () => close('none') }, 'Take it out of its chapter'),
  h('button', { class: 'button plain', onclick: () => close() }, 'Cancel'),
]);

async function memoryView(id, mode) {
  const story = await store.getStory(id);
  if (!story) { location.replace('#/book'); return; }
  const chapters = await store.allChapters();
  const chapter = chapters.find((item) => item.id === story.chapterId);

  const recordingsTitle = h('h2', { class: 'day' }, 'Recordings');
  const recordings = h('ul', { class: 'list' });
  const picturesTitle = h('h2', { class: 'day' }, 'Photos and videos');
  const pictures = h('ul', { class: 'pictures' });
  // The words arrive later than the recording, so they are drawn without disturbing what is playing.
  const words = new Map();
  const refreshWords = async () => {
    for (const item of await store.mediaFor(id)) {
      if (words.has(item.id)) drawWords(words.get(item.id), item, (said) => text.value.includes(said), addToWriting);
    }
  };
  const drawMedia = async () => {
    releases.forEach((release) => release());
    releases = [];
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls = [];
    const media = await store.mediaFor(id);
    const sounds = media.filter((item) => item.kind === 'audio');
    const others = media.filter((item) => item.kind !== 'audio');
    words.clear();
    recordings.replaceChildren(...sounds.flatMap((item) => {
      words.set(item.id, h('li', { class: 'words' }));
      return [recordingRow(item, remove), words.get(item.id)];
    }));
    await refreshWords();
    pictures.replaceChildren(...others.map((item) => pictureTile(item, remove)));
    recordingsTitle.hidden = !sounds.length;
    picturesTitle.hidden = !others.length;
  };
  async function remove(item, what) {
    if (!await ask(`Delete this ${what}?`, 'You won’t be able to get it back.', `Delete the ${what}`, 'Keep it')) return;
    try {
      await store.deleteMedia(item.id);
      await drawMedia();
      say(`The ${what} is deleted.`);
    } catch { say(`Sorry, the ${what} couldn’t be deleted. Please try again.`); }
  }

  const heading = h('h1', {}, story.title);
  const rename = async () => {
    const title = await askText('Change the title', 'What should this memory be called?', heading.textContent, 'Save');
    if (!title) return;
    await saving(() => store.updateStory(id, { title: title.slice(0, 300) }));
    heading.textContent = title.slice(0, 300);
    document.title = `${heading.textContent} | MyLifeStory`;
  };

  const saved = h('p', { class: 'saved', role: 'status' });
  const text = h('textarea', { id: 'story-text', rows: 7 });
  text.value = story.text;
  const saveText = savedText(text, story.text, saved, (value) => store.updateStory(id, { text: value }));
  const writing = h('section', { class: 'stack', hidden: !story.text && mode !== 'write' },
    h('label', { class: 'day', for: 'story-text' }, 'Written down'), text, saved);
  const startWriting = () => { writing.hidden = false; text.focus(); writing.scrollIntoView({ block: 'center' }); };

  const move = async () => {
    const choice = await chooseChapter(chapters, chapter?.id);
    if (!choice || choice === chapter?.id) return;
    await saveText();
    await saving(() => store.updateStory(id, { chapterId: choice === 'none' ? null : choice }));
    await render();
    say(choice === 'none' ? 'It isn’t in a chapter now.' : `It’s in ${chapters.find((item) => item.id === choice).title} now.`);
  };

  async function addToWriting(said) {
    text.value = [text.value.trimEnd(), said].filter(Boolean).join('\n\n');
    writing.hidden = false;
    writing.scrollIntoView({ block: 'center' });
    await saveText();
    await refreshWords();
    say('Added. You can change the words however you like.');
  }

  addEventListener('wordschange', refreshWords);
  const onHide = () => { if (document.hidden) saveText(); };
  document.addEventListener('visibilitychange', onHide);
  leaveView = async () => {
    await saveText();
    document.removeEventListener('visibilitychange', onHide);
    removeEventListener('wordschange', refreshWords);
    // A memory opened with "Write" and left empty was a change of mind.
    const [view, now] = currentView();
    if (fresh.has(id) && !(['memory', 'story'].includes(view) && now === id)) {
      fresh.delete(id);
      if (!text.value.trim() && !(await store.mediaFor(id)).length) await store.deleteStory(id).catch(console.error);
    }
  };

  await drawMedia();
  show({
    title: story.title,
    back: chapter ? { href: `#/chapter/${chapter.id}`, label: chapter.title } : { href: '#/loose', label: 'Not in a chapter yet' },
    bar: addBar({
      onWrite: startWriting,
      onRecord: async () => {
        const result = await recordInto(heading.textContent, async () => story);
        if (result) { await drawMedia(); say(recordedMessage(result)); }
      },
      photos: { getStory: async () => story, done: drawMedia },
    }),
  },
  h('div', {}, heading, h('button', { class: 'button plain small start', onclick: rename }, icon('pencil', 20), 'Change the title')),
  !chapter && chapters.length > 0 && h('div', { class: 'note stack' }, h('p', {}, 'This isn’t in a chapter yet.'),
    h('button', { class: 'button', onclick: move }, 'Put it in a chapter')),
  recordingsTitle, recordings,
  writing,
  picturesTitle, pictures,
  h('div', { class: 'pair end' },
    chapter ? h('button', { class: 'button plain small', onclick: move }, 'Move to another chapter') : h('span'),
    h('button', {
      class: 'button plain small',
      onclick: async () => {
        if (!await ask('Delete this whole memory?', 'Its recordings, photos, videos and words will be deleted. You won’t be able to get them back.', 'Delete it', 'Keep it')) return;
        try {
          fresh.delete(id);
          await store.deleteStory(id);
          location.hash = chapter ? `#/chapter/${chapter.id}` : '#/book';
          say('It’s deleted.');
        } catch { say('Sorry, it couldn’t be deleted. Please try again.'); }
      },
    }, 'Delete it')));
  if (mode === 'write') text.focus();
}

/* Questions */

async function questionsView() {
  const openQuestions = async () => {
    const answered = new Set((await store.allStories()).map((story) => story.questionId));
    return QUESTIONS.filter((item) => !answered.has(item.id));
  };
  const open = await openQuestions();
  const done = QUESTIONS.length - open.length;
  const progress = h('p', { class: 'steps' }, h('span', {}, `${done} of ${QUESTIONS.length} answered`),
    h('i', { class: 'track' }, h('i', { style: `width: ${(done / QUESTIONS.length) * 100}%` })));
  if (!open.length) {
    show({ title: 'Questions', tab: 'questions' }, progress,
      h('h1', {}, 'You’ve answered every question'),
      h('p', {}, 'Each chapter has more of its own. Or just talk about whatever comes to mind.'),
      h('a', { class: 'button', href: '#/book' }, 'Go to my book'),
      h('a', { class: 'button outline', href: '#/talk' }, 'Just talk'));
    return;
  }
  const question = pick('ask', open);
  const target = questionTarget(question);
  const next = async () => (await openQuestions()).map((item) => questionTarget(item));
  show({ title: 'Questions', tab: 'questions' },
    progress,
    h('div', { class: 'stack centre middle' },
      h('p', { class: 'eye' }, `For your chapter, ${question.theme}`),
      h('h1', {}, question.text),
      h('button', { class: 'mic', 'aria-label': 'Start recording', onclick: () => sitting(target, next) }, icon('mic', 60)),
      h('p', { class: 'strong' }, 'Tap and tell me about it')),
    h('div', { class: 'stack end centre' },
      h('button', { class: 'button outline', onclick: () => write(target.getStory) }, 'I’d rather type'),
      another('ask', open, 'Ask me something else')));
}

/* Just talk */

async function talkView() {
  const chapters = new Set((await store.allChapters()).map((chapter) => chapter.id));
  const loose = (await store.allStories()).filter((story) => !chapters.has(story.chapterId));
  const getStory = () => store.addStory({ title: `My thoughts, ${dayAndMonth()}` });
  const sort = (story) => { location.hash = `#/sort/${story.id}`; };
  show({ title: 'Just talk', tab: 'talk' },
    h('div', { class: 'stack centre' },
      h('h1', {}, 'Just talk'),
      h('p', {}, 'Say whatever comes to mind, in any order. Afterwards you can put it in a chapter, or leave that for another day.'),
      h('button', {
        class: 'mic', 'aria-label': 'Start recording',
        onclick: async () => {
          const result = await recordInto('Just talk', getStory);
          if (!result) return;
          if (result.silent || result.interrupted) say(recordedMessage(result));
          sort(result.story);
        },
      }, icon('mic', 60)),
      h('p', { class: 'strong' }, 'Tap and start talking')),
    h('div', { class: 'stack end' },
      h('div', { class: 'pair' }, h('button', { class: 'button outline', onclick: () => write(getStory) }, icon('pencil', 24), 'Write'),
        photosButton('button outline', [icon('photo', 26), 'Photos'], getStory, sort)),
      loose.length > 0 && looseRow(loose.length)));
}

// After talking freely: which chapter is it for?
async function sortView(id) {
  const story = await store.getStory(id);
  if (!story) { location.replace('#/talk'); return; }
  const chapters = await store.allChapters();
  const media = await store.mediaFor(id);
  const recordings = media.filter((item) => item.kind === 'audio');
  const put = async (chapter) => {
    if (await saving(async () => { await store.updateStory(id, { chapterId: chapter.id }); return true; })) {
      location.hash = '#/book';
      say(`It’s in ${chapter.title} now.`);
    }
  };
  show({ title: 'Which chapter?' },
    h('div', { class: 'saved-head' }, h('span', { class: 'dot sun large' }, icon('check', 36, 3)),
      h('div', { class: 'grow' }, h('p', { class: 'big' }, 'Saved'), h('p', { class: 'sub' }, contents(media).join(', ')))),
    recordings.length > 0 && playPill(recordings, 'Listen back'),
    chapters.length ? [
      h('h1', {}, 'Which chapter does it belong in?'),
      h('ol', { class: 'list' }, chapters.map((chapter, i) => h('li', {}, h('button', { class: 'row', onclick: () => put(chapter) },
        h('span', { class: 'number' }, String(i + 1)), h('b', { class: 'grow' }, chapter.title), icon('next', 24, 2.6))))),
    ] : [
      h('h1', {}, 'Your book has no chapters yet'),
      h('p', {}, 'Choose some, and then you can put this in one of them.'),
      h('a', { class: 'button', href: '#/choose' }, 'Choose my chapters'),
    ],
    h('a', { class: 'button outline end', href: '#/talk' }, 'I’ll decide later'),
    h('p', { class: 'sub centre' }, 'It will wait under “Not in a chapter yet”.'));
}

async function looseView() {
  const chapters = new Set((await store.allChapters()).map((chapter) => chapter.id));
  const loose = (await store.allStories()).filter((story) => !chapters.has(story.chapterId));
  if (!loose.length) { location.replace('#/book'); return; }
  const media = await store.mediaByStory();
  show({ title: 'Not in a chapter yet', back: { href: '#/book', label: 'My book' } },
    h('h1', {}, 'Not in a chapter yet'),
    h('p', { class: 'sub' }, 'Open one to listen to it, add to it, or put it in a chapter.'),
    byDay(timeline(loose, media)));
}

/* Changing the chapters */

async function orderView() {
  const chapters = await store.allChapters();
  const stories = await store.allStories();
  const place = scrollY;
  const again = async (work, focusId) => {
    await saving(work);
    await orderView();
    scrollTo(0, place);
    const focus = document.getElementById(focusId);
    (focus && !focus.disabled ? focus : document.getElementById('main')).focus({ preventScroll: true });
  };
  const edit = async (chapter) => {
    const answer = await askText('Change this chapter', 'What is it called?', chapter.title, 'Save', { label: 'Take this chapter out', value: false });
    if (answer === false) {
      const inside = stories.filter((story) => story.chapterId === chapter.id).length;
      if (inside && !await ask(`Take out “${chapter.title}”?`, 'What you’ve put in it stays in your book, under “Not in a chapter yet”.', 'Take the chapter out', 'Keep it')) return;
      await again(() => store.deleteChapter(chapter.id));
    } else if (answer && answer !== chapter.title) {
      await again(() => store.updateChapter(chapter.id, { title: answer }), `name-${chapter.id}`);
    }
  };
  const arrow = (chapter, i, by, image, label) => h('button', {
    class: 'side arrow', id: `${label}-${chapter.id}`, disabled: !chapters[i + by], 'aria-label': `Move ${chapter.title} ${label}`,
    onclick: () => again(() => store.moveChapter(chapter.id, by), `${label}-${chapter.id}`),
  }, icon(image, 24, 2.6));
  show({
    title: 'Change my chapters',
    back: { href: '#/book', label: 'My book' },
    bar: h('div', { class: 'bar' }, h('a', { class: 'button', href: '#/book' }, 'Done')),
  },
  h('h1', {}, 'Change my chapters'),
  chapters.length > 0 && h('p', { class: 'sub' }, 'Use the arrows to change the order. Tap a name to change it or take the chapter out.'),
  h('ol', { class: 'list' }, chapters.map((chapter, i) => h('li', { class: 'row' },
    h('span', { class: 'number' }, String(i + 1)),
    h('button', { class: 'grow name', id: `name-${chapter.id}`, onclick: () => edit(chapter) }, h('b', {}, chapter.title)),
    arrow(chapter, i, -1, 'up', 'up'), arrow(chapter, i, 1, 'down', 'down')))),
  h('a', { class: 'row white dashed', href: '#/choose' }, icon('plus', 30, 2.6), h('b', {}, 'Add a chapter')));
}

/* Moving between views */

const VIEWS = {
  '': homeView,
  welcome: welcomeView,
  install: installView,
  begin: beginView,
  choose: (mode) => chooseView(mode === 'first'),
  account: accountView,
  signin: signInView,
  password: passwordView,
  book: bookView,
  chapter: chapterView,
  memory: memoryView,
  questions: questionsView,
  talk: talkView,
  sort: sortView,
  loose: looseView,
  order: orderView,
  me: meView,
  podcast: podcastView,
  episode: episodeView,
  read: readView,
  idea: (id) => ideaView(id, { recordInto, photosButton }),
  finish: finishView,
  arrange: arrangeView,
  leftout: leftOutView,
  // Addresses from before the screens were rearranged.
  story: memoryView,
  ask: questionsView,
  plan: orderView,
};
const currentView = () => location.hash.replace(/^#\/?/, '').split('/');

// One at a time, so a slow view can't appear over the one chosen after it.
let rendering = Promise.resolve();
function render() {
  rendering = rendering.then(renderNow);
  return rendering;
}

async function renderNow() {
  try { await leaveView(); } catch (error) { console.error(error); }
  leaveView = () => {};
  releases.forEach((release) => release());
  releases = [];
  urls.forEach((url) => URL.revokeObjectURL(url));
  urls = [];
  // Leaving the page while recording saves the recording.
  document.querySelector('dialog.listening')?.close();
  try {
    if (arrived) { arrivedView(arrived); return; }
    const [view, id, mode] = currentView();
    await (VIEWS[view] ?? homeView)(id, mode);
  } catch (error) {
    console.error(error);
    show({ title: 'MyLifeStory' }, h('h1', {}, 'Something went wrong'),
      h('p', {}, 'Your stories couldn’t be opened. Close MyLifeStory and open it again. If you’re using a private browsing window, use an ordinary one.'));
  }
}

// True when redrawing the screen wouldn't interrupt the person.
const idle = () => !arrived && !document.querySelector('dialog[open]') && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);

async function start() {
  // People who used MyLifeStory before it had a welcome have already begun.
  try {
    if (!started() && (knownAccount() || (await store.allStories()).length || (await store.allChapters()).length)) markStarted();
  } catch (error) { console.error(error); }

  addEventListener('hashchange', async () => {
    // supabase-js empties the part after the # when it has read it. That isn't the person moving on.
    if (arrived && !location.hash.startsWith('#/')) return;
    arrived = null;
    // Moving on closes a message that was open, apart from the recording screen, which saves first.
    for (const open of document.querySelectorAll('dialog[open]:not(.listening)')) open.close();
    await render();
    document.getElementById('main').focus({ preventScroll: true });
  });
  // Show what has arrived from another device, unless the person is in the middle of something.
  addEventListener('cloudpulled', () => { if (idle() && ['', 'book', 'chapter', 'loose', 'talk', 'questions'].includes(currentView()[0])) render(); });
  let user = cloud.user?.id;
  addEventListener('cloudchange', () => {
    drawSavedOnline();
    if (user !== cloud.user?.id && idle() && ['', 'book', 'me'].includes(currentView()[0])) render();
    user = cloud.user?.id;
  });
  const installChanged = () => { if (idle() && ['', 'book', 'install', 'me'].includes(currentView()[0])) render(); };
  addEventListener('installchange', installChanged);
  addEventListener('installpromptready', installChanged);
  startInstall();
  startWords();
  // Links from emails need us to know who is signed in first. Otherwise, show the app straight away.
  const starting = startCloud().catch(console.error);
  if (arrived) await starting;
  await render();
}

start();
navigator.serviceWorker?.register('/app/sw.js', { scope: '/app/' }).catch(console.error);
