// Stories, recordings, photos and videos, saved in this browser with IndexedDB.
// This is the only file that knows where things are kept, so online storage can be added here.
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('mylifestory', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('stories', { keyPath: 'id' });
      request.result.createObjectStore('media', { keyPath: 'id' }).createIndex('storyId', 'storyId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opening = undefined; reject(request.error); };
  });
  return opening;
}

// Runs work(transaction) and resolves once everything is safely written.
async function run(mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['stories', 'media'], mode);
    const request = work(tx);
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = () => reject(tx.error);
  });
}

export const allStories = () => run('readonly', (tx) => tx.objectStore('stories').getAll());
export const getStory = (id) => run('readonly', (tx) => tx.objectStore('stories').get(id));
export const mediaFor = async (storyId) => {
  const items = await run('readonly', (tx) => tx.objectStore('media').index('storyId').getAll(storyId));
  return items.sort((a, b) => a.createdAt - b.createdAt);
};

export async function storyFor(question) {
  return (await allStories()).find((story) => story.questionId === question.id)
    || newStory({ questionId: question.id, chapter: question.chapter, title: question.text });
}

export async function newStory(fields) {
  const now = Date.now();
  const story = { id: crypto.randomUUID(), questionId: null, text: '', createdAt: now, updatedAt: now, ...fields };
  await run('readwrite', (tx) => tx.objectStore('stories').put(story));
  // Ask the browser not to clear stories when the phone runs low on space.
  navigator.storage?.persist?.().catch(() => {});
  return story;
}

export function saveStory(story) {
  story.updatedAt = Date.now();
  return run('readwrite', (tx) => tx.objectStore('stories').put(story));
}

export async function addMedia(storyId, { kind, blob, name = '', seconds = null }) {
  const item = { id: crypto.randomUUID(), storyId, kind, blob, name, seconds, createdAt: Date.now() };
  await run('readwrite', (tx) => tx.objectStore('media').put(item));
  navigator.storage?.persist?.().catch(() => {});
  return item;
}

export const deleteMedia = (id) => run('readwrite', (tx) => tx.objectStore('media').delete(id));

export async function deleteStory(id) {
  const media = await mediaFor(id);
  await run('readwrite', (tx) => {
    for (const item of media) tx.objectStore('media').delete(item.id);
    tx.objectStore('stories').delete(id);
  });
}

export function saveProblem(error) {
  return error?.name === 'QuotaExceededError'
    ? 'There isn’t enough room on this device to save that. Free up some space, then try again.'
    : 'Sorry, that couldn’t be saved. Please try again.';
}
