// A written chapter: reading it, changing it, and answering suggestions for making it better. Claude writes
// it from what the person said, in supabase/functions/mls-chapter. Nothing changes unless the person says yes.
import { h, icon, say, dialog, show } from './dom.js';
import { cloud, wantsWords, setWantsWords, wantsBook, setWantsBook, fetchWritten, saveWritten, writeChapter, workIn, onlineUrl } from './cloud.js';
import { pieceDot } from './podcast.js';
import * as store from './store.js';

const LOOK_AGAIN = 4000;
const TOO_LONG = 8 * 60000; // Something that takes longer than this has stopped, and can be asked for again.

let written = null; // A Map from chapter id to what is written for it, once it has been fetched.
let owner;          // Whose they are.
let leaving = [];   // What to stop when the screen changes.
let drawing = 0;    // Goes up with each screen, so that one that was still being prepared isn't shown over it.
let justFinished;   // The chapter that was finished a moment ago, for My book.
const proposals = new Map(); // What the chapter would say, by suggestion, until the person chooses.
const aside = new Set();     // Suggestions to come back to, because their answer is still being written down.

function clean() {
  drawing += 1;
  leaving.forEach((stop) => stop());
  leaving = [];
  return drawing;
}
addEventListener('hashchange', clean);

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const isWorking = (row) => row?.status === 'working' && Date.now() - Date.parse(row.asked_at) < TOO_LONG;
const hasText = (row) => Boolean(row?.paras.some((para) => para.text));
const mine = () => (owner === cloud.user?.id ? written : null);
const offlineOr = (message) => (navigator.onLine ? message : 'You don’t seem to be connected to the internet. Please try again when you are.');

// Fetches what is written. Resolves to true if anything is different.
async function fetchAll() {
  const user = cloud.user?.id;
  if (!user) return false;
  const rows = await fetchWritten();
  if (cloud.user?.id !== user) return false;
  const before = mine() && JSON.stringify([...written]);
  written = new Map(rows.map((row) => [row.chapter_id, row]));
  owner = user;
  return JSON.stringify([...written]) !== before;
}

// Changes what is written, here and online. alter is given a copy to change. Resolves to true if it was saved.
async function change(id, alter) {
  const row = mine()?.get(id);
  if (!row) return false;
  const next = structuredClone({ paras: row.paras, ideas: row.ideas, heard: row.heard, finished: row.finished });
  alter(next);
  try {
    const version = await saveWritten(id, row.version, next);
    if (version === undefined) {
      await fetchAll();
      say('This chapter was changed somewhere else, so here is the latest. Please try that again.');
      return false;
    }
    written.set(id, { ...row, ...next, version });
    return true;
  } catch (error) {
    console.error(error);
    say(offlineOr('Sorry, that couldn’t be saved. Please try again.'));
    return false;
  }
}

/* On My book, and on a chapter's own page */

// Looks for something new to read, and calls draw if there is.
export async function watchWritten(draw) {
  const here = location.hash;
  try {
    if (await fetchAll() && location.hash === here) draw();
  } catch (error) { console.warn('Written chapters', error); }
}

const readable = (row) => row && !isWorking(row) && hasText(row);
export const isFinished = (id) => Boolean(readable(mine()?.get(id)) && mine().get(id).finished);

// What to put at the top of My book, if a chapter is ready to read: { title, detail, href, button }.
export function readyToRead(chapters) {
  const rows = chapters.map((chapter) => ({ chapter, row: mine()?.get(chapter.id) })).filter(({ row }) => readable(row));
  const done = rows.find(({ chapter, row }) => chapter.id === justFinished && row.finished);
  if (done) return { title: `${done.chapter.title} is finished`, detail: 'You can still change it whenever you like.', href: `#/read/${done.chapter.id}`, button: 'Read it again' };
  const next = rows.filter(({ row }) => !row.finished).sort((a, b) => Date.parse(b.row.asked_at) - Date.parse(a.row.asked_at))[0];
  return next && {
    title: `${next.chapter.title} is ready to read`, detail: 'We’ve written it from what you said. Have a read and see if it sounds like you.',
    href: `#/read/${next.chapter.id}`, button: 'Read my chapter',
  };
}

