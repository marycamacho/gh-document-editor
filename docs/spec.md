# Wordwell: product and technical spec, version 1.0

Status: decisions confirmed on December 28, 2026. Nothing in this spec is built yet. The code in this repo is the desktop app at version 0.1.3, and its spec is archived at [archive/spec-v0.1-desktop.md](archive/spec-v0.1-desktop.md).

Test releases of the web app use version numbers below 1.0.0. Version 1.0.0 is the release that has been fully tested and approved for full use. "Version 1.0" in this spec means that release.

The decisions behind this spec are listed together in section 12.

## 1. What it is

Wordwell is a web app for reading, writing and organizing markdown documents that are stored in GitHub repositories. It is for people who do not use git. They sign in with a GitHub account, pick a document library, and work with documents and folders. The app does the git work for them.

A **library** is one GitHub repository that the app can open.

The app works on phones, tablets and computers from one web address, `wordwell.page`. It can be added to a phone home screen or installed on a computer from the browser.

## 2. What changes from version 0.1

| Area | Version 0.1 | Version 1.0 |
|---|---|---|
| Form | Desktop app (Tauri) | Web app with a small hosted service |
| Devices | macOS, Windows, Linux | Any current browser, phone layout first |
| Libraries | Two, fixed in the code | Any repository the GitHub App is installed on |
| Who sees what | Everyone sees the same list | Each person sees the libraries their GitHub account can open |
| Publishing | Pull request waits for a reviewer | Merged automatically where the repository allows it |
| Document actions | Edit, create | Edit, create, rename, move, delete |
| Folders | Existing folders only | Create, rename, delete |
| Images | Not supported | Add images to a document |
| Naming | Refers to a company in places | No company name anywhere |

## 3. Goals and limits

Goals:

- A person with no git knowledge can do every action in section 5 from a phone.
- Adding a library needs no code change and no new release.
- Access follows GitHub permissions. The app adds no permission system of its own.
- Typed text is never lost.
- The app has no company name in its interface, messages or guide.

Not in version 1.0:

- A review or approval screen. Where a repository requires approval, that happens in GitHub.
- Two people typing in the same document at the same time.
- File types other than markdown documents and images.
- Editing while offline. Text typed while offline is kept and can be saved when the connection returns.
- Phone apps in the App Store or Play Store. A later fork can reuse the service.

## 4. Libraries and access

### 4.1 How a library is added

The owner of a repository installs the Wordwell GitHub App (`wordwell-page`) on it. The repository then appears as a library for every person who has access to it. Removing the GitHub App from the repository removes the library.

### 4.2 What each person sees

After sign-in the app asks GitHub for the repositories that have the GitHub App installed and that this person can open. That list is the person's library list. It is fetched again on each sign-in and when the person taps Refresh.

| GitHub permission on the repository | What the person can do in the app |
|---|---|
| Read | Open and read documents |
| Write or higher | Everything in section 5 |
| None | The library is not shown |

The app remembers the last library a person used and opens it first.

### 4.3 Who can use the hosted service

During testing, the service keeps a list of allowed owners (GitHub accounts and organizations). A library is shown only if its owner is on the list. The list is a setting on the host, so changing it needs no code change. Adding a repository under an owner already on the list needs no change at all. The list stores each owner's GitHub account number as well as the name, so it keeps working if the owner is renamed.

At version 1.0.0 the list is switched off, and anyone can install the GitHub App on their own repository and use the service. Before that, usage limits, a privacy notice and a support contact must be in place.

### 4.4 Settings per library

A library works with no settings. A repository can hold an optional file, `.wordwell.yml`, at its top level:

- `root`: show only this folder of the repository. Default is the whole repository.
- `images_folder`: the folder name used for images. Default is `images`.

The default branch is read from GitHub. It is no longer a setting.

## 5. What a person can do

### 5.1 Sign in

1. The person opens the web address and taps **Sign in with GitHub**.
2. GitHub asks them to approve the app. This happens once.
3. They return to the app, signed in, with their library list.

The name shown on their edits comes from their GitHub profile. The app does not ask for a name.

A person stays signed in for 30 days after their last use, then signs in again.

