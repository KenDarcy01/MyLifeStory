// Chapters, stories, recordings, photos and videos, saved in this browser with IndexedDB.
// Everything is saved here first, so the app works without a connection. cloud.js copies it online.
//
// updatedAt is when a record last changed, and syncedAt is the updatedAt that is saved online.
// Deleted records are emptied and kept until the deletion has been sent online too.
import { THEMES } from './questions.js';

const STORES = ['chapters', 'stories', 'media'];
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('mylifestory', 2);
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      if (oldVersion < 1) {
        db.createObjectStore('stories', { keyPath: 'id' });
        db.createObjectStore('media', { keyPath: 'id' }).createIndex('storyId', 'storyId');
      }
      db.createObjectStore('chapters', { keyPath: 'id' });
      if (oldVersion === 1) upgradeFrom1(request.transaction);
    };
    request.onsuccess = () => {
      // Let a newer version of the app, open in another tab, upgrade the database.
      request.result.onversionchange = () => { request.result.close(); opening = undefined; };
      resolve(request.result);
    };
    request.onerror = () => { opening = undefined; reject(request.error); };
  });
  return opening;
}

// Version 1 kept a chapter name in each story, and had no updatedAt on media.
function upgradeFrom1(tx) {
  tx.objectStore('stories').getAll().onsuccess = ({ target }) => {
    const chapters = new Map();
    for (const { chapter, ...story } of target.result) {
      const position = THEMES.indexOf(chapter);
      if (position >= 0 && !chapters.has(chapter)) {
        chapters.set(chapter, {
          id: crypto.randomUUID(), title: chapter, theme: chapter, position, createdAt: story.createdAt, updatedAt: story.createdAt,
        });
        tx.objectStore('chapters').put(chapters.get(chapter));
      }
      tx.objectStore('stories').put({ ...story, chapterId: chapters.get(chapter)?.id ?? null });
    }
  };
  tx.objectStore('media').getAll().onsuccess = ({ target }) => {
    for (const item of target.result) tx.objectStore('media').put({ ...item, updatedAt: item.createdAt });
  };
}

// Runs work(transaction) and resolves with its result once everything is safely written.
async function run(mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES, mode);
    const request = work(tx);
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = () => reject(tx.error);
  });
}

// For changes the person makes: tells cloud.js there is something new to save.
async function change(work) {
  await run('readwrite', work);
  // Ask the browser not to clear stories when the device runs low on space.
  navigator.storage?.persist?.().catch(() => {});
  dispatchEvent(new Event('storechange'));
}

const getAll = async (name) => (await run('readonly', (tx) => tx.objectStore(name).getAll())).filter((item) => !item.deleted);
const later = (record) => Math.max(Date.now(), record.updatedAt + 1);

function patch(tx, name, id, fields) {
  const store = tx.objectStore(name);
  store.get(id).onsuccess = ({ target }) => {
    const record = target.result;
    if (record && !record.deleted) store.put({ ...record, ...fields, updatedAt: later(record) });
  };
}

const tombstone = (record, kept = {}) => ({
  id: record.id, ...kept, deleted: true, createdAt: record.createdAt, updatedAt: later(record), syncedAt: record.syncedAt,
});

function newRecord(fields) {
  const now = Date.now();
  return { id: crypto.randomUUID(), createdAt: now, updatedAt: now, ...fields };
}

/* Chapters */

export const allChapters = async () => (await getAll('chapters')).sort((a, b) => a.position - b.position || a.createdAt - b.createdAt);

export async function addChapter({ title, theme = null }) {
  const chapters = await allChapters();
  // A suggested chapter goes before the first one that would come after it in a book. Others go last.
  const order = THEMES.indexOf(theme);
  let index = order < 0 ? -1 : chapters.findIndex((chapter) => THEMES.indexOf(chapter.theme) > order);
  if (index < 0) index = chapters.length;
  const before = chapters[index - 1]?.position;
  const after = chapters[index]?.position;
  const position = before == null ? (after ?? 1) - 1 : after == null ? before + 1 : (before + after) / 2;
  const chapter = newRecord({ title, theme, position });
  await change((tx) => tx.objectStore('chapters').put(chapter));
  return chapter;
}

export async function chapterForTheme(theme) {
  return (await allChapters()).find((chapter) => chapter.theme === theme) || addChapter({ title: theme, theme });
}

export const updateChapter = (id, fields) => change((tx) => patch(tx, 'chapters', id, fields));

// Moves a chapter one place up (-1) or down (1).
export async function moveChapter(id, by) {
  const chapters = await allChapters();
  const from = chapters.findIndex((chapter) => chapter.id === id);
  if (from < 0 || !chapters[from + by]) return;
  chapters.splice(from + by, 0, ...chapters.splice(from, 1));
  await change((tx) => {
    chapters.forEach((chapter, position) => {
      if (chapter.position !== position) patch(tx, 'chapters', chapter.id, { position });
    });
  });
}

// The chapter's stories are kept, without a chapter.
export async function deleteChapter(id) {
  const stories = (await allStories()).filter((story) => story.chapterId === id);
  await change((tx) => {
    for (const story of stories) patch(tx, 'stories', story.id, { chapterId: null });
    const store = tx.objectStore('chapters');
    store.get(id).onsuccess = ({ target }) => { if (target.result) store.put(tombstone(target.result)); };
  });
}

