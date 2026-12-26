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

async function homeView() {
  const stories = await store.allStories();
  const latest = stories.reduce((a, b) => (a && a.updatedAt > b.updatedAt ? a : b), null);
  show('home', 'MyLifeStory',
    h('h1', {}, 'How would you like to tell your story?'),
    h('ul', { class: 'cards' },
      way('#/plan', 'chapters', 'sun', 'Plan my chapters', 'Choose the chapters of your book, then fill them in one by one.'),
      way('#/ask', 'question', 'peach', 'Ask me questions', 'A good way in if you’re not sure where to start.'),
      way('#/talk', 'mic', 'coral', 'Just talk', 'No questions. Say whatever comes to mind, and sort it out later.')),
    h('p', {}, 'Mix them as you like. It all goes into the same book.'),
    latest && [h('h2', {}, 'Carry on with'), h('a', { class: 'card', href: `#/story/${latest.id}` }, h('strong', {}, latest.title))],
    h('a', { class: 'button outline', href: '#/account', id: 'account-link' }, accountLabel()));
}

// Shows one unanswered question. chapterFor(question) gives the chapter the answer belongs in.
async function question(key, nav, chapter, open, chapterFor, extra = []) {
  const skip = skips[key] ?? 0;
  const current = open[skip % open.length];
  const getStory = async () => {
    const { id: chapterId } = await chapterFor(current);
    return store.addStory({ questionId: current.id, chapterId, title: current.text });
  };
  show(nav, chapter ?? 'Questions',
    h('p', { class: 'chapter' }, chapter ?? current.theme),
    h('h1', {}, current.text),
    answerWith(current.text, getStory, 'Tap and tell me about it'),
    open.length > 1 && h('button', { class: 'button plain', onclick: () => { skips[key] = skip + 1; render(); } }, 'Ask me something else'),
    extra);
}

async function askView() {
  const answered = new Set((await store.allStories()).map((story) => story.questionId));
  const open = QUESTIONS.filter((item) => !answered.has(item.id));
  if (open.length) {
    await question('ask', 'home', null, open, (item) => store.chapterForTheme(item.theme));
    return;
  }
  show('home', 'Questions', h('h1', {}, 'You’ve answered every question'),
    h('p', {}, 'You can add more to any story, or just talk.'),
    h('a', { class: 'button', href: '#/book' }, 'See my book'),
    h('a', { class: 'button outline', href: '#/talk' }, 'Just talk'));
}