const isWritten = (item) => item.kind === 'audio' && item.words?.status === 'done' && item.words.text;

// For a chapter's own page. Only for someone who has asked for their recordings to be written down, or has a written chapter.
export function chapterRow(id, recordings) {
  const row = mine()?.get(id);
  if (!row && !(wantsWords() === 'yes' && recordings.some(isWritten))) return null;
  const state = isWorking(row) ? 'Being written…' : !hasText(row) ? 'From what you’ve said so far' : row.finished ? 'Finished' : 'Ready to read';
  return h('a', { class: 'row white', href: `#/read/${id}` }, icon('chapters', 28),
    h('span', { class: 'grow' }, h('b', {}, hasText(row) ? 'Read this chapter' : 'Write this chapter for my book'), h('span', { class: 'sub' }, state)), icon('next', 24, 2.6));
}

/* Asking first */

// Asks, the first time, whether Claude may be sent the person's words, and if they are going to speak, whether
// that may be written down. Resolves to true if so.
async function mayUse(what, speaking) {
  const book = wantsBook() !== 'yes';
  const words = speaking && wantsWords() !== 'yes';
  if (!book && !words) return true;
  const yes = await dialog('ask', (close) => [
    h('h2', { id: 'dialog-title' }, what === 'write' ? 'Shall we write this chapter?' : 'Shall we work your answer into your book?'),
    book && h('p', {}, `We’d send ${what === 'write' ? 'this chapter’s written words, titles and dates' : 'this chapter and your answers'} to a company called Anthropic. Its program, Claude, does the writing. Anthropic doesn’t train its programs on your words, and normally deletes them within 30 days.`),
    words && h('p', {}, 'We’d also send your recordings, including the ones you’ve already made, to a company called AssemblyAI, whose computers in Europe write down what you say. It doesn’t train its computers on them, and deletes its copies within two days.'),
    h('p', {}, 'You see everything before it goes in your book. You can stop at any time, under “Me”.'),
    h('button', { class: 'button', onclick: () => close('yes') }, 'Yes, go ahead'),
    h('button', { class: 'button outline', onclick: () => close() }, 'No, thank you'),
  ]) === 'yes';
  if (!yes) return false;
  try {
    if (book) await setWantsBook('yes');
    if (words) await setWantsWords('yes');
    return true;
  } catch (error) {
    say(error.message);
    return false;
  }
}

// For the Me tab. Resolves to true if the person stopped it.
export async function stopBook() {
  const sure = await dialog('ask', (close) => [
    h('h2', { id: 'dialog-title' }, 'Stop helping to write your book?'),
    h('p', {}, 'We won’t send any more of your words to Anthropic. The chapters already written will stay, and you can still change them yourself.'),
    h('button', { class: 'button', onclick: () => close() }, 'Keep it on'),
    h('button', { class: 'button outline', onclick: () => close('no') }, 'Stop'),
  ]) === 'no';
  if (!sure) return false;
  try { await setWantsBook('no'); return true; } catch (error) { say(error.message); return false; }
}

/* What the screens share */

const BOOK = { href: '#/book', label: 'My book' };
const signInFirst = () => show({ title: 'My chapter', back: BOOK }, h('h1', {}, 'My chapter'),
  h('p', { class: 'note' }, 'Your written chapters are kept online. Sign in to read them.'),
  h('a', { class: 'button', href: '#/account' }, 'Sign in or make an account'));

const busy = (title, detail) => h('div', { class: 'stack centre middle', role: 'status' },
  h('div', { class: 'wave busy', 'aria-hidden': 'true' }, [24, 44, 66, 38, 58, 30].map((tall) => h('span', { style: `height: ${tall}px` }))),
  h('h2', { class: 'centre' }, title), h('p', { class: 'centre' }, detail));

