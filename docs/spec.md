# Wordwell: product and technical spec, version 1.0

Status: decisions confirmed on December 28, 2026, and simplified on December 31, 2026. Hosting, sign-in, the repository list, browsing and reading, editing and publishing, seeing who is editing, catching up with a changed document, organizing documents and folders, keeping links working, adding the web app to a home screen, and the user guide are built. The rest is not.

Test releases use version numbers below 1.0.0. Version 1.0.0 is the release that has been fully tested and approved for full use.

The desktop app, version 0.1.3, is still in this repo. Its spec is [archived](archive/spec-v0.1-desktop.md). The build order is in section 11 and the decisions are in section 12.

## 1. What it is

Wordwell is a web app for reading, writing and organizing markdown documents that are stored in GitHub repositories. It is for people who do not use git and should not need to learn it. They sign in with a GitHub account, pick a repository, and work with documents and folders.

Many teams keep their documents in GitHub repositories because some of the team works there, often with AI tools in a code editor. Wordwell gives the less technical people on the team access to the same documents. In order of importance, they need to:

1. Find and read documents.
2. Edit documents.
3. Add a document when something is missing.

These come first. Organizing documents and folders, and updating links (sections 4.7 to 4.9), are built after them. Images come after version 1.0 (section 4.10).

Wordwell works on phones, tablets and computers from one address, `wordwell.page`. It can be added to a phone home screen or installed on a computer from the browser.

It is open source and works with repositories that its developers did not set up. It does not assume how a repository is organized.

## 2. Goals and limits

Goals:

- A person with no git knowledge can do everything in section 4 from a phone.
- Typed text is never lost.
- Nobody overwrites another person's work without seeing it first.
- Adding a repository needs no code change and no new release.
- Access follows GitHub permissions. The app has no permission system of its own.
- The app names no business or person in its interface, messages or guide. The privacy policy names who runs the service, because people have to know who is responsible.

Not in version 1.0:

- Reviews or approvals. Wordwell uses a pull request only where a repository requires one, and merges it at once (section 3.3).
- Drafts. Saving a document makes it the version everyone reads. A group that wants drafts can keep them in a folder or put "draft" in the name.
- Two people typing in the same document at the same time.
- Images (section 4.10), and any file type other than markdown documents (names ending in `.md`, `.markdown`, `.mdown`, `.mkd`, `.mkdn` or `.mdwn`, in any letter case).
- Saving while offline.
- Installed phone apps and an updated desktop app. They come later (section 9).

### Words used in the app

The app never shows git words such as branch, commit, merge, pull request, stash or conflict. The one exception is "repository". The message for a repository that cannot be used (section 8) also says "pull requests", because the owner or admin reading it needs to know which rule to change. It uses these:

| In the app | What happens in GitHub |
|---|---|
| Save | Commits the document to the default branch, directly or through a pull request that is merged at once |
| Update my copy | Combines the latest saved version with the person's changes |

The app says "save" for everything the person does and sees. In this spec, "publish" means what Wordwell then does in GitHub, and "unpublished" text is text the app calls "not saved".

## 3. Repositories

### 3.1 Adding a repository

Anyone with a GitHub account can sign in and add repositories they own or are an admin of:

1. In Wordwell, the person taps **Add a repository**. Wordwell tells them "You need to be an owner or admin of the repository to add it." and opens GitHub.
2. On GitHub, they choose the repository and confirm. This installs the Wordwell GitHub App (`wordwell-page`) on it. GitHub lets only owners and admins do this: the owner of a personal account, or the owners of an organization and the admins of its repositories. An organization can turn off adding by admins. Anyone else can only send the organization's owners a request.
3. GitHub sends them back to Wordwell, which checks the rules of each repository they chose (section 3.3). A repository that can be used is added. For one that cannot, Wordwell shows the message in section 8, with a link to remove the GitHub App from it on GitHub. Wordwell reports each new repository once: adding a second repository does not report the first again, and coming back after removing one reports nothing. A repository whose report was cut short, for example because GitHub asked Wordwell to slow down, is reported the next time. If the person had no list yet, for example because they signed in after coming back, Wordwell cannot tell which are new and shows "Available in Wordwell:" with every usable repository in that installation.

The checks come after GitHub because Wordwell cannot see a private repository until the GitHub App is installed on it. GitHub cannot open its page with the repository already chosen, so the person picks it there.

A repository that was added appears in Wordwell for every person who can open it on GitHub. Removing the GitHub App removes it from Wordwell.

### 3.2 What each person sees

