// Works out whether MyLifeStory is installed, and explains how to install it until it is.
import { h, icon, say, dialog } from './dom.js';

const INSTALLED = 'mls-installed';
const ua = navigator.userAgent;
// iPads say they are Macs, but Macs have no touch screen.
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);
const isMac = /Macintosh/.test(ua) && !isIOS;
// Browsers built into other apps can't install anything.
const isInsideAnotherApp = /FBAN|FBAV|Instagram|Line\/|MicroMessenger|; wv\)/.test(ua)
  || (isIOS && !/Safari\//.test(ua));
export const place = isIOS || isAndroid ? 'Home Screen' : 'computer';

const appWindow = matchMedia('(display-mode: standalone)');
// True when this page is running as the installed app.
export const runningInstalled = () => appWindow.matches || navigator.standalone === true;

// Returns 'app' (open as the app), 'elsewhere' (installed, but this is a browser tab) or 'no'.
// iPhones don't let a web page find out about 'elsewhere', so they report 'no' in a tab.
export async function installState() {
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
  else changed();
}

function markInstalled() {
  window.installPrompt = null;
  localStorage.setItem(INSTALLED, '1');
  changed();
  say(`MyLifeStory is being added to your ${place}.`);
}

// Tells the screens that show install messages to draw them again.
const changed = () => dispatchEvent(new Event('installchange'));

export const installTitle = `Put MyLifeStory on your ${place}`;
export const whereToOpen = isIOS || isAndroid
  ? 'the MyLifeStory picture on your Home Screen' : 'your computer’s apps';

// How to install: one button where the browser offers it, otherwise the steps to follow.
export function howToInstall() {
  return [
    window.installPrompt
      ? h('button', { class: 'button big', onclick: promptInstall }, 'Install MyLifeStory')
      : h('ol', { class: 'install-steps' }, steps()),
    isIOS && !isInsideAnotherApp && h('p', { class: 'note strong' },
      'Then close this page, open MyLifeStory from your Home Screen, and start your story there.'),
  ].filter(Boolean);
}

// The full-screen message, for someone who asks to see the steps again.
export function openInstall() {
  if (document.querySelector('dialog.install')) return;
  let redraw;
  dialog('install', (close) => {
    const body = h('div', { class: 'stack' });
    redraw = async () => {
      if (await installState() !== 'no') { close(); return; }
      body.replaceChildren(...howToInstall());
    };
    redraw();
    return [
      h('img', { src: '/app/icons/icon-192.png', alt: '', width: 88, height: 88 }),
      h('h2', { id: 'dialog-title' }, installTitle),
      h('p', {}, 'Then it opens with one tap, just like your other apps.'),
      body,
      h('p', {}, `Already done it? Close this page and open MyLifeStory from ${whereToOpen}.`),
      h('button', { class: 'button outline', onclick: () => close() }, 'Not now'),
    ];
  }).then(() => { removeEventListener('installchange', redraw); removeEventListener('installpromptready', redraw); });
  addEventListener('installchange', redraw);
  addEventListener('installpromptready', redraw);
}

// A reminder for the top of My book. It stays until MyLifeStory is installed and opened as an app.
export async function installReminder() {
  const state = await installState();
  if (state === 'app') return null;
  return h('div', { class: 'reminder' }, ...(state === 'elsewhere'
    ? [h('p', {}, h('strong', {}, 'MyLifeStory is installed.'), ` Close this page and open it from ${whereToOpen}.`)]
    : [h('p', {}, h('strong', {}, `MyLifeStory isn’t on your ${place} yet.`)),
      h('button', { class: 'button', onclick: openInstall }, 'Show me how')]));
}

export function startInstall() {
  appWindow.addEventListener('change', changed);
  addEventListener('appinstalled', markInstalled);
  addEventListener('installpromptready', () => {
    // The browser only offers this when the app isn't installed, so it has been removed since.
    localStorage.removeItem(INSTALLED);
    changed();
  });
}
