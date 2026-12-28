// The screens for making an account, signing in, choosing a new password, and "Me".
import { h, icon, show, say, askText, tell } from './dom.js';
import { started, markStarted, forgetStarted, stepsLine } from './setup.js';
import { installState, openInstall, place } from './install.js';
import * as cloud from './cloud.js';
import { askWords } from './words.js';
import { stopEpisodes } from './podcast.js';
import { stopBook } from './review.js';

const MIN_PASSWORD = 8;

const field = (id, label, input) => h('div', { class: 'field' }, h('label', { for: id }, label), input);

function fields({ email = '', newPassword, askEmail = true, askName = false }) {
  const nameInput = h('input', { type: 'text', id: 'name', autocomplete: 'given-name', maxlength: 60, required: true, value: cloud.firstName() });
  const emailInput = h('input', { type: 'email', id: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'none', required: true, value: email });
  const passwordInput = h('input', {
    type: 'password', id: 'password', required: true, minlength: newPassword ? MIN_PASSWORD : null, autocomplete: newPassword ? 'new-password' : 'current-password',
  });
  const reveal = h('input', { type: 'checkbox', id: 'reveal', onchange: () => { passwordInput.type = reveal.checked ? 'text' : 'password'; } });
  return {
    nameInput,
    emailInput,
    passwordInput,
    nodes: [
      askName && field('name', 'Your first name', nameInput),
      askEmail && field('email', 'Your email address', emailInput),
      field('password', newPassword ? `Choose a password, ${MIN_PASSWORD} letters or numbers or more` : 'Your password', passwordInput),
      h('label', { class: 'check', for: 'reveal' }, reveal, 'Show my password'),
    ].filter(Boolean),
  };
}

// A form that shows its own problems and can't be sent twice.
function form(nodes, label, submit) {
  const problem = h('p', { class: 'problem', role: 'alert' });
  const button = h('button', { class: 'button big' }, label);
  return h('form', {
    class: 'stack',
    onsubmit: async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      problem.textContent = '';
      button.disabled = true;
      button.textContent = 'One moment…';
      try { await submit(); } catch (error) { problem.textContent = error.message; }
      button.disabled = false;
      button.textContent = label;
    },
  }, ...nodes, problem, button);
}

const link = (text, onclick) => h('button', { class: 'button plain small', type: 'button', onclick }, text);
const pair = (...links) => h('div', { class: 'pair end' }, ...links);

// Someone new chooses how to begin. Someone who had already begun goes back to their book.
function signedUp() {
  location.hash = started() ? '#/book' : '#/begin';
  say('Your account is ready.');
}
function signedIn() {
  markStarted();
  location.hash = '#/book';
  say('You’re signed in.');
}

export function accountView() {
  if (cloud.cloud.user) location.replace('#/me');
  else if (cloud.wasSignedIn()) signInView();
  else createView();
}

function createView(email) {
  const { nameInput, emailInput, passwordInput, nodes } = fields({ email, newPassword: true, askName: true });
  const first = !started();
  show({ title: 'Create an account', back: !first && { href: '#/me', label: 'Me' } },
    first && stepsLine('account'),
    h('h1', {}, 'Keep your stories safe'),
    h('p', { class: 'sub' }, 'An account saves everything online, so nothing is lost if your phone is. Nobody else can see it.'),
    form(nodes, 'Create my account', async () => {
      const address = emailInput.value.trim();
      if (await cloud.signUp(address, passwordInput.value, nameInput.value.trim())) signedUp();
      else checkEmailView(address, passwordInput.value);
    }),
    pair(link('I have an account', () => signInView(emailInput.value)),
      first && h('a', { class: 'button plain small', href: '#/begin' }, 'Try it first')));
}

export function signInView(email) {
  const { emailInput, passwordInput, nodes } = fields({ email: typeof email === 'string' ? email : '' });
  show({ title: 'Sign in', back: started() ? { href: '#/me', label: 'Me' } : { href: '#/', label: 'Back' } },
    h('h1', {}, 'Welcome back'),
    h('p', {}, 'Sign in and your book will be just as you left it.'),
    form(nodes, 'Sign in', async () => {
      await cloud.signIn(emailInput.value.trim(), passwordInput.value);
      signedIn();
    }),
    link('I’ve forgotten my password', () => forgottenView(emailInput.value)),
    h('div', { class: 'end' }, link('I don’t have an account yet', () => createView(emailInput.value))));
}

