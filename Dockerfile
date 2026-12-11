# Use this version for local builds; let the publishing workflow select newer stable releases.
ARG MATOMO_VERSION=6.0.0

# Share one pinned base image between both stages so updates only need one edit.
# Trixie is Debian 13.
ARG PHP_IMAGE=php:8.4.28-apache-trixie

# Check the download in a separate build stage so verification tools stay out of the final image.
FROM ${PHP_IMAGE} AS matomo-source
# Pass the selected version into this stage so it downloads the requested release.
ARG MATOMO_VERSION

# Stop on errors or missing values, and show commands to make failed builds easier to diagnose.
RUN set -eux; \
    # Reject unexpected version formats so download addresses use only stable release numbers.
    echo "$MATOMO_VERSION" | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$'; \
    # Refresh the package list so the verification tools can be installed reliably.
    apt-get update; \
    # Install only the tools needed to download Matomo's signing key and check its signature.
    apt-get install -y --no-install-recommends gnupg dirmngr; \
    # Download the chosen release; retry temporary failures and stop if the download fails.
    curl -fsSL --retry 3 "https://builds.matomo.org/matomo-${MATOMO_VERSION}.tar.gz" -o /tmp/matomo.tar.gz; \
    # Download the matching signature so the release can be checked before using it.
    curl -fsSL --retry 3 "https://builds.matomo.org/matomo-${MATOMO_VERSION}.tar.gz.asc" -o /tmp/matomo.tar.gz.asc; \
    # Keep trusted keys separate so only Matomo's signing key can verify this download.
    export GNUPGHOME="$(mktemp -d)"; \
    # Fetch Matomo's signing key over an encrypted connection.
    gpg --batch --keyserver hkps://keyserver.ubuntu.com \
        # Identify Matomo's key by its full fingerprint to avoid accepting a different signing key.
        --recv-keys F529A27008477483777FC23D63BB30D0E5D2C749; \
    # Refuse to use the download unless its signature matches Matomo's key.
    gpg --batch --verify /tmp/matomo.tar.gz.asc /tmp/matomo.tar.gz; \
    # Keep the verified release separate so only Matomo's files enter the final image.
    mkdir /release; \
    # Remove the extra matomo folder so the files will sit directly in Apache's website folder.
    tar -xzf /tmp/matomo.tar.gz --strip-components=1 -C /release; \
    # Stop background key-download helpers when they are no longer needed.
    gpgconf --kill all

# Use the official PHP/Apache image instead of maintaining our own web-server installation.
FROM ${PHP_IMAGE}
# Record the same Matomo version that was selected for the download.
ARG MATOMO_VERSION

# Give the image a readable name when it is listed in a registry.
LABEL org.opencontainers.image.title="Matomo Apache" \
      # Explain how this image is used without implying it is the official Matomo image.
      org.opencontainers.image.description="Image-managed Matomo with directory-mounted configuration and plugins" \
      # Help users find the source and connect the GitHub package to this repository.
      org.opencontainers.image.source="https://github.com/tuuliplus/matomo-image-apache" \
      # Show the included Matomo version even if the registry tag later points to a different build.
      org.opencontainers.image.version="${MATOMO_VERSION}"

# Let users check the included Matomo version from the container's environment.
ENV MATOMO_VERSION="${MATOMO_VERSION}" \
    # Let Matomo find both its included plugins and extra plugins mounted from the host.
    MATOMO_PLUGIN_DIRS="/var/www/html/plugins;/plugins:/opt/matomo/plugins;/custom-plugins"

