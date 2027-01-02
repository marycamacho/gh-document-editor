# Wordwell

This repository holds two things:

- **The web app** and its hosted service, at `wordwell.page`. This is the one being developed. The
  spec is [docs/spec.md](docs/spec.md). Setup and deployment steps are in
  [docs/deployment.md](docs/deployment.md).
- **The desktop app**, version 0.1.3. It is not maintained at the moment and cannot be
  downloaded. See [Desktop app](#desktop-app).

To report a security problem, see [SECURITY.md](SECURITY.md).

## Web service

A Cloudflare Worker in `service/`, with its settings in `wrangler.jsonc`. It handles sign-in, the
repository list, and listing, reading, publishing and organizing documents. It also serves the web app, which is built from
`web/` into `web/dist/`.

| Piece | Where |
|---|---|
| Security rules applied to every request | `service/src/router.ts` |
| Sign-in and sign-out | `service/src/sign-in-routes.ts` |
| Calls to GitHub's sign-in endpoints | `service/src/github-auth.ts` |
| Signed-in sessions and token renewal | `service/src/session.ts` |
| Calls to GitHub's API, within the free plan's request limit | `service/src/github-api.ts` |
| Repository list, rules check, and the shared check every repository route uses | `service/src/repositories.ts` |
| Publishing a change, directly or through a pull request | `service/src/publish.ts` |
| Renaming, moving and deleting documents and folders | `service/src/organize.ts` |
| Who is editing which document | `service/src/editing.ts` |
| Listing documents and reading them | `service/src/documents.ts` |
| Types and path rules used by both the service and the web app | `shared/` |
| Screens | `web/src/App.svelte` and `web/src/components/` |
| Turning a document into a safe page | `web/src/lib/render.ts` |
| The text editor | `web/src/lib/editor.ts` |
| Unpublished text kept in the browser | `web/src/lib/drafts.ts` |
| Keeping a file's text exactly as it is | `web/src/lib/text.ts` |
| The message for an owner when a publish is refused | `web/src/lib/refusal.ts` |
| Mermaid diagrams | `web/src/lib/diagrams.ts` |
| Where links in a document go | `web/src/lib/links.ts` |
| Combining two people's changes to a document | `web/src/lib/merge.ts` |
| Finding links in a document's text | `web/src/lib/addresses.ts` |
| Keeping links working when something moves | `web/src/lib/move-links.ts` and `web/src/lib/repository-text.ts` |
| Page security headers | `web/public/_headers` |
| Forwarding email sent to `wordwell.page`, a Worker of its own | `mail/` |
| The user guide, at `/guide` | `web/guide.html` |
| The privacy policy, at `/privacy`. It has to match what the service stores | `web/privacy.html` |
| What a phone or computer needs to add the web app to its home screen | `web/public/manifest.webmanifest`, and the icons next to it. All the artwork is in `design/icons/` |

```bash
npm install
npm run service:check    # generate types and type check
npm run service:test     # tests, with GitHub mocked
npm run web:check        # type check the web app
npm run web:test         # web app tests
npm run lint
npm run service:dev      # http://localhost:8787, needs .dev.vars (see docs/deployment.md)
```

### Adding a repository

An owner or admin of a repository adds it from Wordwell:

1. **Add a repository** says that an owner or admin is needed and opens GitHub's page for the Wordwell GitHub
   App.
2. On GitHub, they choose the repository and confirm. GitHub lets only owners and admins do this.
3. GitHub sends them back to Wordwell (the App's Setup URL). Wordwell checks each repository's rules
   and reports what was added. A repository whose rules block publishing is not added, and they
   get a link to remove the App from it.

Wordwell checks after GitHub, not before, because it cannot see a private repository until the App
is installed on it. Everyone who can open an added repository on GitHub then sees it in Wordwell.
Details are in [docs/spec.md](docs/spec.md) section 3.

The checks run on every pull request, and on every push to `dev` and `main`
([.github/workflows/checks.yml](.github/workflows/checks.yml)).

## Known issues in the web app

- **A repository can leave the list without a reason.** If an owner or admin adds rules that Wordwell
  cannot work with, such as a required approval or check, the repository is no longer in the list
  after the next sign-in or **Refresh**. The list does not say why. Section 3.3 of the
  [spec](docs/spec.md) says which rules work.
- **There is no way to sign out another device from Wordwell.** For a device you no longer have, open
  **Settings → Applications → Authorized GitHub Apps** on GitHub and revoke Wordwell. This signs you
  out of Wordwell everywhere.
- **Signing out does not cancel the access on GitHub's side.** Wordwell deletes its stored copy of the
  GitHub token, and the token itself expires within 8 hours. To cancel it at once, revoke Wordwell on
  GitHub as above.
- **Unexpected errors are hard to trace.** The service's log says that one happened, and not where. If
  you report one, say what you were doing and when.

## Desktop app

> **Not available for now.** The installers were taken off the Releases page. The desktop app comes
> back when it has been brought up to date, after the web app's version 1.0.0
> ([#16](https://github.com/marycamacho/gh-document-editor/issues/16)). It works differently from the
> web app and uses a separate GitHub App. Its spec is
> [archived](docs/archive/spec-v0.1-desktop.md).

A small Tauri desktop app that lets non-technical team members edit and create markdown docs in a
GitHub repo. Every edit lands on its own auto-created branch and arrives as a pull request — the
person never sees git.

Setup guide for the desktop app, to send team members:
[docs/user-guide.md](docs/user-guide.md). Agent working rules: [AGENTS.md](AGENTS.md).

### Stack

- **Tauri 2** desktop shell (macOS + Windows + Linux). Rust owns window management, `.env` config
  resolution, sign-in + token storage, and the **GitHub REST client** (reqwest) — all network
  traffic runs in the Rust layer, and the token never enters the webview.
- **Auth:** GitHub App **device flow** — users approve once in the browser
  with a short code and stay signed in permanently (token expiration is disabled on the App).
  The token lives in an owner-only `auth.json` in the app data dir; no keychain, no OS prompts.
  One sign-in covers every library the App is installed on.
- **Svelte 5 + TypeScript + CodeMirror 6** front end in the webview, with HackMD-style
  Write / Split / Preview view modes. It talks to GitHub only through typed Tauri commands.
- **GitHub REST API** for everything git: branch, commit, PR. No local clone, no git binary.

### Run it locally

Prereqs: Node 20+, Rust stable, and on macOS the Xcode command line tools.

```bash
npm install
npm run tauri:dev            # opens the library set in .env
```

On first launch the app shows "Sign in with GitHub": a short code, approved once in the browser.
The library to open is set in a `.env` file (repo root in dev; see `.env.example`). The same file
can bypass sign-in with a `GITHUB_TOKEN`, or test another `GITHUB_APP_CLIENT_ID`.

### Develop

```bash
npm run test:run    # frontend unit tests (Vitest)
npm run check       # svelte-check type checking
npm run test:all    # frontend tests + cargo test
npm run tauri:build # desktop bundles (macOS/Windows)
```

### Release

Releases are built by GitHub Actions ([.github/workflows/release.yml](.github/workflows/release.yml)):

1. Bump `version` in both `package.json` and `src-tauri/tauri.conf.json` (keep them equal), commit.
2. Run `npm run preflight` — checks version consistency and Tauri crate/npm alignment, and prints
   the exact fix if something's off. (CI runs the same script plus the full test suite in a
   `verify` job before any build starts.)
3. Tag and push: `git tag v0.1.0 && git push origin v0.1.0`.
4. The workflow builds macOS (Apple Silicon + Intel, signed + notarized), Windows, and Linux
   (AppImage/deb/rpm) installers and attaches them to a **draft** GitHub Release — review it on
   the Releases page and publish.
5. Team members download from the repo's Releases page with their GitHub account.

macOS signing needs six repo secrets (listed at the top of the workflow file). To produce them:
export the **Developer ID Application** certificate from Keychain Access as a `.p12` with a
password, then `base64 -i cert.p12 | pbcopy` → `APPLE_CERTIFICATE`; the export password →
`APPLE_CERTIFICATE_PASSWORD`; the certificate's full name → `APPLE_SIGNING_IDENTITY`; your Apple
ID email, an app-specific password from appleid.apple.com, and the team ID → `APPLE_ID`,
`APPLE_PASSWORD`, `APPLE_TEAM_ID`. Windows builds are unsigned; users click through SmartScreen
("More info" → "Run anyway") on first launch.

The testable front-end logic lives in `src/lib/` (naming conventions, error mapping, tree
building, local drafts) with tests alongside. UI components are in `src/components/`. The Rust
side (`src-tauri/src/`) carries the GitHub client and has its own unit tests for the `.env`
parser, base64 handling, path encoding, and stale-session detection.

### Where things are

| Piece | Where |
|---|---|
| Branch/commit/PR naming (archived spec §3) | `src/lib/naming.ts` |
| GitHub API call map (archived spec §4) | `src-tauri/src/github.rs` (Rust client) + `src/lib/github.ts` (typed command wrappers) |
| Plain-language errors (archived spec §8) | `src/lib/errors.ts` |
| Draft persistence ("text is never lost") | `src/lib/localdb.ts` + autosave in `src/App.svelte` |
| Screens (archived spec §7) | `src/App.svelte` + `src/components/` |
| Sign-in (device flow) + token file | `src-tauri/src/auth.rs` |
| `.env` loading | `src-tauri/src/config.rs` |
