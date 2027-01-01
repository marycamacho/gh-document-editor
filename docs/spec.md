# Wordwell: product and technical spec, version 1.0

Status: decisions confirmed on December 28, 2026, and simplified on December 31, 2026. Hosting and sign-in are built. The rest is not.

Test releases use version numbers below 1.0.0. Version 1.0.0 is the release that has been fully tested and approved for full use.

The desktop app, version 0.1.3, is still in this repo. Its spec is [archived](archive/spec-v0.1-desktop.md). The build order is in section 11 and the decisions are in section 12.

## 1. What it is

Wordwell is a web app for reading, writing and organizing markdown documents that are stored in GitHub repositories. It is for people who do not use git and should not need to learn it. They sign in with a GitHub account, pick a document library, and work with documents and folders.

Many teams keep their documents in GitHub repositories because some of the team works there, often with AI tools in a code editor. Wordwell gives the less technical people on the team access to the same documents. In order of importance, they need to:

1. Find and read documents.
2. Edit documents.
3. Add a document when something is missing.

These come first. Organizing documents and folders, and updating links (sections 4.7 to 4.9), are built after people are using the first three. Images come after version 1.0 (section 4.10).

A **library** is one GitHub repository that the app can open.

Wordwell works on phones, tablets and computers from one address, `wordwell.page`. It can be added to a phone home screen or installed on a computer from the browser.

It is open source and works with repositories that its developers did not set up. It does not assume how a repository is organized.

## 2. Goals and limits

Goals:

- A person with no git knowledge can do everything in section 4 from a phone.
- Typed text is never lost.
- Nobody overwrites another person's work without seeing it first.
- Adding a library needs no code change and no new release.
- Access follows GitHub permissions. The app has no permission system of its own.
- The app names no business or person in its interface, messages or guide.

Not in version 1.0:

- Reviews, approvals or pull requests.
- Drafts. A document is either published or not. A group that wants drafts can keep them in a folder or put "draft" in the name.
- Two people typing in the same document at the same time.
- Images (section 4.10), and any file type other than markdown (`.md`) documents.
- Publishing while offline.
- Installed phone apps and an updated desktop app. They come later (section 9).

### Words used in the app

The app never shows git words such as branch, commit, merge, pull request, stash or conflict. It uses these:

| In the app | What happens in GitHub |
|---|---|
| Library | A repository |
| Publish | Commits the document to the default branch |
| Update my copy | Combines the latest published version with the person's changes |

## 3. Libraries

### 3.1 Adding a library

The owner of a repository installs the Wordwell GitHub App (`wordwell-page`) on it. The repository then appears as a library for every person who can open it on GitHub. Removing the GitHub App removes the library.

Anyone with a GitHub account can sign in and add repositories they own.

### 3.2 What each person sees

The library list holds the repositories that have the GitHub App installed and that this person can open. It is fetched at each sign-in and when the person taps **Refresh**. The app opens the last library used on that device.

| GitHub permission | What the person can do |
|---|---|
| Read | Open and read documents |
| Write or higher | Everything in section 4 |
| None | The library is not shown |

A person with no libraries sees what a library is and a link to add one.

### 3.3 Repositories that cannot be used

Publishing writes straight to the default branch. Some repositories have rules that prevent this, for example rules that require a pull request, an approval or a passing check. Wordwell does not work with them.

The app checks the rules before it opens a library. A repository that cannot be used stays in the list, marked as unavailable, with the reason. Rules that do not get in the way, such as preventing the default branch from being deleted, are fine.

### 3.4 What a library shows

A library is the whole repository. The app shows folders that contain markdown documents at any depth, and empty folders made with the app. It does not show other files, or files and folders whose names start with a dot.

## 4. What a person can do

### 4.1 Sign in

The person taps **Sign in with GitHub** and approves the app once. They return signed in, with their library list. Their name comes from their GitHub profile. They stay signed in for 30 days after their last use.

### 4.2 Browse and read

- The library shows as a tree of folders and documents. A filter box narrows it by name.
- Tapping a document shows it as a formatted page. Where the document has an image, the page shows the image's description and says that images are not shown yet.
- Mermaid diagrams, which are written as text in the document, show as diagrams. If one cannot be drawn, the page shows its text and says so. In the editor they are edited as text, and Preview shows the diagram.
- A link to another document in the library opens it in the app. Other links open in a new browser tab.
- On a phone, the tree and the document are separate screens. On a wide screen they sit side by side.

### 4.3 Edit and publish a document

