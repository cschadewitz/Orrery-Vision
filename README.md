# Orrery Vision

Orrery Vision is an [Even Realities G2](https://hub.evenrealities.com/docs) Plugin. It puts two things on the glasses: Orrery asks that are waiting on you, and your open GitHub pull requests. You can answer an Orrery gate from the glasses. You cannot grant a standing "always" permission from here, and you cannot change a pull request.

The phone runs the Plugin. The glasses are the display and the touchpads. A small bridge on your computer holds the Orrery token and the GitHub token and is the only process that talks to those services. The glasses authenticate to the bridge with a pairing code or a bridge key. Run the bridge on your tailnet, not on the public internet.

```mermaid
flowchart LR
  glasses["G2 Plugin WebView"]
  bridge["Bridge"]
  orrery["Orrery daemon /rpc and /socket"]
  github["GitHub API"]
  glasses -->|"bridge session"| bridge
  bridge -->|"Orrery bearer"| orrery
  bridge -->|"GitHub token"| github
```

| Package | Role |
| --- | --- |
| `apps/glasses` | Even Hub Plugin. Vite and TypeScript, `@evenrealities/even_hub_sdk` 0.0.16. |
| `services/bridge` | Node service. CORS, pairing, Orrery and GitHub proxies. |
| `packages/shared` | Bridge messages and the view model the glasses render. |

## Screens

There are five ways to show Orrery and four ways to show Moot. Pick them on the glasses, on the phone page, or in the address.

| Orrery | What you see |
| --- | --- |
| **Next up** (default) | One card at a time, the most urgent first. |
| **Board** | What needs you on the left, what is moving on the right, pull requests below. An ask opens beside the list. |
| **Edge line** | One line at the bottom. A new ask raises a second line, and answering uses the lower half. |
| **Orrery map** | Each run is a planet and its ring is the step it is on. Runs that wait for you line up at the top. |
| **Classic** | The first version, described below. |

Moot has **Ask cards**, **One inbox**, **Mailbox** and **By agent**.

- On the glasses: swipe past the last item to reach **Places**, then **Change screens**. It is also in the glasses' own menu (tap, then hold).
- On the phone: the **Screens** section of the page that hosts the Plugin.
- In the address: `?orrery=board&moot=mailbox`. The ids are `next-up`, `board`, `edge`, `map`, `classic`, and `ask-cards`, `one-inbox`, `mailbox`, `by-agent`.

Except in Classic, swipe moves, tap opens, double-tap goes back, and Places also has runs with their steps, pull requests with each named check, and the mic test. Hold does nothing yet. It is kept for talking.

## Classic

The landing page shows how many Orrery inputs are waiting. The inbox lists those inputs and your open pull requests with CI status. Swipe moves, tap opens. On a gate the choices sit in one row at the bottom and the question uses the rest of the screen, turning a page when it does not fit. Swipe moves the highlight. Tap, then tap again, to confirm. Double-tap goes back. On the landing page it calls the system exit dialog. **Agent runs** lists active runs with their phase and elapsed time. Orrery pushes `run.changed` and `input.*` notifications. The bridge refetches when those arrive.

## Try it in the simulator

Requirements: Node 22+, pnpm 10.

```sh
pnpm install
cp .env.example .env
pnpm dev
```

`pnpm dev` starts the bridge on `http://127.0.0.1:8787` and the Plugin on port 5173. The example env uses built-in mocks and `BRIDGE_KEY=dev-bridge-key`, which the dev build of the Plugin sends. No Orrery daemon and no GitHub token are required.

```sh
npx @evenrealities/evenhub-simulator@latest "http://localhost:5173/?orrery=classic"
```

Leave out `?orrery=classic` for the default screens. What you should see in Classic:

1. **Needs you: 3**. **Inbox** lists those three Orrery rows and two mock pull requests.
2. Open **Allow the test command?** Tap **Allow once**, then tap it again. The row disappears. **Allow always** is not in the list.
3. Open **Agent runs**. A running run shows its phase and a ticking elapsed time.
4. Double-tap on the landing page asks the system whether to exit.

`pnpm check` typechecks, runs the tests, and builds the Plugin.

## Try it on real glasses

The phone cannot open `127.0.0.1`. On the same LAN:

```sh
pnpm dev:device
```

That binds the bridge on `0.0.0.0:8787` and Vite on `0.0.0.0:5173`, picks a private IPv4 address, adds `http://<that-address>:8787` to `apps/glasses/app.json`, and runs `evenhub qr`. The QR opens Vite with `?bridge=` set to that origin, which the Plugin stores. To choose the address yourself: `pnpm dev:device -- --host 192.168.1.10` or `DEV_HOST=192.168.1.10 pnpm dev:device`. `--no-qr` prints the command and does not launch it:

```sh
npx --yes @evenrealities/evenhub-cli@latest qr --url "http://192.168.1.10:5173/?bridge=http://192.168.1.10:8787"
```

**Windows Firewall.** Windows 10 blocks inbound connections. In an Administrator PowerShell window:

```powershell
New-NetFirewallRule -DisplayName "Orrery Vision dev" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 5173,8787
```

Remove it when you are done: `Remove-NetFirewallRule -DisplayName "Orrery Vision dev"`.

**Pair before real tokens.** `.env.example` sets `BRIDGE_KEY=dev-bridge-key`. The dev Plugin sends that key, which is enough for the mocks. Clear `BRIDGE_KEY` and restart `pnpm dev:device` before you put a real `ORRERY_TOKEN` or `GITHUB_TOKEN` in `.env`. The glasses show a code. On this computer run `pnpm pair ABCD-EFGH`. Once the bridge rejects the shared key, the phone drops it and shows that code.

**The packaged whitelist.** The script writes the LAN origin into `apps/glasses/app.json`. Leave that address out of git. The Even app may still enforce the network whitelist from the last package you installed, not from the file on disk and not from the Vite server. If the phone blocks the bridge, pack and upload again after that change. Tailscale, tokens, and packing are in [docs/setup.md](docs/setup.md).

## Gestures

This table is for Classic.

| Gesture | Landing | Other screens |
| --- | --- | --- |
| Swipe | Move the list highlight | Move the list highlight |
| Tap | Open Inbox, Agent runs, Mic test, or Change screens | Open a row, or confirm the option already selected |
| Double tap | System exit dialog | Back |
| Long press | Refresh | Refresh |

The ring and both temples send the same gestures. What each one means is set in `TOUCH` in `packages/shared/src/input.ts`.

A gate takes two taps. The first arms the highlighted choice and the second confirms it. The answer goes out 1.3 seconds later, and going back or opening the glasses' menu in that time cancels it. Taps within 1.5 seconds of a swipe are ignored, and an armed choice is dropped after 8 seconds.

A Bluetooth keypad or keyboard paired with the phone also works while the phone is unlocked with the app open. The letters are `u` up, `d` down, `s` select, `b` back, `n` next waiting, `o` Orrery and `r` refresh. They are set in `packages/shared/src/keypad.ts`.

A single tap is delivered with no `eventType`. The app treats a missing type as a click only when a system or list event is actually present. On **Mic test**, swipe switches Glasses and Phone, tap starts or stops the clip, and double-tap goes back.

## Transitions

Classic only. The other screens change text in place.

Opening a pull request, a run, or a message sweeps that text in from the right, beside the list it came from. Opening an Orrery gate or question raises its text from the bottom until it fills the screen. Double-tap plays the same frames in reverse, then rebuilds the list. A gesture during a transition skips to the end of that transition and then runs.

The glasses cannot move a container without a rebuild, and a rebuild flickers, so each transition rebuilds once and then only changes text. Defaults are 4 frames at 80 ms. On the dev URL:

```text
http://127.0.0.1:5173/?motion=0
http://127.0.0.1:5173/?frames=6&frameMs=120
```

`motion=0` (or `off`) disables the animation. `frames` is clamped to 1–12 and `frameMs` to 16–500. The same keys work next to `?bridge=`. A stored `localStorage` value `ov.motion=off` disables them when the query is silent. The defaults live in `packages/shared/src/motion.ts` (`DEFAULT_MOTION`). If a frame's text update takes longer than `frameMs`, the next intermediate frame is dropped instead of waiting in a queue.

## Testing microphones (AirPods vs glasses)

**Mic test** is the third row on the Classic landing page, and a row in Places on the other screens. `?page=mictest` opens it after the bridge connects. The glasses show the source, whether a clip is recording, a text level meter, peak, RMS, frame count, and how many frames arrived as `audio.source` glasses or phone and as `speakerRole` self, other, or unknown.

Tap records about 8 seconds (tap again to stop sooner). Each clip is a WAV posted to the bridge at `POST /mic-test/clips` and written under `services/bridge/data/mic-tests/` (gitignored). The phone page that hosts the Plugin lists those clips and plays them. The same bridge key as the rest of the API is required.

The SDK names the source `glasses` or `phone`. It does not say whether iOS routed the phone mic through AirPods, the handset, or a headset. Compare the clips:

1. Connect AirPods to the iPhone. Open Mic test, swipe to **Phone**, and record while you talk.
2. Disconnect the AirPods and record **Phone** again.
3. Swipe to **Glasses** and record the same phrase.
4. Play the three clips on the phone page.

`audioControl` needs `g2-microphone` and `phone-microphone` in `app.json`. A denied mic, or no frames for 3 seconds, shows an error on the glasses. The simulator has no microphone. On `localhost` it falls back to a tone, or open `http://127.0.0.1:5173/?page=mictest&mic=mock` to start that tone immediately. `?mic=live` keeps the real error instead.

## Environment

See `.env.example`. `ORRERY_TOKEN` and `GITHUB_TOKEN` stay in the bridge process. The glasses store a bridge URL and a bridge session key.

| Variable | Purpose |
| --- | --- |
| `BRIDGE_KEY` | Optional permanent key. Empty means pairing is required. |
| `BRIDGE_HOST`, `BRIDGE_PORT` | Where the bridge listens. Default `127.0.0.1:8787`. `pnpm dev:device` binds `0.0.0.0`. |
| `DEV_HOST` | LAN address `pnpm dev:device` puts in the QR and the whitelist. |
| `ORRERY_URL`, `ORRERY_TOKEN` | Daemon HTTP origin and bearer token. |
| `ORRERY_MOCK` | `1` forces the mock, `0` requires a token, empty mocks when the token is empty. |
| `GITHUB_TOKEN`, `GITHUB_MOCK` | Same idea for GitHub. |
| `VITE_BRIDGE_URL` | Origin the Plugin calls. Dev default `http://127.0.0.1:8787`. |

## More

- [docs/setup.md](docs/setup.md) is the longer setup guide.
- [docs/sdk-gotchas.md](docs/sdk-gotchas.md) is the Even Hub behavior this app depends on.
- [docs/threat-model.md](docs/threat-model.md) is why "always" is not offered and where the tokens live.

This repository is MIT licensed. The license file was added with the first version of the app.
