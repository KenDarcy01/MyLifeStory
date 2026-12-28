// h('button', { class: 'x', onclick: fn }, 'text') builds an element. Text is never treated as HTML.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((child) => child != null && child !== false));
  return el;
}

const ICONS = {
  mic: '<rect x="8.5" y="2" width="7" height="12" rx="3.5" fill="currentColor"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/>',
  play: '<path d="M8 5v14l11-7Z" fill="currentColor"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/>',
  photo: '<rect x="2" y="5" width="20" height="15" rx="3"/><circle cx="8" cy="10.5" r="1.8"/><path d="m4 18 6-5 3.5 3 3-2.5L21 18"/>',
  iosShare: '<path d="M12 15V2.5M7.5 6.5 12 2.5l4.5 4M8 10H5v12h14V10h-3"/>',
  addSquare: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>',
  dotsAcross: '<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="19" cy="12" r="2.2"/></g>',
  dotsDown: '<g fill="currentColor" stroke="none"><circle cx="12" cy="5" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="12" cy="19" r="2.2"/></g>',
  chapters: '<path d="M12 6c-3-2.5-6.5-2.5-9.5-1.5V19c3-1 6.5-1 9.5 1.5 3-2.5 6.5-2.5 9.5-1.5V4.5C18.5 3.5 15 3.5 12 6v14"/>',
  question: '<circle cx="12" cy="12" r="9.5"/><path d="M9 9.5a3 3 0 1 1 4.2 2.7c-.8.4-1.2 1-1.2 1.8M12 17v.1"/>',
  lines: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  person: '<circle cx="12" cy="8" r="4.2"/><path d="M4 21c.6-4.2 3.8-6.5 8-6.5s7.4 2.3 8 6.5"/>',
  back: '<path d="m14.5 5-7 7 7 7"/>',
  next: '<path d="m9.5 5 7 7-7 7"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  pencil: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3ZM14.5 7.5l3 3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  again: '<path d="M20 11a8 8 0 0 0-14.5-4M4 4v4h4M4 13a8 8 0 0 0 14.5 4M20 20v-4h-4"/>',
  mail: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="m4 7.5 8 6 8-6"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="4.5"/>',
  rewind: '<path d="m11 6-7 6 7 6ZM20 6l-7 6 7 6Z" fill="currentColor"/>',
  forward: '<path d="m13 6 7 6-7 6ZM4 6l7 6-7 6Z" fill="currentColor"/>',
  headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="2.5" y="14" width="5" height="7" rx="2" fill="currentColor"/><rect x="16.5" y="14" width="5" height="7" rx="2" fill="currentColor"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  cloud: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5a4 4 0 0 1-.5 8H7Z"/>',
};

export function icon(name, size = 28, width = 2.2) {
  const holder = document.createElement('span');
  holder.className = 'icon';
  holder.setAttribute('aria-hidden', 'true');
  holder.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return holder;
}

let statusTimer;
export function say(message) {
  const el = document.getElementById('status');
  el.textContent = message;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { el.textContent = ''; }, 7000);
}

// Opens a dialog. Resolves to what it was closed with, or '' if it was dismissed.
// build(close) returns what goes in it. A sheet rises from the bottom of the screen.
export function dialog(kind, build) {
  return new Promise((resolve) => {
    const box = h('dialog', { class: kind, 'aria-labelledby': 'dialog-title' });
    box.append(...[build((value = '') => box.close(value))].flat(Infinity).filter(Boolean));
    // A tap outside it dismisses it. A tap on its own edge has the same target, so look at where the tap was.
    box.addEventListener('click', (event) => {
      const edge = box.getBoundingClientRect();
      const outside = event.clientX < edge.left || event.clientX > edge.right || event.clientY < edge.top || event.clientY > edge.bottom;
      if (event.target === box && outside) box.close('');
    });
    box.addEventListener('close', () => { box.remove(); resolve(box.returnValue); });
    document.body.append(box);
    box.returnValue = '';
    box.showModal();
  });
}

// A question with two big buttons. Resolves to true when the action is chosen.
export async function ask(question, detail, action, cancel) {
  return await dialog('ask', (close) => [
    h('h2', { id: 'dialog-title' }, question),
    h('p', {}, detail),
    h('button', { class: 'button', onclick: () => close() }, cancel),
    h('button', { class: 'button outline', onclick: () => close('yes') }, action),
  ]) === 'yes';
}

// Asks for a few words. Resolves to them, or to null if the person changes their mind.
// other, if given, is { label, value }: another button, which resolves to that value.
export async function askText(question, label, value, action, other) {
  const input = h('input', { type: 'text', id: 'ask-text', maxlength: 200, autocomplete: 'off', value });
  const result = await dialog('ask', (close) => [
    h('form', {
      class: 'stack',
      onsubmit: (event) => { event.preventDefault(); if (input.value.trim()) close('save'); },
    },
    h('h2', { id: 'dialog-title' }, question),
    h('label', { for: 'ask-text' }, label), input,
    h('button', { class: 'button' }, action),
    other && h('button', { class: 'button outline', type: 'button', onclick: () => close('other') }, other.label),
    h('button', { class: 'button plain', type: 'button', onclick: () => close() }, 'Cancel')),
  ]);
  if (result === 'other') return other.value;
  return result === 'save' ? input.value.trim() : null;
}

// Something to read, with one button to close it.
export const tell = (title, ...content) => dialog('ask', (close) => [
  h('h2', { id: 'dialog-title' }, title), content,
  h('button', { class: 'button', onclick: () => close() }, 'Close'),
]);

const TABS = [['book', 'My book', 'chapters'], ['questions', 'Questions', 'question'], ['talk', 'Just talk', 'mic'], ['me', 'Me', 'person']];

// Replaces what is on the screen.
//   title: the page's name. tab: which of the four tabs it belongs to, if it shows them.
//   back: { href, label } for a screen that is reached from another. right: something small for the top right.
//   bar: buttons fixed to the bottom, in place of the tabs. sunny: a yellow screen.
export function show({ title, tab, back, right, bar, sunny }, ...content) {
  document.title = title === 'MyLifeStory' ? title : `${title} | MyLifeStory`;
  document.body.classList.toggle('sunny', Boolean(sunny));
  document.querySelector('meta[name="theme-color"]').content = sunny ? '#ffd866' : '#ffffff';
  document.getElementById('main').replaceChildren(...[
    (back || right) && h('div', { class: 'top' },
      back ? h('a', { class: 'back', href: back.href }, icon('back', 26, 2.6), back.label) : h('span'), right),
    content,
  ].flat(Infinity).filter(Boolean));
  document.getElementById('bottom').replaceChildren(...[
    bar,
    tab && h('nav', { class: 'tabs', 'aria-label': 'Main' }, TABS.map(([name, label, image]) => h('a', {
      href: `#/${name}`, 'aria-current': name === tab && 'page',
    }, h('i', {}, icon(image, 26)), label))),
  ].filter(Boolean));
  scrollTo(0, 0);
}
