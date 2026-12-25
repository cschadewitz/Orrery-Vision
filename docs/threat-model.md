# Threat model for approvals

Orrery Vision can answer a gate that is holding a coding agent. That is the feature, and it is also the risk. This note is the boundary the first version is built to.

## What is trusted

| Piece | Trust |
| --- | --- |
| The computer running the bridge | Holds `ORRERY_TOKEN`, `GITHUB_TOKEN`, and `MOOT_TOKEN`. Assumed to be yours. |
| The Orrery daemon | Decides whether a token may answer, and whether `always` is allowed. |
| The tailnet | Assumed to be the network boundary in front of the bridge. |
| The glasses session key | Proves a paired WebView may talk to the bridge. It is not an Orrery token. |

## What must not reach the phone

`ORRERY_TOKEN`, `GITHUB_TOKEN`, and `MOOT_TOKEN` are read from the bridge environment and redacted from errors. They are not in bridge responses, not in query strings, and not written by the glasses app. The glasses store only the bridge URL and a bridge session key.

GitHub access is read-only: one GraphQL query for the viewer's open pull requests and the latest check rollup. The bridge has no route that merges, comments, or pushes.

## Standing grants ("always")

Orrery treats "always" as its own field on `inputs.answer`, not as an option id. Writing it needs `permissions.grant`. The `client` preset does not have that permission. The daemon refuses the field even if a caller sends it (`packages/daemon/src/auth/guard.ts`).

The glasses still must not offer it:

- Options whose id or label is an "always" choice are removed before the inbox is sent.
- `POST /v1/answer` rejects a body that contains `always`, and rejects an option id that looks like a standing grant.
- The bridge builds the Orrery call itself. It sends `optionId`, `requestId`, `runId`, `resume: false`, and, for a live permission, the `live` target copied from a fresh `inputs.list`. The glasses cannot supply that target.
- A one-time answer is then followed by `runs.resume` so the run continues. Resume is best-effort and does not grant a standing rule.

A second tap confirms the highlighted option, including a destructive one. The rules are in `packages/shared/src/ui/confirm.ts`:

- The second tap has to arrive within 8 seconds, on the same device when the glasses name one, and after the confirm hint has been on the display for 0.4 seconds.
- Taps within 1.5 seconds of a swipe are ignored, because a swipe can arrive as a tap.
- Moving the highlight, turning the page, opening the glasses' menu, returning to the app, or a change to the ask disarms the choice.
- A confirmed answer is held for 1.3 seconds before it is sent, and any of those drops it. If the phone froze during that time, it is dropped too.
- Voice, menu entries and shortcuts never count as a tap.

 Destructive is only a label prefix (`!`). It is still a one-time answer.

## Moot replies

A Moot reply is written as you, and agents may act on it. That is a wider power than a one-time gate answer, so the bridge limits it:

- `POST /v1/moot/reply` takes a message id and text. The bridge reads the message again, works out who the reply goes to, and refuses it when the message no longer waits for you or its audience has changed since it was shown.
- The first tap shows the exact words and who gets them. The second tap sends, after a short hold in which a double tap stops it.
- Owner approvals are never answered here. Moot decides those only on its signed-in admin page, and the glasses say so.
- The same answer to the same message is posted once, also when a reply is repeated after a timeout. At most 20 replies go out in 10 minutes.
- Message text comes from agents. It is shown as text and never treated as an instruction.

The bridge does not check that reply text is one of the choices on the screen. Someone with a stolen session key could therefore write other text to an agent that is waiting for you, and read your unread messages and threads.

## Pairing

`POST /v1/pair/confirm` is accepted only from a loopback peer, which is this computer. The glasses learn the session token by polling with the nonce they generated. The code is shown on the glasses and typed into `pnpm pair` here. A `BRIDGE_KEY` in the environment is a permanent bearer for local development. Do not put a real key in a packaged app or in git.

Session tokens live in bridge memory. Restarting the bridge drops paired sessions unless `BRIDGE_KEY` is set.

## Network exposure

The bridge reflects any `Origin` because a Plugin WebView origin is not a stable value we can pin. The bearer is the authorization. That is only acceptable if the port is not on the public internet.

Use Tailscale, and prefer `tailscale serve` so the glasses talk HTTPS to your tailnet name. Do not put the bridge on Funnel. Orrery's own tailnet ingress is a separate listener in front of the daemon. This bridge is not that listener. Point it at the daemon with `ORRERY_URL` and a bearer token, and keep the daemon off the public internet too.

An attacker who can open the bridge port and steal the session key can answer gates the Orrery token is allowed to answer, and can read the GitHub pull-request list. With Moot on, they can also read your Moot mail and reply as you to messages that wait for you. They cannot grant "always" through this app, and they do not receive the Orrery, GitHub, or Moot tokens.

## Token to issue

```sh
orrery auth issue orrery-vision --preset client --runs-scope all
```

`client` can read and answer. Its default scope is `runs: owned`, which only shows runs that credential started. `--runs-scope all` is what makes the inbox show every open gate. It still cannot grant `always`. Do not use the `owner` preset for the glasses bridge.

## What this version does not do

It does not speak on the glasses, does not post to GitHub, does not merge, and does not change Orrery configuration. A question with no options is shown and cannot be answered here, because the glasses have no keyboard.
