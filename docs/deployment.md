# Setting up and deploying the service

Cloudflare builds the service from GitHub and deploys it to `https://wordwell.page` when a pull
request is merged into `main`. Everything here works on the free plans of GitHub and Cloudflare, as
long as the repository is public.

| | Local | Production |
|---|---|---|
| Address | `http://localhost:8787` | `https://wordwell.page` |
| Settings | `.dev.vars` | `wrangler.jsonc` |

There is no hosted test version. Cloudflare's Worker Previews can add one later.

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars
```

Fill in the two secrets in `.dev.vars`, using a client secret from the GitHub App. Git ignores
this file. Then run `npm run service:dev` and open <http://localhost:8787> in Chrome or
Firefox. Safari does not keep secure cookies on `localhost`.

`service:dev` builds the web app once. To rebuild it as you edit, also run
`npm run web:build -- --watch` in a second terminal, and reload the page after a change.

Before opening a pull request, run `npm run checks`. GitHub runs the same checks.

## First-time setup

### 1. GitHub App

One GitHub App, `wordwell-page`, is used by production and local development. Register it at
**GitHub → Settings → Developer settings → GitHub Apps**.

| Setting | Value |
|---|---|
| Homepage URL | `https://wordwell.page` |
| Callback URLs | `https://wordwell.page/auth/callback` and `http://localhost:8787/auth/callback`. Leave wildcard matching off. GitHub may label this field as a redirect. It is not the Setup URL |
| Expire user authorization tokens | On |
| Request user authorization (OAuth) during installation | Off |
| Setup URL | `https://wordwell.page/` |
| Redirect on update | On |
| Enable Device Flow | Off |
| Webhook → Active | Off |
| Repository permissions | Contents: read and write. Pull requests: read and write. Metadata: read-only |
| Where can this GitHub App be installed? | Any account |

GitHub allows one Setup URL, so after adding a repository during local development GitHub sends you
to production. To try the return step locally, open
`http://localhost:8787/?installation_id=<number>` yourself. The number is at the end of the
address of the installation's page on GitHub, under **Settings → Applications → Installed GitHub
Apps → Configure**.

The Client ID is in `wrangler.jsonc`. It is not a secret. The desktop app has its own GitHub App,
which this one does not affect.

### 2. Production secrets

Save both in a password manager. `SESSION_KEY` encrypts stored sign-ins. Changing it later signs
everyone out. These commands use the macOS clipboard.

```bash
npx wrangler whoami
npx wrangler secret put GITHUB_CLIENT_SECRET

openssl rand -base64 32 | tr -d '\n' | pbcopy
npx wrangler secret put SESSION_KEY
pbcopy < /dev/null

npx wrangler secret list
```

The first `secret put` asks to create the Worker. Answer yes.

### 3. Connect GitHub to Cloudflare

In the Cloudflare dashboard, open **Workers & Pages → wordwell → Settings → Builds → Connect**.

| Setting | Value |
|---|---|
| Repository | This one |
| Production branch | `main` |
| Build command | `npm run checks` |
| Deploy command | `npm run service:deploy` |
| Builds for non-production branches | Off |
| API token | Create new token |

Use a separate token for this Worker, so that changing another project's token cannot break its deploys.
Cloudflare creates and stores it.

If the page says the project is disconnected from your Git account, select **Manage** and give the
Cloudflare app access to this repository on GitHub. Merges do not deploy until that message is gone.
The first build starts with the next merge into `main`.

### 4. Protect the branches

In the repository on GitHub, open **Settings → Rules → Rulesets → New ruleset → New branch
ruleset**.

- Enforcement: Active. Targets: `main` and `dev`.
- Restrict deletions, and block force pushes.
- Require a pull request before merging, with 0 required approvals.
- Require status checks to pass: `checks`.

For `main`, allow only the **Merge** method. A squash from `dev` into `main` gives the two branches
different histories, which can cause conflicts later. For the same reason, leave **Require linear
history** and **Require branches to be up to date before merging** off.

### 5. Domain

In the Cloudflare dashboard, open the domain and turn on **SSL/TLS → Edge Certificates → Always Use
HTTPS**.

### 6. Email

Email to any address at `wordwell.page`, such as `support@` and `privacy@`, is forwarded with `URGENT: Wordwell` before its subject. There is no
mailbox. A small Worker in `mail/` does this, because Cloudflare's own forwarding cannot change a
subject. Keep the address it forwards to out of this repository.

```bash
npx wrangler email routing enable wordwell.page
npx wrangler email routing addresses create <your address>
npm run mail:deploy
npx wrangler secret put FORWARD_TO --config mail/wrangler.jsonc
```

Cloudflare sends a confirmation to your address after the second command. Nothing is forwarded until
you open its link. The last command asks for the same address. Merging into `main` does not deploy
this Worker.

### 7. Rate limiting rule

The service limits requests itself. One rule in Cloudflare also blocks bursts before they reach the
service. It is set in the dashboard, under **wordwell.page**, **Security**, **Security rules**:

- **Name:** `Limit service requests`
- **Expression:** `starts_with(http.request.uri.path, "/api/") or starts_with(http.request.uri.path, "/auth/")`
- **Count by:** IP address
- **Limit:** 100 requests in 10 seconds
- **Action:** block for 10 seconds

## Check a deployment

```bash
npx wrangler deployments list
curl -sI https://wordwell.page | head -1
curl -s https://wordwell.page/api/session
```

The last two show `200` and a signed-out message. Then sign in, reload, sign out and reload in a
browser.

## Number a release

Merging into `main` deploys but gives no number. After checking the deployment, create the release. For
a test release:

```bash
gh release create web-v0.9.0 --target main --prerelease --title "Wordwell web 0.9.0" --notes-file <file>
```

Do not use a tag that starts with `v`. Those build the desktop app's installers.

## Undo a deployment

```bash
npx wrangler rollback
```

Secrets and sign-ins are not affected. Revert the change on `main` too, or the next merge deploys it
again.
