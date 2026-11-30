#!/bin/sh
set -eu

runtime="${CONTAINER_RUNTIME:-docker}"
image="${1:-matomo-apache-image:test}"
platform="linux/$("$runtime" image inspect "$image" --format '{{.Architecture}}')"
root="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
temporary="$(mktemp -d)"
name="matomo-image-test-$(date +%s)-$$"
database="$name-db"
network="$name-net"
volume="$name-state"
upgrade="$name:upgrade"
password="$(openssl rand -hex 16)"

cleanup() {
    status=$?
    trap - EXIT
    if [ "$status" -ne 0 ]; then
        "$runtime" logs "$name" >&2 || true
        "$runtime" logs "$database" >&2 || true
    fi
    "$runtime" rm -fv "$name" "$database" >/dev/null 2>&1 || true
    "$runtime" network rm "$network" >/dev/null 2>&1 || true
    "$runtime" volume rm "$volume" >/dev/null 2>&1 || true
    "$runtime" image rm "$upgrade" >/dev/null 2>&1 || true
    rm -rf "$temporary"
    exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

mkdir -p "$temporary/config" "$temporary/plugins"
cp "$root/tests/fixtures/common.config.ini.php" "$temporary/config/common.config.ini.php"
cp -R "$root/tests/fixtures/ImageTest" "$temporary/plugins/"
mkdir "$temporary/plugins/ImageTest/.private"
cp "$root/tests/fixtures/ImageTest/asset.js" "$temporary/plugins/ImageTest/.private/asset.js"

"$runtime" network create "$network" >/dev/null
"$runtime" volume create "$volume" >/dev/null
"$runtime" run -d --name "$database" --network "$network" \
    -e MARIADB_DATABASE=matomo -e MARIADB_USER=matomo \
    -e "MARIADB_PASSWORD=$password" -e "MARIADB_ROOT_PASSWORD=$password" \
    mariadb:11.4 >/dev/null

attempt=0
until "$runtime" exec "$database" healthcheck.sh --connect --innodb_initialized >/dev/null 2>&1; do
    attempt=$((attempt + 1))
    [ "$attempt" -lt 60 ] || { echo >&2 "Database did not become ready"; exit 1; }
    sleep 2
done

start() {
    "$runtime" run -d --platform "$platform" --name "$name" --network "$network" \
        -p 127.0.0.1::80 \
        -e "TEST_DB_HOST=$database" -e "TEST_DB_PASSWORD=$password" \
        -v "$volume:/var/lib/matomo" \
        -v "$temporary/config:/etc/matomo:ro" \
        -v "$temporary/plugins:/opt/matomo/plugins:ro" \
        "$1" >/dev/null
    port="$("$runtime" port "$name" 80/tcp | head -n 1 | sed 's/.*://')"
    url="http://127.0.0.1:$port"
    attempt=0
    until curl -fsS "$url/matomo.js" -o /dev/null; do
        attempt=$((attempt + 1))
        [ "$attempt" -lt 30 ] || { echo >&2 "Apache did not become ready"; exit 1; }
        sleep 1
    done
}

http_status() {
    actual="$(curl --path-as-is -sS -o "$temporary/response" -w '%{http_code}' "$url$1")"
    [ "$actual" = "$2" ] || { echo >&2 "$1 returned $actual, expected $2"; exit 1; }
}

probe() {
    "$runtime" exec --user www-data "$name" php /tmp/image-config-test.php "$@"
}

start "$image"
"$runtime" cp "$root/tests/config.php" "$name:/tmp/image-config-test.php"
"$runtime" cp "$root/tests/install.php" "$name:/tmp/image-install-test.php"
"$runtime" exec "$name" php -r '
    foreach (["json", "gd", "mbstring", "mysqli", "pdo_mysql", "zip", "bcmath", "Zend OPcache"] as $extension) {
        if (!extension_loaded($extension)) throw new RuntimeException("Missing PHP extension: " . $extension);
    }
'
"$runtime" exec "$name" sh -c 'mysql --version; mysqldump --version; mysqladmin --version'
"$runtime" exec "$name" apache2ctl -t

http_status "/index.php?module=Installation&action=welcome" 200
http_status "/index.php?module=Installation&action=systemCheck" 200
if grep -q "couldn&#039;t write\|couldn't write" "$temporary/response"; then
    echo >&2 "Installer write checks failed"
    exit 1
fi
probe de first
"$runtime" exec --user www-data "$name" php /tmp/image-install-test.php
"$runtime" exec --user www-data "$name" php console core:update --yes
"$runtime" exec --user www-data "$name" php console plugin:activate ImageTest
"$runtime" exec --user www-data "$name" php console config:set 'General.default_language="fi"'
probe fi first

"$runtime" cp "$root/tests/fixtures/ImageTest/asset.js" "$name:/var/www/html/tmp/private.js"
for path in /tmp/private.js /config/global.ini.php /core/Config.php /lang/en.json \
    /vendor/autoload.php /plugins/CoreHome/CoreHome.php /custom-plugins/ImageTest/private.php \
    /custom-plugins/ImageTest/plugin.json /custom-plugins/ImageTest/.private/asset.js /bootstrap.php /console; do
    http_status "$path" 403
done
http_status /custom-plugins/ImageTest/asset.js 200
http_status /custom-plugins/ImageTest/ 403
http_status /plugins/Morpheus/images/logo.svg 200
http_status /matomo.js 200
http_status "/matomo.php?idsite=1&rec=1&url=https%3A%2F%2Fexample.invalid%2F" 200

cp "$root/tests/fixtures/replacement.config.ini.php" "$temporary/config/new.config.ini.php"
mv "$temporary/config/new.config.ini.php" "$temporary/config/common.config.ini.php"
"$runtime" exec --user www-data "$name" php console core:clear-caches
probe fi replacement

"$runtime" exec --user www-data "$name" sh -c '
    printf "window.persisted = true;\n" > /var/lib/matomo/tagmanager/container_image_test.js
    printf "window.preview = true;\n" > /var/lib/matomo/tagmanager/container_image_test_preview.js
    printf "private\n" > /var/lib/matomo/geoip/private.mmdb
    cp /var/www/html/plugins/Morpheus/images/logo.svg /var/lib/matomo/misc/user/logo.svg
'
"$runtime" cp "$root/tests/fixtures/ImageTest/asset.js" "$name:/var/lib/matomo/misc/user/private.js"
http_status /js/container_image_test.js 200
http_status /tagmanager/container_image_test.js 403
http_status /misc/user/private.js 403
http_status /misc/user/logo.svg 200
curl -fsSI "$url/js/container_image_test_preview.js" | grep -qi 'Cache-Control: private, no-cache, no-store'

"$runtime" build --platform "$platform" --build-arg "IMAGE=$image" -t "$upgrade" -f "$root/tests/fixtures/upgrade.Dockerfile" "$root/tests/fixtures"
"$runtime" rm -f "$name" >/dev/null
start "$upgrade"
"$runtime" cp "$root/tests/config.php" "$name:/tmp/image-config-test.php"
probe fi replacement upgraded
"$runtime" exec --user www-data "$name" php console core:update --yes
"$runtime" exec --user www-data "$name" php console custom-matomo-js:update
http_status /js/container_image_test.js 200
http_status /misc/user/logo.svg 200
http_status /tmp/private.js 403
"$runtime" exec "$name" test -f /var/lib/matomo/geoip/private.mmdb
"$runtime" exec "$name" test ! -e /var/www/html/tmp/private.js

"$runtime" rm -f "$name" >/dev/null
mkdir "$temporary/plugins/CoreHome"
if "$runtime" run --rm --platform "$platform" \
    -v "$volume:/var/lib/matomo" \
    -v "$temporary/plugins:/opt/matomo/plugins:ro" \
    "$image" true > "$temporary/invalid.log" 2>&1; then
    echo >&2 "Bundled plugin collision should fail startup"
    exit 1
fi
grep -q 'conflicts with a bundled plugin' "$temporary/invalid.log"
rmdir "$temporary/plugins/CoreHome"
cp "$root/tests/fixtures/ImageTest/private.php" "$temporary/config/common.config.ini.php"
if "$runtime" run --rm --platform "$platform" \
    -v "$volume:/var/lib/matomo" \
    -v "$temporary/config:/etc/matomo:ro" \
    "$image" true > "$temporary/invalid.log" 2>&1; then
    echo >&2 "Malformed configuration should fail startup"
    exit 1
fi
grep -q 'Syntax error in INI configuration' "$temporary/invalid.log"

echo "Image integration tests passed."
