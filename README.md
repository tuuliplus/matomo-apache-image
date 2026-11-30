# Matomo Apache image

An image-managed Matomo installation for Docker and Podman, based directly on
the official `php:8.4-apache-trixie` image. The initial release is **Matomo 6.0.0**.

```text
ghcr.io/tuuliplus/matomo-apache-image:6.0.0
```

Images are published after CI passes, not simply because an upstream tag exists.
The publishing workflow must first be pushed to `main`; the registry is not
populated by a local build.

## Quick start

Create a local `.env` containing two different, strong passwords:

```dotenv
MATOMO_DB_PASSWORD=replace-with-a-strong-password
MARIADB_ROOT_PASSWORD=replace-with-another-strong-password
```

Then:

```sh
mkdir -p plugins
docker compose up -d
```

Open <http://localhost:8080> and complete Matomo's installer. Database settings:

| Setting | Value |
| --- | --- |
| Server | `database` |
| Database | `matomo` |
| User | `matomo` |
| Password | The value of `MATOMO_DB_PASSWORD` |

The database may take a few seconds to initialize. The Compose example binds
HTTP only to localhost and does not publish the database port. It is a starting
point, not a complete production deployment. Put a TLS reverse proxy in front,
configure trusted hosts and proxy headers for your deployment, restrict access
to the initial installer, and back up both persistent volumes. Do not expose
an unfinished installation publicly.

To build locally instead of pulling from GHCR:

```sh
docker build --pull -t matomo-apache-image:local .
```

Set the Compose service's `image` to `matomo-apache-image:local`. A specific
release can be built with `--build-arg MATOMO_VERSION=6.0.0`; the default local
build stays at the baseline in the Dockerfile, whereas publishing CI resolves
the latest stable release.

## Storage and configuration

Only application **state**, not application code, is persistent:

| Container path | Purpose | Mount |
| --- | --- | --- |
| `/var/lib/matomo` | Installation config, GeoIP databases, published Tag Manager containers, custom logos | Writable named volume |
| `/etc/matomo` | Operator-supplied `common.config.ini.php` | Read-only host directory |
| `/opt/matomo/plugins` | Custom plugin directories | Read-only host directory |
| `/var/www/html` | Matomo release, bundled plugins and upstream defaults | **Do not mount** |
| `/var/www/html/tmp` | Caches, sessions, temporary assets and logs | Container-local; do not persist across image upgrades |

Matomo's supported `PIWIK_USER_PATH` separates installation state from the
release. Configuration uses Matomo's native precedence, lowest to highest:

1. The image's unmodified `config/global.ini.php`.
2. `/etc/matomo/common.config.ini.php`, linked into the state config directory.
3. `/var/lib/matomo/config/config.ini.php`, maintained by Matomo's installer,
   administration screens and CLI.

Unspecified settings continue to inherit new defaults from each Matomo release.
Arrays are **replaced**, not concatenated. Common configuration does not override
an explicit value already stored in local configuration: remove that local key
using `console config:delete` if you want the common value to take effect.
There is no custom INI merger, environment-to-config generator, or config
fragment ordering to maintain.

Edit the supplied `config/common.config.ini.php`, keeping its PHP exit header:

```ini
; <?php exit; ?> DO NOT REMOVE THIS LINE
[General]
enable_auto_update = 0
```

Mount the **directory**, not individual files. Atomic editor replacements then
remain visible through the directory mount. Matomo caches settings, so apply
changes by recreating the service:

```sh
docker compose up -d --force-recreate matomo
docker compose exec --user www-data matomo php console custom-matomo-js:update
```

`compose up -d` alone does not necessarily recreate an unchanged service when
only a host file's contents change. File mounts can additionally retain the old
inode; directory mounts avoid that separate problem. An empty `/etc/matomo`
directory is supported and falls back to upstream defaults. Invalid common INI
and conflicting custom plugins fail startup explicitly.

The entrypoint initializes and owns **only** `/var/lib/matomo` as `www-data`
(UID/GID 33). It does not change ownership of the read-only host mounts. Keep
those readable/traversable by the web-server user. Treat state configuration as
trusted and secret: it contains database credentials and Matomo's salts.

## Custom plugins and ExtraTools

Use this layout on the host:

```text
plugins/
  ExtraTools/
    plugin.json
    ExtraTools.php
  AnotherPlugin/
    plugin.json
    AnotherPlugin.php
```

Matomo's native `MATOMO_PLUGIN_DIRS` loads bundled plugins from the image and
custom plugins from `/opt/matomo/plugins`. Apache serves allowed custom assets
under `/custom-plugins/`. No bundled plugin directory is hidden by a mount.
Custom plugins cannot replace bundled plugin names, and top-level symlink
plugins are rejected to avoid ambiguous mount targets.

Mounting a plugin does not activate it. For a compatible plugin:

```sh
docker compose exec --user www-data matomo php console plugin:activate AnotherPlugin
docker compose exec --user www-data matomo php console custom-matomo-js:update
```