function checkEmailView(email, password) {
  show({ title: 'Check your email' },
    !started() && stepsLine('account'),
    h('span', { class: 'dot sun large' }, icon('mail', 44, 2)),
    h('h1', {}, 'Check your email'),
    h('p', {}, 'We’ve sent an email to ', h('strong', { class: 'address' }, email)),
    h('ol', { class: 'list' },
      h('li', { class: 'row' }, h('span', { class: 'number' }, '1'), h('span', {}, 'Open the email and tap the link in it')),
      h('li', { class: 'row' }, h('span', { class: 'number' }, '2'), h('span', {}, 'Come back here and tap the button below'))),
    form([], 'I’ve tapped the link', async () => { await cloud.signIn(email, password); signedUp(); }),
    h('p', { class: 'sub centre' }, 'Can’t find it? Look in your spam or junk folder.'),
    pair(link('Send it again', async () => {
      try { await cloud.sendAgain(email); say('We’ve sent it again.'); } catch (error) { say(error.message); }
    }), link('Use a different address', () => createView(email))));
}

function forgottenView(email = '') {
  const input = h('input', { type: 'email', id: 'email', autocomplete: 'email', autocapitalize: 'none', required: true, value: email });
  show({ title: 'Forgotten password', back: { href: '#/signin', label: 'Back' } },
    h('h1', {}, 'Choose a new password'),
    h('p', {}, 'We’ll email you a link. Tap it, and you can choose a new password.'),
    form([field('email', 'Your email address', input)], 'Send me the link', async () => {
      await cloud.sendReset(input.value.trim());
      show({ title: 'Check your email' },
        h('span', { class: 'dot sun large' }, icon('mail', 44, 2)),
        h('h1', {}, 'Check your email'),
        h('p', {}, 'If ', h('strong', { class: 'address' }, input.value.trim()), ' has an account, we’ve sent it an email. Tap the link in it to choose a new password, then come back here and sign in.'),
        h('button', { class: 'button', onclick: () => signInView(input.value.trim()) }, 'Sign in'));
    }));
}

// For someone who is signed in and wants a different password.
export function passwordView() {
  if (!cloud.cloud.user) { location.replace('#/me'); return; }
  const { passwordInput, nodes } = fields({ newPassword: true, askEmail: false });
  show({ title: 'Change my password', back: { href: '#/me', label: 'Me' } },
    h('h1', {}, 'Change my password'),
    form(nodes, 'Save my new password', async () => {
      await cloud.setPassword(passwordInput.value);
      location.hash = '#/me';
      say('Your new password is saved.');
    }));
}

/* Where links in emails lead. On an iPhone these open in Safari, not in the installed app. */

const backToApp = () => h('p', { class: 'note' }, 'If MyLifeStory is on your Home Screen, close this page and open it from there.');
const carryOn = () => h('a', { class: 'button', href: started() ? '#/book' : '#/begin' }, 'Carry on here instead');

export function arrivedView(from) {
  if (from === 'recovery' && cloud.cloud.user) {
    const { passwordInput, nodes } = fields({ newPassword: true, askEmail: false });
    show({ title: 'Choose a new password' }, h('h1', {}, 'Choose a new password'), form(nodes, 'Save my new password', async () => {
      await cloud.setPassword(passwordInput.value);
      markStarted();
      show({ title: 'Password saved' }, h('h1', {}, 'Your new password is saved'), backToApp(), carryOn());
    }));
  } else if (from === 'signup' && cloud.cloud.user) {
    show({ title: 'Email confirmed' }, h('h1', {}, 'Your email address is confirmed'), backToApp(), carryOn());
  } else {
    show({ title: 'Link didn’t work' }, h('h1', {}, 'That link has run out'),
      h('p', {}, 'Links in our emails work once, and only for a short time. Try signing in. If that doesn’t work, ask for a new email.'),
      h('button', { class: 'button', onclick: () => signInView() }, 'Sign in'));
  }
}

/* Me */

