# Accept the exact image under test instead of hard-coding a release or architecture.
ARG IMAGE
# Derive from that image so the upgrade test changes only the shipped default configuration.
FROM ${IMAGE}
# Add a new section/key/value to image-owned defaults; the leading newline separates sections.
# Reusing the old state volume must still expose "from-new-image" to tests/config.php.
RUN printf '\n[ImageUpgradeTest]\nnew_default = "from-new-image"\n' >> /var/www/html/config/global.ini.php