The repository list holds the repositories that have the GitHub App installed, that this person can open, and that can be used (section 3.3). It is fetched at each sign-in and when the person taps **Refresh**. A person works in one repository at a time and can switch to another from the list. The app opens the last repository used on that device. Signing out removes its name from the device.

| GitHub permission | What the person can do |
|---|---|
| Read | Open and read documents only. See "Read-only access" below |
| Write or higher | Everything in section 4, unless branch protection limits who can publish and they are not one of them (section 3.3). Then they can read only |
| None | The repository is not shown |

A person with no repositories sees how to add one.

#### Read-only access

The app knows each person's permissions for each repository, and its screens only offer what the person can do. A repository the person can read but not publish to is **Read-only**:

- The repository list marks it "Read-only" when they pick a repository.
- Its screens say "Read-only" and have no way to make a change: no **Edit**, **New document**, **New folder**, **Rename**, **Move** or **Delete**. So the person never types text that cannot be published.
- The service also refuses every change from them.

This applies to people with read access on GitHub, to archived repositories, and to people whose branch protection does not allow them to publish (section 3.3).

GitHub permissions can change during the day. When the person taps **Edit**, **New document** or an organizing action, the app checks with GitHub that they can still publish. If they cannot, it says "You can no longer change this repository. You can still read it." and does not open the editor. If access is lost while they are typing, their text is kept and section 4.3 applies.

### 3.3 Repositories that cannot be used

Publishing writes to the default branch in one of two ways:

- **Directly**, when the repository allows it.
- **Through a pull request**, when the repository requires one but needs no approvals and no passing checks. Wordwell opens the pull request, merges it at once and deletes its branch. The person only taps **Save**.

Wordwell cannot wait for an approval or a check, so it does not work with repositories that require either, or with other rules that stop both ways. If a repository's branch protection limits who can publish, people who are not allowed to publish can read it but not edit it.

A private repository on a free GitHub plan cannot have rulesets, and GitHub refuses the rulesets check for it. Wordwell treats that as having none and checks the older branch protection.

If GitHub gives no usable answer for one repository or one installation, Wordwell lists the rest and says some could not be checked. If GitHub does not answer for several repositories in a row, Wordwell stops checking for that request and counts the rest as not checked, so the person is not kept waiting. A repository that could not be checked is not listed or opened until a later check works.

The app checks the rules when a repository is added, and again for each person's list at sign-in and after **Refresh**, in case the rules have changed. It records which of the two ways each repository uses. A repository that cannot be used never appears in the list and cannot be opened, even to read. When it is added, the app shows the reason, in the message in section 8. Rules that do not get in the way, such as preventing the default branch from being deleted, are fine. Any rule the app does not know counts as getting in the way.

Rules can change after a repository is added, and other things can stop a publish. Section 4.3 says what the person sees then.

### 3.4 What a repository shows

The app shows the whole repository: folders that contain markdown documents at any depth, and empty folders made with the app. It does not show other files, or files and folders whose names start with a dot.

## 4. What a person can do

### 4.1 Sign in

The person taps **Sign in with GitHub** and approves the app once. They return signed in, with their repository list. Their name comes from their GitHub profile. They stay signed in for 30 days after their last use.

### 4.2 Browse and read

- The repository shows as a tree of folders and documents. A filter box narrows it by name.
- Tapping a document shows it as a formatted page. Where the document has an image, the page shows the image's description and says that images are not shown yet.
- Some websites made from documents keep settings at the top of a file, between two lines of dashes. The page shows them in a closed box, **Document settings**. In the editor they are part of the text.
- Mermaid diagrams, which are written as text in the document, show as diagrams. If one cannot be drawn, the page shows its text and says so. In the editor they are edited as text, and Preview shows the diagram.
- A link to another document in the repository opens it in the app. Other links open in a new browser tab. A link to a file the app does not show opens that file on GitHub.
- On a phone, the tree and the document are separate screens. On a wide screen they sit side by side.

### 4.3 Edit and save a document

1. The person taps **Edit** and types. The app keeps a copy of the text in the browser every two seconds.
2. **Save** publishes it: it becomes the version everyone reads. Ctrl+S, or Command+S on a Mac, does the same. The document stays open, and the person can keep typing during and after a save.
3. **Close** leaves the document. If there are changes that are not saved, the app asks "Do you want to save your changes?" with **Save**, **Don't save** and **Cancel**. Going to another document or to the repositories asks the same. **Save** closes the document only if saving worked. **Don't save** deletes the changes. Closing the browser tab shows the browser's own warning, which phones do not always do.

Text that is not published is kept only on the person's own device. The app says so in the editor. It is in the browser's local storage, so it is there only in that browser. It is deleted when the person saves, chooses **Don't save** or **Delete changes**, or signs out.

