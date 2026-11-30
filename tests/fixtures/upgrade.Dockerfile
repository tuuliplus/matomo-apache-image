ARG IMAGE
FROM ${IMAGE}
RUN printf '\n[ImageUpgradeTest]\nnew_default = "from-new-image"\n' >> /var/www/html/config/global.ini.php
