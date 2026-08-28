#!/bin/sh
# Launch a SEPARATE Chrome (own profile, never collides with your daily Chrome) with the DevTools port webmcp-cdp needs.
# WebMCPTesting is the blink runtime feature behind chrome://flags/#enable-webmcp-testing; passing it here means no manual flag step.
# (Verified Chrome 151. The feature is WebMCPTesting, not ModelContextTesting; seeding Local State with the flag name does NOT work.)
PORT="${WEBMCP_CDP_PORT:-9222}"
exec "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --remote-debugging-port="$PORT" --user-data-dir="$HOME/.webmcp-cdp-profile" --no-first-run --no-default-browser-check --enable-blink-features=WebMCPTesting,DeclarativeWebmcp "${1:-https://probull.si/ai-ready/}"