// Gets what a screen needs. Resolves to undefined if there is nothing to go on with, having shown why.
async function open(id, again) {
  const turn = clean();
  const [chapters, stories, media] = await Promise.all([store.allChapters(), store.allStories(), store.mediaByStory()]);
  if (turn !== drawing) return undefined;
  const chapter = chapters.find((item) => item.id === id);
  if (!chapter) { location.replace('#/book'); return undefined; }
  if (!cloud.user) { signInFirst(); return undefined; }
  if (!mine()) {
    show({ title: chapter.title, back: BOOK }, h('h1', {}, chapter.title), h('p', { class: 'note' }, 'One moment…'));
    try { await fetchAll(); } catch (error) {
      console.warn('Written chapters', error);
      if (turn === drawing) show({ title: chapter.title, back: BOOK }, h('h1', {}, chapter.title), h('p', { class: 'note' }, 'Your chapter couldn’t be fetched. Check that you’re connected to the internet.'),
        h('button', { class: 'button', onclick: again }, 'Try again'));
      return undefined;
    }
    if (turn !== drawing) return undefined;
  }
  const items = new Map([...media.values()].flat().map((item) => [item.id, item]));
  const recordings = stories.filter((story) => story.chapterId === id).flatMap((story) => media.get(story.id) ?? []).filter((item) => item.kind === 'audio');
  return { chapter, items, recordings, row: mine().get(id) };
}

const waitingFor = (idea, items) => {
  const item = idea.media && items.get(idea.media);
  return Boolean(item && !item.tooBig && !['done', 'failed'].includes(item.words?.status));
};
const openIdeas = (row) => row.ideas.filter((idea) => !idea.done);
// The next suggestion to show. One whose answer is still being written down comes back when it is ready.
const nextIdea = (row, items) => openIdeas(row).find((idea) => !(aside.has(idea.id) && waitingFor(idea, items)));

// Shows a photo that may only be online.
function picture(item, label) {
  const image = h('img', { alt: label });
  if (item.blob) {
    const url = URL.createObjectURL(item.blob);
    leaving.push(() => URL.revokeObjectURL(url));
    image.src = url;
  } else onlineUrl(item).then((url) => { image.src = url; }, (error) => console.warn('Photo', error));
  return image;
}

/* Reading */

const PROBLEMS = {
  nothing: 'There isn’t enough in this chapter to write it yet. Record a little more, then try again.',
  long: 'This is too much for one chapter. Move some of it to another chapter, then try again.',
  again: 'It couldn’t be written this time. Please try again.',
};

async function write(id, again) {
  if (again && !await dialog('ask', (close) => [
    h('h2', { id: 'dialog-title' }, 'Write it again?'),
    h('p', {}, 'It will use everything in the chapter now. Any changes you made to the words will be lost.'),
    h('button', { class: 'button', onclick: () => close() }, 'Leave it as it is'),
    h('button', { class: 'button outline', onclick: () => close('yes') }, 'Write it again'),
  ])) return;
  if (!await mayUse('write')) return;
  try {
    if (await writeChapter(id) === 'full') { say('That’s a lot of chapters for one month. Please try again in a few weeks.'); return; }
    await fetchAll();
  } catch (error) {
    console.error(error);
    say(offlineOr('Sorry, that didn’t work just now. Please try again later.'));
    return;
  }
  if (location.hash === `#/read/${id}`) readView(id);
}

