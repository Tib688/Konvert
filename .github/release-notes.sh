#!/usr/bin/env bash
# Release text: what's new for users (whats-new.md, rewritten before each tag),
# then the downloads. Install guides live in the README.
# Usage: .github/release-notes.sh v1.2.0 Tib688/Konvert
TAG="$1"; REPO="$2"; V="${TAG#v}"
DL="https://github.com/$REPO/releases/download/$TAG"
cat "$(dirname "$0")/whats-new.md"
cat <<NOTES

---

## Download

**[Konvert $V for Windows]($DL/Konvert-Setup-$V.exe)** <sub>or the [portable version]($DL/Konvert-Portable-$V.exe)</sub>

### Mac version

- **[Recent Mac (M1, M2, M3, M4… chip)]($DL/Konvert-$V-mac-arm64.dmg)**
- **[Older Mac (Intel)]($DL/Konvert-$V-mac-x64.dmg)**

### Android version

- **[Konvert for Android]($DL/Konvert-$V-android.apk)** <sub>older phone? take the [32-bit version]($DL/Konvert-$V-android-32bit.apk)</sub>

### Browser extension

- **[Konvert for Chrome, Edge, Brave and Opera]($DL/Konvert-$V-extension.zip)** <sub>on a computer, with Konvert installed. [How to add it](https://github.com/$REPO#5-browser-extension)</sub>

First install, or your computer blocks the app? **[Follow the install guide](https://github.com/$REPO#1-which-file-to-download)**
NOTES