/* Stories */

export const allStories = async () => (await getAll('stories')).sort((a, b) => a.createdAt - b.createdAt);

export async function getStory(id) {
  const story = await run('readonly', (tx) => tx.objectStore('stories').get(id));
  return story?.deleted ? undefined : story;
}

export async function addStory(fields) {
  const story = newRecord({ questionId: null, chapterId: null, text: '', ...fields });
  await change((tx) => tx.objectStore('stories').put(story));
  return story;
}

export const updateStory = (id, fields) => change((tx) => patch(tx, 'stories', id, fields));

export async function deleteStory(id) {
  await change((tx) => {
    const media = tx.objectStore('media');
    media.index('storyId').getAll(id).onsuccess = ({ target }) => {
      for (const item of target.result) if (!item.deleted) media.put(tombstone(item, { storyId: id, kind: item.kind }));
    };
    const stories = tx.objectStore('stories');
    stories.get(id).onsuccess = ({ target }) => { if (target.result) stories.put(tombstone(target.result)); };
  });
}

/* Recordings, photos and videos */

export async function mediaFor(storyId) {
  const items = await run('readonly', (tx) => tx.objectStore('media').index('storyId').getAll(storyId));
  return items.filter((item) => !item.deleted).sort((a, b) => a.createdAt - b.createdAt);
}

// Everything in every story, as a Map from story id to its items, oldest first.
export async function mediaByStory() {
  const items = (await getAll('media')).sort((a, b) => a.createdAt - b.createdAt);
  const stories = new Map();
  for (const item of items) {
    if (stories.has(item.storyId)) stories.get(item.storyId).push(item);
    else stories.set(item.storyId, [item]);
  }
  return stories;
}

export async function addMedia(storyId, { kind, blob, name = '', seconds = null }) {
  const item = newRecord({ storyId, kind, blob, name: name.slice(0, 300), seconds });
  await change((tx) => tx.objectStore('media').put(item));
  return item;
}

export const deleteMedia = (id) => change((tx) => {
  const store = tx.objectStore('media');
  store.get(id).onsuccess = ({ target }) => {
    const item = target.result;
    if (item) store.put(tombstone(item, { storyId: item.storyId, kind: item.kind }));
  };
});

/* Used by cloud.js */

// Everything that isn't saved online yet, as { chapters, stories, media }.
export async function unsaved() {
  const result = {};
  for (const name of STORES) {
    const records = await run('readonly', (tx) => tx.objectStore(name).getAll());
    result[name] = records.filter((record) => record.syncedAt !== record.updatedAt && !record.tooBig)
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  return result;
}

// Records that these versions are saved online. A record changed since then stays unsaved.
export const markSaved = (name, records) => run('readwrite', (tx) => {
  const store = tx.objectStore(name);
  for (const { id, updatedAt } of records) {
    store.get(id).onsuccess = ({ target }) => {
      const record = target.result;
      if (!record) return;
      if (record.deleted && record.updatedAt === updatedAt) store.delete(id);
      else store.put({ ...record, syncedAt: updatedAt });
    };
  }
});

export const markTooBig = (id) => run('readwrite', (tx) => {
  const store = tx.objectStore('media');
  store.get(id).onsuccess = ({ target }) => { if (target.result && !target.result.deleted) store.put({ ...target.result, tooBig: true }); };
});

// Recordings that are saved online but whose words haven't been written out yet.
export const unwritten = async () => (await getAll('media')).filter((item) => item.kind === 'audio' && item.syncedAt
  && !['done', 'failed'].includes(item.words?.status));

// Keeps the words of recordings, given as [{ id, status, text }]. They are made online, so they aren't a
// change to send there. Resolves to true if anything is new.
export async function keepWords(list) {
  let changed = false;
  await run('readwrite', (tx) => {
    const media = tx.objectStore('media');
    for (const { id, status, text } of list) {
      media.get(id).onsuccess = ({ target }) => {
        const item = target.result;
        if (!item || item.deleted || (item.words?.status === status && item.words.text === text)) return;
        changed = true;
        media.put({ ...item, words: { status, text } });
      };
    }
  });
  return changed;
}

export const anyTooBig = async () => (await getAll('media')).some((item) => item.tooBig);

// Takes in what is saved online, unless this device has something newer. Resolves to true if anything changed.
export async function merge(name, records) {
  let changed = false;
  await run('readwrite', (tx) => {
    const store = tx.objectStore(name);
    for (const remote of records) {
      store.get(remote.id).onsuccess = ({ target }) => {
        const local = target.result;
        if (local ? local.updatedAt >= remote.updatedAt : remote.deleted) return;
        changed = true;
        if (remote.deleted) store.delete(remote.id);
        else store.put({ ...local, ...remote, syncedAt: remote.updatedAt });
      };
    }
  });
  return changed;
}

export const clearAll = () => run('readwrite', (tx) => { for (const name of STORES) tx.objectStore(name).clear(); });

export function saveProblem(error) {
  return error?.name === 'QuotaExceededError'
    ? 'There isn’t enough room on this device to save that. Free up some space, then try again.'
    : 'Sorry, that couldn’t be saved. Please try again.';
}
