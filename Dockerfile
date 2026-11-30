ARG MATOMO_VERSION=6.0.0

FROM php:8.4-apache-trixie AS matomo-source
ARG MATOMO_VERSION

RUN set -eux; \
    echo "$MATOMO_VERSION" | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$'; \
    apt-get update; \
    apt-get install -y --no-install-recommends gnupg dirmngr; \
    curl -fsSL --retry 3 "https://builds.matomo.org/matomo-${MATOMO_VERSION}.tar.gz" -o /tmp/matomo.tar.gz; \
    curl -fsSL --retry 3 "https://builds.matomo.org/matomo-${MATOMO_VERSION}.tar.gz.asc" -o /tmp/matomo.tar.gz.asc; \
    export GNUPGHOME="$(mktemp -d)"; \
    gpg --batch --keyserver hkps://keyserver.ubuntu.com \
        --recv-keys F529A27008477483777FC23D63BB30D0E5D2C749; \
    gpg --batch --verify /tmp/matomo.tar.gz.asc /tmp/matomo.tar.gz; \
    mkdir /release; \
    tar -xzf /tmp/matomo.tar.gz --strip-components=1 -C /release; \
    gpgconf --kill all

FROM php:8.4-apache-trixie
ARG MATOMO_VERSION

LABEL org.opencontainers.image.title="Matomo Apache" \
      org.opencontainers.image.description="Image-managed Matomo with directory-mounted configuration and plugins" \
      org.opencontainers.image.source="https://github.com/tuuliplus/matomo-apache-image" \
      org.opencontainers.image.version="${MATOMO_VERSION}"

ENV MATOMO_VERSION="${MATOMO_VERSION}" \
    MATOMO_PLUGIN_DIRS="/var/www/html/plugins;/plugins:/opt/matomo/plugins;/custom-plugins"

RUN set -eux; \
    savedAptMark="$(apt-mark showmanual)"; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
        default-mysql-client \
        libfreetype-dev libjpeg62-turbo-dev libpng-dev libzip-dev libonig-dev; \
    docker-php-ext-configure gd --with-freetype --with-jpeg; \
    docker-php-ext-install -j "$(nproc)" bcmath gd mbstring mysqli pdo_mysql zip; \
    apt-mark auto '.*' > /dev/null; \
    apt-mark manual $savedAptMark default-mysql-client; \
    ldd "$(php -r 'echo ini_get("extension_dir");')"/*.so \
        | awk '/=>/ { so = $(NF-1); if (index(so, "/usr/local/") == 1) next; gsub("^/(usr/)?", "", so); print so }' \
        | sort -u \
        | xargs -r dpkg-query --search \
        | awk 'sub(":$", "", $1) { print $1 }' \
        | sort -u \
        | xargs -r apt-mark manual; \
    apt-get purge -y --auto-remove -o APT::AutoRemove::RecommendsImportant=false; \
    apt-get dist-clean; \
    cp "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini"; \
    a2enmod headers; \
    php -r 'foreach (["bcmath", "gd", "mbstring", "mysqli", "pdo_mysql", "zip", "json"] as $extension) { if (!extension_loaded($extension)) { throw new RuntimeException("Missing extension: " . $extension); } }'

COPY --from=matomo-source /release/ /var/www/html/
COPY image/bootstrap.php /var/www/html/bootstrap.php
COPY image/config.php /usr/local/share/matomo/config.php
COPY LICENSE /usr/local/share/matomo/LICENSE.image
COPY image/common.config.ini.php /etc/matomo/common.config.ini.php
COPY image/php.ini /usr/local/etc/php/conf.d/matomo.ini
COPY image/apache.conf /etc/apache2/conf-enabled/matomo.conf
COPY --chmod=755 image/entrypoint.sh /usr/local/bin/matomo-entrypoint

RUN set -eux; \
    chown -R root:root /var/www/html; \
    chmod -R go-w /var/www/html; \
    chown -R www-data:www-data /var/www/html/tmp; \
    chown www-data:www-data /var/www/html/matomo.js /var/www/html/piwik.js; \
    mkdir -p /var/lib/matomo /opt/matomo/plugins; \
    ln -s /var/lib/matomo/tagmanager /var/www/html/tagmanager; \
    mv /var/www/html/misc/user /usr/local/share/matomo/misc-user; \
    ln -s /var/lib/matomo/misc/user /var/www/html/misc/user; \
    apache2ctl -t

WORKDIR /var/www/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD curl --fail --silent --show-error http://127.0.0.1/matomo.js -o /dev/null || exit 1

ENTRYPOINT ["matomo-entrypoint"]
CMD ["apache2-foreground"]
