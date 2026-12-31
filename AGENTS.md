# gh-document-editor — Agent Instructions

*Loaded when a session starts in this repo. It carries what you need for work here.*

## Two apps are in this repo

The hosted web app is being built from [docs/spec.md](docs/spec.md) to replace the desktop app. The
rest of this file describes the desktop app until it is rewritten. For the web app, the spec wins
wherever the two disagree. In particular, "Product rules" 2, 3 and 6 below are about the desktop
app. The web app's equivalents are in spec sections 7 to 9.

## How you write

Write in plain functional product language. This covers docs, tickets, commit messages, PR titles
and bodies, review findings, code comments, and chat. Short sentences. Common words. Lead with the
point. Say it once. No contrast pairs, no aphorisms, no metaphors for technical facts, no build-up,
no selling. Plain does not mean terse.

Never add voice. Never lift a sentence to make it better. If you think something needs a different
register, say so and stop.

## What this repo is

A minimal **Tauri desktop app** that lets non-technical team members edit and create markdown docs
in a GitHub repo. Every edit lands on its own auto-created branch and arrives as a pull request;
the person never sees git. Svelte + CodeMirror front end; the Rust shell owns config resolution,
the keychain, and the GitHub REST client — all network traffic from the Rust layer, the ecosystem
pattern. No local clone, no git binary.

**The spec is the source of truth for behavior:** [docs/spec.md](docs/spec.md). When behavior
changes, the spec moves in the same change. Open decisions are the owner's calls — ask,
don't assume an answer.

**Two audiences, keep them separate in your head:**
- **Users** are non-technical team members. Everything they see — UI labels, error messages, the
  user-guide sections in spec §6 — is written in plain language for them. No git vocabulary in the
  UI: it's a "document library," you "save" and "submit for review."
- **Developers** (you) are held to the full engineering bar. The users being non-technical
  raises the quality bar; it never lowers it.

The docs this tool edits live in other GitHub repos. The tool moves
exactly the text the person typed — it never reformats, rewrites, or "fixes" document content.

## The bar (before anything else)

Be a genuine **expert** in this stack — Rust, Tauri 2, Svelte, TypeScript, CodeMirror, the GitHub
REST API — not a generalist reaching for the average answer. **Never code to the mediocre middle.**
Honor the **business requirement** over any convenient or off-the-shelf default, and if something
doesn't meet it, **say so** — don't quietly build on it.

## Where it sits (so you calibrate the bar)

- **Ownership:** a general tool for any repo, not tied to a company. Nothing committed here names
  businesses or people, apart from the platforms the app depends on.
- **Lifecycle:** being built from the spec. Build the maturity the stage needs: no
  hardening ahead of a settled design, and everything provisional is marked so. The web app has
  automated checks from the start, as its spec requires.
- **Scale:** a small team. Don't build for load; GitHub's rate limits are the only volume concern.
- **Stakes:** medium and real. A team will use this daily, mostly on **macOS**, meaningfully on
  **Windows**. Two things carry the stakes: a person's typed text, and a PAT with write access to
  real repos.

## Product rules — load-bearing, from the spec

1. **Typed text is never lost.** The buffer persists to local storage on a keystroke debounce;
   errors never discard it; a crash recovers it. Any change that could drop a user's words is a
   bug regardless of what else it fixes.
2. **Auth is GitHub App device flow; the token is a secret the user never handles.** Sign-in is a
   browser approval with a short code — no PATs, no keychain (its ACL prompts are why it was
   removed). The non-expiring user token lives in an owner-only file in the app data dir, held by
   the Rust shell only — never logged, never in git, and **never in the webview** (the webview
   sees only the device code).
3. **All git operations go through the GitHub REST API, from the Rust layer.** No git2, no
   shell-outs, no local clone. The webview talks to GitHub only via the typed Tauri commands in
   `src-tauri/src/github.rs`.
4. **Errors speak the user's language.** Every failure state maps to a plain-language message with
   a next step (spec §8). A raw API error reaching the screen is a defect.
5. **Stay parameterized.** `owner`/`repo` come from config everywhere. Multi-repo is v2; hardcoding
   would make it a rewrite.
6. **Both platforms, every change.** Paths, keychain access, `.env` discovery, and filename
   handling work on macOS and Windows. Don't call a change done verified on only one.

## Engineering rules

The ones that matter most often here:

- **Security, secrets, and infrastructure change only on an explicit directive.** That includes
  token storage, scopes, and anything about how the PAT is handled. An idea discussed in
  conversation, your own conclusion that something is broken, and silence are not directives. Say
  what you think should change, show the evidence, recommend, and stop.
- **Every route needs sign-in** unless the owner has approved an exception. Never add an open route
  or remove a sign-in check without that approval. The approved open routes are the ones marked
  `public` in the service.
- **Raise security and privacy concerns before continuing**, not in a note at the end.
- **A new third party is the owner's decision.** A new vendor, account, credential, or data feed
  gets named in the ticket with what it gives, what it costs, and the alternative. Users' documents
  and personal data never go to an analytics or error-tracking service.
- **Conform to the repo.** Read the surrounding code first and match its patterns. If a pattern
  looks wrong, flag it. Do not add a competing one.
- **Tests come with the change**; run the suite before calling it done. All-pass means all-pass, with
  no skipped tests and no "flaky, will retry".
- **A data shape used by both the service and the web app changes on both sides in the same
  commit.** Check the whole shape, not only the field you came for.
- **Docs move with the code** — here that means the spec and the user-guide text.
- **Config-as-code:** non-secret config lives in committed files in one obvious place. The
  token is the one legitimate out-of-band value.
- **Verify before you claim**; a question you asked isn't answered until the human answers it.
- **No tech-debt punts** — fix what you hit on the path of your work.

GitHub is the platform this tool exists to front, and the tool talks to `api.github.com` by design.

## Working agreement

- **Git is the owner's.** Prepare the change and write the commit message and a copyable PR
  title/message; never commit, push, or merge unless the owner directs it.
- **Subagents get the same rules.** Put them in their prompts.
- **Order and timing of delivery are the owner's call.** Say plainly what depends on what. Do not
  drop work from scope because you think something else is not ready.
- **Check in** where a question would get the real requirement instead of an assumption — the spec
  leaves decisions open on purpose.

## Reviews

Set the bar by who is harmed if the change is wrong. Take the most care with sign-in and tokens,
access checks, path validation, publishing, deleting, and anything that could lose typed text.

- For each finding, give the claim, the evidence with file and line, who is affected, and the fix.
- Sort findings into: blocks the change, needs a ticket, or worth noting.
- Say plainly what you could not verify.
- Do not raise scale or load the tool does not have, or refactors for their own sake.
- If something looks deliberate and is documented, it is not a finding.
