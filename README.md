# My Life Story

The website lives in the `site/` folder. Every change to the `main` branch is published to Firebase Hosting automatically by GitHub Actions.

## First-time setup

You only do this once.

### 1. Create the Firebase project

The project is `mylifestory-57079`, and its ID is saved in `.firebaserc`.

Open **Hosting** in the [Firebase console](https://console.firebase.google.com/project/mylifestory-57079/hosting) and click **Get started**. You can click through its steps without running the commands, because GitHub does that part.

### 2. Create a key that lets GitHub publish

1. Open [Service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts?project=mylifestory-57079) in Google Cloud and check that `mylifestory-57079` is selected at the top.
2. Click **Create service account** and name it `github-deploy`.
3. Give it these three roles, then finish:
   - Firebase Hosting Admin
   - Service Usage Consumer
   - API Keys Viewer
4. Open the new account, go to **Keys**, and add a new **JSON** key. A file downloads to your computer.

### 3. Save the key in GitHub

1. In this repository, go to **Settings**, then **Secrets and variables**, then **Actions**.
2. Click **New repository secret** and name it `FIREBASE_SERVICE_ACCOUNT`.
3. Open the downloaded file in a text editor, paste everything in it as the value, and save.
4. Delete the downloaded file. Never put it in this repository or send it to anyone.

### 4. Publish

Go to the **Actions** tab, choose **Deploy website**, and click **Run workflow**. When it has a green tick, the site is live at <https://mylifestory-57079.web.app>.

## Changing the website

1. Edit the files in `site/`. The home page is `site/index.html`.
2. Commit the change to `main`, or merge a pull request into it.
3. Watch the **Actions** tab. A green tick means the change is live, and a red cross means it was not published. Click the run to see why.

Each pull request also gets its own temporary preview address, posted as a comment on the pull request. It lasts 30 days, and anyone with the link can open it.

## The app

The app is in `site/app/` and is published with the website, at `/app`. It is a web app that people install from their browser. It has no build step.

The app has two levels: the book, which is a list of chapters, and a chapter. Everything said, written or added to a chapter is on the chapter's own page, grouped by day. One thing in a chapter is called a memory on screen, and a story in the code and the database. Four tabs stay at the bottom: My book, Questions, Just talk and Me.

- `js/app.js` has the everyday screens: the book, a chapter, a memory, Questions, Just talk, and changing the chapters.
- `js/setup.js` has the screens someone sees once: the welcome, the install step, how to begin, and choosing chapters.
- `js/account.js` has the screens for making an account and signing in, and the Me tab.
- `js/install.js` works out whether the app is installed and shows how to install it.
- `js/dom.js` builds what is on the screen, including the tabs and the messages that open over it.
- `js/recorder.js` records from the microphone.
- `js/questions.js` holds the questions and the suggested chapters.
- `js/store.js` saves everything on the person's device first, so the app works without a connection.
- `js/cloud.js` handles sign-in, and copies everything to and from Supabase once the person has signed in. A person's first name is kept with their account as `mls_name`.
- `js/words.js` asks people whether to turn their recordings into written words, and fetches the words.
- `js/podcast.js` has the My podcast screens, and plays an episode. `js/clips.js` lists the narrator's questions and the music, which are in `podcast/`.
- `js/review.js` has the screens for reading a written chapter, changing it, and answering suggestions.
- `sw.js` lets the app open without a connection. If you add a file to the app, add it to the list there too.

### Where stories are saved online

They are in the "Family Quiz" Supabase project, which other apps use too. Everything that belongs to MyLifeStory starts with `mls`: the tables `mls_chapters`, `mls_stories` and `mls_media`, and the private file bucket `mls-media`. `supabase/mls_001_books.sql` is a record of how they were made. It has already been run, so don't run it again on that project.

For links in sign-in emails to come back to MyLifeStory, its addresses must be listed under **Redirect URLs** in Supabase's [URL settings](https://supabase.com/dashboard/project/fpgrghfzlpfxoshlamjo/auth/url-configuration):

- `https://mylifestory-57079.web.app/app/`
- `https://mylifestory-57079--*.web.app/app/` (previews)

### Turning recordings into written words

The app sends recordings to [AssemblyAI](https://www.assemblyai.com), on its European servers, and shows the words under each recording. It only does this for people who have said yes, under Me. It isn't offered anywhere else yet, because it is meant for when someone is ready to make their book. Their answer is kept with their account as `mls_words`.

- `supabase/functions/mls-transcribe` does the sending and collecting. It runs in the "Family Quiz" Supabase project, and has the service delete its copy once the words are saved. It checks who is signed in itself, so deploy it with JWT verification off.
- `supabase/mls_002_transcripts.sql` makes the table for the words, `mls_transcripts`. People can only read their own. Deleting a recording deletes its words.
- The AssemblyAI key is a Supabase secret called `MLS_ASSEMBLYAI_KEY`. Never put it in this repository. Without it, nothing is sent.
- At most 20 hours per person and 100 hours in total are written out in 30 days, so costs can't run away. The numbers are at the top of the function. Leave auto-pay off at AssemblyAI, so that it stops when the credit runs out.

### Making podcast episodes

Each chapter can become an episode made of the person's own recordings. Claude, from [Anthropic](https://www.anthropic.com), reads the written words of the chapter and chooses which sentences to play and in what order. The app then plays those parts of the recordings, with a computer voice asking the questions. No sound is sent away, and no new sound is made from the person's voice. It only happens for people who have said yes in the app, which is kept with their account as `mls_episodes`. Only the person can hear their episodes. My podcast is on My book, but only for people who have their recordings written down.

- `supabase/functions/mls-episode` does the choosing. `edit.ts` splits the words into sentences and turns the answer into passages. Everything that isn't used is listed as left out, with the reason, and the person can put it back. Deploy both files with JWT verification off, because the function checks who is signed in itself.
- `supabase/mls_003_episodes.sql` makes the tables. Run it after `mls_002_transcripts.sql`. Deleting a recording takes it out of every episode.
- It uses the `ANTHROPIC_API_KEY` secret that is already in the Supabase project, which Oma's Cookbook uses too.
- At most 20 episodes per person and 200 in total are made in 30 days, so costs can't run away. The numbers are at the top of the function.
- If you change a question in `questions.js`, change it in the function too, and record a new clip.

To run it on your computer, run `python3 -m http.server 8000 --directory site` and open <http://localhost:8000/app/>.

A preview address and the live address count as different apps, but both save online to the same place. Sign in with the same account to see the same stories in both.

### Writing the chapters

Claude can write a chapter of the book from the written words of its recordings, and from anything typed. The person reads it in the app, taps a paragraph to change it, leave it out or see and hear what they really said, and then gets up to five suggestions, one at a time. They answer by talking or typing, or skip it. Each change is shown first and is only used if they say yes. It only happens for people who have said yes in the app, which is kept with their account as `mls_book`. Reading and changing a chapter by hand sends nothing to Claude.

- `supabase/functions/mls-chapter` writes a chapter, and works an answer into it. Deploy it with JWT verification off, because it checks who is signed in itself. The limits on use are at the top of the file.
- `supabase/mls_004_chapters.sql` makes the tables. Run it after `mls_003_episodes.sql`. Deleting a recording takes it out of what a chapter shows as said, but the words the person has read and kept stay.

## Good to know

- Everything in this repository is visible to anyone while the repository is public, including old versions of files.
- The published website can be seen by anyone, even if the repository is private.
- To use your own domain, open **Hosting** in the Firebase console and click **Add custom domain**.
- If the key is ever exposed, delete it under **Keys** in Google Cloud, create a new one, and update the GitHub secret.