1. The person taps **Edit** and types. The app keeps a copy of the text in the browser every two seconds.
2. **Publish** makes it the version everyone reads.
3. **Discard** removes the changes after a confirmation.

Text that is not published is kept only on the person's own device. The app says so in the editor. If the person closes the app and comes back on that device, their text is still there, and the tree marks the document as having unpublished changes.

A browser can delete what a site has stored. Safari does this when a site has not been used for a while. The app asks the browser to keep the text, and adding the app to the home screen helps. The guide tells people to publish work they want to keep.

The editor has Write and Preview views, and find and replace.

### 4.4 Seeing who is editing

When a person taps Edit, other people who open the library in Wordwell see "Being edited by" with the person's name and the time, in the tree and on the document.

When someone taps Edit on a document that another person is editing, the app says who and since when. They can go back or edit anyway. It is a warning and not a lock, because a person who forgets to finish would block everyone else.

The notice goes away when the person publishes, discards, or leaves without changing anything. It also goes away after 7 days without typing. The person's text is not affected.

### 4.5 When the document changed in the meantime

The app checks for a newer published version when a person comes back to unpublished changes and when they publish. If there is one, the person sees:

> **This document changed while you were away**
> Ana updated it on March 3. Your changes are safe.
> **Update my copy** · **Not now**

**Not now** leaves the person's text as it was. Publish asks again.

**Update my copy** puts the person's changes into the latest version. There are two results:

- **The changes are in different places.** "Your copy is up to date. Your changes don't affect anything Ana changed. Both are in your document now."
- **Both changed the same place.** "You and Ana both changed 2 places. Choose what to keep in each one." Each place shows both versions, with **Keep mine**, **Keep Ana's** and **Keep both**.

Nothing is published until the person taps Publish. The person can stop at any point and still has the text they started with.

If the document was moved, renamed or deleted in the meantime, the app says so. The person can publish their text as a new document or keep it for later.

### 4.6 Create a document

The person taps **New document**, gives a title and picks a folder. The file name is made from the title and can be changed. A name that already exists in that folder is not accepted. From there it works like editing.

### 4.7 Rename, move and delete a document

Each action asks for confirmation, names the document, and is published as soon as it is confirmed. A deleted document stays in the repository's history, and the repository owner can restore it in GitHub.

- **Rename** and **Move** also update links (section 4.9).
- **Delete** first lists the documents that link to it. It does not change them.

These actions are not available while the person has unpublished changes to the document on that device. If someone else is editing it, the app says who before the person confirms.

### 4.8 Folders

- **New folder** creates a folder inside the current one. Git cannot store an empty folder, so the app adds a hidden file, `.gitkeep`.
- **Rename folder** renames it with everything inside. If it holds files the app does not show, the app says how many before the person confirms. Links are updated (section 4.9).
- **Delete folder** works only when the folder is empty. If it holds files the app does not show, the app says so and does not delete it.

Each action is published as soon as it is confirmed.

### 4.9 Links and images when something moves

When a document or folder is renamed or moved, the app updates:

- links and images inside the moved documents
- links to them in other documents

It changes only the link address, and only when the address points to a file that exists in the library. Links it cannot work out are left alone and listed for the person. The move and the link updates are published together as one change.

Unpublished text on someone's device is not changed.

### 4.10 Images (after version 1.0)

Images will show in documents, including in private libraries. They will load only through the service.

While editing, a person can add an image by picking a file, taking or choosing a photo, pasting, or dragging it in.

- PNG, JPEG, GIF and WebP are accepted. SVG is not, because it can carry scripts.
- The browser resizes an image to at most 2,000 pixels on its longest side and saves it again. This also removes the location data that phones add to photos. GIF files are uploaded unchanged. The limit after resizing is 5 MB.
- The app suggests a folder for the image: the one this document's images are already in, or else the one that holds most of the library's images. If the library has no images, it suggests the document's own folder. The person can choose another folder, and the app remembers the choice for that library on that device.
- The app adds the image at the cursor. An image name that already exists in that folder gets a number added.
- The image is kept on the device with the text and is published with the document.

Taking an image out of a document does not delete the image file.

## 5. How it is built

```
Browser                               Service                      GitHub
  Web app: Svelte, CodeMirror  ---->  Sign-in                ---->  github.com
  Unpublished text                    Fixed set of routes    ---->  api.github.com
  Session cookie, no token            Session store (tokens)
```

### 5.1 Web app

