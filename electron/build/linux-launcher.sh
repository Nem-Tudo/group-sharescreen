#!/bin/sh
# Starts Go Live, with Chromium's sandbox wherever the system allows one.
#
# Chromium isolates its pages with "user namespaces", a kernel feature that
# Ubuntu (23.10 and later) and some hardened systems keep from ordinary
# programs. Its fallback is a helper owned by root, which an AppImage cannot
# carry. With neither, Chromium refuses to start at all: the person
# double-clicked the app and nothing happened, not even an error.
#
# So this looks first, and only where there is no way to have the sandbox does
# the app start without it.

here="$(dirname "$(readlink -f "$0")")"

setting() {
  cat "/proc/sys/$1" 2>/dev/null
}

can_sandbox() {
  # Chromium refuses root with the sandbox on.
  [ "$(id -u)" = 0 ] && return 1
  # Installed by a package that set the helper up properly.
  helper="$here/chrome-sandbox"
  [ -u "$helper" ] && [ "$(stat -c %u "$helper" 2>/dev/null)" = 0 ] && return 0
  [ "$(setting kernel/apparmor_restrict_unprivileged_userns)" = 1 ] && return 1
  [ "$(setting kernel/unprivileged_userns_clone)" = 0 ] && return 1
  [ "$(setting user/max_user_namespaces)" = 0 ] && return 1
  # The rest (containers, other security modules) only shows by trying.
  if command -v unshare >/dev/null 2>&1; then
    unshare -Ur true >/dev/null 2>&1 || return 1
  fi
  return 0
}

if can_sandbox; then
  exec "$here/@BINARY@" "$@"
fi
exec "$here/@BINARY@" --no-sandbox "$@"
