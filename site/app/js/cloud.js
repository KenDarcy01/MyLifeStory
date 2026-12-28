// Sign-in, and copying stories to and from Supabase. The tables are in supabase/mls_001_books.sql.
import { ask } from './dom.js';
import * as store from './store.js';

const PROJECT = 'fpgrghfzlpfxoshlamjo';
// This key is meant to be public. The database's own rules keep each person's stories private.
const KEY = 'sb_publishable_NPOaC0P4Yx5KfJ2f7NHKtQ_oK317wRY';
const BUCKET = 'mls-media';
const OWNER = 'mls-owner'; // Whose stories are on this device.
const NAME = 'mls-name'; // Their first name, for the title of the book.
const SIX_MB = 6 * 1024 * 1024;
const APP_URL = `${location.origin}/app/`;

// Links in emails come back with their purpose after the #, which supabase-js then removes.
const arrival = new URLSearchParams(location.hash.slice(1));
export const arrivedFrom = arrival.get('error_code') ? 'expired' : arrival.get('type');

const client = window.supabase.createClient(`https://${PROJECT}.supabase.co`, KEY);

// status: 'off' (signed out), 'saving', 'saved', 'waiting' (no connection) or 'problem'.
export const cloud = { user: null, status: 'off', left: 0 };

function tell(changes) {
  Object.assign(cloud, changes);
  dispatchEvent(new Event('cloudchange'));
}

/* Sign-in */

const PROBLEMS = {
  invalid_credentials: 'That email address and password don’t match. Check them and try again.',
  email_not_confirmed: 'Your email address isn’t confirmed yet. Tap the link in the email we sent you, then try again.',
  user_already_exists: 'That email address already has an account. Sign in instead.',
  weak_password: 'Please choose a longer password.',
  same_password: 'That is already your password. Please choose a different one.',
  email_address_invalid: 'That email address doesn’t look right. Please check it.',
  validation_failed: 'That email address doesn’t look right. Please check it.',
  over_email_send_rate_limit: 'We’ve sent a lot of emails in a short time. Please wait an hour, then try again.',
  over_request_rate_limit: 'That was a lot of tries. Please wait a few minutes, then try again.',
};

// Throws an Error whose message can be shown to the person.
async function auth(request) {
  const { data, error } = await request;
  if (!error) return data;
  console.error(error);
  const offline = error.name === 'AuthRetryableFetchError' && !error.status;
  throw Object.assign(new Error(offline
    ? 'You don’t seem to be connected to the internet. Please try again when you are.'
    : PROBLEMS[error.code] || 'Sorry, that didn’t work. Please try again in a little while.'), { code: error.code });
}

// True when a sign-in has run out, rather than the person signing out.
export const wasSignedIn = () => !cloud.user && Boolean(localStorage.getItem(OWNER));
// True when someone has signed in on this device before. Known straight away, before Supabase answers.
export const knownAccount = () => Boolean(localStorage.getItem(OWNER));

// The first name is kept with the account as "mls_name". Other apps that share these accounts use "name".
export const firstName = () => localStorage.getItem(NAME) || '';
export async function setName(name) {
  localStorage.setItem(NAME, name);
  dispatchEvent(new Event('cloudchange'));
  if (cloud.user) await auth(client.auth.updateUser({ data: { mls_name: name } }));
}

// Whether the person wants their recordings written down: 'yes', 'no', or undefined if they haven't said.
// It is kept with the account as "mls_words", and the function that sends recordings away checks it there.
export const wantsWords = () => cloud.user?.user_metadata?.mls_words;
export async function setWantsWords(answer) {
  const { user } = await auth(client.auth.updateUser({ data: { mls_words: answer } }));
  tell({ user });
}

// One round of supabase/functions/mls-transcribe. Resolves to { working, left, full, trouble }.
export async function writeOut(again) {
  const { data, error } = await client.functions.invoke('mls-transcribe', { body: { again } });
  if (error) throw error;
  return data;
}

// The words of these recordings, as far as they are ready.
export async function fetchWords(ids) {
  const words = [];
  for (let i = 0; i < ids.length; i += 100) {
    const rows = await check(client.from('mls_transcripts').select('media_id, status, body').in('media_id', ids.slice(i, i + 100)));
    words.push(...rows.map((row) => ({ id: row.media_id, status: row.status, text: row.body })));
  }
  return words;
}

