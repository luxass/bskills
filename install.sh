#!/bin/sh
# Installs bskills from a GitHub release.
#
#   curl -fsSL https://raw.githubusercontent.com/luxass/bskills/main/install.sh | sh
#
# BSKILLS_VERSION      the version to install, such as 0.1.0. Default: the latest release.
# BSKILLS_INSTALL_DIR  where the program goes. Default: ~/.local/bin.
#
# The archive is checked against the SHA256SUMS file of the release before anything is installed.
set -eu

REPO="luxass/bskills"

fail() {
  printf 'bskills install: %s\n' "$*" >&2
  exit 1
}

need() {
  command -v "$1" >/dev/null 2>&1 || fail "$1 is required"
}

# The whole script is one function, so that a download that stops halfway runs nothing.
main() {
  need curl
  need tar
  need uname

  case "$(uname -sm)" in
    "Darwin arm64") target="aarch64-apple-darwin" ;;
    "Linux x86_64") target="x86_64-unknown-linux-gnu" ;;
    "Linux aarch64" | "Linux arm64") target="aarch64-unknown-linux-gnu" ;;
    *) fail "there is no build for $(uname -sm). Builds exist for macOS on Apple Silicon, and Linux on x86-64 and arm64." ;;
  esac
  if [ "${target#*linux}" != "$target" ] && ldd --version 2>&1 | grep -qi musl; then
    fail "the Linux builds need glibc, and this system uses musl."
  fi

  install_dir="${BSKILLS_INSTALL_DIR:-$HOME/.local/bin}"
  # BSKILLS_RELEASES_URL is for the tests of this script. Only HTTPS is allowed without it.
  if [ -n "${BSKILLS_RELEASES_URL:-}" ]; then
    releases="$BSKILLS_RELEASES_URL"
    protocols="https,file"
  else
    releases="https://github.com/$REPO/releases"
    protocols="https"
  fi
  fetch() {
    curl --proto "=$protocols" --tlsv1.2 -fsSL --retry 3 "$@"
  }

  version="${BSKILLS_VERSION:-}"
  version="${version#v}"
  if [ -z "$version" ]; then
    # The address of the latest release redirects to the one of its tag.
    latest="$(fetch -o /dev/null -w '%{url_effective}' "$releases/latest")" || fail "could not find the latest release"
    version="${latest##*/tag/v}"
  fi
  case "$version" in
    "" | *[!0-9A-Za-z.+-]*) fail "'$version' is not a version" ;;
  esac

  archive="bskills-$version-$target.tar.gz"
  work="$(mktemp -d "${TMPDIR:-/tmp}/bskills-install.XXXXXX")"
  trap 'rm -rf "$work"' EXIT INT TERM

  printf 'Downloading bskills %s for %s\n' "$version" "$target"
  fetch -o "$work/$archive" "$releases/download/v$version/$archive" || fail "could not download $archive"
  fetch -o "$work/SHA256SUMS" "$releases/download/v$version/SHA256SUMS" || fail "could not download SHA256SUMS"

  expected="$(awk -v name="$archive" '$2 == name || $2 == "*" name { print $1 }' "$work/SHA256SUMS")"
  [ -n "$expected" ] || fail "SHA256SUMS has no entry for $archive"
  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "$work/$archive" | awk '{ print $1 }')"
  elif command -v shasum >/dev/null 2>&1; then
    actual="$(shasum -a 256 "$work/$archive" | awk '{ print $1 }')"
  else
    fail "sha256sum or shasum is required"
  fi
  [ "$actual" = "$expected" ] || fail "the checksum of $archive is wrong: expected $expected, got $actual"

  tar -xzf "$work/$archive" -C "$work"
  program="$work/bskills-$version-$target/bskills"
  [ -f "$program" ] || fail "the archive has no bskills program"

  mkdir -p "$install_dir"
  # Written beside the old program and then renamed, so that a running bskills is not half replaced.
  cp "$program" "$install_dir/.bskills.new"
  chmod 755 "$install_dir/.bskills.new"
  mv -f "$install_dir/.bskills.new" "$install_dir/bskills"

  printf 'Installed %s\n' "$install_dir/bskills"
  case ":$PATH:" in
    *":$install_dir:"*) ;;
    *) printf 'Add %s to your PATH to run bskills.\n' "$install_dir" ;;
  esac
}

main "$@"