Keep plugin releases pinned on the host. Recreate the service and run
`core:update --yes` plus `custom-matomo-js:update` after replacing an activated
plugin. Deactivate a plugin before removing its directory. Some plugins assume
they are under `/plugins/` or need extra extensions; check compatibility with
external plugin directories. Direct PHP endpoints inside plugin directories are
not exposed by the default access policy.

### ExtraTools compatibility warning

The image supplies ExtraTools' requested dependencies:

- Debian's `default-mysql-client`, providing MariaDB-compatible `mysql`,
  `mysqldump`, `mysqladmin` and `mariadb-dump`.
- PHP JSON, which is built into PHP 8 and is verified during the build.

**These dependencies do not make an incompatible plugin compatible.** As
checked on 2026-11-30, ExtraTools' default `5.x-dev` branch declares
`matomo >=5.14.1,<6.0.0-b1`, excluding Matomo 6.0.0. No Matomo 6 branch was
available. Use a release explicitly supporting Matomo 6 when upstream provides
one; this project does not patch its metadata or disable compatibility checks.
ExtraTools is intentionally not bundled or automatically downloaded.

For a future compatible ExtraTools release, set
`always_load_commands_from_plugin = ExtraTools` in `[General]` of the common
configuration to expose its installer command before installation. Consult its
documentation before using `matomo:install`: it can drop the database unless
`--do-not-drop-db` is supplied.

## Updating Matomo

Update by replacing the image, **not** by downloading code in Matomo's web UI.
Version tags are refreshed when PHP/Debian packages are rebuilt; use an image
digest or the unique `<version>-build-<run>-<attempt>` tag for an exact deployment.
Avoid `latest` in production if updates must be reviewed.

1. Check Matomo and custom-plugin release notes and compatibility.
2. Back up the database and `/var/lib/matomo`.
3. Stop public traffic and all archivers/other replicas.
4. Set the desired image tag or digest in Compose and pull it.
5. Recreate the Matomo container behind the traffic block.
6. Run the database migration **once**, then regenerate the tracker:

```sh
docker compose pull matomo
docker compose up -d --force-recreate matomo
docker compose exec --user www-data matomo php console core:update --yes
docker compose exec --user www-data matomo php console custom-matomo-js:update
```

Verify the application before restoring traffic. The entrypoint deliberately
does not migrate databases: startup races, large migrations and failures should
not be hidden behind a web-server start. A schema update in the web UI is
distinct from a code download, but the CLI is recommended for deployments.
Rolling back the image alone may not undo schema changes; restore a matching
database backup if necessary.

The two generated tracker files, `matomo.js` and `piwik.js`, are writable by
Matomo so plugin tracker extensions work. They start from the new release's
baseline when the container is recreated; run the regeneration command even
when recreating the same image. GeoIP downloads, custom logos and generated Tag
Manager files survive recreation. Tag Manager retains its standard `/js/`
public URLs; a dedicated storage directory and Apache alias separate generated
containers from the upstream JavaScript shipped in each release.

For production, schedule archiving outside the web container, for example:

```sh
docker compose exec --user www-data matomo php console core:archive --url=https://analytics.example.com/
```

If disabling browser archiving, configure that explicitly and ensure this
scheduled command succeeds. There is no bundled cron daemon.

## Podman

The image uses ordinary OCI/container features. With a Compose provider
installed, `podman compose up -d` can use the example. Alternatively, with an
existing database on a Podman network:

```sh
podman volume create matomo-state
podman run -d --name matomo --network your-database-network \
  -p 127.0.0.1:8080:80 \
  -v matomo-state:/var/lib/matomo \
  -v "$PWD/config:/etc/matomo:ro,Z" \
  -v "$PWD/plugins:/opt/matomo/plugins:ro,Z" \
  ghcr.io/tuuliplus/matomo-apache-image:6.0.0
```

Rootless Podman is supported using its normal user namespace: container root
is not host root. Do not override the container user on the first start; the
official PHP/Apache startup and state initialization expect container root.
Apache workers run as `www-data`. For SELinux, `:Z` labels a mount for one
container; use `:z` when intentionally sharing directories with other
containers. Relabel only dedicated deployment directories, not broad host
directories. Named volumes avoid manual UID mapping for writable state.

## Default access policy and design choices

- Apache restrictions live in its server configuration with
  `AllowOverride None`. They work before installation and cannot be weakened by
  a plugin's `.htaccess` file. Directory listing and HTTP TRACE are disabled.
- HTTP access to `tmp`, `config`, `core`, `lang`, dotfiles and private state is
  denied. Library/plugin/misc directories expose only allowed static assets.
  Only Matomo's root PHP entrypoints and `js/index.php` are executable over HTTP.
  Public Tag Manager files and logo images have narrowly scoped exceptions.
- Matomo code and bundled plugins are root-owned and not writable by PHP.
  Matomo's own `Filechecks::canAutoUpdate()` therefore rejects code updates,
  independently of an operator overriding `enable_auto_update`. Writable state,
  temporary files and generated tracker JavaScript are deliberate exceptions.
