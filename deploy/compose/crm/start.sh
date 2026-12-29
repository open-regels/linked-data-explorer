#!/bin/sh
# start.sh: starts EspoCRM with the IOU settings, as the service crm-web. It
#
#   1. puts the module Iou (crm/module) in EspoCRM's folder for customizations;
#   2. runs the image's own entrypoint, which installs EspoCRM on the first start
#      and upgrades the database after a new image version;
#   3. rebuilds, which adds the module's fields to the database, and runs the
#      module's command iou-setup: address, sign-in, teams and roles;
#   4. starts the web server.
#
# The module is copied, not mounted in place: the entrypoint changes the owner of
# everything in that folder, which fails on a read-only mount and would change the
# files of this checkout on a writable one.
set -eu

modules=/var/www/html/custom/Espo/Modules
mkdir -p "$modules"
rm -rf "$modules/Iou"
cp -R /iou-crm/module/Iou "$modules/Iou"

# The entrypoint installs and upgrades only for a command whose name starts with
# "apache2", and runs that command last. This one does steps 3 and 4.
cat > /usr/local/bin/apache2-iou <<'SH'
#!/bin/sh
set -eu
bin/command rebuild
bin/command iou-setup
chown -R www-data:www-data data custom client/custom
exec apache2-foreground
SH
chmod 755 /usr/local/bin/apache2-iou

exec docker-entrypoint.sh apache2-iou
