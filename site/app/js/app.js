import { h, icon, say, ask, show } from './dom.js';
import { startInstall } from './install.js';
import { QUESTIONS, THEMES, questionsFor } from './questions.js';
import { record, clock, micProblem } from './recorder.js';
import { cloud, startCloud, wasSignedIn, arrivedFrom, onlineUrl } from './cloud.js';
import { accountView, arrivedView } from './account.js';
import * as store from './store.js';

const main = document.getElementById('main');
let leaveView = () => {};
let urls = [];
const skips = {}; // How many times the person has asked for another question, for each set of questions.
let arrived = arrivedFrom; // Set when the app was opened from a link in an email.

// Photos and videos are shown through temporary addresses, released when the view changes.
function urlFor(blob) {
  const url = URL.createObjectURL(blob);
  urls.push(url);
  return url;
}

// "Today, 13:15", "Yesterday, 09:02" or "Monday 14 December, 16:40"
function when(time) {
  const date = new Date(time);
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const day = date.toDateString() === now.toDateString() ? 'Today'
    : date.toDateString() === yesterday.toDateString() ? 'Yesterday'
      : date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  return `${day}, ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}
const dayAndMonth = () => new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long' });

function length(seconds) {
  const minutes = Math.round(seconds / 60);
  if (seconds < 60) return 'less than a minute';
  if (minutes < 60) return count(minutes, 'minute', 'minutes');
  return `${count(Math.floor(minutes / 60), 'hour', 'hours')}${minutes % 60 ? ` ${count(minutes % 60, 'minute', 'minutes')}` : ''}`;
}

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Does something that saves, and says so if it doesn't work.
async function saving(work) {
  try { return await work(); } catch (error) { console.error(error); say(store.saveProblem(error)); return undefined; }
}

/* Adding to a story */

// getStory is called only once there is something to save, so empty stories aren't left behind.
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
    await store.addMedia(story.id, { kind: 'audio', blob: recording.blob, seconds: recording.seconds });
    say(await recording.checked ? 'Your recording is saved, but there’s no sound in it. Check your microphone, then try again.' : recording.interrupted ? 'The recording stopped early. What you said up to then is saved.' : 'Your recording is saved.');
    return story;
  });
}

function pickButton(getStory, done) {
  const input = h('input', {
    type: 'file', accept: 'image/*,video/*', multiple: true, class: 'hidden-input', id: 'pick-files',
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
  return h('div', { class: 'pick' }, input,
    h('label', { class: 'button outline', for: 'pick-files' }, icon('photo'), 'Add photos or videos'));
}

const openStory = (story) => { location.hash = `#/story/${story.id}`; };

// The microphone and the other ways to answer.
function answerWith(title, getStory, hint) {
  return [
    h('button', {
      class: 'mic', 'aria-label': 'Start recording',
      onclick: async () => { const story = await recordInto(title, getStory); if (story) openStory(story); },
    }, icon('mic', 60)),
    h('p', { class: 'calm' }, hint),
    h('button', { class: 'button outline', onclick: async () => { const story = await saving(getStory); if (story) openStory(story); } }, 'I’d rather type'),
    pickButton(getStory, openStory),
  ];
}

/* The three ways to build a book */

const way = (href, name, colour, title, detail) => h('li', {}, h('a', { class: `way ${colour}`, href },
  icon(name, 40), h('span', {}, h('strong', {}, title), h('span', {}, detail))));

// The chapter, or loose story, that the person last added something to.
async function latestPlace() {
  const media = await store.mediaByStory();
  let latest;
  for (const story of await store.allStories()) {
    const time = Math.max(story.updatedAt, media.get(story.id)?.at(-1).createdAt ?? 0);
    if (!latest || time > latest.time) latest = { story, time };
  }
  if (!latest) return null;
  const chapter = (await store.allChapters()).find((item) => item.id === latest.story.chapterId);
  return { time: latest.time, ...(chapter
    ? { title: chapter.title, href: `#/chapter/${chapter.id}` }
    : { title: latest.story.title, href: `#/story/${latest.story.id}` }) };
}

async function homeView() {
  const latest = await latestPlace();
  show('home', 'MyLifeStory',
    h('h1', {}, 'How would you like to tell your story?'),
    h('ul', { class: 'cards' },
      way('#/plan', 'chapters', 'sun', 'Plan my chapters', 'Choose the chapters of your book, then fill them in one by one.'),
      way('#/ask', 'question', 'peach', 'Ask me questions', 'A good way in if you’re not sure where to start.'),
      way('#/talk', 'mic', 'coral', 'Just talk', 'No questions. Say whatever comes to mind, and sort it out later.')),
    h('p', {}, 'Mix them as you like. It all goes into the same book.'),
    latest && [h('h2', {}, 'Carry on with'), h('a', { class: 'card', href: latest.href }, h('strong', {}, latest.title), h('span', {}, `Last added to: ${when(latest.time)}`))],
    h('a', { class: 'button outline', href: '#/account', id: 'account-link' }, accountLabel()));
}

// The next unanswered question. key says which set it is from, for "Ask me something else".
const pick = (key, open) => open[(skips[key] ?? 0) % open.length];
const somethingElse = (key, open) => open.length > 1 && h('button', {
  class: 'button plain', onclick: () => { skips[key] = (skips[key] ?? 0) + 1; render(); },
}, 'Ask me something else');

async function askView() {
  const answered = new Set((await store.allStories()).map((story) => story.questionId));
  const open = QUESTIONS.filter((item) => !answered.has(item.id));
  if (!open.length) {
    show('home', 'Questions', h('h1', {}, 'You’ve answered every question'),
      h('p', {}, 'You can add more to any story, or just talk.'),
      h('a', { class: 'button', href: '#/book' }, 'See my book'),
      h('a', { class: 'button outline', href: '#/talk' }, 'Just talk'));
    return;
  }
  const question = pick('ask', open);
  const getStory = async () => {
    const { id: chapterId } = await store.chapterForTheme(question.theme);
    return store.addStory({ questionId: question.id, chapterId, title: question.text });
  };
  show('home', 'Questions',
    h('p', { class: 'chapter' }, question.theme),
    h('h1', {}, question.text),
    answerWith(question.text, getStory, 'Tap and tell me about it'),
    somethingElse('ask', open));
}

function talkView() {
  const title = `My thoughts, ${dayAndMonth()}`;
  show('home', 'Just talk', h('h1', {}, 'Just talk'),
    h('p', {}, 'Tell me anything, in any order. Afterwards you can give it a title and put it in a chapter.'),
    answerWith('Just talk', () => store.addStory({ title }), 'Tap and start talking'));
}

async function planView() {
  const chapters = await store.allChapters();
  const stories = await store.allStories();
  const change = async (work, focusId) => {
    await saving(work);
    await planView();
    (document.getElementById(focusId) ?? main).focus({ preventScroll: !document.getElementById(focusId) });
  };
  const place = scrollY;
  const row = (chapter, i) => {
    const name = h('input', {
      type: 'text', value: chapter.title, maxlength: 200, 'aria-label': `Name of chapter ${i + 1}`,
      onchange: async () => {
        const title = name.value.trim();
        if (!title) { name.value = chapter.title; return; }
        await saving(() => store.updateChapter(chapter.id, { title }));
        chapter.title = title;
      },
    });
    const button = (id, label, disabled, onclick) => h('button', {
      class: 'button outline small', id: `${id}-${chapter.id}`, disabled, onclick, 'aria-label': `${label} chapter ${i + 1}`,
    }, label);
    return h('li', { class: 'plan-row' }, h('span', { class: 'number', 'aria-hidden': 'true' }, String(i + 1)), name,
      h('div', { class: 'row-buttons' },
        button('up', 'Move up', i === 0, () => change(() => store.moveChapter(chapter.id, -1), `up-${chapter.id}`)),
        button('down', 'Move down', i === chapters.length - 1, () => change(() => store.moveChapter(chapter.id, 1), `down-${chapter.id}`)),
        button('remove', 'Remove', false, async () => {
          const inside = stories.filter((story) => story.chapterId === chapter.id).length;
          if (inside && !await ask(`Remove “${chapter.title}”?`, 'Its stories stay in your book, under “Not in a chapter yet”.', 'Remove the chapter', 'Keep it')) return;
          await change(() => store.deleteChapter(chapter.id));
        })));
  };
  const own = h('input', { type: 'text', id: 'own-chapter', maxlength: 200, autocomplete: 'off', required: true });
  const ideas = THEMES.filter((theme) => !chapters.some((chapter) => chapter.theme === theme));
  show('home', 'Plan my chapters', h('h1', {}, 'Plan my chapters'),
    h('p', {}, 'Choose what your book will be about. You can change this whenever you like.'),
    chapters.length > 0 && h('ol', { class: 'cards' }, chapters.map(row)),
    ideas.length > 0 && [h('h2', {}, chapters.length ? 'More ideas' : 'Tap the ones you’d like'),
      h('ul', { class: 'ideas' }, ideas.map((theme) => h('li', {}, h('button', {
        class: 'button outline', onclick: () => change(() => store.addChapter({ title: theme, theme })),
      }, icon('addSquare'), theme))))],
    h('form', {
      class: 'stack',
      onsubmit: (event) => {
        event.preventDefault();
        const title = own.value.trim();
        if (title) change(() => store.addChapter({ title }), 'own-chapter');
      },
    }, h('label', { for: 'own-chapter' }, 'Or add a chapter of your own'), own, h('button', { class: 'button outline' }, 'Add this chapter')),
    chapters.length > 0 && h('a', { class: 'button big', href: '#/book' }, 'Start filling them in'));
  scrollTo(0, place);
}

/* The book */

// Says whether everything is saved online. It is redrawn whenever that changes.
function drawSavedOnline(line = document.getElementById('saved-online')) {
  if (!line) return;
  const waiting = count(cloud.left, 'thing', 'things');
  const text = {
    off: wasSignedIn()
      ? 'You’ve been signed out, so new stories are only saved on this device. Sign in again to save them online.'
      : 'Your stories are saved on this device only. If you delete the app or lose the device, they’ll be lost.',
    saving: cloud.left ? `Saving online… ${waiting} to go. Keep MyLifeStory open.` : 'Checking that everything is saved online…',
    saved: 'Everything is saved online.',
    waiting: `You’re not connected.${cloud.left ? ` ${waiting} will be saved online when you are.` : ''}`,
    problem: `${cloud.left ? `${waiting} couldn’t be saved online yet.` : 'We couldn’t check your stories online.'} It’s all safe on this device, and we’ll keep trying.`,
  }[cloud.status];
  line.replaceChildren(h('p', {}, text), cloud.user
    ? h('a', { href: '#/account' }, 'My account')
    : h('a', { class: 'button', href: '#/account' }, wasSignedIn() ? 'Sign in' : 'Keep them safe online'));
}

function savedOnline() {
  const line = h('div', { class: 'note', id: 'saved-online' });
  drawSavedOnline(line);
  return line;
}

const accountLabel = () => (cloud.user ? 'My account' : 'Sign in or create an account');

addEventListener('cloudchange', () => {
  drawSavedOnline();
  const link = document.getElementById('account-link');
  if (link) link.textContent = accountLabel();
});

function storyCard(story, media = []) {
  const total = (kind, one, many) => {
    const n = media.filter((item) => item.kind === kind).length;
    return n > 0 && count(n, one, many);
  };
  const parts = [total('audio', 'recording', 'recordings'), total('photo', 'photo', 'photos'),
    total('video', 'video', 'videos'), story.text.trim() && 'some writing'].filter(Boolean);
  return h('li', {}, h('a', { class: 'card', href: `#/story/${story.id}` },
    h('strong', {}, story.title), h('span', {}, parts.join(', ') || 'Nothing added yet'),
    h('span', {}, when(Math.max(story.createdAt, media.at(-1)?.createdAt ?? 0)))));
}

// "7 recordings on 4 days, 38 minutes in all"
function recordingsSoFar(recordings) {
  const days = new Set(recordings.map((item) => new Date(item.createdAt).toDateString())).size;
  const seconds = recordings.reduce((total, item) => total + (item.seconds ?? 0), 0);
  return `${count(recordings.length, 'recording', 'recordings')}${days > 1 ? ` on ${days} days` : ''}, ${length(seconds)} in all`;
}

async function bookView() {
  const chapters = await store.allChapters();
  const stories = await store.allStories();
  const media = await store.mediaByStory();
  const known = new Set(chapters.map((chapter) => chapter.id));
  const loose = stories.filter((story) => !known.has(story.chapterId));
  const cards = (list) => h('ul', { class: 'cards' }, list.map((story) => storyCard(story, media.get(story.id))));
  const sections = chapters.map((chapter, i) => {
    const own = stories.filter((story) => story.chapterId === chapter.id);
    return h('section', { class: 'book-chapter' },
      h('h2', {}, `${i + 1}. ${chapter.title}`),
      own.length > 0 && cards(own),
      h('a', { class: 'button outline', href: `#/chapter/${chapter.id}` }, own.length ? 'Open this chapter to add more' : 'Start this chapter'));
  });
  const empty = !chapters.length && !stories.length;
  show('book', 'My book', h('h1', {}, 'My book'),
    savedOnline(),
    empty && [h('p', {}, 'Your book is empty. Choose how you’d like to begin.'), h('a', { class: 'button big', href: '#/' }, 'Begin my story')],
    sections,
    loose.length > 0 && h('section', { class: 'book-chapter' }, h('h2', {}, 'Not in a chapter yet'),
      h('p', {}, 'Open one to put it in a chapter.'),
      cards(loose)),
    !empty && h('a', { class: 'button plain', href: '#/plan' }, 'Change my chapters'));
}

// People come back to a chapter many times, so this stays open after each recording, ready for the next.
async function chapterView(id) {
  const chapter = (await store.allChapters()).find((item) => item.id === id);
  if (!chapter) { location.replace('#/book'); return; }
  const stories = (await store.allStories()).filter((story) => story.chapterId === id);
  const media = await store.mediaByStory();
  const recordings = stories.flatMap((story) => media.get(story.id) ?? []).filter((item) => item.kind === 'audio');
  const answered = new Set(stories.map((story) => story.questionId));
  const open = questionsFor(chapter).filter((item) => !answered.has(item.id));
  const question = open.length > 0 && pick(id, open);

  const answer = () => store.addStory({ questionId: question.id, chapterId: id, title: question.text });
  // Recordings made without a question on the same day are kept together.
  const title = `${chapter.title}, ${dayAndMonth()}`.slice(0, 300);
  const today = async () => stories.find((story) => !story.questionId && story.title === title
    && new Date(story.createdAt).toDateString() === new Date().toDateString()) || store.addStory({ chapterId: id, title });
  const recordThen = (words, getStory) => async () => { if (await recordInto(words, getStory)) await render(); };

  const all = recordings.length > 1 && player(recordings, 'Listen to the whole chapter');
  if (all) leaveView = all.release;
  show('book', chapter.title,
    h('p', { class: 'chapter' }, 'Chapter'),
    h('h1', {}, chapter.title),
    recordings.length > 0 && h('p', {}, recordingsSoFar(recordings)),
    question && h('section', { class: 'panel' },
      h('p', {}, stories.length ? 'Here’s another question' : 'Here’s a question to start you off'),
      h('h2', {}, question.text),
      h('button', { class: 'button big tomato', onclick: recordThen(question.text, answer) }, icon('mic'), 'Record my answer'),
      h('button', { class: 'button outline', onclick: async () => { const story = await saving(answer); if (story) openStory(story); } }, 'I’d rather type'),
      somethingElse(id, open)),
    h('button', { class: question ? 'button outline' : 'button big tomato', onclick: recordThen(chapter.title, today) }, icon('mic'), 'Talk about anything in this chapter'),
    pickButton(today, () => render()),
    stories.length > 0 && [h('h2', {}, 'In this chapter so far'), all?.button,
      h('ul', { class: 'cards' }, stories.map((story) => storyCard(story, media.get(story.id))))],
    h('a', { class: 'button plain', href: '#/book' }, 'Back to my book'));
}

/* One story */

// A button that plays recordings one after another.
function player(items, name) {
  const total = items.every((item) => item.seconds != null) ? ` (${clock(items.reduce((sum, item) => sum + item.seconds, 0))})` : '';
  const audio = new Audio(); // One for all of them, because iPhones only let a tap start sound once.
  const label = h('span', {}, name + total);
  const image = h('span', { class: 'row-icon' }, icon('play'));
  let playing = -1; // Which item is playing, or -1.
  const draw = () => {
    image.replaceChildren(icon(playing < 0 ? 'play' : 'stop'));
    label.textContent = playing < 0 ? name + total : items.length > 1 ? `Stop (playing ${playing + 1} of ${items.length})` : 'Stop';
  };
  const stop = () => { playing = -1; audio.pause(); draw(); };
  const play = async (index) => {
    playing = index;
    draw();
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
  return {
    button: h('button', {
      class: 'button outline',
      onclick: () => {
        if (playing >= 0) { stop(); return; }
        dispatchEvent(new Event('stopaudio')); // Only one thing plays at a time.
        play(0);
      },
    }, image, label),
    release: () => { stop(); removeEventListener('stopaudio', stop); },
  };
}

function recordingRow(item, number, remove) {
  const { button, release } = player([item], 'Listen');
  return {
    row: h('li', { class: 'recording' }, h('span', { class: 'name' }, `Recording ${number}`, h('small', {}, when(item.createdAt))), button,
      item.tooBig && tooBig('recording'),
      h('button', { class: 'button plain', 'aria-label': `Delete recording ${number}`, onclick: () => remove(item, 'recording') }, 'Delete')),
    release,
  };
}

const tooBig = (what) => h('p', { class: 'too-big' }, `This ${what} is too large to save online. It’s only on this device.`);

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
    h('button', { class: 'button plain', onclick: () => remove(item, what) }, `Delete ${what}`));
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

async function storyView(id) {
  const story = await store.getStory(id);
  if (!story) { location.replace('#/book'); return; }
  const chapters = await store.allChapters();
  const chapter = chapters.find((item) => item.id === story.chapterId);

  const recordings = h('ul', { class: 'recordings' });
  const pictures = h('ul', { class: 'pictures' });
  let releases = [];
  const drawMedia = async () => {
    releases.forEach((release) => release());
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls = [];
    const media = await store.mediaFor(id);
    const rows = media.filter((item) => item.kind === 'audio').map((item, i) => recordingRow(item, i + 1, remove));
    releases = rows.map((row) => row.release);
    recordings.replaceChildren(...rows.map((row) => row.row));
    pictures.replaceChildren(...media.filter((item) => item.kind !== 'audio').map((item) => pictureTile(item, remove)));
  };
  async function remove(item, what) {
    if (!await ask(`Delete this ${what}?`, 'You won’t be able to get it back.', `Delete the ${what}`, 'Keep it')) return;
    try {
      await store.deleteMedia(item.id);
      await drawMedia();
      say(`The ${what} is deleted.`);
      main.focus();
    } catch { say(`Sorry, the ${what} couldn’t be deleted. Please try again.`); }
  }

  const heading = h('h1', {}, story.title);
  const saved = h('p', { class: 'saved', role: 'status' });
  const text = h('textarea', { id: 'story-text', rows: 8 });
  text.value = story.text;
  const saveText = savedText(text, story.text, saved, (value) => store.updateStory(id, { text: value }));

  const titleSaved = h('p', { class: 'saved', role: 'status' });
  const title = h('input', { type: 'text', id: 'story-title', maxlength: 300, value: story.title, autocomplete: 'off' });
  const saveTitle = savedText(title, story.title, titleSaved, async (value) => {
    if (!value.trim()) return;
    heading.textContent = value.trim();
    await store.updateStory(id, { title: value.trim() });
  });
  const choice = h('select', {
    id: 'story-chapter',
    onchange: async () => {
      await saving(() => store.updateStory(id, { chapterId: choice.value || null }));
      titleSaved.textContent = choice.value ? 'It’s in that chapter now.' : 'It isn’t in a chapter now.';
    },
  }, h('option', { value: '' }, 'Not in a chapter yet'), chapters.map((item) => h('option', { value: item.id }, item.title)));
  choice.value = chapter?.id ?? '';

  const flush = () => { saveText(); saveTitle(); };
  const onHide = () => { if (document.hidden) flush(); };
  document.addEventListener('visibilitychange', onHide);
  leaveView = () => {
    flush();
    document.removeEventListener('visibilitychange', onHide);
    releases.forEach((release) => release());
  };

  await drawMedia();
  show('book', story.title,
    chapter && h('p', { class: 'chapter' }, h('a', { href: `#/chapter/${chapter.id}` }, chapter.title)),
    heading,
    recordings,
    h('button', {
      class: 'button big tomato',
      onclick: async () => { if (await recordInto(heading.textContent, async () => story)) await drawMedia(); },
    }, icon('mic'), 'Record more'),
    h('label', { for: 'story-text', class: 'field' }, 'Write it here if you’d rather type'),
    text, saved,
    pictures,
    pickButton(async () => story, drawMedia),
    h('section', { class: 'panel' }, h('h2', {}, 'Its place in your book'),
      h('label', { for: 'story-title' }, 'Title'), title,
      h('label', { for: 'story-chapter' }, 'Chapter'), choice, titleSaved,
      !chapters.length && h('a', { href: '#/plan' }, 'Plan my chapters')),
    h('a', { class: 'button', href: chapter ? `#/chapter/${chapter.id}` : '#/book' }, 'I’m done for now'),
    h('button', {
      class: 'button plain',
      onclick: async () => {
        if (!await ask('Delete this whole story?', 'Its recordings, photos, videos and words will be deleted. You won’t be able to get them back.', 'Delete the story', 'Keep it')) return;
        try {
          await store.deleteStory(id);
          location.hash = '#/book';
          say('The story is deleted.');
        } catch { say('Sorry, the story couldn’t be deleted. Please try again.'); }
      },
    }, 'Delete this story'));
}

/* Moving between views */

const VIEWS = {
  '': homeView, ask: askView, talk: talkView, plan: planView, book: bookView, chapter: chapterView, story: storyView, account: accountView,
};
const currentView = () => location.hash.replace(/^#\/?/, '').split('/');

// One at a time, so a slow view can't appear over the one chosen after it.
let rendering = Promise.resolve();
function render() {
  rendering = rendering.then(renderNow);
  return rendering;
}

async function renderNow() {
  leaveView();
  leaveView = () => {};
  urls.forEach((url) => URL.revokeObjectURL(url));
  urls = [];
  // Leaving the page while recording saves the recording.
  document.querySelector('dialog.listening')?.close();
  try {
    if (arrived) { arrivedView(arrived); return; }
    const [view, id] = currentView();
    await (VIEWS[view] ?? homeView)(id);
  } catch (error) {
    console.error(error);
    show('', 'MyLifeStory', h('h1', {}, 'Something went wrong'),
      h('p', {}, 'Your stories couldn’t be opened. Close MyLifeStory and open it again. If you’re using a private browsing window, use an ordinary one.'));
  }
}

async function start() {
  addEventListener('hashchange', async () => {
    // supabase-js empties the part after the # when it has read it. That isn't the person moving on.
    if (arrived && !location.hash.startsWith('#/')) return;
    arrived = null;
    await render();
    main.focus({ preventScroll: true });
  });
  // Show what has arrived from another device, unless the person is in the middle of something.
  addEventListener('cloudpulled', () => { if (!arrived && ['', 'book'].includes(currentView()[0]) && !document.querySelector('dialog[open]')) render(); });
  // Links from emails need us to know who is signed in first. Otherwise, show the app straight away.
  const starting = startCloud().catch(console.error);
  if (arrived) await starting;
  await render();
  startInstall({ quiet: Boolean(arrived) });
}

start();
navigator.serviceWorker?.register('/app/sw.js', { scope: '/app/' }).catch(console.error);