- The official PHP production INI is retained; the small overlay sets Matomo's
  256 MiB memory limit, hides PHP identification and sizes OPcache. Timestamp
  validation stays enabled for host-mounted plugins.
- Only common PHP extensions (`bcmath`, GD, `mbstring`, `mysqli`, `pdo_mysql`,
  ZIP) are added. JSON and OPcache are supplied by PHP. Optional LDAP, Redis,
  APCu and a compiled GeoIP extension are not installed without a demonstrated
  need; Matomo's default file cache and pure-PHP GeoIP reader remain available.
- Matomo's release archive is verified with its pinned signing-key fingerprint
  `F529A27008477483777FC23D63BB30D0E5D2C749`. Downloads and signature failures
  stop the build. GnuPG stays in a separate build stage; added extension build libraries
  are removed from the runtime image.
- The health check verifies HTTP delivery of the tracker script. It is a
  web-server liveness check, **not** proof of database connectivity or successful
  migrations. Monitor tracking and database health separately.

These are filesystem and HTTP-access protections, not a guarantee against every
vulnerability. Mounted PHP plugins are trusted executable code. Host access,
database security, TLS, backups and timely updates remain operator responsibilities.

## Release automation

The GitHub Actions workflow runs on `main` pushes, manual dispatches and daily
at 04:23 UTC. It resolves Matomo's latest **published stable** GitHub release,
rejects malformed versions and releases older than the Dockerfile baseline, and
builds the signed distribution. Lookup failures are errors, not a fallback to
an outdated release. New major releases are also built, but published only if
the tests pass; deployment remains your explicit decision.

Both `linux/amd64` and `linux/arm64` are built and integration-tested on native
GitHub-hosted runners. Each passing image is pushed under its unique
architecture build tag. Only after **both** pass is a multi-platform manifest
published under:

- `<version>` (for example `6.0.0`)
- `<version>-build-<run>-<attempt>` (unique rebuild)
- `latest`

There is no second, untested rebuild between testing and publishing. Daily
rebuilds also refresh the official PHP base and Debian security packages.
Pull requests test the pinned baseline and never log in or publish. Third-party
actions are commit-pinned; Dependabot proposes updates. The publishing token
needs only package write access, not repository write access.

After pushing this project:

1. Enable GitHub Actions and permit its `GITHUB_TOKEN` to write packages.
2. Run the workflow on `main` (or let the push trigger it).
3. Set the new GHCR package's visibility to **Public** in the package settings;
   GHCR packages can initially be private even for a public repository.
4. Verify an anonymous pull of `ghcr.io/tuuliplus/matomo-apache-image:6.0.0`.

GitHub schedules can be delayed and are disabled after prolonged inactivity in
public repositories. Monitor workflow failures and scheduled-run activity.
The schedule is a polling mechanism, not an immediate upstream webhook.

## Validation

```sh
node --test tests/resolve-version.test.mjs
docker build --pull -t matomo-apache-image:test .
sh tests/image.sh matomo-apache-image:test
# On a Podman host:
CONTAINER_RUNTIME=podman sh tests/image.sh matomo-apache-image:test
```

The integration test creates and removes its own containers, network and state
volume. It checks PHP/client availability, installer access, a real MariaDB
installation and CLI migrations, plugin activation/autoloading, common/local
configuration precedence, atomic directory-mounted configuration replacement,
HTTP denies and allowed assets, persistent generated files, and recreation
with a derivative image containing a new default. It also checks startup
failures for invalid INI and plugin collisions. The derivative-image check
tests upgrade storage semantics, not a migration between two real Matomo
releases; future release builds run the same acceptance tests.

## Upstream references and licenses

- [Official Matomo Apache Dockerfile](https://github.com/matomo-org/docker/blob/master/apache/Dockerfile):
  PHP baseline, extensions and signature verification.
- [Matomo configuration chain](https://github.com/matomo-org/matomo/blob/6.0.0/core/Application/Kernel/GlobalSettingsProvider.php)
  and [INI merge semantics](https://github.com/matomo-org/matomo/blob/6.0.0/core/Config/IniFileChain.php).
- [Native external plugin directories](https://github.com/matomo-org/matomo/blob/6.0.0/core/Plugin/Manager.php).
- [Matomo's generated access restrictions](https://github.com/matomo-org/matomo/blob/6.0.0/plugins/Installation/ServerFilesGenerator.php).
- [ExtraTools requirements](https://github.com/Digitalist-Open-Cloud/Matomo-Plugin-ExtraTools)
  and [checked compatibility declaration](https://github.com/Digitalist-Open-Cloud/Matomo-Plugin-ExtraTools/blob/06b0050b56d8323143856955f0a2e41b85d5613c/plugin.json).

Matomo is GPL-3.0-or-later; its distribution licenses are retained in the image.
PHP, Apache, Debian packages and other bundled dependencies retain their own
licenses. Corresponding Matomo source is available from its versioned
[upstream repository](https://github.com/matomo-org/matomo) and signed release
archives. Packaging files in this repository are licensed under MIT.