If saving just failed, the document has changed (section 4.5), or the person is offline, the question on closing offers **Keep for later** in place of **Save**. It closes the document and keeps the text in local storage.

If the person closes the app and comes back on that device, their text is still there, and the tree marks the document **Not saved**. Opening that document shows the version everyone reads, with **Continue editing**. When the person opens Wordwell, a message at the top lists every document with changes that are not saved and when each was last changed, with **Continue editing** and **Delete changes**. It stays until they save or delete the changes, and is hidden while they edit. For a repository they can no longer open, the repository list offers **Copy text** in place of **Continue editing**.

A person can go to another document while a publish is under way. It finishes in the background. If they have opened the same document again by then, what they typed since stays, and continues from the version that was just published.

Text is kept separately for each person who signs in on a device, and is not shown to the others.

A document can be open for editing in one tab of a browser at a time, because tabs share the text in local storage. In a second tab, **Edit** says that the document is already being edited in another tab. It can be edited there once the first tab closes the document.

A browser can delete what a site has stored. Safari does this when a site has not been used for a while. The app asks the browser to keep the text, and adding the app to the home screen helps. The guide tells people to save work they want to keep.

The editor has Write and Preview views, and find and replace.

A document that is not saved as UTF-8, the usual way of storing text, can be read but not edited. Publishing it would damage it.

**When a publish cannot be done.** Some problems pass, such as a lost connection or GitHub not responding. For those the person sees **Try again**. Others need an owner or admin of the repository to act: new rules Wordwell cannot work with, lost write access, or an archived repository. For those the person sees:

> **Your changes could not be saved**
> They are still here, on this device. Send the message below to an owner or admin of this repository so they can fix it.
> [message] **Copy**

The screen names who to contact: the account that owns a personal repository, or, for an organization's repository, the organization's owners or the repository's admins. The message is written for them. It names the repository, the document's path and the time, explains what Wordwell needs, says what they can do, and ends with GitHub's own reason. For new rules it says:

```
Wordwell could not save a change to <owner>/<repository>.
Document: <path>
Time: <date and time, UTC>

This repository now has rules that Wordwell cannot work with. Wordwell
saves changes directly, or through pull requests that need no
approvals and no checks. It cannot wait for approvals or checks.

To keep using Wordwell with this repository, remove the approval and
check requirements for its main branch in the repository's settings on
GitHub. Otherwise, tell the people using Wordwell that this repository
cannot be used with it.

GitHub said: <GitHub's reason>

The person's changes are safe in Wordwell on their device.
```

For lost write access it says "This person no longer has permission to change this repository. To let them save again, give them write access on GitHub." For an archived repository it says "This repository is archived, so nothing can be saved to it. To use it again, unarchive it on GitHub." The message never contains the document's text, a token or anything else secret.

### 4.4 Seeing who is editing

When a person taps Edit, other people who open the repository in Wordwell see "Being edited by" with the person's name and the time, in the tree and on the document.

When someone taps Edit on a document that another person is editing, the app says who and since when. They can go back or edit anyway. The second person's own notice starts when they choose to edit anyway. It is a warning and not a lock, because a person who forgets to finish would block everyone else.

The notice goes away when the person publishes, discards, or leaves without changing anything, and when updating their copy leaves nothing to save. It also goes away after 7 days without typing. The person's text is not affected. If the person types again after saving, the notice comes back.

A person has one notice for each document, also when they edit it on two devices. They do not see their own. A new document has no notice until it is saved, because nobody else can see it.

The app looks for notices when a repository or document is opened, when the person comes back to the app, and every two minutes while it is on the screen. If notices cannot be stored or read, editing still works.

### 4.5 When the document changed in the meantime

The app checks for a newer published version when a person comes back to unpublished changes and when they publish. Coming back means opening the changes again, or returning to the tab after 5 minutes or more. If there is one, the person sees:

> **This document changed while you were away**
> Ana updated it on March 3. Your changes are safe.
> **Update my copy** · **Not now**

**Not now** leaves the person's text as it was. Save asks again.

**Update my copy** puts the person's changes into the latest version. There are two results:

- **The changes are in different places.** "Your copy is up to date. Your changes don't affect anything Ana changed. Both are in your document now."
- **Both changed the same place.** "You and Ana both changed 2 places. Choose what to keep in each one." Each place shows both versions, with **Keep mine**, **Keep Ana's** and **Keep both**. The places are shown one at a time. **Keep both** puts the person's own version first.

