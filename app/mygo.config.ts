import { defineConfig } from "mygo-cli";

export default defineConfig({
  name: "Midsight",
  identifier: "com.watchpugdao.midsight",
  version: "0.2.2",
  copyright: "© 2026 WatchPugDao",
  publisher: "WatchPugDao",
  // `mygo dev` runs devCommand and loads devUrl; `mygo build` runs
  // buildCommand and embeds frontendDist into the app.
  devUrl: "http://localhost:5173",
  devCommand: "bun run dev:web",
  buildCommand: "bun run build:web",
  frontendDist: "dist",
  bindings: "src/mygo.ts",
  // ".noindex" keeps Spotlight and Launchpad from listing the built app
  // next to the installed one.
  out: "build.noindex",
  // Release builds: signed with the Developer ID in this Mac's keychain
  // (hardened runtime, secure timestamp), then the app and the disk image
  // are notarized and stapled with the notarytool profile "midsight", which
  // is stored once with `xcrun notarytool store-credentials midsight`.
  // `make mac-signed` skips notarizing; debug builds are never notarized.
  macos: {
    signingIdentity: "Developer ID Application",
    notarize: { keychainProfile: "midsight" },
  },
  // Windows: an unsigned NSIS installer for now (SmartScreen warns).
  // To sign later, set windows.certificate or windows.signCommand.
  // Phones: `mygo dev -platform ios` and `-platform android` run the app on a
  // simulator, an emulator or a device (`mygo devices` lists them, and
  // `mygo doctor` tells what is missing). What devices and stores need:
  // ios: { team: "ABCDE12345", infoPlist: { NSCameraUsageDescription: "Scan receipts." } },
  // android: { keystore: "upload.jks", keyAlias: "upload", permissions: ["CAMERA"] },
});