// Whether the person wants their written words put together as podcast episodes: 'yes', 'no' or undefined.
// The function that makes them checks it too.
export const wantsEpisodes = () => cloud.user?.user_metadata?.mls_episodes;
export async function setWantsEpisodes(answer) {
  const { user } = await auth(client.auth.updateUser({ data: { mls_episodes: answer } }));
  tell({ user });
}

// Asks supabase/functions/mls-episode to put a chapter together. Resolves to 'ok', 'busy' or 'full'.
export async function makeEpisode(chapter) {
  const { data, error } = await client.functions.invoke('mls-episode', { body: { chapter } });
  if (error) throw error;
  return data.result;
}

// All of the person's episodes.
export const fetchEpisodes = () => check(client.from('mls_episodes').select('chapter_id, status, problem, parts, pieces, heard, asked_at'));

// Saves the order of an episode, and what is left out of it.
export async function savePieces(chapter, pieces) {
  const rows = await check(client.from('mls_episodes').update({ pieces }).eq('chapter_id', chapter).select('chapter_id'));
  if (!rows.length) throw new Error('No such episode');
}

// Whether the person wants help with writing their book: 'yes', 'no' or undefined. The function checks it too.
export const wantsBook = () => cloud.user?.user_metadata?.mls_book;
export async function setWantsBook(answer) {
  const { user } = await auth(client.auth.updateUser({ data: { mls_book: answer } }));
  tell({ user });
}

async function askChapter(body) {
  const { data, error } = await client.functions.invoke('mls-chapter', { body });
  if (error) throw error;
  return data;
}
// Asks supabase/functions/mls-chapter to write a chapter. Resolves to 'ok', 'busy' or 'full'.
export const writeChapter = async (chapter) => (await askChapter({ action: 'write', chapter })).result;
// Asks how a chapter would read with an answer worked in. Resolves to { result, change }. Nothing is saved.
export const workIn = (chapter, idea, answer) => askChapter({ action: 'answer', chapter, idea, answer });

// All of the person's written chapters.
export const fetchWritten = () => check(client.from('mls_written').select('chapter_id, status, problem, paras, ideas, heard, finished, version, asked_at').order('chapter_id'));

// Saves changes to a written chapter. Resolves to its new version, or to undefined if it has been changed
// somewhere else since this version.
export async function saveWritten(chapter, version, changes) {
  const rows = await check(client.from('mls_written').update(changes).eq('chapter_id', chapter).eq('version', version).select('version'));
  return rows[0]?.version;
}

export const signIn = (email, password) => auth(client.auth.signInWithPassword({ email, password }));

// Resolves to true if the person is signed in, or false if they must first tap the link in an email.
export async function signUp(email, password, name) {
  if (name) localStorage.setItem(NAME, name);
  const data = await auth(client.auth.signUp({
    email, password, options: { emailRedirectTo: APP_URL, data: name ? { mls_name: name } : {} },
  }));
  // Supabase doesn't report an address that is already in use. It returns a user without identities.
  if (data.user && !data.session && !data.user.identities?.length) {
    throw Object.assign(new Error(PROBLEMS.user_already_exists), { code: 'user_already_exists' });
  }
  return Boolean(data.session);
}

export const sendAgain = (email) => auth(client.auth.resend({ type: 'signup', email, options: { emailRedirectTo: APP_URL } }));
export const sendReset = (email) => auth(client.auth.resetPasswordForEmail(email, { redirectTo: APP_URL }));
export const setPassword = (password) => auth(client.auth.updateUser({ password }));

// Signs out of this device only, and takes the stories off it. Resolves to false if the person changes their mind.
export async function signOut() {
  const { chapters, stories, media } = await store.unsaved();
  const onlyHere = chapters.length + stories.length + media.length > 0 || await store.anyTooBig();
  const sure = await ask('Sign out?', onlyHere
    ? 'Some things on this device aren’t saved online yet. If you sign out now, they’ll be lost.'
    : 'Your stories will be taken off this device. They stay safe online, and come back when you sign in.',
  onlyHere ? 'Sign out and lose them' : 'Sign out', 'Stay signed in');
  if (!sure) return false;
  await client.auth.signOut({ scope: 'local' });
  tell({ user: null, status: 'off', left: 0 });
  await store.clearAll();
  localStorage.removeItem(OWNER);
  localStorage.removeItem(NAME);
  return true;
}

