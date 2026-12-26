import { h, icon, say, ask } from './dom.js';
import { startInstall } from './install.js';
import { QUESTIONS, CHAPTERS, OWN_CHAPTER } from './questions.js';
import { record, clock, micProblem } from './recorder.js';
import * as store from './store.js';

const main = document.getElementById('main');
let leaveView = () => {};
let urls = [];
let skipped = 0;

// Photos and videos are shown through temporary addresses, released when the view changes.
function urlFor(blob) {
  const url = URL.createObjectURL(blob);
  urls.push(url);
  return url;
}

function show(nav, title, ...content) {
  document.title = title === 'MyLifeStory' ? title : `${title} | MyLifeStory`;
  for (const link of document.querySelectorAll('[data-nav]')) {
    if (link.dataset.nav === nav) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  main.replaceChildren(...content.filter(Boolean));
  scrollTo(0, 0);
}

// getStory is called only once there is something to save, so empty stories aren't left behind.
async function recordInto(title, getStory) {
  let recording;
  try {
    recording = await record(title);
  } catch (error) {
    say(micProblem(error));
    return null;
  }
  try {
    const story = await getStory();
    await store.addMedia(story.id, { kind: 'audio', blob: recording.blob, seconds: recording.seconds });
    say(recording.interrupted ? 'The recording stopped early. What you said up to then is saved.' : 'Your recording is saved.');
    return story;
  } catch (error) {
    say(store.saveProblem(error));
    return null;
  }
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

async function askView() {
  const answered = new Set((await store.allStories()).map((story) => story.questionId));
  const open = QUESTIONS.filter((question) => !answered.has(question.id));
  if (!open.length) {
    show('ask', 'MyLifeStory', h('h1', {}, 'You’ve answered every question'),
      h('p', {}, 'You can add more to any story, or tell one of your own.'),
      h('a', { class: 'button', href: '#/stories' }, 'See my stories'),
      h('a', { class: 'button outline', href: '#/own' }, 'Tell a story of my own'));
    return;
  }
  const question = open[skipped % open.length];
  const getStory = () => store.storyFor(question);
  show('ask', 'MyLifeStory',
    h('p', { class: 'chapter' }, question.chapter),
    h('h1', {}, question.text),
    h('button', {
      class: 'mic', 'aria-label': 'Record my answer',
      onclick: async () => { const story = await recordInto(question.text, getStory); if (story) openStory(story); },
    }, icon('mic', 60)),
    h('p', { class: 'calm' }, 'Tap and tell me about it'),
    h('div', { class: 'stack' },
      h('button', {
        class: 'button outline',
        onclick: async () => {
          try { openStory(await getStory()); } catch (error) { say(store.saveProblem(error)); }
        },
      }, 'I’d rather type'),
      pickButton(getStory, openStory),
      open.length > 1 && h('button', { class: 'button plain', onclick: () => { skipped += 1; render(); } }, 'Ask me something else')));
}

function ownView() {
  const input = h('input', { type: 'text', id: 'own-title', maxlength: 120, autocomplete: 'off', required: true });
  show('ask', 'A story of my own',
    h('h1', {}, 'Tell a story of your own'),
    h('form', {
      class: 'stack',
      onsubmit: async (event) => {
        event.preventDefault();
        const title = input.value.trim();
        if (!title) return;
        try { openStory(await store.newStory({ chapter: OWN_CHAPTER, title })); } catch (error) { say(store.saveProblem(error)); }
      },
    }, h('label', { for: 'own-title' }, 'What is it about?'), input, h('button', { class: 'button' }, 'Start this story')));
}

function recordingRow(item, number, remove) {
  const audio = new Audio();
  const label = h('span', {}, `Listen (${clock(item.seconds)})`);
  const image = h('span', { class: 'row-icon' }, icon('play'));
  const stopped = () => { image.replaceChildren(icon('play')); label.textContent = `Listen (${clock(item.seconds)})`; };
  const button = h('button', {
    class: 'button outline',
    onclick: async () => {
      if (!audio.paused) { audio.pause(); return; }
      // Only one recording plays at a time.
      dispatchEvent(new Event('stopaudio'));
      if (!audio.src) audio.src = urlFor(item.blob);
      try {
        await audio.play();
        image.replaceChildren(icon('stop'));
        label.textContent = 'Stop';
      } catch { say('Sorry, this recording can’t be played on this device.'); }
    },
  }, image, label);
  const stop = () => audio.pause();
  audio.addEventListener('pause', () => { audio.currentTime = 0; stopped(); });
  addEventListener('stopaudio', stop);
  return {
    row: h('li', { class: 'recording' }, h('span', { class: 'name' }, `Recording ${number}`), button,
      h('button', { class: 'button plain', 'aria-label': `Delete recording ${number}`, onclick: () => remove(item, 'recording') }, 'Delete')),
    release: () => { stop(); removeEventListener('stopaudio', stop); },
  };
}

function pictureTile(item, remove) {
  const url = urlFor(item.blob);
  const what = item.kind === 'video' ? 'video' : 'photo';
  const media = what === 'video'
    ? h('video', { src: url, controls: true, playsinline: true, preload: 'metadata', 'aria-label': item.name || 'Video' })
    : h('img', { src: url, alt: item.name || 'Photo' });
  media.addEventListener('error', () => media.replaceWith(
    h('p', { class: 'unseen' }, `This ${what} is saved, but this device can’t show it.`)));
  return h('li', {}, media, h('button', { class: 'button plain', onclick: () => remove(item, what) }, `Delete ${what}`));
}

async function storyView(id) {
  const story = await store.getStory(id);
  if (!story) { location.replace('#/stories'); return; }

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

  // Typing is saved by itself shortly after each pause, and straight away when leaving.
  const saved = h('p', { class: 'saved', role: 'status' });
  const text = h('textarea', { id: 'story-text', rows: 8 });
  text.value = story.text;
  let timer;
  let deleted = false;
  const saveText = async () => {
    clearTimeout(timer);
    if (deleted || text.value === story.text) return;
    story.text = text.value;
    try {
      await store.saveStory(story);
      saved.textContent = 'Your words are saved.';
    } catch (error) {
      story.text = null; // Not saved, so try again on the next change.
      saved.textContent = store.saveProblem(error);
    }
  };
  text.addEventListener('input', () => { saved.textContent = ''; clearTimeout(timer); timer = setTimeout(saveText, 600); });
  text.addEventListener('blur', saveText);
  const onHide = () => { if (document.hidden) saveText(); };
  document.addEventListener('visibilitychange', onHide);
  leaveView = () => {
    saveText();
    document.removeEventListener('visibilitychange', onHide);
    releases.forEach((release) => release());
  };

  await drawMedia();
  show('stories', story.title,
    h('p', { class: 'chapter' }, story.chapter),
    h('h1', {}, story.title),
    recordings,
    h('button', {
      class: 'button big tomato',
      onclick: async () => { if (await recordInto(story.title, async () => story)) await drawMedia(); },
    }, icon('mic'), 'Record'),
    h('label', { for: 'story-text', class: 'field' }, 'Write it here if you’d rather type'),
    text, saved,
    pictures,
    pickButton(async () => story, drawMedia),
    h('a', { class: 'button', href: '#/stories' }, 'I’m done for now'),
    h('button', {
      class: 'button plain',
      onclick: async () => {
        if (!await ask('Delete this whole story?', 'Its recordings, photos, videos and words will be deleted. You won’t be able to get them back.', 'Delete the story', 'Keep it')) return;
        try {
          await store.deleteStory(id);
          deleted = true;
          location.hash = '#/stories';
          say('The story is deleted.');
        } catch { say('Sorry, the story couldn’t be deleted. Please try again.'); }
      },
    }, 'Delete this story'));
}

const count = (n, one, many) => n && `${n} ${n === 1 ? one : many}`;

async function storiesView() {
  const stories = (await store.allStories()).sort((a, b) => a.createdAt - b.createdAt);
  if (!stories.length) {
    show('stories', 'My stories', h('h1', {}, 'My stories'),
      h('p', {}, 'Your stories will appear here once you’ve answered a question.'),
      h('a', { class: 'button', href: '#/' }, 'Ask me a question'),
      h('a', { class: 'button outline', href: '#/own' }, 'Tell a story of my own'));
    return;
  }
  const cards = await Promise.all(stories.map(async (story) => {
    const media = await store.mediaFor(story.id);
    const total = (kind) => media.filter((item) => item.kind === kind).length;
    const parts = [count(total('audio'), 'recording', 'recordings'), count(total('photo'), 'photo', 'photos'),
      count(total('video'), 'video', 'videos'), story.text.trim() && 'some writing'].filter(Boolean);
    return { chapter: story.chapter, card: h('li', {}, h('a', { class: 'card', href: `#/story/${story.id}` },
      h('strong', {}, story.title), h('span', {}, parts.join(', ') || 'Nothing added yet'))) };
  }));
  show('stories', 'My stories', h('h1', {}, 'My stories'),
    h('p', { class: 'note' }, 'Your stories are saved on this device only. If you delete the app or lose the device, they’ll be lost.'),
    ...CHAPTERS.flatMap((chapter) => {
      const own = cards.filter((item) => item.chapter === chapter);
      return own.length ? [h('h2', {}, chapter), h('ul', { class: 'cards' }, own.map((item) => item.card))] : [];
    }),
    h('a', { class: 'button', href: '#/' }, 'Ask me another question'),
    h('a', { class: 'button outline', href: '#/own' }, 'Tell a story of my own'));
}

async function render() {
  leaveView();
  leaveView = () => {};
  // Leaving the page while recording saves the recording.
  document.querySelector('dialog.listening')?.close();
  const [view, id] = location.hash.replace(/^#\/?/, '').split('/');
  try {
    if (view === 'story') await storyView(id);
    else if (view === 'stories') await storiesView();
    else if (view === 'own') ownView();
    else await askView();
  } catch (error) {
    console.error(error);
    show('', 'MyLifeStory', h('h1', {}, 'Something went wrong'),
      h('p', {}, 'Your stories couldn’t be opened. Close MyLifeStory and open it again. If you’re using a private browsing window, use an ordinary one.'));
  }
}

addEventListener('hashchange', async () => { await render(); main.focus({ preventScroll: true }); });
render();
startInstall();
navigator.serviceWorker?.register('/app/sw.js', { scope: '/app/' }).catch(console.error);
