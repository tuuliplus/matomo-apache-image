# Matomo Apache Image

An image-managed Matomo installation for Docker and Podman, based directly on
the official `php:8.4.28-apache-trixie` image. Here, `trixie` means Debian 13,
the underlying operating system. PHP's patch version is pinned so upgrades are
deliberate. Images are built for the latest stable **Matomo 5** release
(baseline **5.14.3**) and the latest stable Matomo release (baseline **6.0.0**).

```text
ghcr.io/tuuliplus/matomo-apache-image:matomo-6-image-0.1
ghcr.io/tuuliplus/matomo-apache-image:matomo-5-image-0.1
```

Tags identify Matomo's version separately from this image's version. The image
is in initial development; compatibility within its `0.1` line is best effort,
not guaranteed. Images are published after CI passes, not simply because an
upstream tag exists, so a new Matomo release may not be available immediately.

## Contents

- [Requirements](#requirements)
- [Quick Start](#quick-start)
- [Building Locally](#building-locally)
- [Configuration and Storage](#configuration-and-storage)
  - [Custom Apache Configuration](#custom-apache-configuration)
  - [Custom PHP Configuration](#custom-php-configuration)
  - [Custom Plugins and ExtraTools](#custom-plugins-and-extratools)
- [Updating Matomo](#updating-matomo)
- [Scheduled Archiving](#scheduled-archiving)
- [Podman](#podman)
- [Validation](#validation)
- [Default Access Policy and Design Choices](#default-access-policy-and-design-choices)
- [Release Automation](#release-automation)
- [Configuration Rationale](#configuration-rationale)
- [Upstream References and Licenses](#upstream-references-and-licenses)

## Requirements

To run the image, install Docker Engine or Podman. Compose is required if you
want to use the example stack:

- Docker: Docker Compose v2, invoked as `docker compose`.
- Podman: a compatible Compose provider for `podman compose`.

## Quick Start

The Quick Start uses the files in the [example folder](./example/). Run all
commands in this section from that folder. First, copy the environment file:

```sh
cd example
cp .env.example .env
```

Replace the password placeholders in `.env` with two different, strong passwords.
The example `.env` sets the required `MATOMO_ARCHIVE_SCHEDULE` to every five
minutes. Change it there to use another supported cron schedule; production
deployments may prefer a less frequent schedule to reduce load.

Copy the example to your own ignored deployment file:

```sh
cp compose.example.yaml compose.yaml
```

It selects `matomo-6.0.0-image-0.1.0`; you can update `x-matomo-image` to any
available newer tag of your choice. Then start the services:

```sh
docker compose up -d --pull always
```

The included `plugins/` directory is ready for custom plugins; its contents
other than `.gitkeep` are ignored by Git.

Open <http://localhost> locally, or `http://your-server` on a remote
server, and complete Matomo's installer. The example uses Matomo's native
`MATOMO_DATABASE_*` environment variables to prefill these database settings
(the password is masked in the form):

| Setting | Value |
| --- | --- |
| Server | `database` |
| Database | `matomo` |
| User | `matomo` |
| Password | The value of `MATOMO_DB_PASSWORD` |
| Database engine | `MariaDB` |

The database may take a few seconds to initialize. The Compose example publishes
HTTP on port 80 on all network interfaces, **including the installer**. Anyone
who can reach that port can access the unfinished installer. Using the same port
inside and outside the container lets Matomo reach itself at `localhost` for its
System Check. The database port is not published. This is a starting point, not a
complete production deployment. Put a TLS reverse proxy in front, configure
trusted hosts and proxy headers for your deployment, and back up both persistent
volumes.

After completing the installer, check **Matomo → Diagnostic → System Check**
for the archiver status. With the example schedule, the next run starts within
five minutes; earlier runs may have failed before installation was complete.

MariaDB uses the exact version tag `11.4.14` rather than a moving series tag.
Update that version deliberately when applying database updates.

## Building Locally

To build locally instead of pulling from GHCR:

```sh
docker build --pull -t matomo-apache-image:local .
```

Set the Compose service's `image` to `matomo-apache-image:local`. A specific
release can be built with `--build-arg MATOMO_VERSION=5.14.3`; the default local
build stays at the Matomo 6 baseline in the Dockerfile, whereas publishing CI
resolves both the latest Matomo 5 and current stable releases.

Both build stages use the shared `PHP_IMAGE` build argument in the Dockerfile,
so changing the base image only requires one edit there.

## Configuration and Storage

Only application **state**, not application code, is persistent:

| Container path | Purpose | Mount |
| --- | --- | --- |
| `/var/lib/matomo` | Installation config, GeoIP databases, published Tag Manager containers, custom logos | Writable named volume |
| `/etc/matomo` | Operator-supplied `common.config.ini.php` | Read-only host directory |
| `/opt/matomo/plugins` | Custom plugin directories | Read-only host directory |
| `/etc/apache2/custom-conf` | Optional additional Apache configuration | Read-only host directory |
| `/usr/local/etc/php/custom-conf` | Optional additional PHP `.ini` configuration | Read-only host directory |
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

Only `common.config.ini.php` from the mounted configuration folder is linked
into Matomo and loaded as common settings. Additional files placed in that
folder are not automatically linked, loaded or merged. Put custom settings in
`common.config.ini.php` rather than splitting them across multiple files.

Edit the supplied `example/config/common.config.ini.php`, keeping its PHP exit header:

```ini
; <?php exit; ?> DO NOT REMOVE THIS LINE
[General]
enable_auto_update = 0
enable_browser_archiving_triggering = 0
```

The image has its own default configuration in
[`image/common.config.ini.php`](./image/common.config.ini.php). The example
config starts with the same settings but is independent: editing it does not change
the image or include deployment settings in the build.

Mount the **directory**, not individual files, so the container sees updated
config when an editor or deployment tool replaces a file. This is especially
important in production, where deployments commonly replace files rather than
edit them in place. Matomo can pick up common configuration changes on
subsequent requests, so recreating the container is not normally required just
to apply them. Recreating the `matomo` container acts as a restart and can be useful
if a long-running process retains loaded settings or PHP OPcache is configured
not to revalidate changed files:

```sh
docker compose up -d --force-recreate matomo
```

`compose up -d` alone does not necessarily recreate an unchanged service when
only a host file's contents change. An empty `/etc/matomo` directory
(no `common.config.ini.php` file) is supported and falls back to upstream defaults.
Invalid common INI and conflicting custom plugins fail startup explicitly.

The entrypoint initializes and owns **only** `/var/lib/matomo` as `www-data`
(UID/GID 33). It does not change ownership of the read-only host mounts. Keep
those readable/traversable by the web-server user. Treat state configuration as
trusted and secret: it contains database credentials and Matomo's salts.

Matomo console commands started as root switch to `www-data` before Matomo
loads, including when using `docker compose exec`. Both `console` and
`php console` work. Commands already started as another non-root user keep
that user. Other PHP scripts do not switch users.

## Custom Apache Configuration

To add Apache settings without replacing the image's configuration, add `.conf`
files to the included `example/apache-conf` directory. Its contents other than
`.gitkeep` are ignored by Git. For example, `example/apache-conf/custom.conf` could
contain:

```apache
Header set X-Content-Type-Options "nosniff"
```

Uncomment the optional `apache-conf` directory mount in your Compose file, then
validate and recreate the service:

```sh
docker compose run --rm --no-deps matomo apache2ctl -t
docker compose up -d --force-recreate matomo
```

Apache reads the directory's `.conf` files as server configuration after the
image's rules; an empty or absent directory is allowed. Files must contain valid
Apache directives and use modules available in the image. Invalid configuration
prevents Apache from starting. Recreate the container after edits because Apache
loads settings at startup. The directory mount keeps replacement files visible
inside the container. Custom directives are trusted and can override or weaken
the image's access protections. Do not mount over `zz-matomo.conf` or the whole
`conf-enabled` directory, as that would hide the image's rules or other enabled
settings.

The loaded modules in the image at the time of documentation are:

- Built in: `core`, `so`, `watchdog`, `http`, `log_config`, `logio`, `version`,
  `unixd`
- Loaded shared modules: `access_compat`, `alias`, `auth_basic`, `authn_core`,
  `authn_file`, `authz_core`, `authz_host`, `authz_user`, `autoindex`, `deflate`,
  `dir`, `env`, `filter`, `headers`, `mime`, `mpm_prefork`, `negotiation`,
  `php`, `reqtimeout`, `setenvif`, `status`

This image enables `headers`; the other shared modules come from the PHP Apache
base image. Check the modules in the exact image tag you use with:

```sh
docker compose run --rm --no-deps matomo apache2ctl -M
```

These additional modules are installed by the PHP Apache base image
but are not loaded in this image. The names below match the module names used
by `a2enmod`:

```text
actions, allowmethods, asis, auth_digest, auth_form, authn_anon, authn_dbd,
authn_dbm, authn_socache, authnz_fcgi, authnz_ldap, authz_dbd, authz_dbm,
authz_groupfile, authz_owner, brotli, buffer, cache, cache_disk,
cache_socache, cern_meta, cgi, cgid, charset_lite, data, dav, dav_fs,
dav_lock, dbd, dialup, dump_io, echo, expires, ext_filter, file_cache,
heartbeat, heartmonitor, http2, ident, imagemap, include, info,
lbmethod_bybusyness, lbmethod_byrequests, lbmethod_bytraffic,
lbmethod_heartbeat, ldap, log_debug, log_forensic, lua, macro, md,
mime_magic, mpm_event, mpm_worker, proxy, proxy_ajp, proxy_balancer,
proxy_connect, proxy_express, proxy_fcgi, proxy_fdpass, proxy_ftp,
proxy_hcheck, proxy_html, proxy_http, proxy_http2, proxy_scgi, proxy_uwsgi,
proxy_wstunnel, ratelimit, reflector, remoteip, request, rewrite, sed,
session, session_cookie, session_crypto, session_dbd, slotmem_plain,
slotmem_shm, socache_dbm, socache_memcache, socache_redis, socache_shmcb,
speling, ssl, substitute, suexec, unique_id, userdir, usertrack, vhost_alias,
xml2enc
```

These modules are not usable by custom directives until enabled. The list
reflects the current PHP Apache base image and may change when that base is
updated. To enable a module, build a small image on top of this one and run
`a2enmod` at build time:

```dockerfile
FROM ghcr.io/tuuliplus/matomo-apache-image:matomo-6.0.0-image-0.1.0
RUN a2enmod rewrite
```

Replace the tag with the exact image version you deploy, then build and use
this derived image in your Compose file. Add only the modules you need. A
custom configuration mount can add directives, but cannot enable modules.
Check the result with `apache2ctl -M` and validate configuration with
`apache2ctl -t`.

Only one multi-processing module (MPM) can be loaded at a time. This image's
`php` module uses `mpm_prefork`; do not enable `mpm_event` or `mpm_worker`
without also changing the PHP integration to one compatible with that MPM.

## Custom PHP Configuration

To add PHP settings without replacing the image's `matomo.ini`, add `.ini`
files to the included `example/php-conf` directory. Its contents other than
`.gitkeep` are ignored by Git. For example, `example/php-conf/custom.ini` could contain:

```ini
memory_limit = 512M
```

Uncomment the optional `php-conf` directory mount in the example Compose file,
then recreate the service so Compose applies the mount:

```sh
docker compose up -d --force-recreate matomo
docker compose exec matomo php -r 'echo ini_get("memory_limit"), PHP_EOL;'
```

At startup, the directory's regular `.ini` files are copied into PHP's scanned
configuration directory with names that make them load after the image's
settings. PHP reads its configuration when it starts, so restart the container
after adding, changing, or removing `.ini` files for the changes to take effect:

```sh
docker compose restart matomo
```

Recreation is only needed if you change the Compose mount or the image. Invalid
or unsupported settings can prevent PHP or Apache from starting. Mount the
directory, not one file; directories and symlinks inside it are rejected.

## Custom Plugins

Use this layout on the host:

```text
plugins/
  ExamplePlugin/
    plugin.json
    ExamplePlugin.php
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
docker compose exec matomo console plugin:activate ExamplePlugin
docker compose exec matomo console custom-matomo-js:update
```

The second command regenerates `matomo.js` to include plugin tracker JavaScript;
it is not a configuration reload. Use it when plugin tracker code needs
regenerating, such as after changing a plugin's `tracker.js`.

Keep plugin releases pinned on the host. Recreate the service and run
`core:update --yes` after replacing an activated plugin. Run
`custom-matomo-js:update` if that plugin's `tracker.js` changed. Deactivate a
plugin before removing its directory. Some plugins assume they are under
`/plugins/` or need extra extensions; check compatibility with external plugin
directories. Direct PHP endpoints inside plugin directories are not exposed by
the default access policy.

### ExtraTools Compatibility

The image supplies ExtraTools' requested dependencies:

- Debian's `default-mysql-client`, providing MySQL-compatible clients from
  MariaDB: `mysql`, `mysqldump`, `mysqladmin` and `mariadb-dump`. These are not
  Oracle's MySQL client distribution.
- PHP JSON, which is built into PHP 8 and is verified during the build.

ExtraTools is currently not available for Matomo 6. Check its upstream
documentation for current compatibility and requirements before using it.

## Updating Matomo

The image's default configuration disables Matomo's web-UI code updater
(`enable_auto_update = 0` in
[`image/common.config.ini.php`](./image/common.config.ini.php)). Update Matomo
by replacing the image. For routine deployments, specify a Matomo version tag,
such as `ghcr.io/tuuliplus/matomo-apache-image:matomo-5.14.3-image-0.1.0`,
choosing a combination that has been published. Exact combined release tags
are not moved by the publishing workflow; convenience tags such as
`matomo-5-image-0.1` can move. See
[Release Automation](#release-automation) for the available tags and their
compatibility limits.

Compose normally reuses locally cached images for versioned tags, so
`docker compose up -d` alone does not fetch a newer release behind a moving
convenience tag. Always pull when applying updates: use `docker compose up -d
--pull always`, or explicitly pull before recreating services as shown below.
Compose recreates containers whose image changed; persistent volumes are
preserved.

For general release planning, maintenance-window, database-backup, and
migration guidance, follow Matomo's [upgrade guide](https://matomo.org/faq/on-premise/how-to-upgrade-matomo-to-the-latest-release/)
and [Docker deployment guide](https://matomo.org/faq/how-to-install/install-matomo-with-docker/).
The steps below cover this image's example Compose services and persistent state.

1. Choose a compatible Matomo and custom-plugin release, then set the image
   tag or digest in `x-matomo-image`.
2. Validate the Compose file and pull the image before the maintenance window:

```sh
docker compose config -q
docker compose pull matomo archiver
```

3. Stop Matomo and the archiver, including any other Matomo replicas and
   archivers. Optionally block public traffic at your proxy or firewall if
   you want to finish tracker regeneration and verification before accepting
   requests after Matomo restarts. For the example Compose stack:

```sh
docker compose stop matomo archiver
```

4. Back up the database and this image's `/var/lib/matomo` state volume while
   Matomo is stopped. Store backups separately and protect them because they
   contain sensitive data.

5. Run the database migration **once** in a one-off container using the pulled
   image. This keeps the web service stopped while migrating, without starting
   Apache or publishing a web port. The image does not run database migrations
   at startup:

```sh
docker compose run --rm --no-deps matomo console core:update --yes
```

6. Start Matomo with the new image, regenerate the tracker, and check the
   service:

```sh
docker compose up -d --force-recreate matomo
docker compose exec matomo console custom-matomo-js:update
docker compose ps matomo
docker compose logs --tail=100 matomo
```

After verifying Matomo, restart the archiver:

```sh
docker compose up -d --force-recreate archiver
```

If you blocked public traffic, restore it after verification. Otherwise, the
example's published port 80 accepts requests as soon as Matomo starts. No
separate traffic block is needed while Matomo is stopped. If the migration
fails, leave Matomo and archiving stopped and follow Matomo's recovery guidance.

The two generated tracker files, `matomo.js` and `piwik.js`, are writable by
Matomo so plugin tracker extensions work. They start from the new release's
baseline when the container is recreated; run the regeneration command even
when recreating the same image. GeoIP downloads, custom logos and generated Tag
Manager files survive recreation. Tag Manager retains its standard `/js/`
public URLs; a dedicated storage directory and Apache alias separate generated
containers from the upstream JavaScript shipped in each release.

**Optional digest pinning:** Exact release tags are not moved by the workflow.
For content-based verification even if a registry tag is changed, run
`docker buildx imagetools inspect ghcr.io/tuuliplus/matomo-apache-image:matomo-5.14.3-image-0.1.0`.
Use its reported digest in Compose instead of the tag, for example
`ghcr.io/tuuliplus/matomo-apache-image@sha256:<digest-from-inspect>`. Replace
the placeholder with the full digest. A digest identifies the image content
even if a registry tag is changed or deleted.

## Scheduled Archiving

This image disables browser-triggered archiving by default
(`enable_browser_archiving_triggering = 0`), so keep a scheduled archiver
enabled to generate reports.

The Compose example includes an `archiver` service that runs Matomo's archive
command as `www-data` using the required `MATOMO_ARCHIVE_SCHEDULE` from `.env`.
The example schedule runs every five minutes; use a five-field cron schedule such
as `*/15 * * * *` to run every 15 minutes. The service shares the web
container's state, configuration and custom plugins. Schedules use the container's
timezone (UTC by default). Output and errors from each run appear in
`docker compose logs archiver`; no output is expected before the first run.
Cron opens the container log as root, then runs Matomo as `www-data`.
For deployments without the example service, schedule the command separately:

```sh
docker compose exec matomo console core:archive --url=https://analytics.example.com/
```

Ensure the scheduled command succeeds before relying on archived reports.

## Podman

The image uses ordinary OCI/container features. With a Compose provider
installed, copy `compose.example.yaml` to `compose.yaml` as above and run
`podman compose up -d`.

Rootless Podman is supported using its normal user namespace: container root
is not host root. Do not override the container user on the first start; the
official PHP/Apache startup and state initialization expect container root.
Apache workers run as `www-data`. For SELinux, `:Z` labels a mount for one
container; use `:z` when intentionally sharing directories with other
containers. The example uses `:z` for `config` and `plugins`, which are mounted
by both `matomo` and `archiver`, and `:Z` for the optional Apache and PHP
configuration directories, which are mounted only by `matomo`. These options
relabel host paths, so use them only with dedicated deployment directories,
not broad host directories. Named volumes avoid manual UID mapping for writable
state.

## Testing

Install the release tooling and run the unit tests with Node.js 22 or newer,
Git and `jq`. The version-history tests require the full repository history.
The image integration tests require `sh`,
Docker or Podman with image-build support, a compatible Compose command, `curl`
and `openssl`. For Podman, build the test image with Podman before running the
integration test.

```sh
npm ci --ignore-scripts
node --test tests/resolve-version.test.mjs tests/workflow.test.mjs
docker build --pull -t matomo-apache-image:test .
sh tests/image.sh matomo-apache-image:test
docker build --pull --build-arg MATOMO_VERSION=5.14.3 -t matomo-apache-image:test-5 .
sh tests/image.sh matomo-apache-image:test-5
# On a Podman host:
podman build --pull -t matomo-apache-image:test .
CONTAINER_RUNTIME=podman sh tests/image.sh matomo-apache-image:test
```

The integration test creates and removes its own containers, network and state
volume using the services in `example/compose.example.yaml` and an isolated
Compose project. It generates a temporary Compose file using the test image,
temporary host directories, and an ephemeral host port, leaving the example
unchanged. It checks:

- PHP/client availability and installer access.
- A real MariaDB installation and CLI migrations.
- Plugin activation and autoloading.
- Common/local configuration precedence.
- A Matomo status report with no errors.
- Atomic directory-mounted configuration replacement.
- HTTP denies and allowed assets.
- Persistent generated files.
- Recreation with a derivative image containing a new default and
  directory-mounted Apache settings, including an atomic file replacement.
- Startup failures for invalid Apache and INI configuration and plugin
  collisions.

The tests require Docker Compose; for Podman, `podman compose` must have a
compatible Compose provider installed. The derivative-image check tests
upgrade storage semantics, not a migration between two real Matomo releases;
future release builds run the same acceptance tests.

## Default Access Policy and Design Choices

- The release archive does not ship most access files: the build runs Matomo's
  own `ServerFilesGenerator::createHtAccessFiles()` and verifies the generated
  files before making release code root-owned. Apache honors the upstream rules
  using the PHP image's inherited `AllowOverride All`, so protection is active before
  installation without maintaining a second static-asset allowlist.
- Upstream rules deny access to `config`, `core`, `lang`, and private files in
  library/plugin/misc directories while preserving Matomo's own exceptions,
  including its web-cron entrypoint. An additional URL-level deny protects all
  of `tmp` regardless of access-file changes. The image also blocks dotpaths.
  Directory listing is disabled
  by the PHP image and HTTP TRACE by Debian's Apache configuration.
- Image-specific Apache settings load after Debian's `security.conf` so
  `ServerTokens Prod` and `ServerSignature Off` take effect. Responses advertise
  only `Apache`, and Apache-generated error pages omit the server signature.
- Host-mounted plugins reuse the generated bundled-plugin access file through
  Apache `Include`, inheriting Apache's `AllowOverride None` outside `/var/www`
  so plugin-local access files cannot weaken it. Persistent Tag Manager files
  reuse Matomo's `js/.htaccess` policy through `Include`, with a narrow URL alias
  outside the release tree. A header correction strips the duplicate
  `Cache-Control:` prefix generated by Matomo 6.0.0's preview rule; it does
  nothing when upstream supplies a correctly formatted value.
  Published Tag Manager JavaScript and JSON files use
  `Cache-Control: max-age=60, must-revalidate`, limiting browser reuse to one
  minute before checking for updates. Previews retain Matomo's
  `private, no-cache, no-store` policy.
  The logo directory's symlink retains
  Matomo's `misc/.htaccess` policy: allowed static files are public and PHP
  files remain denied, without additional logo-specific rules.
- Matomo code and bundled plugins are root-owned and not writable by PHP.
  Matomo's own `Filechecks::canAutoUpdate()` therefore rejects code updates,
  independently of an operator overriding `enable_auto_update`. Writable state,
  temporary files and generated tracker JavaScript are deliberate exceptions.
- The official PHP production INI is retained; the small overlay sets Matomo's
  256 MiB memory limit and hides PHP identification. OPcache uses PHP's defaults,
  including timestamp validation for host-mounted plugins, rather than redundant
  overrides that could drift from upstream.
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

## Release Automation

The GitHub Actions workflows check pull requests, merge queue commits and `main`
pushes for relevant changes. Changes to the Dockerfile, image files, build context
rules, license, workflows, or release scripts build and test images. Changes to
image contents are versioned from [Conventional Commit](https://www.conventionalcommits.org/en/v1.0.0/)
messages on the first-parent history of `main`. Squash-merge pull requests and
make the squash commit message describe the whole change. CI requires a
Conventional Commit title for every pull request, including documentation-only
changes; ensure the final squash message
uses that title too. For a breaking change, use `!` in the title (for example,
`feat!: remove an option`), or include a `BREAKING CHANGE:` footer in the final
commit message. Maintainers are responsible for marking breaking changes.

Editing a pull request title or description rechecks the proposed squash
message in a separate workflow without changing the image test result or
rerunning version selection, image builds or tests. Opening, reopening or pushing
commits runs the relevant tests, even if the title is not yet valid. The required
**Check pull request title** check stays failed until the title is corrected.
After changing a PR's target branch, push a new commit to test against the new
base. Merge queues automatically test the combined commit against the queue's
base, without publishing images.

Pushing or rebasing PR commits cancels obsolete runs for that PR so the new
commit does not wait for the old test matrix to finish. Title and description
checks run separately, without cancelling or waiting behind code tests.
Main-branch release runs remain serialized and do not cancel an active release.

Since the last reserved image version, `feat:` produces a minor bump and `fix:`
or other non-breaking types, including `build:` for dependency updates, produce
a patch bump. A breaking change produces a minor bump before 1.0 and a major
bump from 1.0 onward. If several image-changing commits are awaiting release,
the strongest bump wins. Changes only to workflow, tests or documentation do not
advance the image version. A non-conventional image-changing commit on `main`
stops version selection until its history is corrected.

> **Pre-1.0 compatibility:** Compatibility within an image minor line such as
> `0.1.x` is best effort, not a guarantee.

The starting point is image `0.1.0` at commit `3be5729`. After tests pass, the
workflow reserves each image version with a Git tag such as `image-v0.2.0`
before publishing any exact image tags. The reservation can exist even if
publication later fails; retry the workflow to finish it. If newer image
changes arrive first, they get a new version rather than reusing a partially
published one. Do not delete, move or create these tags manually: they are the
version history. Rewriting `main` across a reservation also disrupts version
selection.

The daily check at 04:23 UTC and manual dispatches select the numerically newest
stable Matomo release and newest stable Matomo 5 release from upstream. The
current-release baseline is in the Dockerfile; the Matomo 5 baseline (5.14.3)
is in the release resolver. Lookup failures and invalid or older releases fail
the workflow. A new combination of Matomo and image versions is built; an
already published combination is not rebuilt or overwritten. A run with no
new combinations only checks or repairs convenience tags.

For each new combination, `linux/amd64` and `linux/arm64` are built and
integration-tested on native GitHub-hosted runners. Once **all** new
version/architecture combinations pass, the tested images are published as a
multi-platform release. The workflow serializes release runs, checks for newer
image changes before publishing, and does not rebuild after testing. When both
series have new releases, it publishes Matomo 5 first and the current release
second so the current release appears newest in GHCR.
The tested architecture images are transferred to the publishing job as
workflow artifacts, retained for one day, rather than published with temporary
tags. If a retry needs expired artifacts, rerun all jobs to recreate them.
GHCR may still show untagged architecture manifests: these are part of the
multi-platform release and must not be deleted while it is in use.

For example, a release with Matomo `6.0.0` and image `0.1.0` has these tags:

| Tag | Tracks |
| --- | --- |
| `matomo-6.0.0-image-0.1.0` | This exact combined release; not moved by the workflow |
| `matomo-6.0-image-0.1` | Matomo `6.0.x` and image `0.1.x` |
| `matomo-6-image-0.1` | Matomo `6.x.x` and image `0.1.x` |

Convenience tags select the numerically newest available Matomo release, then
the newest image version within the specified range. Before image version 1.0,
both convenience tags use the image's minor line as the compatibility boundary;
after 1.0, a major tag such as `matomo-6-image-1` follows image `1.x.x`, while
a minor tag such as `matomo-6.0-image-1.2` follows image `1.2.x`. They can
move as new releases are published; they do not prevent breaking changes in
Matomo itself.
The workflow tracks Matomo 5 and the current stable release, not every older
patch or intermediate major. An older combination might never be published or
receive new image updates. The workflow does not publish `latest` or
unqualified Matomo version tags. If only Matomo 5 has a new release, it can
appear newest in GHCR; select a tag explicitly rather than relying on that display.

A new release pulls the pinned PHP tag and installs current Debian packages
needed for the build. Consequently, two Matomo releases with the same image
version can contain different Debian package updates. Tests reduce but cannot
eliminate the risk of incompatibility. Debian fixes are not rolled out until a
new Matomo or image release triggers a build; Dependabot proposes PHP base-image
updates separately, without automatically merging them. Their `build:` titles
give the image a patch release when merged; retitle one as `feat:` or add `!`
first if the PHP update deserves a minor or breaking release. Dependabot's
workflow and release-tooling updates use `ci:` titles, which leave the image
version unchanged. To release an urgent
fix without waiting for Matomo, merge the relevant image change with a
Conventional Commit message.

Test or example changes run against the published Matomo 5 and current-major
images without publishing replacements. The integration test still builds a
temporary derivative image to check upgrade behavior. Unrelated changes, such
as README edits, do not run image tests or publish images. Test-only runs pull
the public images without authentication. Third-party actions are commit-pinned,
and Dependabot proposes updates. The workflow requests package write access for
release checks and publishing, and repository write access only for version
reservations.

After pushing this project:

1. In **Settings > General > Pull Requests**, enable **Allow squash merging**
   and disable merge commits and rebase merging. Set the default squash message
   to the pull request title and description. The person merging can still
   edit that message and must preserve the intended title and breaking-change
   footer. See GitHub's [squash merge settings](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/configuring-commit-squashing-for-pull-requests).
2. In **Settings > Branches**, protect `main`: require a pull request and
   require **Image tests** and **Check pull request title** as status checks.
   Run the workflows on a pull request first if the checks are not yet available
   to select. **Image tests** waits for version selection and every test matrix
   job, fails if required validation fails or is cancelled, and passes without
   image tests for unrelated changes. Require this stable check, not **Check image
   changes** or the individual version/architecture checks. The title check
   validates Conventional Commit titles for every pull request, including
   unrelated changes, but cannot guarantee the final edited squash message.
   Both required checks run for merge queues too. Without a merge queue, also
   require branches to be up to date before merging so checks cover the current
   target branch.
   Consider restricting bypasses so these requirements apply to maintainers too.
   See GitHub's [branch protection instructions](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/managing-a-branch-protection-rule).
3. GitHub creates `GITHUB_TOKEN` for each job; there is no existing token to
   update. The workflow already requests `packages: write` for publishing and
   `contents: write` for version reservations, so a repository-wide write
   default is unnecessary. Check **Settings > Actions > General** and any
   organization policies if Actions or token permissions are restricted. Tag
   protection rules must also allow the workflow to create `image-v*` tags.
   See GitHub's [token permissions guide](https://docs.github.com/en/actions/tutorials/authenticate-with-github_token).
4. Run the workflow on `main` (or let the push trigger it).
5. Verify an anonymous pull of a published combined tag, for example
   `ghcr.io/tuuliplus/matomo-apache-image:matomo-6.0.0-image-0.1.0` if that
   combination was selected.

GitHub schedules can be delayed and are disabled after prolonged inactivity in
public repositories. Monitor workflow failures and scheduled-run activity.
The schedule is a polling mechanism, not an immediate upstream webhook.

## Configuration Rationale

The Dockerfiles, Apache/PHP/Matomo settings, Compose example, ignore files and
GitHub configuration contain comments beside each directive or field explaining
both its purpose and the reason it is present. Comments on section headers also
explain the scope of the enclosed settings; closing delimiters and continuation
lines are syntax, not additional configuration. Workflow shell commands are
explained beside the commands, with multi-line arguments described before the
command so comments cannot break shell line continuations.

The two Matomo PHP configuration hooks are annotated too. Entrypoint,
release-selection and test programs are executable code rather than configuration;
their implementation is not commented line by line.

### JSON Test-Plugin Metadata

JSON does not permit comments, so the fields in
[`tests/fixtures/ImageTest/plugin.json`](tests/fixtures/ImageTest/plugin.json)
are documented here instead of adding invalid comments or nonstandard keys:

| Field | Purpose and reason |
| --- | --- |
| Top-level object | Supplies the single plugin metadata object Matomo reads during discovery and activation. |
| `name: "ImageTest"` | Matches the fixture directory and PHP class namespace so the external-plugin activation test discovers the intended plugin. |
| `version: "1.0.0"` | Gives Matomo a stable fixture version for plugin installation/update bookkeeping; this is not a production plugin release. |
| `description` | Identifies the fixture as test-only in Matomo's plugin listing, avoiding confusion with a deployable plugin. |
| `require` | Groups compatibility constraints that Matomo evaluates before activation. |
| `require.matomo: ">=5.14.3,<7.0.0-b1"` | Explicitly allows both supported major versions; Matomo otherwise infers an upper bound from the minimum. |

## Upstream References and Licenses

- [Official Matomo Apache Dockerfile](https://github.com/matomo-org/docker/blob/master/apache/Dockerfile):
  PHP baseline, extensions and signature verification.
- [Matomo configuration chain](https://github.com/matomo-org/matomo/blob/6.0.0/core/Application/Kernel/GlobalSettingsProvider.php)
  and [INI merge semantics](https://github.com/matomo-org/matomo/blob/6.0.0/core/Config/IniFileChain.php).
- [Native external plugin directories](https://github.com/matomo-org/matomo/blob/6.0.0/core/Plugin/Manager.php).
- [Matomo's generated access restrictions](https://github.com/matomo-org/matomo/blob/6.0.0/plugins/Installation/ServerFilesGenerator.php).
- [ExtraTools requirements](https://github.com/Digitalist-Open-Cloud/Matomo-Plugin-ExtraTools)

Matomo is GPL-3.0-or-later; its distribution licenses are retained in the image.
PHP, Apache, Debian packages and other bundled dependencies retain their own
licenses. Corresponding Matomo source is available from its versioned
[upstream repository](https://github.com/matomo-org/matomo) and signed release
archives. Packaging files in this repository are licensed under MIT.
