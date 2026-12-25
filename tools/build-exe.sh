#!/bin/sh
# Builds dist/HotSwap.exe on any system with Go. Nothing else is needed.
set -e
cd "$(dirname "$0")/.."
mkdir -p dist
(cd app && go run github.com/tc-hib/go-winres@v0.3.3 make --in winres.json --arch amd64)
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -H windowsgui" -o dist/HotSwap.exe ./app
ls -l dist/HotSwap.exe
