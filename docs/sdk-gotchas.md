# Even Hub SDK gotchas

Checked against the Even Hub docs (display, device APIs, networking, background lifecycle, packaging) as published in November 2026, and against `@evenrealities/even_hub_sdk` 0.0.16. Behavior on a real G2 was not exercised in this repository's CI.

## The page is not HTML

The Plugin runs in a WebView on the phone. The glasses composite a 576 by 288 canvas from containers. Menus draw a short header plus one list. A gate draws one body text container and one text container per choice, in a single row along the bottom. It does not try to render the DOM on the glasses.

Limits that the layout tests pin:

- At most 4 image containers and 8 other containers. A gate uses one body plus at most 7 choice chips.
- Container names are at most 16 characters (`header`, `items`, `body`, `opt0`).
- List rows are at most 20. Each label is truncated to the row width and to 64 characters.
- Exactly one container has `isEventCapture: 1`. On a gate that is the body. Choice highlight is app state, drawn with a border and brackets.

## Updating text

`textContainerUpgrade` is the flicker-free update. The painter uses it when the list structure is unchanged (the landing count, a confirm hint, a run's elapsed time, a transition frame). Changing the list means `rebuildPageContainer`, which the firmware requires and which flickers. A transition rebuilds once, then moves the text with upgrades. `createStartUpPageContainer` runs once. The display has no fill, and LVGL drops a leading normal space, so a panel cannot slide on top of a list. Read-only details sit in their own column.

## Taps

A single tap arrives with `eventType` omitted, because `CLICK_EVENT` is protobuf zero. `interpretHubEvent` defaults that zero only after it has seen a `sysEvent` or `listEvent`. Defaulting `event.sysEvent?.eventType` would treat unrelated events as taps.

List swipes move the firmware highlight and do not emit one event per row. A tap on the focused row arrives as `listEvent`. On a gate the body captures input, so a swipe arrives as `textEvent` `SCROLL_TOP_EVENT` or `SCROLL_BOTTOM_EVENT` and moves the choice highlight (or turns the page when the question does not fit). A double tap, including on a list, arrives as `sysEvent`. On the root page (landing, pairing, or a failed boot) a double tap calls `shutDownPageContainer(1)`, which is the system exit dialog. Anywhere else, a double tap pops the screen.

## Text, emoji, and the one font

There is one firmware font, no font size, and no emoji. Strings are stripped of emoji and control characters before they are measured into a container. `@evenrealities/pretext` measures wrap and truncates choice labels to the chip width. A question that is taller than the body is split into pages. A free-text Orrery question cannot be typed on the glasses, so the detail screen says to answer it on the computer.

## Microphone

`bridge.audioControl(true, AudioInputSource.Glasses | AudioInputSource.Phone)` starts a 16 kHz 16-bit mono PCM stream. Frames arrive on `event.audioEvent` as `audioPcm`, with `source` (`glasses` or `phone`), `speakerRole` (`self`, `other`, or `unknown`), and `direction` (a glasses tag, or null for the phone). `app.json` must list `g2-microphone` and `phone-microphone`. Glasses capture requires `createStartUpPageContainer` to have succeeded first. The phone source is whichever input iOS has selected. The SDK does not name AirPods, the handset mic, or a single capsule in the glasses array. Per-mic capture and direction-of-arrival are not in this SDK. There is no audio output.

## Network

`app.json` whitelists exact origins. Wildcards are not accepted, and the whitelist is not a CORS bypass. The bridge reflects the request `Origin` and answers `OPTIONS` with `Authorization` allowed. Add the bridge origin with `node tools/set-bridge-origin.mjs`, or let `pnpm dev:device` add the LAN origin, before a device install, then pack again. The Even app may enforce the whitelist from that package rather than from a later edit or from the Vite dev server. `http://127.0.0.1:8787` is listed for the simulator, which runs on the same machine. The phone cannot use that address to reach your computer.

## Background

The WebView can drop sockets when the phone locks or the Even app backgrounds. The glasses session closes and reopens its bridge socket when it comes to the foreground (`FOREGROUND_ENTER_EVENT`) and on a long press, and it also re-reads the inbox over HTTP. Do not assume timers keep running while the phone is locked. QR sideload is not the same as a packaged build for that test.

## Storage

The bridge URL and session key are written with `setLocalStorage` and mirrored to `localStorage`. A different dev-server URL can make the WebView store look empty. `?bridge=` and `?key=` on the dev URL overwrite both.

## Simulator versus glasses

`evenhub-simulator` previews the Plugin only. List focus can differ from the glasses, and status events are not emitted. Pack with `evenhub pack` only after `vite build`. This repo does not upload a build.
