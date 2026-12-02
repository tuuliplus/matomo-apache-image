<?php

// The console is also used through "docker compose exec", which bypasses the entrypoint.
if (PHP_SAPI === 'cli'
    && isset($_SERVER['SCRIPT_FILENAME'])
    && realpath($_SERVER['SCRIPT_FILENAME']) === __DIR__ . '/console'
) {
    (static function () {
        foreach (['posix_geteuid', 'posix_getpwnam', 'posix_initgroups', 'posix_setgid', 'posix_setuid'] as $function) {
            if (!function_exists($function)) {
                fwrite(STDERR, "Matomo console requires the PHP POSIX function $function.\n");
                exit(1);
            }
        }

        if (posix_geteuid() === 0) {
            $user = posix_getpwnam('www-data');
            if ($user === false
                || !posix_initgroups($user['name'], $user['gid'])
                || !posix_setgid($user['gid'])
                || !posix_setuid($user['uid'])
            ) {
                fwrite(STDERR, "Could not run the Matomo console as www-data.\n");
                exit(1);
            }
        }
    })();
}

// Matomo's bootstrap hook relocates mutable configuration to the persistent state volume.
// The document root stays in the image so release defaults and bundled code update together.
define('PIWIK_USER_PATH', '/var/lib/matomo');