# Stop on errors so missing dependencies cannot produce a seemingly successful build.
RUN set -eux; \
    # Remember the base image's packages so cleanup does not remove PHP or Apache dependencies.
    savedAptMark="$(apt-mark showmanual)"; \
    # Refresh the package list so the required tools and libraries can be installed reliably.
    apt-get update; \
    # Install only what the database tools and additional PHP features need.
    apt-get install -y --no-install-recommends \
        # Provide MySQL-compatible clients from MariaDB for ExtraTools database commands.
        default-mysql-client \
        # Run scheduled Matomo archiving in the separate Compose service.
        cron \
        # Supply the files needed to build PHP's image, ZIP and international-text support.
        libfreetype-dev libjpeg62-turbo-dev libpng-dev libzip-dev libonig-dev; \
    # Let Matomo generate images and reports that use fonts and JPEG images.
    docker-php-ext-configure gd --with-freetype --with-jpeg; \
    # Add PHP features needed by Matomo and plugins; use available CPUs to shorten the build.
    docker-php-ext-install -j "$(nproc)" bcmath gd mbstring mysqli pdo_mysql zip; \
    # Let the QueuedTracking plugin use a Redis queue; it requires phpredis for a single Redis server.
    # Pin the release so extension upgrades are deliberate.
    pecl install redis-6.3.0; \
    # Load the extension compiled by PECL, which docker-php-ext-install does not do for PECL packages.
    docker-php-ext-enable redis; \
    # Discard PECL's download and build cache, which is not needed at runtime.
    rm -rf /tmp/pear; \
    # Allow temporary build packages to be removed once the PHP features have been compiled.
    apt-mark auto '.*' > /dev/null; \
    # Keep the base image's packages and database tools when removing build-only packages.
    apt-mark manual $savedAptMark default-mysql-client cron; \
    # Find the system libraries PHP still needs before removing the build tools.
    ldd "$(php -r 'echo ini_get("extension_dir");')"/*.so \
        # Skip libraries supplied by PHP itself and use paths Debian can match to its packages.
        | awk '/=>/ { so = $(NF-1); if (index(so, "/usr/local/") == 1) next; gsub("^/(usr/)?", "", so); print so }' \
        # Avoid repeated package lookups for libraries shared by several PHP extensions.
        | sort -u \
        # Identify which installed packages must stay to provide these libraries.
        | xargs -r dpkg-query --search \
        # Keep complete package names so cleanup protects the correct libraries.
        | awk 'sub(":$", "", $1) { print $1 }' \
        # Avoid processing the same package repeatedly when it supplies several libraries.
        | sort -u \
        # Protect these libraries from cleanup so the PHP features will still work.
        | xargs -r apt-mark manual; \
    # Remove build-only packages to keep the finished image small.
    apt-get purge -y --auto-remove -o APT::AutoRemove::RecommendsImportant=false; \
    # Discard package lists and download leftovers that are only useful during the build.
    apt-get dist-clean; \
    # Use PHP's production defaults so we only need to maintain our own small changes.
    cp "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini"; \
    # Enable the header controls needed to stop browsers caching Tag Manager previews.
    a2enmod headers; \
    # Fail the build if a required PHP feature is missing after compilation and cleanup.
    php -r 'foreach (["bcmath", "gd", "mbstring", "mysqli", "pdo_mysql", "redis", "zip", "json", "posix"] as $extension) { if (!extension_loaded($extension)) { throw new RuntimeException("Missing extension: " . $extension); } }'

# Keep Matomo's code in the image so replacing the image also replaces the application.
COPY --from=matomo-source /release/ /var/www/html/
# Save installation settings outside the application code so they survive image upgrades.
COPY image/bootstrap.php /var/www/html/bootstrap.php
# Keep our storage settings read-only and separate from the user's saved configuration.
COPY image/config.php /usr/local/share/matomo/config.php
# Run Matomo's archive command from cron as the unprivileged web-server user.
COPY --chmod=755 image/matomo-archive /usr/local/bin/matomo-archive
# Prepare the configurable cron service without changing the web-server entrypoint.
COPY --chmod=755 image/matomo-cron /usr/local/bin/matomo-cron
# Keep the cron entry template available to the cron service at startup.
COPY image/matomo-archive.cron /usr/local/share/matomo/matomo-archive.cron
# Preserve Matomo's expected placeholder in persistent state after misc/user becomes a symlink.
COPY --from=matomo-source /release/misc/user/index.html /usr/local/share/matomo/misc-user-index.html
# Include the license so people receiving the image can see the terms for its custom files.
COPY LICENSE /usr/local/share/matomo/LICENSE.image
# Include default settings independently of the editable host example.
COPY image/common.config.ini.php /etc/matomo/common.config.ini.php
# Apply Matomo-specific PHP settings without replacing PHP's production defaults.
COPY image/matomo.ini /usr/local/etc/php/conf.d/matomo.ini
# Apply the access rules before anyone can reach the web installer.
# Load after Debian's defaults so our settings for hiding server versions take effect.
COPY image/zz-matomo.conf /etc/apache2/conf-enabled/zz-matomo.conf
# Make the startup script executable even if the source checkout did not preserve permissions.
COPY --chmod=755 image/matomo-entrypoint /usr/local/bin/matomo-entrypoint

# Create Matomo's own access rules during the build so private folders are protected before setup.
RUN php <<'PHP'
<?php
// Generate rules for the application folders, not the saved-data folder used after startup.
define('PIWIK_DOCUMENT_ROOT', '/var/www/html');
define('PIWIK_INCLUDE_PATH', PIWIK_DOCUMENT_ROOT);
define('PIWIK_USER_PATH', PIWIK_DOCUMENT_ROOT);
// Give Matomo a temporary configuration so its rule generator can run without a database setup.
$localConfig = PIWIK_DOCUMENT_ROOT . '/config/config.ini.php';
if (file_put_contents($localConfig, "; <?php exit; ?>\n") === false) {
    throw new RuntimeException('Cannot create build-only Matomo configuration');
}
require PIWIK_DOCUMENT_ROOT . '/core/bootstrap.php';
(new Piwik\Application\Environment('cli'))->init();
// Use Matomo's rules instead of maintaining a second set as Matomo changes.
Piwik\Plugins\Installation\ServerFilesGenerator::createHtAccessFiles();
// Check the files because Matomo's generator does not report failed writes.
foreach (['config', 'core', 'lang', 'tmp', 'libs', 'vendor', 'plugins', 'misc', 'node_modules', 'js'] as $directory) {
    $path = PIWIK_DOCUMENT_ROOT . '/' . $directory . '/.htaccess';
    if (!is_file($path) || filesize($path) === 0) {
        throw new RuntimeException('Missing generated Matomo access rules: ' . $path);
    }
}
// Remove the temporary configuration so new containers still show the installer.
if (!unlink($localConfig)) {
    throw new RuntimeException('Cannot remove build-only Matomo configuration');
}
PHP

# Stop the build if file permissions or storage locations cannot be set up safely.
RUN set -eux; \
    # Prevent the web server from changing application code; updates must come from a new image.
    chown -R root:root /var/www/html; \
    # Prevent other users in the container from changing application code too.
    chmod -R go-w /var/www/html; \
    # Let Matomo write caches and temporary files without making the rest of the application writable.
    chown -R www-data:www-data /var/www/html/tmp; \
    # Let plugins add tracking features by regenerating these two JavaScript tracker files.
    chown www-data:www-data /var/www/html/matomo.js /var/www/html/piwik.js; \
    # Keep saved data and custom plugins in separate locations so neither hides application code.
    mkdir -p /var/lib/matomo /opt/matomo/plugins; \
    # Provide an empty directory for optional host-mounted Apache configuration.
    mkdir -p /etc/apache2/custom-conf; \
    # Provide an empty directory for optional host-mounted PHP configuration.
    mkdir -p /usr/local/etc/php/custom-conf; \
    # Make the upstream console available by name without changing its application path.
    ln -s /var/www/html/console /usr/local/bin/console; \
    # Keep generated Tag Manager files across upgrades while using the location Matomo expects.
    ln -s /var/lib/matomo/tagmanager /var/www/html/tagmanager; \
    # Remove the empty logo placeholder so the folder can be replaced with a link to saved data.
    rm /var/www/html/misc/user/index.html; \
    # Fail if Matomo adds other files here so a future update cannot silently delete them.
    rmdir /var/www/html/misc/user; \
    # Keep uploaded logos across upgrades without changing their normal addresses.
    ln -s /var/lib/matomo/misc/user /var/www/html/misc/user; \
    # Catch invalid Apache settings during the build rather than when the image is deployed.
    apache2ctl -t

# Give Apache 30 seconds to start and limit each check to 5 seconds so a stuck request ends quickly.
# Check the web server without needing a finished installation, so new containers can be healthy.
HEALTHCHECK --timeout=5s --start-period=30s \
    # Request a bundled tracker file to detect web-server errors without depending on the database.
    CMD curl --fail --silent --show-error http://127.0.0.1/matomo.js -o /dev/null || exit 1

# Prepare saved-data folders and check mounted settings before starting the web server.
ENTRYPOINT ["matomo-entrypoint"]
# Keep Apache as the main process so stopping the container also stops the web server.
CMD ["apache2-foreground"]
