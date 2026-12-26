// h('button', { class: 'x', onclick: fn }, 'text') builds an element. Text is never treated as HTML.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((child) => child != null && child !== false));
  return el;
}

const ICONS = {
  mic: '<rect x="8.5" y="2" width="7" height="12" rx="3.5" fill="currentColor"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/>',
  play: '<path d="M7 4v16l13-8Z" fill="currentColor"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/>',
  photo: '<rect x="2" y="5" width="20" height="15" rx="3"/><circle cx="8" cy="10.5" r="1.8"/><path d="m4 18 6-5 3.5 3 3-2.5L21 18"/>',
  iosShare: '<path d="M12 15V2.5M7.5 6.5 12 2.5l4.5 4M8 10H5v12h14V10h-3"/>',
  addSquare: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>',
  dotsAcross: '<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="19" cy="12" r="2.2"/></g>',
  dotsDown: '<g fill="currentColor" stroke="none"><circle cx="12" cy="5" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="12" cy="19" r="2.2"/></g>',
  chapters: '<path d="M12 6c-3-2.5-6.5-2.5-9.5-1.5V19c3-1 6.5-1 9.5 1.5 3-2.5 6.5-2.5 9.5-1.5V4.5C18.5 3.5 15 3.5 12 6v14"/>',
  question: '<circle cx="12" cy="12" r="9.5"/><path d="M9 9.5a3 3 0 1 1 4.2 2.7c-.8.4-1.2 1-1.2 1.8M12 17v.1"/>',
  lines: '<path d="M4 6h16M4 12h16M4 18h16"/>',
};

export function icon(name, size = 28) {
  const holder = document.createElement('span');
  holder.className = 'icon';
  holder.setAttribute('aria-hidden', 'true');
  holder.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return holder;
}

let statusTimer;
export function say(message) {
  const el = document.getElementById('status');
  el.textContent = message;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { el.textContent = ''; }, 7000);
}

// Shows a dialog with a question and big buttons. Resolves to true when the action is chosen.
export function ask(question, detail, action, cancel) {
  return new Promise((resolve) => {
    const dialog = h('dialog', { class: 'ask', 'aria-labelledby': 'ask-title' },
      h('h2', { id: 'ask-title' }, question),
      h('p', {}, detail),
      h('button', { class: 'button', onclick: () => dialog.close() }, cancel),
      h('button', { class: 'button outline', onclick: () => dialog.close('yes') }, action));
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue === 'yes');
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

// Replaces what is on the page. nav is the part of the menu to mark as current.
export function show(nav, title, ...content) {
  document.title = title === 'MyLifeStory' ? title : `${title} | MyLifeStory`;
  for (const link of document.querySelectorAll('[data-nav]')) {
    if (link.dataset.nav === nav) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  document.getElementById('main').replaceChildren(...content.flat().filter(Boolean));
  scrollTo(0, 0);
}