The app compares whole lines. Changes to the same line, or to lines next to each other, count as the same place. If GitHub no longer has the version the person started from, the app cannot tell what each person changed, and the person chooses between the two texts.

If the newer version is the person's own, from another device, the app says "You saved another version of it" and offers **Keep the saved version**. It offers the same when GitHub does not know who made the change.

Nothing is published until the person taps Save. The person can stop at any point and still has the text they started with. After an update, undo does not go back past it, so it cannot take out the other person's changes.

If the document was moved, renamed or deleted in the meantime, the app says so. The person can save their text as a new document or keep it for later.

### 4.6 Create a document

The person taps **New document**, gives a title and picks a folder. The file name is made from the title and can be changed. A name that already exists in that folder is not accepted, even if it differs only in capital letters. Nor is the name of a document the person has unpublished text for on that device. The title becomes the document's first heading. From there it works like editing.

### 4.7 Rename, move and delete a document

Each action asks for confirmation, names the document, and is published as soon as it is confirmed. A deleted document stays in the repository's history, and the repository owner can restore it in GitHub.

- **Rename** and **Move** also update links (section 4.9). A renamed document can keep the ending it has.
- **Delete** first lists the documents that link to it, in the question that asks for confirmation. It does not change them.

The actions are behind **Rename, move or delete** on the open document. They are not available while the person has unpublished changes to the document on that device. If someone else is editing it, the app says who before the person confirms.

Rename and Move take the newest version of the document along, even if someone else just changed it. Delete works only on the version the person sees. If the document changed after they opened it, the app says so, shows the newest version and deletes nothing.

If the connection drops before the answer to an action arrives, the action may have worked. When the person tries again, the app looks at the repository. If the action had worked, it says that it is done, and not that the item is missing.

### 4.8 Folders

- **New folder** creates a folder inside the current one. Git cannot store an empty folder, so the app adds a hidden file, `.gitkeep`.
- **Rename folder** renames it with everything inside. If it holds files the app does not show, the app says how many before the person confirms, and warns that other things can depend on the folder's name, such as a website or a program. Links are updated (section 4.9).
- **Delete folder** works only when the folder is empty. If it holds files the app does not show, the app says so and does not delete it.

**New folder** is at the top of the tree. The **⋯** button next to a folder offers all three. Renaming a folder is not available while the person has unpublished changes, on that device, to a document inside it. If someone else is editing a document inside it, the app says who and which document before the person confirms.

Each action is published as soon as it is confirmed. What someone else adds to a folder at the same moment moves along with a rename, and stops a delete.

Git does not keep a folder with nothing in it. So a folder that was not made in the app disappears when its last document is moved or deleted.

### 4.9 Links and images when something moves

When a document or folder is renamed or moved, the app updates:

- links and images inside the moved documents
- links to them in other documents

An image here is the markdown that points to an image file in the repository. Showing images in documents comes after version 1.0 (section 4.10).

It changes only the link address, and only when the address points to a file or folder that exists in the repository and would stop working. Addresses in code, in code examples and in comments are not changed. Links and images written as HTML are updated too. The move and the link updates are published together as one change, and the app says how many documents were updated.

Links it cannot work out are left alone and listed for the person after the move, with **Copy the list**:

- a link in a moved document that does not lead to a file in the repository, if the move changes what it means
- a link to a moved document without its ending, as some websites made from documents use
- the full web address of a moved file in this repository on GitHub, because it can be for another branch. An address of one fixed old version keeps working and is not listed
- several addresses in one, as in the HTML attribute `srcset`
- a link in a document that is not saved as UTF-8, because changing it would damage it

Finding links means reading every document. The app shows how many it has read. It keeps them in memory while the repository is open, so the next time it reads only what changed. If someone publishes something while it works, it starts again from the new version, up to five times. Nobody's text is replaced.

Documents that the app does not show, in folders whose names start with a dot, are not read or changed. A repository that is too large for GitHub to list in full is not searched for links. The app says so before the person confirms.

Unpublished text on someone's device is not changed. If a document that someone is editing gets new links, they see that it changed when they save (section 4.5).

### 4.10 Images (after version 1.0)

Images will show in documents, including in private repositories. They will load only through the service.

While editing, a person can add an image by picking a file, taking or choosing a photo, pasting, or dragging it in.

- PNG, JPEG, GIF and WebP are accepted. SVG is not, because it can carry scripts.
- The browser resizes an image to at most 2,000 pixels on its longest side and saves it again. This also removes the location data that phones add to photos. GIF files are uploaded unchanged. The limit after resizing is 5 MB.
- The app suggests a folder for the image: the one this document's images are already in, or else the one that holds most of the repository's images. If the repository has no images, it suggests the document's own folder. The person can choose another folder, and the app remembers the choice for that repository on that device.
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

