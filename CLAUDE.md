# Orrery Vision

Orrery Vision is an Even Realities G2 Even Hub Plugin plus a local Node bridge. The glasses show Orrery asks that are waiting on you and your open GitHub pull requests. You can answer a one-time Orrery gate from the glasses. GitHub stays read-only. The phone runs the Plugin WebView. The glasses are the display and the touchpads.

The bridge on your computer holds the Orrery token and the GitHub token. The glasses only get a bridge URL and a bridge session.

Read [README.md](README.md) for the product walkthrough. Use the docs listed at the bottom of this file for setup, SDK limits, approvals, decisions, and the roadmap.

## Commands

Node 22+ and pnpm 10. From the repo root:

```sh
pnpm install
cp .env.example .env
pnpm dev
```

`pnpm dev` starts the bridge on `http://127.0.0.1:8787` and the Plugin on port 5173. The example env uses mocks and a local development bridge key. No live Orrery daemon and no GitHub token are required.

```sh
npx @evenrealities/evenhub-simulator@latest http://localhost:5173
```

| Command | What it does |
| --- | --- |
| `pnpm dev` | Bridge + Vite Plugin for the simulator |
| `pnpm dev:device` | Bind both servers on the LAN, write the origin into `apps/glasses/app.json`, run `evenhub qr` |
| `pnpm pair` | Confirm a pairing code from this computer (`pnpm --filter @orrery-vision/bridge pair`) |
| `pnpm typecheck` | `pnpm -r --if-present typecheck` |
| `pnpm test` | `vitest run` |
| `pnpm build` | `pnpm -r --if-present build` (the Plugin is the package that builds) |
| `pnpm check` | typecheck, then test, then build |

Workspace scripts:

- `@orrery-vision/glasses`: `dev`, `build`, `typecheck`
- `@orrery-vision/bridge`: `dev`, `start`, `pair`, `typecheck`
- `@orrery-vision/shared`: `typecheck`

CI runs `pnpm typecheck`, `pnpm test`, and `pnpm --filter @orrery-vision/glasses build`. Prefer `pnpm check` locally so the Plugin build is included.

Device, Tailscale, tokens, packing, and the mic test are in [docs/setup.md](docs/setup.md).

## Layout

| Path | Role |
| --- | --- |
| `apps/glasses` | Even Hub Plugin. Vite + TypeScript, `@evenrealities/even_hub_sdk` 0.0.16 |
| `services/bridge` | Node service. CORS, pairing, Orrery, GitHub and Moot proxies, mic-test clip store |
| `packages/shared` | Bridge messages, view model, layout math, motion, mic helpers |
| `tools/` | Dev launchers, LAN host pick, whitelist origin helper |
| `docs/` | Setup, SDK gotchas, threat model, decisions, roadmap, research |

Keep this directory layout. Do not move packages.

## Hardware and SDK

- Canvas is 576×288. There is one firmware font and no font-size control.
- Exactly one container has `isEventCapture: 1`.
- At most 4 image containers and 8 other containers. Container names are at most 16 characters.
- List rows: at most 20, labels truncated to 64 characters.
- `@evenrealities/pretext` measures wrap and truncates labels. Long questions are paged.
- `textContainerUpgrade` updates copy. `rebuildPageContainer` is required when structure changes and flickers.
- A single tap arrives with `eventType` omitted (`CLICK_EVENT` is 0). Default that zero only when a `sysEvent` or `listEvent` object is present.
- `app.json` whitelists exact origins. Wildcards are invalid. Pack again after the whitelist changes.
- SDK pin: `@evenrealities/even_hub_sdk` 0.0.16 (`min_sdk_version` in `apps/glasses/app.json`).

Details: [docs/sdk-gotchas.md](docs/sdk-gotchas.md).

## Conventions

- TypeScript, ESM, pnpm workspaces.
- Shared view-model and protocol live in `packages/shared`. The Plugin renders. The bridge talks to Orrery and GitHub.
- Strip emoji and control characters before measuring glasses text (`glassesText`).
- Tests use the in-memory Orrery and GitHub mocks. They must not need live tokens or the network.
- Do not commit `.env`, packed `.ehpk` files, LAN origins written into `app.json` for a device session, or files under `services/bridge/data/`.

## Approval safety

These rules are non-negotiable:

- "Always" approval options are never offered on the glasses. Standing-grant choices are stripped from the inbox. `POST /v1/answer` rejects any body that contains an `always` field, and rejects an option id that looks like a standing grant.
- GitHub integration stays read-only. The bridge lists open pull requests and CI rollup. It has no route that merges, comments, or pushes.
- Orrery, GitHub and Moot tokens stay on the local bridge. They never reach the glasses. The glasses store only the bridge URL and a bridge session key.
- Moot owner approvals are never answered from the glasses. Moot replies take the same two taps as a gate, and the bridge works out who gets them.
- Pairing is confirmed only from localhost. `POST /v1/pair/confirm` accepts a loopback peer. The glasses poll until the session token appears.

A gate uses two taps: the first arms the highlighted option, the second confirms. Free-text questions are shown and cannot be answered on the glasses today.

Full boundary: [docs/threat-model.md](docs/threat-model.md).

## Docs

- [docs/setup.md](docs/setup.md) — install, mocks, live daemon, GitHub, LAN, Tailscale, packing, mic test
- [docs/sdk-gotchas.md](docs/sdk-gotchas.md) — Even Hub display, input, audio, network, background
- [docs/threat-model.md](docs/threat-model.md) — tokens, pairing, "always", read-only GitHub
- [docs/decisions.md](docs/decisions.md) — architecture and UX decisions
- [docs/roadmap.md](docs/roadmap.md) — verified work, pending tests, next features
- [docs/research/input-devices.md](docs/research/input-devices.md) — alternative G2 inputs