export async function readView(id) {
  const all = await open(id, () => readView(id));
  if (!all) return;
  const { chapter, items, recordings, row } = all;
  const head = { title: chapter.title, back: BOOK };
  const heading = h('h1', {}, chapter.title);

  if (isWorking(row)) {
    show(head, heading, busy('Writing your chapter', 'It takes a few minutes. You can leave this screen, and it will be here when you come back.'));
    let stopped = false;
    let timer;
    const look = async () => {
      try { await fetchAll(); } catch (error) { console.warn('Written chapters', error); }
      if (stopped) return;
      if (isWorking(mine()?.get(id))) timer = setTimeout(look, LOOK_AGAIN);
      else readView(id);
    };
    timer = setTimeout(look, LOOK_AGAIN);
    leaving.push(() => { stopped = true; clearTimeout(timer); });
    return;
  }

  const problem = row && row.status !== 'done' && h('p', { class: 'note strong' }, PROBLEMS[row.problem] ?? PROBLEMS.again);
  if (!hasText(row)) {
    show(head, heading, problem,
      h('p', {}, 'We can write this chapter for your book from what you’ve said. It keeps to your own words, and tidies up the repeats.'),
      h('p', {}, 'Then you read it, and change anything that isn’t right.'),
      h('button', { class: 'button', onclick: () => write(id) }, 'Write my chapter'),
      h('a', { class: 'button plain', href: `#/chapter/${id}` }, 'Go to my recordings'));
    return;
  }

  // Drawing it again after a change keeps the person's place.
  const redraw = async () => { const place = scrollY; await readView(id); scrollTo(0, place); };
  const shown = row.paras.filter((para) => !para.out);
  const out = row.paras.filter((para) => para.out && para.text);
  const heard = new Set(row.heard);
  const added = wantsWords() === 'yes' ? recordings.filter((item) => isWritten(item) && !heard.has(item.id)).length : 0;
  const more = openIdeas(row).length > 0;
  const putBack = async (para) => {
    if (await change(id, (next) => { delete next.paras.find((one) => one.id === para.id).out; })) say('It’s back in your chapter.');
    redraw();
  };
  show({
    ...head,
    bar: h('div', { class: 'bar' }, h('a', { class: 'button', href: row.finished && !more ? '#/book' : more ? `#/idea/${id}` : `#/finish/${id}` },
      row.finished && !more ? 'Done' : more && !row.ideas.some((idea) => idea.done) ? 'I’ve read it' : more ? 'Carry on' : 'It’s good now')),
  }, heading, problem,
  h('p', { class: 'note' }, 'Tap anything that isn’t right.'),
  h('div', { class: 'book-text' }, shown.map((para) => {
    const item = para.photo && items.get(para.photo);
    if (para.photo) return item && h('button', { class: 'para', onclick: () => paraSheet(id, para, all, redraw) }, picture(item, `A photo in ${chapter.title}`));
    return h('button', { class: 'para', onclick: () => paraSheet(id, para, all, redraw) }, para.text);
  })),
  out.length > 0 && h('details', { class: 'left-out' }, h('summary', {}, `Left out (${out.length})`),
    out.map((para) => h('div', { class: 'note stack' }, h('p', {}, para.text), h('button', { class: 'button outline small', onclick: () => putBack(para) }, 'Put it back')))),
  added > 0 && h('div', { class: 'note stack' }, h('p', {}, `You’ve added ${count(added, 'recording', 'recordings')} since this was written.`),
    h('button', { class: 'button outline small', onclick: () => write(id, true) }, 'Write it again')));
}

