# Roadmap

Status of Orrery Vision after the first Plugin, bridge, layout, transitions, and mic-test work landed on `main`. CI does not wear the glasses. Simulator and unit tests are not a substitute for a live iPhone + G2 session.

## Built and verified

Verified in this repository by unit tests, `pnpm check`, GitHub CI, and the official Even Hub simulator against the mocked bridge:

- Landing count, inbox (Orrery asks + open pull requests with CI rollup), gate confirm, pull-request detail, agent runs with phase and elapsed time.
- Two-tap gate confirm. "Always" choices stripped. `POST /v1/answer` rejects `always` and standing-grant option ids.
- Pairing confirm restricted to loopback. Tokens stay on the bridge in the mock and unit-test paths.
- Gate layout: choices in one bottom row, question paged with `@evenrealities/pretext`.
- Inbox transitions: read-only details from the right, gates from the bottom, reverse on close, tunable frames, `motion=0` to disable. Covered by motion unit tests and simulator preview.
- Mic test page (`?page=mictest`) with simulator tone fallback. Clip upload path is implemented. The simulator has no real microphone.
- Switchable screens: Next up, Board, Edge line and Orrery map, with Classic kept. Unit tests walk every screen of each one with full, empty and broken data, and each was run in the simulator against the mock bridge.
- `pnpm dev` on Windows after the `pnpm.cmd` spawn fix. `pnpm dev:device` writes a LAN origin and prints or runs the QR command.

Casey has run the Plugin on real G2 glasses, not only in the simulator:

- The inbox and gate UI were used on hardware. The request to fit more text came from that session, because G2 text size is fixed.
- Hardware timings: `rebuildPageContainer` about 165 ms with flicker; `textContainerUpgrade` about 83 ms.
- G2 microphones sometimes miss speech. That is why the mic test page exists. Casey uses an iPhone for the phone-side comparison.
- Windows 10 local `pnpm dev` was exercised and initially failed until the spawn fix.
- The Even app may enforce the network whitelist from the last packaged install, not from a later `app.json` edit. That constraint is already in the setup docs.

Those hardware notes are from wearing the glasses. They are not CI results.

## Unverified or pending

Still open, including items Casey has not finished on device:

- **Mic comparison.** Record iPhone + AirPods, iPhone handset, and G2 glasses clips of the same phrase, then play them on the phone page. The page is built. The comparison is pending. G2 mics missing voice is the reason this test exists.
- **How transitions look on G2.** The animation shipped with simulator preview. A full open/close pass on glasses, including frame dropping at the default 80 ms budget, is not recorded as done.
- **Gestures on device after the later layout work.** List swipe focus, a single tap with missing `eventType`, double-tap back, landing-page system exit, long-press refresh, and whether the header clips.
- **iPhone background behavior.** BLE and the Even WebView when the phone locks: socket drops, timer freeze, reconnect on `FOREGROUND_ENTER_EVENT`, HTTP inbox refresh. QR sideload is not the same as a packaged build for that test.
- **Live Orrery daemon.** Tests use an in-memory mock shaped like `inputs.list`, `inputs.answer`, `runs.list`, and `runs.resume`. A real daemon, including `step.changed` notifications, has not been exercised from this repo.
- **The new screens on G2.** None of the switchable screens has been worn. Check whether tap then hold sends an armed answer, how long the map takes to appear, and how dim text reads outdoors.
- **Live run steps.** `runs.get` and `workflows.get` are read with the shapes from the Orrery source. A real daemon has not answered them here.
- **Live Moot.** The client is tested against a mock and a local fake server. It has not read from or posted to a real Moot.
- **Moot directions on G2.** The four Moot directions were drawn in the Even Hub simulator with sample messages. They have not been worn.
- **Live GitHub GraphQL.** Check-state mapping is unit tested. The query now names each check. The first version of it asked for fields that GitHub's schema does not have on a rollup. The new one has not been sent to `api.github.com` from this project.
- **Packaged install.** `vite build` succeeds. `evenhub pack`, `evenhub create`, and a private build install on the phone were not run as part of landing the app. `evenhub qr` for a LAN preview is documented; an end-to-end QR session on Casey's iPhone is not recorded as confirmed.
- **Tailscale serve origin.** Publishing the bridge with `tailscale serve` and putting that exact HTTPS origin in `app.json` (no wildcards) is documented and untested from the phone.
- **Pairing on a real device** after `BRIDGE_KEY` is cleared, including the localhost-only confirm step.

## Next planned features

1. **Unified input action-mapping layer.** Map temple touchpads, the G2 / R1 ring, alternative BLE or HID inputs, and voice onto the same actions: up, down, select, back, macros, and push-to-talk. Research notes: [research/input-devices.md](research/input-devices.md).
2. **Voice capture for free-text questions.** Those asks are shown today and cannot be answered on the glasses.
3. **Status widget and gate-open notifications.** Surface waiting asks without opening the inbox first.
4. **Settle on one direction** for Orrery and one for Moot after wearing them, then remove the rest.

Do not add "always" grants, GitHub writes, or a path that puts Orrery or GitHub tokens on the glasses while building these.
