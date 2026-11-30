#!/bin/sh
set -eu

if [ "$(id -u)" = 0 ]; then
    for directory in config geoip tagmanager misc/user; do
        mkdir -p "/var/lib/matomo/$directory"
    done
    # Only the state volume is writable; never change ownership of host plugin/config mounts.
    chown -R www-data:www-data /var/lib/matomo
    ln -sfn /etc/matomo/common.config.ini.php /var/lib/matomo/config/common.config.ini.php
    ln -sfn /usr/local/share/matomo/config.php /var/lib/matomo/config/config.php
fi

if [ ! -d /var/lib/matomo/config ] || [ ! -L /var/lib/matomo/config/config.php ]; then
    echo >&2 "Matomo state is not initialized. Start the container with the default user first."
    exit 1
fi

if [ -e /etc/matomo/common.config.ini.php ]; then
    php -r '
        require "/var/www/html/vendor/autoload.php";
        (new Matomo\Ini\IniReader())->readFile("/etc/matomo/common.config.ini.php");
    '
elif [ -L /etc/matomo/common.config.ini.php ]; then
    echo >&2 "The common configuration symlink has no readable target."
    exit 1
fi

for plugin in /opt/matomo/plugins/*; do
    [ -e "$plugin" ] || [ -L "$plugin" ] || continue
    if [ ! -d "$plugin" ] || [ -L "$plugin" ]; then
        echo >&2 "Custom plugins must be directories, not files or symlinks: $plugin"
        exit 1
    fi
    name="$(basename "$plugin")"
    if [ -e "/var/www/html/plugins/$name" ]; then
        echo >&2 "Custom plugin conflicts with a bundled plugin: $name"
        exit 1
    fi
done

exec docker-php-entrypoint "$@"