let deciding = null;
function signedIn(user) {
  if (cloud.user?.id === user.id) { cloud.user = user; return undefined; }
  deciding ??= startAccount(user).finally(() => { deciding = null; });
  return deciding;
}

async function startAccount(user) {
  const owner = localStorage.getItem(OWNER);
  if (owner && owner !== user.id) {
    const sure = await ask('Use a different account?', 'This device has stories from another account. They’ll be taken off this device. Anything that wasn’t saved online will be lost.',
      'Take them off', 'Don’t sign in');
    if (!sure) { await client.auth.signOut({ scope: 'local' }); return; }
    await store.clearAll();
    localStorage.removeItem(NAME);
  }
  localStorage.setItem(OWNER, user.id);
  const name = user.user_metadata?.mls_name;
  if (name) localStorage.setItem(NAME, name);
  // A name given before the account existed is kept with it from now on.
  else if (firstName()) client.auth.updateUser({ data: { mls_name: firstName() } }).catch(console.error);
  tell({ user, status: 'saving' });
  sync();
}

/* Copying */

let syncing = null;
let again = false;
let timer;

export function syncSoon(wait = 2000) {
  clearTimeout(timer);
  timer = setTimeout(sync, wait);
}

// Sends what is new on this device, then fetches what is new online. Runs once at a time.
export function sync() {
  clearTimeout(timer);
  if (!cloud.user) return Promise.resolve();
  if (syncing) { again = true; return syncing; }
  syncing = (async () => {
    do {
      again = false;
      // Another tab may already be doing it.
      await (navigator.locks
        ? navigator.locks.request('mls-sync', { ifAvailable: true }, (lock) => (lock ? syncOnce() : syncSoon(10000)))
        : syncOnce());
    } while (again && cloud.user);
  })().catch(console.error).finally(() => { syncing = null; });
  return syncing;
}

const TABLES = {
  chapters: { title: 'title', theme: 'theme', position: 'position' },
  stories: { chapterId: 'chapter_id', questionId: 'question_id', title: 'title', text: 'body' },
  media: { storyId: 'story_id', kind: 'kind', name: 'name', seconds: 'seconds' },
};
const COMMON = { id: 'id', createdAt: 'created_at', updatedAt: 'updated_at' };

function toRow(name, record) {
  const row = { deleted: Boolean(record.deleted) };
  for (const [field, column] of Object.entries({ ...COMMON, ...TABLES[name] })) {
    // An emptied, deleted record falls back to the column's own empty value.
    if (record[field] !== undefined) row[column] = record[field];
    else if (column === 'title' || column === 'body' || column === 'name') row[column] = '';
    else if (column === 'position') row[column] = 0;
    else row[column] = null;
  }
  return row;
}

function fromRow(name, row) {
  const record = { deleted: row.deleted };
  for (const [field, column] of Object.entries({ ...COMMON, ...TABLES[name] })) record[field] = row[column];
  return record;
}

