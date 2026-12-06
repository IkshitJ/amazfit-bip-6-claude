#!/bin/sh
# Double-click to set up Claude Remote on a Mac.
# (First time: right-click > Open, because the file is not from the App Store.)
cd "$(dirname "$0")" || exit 1
if ! /usr/bin/python3 -c 'import sys' >/dev/null 2>&1; then
  echo "macOS needs its developer tools for Python. A window will ask to install them."
  echo "Click Install, wait for it to finish, then double-click this file again."
  /usr/bin/xcode-select --install >/dev/null 2>&1
  printf "\nPress Enter to close."; read -r _
  exit 1
fi
# Apple's own Python: it can install the speech-to-text package for this user
# without the restrictions Homebrew's Python has.
/usr/bin/python3 setup.py "$@"
printf "\nPress Enter to close this window."; read -r _
