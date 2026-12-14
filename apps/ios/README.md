# Clementine for iOS

A SwiftUI app over the `/api/v1` HTTP API. It has no package dependencies.

The project, target and scheme are still named `Abacus`, as is the Keychain
service (`app.abacus.ios`). The bundle ID is `com.satsuma.abacus`, the one the
App Store Connect app uses. People see "Clementine": the home-screen name,
icon and titles.

What it does today:

- Sign in with the email and password used on the web, or with a device token.
- Show who owes whom, with the history behind it, and what needs attention on the web.
- List every expense, newest first, loading the next page at the end of the
  list (`GET /expenses`); a month at a time under "By month". Void one with a
  swipe.
- Add an expense, split by the household's rules.

## The server computes every split

The phone never works a split out. While an amount is typed, the add screen
calls `POST /expenses/preview` and shows the server's answer. Saving sends the
same fields to `POST /expenses`.

## Models

`Abacus/Models.swift` is written by hand to match
`apps/web/src/lib/openapi.ts`. `openapi.test.ts` checks that every route's
answer matches that spec, so a change on the server that breaks the phone
shows up as a spec change there first. Generating the models from the spec is
a later step.

## Build and run

Open `Abacus.xcodeproj` in Xcode and run the `Abacus` scheme on a simulator.
Files added under `Abacus/` join the target on their own.

Colours, the app icon and the sign-in mark are in `Abacus/Assets.xcassets`,
with the same values as the web app; `Abacus/Theme.swift` puts them on screen.

From the command line:

```bash
xcodebuild -project apps/ios/Abacus.xcodeproj -scheme Abacus -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath /tmp/abacus-dd CODE_SIGN_IDENTITY=- build
```

The build must be signed, even ad hoc (`CODE_SIGN_IDENTITY=-`). With
`CODE_SIGNING_ALLOWED=NO` the Keychain refuses to store the token, and sign-in
says so.

A real iPhone needs a development team set under Signing & Capabilities.

## Sign in

Enter the email and password you use on the web. The app sends them to
`POST /api/v1/sign-in`, which checks them with Better Auth as the web's
sign-in does and answers with a device token for your default group
(`apps/web/src/lib/device-sign-in.ts`). The app keeps only the token, never
the password. The token is listed under Settings → Devices as "iPhone", and
revoking it there signs the phone out.

The server field starts at the hosted Clementine (`Session.defaultServer`).
Change it to sign in to your own; an address without `https://` gets it
added. A simulator reaches a server on the Mac at `http://localhost:<port>`.

"Use a device token instead" takes a token made under Settings → Devices,
pasted, as before.

The token is kept in the Keychain on this device only. The server address is
kept in `UserDefaults`.

## Release to TestFlight

```bash
pnpm ios:testflight
```

`scripts/ios-testflight.sh` archives `origin/main` in a throwaway worktree,
signs it, uploads it, and removes the worktree. App Store Connect takes a few
minutes to process the build and emails you when it is ready; then add it to
a tester group under your app → TestFlight. Internal testers (people on your
App Store Connect team) need no review.

- **Build number:** the commit count of `origin/main`, so every upload from a
  newer `main` is higher than the last. For a second upload from the same
  commit, pass `--build-number N` with a number above the last one.
- **Version:** `MARKETING_VERSION` in the project (today 0.1). Raise it for a
  new release.
- **Check first:** `pnpm ios:testflight --dry-run` says what it would upload
  and anything missing, and changes nothing.

It needs a paid Apple Developer Program membership and an App Store Connect
API key. This repository is public, so the team and key stay out of it: put
them in `~/.appstoreconnect/abacus.env`,

```bash
export ABACUS_ASC_KEY_ID=...
export ABACUS_ASC_ISSUER_ID=...
export ABACUS_IOS_TEAM_ID=...
```

and the key file at `~/.appstoreconnect/private_keys/AuthKey_<KEY_ID>.p8`
(or set `ABACUS_ASC_KEY_PATH`). The key and issuer ids are under App Store
Connect → Users and Access → Integrations; the team id is under Membership
details on developer.apple.com.

A self-hosted fork uploads under its own bundle ID: change
`PRODUCT_BUNDLE_IDENTIFIER` in the project and create the app in App Store
Connect (Apps → New App) with that ID first.

The upload doesn't ask about export compliance:
`INFOPLIST_KEY_ITSAppUsesNonExemptEncryption = NO` is set in both build
configurations, because the app only uses the system's HTTPS. Revisit it if
the app ever adds its own encryption.

`Abacus/PrivacyInfo.xcprivacy` declares why the app reads `UserDefaults`
(reason `CA92.1`: its own server address). App Store Connect refuses or
flags an upload that uses such an API without a declared reason, so add one
there when the app starts using another.

External testers need Beta App Review. The reviewer has to sign in, so the
review notes must give an email and password for a demo account in a group
with invented data, on a server they can reach (not `localhost`). Change its
password once the review is done.
