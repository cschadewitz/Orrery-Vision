# Decisions

These are the architecture and UX choices already in the code. Setup steps stay in [setup.md](setup.md). Approval boundaries stay in [threat-model.md](threat-model.md).

## Local bridge keeps tokens off the glasses

The Plugin never talks to the Orrery daemon or to GitHub. A Node bridge on the owner's computer holds `ORRERY_TOKEN` and `GITHUB_TOKEN`, calls Orrery `POST /rpc` and `/socket`, and sends one GitHub GraphQL read for open pull requests.

The glasses authenticate to the bridge with a pairing session or a development bridge key. Responses from the bridge do not include the upstream tokens. Errors are redacted.

Pairing starts on the glasses: the Plugin asks the bridge for a code and shows it. Confirming that code is `POST /v1/pair/confirm`, and the bridge accepts that route only from a loopback peer. `pnpm pair` is meant to run on the same machine as the bridge. The glasses poll with the nonce they generated until the session token appears, then store the bridge URL and that session.

A `BRIDGE_KEY` in the environment is a permanent bearer for the simulator and for a first device session with mocks. Clear it before real tokens go into `.env`. Session tokens otherwise live in bridge memory, so restarting the bridge drops paired sessions.

This split exists so a stolen glasses session can talk to the bridge, but it cannot read the Orrery or GitHub credentials, and it cannot confirm its own pairing from the phone.

## Fixed G2 text size, denser gate layout

The G2 firmware font has one size. Fitting more of a question on screen is a layout problem, not a typography problem.

Gate choices sit side by side in one row along the bottom of the 576×288 canvas (`OPTION_ROW` is 36 px: one text line plus padding and a selection border). The question uses the remaining height. `@evenrealities/pretext` measures the firmware font, wraps the story, and splits a question that does not fit into pages. The option row stays pinned while the body pages.

On a gate the body is the capture container. A swipe arrives as a text scroll event. Down turns the page until the last page, then moves the choice highlight. Up turns back a page, or moves the highlight when the question is a single page. Choice highlight is app state, drawn with a border and brackets. At most seven choices are shown, because the body plus chips must stay inside the eight non-image container limit.

List screens keep a short header and a firmware list. Header height is tight to the wrapped lines so more rows fit.

## Two-tap confirmation, no "always"

Answering a gate can unblock a coding agent. A single tap is too easy to fire by accident on a temple touchpad.

On a gate, tap arms the highlighted option and shows a confirm hint. A second tap on that same option sends the answer. Changing the highlight clears the armed option. Destructive options use the same two taps, with a stronger hint. Destructive is a label prefix only. It is still a one-time answer.

"Always" is never offered:

- Options whose id or label is an "always" choice are removed before the inbox is sent.
- `POST /v1/answer` rejects a body that contains `always`, and rejects an option id that looks like a standing grant.
- The bridge builds the Orrery call itself: `optionId`, `requestId`, `runId`, `resume: false`, and, for a live permission, the `live` target copied from a fresh `inputs.list`. The glasses cannot supply that target.
- After a one-time answer the bridge kicks `runs.resume`. Resume does not grant a standing rule.

The Orrery `client` preset can answer gates. It cannot grant `always`, because that needs `permissions.grant`. The glasses still hide the choice so the UI cannot suggest a standing grant.

Free-text questions have no options. The detail screen says to answer them on the computer.

## Inbox slide transitions

The glasses cannot move a container without a rebuild, and a rebuild flickers. The display has no fill, so a panel cannot slide on top of a list. LVGL also drops a leading normal space, so the right-hand sweep indents with U+00A0.

The prototype therefore rebuilds once, then animates with `textContainerUpgrade`:

- Read-only details (pull request, run, message) slide in from the right. The list stays in a left strip. The detail sits in its own full-height column.
- Decision items (Orrery gates and questions) slide up from the bottom until the text fills the screen.
- Close plays the same frames in reverse, then rebuilds the list.
- A gesture during a transition skips to the end of that transition, then runs.