async function check(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

async function send(name, records) {
  for (let i = 0; i < records.length; i += 100) {
    const some = records.slice(i, i + 100);
    await check(client.from(`mls_${name}`).upsert(some.map((record) => toRow(name, record))));
    await store.markSaved(name, some);
  }
}

async function fetchAll(name) {
  const rows = [];
  for (;;) {
    const page = await check(client.from(`mls_${name}`).select('*').order('id').range(rows.length, rows.length + 499));
    rows.push(...page);
    if (page.length < 500) return rows.map((row) => fromRow(name, row));
  }
}

async function syncOnce() {
  const uid = cloud.user?.id;
  const stillHere = () => { if (cloud.user?.id !== uid) throw new Error('Signed out'); };
  const count = async () => Object.values(await store.unsaved()).reduce((total, list) => total + list.length, 0);
  if (!uid) return;
  if (!navigator.onLine) { tell({ status: 'waiting', left: await count() }); return; }
  tell({ status: 'saving', left: await count() });

  let failure;
  try {
    const { chapters, stories, media } = await store.unsaved();
    await send('chapters', chapters);
    await send('stories', stories);
    for (const item of media) {
      stillHere();
      try {
        if (item.deleted) await check(client.storage.from(BUCKET).remove([`${uid}/${item.id}`]));
        else await upload(`${uid}/${item.id}`, item);
        await send('media', [item]);
      } catch (error) {
        if (isTooBig(error)) await store.markTooBig(item.id);
        else failure = error; // Carry on with the others, and try this one again later.
      }
      tell({ left: await count() });
    }
    let changed = false;
    for (const name of ['chapters', 'stories', 'media']) {
      const records = await fetchAll(name);
      stillHere();
      changed = await store.merge(name, records) || changed;
    }
    if (changed) dispatchEvent(new Event('cloudpulled'));
  } catch (error) {
    failure = error;
  }
  if (cloud.user?.id !== uid) return;
  if (failure) {
    console.error(failure);
    syncSoon(60000);
  }
  if (!failure) dispatchEvent(new Event('cloudsaved'));
  const left = await count();
  tell({ left, status: !failure ? (left ? 'saving' : 'saved') : navigator.onLine && !isOffline(failure) ? 'problem' : 'waiting' });
}

const isOffline = (error) => /fetch|network|load failed/i.test(`${error?.name} ${error?.message}`);
const statusOf = (error) => Number(error?.originalResponse?.getStatus() ?? error?.statusCode ?? error?.status);
const isTooBig = (error) => statusOf(error) === 413 || /maximum (allowed )?size/i.test(error?.message);
const TYPES = { audio: 'audio/mp4', photo: 'image/jpeg', video: 'video/mp4' };

async function upload(path, item) {
  const contentType = item.blob.type.split(';')[0] || TYPES[item.kind];
  if (item.blob.size <= SIX_MB) {
    const { error } = await client.storage.from(BUCKET).upload(path, item.blob, { contentType });
    // Files never change, so one that is already there was sent earlier.
    if (error && statusOf(error) !== 409) throw error;
    return;
  }
  // Larger files go in pieces, and carry on from where they stopped.
  await new Promise((resolve, reject) => {
    const sending = new window.tus.Upload(item.blob, {
      endpoint: `https://${PROJECT}.storage.supabase.co/storage/v1/upload/resumable`,
      chunkSize: SIX_MB,
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      retryDelays: [0, 3000, 5000, 10000],
      fingerprint: async () => `mls-${item.id}`,
      metadata: { bucketName: BUCKET, objectName: path, contentType, cacheControl: '3600' },
      onBeforeRequest: async (request) => {
        // Long uploads can outlast a sign-in token, so get a current one each time.
        const { data } = await client.auth.getSession();
        request.setHeader('authorization', `Bearer ${data.session?.access_token}`);
      },
      onError: (error) => (statusOf(error) === 409 ? resolve() : reject(error)),
      onSuccess: resolve,
    });
    sending.findPreviousUploads().then((earlier) => {
      if (earlier.length) sending.resumeFromPreviousUpload(earlier[0]);
      sending.start();
    }, reject);
  });
}

// An address for something that is saved online but isn't on this device.
export async function onlineUrl(item) {
  const data = await check(client.storage.from(BUCKET).createSignedUrl(`${cloud.user?.id}/${item.id}`, 3600));
  return data.signedUrl;
}

// Resolves once we know whether the person is signed in.
export async function startCloud() {
  const { data } = await client.auth.getSession();
  client.auth.onAuthStateChange((event, session) => {
    // supabase-js must not be called from inside this callback, so do it straight after.
    setTimeout(() => {
      if (session?.user) signedIn(session.user);
      else if (cloud.user) tell({ user: null, status: 'off', left: 0 });
    });
  });
  if (data.session?.user) await signedIn(data.session.user);
  addEventListener('storechange', () => syncSoon());
  addEventListener('online', () => syncSoon(0));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncSoon(0); });
}
