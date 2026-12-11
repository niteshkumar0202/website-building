# Skyrocket Ride Services for Android

This is a Trusted Web Activity (TWA) wrapper for the live Skyrocket booking PWA at `https://skyrocket-booking-production.up.railway.app/`.

- Android package: `in.skyrocket.rideservices`
- Minimum Android: 7.0 (API 24)
- Target Android: API 36
- The web app remains the source of booking, fare, and ride data.
- Foreground device location is delegated to the browser for the pickup field. Background location is not requested.
- Push notifications and paid Google Maps routing are disabled.

## Build

Install JDK 17, Android SDK Platform 36, and Build Tools 36.1.0. Install Bubblewrap CLI 1.28.1, then from this directory run `bubblewrap build`.

The local signing key is intentionally not committed. It is kept in `android.keystore`, which is ignored by Git, and its password is stored in the macOS Keychain under `com.skyrocket.rideservices.android-upload`. Keep a secure backup of the keystore and password. Losing the upload key complicates future releases.

For a local signed build, Bubblewrap reads `BUBBLEWRAP_KEYSTORE_PASSWORD` and `BUBBLEWRAP_KEY_PASSWORD` from the environment. Do not put these values in source control or CI logs.

## Google Play release notes

The signed Android App Bundle is an upload artifact. If Play App Signing is enabled, Google Play signs delivered installs with its separate app-signing certificate. After creating the Play Console app and uploading the first bundle, add the Play app-signing certificate's SHA-256 fingerprint to `static/.well-known/assetlinks.json` and deploy the website again so Play installs launch as a verified full-screen TWA. The current asset-links entry covers the local upload certificate for local installation and review.

Check that this package ID is available in Play Console before the first upload. Complete the Play listing, content rating, privacy policy, data safety, app access, and any required testing declarations there. Increase `appVersionCode` and `appVersionName` in `twa-manifest.json` for each subsequent release.
