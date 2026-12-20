#!/bin/sh
# Install the prebuilt `icelab` CLI binary from GitHub Releases on icelab-research/icelab.
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/icelab-research/icelab/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/icelab-research/icelab/main/install.sh | ICELAB_VERSION=0.1.0 sh
#   curl -fsSL https://raw.githubusercontent.com/icelab-research/icelab/main/install.sh | ICELAB_INSTALL_DIR=/usr/local/bin sh

set -eu

REPO="${ICELAB_RELEASE_REPO:-icelab-research/icelab}"
INSTALL_DIR="${ICELAB_INSTALL_DIR:-$HOME/.local/bin}"

fail() {
  printf 'icelab install error: %s\n' "$1" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || fail "required command not found: $1"
}

detect_target() {
  os="$(uname -s)"
  arch="$(uname -m)"
  case "$os" in
    Darwin)
      case "$arch" in
        arm64|aarch64) echo "aarch64-apple-darwin" ;;
        x86_64|amd64)  echo "x86_64-apple-darwin" ;;
        *) fail "unsupported macOS architecture: $arch" ;;
      esac
      ;;
    Linux)
      case "$arch" in
        x86_64|amd64)  echo "x86_64-unknown-linux-gnu" ;;
        aarch64|arm64) echo "aarch64-unknown-linux-gnu" ;;
        *) fail "unsupported Linux architecture: $arch" ;;
      esac
      ;;
    *)
      fail "unsupported operating system: $os (prebuilt binaries support macOS and Linux)"
      ;;
  esac
}

resolve_version() {
  if [ -n "${ICELAB_VERSION:-}" ]; then
    printf '%s' "${ICELAB_VERSION#v}"
    return
  fi
  # query the latest cli-v* release tag from github api
  api_url="https://api.github.com/repos/${REPO}/releases?per_page=20"
  tag="$(curl -fsSL -H 'Accept: application/vnd.github+json' "$api_url" \
    | sed -n 's/.*"tag_name":[[:space:]]*"\(cli-v[^"]*\)".*/\1/p' \
    | head -n 1)"
  # shared IPs can exhaust the API quota. latest may point at another product.
  if [ -z "$tag" ]; then
    latest="$(curl -fsSIL -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest")" || latest=""
    case "$latest" in
      "https://github.com/${REPO}/releases/tag/cli-v"*) tag="${latest##*/}" ;;
    esac
  fi
  [ -n "$tag" ] || fail "could not find a published cli-v* release on ${REPO}; set ICELAB_VERSION to install a specific version"
  printf '%s' "${tag#cli-v}"
}

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    fail "neither sha256sum nor shasum found to verify download"
  fi
}

main() {
  need_cmd curl
  need_cmd tar

  target="$(detect_target)"
  version="$(resolve_version)"
  tag="cli-v${version}"
  archive="icelab-v${version}-${target}.tar.gz"
  base_url="https://github.com/${REPO}/releases/download/${tag}"

  tmpdir="$(mktemp -d)"
  trap 'rm -rf "$tmpdir"' EXIT INT TERM

  printf 'Downloading icelab v%s (%s)...\n' "$version" "$target"
  curl -fsSL "${base_url}/${archive}" -o "${tmpdir}/${archive}" \
    || fail "failed to download ${base_url}/${archive}"
  curl -fsSL "${base_url}/SHA256SUMS.txt" -o "${tmpdir}/SHA256SUMS.txt" \
    || fail "failed to download ${base_url}/SHA256SUMS.txt"

  expected="$(awk -v f="$archive" '$2 == f || $2 == ("*" f) { print $1; exit }' "${tmpdir}/SHA256SUMS.txt")"
  [ -n "$expected" ] || fail "no checksum entry for ${archive} in SHA256SUMS.txt"
  actual="$(sha256_file "${tmpdir}/${archive}")"
  [ "$expected" = "$actual" ] || fail "checksum mismatch for ${archive}: expected ${expected}, got ${actual}"

  tar -xzf "${tmpdir}/${archive}" -C "$tmpdir"
  [ -f "${tmpdir}/icelab" ] || fail "archive ${archive} did not contain icelab binary"

  mkdir -p "$INSTALL_DIR"
  install -m 0755 "${tmpdir}/icelab" "${INSTALL_DIR}/icelab"

  printf 'Installed icelab v%s to %s/icelab\n' "$version" "$INSTALL_DIR"
  case ":${PATH:-}:" in
    *":${INSTALL_DIR}:"*) ;;
    *)
      printf '\nAdd %s to your PATH:\n  export PATH="%s:$PATH"\n' "$INSTALL_DIR" "$INSTALL_DIR"
      ;;
  esac
}

main "$@"