- Svelte 5, TypeScript and CodeMirror 6, reusing code from version 0.1 where it fits. `node-diff3` compares versions of a document, in the browser. The editor loads when a person first edits. It is in a shadow root, where the content security policy allows its styles.
- `@lezer/markdown`, which CodeMirror also uses, finds links and their exact places in a document's text. It loads when something moves or is deleted.
- `marked` and DOMPurify render documents. Mermaid draws diagrams in the browser, and loads only when a document has one. Its license (MIT) and the notices for the code it includes are shipped with the app.
- A web app manifest and icons let people add the web app to a phone's home screen or a computer. This is not the desktop app (section 9). There is no service worker, so the browser keeps no documents for offline use. The only text it keeps is the person's own unpublished text (section 4.3).
- The user guide is a page of its own, `/guide`. It can be read without signing in and is linked from the sign-in screen, the repository list and every repository. It opens in a new tab, so text being edited stays open.
- The privacy policy is also a page of its own, `/privacy`. It can be read without signing in and is linked from the sign-in screen and the repository list. It says what is stored, for how long and how to remove it. It changes together with what the service stores.

### 5.2 Service

The service signs people in, passes requests to GitHub and serves the web app. It runs on Cloudflare Workers. It stores sessions, tokens, each session's repository list, and who is editing which document. It stores no document text.

Who is editing is kept in one Durable Object for each repository, named by GitHub's number for it, so a new repository with the same name does not get the old notices. It holds each person's GitHub number and name, the document's path, and when they started and last typed. Each notice is deleted when it ends.

Sessions are kept in Durable Objects, one for each session. GitHub accepts each token renewal code once, and a Durable Object makes sure only one renewal runs at a time.

There is one route for each action in section 4 and no general pass-through to GitHub.

It must work on Cloudflare's free plan: 10 milliseconds of processing and 50 outside requests for each request. So the browser finds and changes links. The service passes GitHub's answers with the documents on without reading them, and takes changed documents in small groups.

### 5.3 GitHub App

- One GitHub App, `wordwell-page`, is used by production and local development.
- It is registered as public, because a private one can be installed only on the account that owns it.
- Permissions: Contents read and write, Pull requests read and write, Metadata read. Pull requests are only for repositories that require them (section 3.3).
- **Request user authorization during installation** is off, so that every sign-in starts from the app and is checked.
- **Setup URL** is `https://wordwell.page/`, with **Redirect on update** on, so GitHub sends people back to Wordwell after they add repositories (section 3.1). GitHub adds the installation's number to the address. The service does not trust it: it must be one of the person's own installations, from GitHub's answer to their own sign-in.

### 5.4 GitHub calls

| Action | GitHub call |
|---|---|
| Adding a repository | The browser opens `https://github.com/apps/wordwell-page/installations/new`. GitHub sends the person back to the Setup URL |
| Repository list | `GET /user/installations`, then `GET /user/installations/{id}/repositories`. Rules checks that do not fit in one request continue in the next |
| Rules check | `GET /repos/{o}/{r}/rules/branches/{branch}` for rulesets, and `refUpdateRule` in GraphQL for older branch protection. A 403 asking for a paid plan means no rulesets |
| Check that the person can still publish, when they start a change | `GET /repos/{o}/{r}` for `permissions.push` and `archived`, and `refUpdateRule` in GraphQL for `viewerCanPush`, so branch protection that now leaves them out is caught too. The rules check also runs again |
| The latest version, before a publish | One GraphQL query: the branch's last commit, what is in the document's folder, and the merge methods the repository allows |
| Tree | `GET /repos/{o}/{r}/git/trees/{sha}?recursive=1` |
| Read a document | `GET /repos/{o}/{r}/contents/{path}` in the raw format. The default format has no content for files over 1 MB |
| Tell a missing document from lost access | `GET /repos/{o}/{r}`, when GitHub answers 404 for the tree or a document. If the default branch has changed, the person is asked to tap Refresh |
| Check for a newer version | Read the document and compare its identifier. If it is different, `GET /repos/{o}/{r}/commits?path={path}`, for who changed it and when |
| Show who is editing, or start editing | `GET /repos/{o}/{r}`, to check that the person can still open the repository |
| Get the version an edit started from | `GET /repos/{o}/{r}/git/blobs/{sha}` |
| Publish, and every action in 4.7 and 4.8 | `POST /git/trees`, `POST /git/commits`, then `PATCH /git/refs/heads/{branch}` without force. One commit for the whole action. Files are moved by their identifiers. A renamed folder is moved as a whole, so it takes the same few requests however many files it holds |
| Find links, before a move or a delete | The tree, as above, then one GraphQL query for the text of up to 100 documents at a time. A text that GitHub shortened or converted is read again with `GET /repos/{o}/{r}/git/blobs/{sha}` |
| Store the documents with new links | `POST /git/trees` with up to 100 texts at a time. This changes nothing in the repository until the commit for the move names them. The move is refused if the branch is no longer at the commit that the links were read from |
| Publish the first document in an empty repository | `PUT /repos/{o}/{r}/contents/{path}`. The other calls need a branch that exists |
| Publish through a pull request | The same commit, then `POST /git/refs` for a temporary branch, `POST /pulls`, `PUT /pulls/{n}/merge` with a merge method the repository allows, and `DELETE /git/refs/heads/{temporary}`. If the merge is refused, the pull request is closed and the branch deleted |

