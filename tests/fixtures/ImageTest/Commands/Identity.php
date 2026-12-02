<?php

namespace Piwik\Plugins\ImageTest\Commands;

use Piwik\Plugin\ConsoleCommand;

class Identity extends ConsoleCommand
{
    protected function configure()
    {
        $this->setName('image-test:identity');
        $this->addRequiredArgument('path', 'File to create');
    }

    protected function doExecute(): int
    {
        $path = $this->getInput()->getArgument('path');
        $identity = posix_geteuid() . ':' . posix_getegid() . ':' . implode(',', posix_getgroups());
        if (file_put_contents($path, $identity) === false) {
            throw new \RuntimeException('Could not write identity file');
        }
        return 0;
    }
}