// What can be done with one paragraph, or a photo.
async function paraSheet(id, para, { items }, redraw) {
  const edit = (work) => change(id, (next) => work(next.paras.find((one) => one.id === para.id)));
  const leaveOut = async () => {
    if (!await edit((one) => { one.out = true; })) { redraw(); return; }
    await redraw();
    const back = await dialog('sheet', (close) => [
      h('h2', { id: 'dialog-title' }, para.photo ? 'That photo is left out' : 'That bit is left out'),
      h('button', { class: 'button', onclick: () => close() }, 'OK'),
      h('button', { class: 'button outline', onclick: () => close('back') }, 'Put it back'),
    ]);
    if (back) { await edit((one) => { delete one.out; }); redraw(); }
  };
  if (para.photo) {
    if (await dialog('sheet', (close) => [
      h('h2', { id: 'dialog-title' }, 'What would you like to do?'),
      h('button', { class: 'button outline', onclick: () => close('out') }, 'Leave this photo out'),
      h('button', { class: 'button plain', onclick: () => close() }, 'It’s fine as it is'),
    ])) await leaveOut();
    return;
  }
  const said = (para.said ?? []).filter((bit) => bit.text);
  const choice = await dialog('sheet', (close) => [
    h('h2', { id: 'dialog-title' }, 'What would you like to do?'),
    h('button', { class: 'button', onclick: () => close('words') }, 'Change the words'),
    said.length > 0 && h('button', { class: 'button outline', onclick: () => close('said') }, 'See what I said'),
    h('button', { class: 'button outline', onclick: () => close('out') }, 'Leave this bit out'),
    h('button', { class: 'button plain', onclick: () => close() }, 'It’s fine as it is'),
  ]);
  if (choice === 'out') await leaveOut();
  if (choice === 'words') await changeWords(para.text);
  if (choice === 'said') {
    const own = await dialog('sheet', (close) => [
      h('h2', { id: 'dialog-title' }, 'What you said'),
      said.map((bit) => h('div', { class: 'note said' }, items.has(bit.media) && pieceDot(bit, items), h('p', { class: 'grow' }, bit.text))),
      h('button', { class: 'button', onclick: () => close() }, 'Go back'),
      h('button', { class: 'button outline', onclick: () => close('own') }, 'Use my own words'),
    ]);
    dispatchEvent(new Event('stopaudio'));
    if (own) { await edit((one) => { one.text = said.map((bit) => bit.text).join(' '); }); redraw(); }
  }

  // If it can't be saved, what was typed is kept and shown again.
  async function changeWords(text) {
    const box = h('textarea', { id: 'para-words', rows: 9, maxlength: 20000, 'aria-label': 'The words' });
    box.value = text;
    const save = await dialog('sheet', (close) => [
      h('h2', { id: 'dialog-title' }, 'Change the words'), box,
      h('button', { class: 'button', onclick: () => { if (box.value.trim()) close('save'); } }, 'Save it'),
      h('button', { class: 'button plain', onclick: () => close() }, 'Cancel'),
    ]);
    if (!save) return;
    if (await edit((one) => { one.text = box.value.trim(); })) redraw(); else await changeWords(box.value);
  }
}

/* Suggestions */

const marked = (text, fresh) => {
  const at = fresh ? text.indexOf(fresh) : -1;
  return at < 0 ? text : [text.slice(0, at), h('mark', {}, fresh), text.slice(at + fresh.length)];
};

// Puts the paragraphs in the order suggested. Any that were added since stay behind the one they follow.
export function reorder(paras, order) {
  const groups = new Map([['', []]]);
  let key = '';
  for (const para of paras) {
    if (order.includes(para.id)) { key = para.id; groups.set(key, []); }
    groups.get(key).push(para);
  }
  return ['', ...order].flatMap((one) => groups.get(one) ?? []);
}