GitHub refuses the last step of a publish if the default branch has changed since the app looked. A merge is different: GitHub combines the two versions without asking. So the service looks at the branch again just before it merges. Another publish in the instant between the two could still be combined. When the branch has changed, the app starts again from the latest version. If the document itself changed, section 4.5 applies.

If the published document is already exactly what the person typed, a publish succeeds without adding anything. So trying again after a lost answer does not publish twice.

If the person types more after a lost answer and saves again, the service finds a version the edit did not start from. The app then gets the document. If it is exactly what this person sent and had no answer for, the app continues from it and saves once more. Anything else is someone else's change, and section 4.5 applies.

The browser remembers which version an edit started from. **Update my copy** compares that version, the person's text and the latest version.

Each commit message is `Docs: <action> <path>`, for example `Docs: update docs/guide.md` or `Docs: rename folder docs to manual`. A pull request has the same text as its title, cut off after 256 characters, which is GitHub's limit. The commit keeps all of it. Commits are recorded under the signed-in person's GitHub account.

## 6. Security requirements

Sign-in and sessions:

- The GitHub token never reaches the browser. The browser holds a session cookie with a random identifier and nothing else.
- The cookie is HttpOnly, Secure, SameSite=Lax and uses the `__Host-` prefix.
- Sign-in uses the `state` value and PKCE, which check that the browser finishing sign-in is the one that started it.
- Stored tokens are encrypted with a key held in the host's secret storage.
- GitHub tokens last 8 hours and the service renews them. If a renewal fails, the person signs in again and their text is kept.
- Signing out deletes the session on the service. It also removes that person's unpublished text kept in that browser, after a warning if there is any.

Requests:

- Every route that changes something checks the request origin and requires a custom header, which blocks requests forged by other sites.
- Every route except sign-in checks that the repository is in the person's list before it calls GitHub.
- Every change is refused by the service if the repository is read-only for the person or cannot be used (section 3.3).
- The service checks every path. No part of a path may be empty or start with a dot. This also refuses `..`, which means "the folder above". Two dots inside a name, as in `notes..md`, are allowed. It must end in one of the markdown endings in section 2. Folder actions may also write `.gitkeep`, and renaming a folder may move the other files in it. The documents whose links change with a move get the same check, each one.
- The app writes only to the default branch, and to temporary branches named `wordwell/<random>` for pull requests, which it deletes once merged or refused. It never forces a change.
- Who is editing is shown only to people who can open that repository. The service checks this with GitHub each time.
- Requests are rate limited: by network address, before a session is looked up, and then by session.

Browser:

- A strict content security policy. Scripts, and the web app manifest, load only from the app's own address.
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
- **Large repositories.** A repository with 2,000 documents loads and filters without a visible delay.
- **Tests come with each change** and run on every pull request, with type checks, lint and a dependency check. Service routes are tested with GitHub's answers simulated. Before version 1.0.0, and before a release that changes saving, moving or sign-in, the main actions are tried by hand on the live site, on a phone and a computer. This uses two test repositories: one that saves directly and one that requires a pull request.

## 8. Problems and messages

