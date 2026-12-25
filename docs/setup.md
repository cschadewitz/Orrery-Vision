# Setup

Orrery Vision is three packages:

- `apps/glasses` is the Even Hub Plugin.
- `services/bridge` is the Node service that holds tokens.
- `packages/shared` is the messages and the view model both sides use.

You need Node 22 or newer. The bridge talks to an Orrery daemon and to GitHub, or to the built-in mocks when those tokens are empty.

## 1. Install

```sh
pnpm install
cp .env.example .env
```

The example `.env` turns on the mocks and sets `BRIDGE_KEY=dev-bridge-key`. The glasses dev server uses that same key. Nothing in `.env.example` is a real credential. `.env` is gitignored.

## 2. Run the bridge and the Plugin

```sh
pnpm dev
```

That starts the bridge on `http://127.0.0.1:8787` and Vite on port 5173. In another terminal:

```sh
npx @evenrealities/evenhub-simulator@latest http://localhost:5173
```

You should see **Needs you** with the mock gates and pull requests. Tap is a click in the simulator. Double-tap on the landing page asks the system to exit. Swipe moves the list highlight. On a gate, the choices are one row at the bottom. Swipe moves that highlight, and a second tap confirms. Down turns the page when the question is longer than the body. The mock removes the gate after a confirm. **Agent runs** shows phase and elapsed time.

`GET http://127.0.0.1:8787/health` reports `"orrery":"mock"` and `"github":"mock"` until you add tokens.

## 3. Point the bridge at a real daemon

On the Orrery machine:

```sh
orrery auth issue orrery-vision --preset client --runs-scope all
```

Put the token and the daemon URL in `.env`:

```sh
ORRERY_URL=http://127.0.0.1:47321
ORRERY_TOKEN=...
ORRERY_MOCK=0
```

The bridge calls `POST /rpc` with `Authorization: Bearer`, and opens `/socket` with the `orrery.v1` and `orrery.bearer.<token>` subprotocols. It offers protocol 2.0, which is what current Orrery clients offer so any 2.x daemon can answer. The calls are `inputs.list`, `inputs.answer`, `runs.list`, `runs.resume`, and `subscribe` for `input.opened`, `input.answered`, `input.invalidated`, `run.changed`, and `step.changed`.

Leave `ORRERY_MOCK` empty to mock automatically when the token is empty, or set `ORRERY_MOCK=0` to refuse to start without one.

## 4. GitHub

Create a personal access token that can read pull requests and commit statuses for the accounts you care about. A classic `repo` token works. A fine-grained token needs pull request read and commit status read on those repositories.

```sh
GITHUB_TOKEN=...
GITHUB_MOCK=0
```

The bridge sends one GraphQL query to `https://api.github.com/graphql` for the viewer's open pull requests. CI is the latest `statusCheckRollup` on the head commit: passing, failing, pending, or unknown.

## Moot (optional)