### 5.2 Browse and read

- The library shows as a tree of folders and documents.
- Tapping a document shows it as a formatted page.
- A filter box narrows the tree by name.
- On a phone the tree and the document are separate screens. On a wide screen they sit side by side.

### 5.3 Edit a document

1. The person taps **Edit**. The app starts a draft from the latest published version.
2. They type. The app keeps a copy in the browser every two seconds.
3. **Save** stores the draft on GitHub. It is not published yet. A saved draft can be continued from another device.
4. **Publish** makes the draft the published version (section 6).
5. **Discard** throws the draft away after a confirmation.

The editor has Write, Preview and, on wide screens, Split views. Find and replace is kept from version 0.1.

Unfinished drafts are listed on the library screen with Continue, Publish and Discard.

When a person taps Edit on a document that someone else has an unfinished draft for, the app says who and when, and lets them continue anyway.

### 5.4 Create a document

The person taps **New document**, gives a title and picks a folder. The file name is made from the title and can be changed. The app blocks a name that already exists in that folder. From there it works like editing.

### 5.5 Rename, move and delete a document

- **Rename** changes the file name.
- **Move** puts the document in another folder.
- **Delete** removes the document after a confirmation that names it.

Each action is published as soon as it is confirmed. A deleted document stays in the repository history and the repository owner can restore it in GitHub.

Other documents may link to a document that is renamed, moved or deleted. Before the action, the app lists the documents that link to it and asks for confirmation. It does not change those documents.

These actions are blocked on a document while the same person has an unfinished draft of it.

### 5.6 Folders

- **New folder** creates a folder inside the current one. Git cannot store an empty folder, so the app adds a hidden placeholder file, `.gitkeep`, which is not shown in the tree.
- **Rename folder** renames it and keeps everything inside.
- **Delete folder** is allowed only when the folder holds no documents and no subfolders.

Each action is published as soon as it is confirmed.

### 5.7 Images

While editing, a person can add an image by picking a file, taking or choosing a photo on a phone, pasting, or dragging it in.

- Accepted types: PNG, JPEG, GIF and WebP. SVG files are not accepted because they can carry scripts.
- The browser resizes an image so its longest side is at most 2,000 pixels and saves it again before upload. This also removes location data that phones add to photos. GIF files are uploaded unchanged. The size limit after resizing is 5 MB.
- The image is stored in the images folder beside the document, and the app inserts the markdown for it at the cursor.
- The image is part of the draft. It is published with the document.
- Images show in the preview, including in private repositories.

Removing an image from a document does not delete the image file. Cleaning up unused images is not in version 1.0.

## 6. Publishing

Publishing is the only way changes reach the published version. Every publish follows the same steps:

1. The app opens a pull request from the draft to the default branch.
2. The app asks GitHub to merge it right away as one combined commit, and waits for the result. The person sees "Publishing" while it waits.
3. The app deletes the draft branch.
4. The person sees "Published".

The pull request stays in GitHub as the record of who changed what and when.

### 6.1 When the repository requires approval

Some repositories have rules that require a review or a passing check before a merge. In those libraries GitHub refuses the merge in step 2, or places it in a queue. The app leaves the pull request open and tells the person "Sent for approval", with a link. No setting is needed. The repository's own rules decide.

### 6.2 When someone else changed the same document

If the document changed after the draft was started, the app first asks GitHub to combine the two sets of changes. If GitHub can do that, publishing continues and the person sees nothing different.

If GitHub cannot combine them, the person sees "Someone else changed this document while you were editing" with three choices:

- **See their version** opens the current published version beside the draft so the person can copy parts across.
- **Publish my version** publishes the draft over the other change. The other change stays in the history.
- **Leave it for now** keeps the draft in the unfinished list.

The draft is never discarded by this flow.

## 7. How it is built

```
Browser (phone or computer)                 Service                      GitHub
  Web app: Svelte, CodeMirror   --HTTPS-->  Sign-in                --->  github.com
  Drafts kept in browser storage            Typed routes           --->  api.github.com
  Session cookie only, no token             Session store (tokens)
                                            Serves the web app files
```

### 7.1 Web app

