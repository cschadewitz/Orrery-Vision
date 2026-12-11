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
npx @evenrealities/evenhub-simulator@latest http://localhost:5173
```

What you should see:

1. **Needs you: 3**. **Inbox** lists those three Orrery rows and two mock pull requests.
2. Open **Allow the test command?** Tap **Allow once**, then tap it again. The row disappears. **Allow always** is not in the list.
3. Open **Agent runs**. A running run shows its phase and a ticking elapsed time.
4. Double-tap on the landing page asks the system whether to exit.

`pnpm check` typechecks, runs the tests, and builds the Plugin.

## Try it on G2 glasses

The simulator and the phone are different machines. Full steps, Tailscale, token commands, and packing are in [docs/setup.md](docs/setup.md). Short form:

1. Issue an Orrery token that can answer but cannot grant standing rules: `orrery auth issue orrery-vision --preset client --runs-scope all`. Put it in `ORRERY_TOKEN`. Put a GitHub token that can read pull requests and checks in `GITHUB_TOKEN`. Set `ORRERY_MOCK=0` and `GITHUB_MOCK=0`.
2. Publish the bridge on your tailnet (`tailscale serve` in front of port 8787 is the usual way). Do not expose it with Funnel.
3. Allow that exact origin in the Plugin manifest: `node tools/set-bridge-origin.mjs https://your-machine.your-tailnet.ts.net`
4. Set `VITE_BRIDGE_URL` to the same origin and restart `pnpm dev`.
5. Scan a dev QR so the phone can load Vite: `npx @evenrealities/evenhub-cli@latest qr --url http://YOUR_LAN_IP:5173/?bridge=https://your-machine.your-tailnet.ts.net`
6. Pair, if you did not set `BRIDGE_KEY`: the glasses show a code, and on the computer you run `pnpm pair ABCD-EFGH`.
7. To install a package instead of using the QR: `pnpm --filter @orrery-vision/glasses build`, then `evenhub pack apps/glasses/app.json apps/glasses/dist -o orrery-vision.ehpk --sdk-ver 0.0.16`.

## Gestures

| Gesture | Landing | Other screens |
| --- | --- | --- |
| Swipe | Move the list highlight | Move the list highlight |
| Tap | Open Inbox or Agent runs | Open a row, or confirm the option already selected |
| Double tap | System exit dialog | Back |
| Long press | Refresh | Refresh |

A single tap is delivered with no `eventType`. The app treats a missing type as a click only when a system or list event is actually present.

## Environment

See `.env.example`. `ORRERY_TOKEN` and `GITHUB_TOKEN` stay in the bridge process. The glasses store a bridge URL and a bridge session key.

| Variable | Purpose |
| --- | --- |
| `BRIDGE_KEY` | Optional permanent key. Empty means pairing is required. |
| `BRIDGE_HOST`, `BRIDGE_PORT` | Where the bridge listens. Default `127.0.0.1:8787`. |
| `ORRERY_URL`, `ORRERY_TOKEN` | Daemon HTTP origin and bearer token. |
| `ORRERY_MOCK` | `1` forces the mock, `0` requires a token, empty mocks when the token is empty. |
| `GITHUB_TOKEN`, `GITHUB_MOCK` | Same idea for GitHub. |
| `VITE_BRIDGE_URL` | Origin the Plugin calls. Dev default `http://127.0.0.1:8787`. |

## More

- [docs/setup.md](docs/setup.md) is the longer setup guide.
- [docs/sdk-gotchas.md](docs/sdk-gotchas.md) is the Even Hub behavior this app depends on.
- [docs/threat-model.md](docs/threat-model.md) is why "always" is not offered and where the tokens live.

This repository is MIT licensed. The license file was added with the first version of the app.
