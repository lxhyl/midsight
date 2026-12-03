# Midsight release builds. Each target is one command; nothing here uploads
# or publishes anything. Builds land in app/build/<platform>/.
#
#   make mac          universal .app + .dmg, Developer ID signed, notarized, stapled
#   make mac-signed   the same without notarizing (before the notary profile exists)
#   make verify-mac   checks the signature, Gatekeeper and the stapled tickets
#   make windows      Midsight.exe + midsight-setup-<version>-amd64.exe (unsigned, NSIS)
#   make release      mac + verify-mac + windows
#
# Needs: bun, Go (GOTOOLCHAIN below), Xcode command line tools, makensis
# (brew install makensis), the "Developer ID Application" identity in the
# login keychain and, for notarizing, the notarytool profile "midsight".

SHELL := /bin/bash
export GOTOOLCHAIN := go1.27.3
export PATH := $(HOME)/.bun/bin:$(PATH)
# Release builds never carry the test hooks.
export GOFLAGS :=

APP := app
VERSION := $(shell sed -n 's/^  version: "\(.*\)",/\1/p' $(APP)/mygo.config.ts)
MAC := $(APP)/build/darwin-universal
WIN := $(APP)/build/windows-amd64

.PHONY: mac mac-signed verify-mac windows release check clean

check:
	cd $(APP) && go vet ./... && go test ./... && bunx tsc --noEmit

mac: check
	cd $(APP) && bun run generate && bun run build -- -platform darwin/universal
	@ls -lh $(MAC)

mac-signed: check
	cd $(APP) && bun run generate && bun run build -- -platform darwin/universal -skip-notarize
	@ls -lh $(MAC)

verify-mac:
	codesign --verify --deep --strict --verbose=2 "$(MAC)/Midsight.app"
	codesign -dvv "$(MAC)/Midsight.app" 2>&1 | grep -E '^(Authority=Developer ID Application|TeamIdentifier|Timestamp|CodeDirectory)'
	spctl --assess --type execute --verbose=2 "$(MAC)/Midsight.app"
	xcrun stapler validate "$(MAC)/Midsight.app"
	spctl --assess --type open --context context:primary-signature --verbose=2 "$(MAC)/midsight-$(VERSION).dmg"
	xcrun stapler validate "$(MAC)/midsight-$(VERSION).dmg"

windows: check
	@command -v makensis >/dev/null || { echo "makensis is missing: brew install makensis"; exit 1; }
	cd $(APP) && bun run generate && bun run build -- -platform windows/amd64
	@ls -lh $(WIN)

release: mac verify-mac windows

clean:
	rm -rf $(APP)/build