- Svelte 5, TypeScript and CodeMirror 6, carried over from version 0.1.
- `marked` and DOMPurify render the preview.
- A web app manifest and icons make it installable.
- The Tauri shell and the Rust code are removed. Version 0.1.3 stays available as a tagged release.

### 7.2 Service

The service does three jobs: sign-in, passing requests to GitHub, and serving the web app.

Host: Cloudflare Workers, with Durable Objects as the session store. Workers KV is not used for sessions. It can take a minute or more to show a change everywhere, and each token renewal code works only once, so a delay could sign a person out. Each session has one Durable Object, which makes sure only one renewal runs at a time.

The service has a fixed set of routes, one per action in section 5. It has no general pass-through to GitHub. Routes cover: sign-in and sign-out, the library list, the tree, read a document, read an image, start a draft, save a draft, add an image, publish, discard, list drafts, rename or move, delete, and the three folder actions.

The service stores sessions and tokens. It stores no documents and no images.

### 7.3 GitHub App

- One GitHub App, renamed to remove the company name. Its name on GitHub is `wordwell-page`.
- It is registered as public. A private GitHub App can be installed only on the account that owns it.
- Permissions: Contents read and write, Pull requests read and write, Metadata read.
- Sign-in uses the web sign-in flow with the app's secret key held by the service. The device code flow from version 0.1 is not used.
- **Request user authorization during installation** is left off. Sign-in always starts from the app, so that every sign-in is checked.
- A second registration of the GitHub App is used for development and testing, so the production secret key is never on a developer's machine.

### 7.4 GitHub calls

| Action | GitHub call |
|---|---|
| Library list | `GET /user/installations`, then `GET /user/installations/{id}/repositories` |
| Tree | `GET /repos/{o}/{r}/git/trees/{sha}?recursive=1` |
| Read document or image | `GET /repos/{o}/{r}/contents/{path}`, asking for the raw format. The default format returns no content for files over 1 MB. |
| Start draft | `POST /repos/{o}/{r}/git/refs` |
| Save draft, add image | `PUT /repos/{o}/{r}/contents/{path}` on the draft branch |
| Rename, move, delete, folder actions | `POST /git/trees`, `POST /git/commits`, `POST /git/refs` (one commit for the whole action) |
| Publish | `POST /pulls`, `PUT /pulls/{n}/merge-async` with squash, `GET /pulls/{n}/merge-async/{uuid}` until it finishes, `DELETE /git/refs/heads/{branch}` |
| Combine with newer changes | `POST /merges`, from the default branch into the draft branch. It answers right away and reports a conflict as 409. |
| List drafts | `GET /branches` filtered by the draft prefix, `GET /pulls?head=` |

### 7.5 Names

| Thing | Format |
|---|---|
| Draft branch | `docs/<file-slug>-<YYYYMMDD-HHmm>` |
| Branch for a rename, move, delete or folder action | `docs/<action>-<slug>-<YYYYMMDD-HHmm>` |
| Pull request title | `Docs: <action> <path>` |
| Published commit message | Same as the pull request title |

Commits made through the service are recorded under the signed-in person's GitHub account, so the name is no longer written into the message.

## 8. Security requirements

Sign-in and sessions:

- The GitHub token never reaches the browser. The browser holds a session cookie with a random identifier and nothing else.
- The cookie is HttpOnly, Secure, SameSite=Lax and uses the `__Host-` prefix.
- Sign-in uses the `state` value and PKCE (a check that the browser finishing sign-in is the one that started it).
- Tokens in the session store are encrypted with a key held in the host's secret storage.
- Sign-out deletes the session on the service.
- Each sign-in asks GitHub for an expiring token (the `offline_access` scope). The setting for the whole GitHub App stays off until the desktop app is retired, because the desktop app cannot renew tokens. GitHub issues tokens that last 8 hours, and the service renews them without the person noticing. If a renewal fails, the person signs in again and their text is kept. Version 0.1 used tokens that never expire.

Requests:

