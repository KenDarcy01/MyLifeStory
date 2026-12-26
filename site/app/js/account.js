// The screens for signing in, making an account and choosing a new password.
import { h, show, say } from './dom.js';
import * as cloud from './cloud.js';

const MIN_PASSWORD = 8;

function fields({ email = '', newPassword, askEmail = true }) {
  const emailInput = h('input', { type: 'email', id: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'none', required: true, value: email });
  const passwordInput = h('input', {
    type: 'password', id: 'password', required: true, minlength: newPassword ? MIN_PASSWORD : null, autocomplete: newPassword ? 'new-password' : 'current-password',
  });
  const reveal = h('input', { type: 'checkbox', id: 'reveal', onchange: () => { passwordInput.type = reveal.checked ? 'text' : 'password'; } });
  return {
    emailInput,
    passwordInput,
    nodes: [
      askEmail && [h('label', { for: 'email' }, 'Your email address'), emailInput],
      h('label', { for: 'password' }, newPassword ? `Choose a password, at least ${MIN_PASSWORD} letters or numbers` : 'Your password'),
      passwordInput,
      h('label', { class: 'check', for: 'reveal' }, reveal, 'Show my password'),
    ].flat().filter(Boolean),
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

const link = (text, onclick) => h('button', { class: 'button plain', type: 'button', onclick }, text);
const done = () => { location.hash = '#/book'; say('You’re signed in.'); };

export function accountView() {
  if (cloud.cloud.user) signedInView();
  else if (cloud.wasSignedIn()) signInView();
  else createView();
}

function signedInView() {
  show('book', 'My account', h('h1', {}, 'My account'),
    h('p', {}, 'You’re signed in as ', h('strong', { class: 'address' }, cloud.cloud.user.email), '.'),
    h('p', {}, 'Your stories are saved online. To see them on another phone, tablet or computer, sign in there with the same email address and password.'),
    h('a', { class: 'button', href: '#/book' }, 'Back to my book'),
    h('button', { class: 'button outline', onclick: async () => { if (await cloud.signOut()) { location.hash = '#/'; say('You’re signed out.'); } } }, 'Sign out'));
}

function createView(email) {
  const { emailInput, passwordInput, nodes } = fields({ email, newPassword: true });
  show('book', 'Create an account', h('h1', {}, 'Keep your stories safe'),
    h('p', {}, 'With an account, your stories are saved online. If you lose your phone, you won’t lose them. Other people who use MyLifeStory can’t see them.'),
    form(nodes, 'Create my account', async () => {
      const address = emailInput.value.trim();
      if (await cloud.signUp(address, passwordInput.value)) done();
      else checkEmailView(address, passwordInput.value);
    }),
    link('I already have an account', () => signInView(emailInput.value)));
}

export function signInView(email) {
  const { emailInput, passwordInput, nodes } = fields({ email });
  show('book', 'Sign in', h('h1', {}, 'Sign in'),
    form(nodes, 'Sign in', async () => {
      await cloud.signIn(emailInput.value.trim(), passwordInput.value);
      done();
    }),
    link('I’ve forgotten my password', () => forgottenView(emailInput.value)),
    link('Create an account instead', () => createView(emailInput.value)));
}

function checkEmailView(email, password) {
  show('book', 'Check your email', h('h1', {}, 'Check your email'),
    h('p', {}, 'We’ve sent an email to ', h('strong', { class: 'address' }, email), '.'),
    h('ol', { class: 'numbered' }, h('li', {}, 'Open the email and tap the link in it.'), h('li', {}, 'Come back here and tap the button below.')),
    form([], 'I’ve tapped the link', async () => { await cloud.signIn(email, password); done(); }),
    h('p', {}, 'Can’t find it? Look in your spam or junk folder.'),
    link('Send the email again', async () => {
      try { await cloud.sendAgain(email); say('We’ve sent it again.'); } catch (error) { say(error.message); }
    }),
    link('Use a different email address', () => createView(email)));
}

function forgottenView(email = '') {
  const input = h('input', { type: 'email', id: 'email', autocomplete: 'email', autocapitalize: 'none', required: true, value: email });
  show('book', 'Forgotten password', h('h1', {}, 'Choose a new password'),
    h('p', {}, 'We’ll email you a link. Tap it, and you can choose a new password.'),
    form([h('label', { for: 'email' }, 'Your email address'), input], 'Send me the link', async () => {
      await cloud.sendReset(input.value.trim());
      show('book', 'Check your email', h('h1', {}, 'Check your email'),
        h('p', {}, 'If ', h('strong', { class: 'address' }, input.value.trim()), ' has an account, we’ve sent it an email. Tap the link in it to choose a new password, then come back here and sign in.'),
        h('button', { class: 'button', onclick: () => signInView(input.value.trim()) }, 'Sign in'));
    }),
    link('Back to signing in', () => signInView(input.value)));
}

/* Where links in emails lead. On an iPhone these open in Safari, not in the installed app. */

const backToApp = () => h('p', { class: 'note' }, 'If MyLifeStory is on your Home Screen, close this page and open it from there.');

export function arrivedView(from) {
  if (from === 'recovery' && cloud.cloud.user) {
    const { passwordInput, nodes } = fields({ newPassword: true, askEmail: false });
    show('', 'Choose a new password', h('h1', {}, 'Choose a new password'), form(nodes, 'Save my new password', async () => {
      await cloud.setPassword(passwordInput.value);
      show('', 'Password saved', h('h1', {}, 'Your new password is saved'), backToApp(), h('a', { class: 'button', href: '#/' }, 'Carry on here instead'));
    }));
  } else if (from === 'signup' && cloud.cloud.user) {
    show('', 'Email confirmed', h('h1', {}, 'Your email address is confirmed'), backToApp(), h('a', { class: 'button', href: '#/' }, 'Carry on here instead'));
  } else {
    show('', 'Link didn’t work', h('h1', {}, 'That link has run out'),
      h('p', {}, 'Links in our emails work once, and only for a short time. Try signing in. If that doesn’t work, ask for a new email.'),
      h('button', { class: 'button', onclick: () => signInView() }, 'Sign in'));
  }
}