| Situation | What the person sees |
|---|---|
| Session expired | The sign-in screen. Their text is restored after sign-in |
| Access to a repository removed | "You no longer have access to this repository." It leaves the list |
| Document no longer there, for example from an old link | "This document is no longer here. It may have been moved, renamed or deleted." The tree is updated |
| Adding a repository | Before GitHub opens: "You need to be an owner or admin of the repository to add it." |
| Repository cannot be used | When it is added: "This repository cannot be used with Wordwell because it has rules that prevent saving to it. Wordwell works with repositories that allow saving directly, or through pull requests that need no approvals and no checks.", with a link to remove it on GitHub. It never appears in the list and cannot be opened |
| Not an owner or admin, so GitHub sent a request instead | "GitHub sent your request to the organization's owners. The repository appears here after they add it." |
| Added repositories not found | "Wordwell could not find the repositories you just added. Tap Refresh to see your list." |
| Some repositories could not be checked or listed | "Some repositories could not be checked. Tap Refresh to try again." The rest are listed |
| Opening a repository that could not be checked | "This repository could not be checked. Tap Refresh to try again." |
| Read-only access | "Read-only" in the repository list and on the repository's screens. Documents open. No action that changes the repository is shown (section 3.2) |
| Write access lost since the list was fetched | On tapping Edit or another change: "You can no longer change this repository. You can still read it." The editor does not open |
| Offline | Save is off, with a short note. Typing continues |
| Saving fails for a reason that passes | A message with **Try again**. The text stays in the editor |
| Saving refused: new rules, lost write access or archived repository | "Your changes could not be saved", with a message to copy and send to an owner or admin of the repository (section 4.3). The text stays in the editor and on the device |
| Document changed in the meantime | Section 4.5. If the newer version cannot be fetched, or is not saved as UTF-8: "This document changed while you were editing, so your changes were not saved. They are still here, on this device.", with **Copy my text** |
| Document moved, renamed or deleted in the meantime | "This document is no longer here", with **Save as a new document**, **Keep for later** and **Copy my text** |
| Someone else is editing the document | On tapping Edit: who and since when, with **Go back** and **Edit anyway** |
| Document open for editing in another tab | On tapping Edit: "You are already editing this document in another tab of this browser. Continue there, or close it there and try again." |
| Name of a new document taken by someone else | "A document with this name is already in this folder. Choose another name.", with a way to change it and keep the text |
| Renaming, moving, deleting or creating a folder is refused: new rules, lost write access or archived repository | "This could not be done, and nothing was changed.", with a message to copy and send to an owner or admin of the repository |
| Someone else kept saving while something was renamed or moved | "Someone else saved something at the same moment, so nothing was changed. Try again." |
| Links that could not be updated after a move | "Some links were not updated", with the documents and the addresses, and **Copy the list** |
| Renaming, moving or deleting a document, or renaming a folder, in a repository too large to list | "This repository is too large for Wordwell to look for links.", and that links can stop working |
| Document changed after the person opened it, and they delete it | "This document changed after you opened it, so it was not deleted. Read the latest version first. You can delete it after that." The newest version is shown |
| Folder no longer there | "This folder is no longer here. It may have been renamed or deleted." The tree is updated |
| Deleting a folder that is not empty | What it holds, and how many files that Wordwell does not show |
| Name of a folder already in use, also by a file the app does not show | "Something with this name is already in this folder. It can be a file that Wordwell does not show. Choose another name." |
| Document not saved as UTF-8 | On tapping Edit: "Wordwell can show this document but not edit it, because its text is not saved as UTF-8." |
| The browser will not keep a copy of the text | "This browser could not keep a copy of your text. Save it, or copy it somewhere safe, before you leave this page." The question on closing says the text is lost if they don't save, and there is no **Keep for later** |
| Repository too large to list completely | "This repository is too large to show in full" |
| More repositories than one request can list | "You can open more repositories than Wordwell can list at once. Remove the Wordwell GitHub App from repositories you no longer use, then try again." |
| Too many requests | "GitHub is asking us to slow down. Try again in a minute." |

## 9. Installed apps

The web app comes first. Installed apps are planned after it, and should share its screens and behavior.