- Svelte 5, TypeScript and CodeMirror 6, reusing code from version 0.1 where it fits.
- `marked` and DOMPurify render documents. Mermaid draws diagrams in the browser, and loads only when a document has one. Its license (MIT) and the notices for the code it includes are shipped with the app.
- A web app manifest and icons make it installable.

### 5.2 Service

The service signs people in, passes requests to GitHub and serves the web app. It runs on Cloudflare Workers. It stores sessions, tokens, each session's library list, and who is editing which document. It stores no document text.

Who is editing is kept in one Durable Object for each library.

Sessions are kept in Durable Objects, one for each session. GitHub accepts each token renewal code once, and a Durable Object makes sure only one renewal runs at a time.

There is one route for each action in section 4 and no general pass-through to GitHub.

It must work on Cloudflare's free plan: 10 milliseconds of processing and 50 outside requests for each request.

### 5.3 GitHub App

- One GitHub App, `wordwell-page`, is used by production and local development.
- It is registered as public, because a private one can be installed only on the account that owns it.
- Permissions: Contents read and write, Metadata read.
- **Request user authorization during installation** is off, so that every sign-in starts from the app and is checked.

### 5.4 GitHub calls

| Action | GitHub call |
|---|---|
| Library list | `GET /user/installations`, then `GET /user/installations/{id}/repositories` |
| Rules check | `GET /repos/{o}/{r}/rules/branches/{branch}` for rulesets, and `refUpdateRule` in GraphQL for older branch protection |
| Tree | `GET /repos/{o}/{r}/git/trees/{sha}?recursive=1` |
| Read a document | `GET /repos/{o}/{r}/contents/{path}` in the raw format. The default format has no content for files over 1 MB |
| Check for a newer version | `GET /repos/{o}/{r}/commits?path={path}`, for who changed it and when |
| Get the version an edit started from | `GET /repos/{o}/{r}/git/blobs/{sha}` |
| Publish, and every action in 4.7 and 4.8 | `POST /git/trees`, `POST /git/commits`, then `PATCH /git/refs/heads/{branch}` without force. One commit for the whole action |

GitHub refuses the last step of a publish if the default branch has changed since the app looked. The app then starts again from the latest version. If the document itself changed, section 4.5 applies.

The browser remembers which version an edit started from. **Update my copy** compares that version, the person's text and the latest version.

Each commit message is `Docs: <action> <path>`. Commits are recorded under the signed-in person's GitHub account.

## 6. Security requirements

Sign-in and sessions:

- The GitHub token never reaches the browser. The browser holds a session cookie with a random identifier and nothing else.
- The cookie is HttpOnly, Secure, SameSite=Lax and uses the `__Host-` prefix.
- Sign-in uses the `state` value and PKCE, which check that the browser finishing sign-in is the one that started it.
- Stored tokens are encrypted with a key held in the host's secret storage.
- GitHub tokens last 8 hours and the service renews them. If a renewal fails, the person signs in again and their text is kept.
- Signing out deletes the session on the service. It also removes unpublished text kept in that browser, after a warning if there is any.

Requests:

- Every route that changes something checks the request origin and requires a custom header, which blocks requests forged by other sites.
- Every route except sign-in checks that the library is in the person's list before it calls GitHub.
- Every change is refused by the service if the library is read-only for the person or cannot be used (section 3.3).
- The service checks every path. A path must not contain `..`, and no part may start with a dot. It must end in `.md`. Folder actions may also write `.gitkeep`, and renaming a folder may move the other files in it.
- The app writes only to the default branch and never forces a change.
- Who is editing is shown only to people who can open that library.
- Requests are rate limited.

Browser:

- A strict content security policy. Scripts load only from the app's own address.
- Rendered documents and diagrams are sanitized. Opening a document never contacts another site.
- Links that open a new tab have no access to the app's window.

Operations:

- Secrets are kept only in the host's secret storage.
- Logs never contain tokens, document text or full addresses.
- Dependencies are locked and checked for known vulnerabilities on each change.

## 7. Quality requirements

- **Typed text is never lost.** It can be recovered after a failed publish, an expired session, a lost connection or a browser crash.
- **Plain language.** Every message says what happened and what to do next. A raw GitHub error or a git word on screen is a defect.
- **Text is not reformatted.** Apart from the link updates in section 4.9, the app stores exactly what the person typed.
- **Phone first.** Every screen works at 360 pixels wide, with touch targets of at least 44 pixels.
- **Browsers.** Current Safari on iOS, Chrome on Android, and Chrome, Safari, Firefox and Edge on computers.
- **Accessibility.** Every action works by keyboard, controls have labels, and contrast meets WCAG AA.
- **Large libraries.** A library with 2,000 documents loads and filters without a visible delay.
- **Tests come with each change** and run on every pull request, with type checks, lint and a dependency check. Service routes are tested with GitHub's answers simulated. One end-to-end test runs the main actions against a test library.