Defaults live in `packages/shared/src/motion.ts`: 4 frames at 80 ms. On the Plugin URL, `motion=0` (or `off`) disables the animation. `frames` is clamped to 1–12 and `frameMs` to 16–500. A stored `localStorage` value `ov.motion=off` disables motion when the query is silent. If a frame's text update takes longer than `frameMs`, later intermediate frames are dropped instead of queued.

Hardware timings Casey measured on G2: `rebuildPageContainer` is about 165 ms and flickers; `textContainerUpgrade` is about 83 ms. The default 80 ms frame budget is shorter than that upgrade time, so a real device is expected to drop intermediate frames. How the animation looks on glasses is still a pending check. See [roadmap.md](roadmap.md).

## Mic test page

G2 microphones do not always pick up speech reliably. The landing page has a **Mic test** row. `?page=mictest` opens that page after the bridge accepts the session.

The Plugin can record from `AudioInputSource.Glasses` or `AudioInputSource.Phone`. Both streams are 16 kHz 16-bit mono PCM. The SDK reports `source` as `glasses` or `phone`, and `speakerRole` as `self`, `other`, or `unknown`. It does not say whether iOS routed the phone input through AirPods, the handset, or another headset. The comparison is by ear.

Tap records about 8 seconds. Each clip is a WAV posted to `POST /mic-test/clips` and stored under `services/bridge/data/mic-tests/`, which is gitignored. The phone page that hosts the Plugin lists the clips and plays them. The same bridge session as the rest of the API is required.

The intended comparison on Casey's iPhone:

1. Connect AirPods, record a **Phone** clip.
2. Disconnect AirPods, record **Phone** again.
3. Record a **Glasses** clip of the same phrase.
4. Play the three files on the phone page.

The simulator has no microphone. On localhost it falls back to a tone unless `?mic=live` is set. That comparison on a real iPhone with AirPods and the G2 mics is still pending. See [roadmap.md](roadmap.md).

## Switchable screens

Casey asked for every Orrery and Moot direction to be built, so they can be compared on the glasses instead of on paper. A direction is one object: a home, and a gate screen when it draws its own. Everything else is shared, so the directions differ only in what is being compared.

- **Shell** (`packages/shared/src/ui/shell.ts`). A pure stack of screens. It passes inputs to the top one, keeps the receipt after an answer, and ignores taps made before a screen was drawn. The Classic model still owns the data, pairing and the mic test.
- **One gate** (`ui/gate.ts`). Each direction only draws it. Reading the whole question, choosing, arming, confirming and failing are the same code everywhere. The arrow never starts on a destructive choice.
- **One order.** Permission asks come first because an agent is stopped, then the longest wait. A new ask never moves the arrow off the card being read.
- **No flicker while moving.** Focus is an arrow inside a text box. The painter compares box positions itself and rebuilds only when they change.
- **The map is a picture.** It is drawn in plain TypeScript and sent as two images after the text, so a slow picture never delays a tap. Only the half that changed is sent again.

Run steps come from Orrery's `runs.get`, and the steps still to come from `workflows.get`. If the workflow cannot be read, only the steps already reached are shown. Nothing is estimated.

## Moot on the glasses

Four directions are built so they can be compared on the glasses. They share one answer engine, so confirming, holding, and failing work the same in each.

- **Ask cards.** One message that waits for you at a time, with its choices below it.
- **One inbox.** Moot messages sit in the shared inbox beside Orrery gates.
- **Mailbox.** Threads, then a thread, then a reply.
- **By agent.** Who wants something, then what they want.

Moot has its own snapshot, route, and stream message. A Moot failure cannot hide an Orrery gate. The bridge waits on Moot's long poll and pushes a new snapshot when something changes.

Replies are Yes, No, or "Not now. Ask me again tomorrow." Voice answers need transcription, which does not exist yet. Choices written by the asking agent would need a change in Moot.

A reply in a group mentions the agent that asked, because Moot wakes only agents that are mentioned. Replying does not mark a message read in Moot, so the bridge does that after the reply arrives.

`measureTextWrap` can say a line fits in 560 pixels when Even's simulator wraps it at 558. A page filled to the last line then hides a line. Text is fitted to 552 pixels in a 560 pixel box.
