# Production Deployment

The deploy host is at `/var/www/track.vihais.com/time-tracker`. From there:

```bash
./deploy-prod.sh
```

The script disk-checks → `pg_dump` backup → `git pull origin main` → `docker compose down/build/up` → status report. It uses **docker compose v2** (`docker compose`, space — not the hyphenated v1).

## Provider credentials

In Settings → API-Tokens the administrator can replace the Tempo, Toggl,
Clockify and Jira credentials independently. Each save checks the credential
with a read-only provider request before replacing the current value. The
next sync loads the new value. Jira issue resolution also uses the existing
`JIRA_BASE_URL` (HTTPS) and `JIRA_EMAIL` settings.

### One-time encryption key setup

Before the first deployment of this version, provision the backend's dedicated
32-byte key. On the Linux Compose host, from the project directory, run as
an administrator. These commands refuse to overwrite an existing key.

```sh
(
  set -euC
  umask 077
  openssl rand -hex 32 > docker/secrets/provider_token_key
  chown 1000:1000 docker/secrets/provider_token_key
  chmod 400 docker/secrets/provider_token_key
)
```

The backend runs as UID 1000 and reads the directory through a read-only
mount. Grant that UID directory traversal. Keep only this application's
backend secrets in the directory.

For local development, run once from the project directory as the backend user.

```sh
(
  set -euC
  umask 077
  mkdir -p backend/secrets
  openssl rand -hex 32 > backend/secrets/provider_token_key
)
```

A standalone backend can use
`PROVIDER_TOKEN_KEY_FILE` to point to a private key file elsewhere.

PostgreSQL stores AES-256-GCM ciphertext with a fresh nonce for every save.
Back up the key separately with restricted access. Restoring a database
requires its matching key or re-entering the credentials. A process with
control of the running backend can use its decryption capability.

### Upgrade from environment variables or Docker secrets

On startup, the backend imports each existing provider token from its legacy
Docker secret or environment variable if that provider has no database row.
This includes the Jira token used by Tempo. An existing encrypted row wins
on every restart. Expired tokens can be replaced under Settings → API-Tokens.

After confirming the provider connections, remove the legacy provider token
files and environment values and recreate the backend to clear its process
environment. Rotate legacy tokens at the provider if old backups contain them.
Retain the encryption key and application authentication secrets.

## Common pitfalls

- **502s after `--force-recreate backend`.** The frontend's nginx resolves the `backend` hostname once at startup and keeps proxying to the old container IP after a recreate. Always follow up with `docker compose -f docker-compose.yml -f docker-compose.prod.yml restart frontend`. (The full `deploy-prod.sh` is unaffected — it recreates everything.)
- **`docker compose restart` doesn't pick up new secrets.** Force-recreate the affected service.
- **`backend/.env` is irrelevant in prod.** That file is on the host filesystem, but the backend runs inside the container with only the env vars defined by `docker-compose.prod.yml`. The env-var path is only for local dev.
- **docker-compose v1 (`docker-compose`, hyphenated) is dead on this host.** Its `KeyError: 'ContainerConfig'` crash on modern Docker engines made `--force-recreate` unusable. Always use `docker compose` (v2, space).

## docker compose v2 install reference

If you ever provision a new deploy host, install v2 as a Docker CLI plugin:

```bash
# Option A — Docker's apt repo (cleanest)
apt update && apt install docker-compose-plugin
docker compose version

# Option B — direct binary
mkdir -p /usr/local/lib/docker/cli-plugins
curl -SL https://github.com/docker/compose/releases/latest/download/docker-compose-linux-$(uname -m) \
  -o /usr/local/lib/docker/cli-plugins/docker-compose
chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
docker compose version
```

You can keep `docker-compose` v1 installed alongside without conflict — they're separate binaries. `deploy-prod.sh` only calls v2.