function talkView() {
  const title = `My thoughts, ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`;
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

async function storyCard(story) {
  const media = await store.mediaFor(story.id);
  const total = (kind, one, many) => {
    const n = media.filter((item) => item.kind === kind).length;
    return n > 0 && count(n, one, many);
  };
  const parts = [total('audio', 'recording', 'recordings'), total('photo', 'photo', 'photos'),
    total('video', 'video', 'videos'), story.text.trim() && 'some writing'].filter(Boolean);
  return h('li', {}, h('a', { class: 'card', href: `#/story/${story.id}` },
    h('strong', {}, story.title), h('span', {}, parts.join(', ') || 'Nothing added yet')));
}

async function bookView() {
  const chapters = await store.allChapters();
  const stories = await store.allStories();
  const known = new Set(chapters.map((chapter) => chapter.id));
  const loose = stories.filter((story) => !known.has(story.chapterId));
  const sections = await Promise.all(chapters.map(async (chapter, i) => {
    const own = stories.filter((story) => story.chapterId === chapter.id);
    return h('section', { class: 'book-chapter' },
      h('h2', {}, `${i + 1}. ${chapter.title}`),
      own.length > 0 && h('ul', { class: 'cards' }, ...await Promise.all(own.map(storyCard))),
      h('a', { class: 'button outline', href: `#/chapter/${chapter.id}` }, own.length ? 'Add more to this chapter' : 'Start this chapter'));
  }));
  const empty = !chapters.length && !stories.length;
  show('book', 'My book', h('h1', {}, 'My book'),
    savedOnline(),
    empty && [h('p', {}, 'Your book is empty. Choose how you’d like to begin.'), h('a', { class: 'button big', href: '#/' }, 'Begin my story')],
    sections,
    loose.length > 0 && h('section', { class: 'book-chapter' }, h('h2', {}, 'Not in a chapter yet'),
      h('p', {}, 'Open one to put it in a chapter.'),
      h('ul', { class: 'cards' }, ...await Promise.all(loose.map(storyCard)))),
    !empty && h('a', { class: 'button plain', href: '#/plan' }, 'Change my chapters'));
}

async function chapterView(id) {
  const chapter = (await store.allChapters()).find((item) => item.id === id);
  if (!chapter) { location.replace('#/book'); return; }
  const stories = (await store.allStories()).filter((story) => story.chapterId === id);
  const answered = new Set(stories.map((story) => story.questionId));
  const open = questionsFor(chapter).filter((item) => !answered.has(item.id));
  const soFar = stories.length > 0 && [h('h2', {}, 'In this chapter so far'), h('ul', { class: 'cards' }, ...await Promise.all(stories.map(storyCard)))];
  const back = h('a', { class: 'button plain', href: '#/book' }, 'Back to my book');
  if (open.length) {
    await question(id, 'book', chapter.title, open, async () => chapter, [soFar, back].flat());
    return;
  }
  show('book', chapter.title, h('h1', {}, chapter.title), h('p', {}, 'Is there anything else you’d like to say in this chapter?'),
    answerWith(chapter.title, () => store.addStory({ chapterId: id, title: `More about ${chapter.title}`.slice(0, 300) }), 'Tap and tell me about it'), soFar, back);
}

/* One story */

function recordingRow(item, number, remove) {
  const audio = new Audio();
  const words = `Listen${item.seconds == null ? '' : ` (${clock(item.seconds)})`}`;
  const label = h('span', {}, words);
  const image = h('span', { class: 'row-icon' }, icon('play'));
  const button = h('button', {
    class: 'button outline',
    onclick: async () => {
      if (!audio.paused) { audio.pause(); return; }
      // Only one recording plays at a time.
      dispatchEvent(new Event('stopaudio'));
      try {
        if (!audio.src) audio.src = item.blob ? urlFor(item.blob) : await onlineUrl(item);
        await audio.play();
        image.replaceChildren(icon('stop'));
        label.textContent = 'Stop';
      } catch (error) {
        if (error.name === 'AbortError') return; // Stopped before it began.
        console.error(error);
        audio.removeAttribute('src');
        say(item.blob ? 'Sorry, this recording can’t be played on this device.' : 'This recording couldn’t be fetched. Check that you’re connected to the internet, then try again.');
      }
    },
  }, image, label);
  const stop = () => audio.pause();
  audio.addEventListener('pause', () => { audio.currentTime = 0; image.replaceChildren(icon('play')); label.textContent = words; });
  addEventListener('stopaudio', stop);
  return {
    row: h('li', { class: 'recording' }, h('span', { class: 'name' }, `Recording ${number}`), button,
      item.tooBig && tooBig('recording'),
      h('button', { class: 'button plain', 'aria-label': `Delete recording ${number}`, onclick: () => remove(item, 'recording') }, 'Delete')),
    release: () => { stop(); removeEventListener('stopaudio', stop); },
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
    chapter && h('p', { class: 'chapter' }, chapter.title),
    heading,
    recordings,
    h('button', {
      class: 'button big tomato',
      onclick: async () => { if (await recordInto(heading.textContent, async () => story)) await drawMedia(); },
    }, icon('mic'), 'Record'),
    h('label', { for: 'story-text', class: 'field' }, 'Write it here if you’d rather type'),
    text, saved,
    pictures,
    pickButton(async () => story, drawMedia),
    h('section', { class: 'panel' }, h('h2', {}, 'Its place in your book'),
      h('label', { for: 'story-title' }, 'Title'), title,
      h('label', { for: 'story-chapter' }, 'Chapter'), choice, titleSaved,
      !chapters.length && h('a', { href: '#/plan' }, 'Plan my chapters')),
    h('a', { class: 'button', href: '#/book' }, 'I’m done for now'),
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