// tools are the app's own ways to record and to choose a photo.
export async function ideaView(id, tools) {
  const again = () => ideaView(id, tools);
  const all = await open(id, again);
  if (!all) return;
  const { chapter, items, row } = all;
  if (!readable(row)) { location.replace(`#/read/${id}`); return; }
  const idea = nextIdea(row, items);
  if (!idea) { location.replace(`#/finish/${id}`); return; }

  const head = { title: chapter.title, back: { href: `#/read/${id}`, label: chapter.title } };
  const at = row.ideas.indexOf(idea) + 1;
  const steps = h('div', { class: 'steps', role: 'img', 'aria-label': `Idea ${at} of ${row.ideas.length}` }, row.ideas.map((one, i) => h('i', { class: i < at && 'on' })));
  const settle = async (how, more) => {
    if (await change(id, (next) => {
      more?.(next);
      next.ideas.find((one) => one.id === idea.id).done = how;
    })) { proposals.delete(idea.id); aside.delete(idea.id); }
    again();
  };
  const skip = (label) => h('button', { class: 'button plain', onclick: () => settle('skipped') }, label);
  const question = h('section', { class: 'hero' }, h('h2', {}, idea.question), idea.why && h('p', {}, idea.why));
  const intro = [steps, h('p', { class: 'sub strong' }, 'An idea to make it better')];

  const forgetSpoken = () => change(id, (next) => { delete next.ideas.find((one) => one.id === idea.id).media; });

  // Works an answer into the chapter, then shows how it would read. said is where the answer came from.
  const answer = async (text, said) => {
    if (!await mayUse('answer')) return;
    const now = clean();
    show(head, busy('Working it into your chapter', 'It takes a few seconds.'));
    let outcome;
    try {
      outcome = await workIn(id, idea.id, text);
    } catch (error) {
      console.error(error);
      if (now === drawing) showQuestion(text, offlineOr('Sorry, that didn’t work just now. Please try again.'));
      return;
    }
    if (outcome.result === 'ok') proposals.set(idea.id, { ...outcome.change, said, typed: said.media ? null : text });
    if (now !== drawing) return;
    if (outcome.result === 'ok') { again(); return; }
    if (outcome.result === 'full') { showQuestion(text, 'That’s a lot of answers for one month. Please try again in a few weeks.'); return; }
    if (said.media) await forgetSpoken();
    if (now === drawing) showQuestion(text, 'We couldn’t find anything there to add. You can answer again, or skip it.');
  };

  const proposal = proposals.get(idea.id);
  if (proposal && row.paras.some((para) => para.id === proposal.para)) {
    show(head, h('h1', {}, 'Here’s how it would read'),
      h('p', { class: 'book-text' }, marked(proposal.text, proposal.fresh)),
      h('button', { class: 'button', onclick: async () => {
        const { place, para, text, said, typed } = proposal;
        // A typed answer is kept with the chapter's memories, like a spoken one.
        if (typed) try { await store.addStory({ chapterId: id, title: idea.question, text: typed }); } catch (error) { say(store.saveProblem(error)); return; }
        proposal.typed = null; // Only once, if saving has to be tried again.
        await settle('used', (next) => {
          const i = next.paras.findIndex((one) => one.id === para);
          if (place === 'after') next.paras.splice(i + 1, 0, { id: crypto.randomUUID(), text, said: [said] });
          else next.paras[i] = { ...next.paras[i], text, said: [...(next.paras[i].said ?? []), said] };
        });
      } }, 'Yes, use this'),
      h('button', { class: 'button outline', onclick: () => settle('no') }, 'No, leave it as it was'));
    return;
  }

  // An answer that was spoken: wait for its words.
  const spoken = idea.media && items.get(idea.media);
  if (spoken && waitingFor(idea, items)) {
    const others = openIdeas(row).some((one) => one !== idea && !waitingFor(one, items));
    show(head, steps, busy('Writing down what you said', 'It takes a minute or two. You can leave this screen, and it will be here when you come back.'),
      others && h('button', { class: 'button', onclick: () => { aside.add(idea.id); again(); } }, 'Carry on with the next idea'),
      h('a', { class: 'button outline', href: '#/book' }, 'Stop for now'),
      skip('Skip this one'));
    addEventListener('wordschange', again);
    leaving.push(() => removeEventListener('wordschange', again));
    return;
  }
  if (spoken) {
    const text = isWritten(spoken) && spoken.words.text.trim();
    if (text) {
      const go = () => answer(text, { media: spoken.id, start: 0, end: spoken.seconds ?? 0, text });
      if (wantsBook() === 'yes') { await go(); return; }
      show(head, steps, question, h('p', { class: 'note' }, `“${text}”`),
        h('button', { class: 'button', onclick: go }, 'Show me how it would read'),
        h('button', { class: 'button outline', onclick: async () => { await forgetSpoken(); again(); } }, 'Say it again'),
        skip('Skip this one'));
      return;
    }
    showQuestion('', 'We couldn’t make out what you said. You can say it again, or type it.');
    return;
  }
  showQuestion('');

  function showQuestion(typed, trouble) {
    if (trouble) say(trouble);
    if (idea.kind === 'order') {
      show(head, intro, question,
        h('button', { class: 'button', onclick: () => settle('used', (next) => { next.paras = reorder(next.paras, idea.order); }) }, 'Yes, do that'),
        skip('No, leave it as it is'));
      return;
    }
    if (idea.kind === 'photo') {
      show(head, intro, question,
        tools.photosButton('button', [icon('photo', 26), 'Choose a photo'], () => store.addStory({ chapterId: id, title: 'Photo for my book' }), async (story) => {
          const photos = (await store.mediaFor(story.id)).filter((item) => item.kind === 'photo');
          if (!photos.length) { say('Please choose a photo. A video can’t go in a book.'); return; }
          await settle('used', (next) => {
            const i = next.paras.findIndex((para) => para.id === idea.para);
            next.paras.splice(i + 1, 0, ...photos.map((item) => ({ id: crypto.randomUUID(), photo: item.id })));
          });
        }),
        skip('Skip this one'));
      return;
    }
    const fromTyping = (text) => answer(text, { media: null, start: 0, end: 0, text });
    if (idea.kind === 'choose') {
      show(head, intro, question, idea.choices.map((choice) => h('button', { class: 'button', onclick: () => fromTyping(choice) }, choice)), skip('I’m not sure'));
      return;
    }
    const box = h('textarea', { id: 'answer', rows: 4, maxlength: 20000 });
    box.value = typed;
    const typing = h('div', { class: 'stack', hidden: !typed }, h('label', { for: 'answer' }, 'Type your answer'), box,
      h('button', { class: 'button', onclick: () => (box.value.trim() ? fromTyping(box.value.trim()) : box.focus()) }, 'That’s my answer'));
    const type = h('button', { class: 'button outline', hidden: Boolean(typed), onclick: () => { typing.hidden = false; type.hidden = true; box.focus(); } }, icon('pencil', 24), 'Type it instead');
    show(head, intro, question,
      h('button', { class: 'button tomato big', onclick: async () => {
        if (!await mayUse('answer', true)) return;
        const result = await tools.recordInto(idea.question, () => store.addStory({ chapterId: id, title: idea.question }));
        if (!result) return;
        if (result.silent) { say('We couldn’t hear anything. Check your microphone, then try again.'); return; }
        await change(id, (next) => {
          next.ideas.find((one) => one.id === idea.id).media = result.item.id;
          next.heard.push(result.item.id);
        });
        if (location.hash === `#/idea/${id}`) again();
      } }, icon('mic', 30), 'Say my answer'),
      type, typing, skip('Skip this one'));
  }
}

