<?php

define('PIWIK_DOCUMENT_ROOT', '/var/www/html');
define('PIWIK_INCLUDE_PATH', PIWIK_DOCUMENT_ROOT);
require PIWIK_DOCUMENT_ROOT . '/bootstrap.php';
require PIWIK_DOCUMENT_ROOT . '/core/bootstrap.php';
(new Piwik\Application\Environment('cli'))->init();

function check(bool $condition, string $message): void
{
    if (!$condition) {
        throw new RuntimeException($message);
    }
}

$config = Piwik\Config::getInstance();
check($config->getGlobalPath() === '/var/www/html/config/global.ini.php', 'Defaults must come from the image');
check($config->getLocalPath() === '/var/lib/matomo/config/config.ini.php', 'Installation config must be persistent');
check($config->General['default_language'] === $argv[1], 'Config precedence is incorrect');
check($config->General['action_title_category_delimiter'] === $argv[2], 'Directory-mounted replacement was not loaded');
check(!Piwik\Filechecks::canAutoUpdate(), 'Web updates must not be able to replace image code');
check(!is_writable('/var/www/html/plugins'), 'Bundled plugins must be read-only');
check(!is_writable('/opt/matomo/plugins/ImageTest/ImageTest.php'), 'Mounted plugins must be read-only');
check(class_exists(Piwik\Plugins\ImageTest\ImageTest::class), 'External plugin autoloading failed');
check(Piwik\Container\StaticContainer::get('path.geoip2') === '/var/lib/matomo/geoip/', 'GeoIP data is not persistent');
check(Piwik\Container\StaticContainer::get('path.tmp') === '/var/www/html/tmp', 'Caches must be container-local');
if (in_array($argv[3] ?? '', ['active', 'upgraded'], true)) {
    Piwik\Plugin\Manager::getInstance()->loadActivatedPlugins();
    check(Piwik\Plugin\Manager::getInstance()->isPluginActivated('ImageTest'), 'Plugin activation was not retained');
}
if (($argv[3] ?? '') === 'upgraded') {
    check($config->ImageUpgradeTest['new_default'] === 'from-new-image', 'New image defaults were hidden by old state');
    check(Piwik\DbHelper::isInstalled(), 'Installed database was not retained');
    check((int) Piwik\Db::fetchOne('SELECT COUNT(*) FROM ' . Piwik\Common::prefixTable('log_visit')) > 0, 'Tracker request was not recorded');
}
echo "Configuration, plugin discovery and permissions passed.\n";
