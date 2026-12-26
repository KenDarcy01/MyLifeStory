// The screens someone sees once, the first time: welcome, installing, and how to begin.
import { h, icon, show, say, ask, askText } from './dom.js';
import { installState, howToInstall, installTitle, place, whereToOpen } from './install.js';
import { THEMES } from './questions.js';
import { firstName } from './cloud.js';
import * as store from './store.js';

const STARTED = 'mls-started';
const INSTALL_STEP = 'mls-install-step';

// True once someone has got as far as their book, on this device.
export const started = () => Boolean(localStorage.getItem(STARTED));
export const markStarted = () => localStorage.setItem(STARTED, '1');
// After signing out, the device is as it was at the very beginning.
export const forgetStarted = () => localStorage.removeItem(STARTED);

// "Step 2 of 3", with a bar for each step. Installing is only a step for people who were shown it.
export function stepsLine(name) {
  const all = sessionStorage.getItem(INSTALL_STEP) ? ['install', 'account', 'begin'] : ['account', 'begin'];
  const at = all.indexOf(name) + 1;
  return h('p', { class: 'steps' }, h('span', {}, `Step ${at} of ${all.length}`),
    all.map((_, i) => h('i', { class: i < at ? 'on' : null })));
}

const point = (image, colour, title, detail) => h('li', { class: 'row white' },
  h('span', { class: `dot ${colour}` }, icon(image, 28)), h('span', {}, h('b', {}, title), h('span', { class: 'sub' }, detail)));

export function welcomeView() {
  show({ title: 'MyLifeStory', sunny: true },
    h('img', { class: 'mark', src: '/app/icons/icon-192.png', alt: '', width: 64, height: 64 }),
    h('h1', { class: 'huge' }, 'Your life story, in your own voice'),
    h('p', {}, 'Talk for a few minutes whenever you like. MyLifeStory keeps every memory, chapter by chapter, until it’s a book.'),
    h('ul', { class: 'list' },
      point('mic', 'tomato', 'You talk, or type', 'A few minutes at a time'),
      point('question', 'peach', 'We ask, if you like', 'Questions to jog your memory'),
      point('chapters', '', 'It becomes your book', 'For the family, or to publish')),
    h('div', { class: 'stack end' },
      h('button', {
        class: 'button big',
        onclick: async () => { location.hash = await installState() === 'no' ? '#/install' : '#/account'; },
      }, 'Get started'),
      h('a', { class: 'button plain', href: '#/signin' }, 'I already have an account')));
}

export async function installView() {
  // Once it is installed there is nothing to do here.
  const state = await installState();
  if (state === 'app') { location.replace('#/account'); return; }
  sessionStorage.setItem(INSTALL_STEP, '1');
  show({ title: installTitle, sunny: true },
    stepsLine('install'),
    ...(state === 'elsewhere' ? [
      h('h1', {}, 'MyLifeStory is installed'),
      h('p', {}, `Close this page and open it from ${whereToOpen}. It will carry on from here.`),
    ] : [
      h('h1', {}, `First, put MyLifeStory on your ${place}`),
      h('p', {}, 'Then it opens with one tap, like your other apps.'),
      howToInstall(),
    ]),
    h('a', { class: 'button plain end', href: '#/account' }, state === 'elsewhere' ? 'Carry on here instead' : 'Not now, carry on here'));
}

const way = (href, image, colour, title, detail) => h('li', {}, h('a', { class: `way ${colour}`, href, onclick: markStarted },
  icon(image, 40), h('span', {}, h('b', {}, title), h('span', { class: 'sub' }, detail))));

export function beginView() {
  const name = firstName();
  const steps = !started() && stepsLine('begin');
  show({ title: 'How to begin', back: !steps && { href: '#/book', label: 'My book' } },
    steps,
    h('h1', {}, `How would you like to begin${name ? `, ${name}` : ''}?`),
    h('ul', { class: 'list wide' },
      way('#/choose/first', 'chapters', 'sun', 'Choose my chapters', 'Plan the book first, then fill it in a chapter at a time.'),
      way('#/questions', 'question', 'peach', 'Ask me questions', 'We’ll ask one at a time and put your answers in the right chapter.'),
      way('#/talk', 'mic', 'coral', 'Just let me talk', 'No questions. Say what comes to mind and sort it out later.')),
    h('p', { class: 'note sub end' }, 'This is only where you start. All three are always at the bottom of the screen, and they fill the same book.'));
}

// Ticking the suggested chapters, and adding your own. first is true the first time, during setting up.
export async function chooseView(first) {
  const chapters = await store.allChapters();
  const stories = await store.allStories();
  const place = scrollY;
  const again = async (work, focusId) => {
    try { await work(); } catch (error) { console.error(error); say(store.saveProblem(error)); }
    await chooseView(first);
    scrollTo(0, place);
    document.getElementById(focusId)?.focus({ preventScroll: true });
  };
  const remove = async (chapter) => {
    const inside = stories.filter((story) => story.chapterId === chapter.id).length;
    if (inside && !await ask(`Take out “${chapter.title}”?`, 'What you’ve put in it stays in your book, under “Not in a chapter yet”.', 'Take the chapter out', 'Keep it')) return false;
    await store.deleteChapter(chapter.id);
    return true;
  };
  const tick = (title, chapter, id, add) => h('li', {}, h('button', {
    class: chapter ? 'row tick' : 'row tick white', id, 'aria-pressed': chapter ? 'true' : 'false',
    onclick: () => again(() => (chapter ? remove(chapter) : add()), id),
  }, h('span', { class: 'box' }, chapter && icon('check', 26, 3)), h('b', {}, title)));

  // Suggested chapters first, in the order they'd go in a book, then the person's own.
  const own = chapters.filter((chapter) => !THEMES.includes(chapter.theme));
  show({
    title: 'Choose your chapters',
    back: !first && { href: '#/order', label: 'My chapters' },
    bar: h('div', { class: 'bar column' },
      h('span', { class: 'sub strong' }, chapters.length === 1 ? '1 chapter chosen' : `${chapters.length} chapters chosen`),
      h('a', { class: 'button', href: '#/book' }, first ? 'Make my book' : 'Done')),
  },
  first && stepsLine('begin'),
  h('h1', {}, 'Choose your chapters'),
  h('p', { class: 'sub' }, 'Tap to tick the ones you’d like. You can change them whenever you want.'),
  h('ul', { class: 'list' },
    THEMES.map((theme, i) => tick(theme, chapters.find((chapter) => chapter.theme === theme), `theme-${i}`,
      () => store.addChapter({ title: theme, theme }))),
    own.map((chapter) => tick(chapter.title, chapter, `own-${chapter.id}`)),
    h('li', {}, h('button', {
      class: 'row white dashed', id: 'add-own',
      onclick: async () => {
        const title = await askText('A chapter of your own', 'What is it called?', '', 'Add this chapter');
        if (title) again(() => store.addChapter({ title }), 'add-own');
      },
    }, icon('plus', 30, 2.6), h('b', {}, 'Add a chapter of my own')))));
}