- The desktop app, version 0.1.3, stays in this repo. Its installers cannot be downloaded until it is brought up to date (#16). It gets no new features until the web app is in use. It works differently: for example, it publishes with pull requests.
- Nobody relies on the desktop app until it is brought up to date (#16). Until then, keeping it working is not a concern for web app work.
- The desktop app has its own GitHub App. A repository needs the new GitHub App, `wordwell-page`, to be used in the web app.
- The screens are built so that an installed app can reuse them.

## 10. Before version 1.0.0

- Usage limits suited to public use are in place.
- The privacy policy is published. Email to the address in it, and to the support contact, arrives. The support contact, `support@wordwell.page`, is on the sign-in screen, in the repository list and in the guide.
- Full testing is complete and the release is approved.

## 11. Build order

Done:

- [#1](https://github.com/marycamacho/gh-document-editor/issues/1) Service base: hosting, sign-in and automated checks
- [#2](https://github.com/marycamacho/gh-document-editor/issues/2) Repository list and adding a repository
- [#3](https://github.com/marycamacho/gh-document-editor/issues/3) Browse and read documents
- [#4](https://github.com/marycamacho/gh-document-editor/issues/4) Edit, create and publish a document
- [#5](https://github.com/marycamacho/gh-document-editor/issues/5) See who is editing, and catch up when a document changed
- [#6](https://github.com/marycamacho/gh-document-editor/issues/6) Rename, move and delete documents and folders
- [#15](https://github.com/marycamacho/gh-document-editor/issues/15) Keep links and images working when something moves. It is released together with #6, because without it moving a document can break its links
- [#8](https://github.com/marycamacho/gh-document-editor/issues/8) Add to home screen, and user guide

To complete version 1.0.0, in this order:

1. [#9](https://github.com/marycamacho/gh-document-editor/issues/9) Security review and manual test
2. [#10](https://github.com/marycamacho/gh-document-editor/issues/10) Release version 1.0.0

After version 1.0.0:

- [#7](https://github.com/marycamacho/gh-document-editor/issues/7) Images in documents
- [#16](https://github.com/marycamacho/gh-document-editor/issues/16) Bring the desktop app up to date

## 12. Decisions

1. **Version number.** Test releases use numbers below 1.0.0. A release of the web app is tagged `web-v<number>` on `main`, for example `web-v0.9.0`, and a test release is marked as a pre-release on GitHub. Tags that start with `v` belong to the desktop app and build its installers. *Changed January 2, 2027.*
2. **Host and address.** Cloudflare Workers, at `wordwell.page`.
3. **Who can use the service.** Anyone with a GitHub account. *Changed December 31: there is no list of allowed owners during testing.*
4. **Expiring tokens.** Yes.
5. **How long a person stays signed in.** 30 days after last use.
6. **Name.** Wordwell. The GitHub App is `wordwell-page`.
7. **Links when a document moves.** Updated by the app. Delete only warns. *Changed December 31.*
8. **Notice that someone is editing a document.** Yes, as soon as they tap Edit. It is a warning and not a lock.
9. **Images.** After version 1.0. *Changed January 1, 2027.* When they are added: resized to 2,000 pixels, with a 5 MB limit, in a folder the person can choose.
10. **Installed apps.** The desktop app is kept and brought up to date after the web app is in use. *Changed January 1, 2027.*
11. **Publishing.** To the default branch, directly, or through a pull request that Wordwell opens and merges at once where the repository requires one. *Added December 31. Changed January 1, 2027.*
12. **Repositories with rules that prevent publishing.** Repositories that require approvals or passing checks, or that otherwise stop both ways of publishing, are not supported. They never appear in the list and cannot be opened, even to read. Where branch protection only limits who can publish, the people it leaves out can read but not edit. The app shows the reason when the repository is added: it has rules that prevent saving to it. *Added December 31. Changed January 1, 2027.*
13. **Repository settings file.** None. *Added December 31.*
14. **Drafts.** None. Text that is not published stays on the person's device. *Added December 31.*
15. **A document that changed in the meantime.** The person updates their copy and chooses only where both changed the same place. *Added December 31.*
16. **Diagrams.** Mermaid diagrams show in documents from the first release. *Added January 1, 2027.*
17. **The word for a repository.** The app says "repository", as GitHub does. It no longer calls them libraries. It is the only git word the app uses: branch, commit, merge, pull request and the others stay out (section 2). The message for a repository that cannot be used (section 8) also says "pull requests", because the owner or admin reading it needs to know which rule to change. *Added January 1, 2027.*
18. **Adding a repository.** Owners and admins of a repository can add it, as GitHub allows. It starts in Wordwell, which says an owner or admin is needed and opens GitHub. GitHub sends the person back, and Wordwell checks the rules then. *Added January 1, 2027.*
19. **When a publish cannot be done.** The text is kept, and the person gets a message to copy and send to an owner or admin of the repository, saying what Wordwell needs and what they can do. *Added January 1, 2027.*
20. **Read-only access.** The app knows each person's permissions. A repository they cannot publish to is marked "Read-only" in the list and on its screens, which offer no way to change it. The app checks again with GitHub when they start a change. *Added January 1, 2027.*
21. **Markdown file endings.** Every ending GitHub treats as markdown is shown and opened. New documents are named with `.md`. *Added January 1, 2027.*
22. **Saving.** The app works like a word processor. The person saves with a button or the keyboard, and saving publishes at once. Nothing is published by itself while they type. Closing a document with changes asks whether to save them. A copy is kept in local storage for when saving fails, or the tab closes or crashes. The app says "save" and not "publish". *Added January 1, 2027.*
