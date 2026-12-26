// Works out whether MyLifeStory is installed, and explains how to install it until it is.
import { h, icon, say } from './dom.js';

const INSTALLED = 'mls-installed';
const SEEN = 'mls-install-seen';
const ua = navigator.userAgent;
// iPads say they are Macs, but Macs have no touch screen.
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);
const isMac = /Macintosh/.test(ua) && !isIOS;
// Browsers built into other apps can't install anything.
const isInsideAnotherApp = /FBAN|FBAV|Instagram|Line\/|MicroMessenger|; wv\)/.test(ua)
  || (isIOS && !/Safari\//.test(ua));
const place = isIOS || isAndroid ? 'Home Screen' : 'computer';

const appWindow = matchMedia('(display-mode: standalone)');
// True when this page is running as the installed app.
export const runningInstalled = () => appWindow.matches || navigator.standalone === true;

// Returns 'app' (open as the app), 'elsewhere' (installed, but this is a browser tab) or 'no'.
// iPhones don't let a web page find out about 'elsewhere', so they report 'no' in a tab.
async function installState() {
  if (runningInstalled()) return 'app';
  if (window.installPrompt) return 'no';
  if (localStorage.getItem(INSTALLED)) return 'elsewhere';
  const apps = await navigator.getInstalledRelatedApps?.().catch(() => []);
  return apps?.length ? 'elsewhere' : 'no';
}

const step = (...content) => h('li', {}, h('div', {}, ...content));
const key = (name, label) => h('span', { class: 'key' }, name && icon(name, 24), label);

function steps() {
  if (isInsideAnotherApp) {
    const browser = isIOS ? 'Safari' : 'Chrome';
    return [
      step(`Open ${browser} on your ${isIOS ? 'iPhone or iPad' : 'phone'}.`),
      step('Go to this address: ', h('strong', { class: 'address' }, location.host + '/app')),
      step('Follow the steps you see there.'),
    ];
  }
  if (isIOS) {
    return [
      step('Tap ', key('iosShare', 'Share'), h('small', {}, 'Can’t see it? Tap ', key('dotsAcross', 'the three dots'), ' first.')),
      step('Scroll down and tap ', key('addSquare', 'Add to Home Screen')),
      step('Tap ', key(null, 'Add'), h('small', {}, 'If you see “Open as Web App”, leave it switched on.')),
    ];
  }
  if (isAndroid) {
    const samsung = /SamsungBrowser/.test(ua);
    return [
      step('Tap ', key(samsung ? 'lines' : 'dotsDown', 'the menu'), samsung ? ' at the bottom of the screen.' : ' beside the web address.'),
      samsung
        ? step('Tap ', key(null, 'Add page to'), ' then ', key(null, 'Home screen'))
        : step('Tap ', key(null, 'Add to Home screen'), h('small', {}, 'It may say “Install app” instead.')),
      step('Tap ', key(null, 'Install'), ' or ', key(null, 'Add')),
    ];
  }
  if (isMac && /Version\/.*Safari/.test(ua)) {
    return [
      step('Open the ', key(null, 'File'), ' menu at the top of the screen.'),
      step('Choose ', key(null, 'Add to Dock')),
      step('Click ', key(null, 'Add')),
    ];
  }
  return [
    step('Open this page in ', h('strong', {}, 'Chrome'), ' or ', h('strong', {}, 'Edge'), ', or on your phone.'),
    step('Go to this address: ', h('strong', { class: 'address' }, location.host + '/app')),
    step('Follow the steps you see there.'),
  ];
}

async function promptInstall() {
  const prompt = window.installPrompt;
  window.installPrompt = null; // Each prompt can only be used once.
  await prompt.prompt();
  const { outcome } = await prompt.userChoice;
  if (outcome === 'accepted') markInstalled();
  else update();
}

function markInstalled() {
  window.installPrompt = null;
  localStorage.setItem(INSTALLED, '1');
  document.querySelector('dialog.install')?.close();
  update();
  say(`MyLifeStory is being added to your ${place}.`);
}

function openInstall() {
  if (document.querySelector('dialog.install')) return;
  sessionStorage.setItem(SEEN, '1');
  const dialog = h('dialog', { class: 'install', 'aria-labelledby': 'install-title' });
  const draw = () => dialog.replaceChildren(...[
    h('img', { src: '/app/icons/icon-192.png', alt: '', width: 88, height: 88 }),
    h('h2', { id: 'install-title' }, `Put MyLifeStory on your ${place}`),
    h('p', {}, 'Then it opens with one tap, just like your other apps.'),
    window.installPrompt
      ? h('button', { class: 'button big', onclick: promptInstall }, 'Install MyLifeStory')
      : h('ol', { class: 'install-steps' }, steps()),
    isIOS && !isInsideAnotherApp && h('p', { class: 'note' },
      'Do this before you start. Stories you save here in the browser won’t move across to the app.'),
    h('p', {}, isIOS || isAndroid
      ? 'Already done it? Close this page and tap the MyLifeStory picture on your Home Screen.'
      : 'Already done it? Close this page and open MyLifeStory from your computer’s apps.'),
    h('button', { class: 'button outline', onclick: () => dialog.close() }, 'Not now'),
  ].filter(Boolean));
  draw();
  addEventListener('installpromptready', draw);
  dialog.addEventListener('close', () => {
    removeEventListener('installpromptready', draw);
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  dialog.scrollTop = 0;
}

async function update() {
  const banner = document.getElementById('install-banner');
  const state = await installState();
  if (state === 'app') {
    document.querySelector('dialog.install')?.close();
    banner.replaceChildren();
  } else if (state === 'elsewhere') {
    document.querySelector('dialog.install')?.close();
    banner.replaceChildren(h('div', { class: 'banner' },
      h('p', {}, h('strong', {}, 'MyLifeStory is installed.'), ` Open it from your ${isIOS || isAndroid ? 'Home Screen' : 'computer’s apps'}.`)));
  } else {
    banner.replaceChildren(h('div', { class: 'banner' },
      h('p', {}, h('strong', {}, 'MyLifeStory isn’t installed yet.')),
      h('button', { class: 'button', onclick: openInstall }, 'Show me how')));
  }
  return state;
}

// quiet keeps the big message from opening by itself.
export async function startInstall({ quiet }) {
  appWindow.addEventListener('change', update);
  addEventListener('appinstalled', markInstalled);
  addEventListener('installpromptready', () => {
    // The browser only offers this when the app isn't installed, so it has been removed since.
    localStorage.removeItem(INSTALLED);
    update();
  });
  if (await update() === 'no' && !quiet && !sessionStorage.getItem(SEEN)) openInstall();
}
