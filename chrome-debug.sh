#!/bin/sh
# Launch a SEPARATE Chrome (own profile, never collides with your daily Chrome) with the DevTools port webmcp-cdp needs.
# First run: open chrome://flags/#enable-webmcp-testing in this window and enable it, so document.modelContext exists natively.
PORT="${WEBMCP_CDP_PORT:-9222}"
exec "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --remote-debugging-port="$PORT" --user-data-dir="$HOME/.webmcp-cdp-profile" --no-first-run --no-default-browser-check "${1:-https://probull.si/ai-ready/}"