## 8. Problems and messages

| Situation | What the person sees |
|---|---|
| Session expired | The sign-in screen. Their text is restored after sign-in |
| Access to a library removed | "You no longer have access to this library." It leaves the list |
| Library cannot be used | "This library has rules that stop Wordwell from publishing to it", with the rule |
| Read-only access | Documents open. Editing and organizing are not offered |
| Offline | Publish is off, with a short note. Typing continues |
| Publish fails | A message with **Try again**. The text stays in the editor |
| GitHub refuses a publish because of a new rule | The library's rule message. The text stays in the editor |
| Document changed in the meantime | Section 4.5 |
| Library too large to list completely | "This library is too large to show in full" |
| Too many requests | "GitHub is asking us to slow down. Try again in a minute." |

## 9. Installed apps

The web app comes first. Installed apps are planned after it, and should share its screens and behavior.

- The desktop app, version 0.1.3, stays in this repo and can still be downloaded. It gets no new features until the web app is in use. It works differently: for example, it publishes with pull requests.
- The desktop app has its own GitHub App. A repository needs the new GitHub App, `wordwell-page`, to be a library in the web app.
- The screens are built so that an installed app can reuse them.

## 10. Before version 1.0.0

- Usage limits suited to public use, a privacy notice and a support contact are in place.
- Full testing is complete and the release is approved.

## 11. Build order

Done:

- [#1](https://github.com/marycamacho/gh-document-editor/issues/1) Service base: hosting, sign-in and automated checks

First, so that people can start using it:

1. [#2](https://github.com/marycamacho/gh-document-editor/issues/2) Library list
2. [#3](https://github.com/marycamacho/gh-document-editor/issues/3) Browse and read documents
3. [#4](https://github.com/marycamacho/gh-document-editor/issues/4) Edit, create and publish a document
4. [#5](https://github.com/marycamacho/gh-document-editor/issues/5) See who is editing, and catch up when a document changed
5. [#8](https://github.com/marycamacho/gh-document-editor/issues/8) Installable app and user guide
6. [#9](https://github.com/marycamacho/gh-document-editor/issues/9) Security review and end-to-end test

Then, to complete version 1.0.0:

7. [#6](https://github.com/marycamacho/gh-document-editor/issues/6) Rename, move and delete documents and folders
8. [#15](https://github.com/marycamacho/gh-document-editor/issues/15) Keep links and images working when something moves
9. [#10](https://github.com/marycamacho/gh-document-editor/issues/10) Release version 1.0.0

After version 1.0.0:

- [#7](https://github.com/marycamacho/gh-document-editor/issues/7) Images in documents

Any time after #9:

- [#16](https://github.com/marycamacho/gh-document-editor/issues/16) Bring the desktop app up to date

## 12. Decisions

1. **Version number.** Test releases use numbers below 1.0.0.
2. **Host and address.** Cloudflare Workers, at `wordwell.page`.
3. **Who can use the service.** Anyone with a GitHub account. *Changed December 31: there is no list of allowed owners during testing.*
4. **Expiring tokens.** Yes.
5. **How long a person stays signed in.** 30 days after last use.
6. **Name.** Wordwell. The GitHub App is `wordwell-page`.
7. **Links when a document moves.** Updated by the app. Delete only warns. *Changed December 31.*
8. **Notice that someone is editing a document.** Yes, as soon as they tap Edit. It is a warning and not a lock.
9. **Images.** After version 1.0. *Changed January 1, 2027.* When they are added: resized to 2,000 pixels, with a 5 MB limit, in a folder the person can choose.
10. **Installed apps.** The desktop app is kept and brought up to date after the web app is in use. *Changed January 1, 2027.*
11. **Publishing.** Straight to the default branch, without pull requests. *Added December 31.*
12. **Repositories with rules that prevent publishing.** Not supported. *Added December 31.*
13. **Library settings file.** None. *Added December 31.*
14. **Drafts.** None. Text that is not published stays on the person's device. *Added December 31.*
15. **A document that changed in the meantime.** The person updates their copy and chooses only where both changed the same place. *Added December 31.*
16. **Diagrams.** Mermaid diagrams show in documents from the first release. *Added January 1, 2027.*