// Says whether everything is saved online. It is redrawn whenever that changes.
export function drawSavedOnline(line = document.getElementById('saved-online')) {
  if (!line) return;
  const { status, left, user } = cloud.cloud;
  const waiting = left === 1 ? '1 thing' : `${left} things`;
  const title = {
    off: 'Saved on this device only',
    saving: 'Saving online…',
    saved: 'Everything is saved online',
    waiting: 'You’re not connected',
    problem: 'Not everything is saved online yet',
  }[status];
  const detail = {
    off: cloud.wasSignedIn()
      ? 'You’ve been signed out, so new stories are only on this device. Sign in again to save them online.'
      : 'If you delete MyLifeStory or lose this device, your stories will be lost.',
    saving: left ? `${waiting} to go. Keep MyLifeStory open.` : 'Checking that everything is safe.',
    saved: 'Nothing will be lost if you lose this device.',
    waiting: left ? `${waiting} will be saved online when you are.` : 'New stories will be saved online when you are.',
    problem: 'It’s all safe on this device, and we’ll keep trying.',
  }[status];
  line.className = status === 'off' || status === 'problem' ? 'saved-online warn' : 'saved-online';
  // On My book this is one quiet line, unless something needs doing.
  if (line.dataset.brief && status !== 'off') {
    line.replaceChildren(icon('cloud', 22, 2), status === 'saved' ? title : `${title}${title.endsWith('…') ? '' : '.'} ${detail}`);
    return;
  }
  line.replaceChildren(icon('cloud', 36, 2), h('span', {}, h('b', {}, title), h('span', { class: 'sub' }, detail),
    !user && h('a', { class: 'button', href: '#/account' }, cloud.wasSignedIn() ? 'Sign in' : 'Keep them safe online')));
}

export function savedOnline(brief) {
  const line = h('div', { id: 'saved-online', 'data-brief': brief && 'yes' });
  drawSavedOnline(line);
  return line;
}

const setting = (image, name, onclick) => h('li', {}, h('button', { class: 'row white', onclick },
  icon(image, 28), h('b', { class: 'grow' }, name), icon('next', 24, 2.6)));

export async function meView() {
  const { user } = cloud.cloud;
  const name = cloud.firstName();
  const installed = await installState();
  show({ title: 'Me', tab: 'me' },
    h('div', {}, h('h1', {}, name || 'Me'),
      user && h('p', { class: 'sub address' }, `Signed in as ${user.email}`)),
    savedOnline(),
    h('ul', { class: 'list' },
      setting('person', name ? 'Change my name' : 'Tell us your first name', async () => {
        const answer = await askText('Your first name', 'It goes in the title of your book', name, 'Save');
        if (!answer) return;
        try { await cloud.setName(answer.slice(0, 60)); } catch (error) { say(error.message); }
        meView();
      }),
      user && setting('lines', cloud.wantsWords() === 'yes' ? 'Stop writing down what I say' : 'Write down what I say', async () => { if (await askWords()) meView(); }),
      user && cloud.wantsEpisodes() === 'yes' && setting('headphones', 'Stop putting my podcast together', async () => { if (await stopEpisodes()) meView(); }),
      user && cloud.wantsBook() === 'yes' && setting('chapters', 'Stop helping to write my book', async () => { if (await stopBook()) meView(); }),
      user && setting('pencil', 'Change my password', () => { location.hash = '#/password'; }),
      setting('addSquare', 'Use it on another phone or tablet', () => tell('On another phone or tablet',
        h('p', {}, user
          ? 'Open MyLifeStory there and choose “I already have an account”. Sign in with the same email address and password, and your book will appear.'
          : 'First make an account here, so your stories are saved online. Then sign in on the other device with the same email address and password.'))),
      installed === 'no' && setting('iosShare', `Put MyLifeStory on my ${place}`, openInstall),
      setting('mic', 'Help with the microphone', () => tell('Help with the microphone',
        h('p', {}, 'The first time you record, your phone asks whether MyLifeStory may use the microphone. Choose Allow.'),
        h('p', {}, 'If you chose no by mistake, open your phone’s settings, find MyLifeStory or your browser, and switch the microphone on.'),
        h('p', {}, 'While you record, the bars move and it says “I can hear you”. If they stay still, check that nothing is covering the microphone.'))),
      setting('question', 'How MyLifeStory works', () => tell('How MyLifeStory works',
        h('p', {}, h('b', {}, 'My book'), ' has your chapters. Open one and record, write or add photos, as often as you like.'),
        h('p', {}, h('b', {}, 'Questions'), ' asks you one thing at a time, and puts each answer in the right chapter.'),
        h('p', {}, h('b', {}, 'Just talk'), ' has no questions. Say what comes to mind, then choose a chapter for it.')))),
    user
      ? h('button', { class: 'button outline end', onclick: async () => { if (await cloud.signOut()) { forgetStarted(); location.hash = '#/'; say('You’re signed out.'); } } }, 'Sign out')
      : cloud.wasSignedIn() && h('a', { class: 'button outline end', href: '#/signin' }, 'Sign in'));
}
