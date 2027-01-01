#!/usr/bin/env bash
set -euo pipefail

TAG="${1:?Usage: generate-latest-json.sh <release-tag>}"
VERSION="${TAG#v}"
REPO="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY must be set}"
SIGNATURE_DIR="$(mktemp -d)"
trap 'rm -rf "$SIGNATURE_DIR"' EXIT

gh release download "$TAG" --repo "$REPO" --pattern "*.sig" --dir "$SIGNATURE_DIR"

read_signature() {
  local file="$1"
  if [[ ! -s "$SIGNATURE_DIR/$file" ]]; then
    echo "Missing release signature: $file" >&2
    return 1
  fi
  cat "$SIGNATURE_DIR/$file"
}

SIG_DARWIN_AARCH64="$(read_signature "ReadAny_aarch64.app.tar.gz.sig")"
SIG_DARWIN_X64="$(read_signature "ReadAny_x64.app.tar.gz.sig")"
SIG_WINDOWS="$(read_signature "ReadAny_${VERSION}_x64-setup.exe.sig")"
SIG_LINUX="$(read_signature "ReadAny_${VERSION}_amd64.deb.sig")"
# Optional: older releases have no Windows Arm64 build
SIG_WINDOWS_ARM64="$(read_signature "ReadAny_${VERSION}_arm64-setup.exe.sig" || true)"

jq -n \
  --arg version "$VERSION" \
  --arg notes "See https://github.com/$REPO/releases/tag/$TAG for details" \
  --arg pub_date "$(date -u +"%Y-%m-%dT%H:%M:%SZ")" \
  --arg sig_darwin_aarch64 "$SIG_DARWIN_AARCH64" \
  --arg sig_darwin_x64 "$SIG_DARWIN_X64" \
  --arg sig_windows "$SIG_WINDOWS" \
  --arg sig_linux "$SIG_LINUX" \
  --arg sig_windows_arm64 "$SIG_WINDOWS_ARM64" \
  --arg tag "$TAG" \
  --arg repo "$REPO" \
  '{
    version: $version,
    notes: $notes,
    pub_date: $pub_date,
    platforms: {
      "darwin-aarch64": {
        signature: $sig_darwin_aarch64,
        url: "https://github.com/\($repo)/releases/download/\($tag)/ReadAny_aarch64.app.tar.gz"
      },
      "darwin-x86_64": {
        signature: $sig_darwin_x64,
        url: "https://github.com/\($repo)/releases/download/\($tag)/ReadAny_x64.app.tar.gz"
      },
      "windows-x86_64": {
        signature: $sig_windows,
        url: "https://github.com/\($repo)/releases/download/\($tag)/ReadAny_\($version)_x64-setup.exe"
      },
      "linux-x86_64": {
        signature: $sig_linux,
        url: "https://github.com/\($repo)/releases/download/\($tag)/ReadAny_\($version)_amd64.deb"
      }
    }
  }
  | if $sig_windows_arm64 != "" then
      .platforms["windows-aarch64"] = {
        signature: $sig_windows_arm64,
        url: "https://github.com/\($repo)/releases/download/\($tag)/ReadAny_\($version)_arm64-setup.exe"
      }
    else . end' > latest.json