/* Finishing */

export async function finishView(id) {
  const all = await open(id, () => finishView(id));
  if (!all) return;
  const { chapter, items, row } = all;
  if (!readable(row)) { location.replace(`#/read/${id}`); return; }
  const waiting = openIdeas(row).filter((idea) => waitingFor(idea, items));
  const ready = openIdeas(row).length - waiting.length;
  const skipped = row.ideas.filter((idea) => idea.done === 'skipped');
  show({ title: chapter.title, back: { href: `#/read/${id}`, label: chapter.title } },
    h('h1', {}, `Is ${chapter.title} finished?`),
    h('p', {}, 'You can read it once more, with everything you added. You can always change it later.'),
    waiting.length > 0 && h('p', { class: 'note' }, 'We’re still writing down one of your answers. It will be here when you come back.'),
    ready > 0 && h('a', { class: 'button', href: `#/idea/${id}` }, 'Carry on'),
    h('button', { class: `button ${ready ? 'outline' : ''}`, onclick: async () => {
      if (!await change(id, (next) => { next.finished = true; })) return;
      justFinished = id;
      location.hash = '#/book';
    } }, 'Yes, it’s finished'),
    h('a', { class: 'button outline', href: `#/read/${id}` }, 'Read it once more'),
    skipped.length > 0 && h('button', { class: 'button plain', onclick: async () => {
      if (await change(id, (next) => { for (const idea of next.ideas) if (idea.done === 'skipped') delete idea.done; })) location.hash = `#/idea/${id}`;
    } }, `See the ${count(skipped.length, 'idea', 'ideas')} I skipped`));
}
