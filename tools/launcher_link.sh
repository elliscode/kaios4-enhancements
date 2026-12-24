#!/bin/sh
# launcher_link.sh: the home screen only; same as tools/app_link.sh launcher.
#   tools/launcher_link.sh patched|stock
exec "$(dirname "$0")/app_link.sh" launcher "$@"
