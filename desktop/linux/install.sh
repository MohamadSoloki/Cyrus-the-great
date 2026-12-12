#!/bin/sh
# Installs Cyrus for the current user, or removes it with --uninstall. No root needed.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
bin="$HOME/.local/bin"
apps="$HOME/.local/share/applications"
icons="$HOME/.local/share/icons/hicolor/scalable/apps"
if [ "${1:-}" = "--uninstall" ]; then
  rm -f "$bin/cyrus" "$apps/cyrus.desktop" "$icons/cyrus.svg"
  echo "Cyrus removed. Your chats stay in ${XDG_DATA_HOME:-$HOME/.local/share}/cyrus."
  exit 0
fi
mkdir -p "$bin" "$apps" "$icons"
install -m 755 "$here/cyrus" "$bin/cyrus"
install -m 644 "$here/cyrus.svg" "$icons/cyrus.svg"
sed "s|@EXEC@|$bin/cyrus|" "$here/cyrus.desktop" > "$apps/cyrus.desktop"
chmod 644 "$apps/cyrus.desktop"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$apps" >/dev/null 2>&1 || true
echo "Cyrus installed. Open it from your applications menu or run: $bin/cyrus"
