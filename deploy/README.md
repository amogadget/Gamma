# Private Gamma Docker deployment (Linux)

Build this checkout locally with the root `Dockerfile`. The Compose stack runs the
web app with persistent storage and **no Claude Code account integration by
default**. Use a private repository and a trusted, single-operator installation.
The optional Claude Code subscription connection is experimental, not a service
to offer other users. Review [Anthropic's Consumer Terms](https://www.anthropic.com/legal/consumer-terms)
and the terms for your plan before enabling it; use an official Anthropic API
provider instead if subscription use through Gamma is not permitted.

## Run Gamma

Requires Linux with Docker Engine 28 or newer (older releases can expose
loopback-published ports to other hosts on the same L2 segment) and the Docker
Compose plugin. Run these commands from the repository root. A separate Compose
project name scopes the containers, network, image and data volume; choose a
different name and port for
each independent install. Use the same name and env file for subsequent commands.

```sh
config_dir="$HOME/.config/gamma-private"
install -d -m 700 "$config_dir"
# First setup only; do not overwrite this file on upgrades.
install -m 600 deploy/compose.env.example "$config_dir/compose.env"
gamma() {
  docker compose --env-file "$config_dir/compose.env" -p gamma-private \
    -f deploy/compose.yml "$@"
}
gamma up -d --build --wait
gamma ps
curl -fsS http://127.0.0.1:9001/api/health
```

If port 9001 is taken, change `GAMMA_HTTP_PORT` in the env file and use the new
port in the URL. Open <http://127.0.0.1:9001> on the host. For a remote Linux
host, keep the loopback binding and tunnel from your workstation (change either
port if needed): `ssh -N -L 127.0.0.1:9001:127.0.0.1:9001 YOUR_HOST`.
Do not expose the bootstrap or experimental worker to the public internet.

On a fresh data volume, Gamma creates **one** non-guest admin named `admin`
with a random password. Retrieve it privately with `gamma logs gamma` and change
it after signing in (account menu → Manage users). Treat the bootstrap logs as
sensitive; do not post them. Gamma seeds only when the number of non-guest
accounts is zero. On a restart with an existing account there is no new admin or
password, even if no existing account has admin privilege. `gamma exec gamma
python manage.py list-users` lists usernames and admin flags, not passwords or
account IDs.

The project-scoped `gamma-data` volume at `/data` holds accounts, workspaces,
uploads and settings. `gamma down` preserves it; **do not use `down -v`** on an
install you want to keep. Back up `/data` before upgrades. To upgrade, check out
the intended private revision and run `gamma up -d --build --wait` (use the
combined command below if enabled). Record the checkout commit used for each
build. The root Dockerfile uses upstream base tags and package sources, so a
source rebuild is not a byte-for-byte image pin. This stack has no updater and
never needs to push an image.

## Optional: enable the owner-only Claude Code worker

Use a dedicated trusted Linux host with systemd, Python 3.11+, and a **local
rootful Docker Engine with no user namespace remapping**. The sample unit
assumes `/var/run/docker.sock` and the `docker` group. It runs host-side Python
from the same trusted revision as the web app, then starts short-lived CLI
containers. The service account's Docker access is effectively root on the
host; restrict who can write the code, binary, unit, and configuration. The web
container gets only a read-only bind of the worker socket directory, not the
Docker socket, CLI binary, profile directory, or an existing personal Claude
configuration. The socket is a privileged interface: it trusts callers with
filesystem access to submit the configured owner's ID. Keep the worker host
and Gamma container trusted, and never share the socket with other containers.

### 1. Find the owner's Gamma account ID

Bootstrap Gamma first and sign in to confirm the exact local username. As the
operator on **your own** host, read just the ID of that one non-guest account,
using the already running project's volume and a read-only, parameterized
query. The username is not the ID, and the workspace ID is not the ID.

```sh
# Replace YOUR_GAMMA_USERNAME with the exact local username (e.g. admin).
gamma exec -T gamma python - YOUR_GAMMA_USERNAME <<'PY'
import sqlite3
import sys

with sqlite3.connect("file:/data/users.db?mode=ro", uri=True) as db:
    row = db.execute(
        "SELECT id FROM users WHERE username = ? AND is_guest = 0", (sys.argv[1],)
    ).fetchone()
if not row:
    sys.exit("No matching non-guest account in this Gamma instance")
print(row[0])
PY
```

Keep the ID local and set that **same single value** in both env files below. Do
not dump `users.db`, copy IDs from someone else's install, or publish your env
files. No subscription credential or one-time code goes into either file.

### 2. Prepare the trusted worker account, CLI, and runtime image

Create a dedicated non-login Linux account. These commands are for a new
install only; do not reuse another worker's account or profile directory:

```sh
sudo groupadd --system gamma-claude
sudo useradd --system --gid gamma-claude --no-create-home \
  --shell /usr/sbin/nologin gamma-claude
id -u gamma-claude
id -g gamma-claude
```

Place a root-controlled copy of the matching checkout under
`/opt/gamma-private` or update `PYTHONPATH` in the worker env file to point to its
`backend/` directory. The worker needs read/traverse access but must not be
able to modify the checkout. The unit does not read from `/home` or `/root`.

Use Anthropic's [official Claude Code setup instructions](https://code.claude.com/docs/en/setup)
to obtain the **native Linux executable** for your architecture. Select and
record the version and check it against vendor verification information where
available. Copy the actual executable (follow the installer symlink), not an
npm/Node wrapper or a CLI profile, to a versioned root-owned executable file
outside the checkout and outside home directories, e.g.
`/usr/local/lib/gamma-claude/claude-VERSION` (directory `0755`, executable `0755`).
Do not sign into the service account's host profile.

The worker bind-mounts that official executable into a compatible Linux
runtime. The image does not supply the Claude binary. For example, start with
Docker's official Debian slim image from `docker.io/library/debian`. Discover a
registry digest you trust, then pull that exact ref and capture its **local
image ID** on the worker host:

```sh
docker pull docker.io/library/debian:bookworm-slim
docker image inspect docker.io/library/debian:bookworm-slim \
  --format '{{range .RepoDigests}}{{println .}}{{end}}'
# Substitute the selected official Debian digest printed above.
runtime_ref='docker.io/library/debian@sha256:REPLACE_WITH_REGISTRY_DIGEST'
docker pull "$runtime_ref"
docker image inspect "$runtime_ref" --format '{{.Id}} {{.Os}}/{{.Architecture}}'
```

Record the registry digest, platform, and local `sha256:…` image ID alongside the
selected CLI version. Use the **image ID only** for `GAMMA_CLAUDE_IMAGE`; a tag
or `debian@sha256:…` is not accepted. Keep that image present locally (the worker
uses `--pull=never`); if it is pruned, pull the pinned ref and recheck the ID.
Before configuring the worker, test that the chosen image can run the binary
without credentials. Set `binary` and `runtime_id` to your actual binary path
and local image ID:

```sh
docker run --rm --pull=never --read-only --cap-drop=ALL \
  --security-opt=no-new-privileges \
  --user "$(id -u gamma-claude):$(id -g gamma-claude)" \
  --tmpfs /tmp:rw,nosuid,nodev,noexec,size=64m --env HOME=/tmp \
  --mount "type=bind,src=$binary,dst=/cli/agy,readonly" \
  --entrypoint /cli/agy "$runtime_id" --version
```

This checks executable compatibility only, not authorization or model access.
The worker's sign-in depends on a CLI version that presents the supported Claude
browser URL and terminal authorization-code prompt. Recheck login and a small
request after changing the CLI or runtime image.

### 3. Start the worker, then recreate the web container with the overlay

```sh
sudo install -d -m 700 -o root -g root /etc/gamma-claude
# First setup only; do not overwrite an existing worker.env on upgrades.
sudo install -m 600 -o root -g root deploy/worker.env.example /etc/gamma-claude/worker.env
sudoedit /etc/gamma-claude/worker.env
sudo install -m 644 -o root -g root deploy/gamma-claude-worker.service \
  /etc/systemd/system/gamma-claude-worker.service
sudo systemctl daemon-reload
sudo systemctl enable --now gamma-claude-worker.service
sudo systemctl status gamma-claude-worker.service
sudo stat -c '%a %U:%G %F %n' \
  /var/lib/gamma-claude-profiles /var/lib/gamma-claude-socket \
  /var/lib/gamma-claude-socket/worker.sock
```

Fill in `GAMMA_CLAUDE_BINARY`, `GAMMA_CLAUDE_IMAGE`, and
`GAMMA_CLAUDE_TEST_OWNER` when editing the worker env file. Update the Compose
env file (`$config_dir/compose.env`) with `GAMMA_WEB_UID` and `GAMMA_WEB_GID`
from `id`, and `GAMMA_CLAUDE_TEST_OWNER` from the account lookup. Normally leave
the socket directory at its default; only change it for a worker configured to
use a different directory. Put real env files outside the checkout: Git ignore
rules do not exclude files from the root Docker build context.

The directories should be owned by `gamma-claude:gamma-claude` at `0700` and
the socket at `0600`. Gamma's entrypoint sets the web UID/GID (and adjusts
ownership in `/data`). Back up the volume before this change. The **numeric
UID** must match the worker on the host; widening permissions or using only a
shared group will not work with the private-directory check. Start the worker
before starting the web overlay, which will not auto-create a missing host
path. Once the socket exists:

```sh
gamma_claude() {
  docker compose --env-file "$config_dir/compose.env" -p gamma-private \
    -f deploy/compose.yml -f deploy/compose.claude.yml "$@"
}
gamma_claude up -d --build --wait
gamma_claude ps
```

As the configured owner in a normal signed-in browser session, open Settings →
AI → Add provider and choose **Claude Code**. Follow its link to Claude and
paste the one-time authorization code only into Gamma's dialog; never put it in
shell history, logs, or files. Test the connection, then try a short prompt
without documents. The connection option should not appear for a different
account. For troubleshooting, check the worker status/journal locally, confirm
UID and file modes, confirm the image ID exists, and reload the browser after
the worker is available. Do not share logs or capture auth request/response
bodies. A connection test sends a real small request; it does not verify a
subscription plan, all models, or future compatibility.

### Restarting, upgrading, and disabling

- Ordinary worker restarts keep the socket **directory** in place. The unit
  removes the old socket and the worker creates a new one. Compose mounts the
  directory, not the socket inode, so Gamma need not be recreated for a normal
  worker restart. If the directory itself was removed or replaced, recreate the
  web container with `gamma_claude up -d --force-recreate --wait`.
- In-flight requests may fail on restart. An in-progress sign-in is lost;
  start over. Linked profiles persist under `/var/lib/gamma-claude-profiles`;
  protect them as credentials and keep them separate from Gamma data backups.
  An abrupt termination may leave an ephemeral CLI container or staging files.
  Inspect locally and remove only resources confirmed to belong to this worker;
  do not prune the whole daemon or delete the live profile to fix a socket error.
- On upgrade, keep the worker source and web image on the same revision. If the
  unit changed, reinstall it and run `sudo systemctl daemon-reload`; then restart
  the worker and rebuild/recreate the web app using the overlay.
- To disable, optionally use **Disconnect** in Gamma first to remove its local
  linked CLI profile. Then `gamma up -d --force-recreate --wait` (base file
  only) and `sudo systemctl disable --now gamma-claude-worker.service`. Disabling
  the unit alone does not delete credentials or revoke the Anthropic session;
  revoke access via Anthropic if necessary.