- Every route that changes something checks the request origin and requires a custom header, which blocks requests forged from other sites.
- Every route checks that the library is in the signed-in person's library list before calling GitHub.
- Paths are validated on the service. A path must stay inside the library root, must not contain `..`, must not be under `.github/`, and must end in `.md` or an accepted image type. `.gitkeep` is allowed for folder actions only.
- Uploaded images are checked by their content, not only by their file name.
- Basic rate limiting per session.

Browser:

- A strict content security policy. Scripts load only from the app's own address. Version 0.1 had none.
- The preview is sanitized. Images in the preview load only through the service's image route.
- Links in documents open in a new tab without access to the app's window.
- Signing out removes drafts kept in that browser, after a warning if any are unsaved.

Operations:

- Secrets live only in the host's secret storage. None are in the repository.
- Logs never contain tokens, document text or image data. The host's automatic request logs are turned off, because they record full addresses and the sign-in return address carries a one-time code.
- Dependencies are locked and checked for known vulnerabilities in CI (the automated checks that run on each change).

## 9. Quality requirements

- **Typed text is never lost.** A failed save, a failed publish, an expired session, a lost connection and a browser crash all leave the text recoverable.
- **Errors use plain language** and give a next step. A raw GitHub error on screen is a defect.
- **Phone first.** Every screen works at 360 pixels wide, with touch targets of at least 44 pixels.
- **Browsers:** current Safari on iOS, Chrome on Android, and Chrome, Safari, Firefox and Edge on computers.
- **Accessibility:** every action works by keyboard, controls have labels, and text contrast meets WCAG AA (a published accessibility standard).
- **Tests come with each change.** Unit tests cover naming, path validation, error mapping and publish outcomes. Service routes are tested with GitHub calls mocked. One end-to-end test runs the main flows against a test library.
- **CI on every pull request:** type check, tests, lint and dependency check.
- **Two environments:** a test deployment and a production deployment, each with its own GitHub App registration.
- **Destructive actions confirm first** and name the thing being removed.
- **Large libraries:** the tree for a repository with 2,000 documents loads and filters without a visible delay.

## 10. Errors

| Situation | What the person sees |
|---|---|
| Session expired | Sign-in screen. The draft is kept in the browser and restored after sign-in. |
| Access to the library removed | "You no longer have access to this library." The library leaves the list. |
| Read-only access | Documents open. Edit and organize actions are not shown. |
| Offline | Save and Publish are disabled with a short note. Typing continues. |
| Save fails | Message with Retry. The text stays in the editor. |
| Publish needs approval | "Sent for approval" with a link (section 6.1). |
| Publish conflict | The choices in section 6.2. |
| Document was renamed, moved or deleted while a draft was open | Treated as a publish conflict, with the option to publish under the original name. |
| Image too large or wrong type | Message naming the limit or the accepted types. The document is unchanged. |
| GitHub rate limit | "GitHub is asking us to slow down. Try again in a minute." |

## 11. Moving from version 0.1

- People using the desktop app sign in to the web app once. Unfinished drafts saved to GitHub appear in the unfinished list, because the draft branch naming is unchanged.
- The GitHub App keeps its installations on the current repositories when it is renamed.
- [README.md](../README.md), [AGENTS.md](../AGENTS.md) and [user-guide.md](user-guide.md) describe version 0.1. They are rewritten as part of the build.

## 12. Decisions

All confirmed on December 28, 2026.

1. **Version number.** Test releases use numbers below 1.0.0. Version 1.0.0 is kept for the fully tested, approved release.
2. **Host and web address.** Cloudflare Workers (section 7.2), at `wordwell.page`.
3. **Who can use the service** (section 4.3). Allowed owners during testing. Open to anyone at version 1.0.0.
4. **Expiring tokens** (section 8). Yes.
5. **How long a person stays signed in** (section 5.1). 30 days after last use.
6. **Name** (section 7.3). The app is called Wordwell. The GitHub App is named `wordwell-page`.
7. **Links to a renamed, moved or deleted document** (section 5.5). Warn and list them. Change nothing.
8. **Notice that someone else has a draft of the same document** (section 5.3). Yes.
9. **Image resizing and the 5 MB limit** (section 5.7). As written.
10. **The desktop app.** Stop releasing it once the web app is in use.