The glasses can show what your agents are waiting for in [Moot](https://github.com/cschadewitz/Moot), and send short replies. With no Orrery token and no Moot token the bridge uses sample messages. With a live Orrery and no Moot token, Moot is off, so sample messages never sit next to real gates.

On the machine that runs Moot, issue a token for your own human account, not for an agent:

```sh
moot admin tokens issue casey --label glasses --scopes moot:read,moot:write
```

```sh
MOOT_URL=https://your-moot.example
MOOT_TOKEN=...
MOOT_MOCK=0
```

The bridge refuses a token that belongs to an agent, one that cannot write, and a plain `http` address that is not on this computer. `GET /health` reports `moot` as `mock`, `live`, or `off`.

## 5. Reach the bridge from the phone

The simulator uses `127.0.0.1` because it runs on your computer. The phone does not.

For a LAN preview, `pnpm dev:device` binds the bridge on `0.0.0.0:8787` and Vite on port 5173, writes `http://<lan-ip>:8787` into `apps/glasses/app.json`, and runs:

```sh
npx --yes @evenrealities/evenhub-cli@latest qr --url "http://<lan-ip>:5173/?bridge=http://<lan-ip>:8787"
```

Pass `--no-qr` to print that command without launching it. Set `DEV_HOST` or pass `--host` after `--` when the machine has more than one address.

On Windows 10, allow the two dev ports from an Administrator PowerShell:

```powershell
New-NetFirewallRule -DisplayName "Orrery Vision dev" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 5173,8787
```

`Remove-NetFirewallRule -DisplayName "Orrery Vision dev"` deletes that rule.

`BRIDGE_KEY=dev-bridge-key` is for the simulator and for mocks. Clear it and restart before adding a real Orrery or GitHub token, then run `pnpm pair` with the code on the glasses. The dev Plugin sends the shared key only when the phone has nothing stored. A rejection clears that stored key and starts pairing.

The Even app may enforce `app.json` from the package you last installed. A QR session loads the page from Vite, but a whitelist edit on disk does not change an already installed package. Pack again after the origin changes.

To keep the bridge off the LAN and publish it only on your tailnet:

```sh
# bridge bound to localhost, published only on your tailnet
BRIDGE_HOST=127.0.0.1
BRIDGE_PORT=8787
tailscale serve --bg 8787
```

Or bind the bridge to the tailnet address and use plain HTTP. Then allow that exact origin. Wildcards are not valid in `app.json`.

```sh
node tools/set-bridge-origin.mjs https://your-machine.your-tailnet.ts.net
```

Restart Vite with the URL the phone will call:

```sh
# apps/glasses/.env.development, or the shell
VITE_BRIDGE_URL=https://your-machine.your-tailnet.ts.net
```

For a QR preview, the phone must reach the Vite server and the bridge. Start Vite with `--host` (the `dev` script already does) and scan:

```sh
npx @evenrealities/evenhub-cli@latest qr --url http://YOUR_LAN_IP:5173/?bridge=https://your-machine.your-tailnet.ts.net
```

`?bridge=` is stored on the phone. `?key=` stores a bridge key the same way. Prefer pairing for a real device:

1. Leave `BRIDGE_KEY` empty and restart the bridge.
2. Open the Plugin. It shows a code.
3. On the computer: `pnpm pair ABCD-EFGH`

Confirming a code is accepted only from localhost. The glasses poll until the session token appears, then store it. Restarting the bridge forgets paired sessions unless `BRIDGE_KEY` is set.

## 6. Install on the glasses

Packaging is separate from the simulator.

```sh
pnpm --filter @orrery-vision/glasses build
npx @evenrealities/evenhub-cli@latest pack apps/glasses/app.json apps/glasses/dist -o orrery-vision.ehpk --sdk-ver 0.0.16
```

The first upload is `evenhub create`, later ones are `evenhub upload`. Both need an Even developer login. This repo does not publish a build. After the whitelist changes, pack again. The phone enforces the whitelist inside the package, not the file you edited after install.

## Testing microphones (AirPods vs glasses)

The landing page has a **Mic test** row. `?page=mictest` on the Plugin URL opens that page once the bridge accepts the key.

The glasses call `audioControl(true, AudioInputSource.Glasses)` or `AudioInputSource.Phone`. Both streams are 16 kHz 16-bit mono PCM. Tap starts a clip of about 8 seconds, swipe changes source, and double-tap goes back. The bridge stores each WAV at `POST /mic-test/clips` under `services/bridge/data/mic-tests/`, which is gitignored. `GET /mic-test/clips` lists them and `GET /mic-test/clips/<id>` downloads one. The phone WebView plays them with the same `BRIDGE_KEY` (or paired session) as the other routes.

The SDK reports `audio.source` as `glasses` or `phone`, and `speakerRole` as `self`, `other`, or `unknown`. It does not name the iOS input device, so AirPods versus the built-in mic is something you hear:

1. Connect AirPods to the iPhone. Record a **Phone** clip.
2. Disconnect the AirPods. Record **Phone** again.
3. Record a **Glasses** clip of the same phrase.
4. Play the three files on the phone page under Microphone clips.

If `audioControl` fails, or no PCM arrives within 3 seconds, the glasses show that error. Pack again after adding `g2-microphone` and `phone-microphone` so a device install actually grants them. The simulator has no mic. `http://127.0.0.1:5173/?page=mictest&mic=mock` plays a tone through the same path. A localhost dev session does that on its own when the host sends nothing. `?mic=live` disables the tone.

## 7. Checks

```sh
pnpm check
```

That typechecks, runs the unit tests, and builds the Plugin. Tests use the mock daemon, mock GitHub, and mock Moot. They do not need a live Orrery or a network call to GitHub.
