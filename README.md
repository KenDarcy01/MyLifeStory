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

- `js/install.js` works out whether the app is installed and shows how to install it.
- `js/recorder.js` records from the microphone.
- `js/questions.js` holds the questions.
- `js/store.js` saves stories, recordings, photos and videos. For now they stay on the person's own device.
- `sw.js` lets the app open without a connection. If you add a file to the app, add it to the list there too.

To run it on your computer, run `python3 -m http.server 8000 --directory site` and open <http://localhost:8000/app/>.

A preview address and the live address count as different apps, so stories recorded in one don't appear in the other.

## Good to know

- Everything in this repository is visible to anyone while the repository is public, including old versions of files.
- The published website can be seen by anyone, even if the repository is private.
- To use your own domain, open **Hosting** in the Firebase console and click **Add custom domain**.
- If the key is ever exposed, delete it under **Keys** in Google Cloud, create a new one, and update the GitHub secret.
