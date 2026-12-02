# Matomo Apache image

An image-managed Matomo installation for Docker and Podman, based directly on
the official `php:8.4.28-apache-trixie` image. Here, `trixie` means Debian 13,
the underlying operating system. PHP's patch version is pinned so upgrades are
deliberate. Images are built for **Matomo 5** and the current stable release
(initially **Matomo 6.0.0**).

```text
ghcr.io/tuuliplus/matomo-apache-image:6.0.0
ghcr.io/tuuliplus/matomo-apache-image:5
```

Images are published after CI passes, not simply because an upstream tag exists.
The publishing workflow must first be pushed to `main`; the registry is not
populated by a local build.

## Requirements

To run the image, install Docker Engine or Podman. Compose is required if you
want to use the example stack or run the integration tests:

- Docker: Docker Compose v2, invoked as `docker compose`.
- Podman: a compatible Compose provider for `podman compose`.

The integration tests also require `sh`, the selected runtime's Compose command
and image build support, plus `curl` and `openssl`. Build the test image first
as shown in [Validation](#validation). Set `CONTAINER_RUNTIME=podman` to run
the same tests with Podman.

## Quick start

Copy [example/.env.example](./example/.env.example) and replace the password placeholders with
two different, strong passwords:

```sh
cd example
cp .env.example .env
```

The example `.env` sets the required `MATOMO_ARCHIVE_SCHEDULE` to five minutes
past each hour. Change it there to use another supported cron schedule.

Copy the example to your own ignored deployment file, then start the services:

```sh
cp compose.example.yaml compose.yaml
docker compose up -d --pull always
```

The included `plugins/` directory is ready for custom plugins; its contents
other than `.gitkeep` are ignored by Git.

Open <http://localhost:8080> locally, or `http://your-server:8080` on a remote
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
HTTP on port 8080 on all network interfaces, **including the installer**. Anyone
who can reach that port can access the unfinished installer. The database port
is not published. This is a starting point, not a complete production deployment.
Put a TLS reverse proxy in front, configure trusted hosts and proxy headers for
your deployment, and back up both persistent volumes.

MariaDB uses the exact version tag `11.4.14` rather than a moving series tag.
Update that version deliberately when applying database updates.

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

## Storage and configuration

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

Edit the supplied `config/common.config.ini.php`, keeping its PHP exit header:

```ini
; <?php exit; ?> DO NOT REMOVE THIS LINE
[General]
enable_auto_update = 0
enable_browser_archiving_triggering = 0
```

The image has its own default configuration in
[`image/common.config.ini.php`](./image/common.config.ini.php). The example
starts with the same settings but is independent: editing it does not change
the image or include deployment settings in the build.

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

## Custom Apache configuration

To add Apache settings without replacing the image's configuration, add `.conf`
files to the included `apache-conf` directory. Its contents other than
`.gitkeep` are ignored by Git. For example, `apache-conf/custom.conf` could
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

## Custom PHP configuration

To add PHP settings without replacing the image's `matomo.ini`, add `.ini`
files to the included `example/php-conf` directory. Its contents other than
`.gitkeep` are ignored by Git. For example, `php-conf/custom.ini` could contain:

```ini
memory_limit = 512M
```

Uncomment the optional `php-conf` directory mount in the example Compose file,
then recreate the service:

```sh
docker compose up -d --force-recreate matomo
docker compose exec matomo php -r 'echo ini_get("memory_limit"), PHP_EOL;'
```

The directory's regular `.ini` files are copied into PHP's configuration
directory after the image and Matomo settings are prepared. Recreate the
container after edits. Invalid or unsupported settings can prevent PHP or
Apache from starting. Mount the directory, not one file; directories and
symlinks inside it are rejected.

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

- Debian's `default-mysql-client`, providing MySQL-compatible clients from
  MariaDB: `mysql`, `mysqldump`, `mysqladmin` and `mariadb-dump`. These are not
  Oracle's MySQL client distribution.
- PHP JSON, which is built into PHP 8 and is verified during the build.

**These dependencies do not make an incompatible plugin compatible.** As
checked on 2026-11-30, ExtraTools' default `5.x-dev` branch declares
`matomo >=5.14.1,<6.0.0-b1`, excluding Matomo 6.0.0. No Matomo 6 branch was
available. Matomo 5 images satisfy that declared Matomo version constraint;
check the chosen plugin release's other requirements and test it before use.
Use a release explicitly supporting Matomo 6 when upstream provides one; this
project does not patch its metadata or disable compatibility checks.
ExtraTools is intentionally not bundled or automatically downloaded.

For a compatible ExtraTools release, set
`always_load_commands_from_plugin = ExtraTools` in `[General]` of the common
configuration to expose its installer command before installation. Consult its
documentation before using `matomo:install`: it can drop the database unless
`--do-not-drop-db` is supplied.

## Updating Matomo

Update by replacing the image, **not** by downloading code in Matomo's web UI.
Version tags are refreshed when PHP/Debian packages are rebuilt or image fixes
are published, even when the Matomo version stays the same. Use an image digest
or the unique `<version>-build-<run>-<attempt>` tag for an exact deployment.
Avoid `latest` in production if updates must be reviewed.

Compose normally reuses locally cached images for versioned tags, so
`docker compose up -d` alone does not fetch a newer build of the same tag.
Always pull when applying updates: use `docker compose up -d --pull always`
for same-version image refreshes, or explicitly pull before recreating services
as shown below. Compose recreates containers whose image changed; persistent
volumes are preserved.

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

The Compose example includes an `archiver` service that runs Matomo's archive
command as `www-data` using the required `MATOMO_ARCHIVE_SCHEDULE` from `.env`.
The example schedule is five minutes past each hour; use a five-field cron
schedule such as `*/15 * * * *` to run every 15 minutes. The service shares the web
container's state, configuration and custom plugins. Schedules use the container's
timezone (UTC by default). Output and errors from each run appear in
`docker compose logs archiver`; no output is expected before the first run.
Cron opens the container log as root, then runs Matomo as `www-data`.
Browser-triggered
archiving is disabled by the baked-in common configuration, so keep a scheduled
archiver enabled. For deployments without the example service, schedule the
command separately:

```sh
docker compose exec --user www-data matomo php console core:archive --url=https://analytics.example.com/
```

Ensure the scheduled command succeeds before relying on archived reports.

## Podman

The image uses ordinary OCI/container features. With a Compose provider
installed, copy `compose.example.yaml` to `compose.yaml` as above and run
`podman compose up -d`. Alternatively, with an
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

## Release automation

The GitHub Actions workflow checks pull requests and `main` pushes for relevant
changes. Changes to the Dockerfile, image files, build context rules, license,
or workflow build and test images; a push to `main` publishes them. Test or
example changes run the tests against the published `5` and `latest` images,
without building or publishing replacement images. The integration test still
builds a temporary derivative image to check upgrade behavior. Unrelated changes,
such as README edits, do not run the image tests or publish images.

Manual dispatches and the daily run at 04:23 UTC always rebuild. For those runs
and image-changing pushes, the workflow selects the numerically newest stable
release and newest stable Matomo 5 release from Matomo's published GitHub
releases, then builds both signed distributions. This keeps a newer Matomo 5
backport from moving `latest` backwards. The current-release baseline is in the Dockerfile; the Matomo 5
baseline (5.14.3) is in the release resolver. Malformed selected versions,
releases older than their baselines and lookup failures are errors, not a
fallback to an outdated release. New current major releases are also built, but
published only if the tests pass; deployment remains your explicit decision.

Both `linux/amd64` and `linux/arm64` are built and integration-tested on native
GitHub-hosted runners. Each passing image is pushed under its unique
architecture build tag. Only after **all** version/architecture combinations
pass are multi-platform manifests published under:

- `<version>` (for example `6.0.0`)
- `<major>` (for example `5` or `6`, refreshed to that series' selected release)
- `<version>-build-<run>-<attempt>` (unique rebuild)
- `latest` (the current stable release only, never the separate Matomo 5 build)

The workflow tracks Matomo 5 and the current release, not every intermediate
major. When the current release moves to a new major, the former current major
tag stops receiving updates.

There is no second, untested rebuild between testing and publishing. Daily
rebuilds also refresh the official PHP base and Debian security packages.
Publication is skipped if newer image changes have reached `main` while the
build was running.
Pull requests with image changes test both pinned baselines and never log in or
publish. Test-only runs require the repository's `5` and `latest` packages to
be publicly pullable. Third-party actions are commit-pinned so upstream tag
changes cannot silently replace the code running in a publishing job; Dependabot
proposes updates. The publishing token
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

## Configuration rationale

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

### JSON test-plugin metadata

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

### Removed redundant or unused configuration

- The five OPcache assignments repeated PHP 8.4's built-in defaults:
  `memory_consumption=128`, `interned_strings_buffer=8`,
  `max_accelerated_files=10000`, `validate_timestamps=1` and `revalidate_freq=2`.
  The overlay now inherits them.
- `WORKDIR /var/www/html` and `EXPOSE 80` repeated the official PHP/Apache base
  image's metadata. Both remain inherited.
- The health check's `--interval=30s` and `--retries=3` repeated Docker's
  defaults. Its non-default timeout and startup grace period remain explicit.
- The Docker build-context exception for the Dockerfile was unnecessary:
  builders receive the build definition even when it is excluded from the
  general-purpose context.
- The workflow's `cancel-in-progress: false` repeated GitHub Actions' default.
  The concurrency group still serializes publication.
- The Python cache ignore pattern had no producer in this non-Python project.
- The test plugin's PHP 8.2 minimum had no justification in its minimal fixture
  code. Matomo checks its own PHP requirements; the fixture now declares only
  the Matomo-version compatibility that this project's tests actually exercise.
- Saving Matomo's placeholder logo directory under an unused image path had no
  consumer. The build now removes only its shipped placeholder file and requires
  the directory to be empty before replacing it with the persistent-state link.
  Unexpected new upstream contents will fail the build for review.

## Validation

```sh
node --test tests/resolve-version.test.mjs tests/workflow.test.mjs
docker build --pull -t matomo-apache-image:test .
sh tests/image.sh matomo-apache-image:test
docker build --pull --build-arg MATOMO_VERSION=5.14.3 -t matomo-apache-image:test-5 .
sh tests/image.sh matomo-apache-image:test-5
# On a Podman host:
CONTAINER_RUNTIME=podman sh tests/image.sh matomo-apache-image:test
```

The integration test creates and removes its own containers, network and state
volume using the services in `example/compose.example.yaml` and an isolated Compose
project. It generates a temporary Compose copy for the test image, mounts and
ephemeral port, leaving the example unchanged. It checks PHP/client
availability, installer access, a real MariaDB
installation and CLI migrations, plugin activation/autoloading, common/local
configuration precedence, a Matomo status report with no errors, atomic
directory-mounted configuration replacement, HTTP denies and allowed assets,
persistent generated files, and recreation with a derivative image containing
a new default and directory-mounted Apache settings, including an atomic file
replacement. The tests require Docker Compose; for Podman, `podman compose`
must have a compatible Compose provider installed.
It also checks startup failures for invalid Apache and INI configuration and
plugin collisions. The derivative-image check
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
