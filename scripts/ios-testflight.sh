#!/usr/bin/env bash
#
# `pnpm ios:testflight` — archives the iOS app at `origin/main`, signs it, and uploads it to
# TestFlight with an App Store Connect API key (apps/ios/README.md, "Release to TestFlight").
#
# It never builds the current checkout: it fetches, adds a throwaway detached worktree at
# `origin/main`, archives from there, and removes it again, including on failure.
#
# The build number is the commit count of `origin/main`. It only grows, so every upload from a
# newer main is a bump without editing `project.pbxproj`. It is passed to xcodebuild as
# CURRENT_PROJECT_VERSION. `--build-number N` overrides it, for a second upload from the same
# commit (App Store Connect refuses a build number it already has). The version people see is
# MARKETING_VERSION in the project.
#
# This repository is public, so the team and key live outside it. Read from the environment, or
# from ~/.appstoreconnect/abacus.env (sourced if present):
#   ABACUS_ASC_KEY_ID      App Store Connect API key id (Users and Access → Integrations)
#   ABACUS_ASC_ISSUER_ID   the issuer id on the same page
#   ABACUS_IOS_TEAM_ID     Apple Developer team id
#   ABACUS_ASC_KEY_PATH    optional; default ~/.appstoreconnect/private_keys/AuthKey_<KEY_ID>.p8
#
# Usage: pnpm ios:testflight [--dry-run] [--build-number N]
#   --dry-run            say what it would upload and anything missing; change nothing
#   --build-number N     use N instead of origin/main's commit count

set -euo pipefail

dry_run=0
build_number=""
while (($#)); do
  case "$1" in
    --dry-run) dry_run=1 ;;
    --build-number)
      build_number="${2:-}"
      shift
      ;;
    *)
      echo "ios:testflight: unknown argument '$1' (usage: pnpm ios:testflight [--dry-run] [--build-number N])" >&2
      exit 2
      ;;
  esac
  shift
done

if [[ -n "$build_number" && ! "$build_number" =~ ^[1-9][0-9]{0,8}$ ]]; then
  echo "ios:testflight: --build-number must be a whole number from 1 to 999999999, got '$build_number'" >&2
  exit 2
fi

env_file="$HOME/.appstoreconnect/abacus.env"
if [[ -f "$env_file" ]]; then
  # shellcheck disable=SC1090
  source "$env_file"
fi

key_id="${ABACUS_ASC_KEY_ID:-}"
issuer_id="${ABACUS_ASC_ISSUER_ID:-}"
team_id="${ABACUS_IOS_TEAM_ID:-}"
key_path="${ABACUS_ASC_KEY_PATH:-$HOME/.appstoreconnect/private_keys/AuthKey_${key_id:-<KEY_ID>}.p8}"

missing=()
[[ -n "$key_id" ]] || missing+=("ABACUS_ASC_KEY_ID (App Store Connect → Users and Access → Integrations → key id)")
[[ -n "$issuer_id" ]] || missing+=("ABACUS_ASC_ISSUER_ID (same page, the issuer id above the key list)")
[[ -n "$team_id" ]] || missing+=("ABACUS_IOS_TEAM_ID (developer.apple.com → Membership details → Team ID)")
[[ -f "$key_path" ]] || missing+=("the API key file at $key_path")
command -v xcodebuild >/dev/null || missing+=("xcodebuild (install Xcode)")

if ((${#missing[@]})); then
  echo "ios:testflight: missing, from the environment or $env_file:" >&2
  printf '  - %s\n' "${missing[@]}" >&2
  ((dry_run)) || exit 1
fi

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"
git fetch --quiet origin main
target_sha="$(git rev-parse origin/main)"
[[ -n "$build_number" ]] || build_number="$(git rev-list --count "$target_sha")"
project="apps/ios/Abacus.xcodeproj"
version="$(git show "$target_sha:$project/project.pbxproj" | sed -n 's/.*MARKETING_VERSION = \(.*\);/\1/p' | head -1)"
bundle_id="$(git show "$target_sha:$project/project.pbxproj" | sed -n 's/.*PRODUCT_BUNDLE_IDENTIFIER = \(.*\);/\1/p' | head -1)"

echo "ios:testflight: $bundle_id version $version (build $build_number), from origin/main at ${target_sha:0:8}."
if ((dry_run)); then
  echo "ios:testflight: dry run, nothing archived or uploaded."
  exit 0
fi

work="$(mktemp -d "${TMPDIR:-/tmp}/abacus-testflight.XXXXXX")"
worktree="$work/checkout"
cleanup() {
  git -C "$repo_root" worktree remove --force "$worktree" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

git worktree add --quiet --detach "$worktree" "$target_sha"

auth=(
  -allowProvisioningUpdates
  -authenticationKeyPath "$key_path"
  -authenticationKeyID "$key_id"
  -authenticationKeyIssuerID "$issuer_id"
)

echo "ios:testflight: archiving…"
xcodebuild -quiet \
  -project "$worktree/$project" \
  -scheme Abacus \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$work/Abacus.xcarchive" \
  "${auth[@]}" \
  "DEVELOPMENT_TEAM=$team_id" \
  "CURRENT_PROJECT_VERSION=$build_number" \
  archive

cat >"$work/ExportOptions.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>method</key>
	<string>app-store-connect</string>
	<key>destination</key>
	<string>upload</string>
	<key>signingStyle</key>
	<string>automatic</string>
	<key>teamID</key>
	<string>$team_id</string>
	<key>uploadSymbols</key>
	<true/>
</dict>
</plist>
EOF

echo "ios:testflight: uploading…"
xcodebuild -quiet \
  -exportArchive \
  -archivePath "$work/Abacus.xcarchive" \
  -exportPath "$work/export" \
  -exportOptionsPlist "$work/ExportOptions.plist" \
  "${auth[@]}"

echo "ios:testflight: uploaded build $build_number. App Store Connect emails you when it has processed it."
