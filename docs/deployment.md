# Setting up and deploying the service

All commands run in a terminal, from the top folder of this repository.

There are two deployments. Each has its own GitHub App and its own secrets.

| | Test | Production |
|---|---|---|
| Address | `https://test.wordwell.page` | `https://wordwell.page` |
| Worker | `wordwell-test` | `wordwell` |
| GitHub App | A separate registration for testing | `wordwell-page` |

## First-time setup

### 0. Domain

In the Cloudflare dashboard, open the domain and turn on **SSL/TLS → Edge Certificates → Always Use
HTTPS**. This is done once and covers both deployments.

### 1. GitHub App

Register one at **GitHub → Settings → Developer settings → GitHub Apps → New GitHub App**.

| Setting | Value |
|---|---|
| Homepage URL | The deployment's address |
| Callback URL | The address followed by `/auth/callback`. For the test app, also add `http://localhost:8787/auth/callback`. Leave wildcard matching off. GitHub may label this field as a redirect. It is not the Setup URL |
| Expire user authorization tokens | On, for a new registration |
| Request user authorization (OAuth) during installation | Off |
| Enable Device Flow | Off, for a new registration |
| Webhook → Active | Off |
| Repository permissions | Contents: read and write. Pull requests: read and write. Metadata: read-only |
| Where can this GitHub App be installed? | Any account |

An existing registration that the desktop app uses must keep **Device Flow** on and token
expiration off until the desktop app is retired. The service asks for expiring tokens itself.

On the app's settings page, copy the **Client ID** into `wrangler.jsonc`. It is not a secret. The
test Client ID goes in two places: the top `vars` and `env.test.vars`.

Then choose **Generate a new client secret** and keep the page open for the next step. GitHub shows
the secret once.

### 2. Secrets

Each deployment needs two secrets. `SESSION_KEY` encrypts stored sign-ins. Use a different one for
each deployment. Changing it later signs everyone out.

Save both in a password manager. On macOS:

```bash
npx wrangler login

# Paste the client secret from GitHub when asked
npx wrangler secret put GITHUB_CLIENT_SECRET --env test

# Create the session key on the clipboard, and save it in the password manager
openssl rand -base64 32 | tr -d '\n' | pbcopy
# Paste it when asked
npx wrangler secret put SESSION_KEY --env test
# Clear the clipboard
pbcopy < /dev/null
```

The first command that adds a secret asks to create the Worker. Answer yes. For production, use
`--env production`.

### 3. Local development

```bash
cp .dev.vars.example .dev.vars
```

Fill in `.dev.vars` with a client secret from the **test** GitHub App and a new `SESSION_KEY`. Git
ignores this file. Then run `npm run service:dev` and open <http://localhost:8787> in Chrome or
Firefox. Safari does not keep secure cookies on `localhost`.

## Deploy

```bash
npm run service:deploy:test
npm run service:deploy:production
```

The first deployment creates the web address and its certificate, which can take a few minutes.

## Check a deployment

```bash
npx wrangler secret list --env test
npx wrangler deployments list --env test
curl -sI https://test.wordwell.page | head -1
curl -s https://test.wordwell.page/api/session
```

The secrets list shows both names. The last two commands show `200` and a signed-out message.

1. Open the address and choose **Sign in with GitHub**. After approving, the page shows your name.
2. Reload. You are still signed in.
3. Choose **Sign out**, then reload. You are still signed out.

## Undo a deployment

```bash
npx wrangler rollback --env test
```

Use `--env production` for production. Secrets and sign-ins are not affected.
