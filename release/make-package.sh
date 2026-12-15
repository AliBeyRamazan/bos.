#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
if [ -n "$(git status --porcelain)" ]; then
  echo "The working tree has uncommitted changes: commit them first, the package is built from a commit." >&2
  exit 1
fi
commit="$(git rev-parse HEAD)"
short="$(git rev-parse --short HEAD)"
out="$root/release/out"
rm -rf "$out"
mkdir -p "$out"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
src="$work/elektron-jurnal-$short"
git archive --format=tar --prefix="elektron-jurnal-$short/" HEAD | tar -x -C "$work"

secrets="$(find "$src" -type f \( -name '.env' -o -name '.env.*' ! -name '.env.example' -o -name '*.pem' -o -name '*.key' -o -name '*.p12' -o -name '*.pfx' -o -name '*.dmp' -o -name '*.dump' -o -name '*.dump.partial' \) | sed "s|$src/||")"
if [ -n "$secrets" ]; then
  echo "Secrets or database exports in the package: $secrets" >&2
  exit 1
fi
names_check="not run (REAL_NAMES_FILE not given)"
if [ -n "${REAL_NAMES_FILE:-}" ]; then
  if grep -rlF -f "$REAL_NAMES_FILE" "$src" "$root/release/submission" >&2; then
    echo "A real name from REAL_NAMES_FILE is in the files above" >&2
    exit 1
  fi
  names_check="none of $(grep -c . "$REAL_NAMES_FILE") real names found"
fi

tar --sort=name --mtime="@$(git log -1 --format=%ct)" --owner=0 --group=0 --numeric-owner \
  -C "$work" -cf - "elektron-jurnal-$short" | gzip -n > "$out/elektron-jurnal-src-$short.tar.gz"

cp -r release/submission "$out/submission"

{
  echo "Elektron Jurnal - submission package"
  echo "Commit: $commit"
  echo "Commit date: $(git log -1 --format=%cI)"
  echo "Package built: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "The source archive is the commit as it is (git archive), nothing left out or replaced."
  echo "Demo data: invented teacher names (scripts/demo_teacher_names.py), generated cadets."
  echo "Real names check: $names_check"
  echo "Secrets check: no .env (only .env.example), keys, certificates or database exports"
  echo "Not included: node_modules, .env files, dist/ builds, logs, database contents."
} > "$out/PACKAGE_INFO.txt"

( cd "$out" && find . -type f ! -name SHA256SUMS | sort | sed 's|^\./||' | xargs sha256sum > SHA256SUMS )
echo "Package: $out"
