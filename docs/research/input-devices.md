# Alternative input devices for G2

Orrery Vision today uses the G2 temple touchpads: swipe, tap, double-tap, and long press. That is enough to move a list and confirm a gate. It is a thin set of gestures for paging, macros, and push-to-talk, and the glasses sit on the face, so looking down at a phone keyboard fights the point of the display.

This note summarizes public research on other inputs. It is written for this repo. It is not a transcript dump, and it is not a copy of the Even Hub SDK README. Event names and fields below were checked against the installed `@evenrealities/even_hub_sdk` 0.0.16 types.

## Sources

- Ben Vallack, five-key macropad and on-glasses text entry: [https://www.youtube.com/watch?v=S8INv2Q9GbA](https://www.youtube.com/watch?v=S8INv2Q9GbA)
- Ben Vallack, G2 as a daily computer interface (voice, Tailscale, ring vs macropad): [https://www.youtube.com/watch?v=nqTtKK7YXZw](https://www.youtube.com/watch?v=nqTtKK7YXZw)
- Ben Vallack, developer view of G2 hardware, BLE, and the custom pad: [https://www.youtube.com/watch?v=xm2s7J4u5b4](https://www.youtube.com/watch?v=xm2s7J4u5b4)
- Community index of G2 SDKs, rings, and BLE projects: [https://github.com/pangoleen/awesome-even-realities-g2](https://github.com/pangoleen/awesome-even-realities-g2)
- Installed SDK types: `node_modules/@evenrealities/even_hub_sdk` (`OsEventTypeList`, `EventSourceType`, `Sys_ItemEvent`, `AudioInputSource`)

Vallack's companion stack is his own software. The useful parts for Orrery Vision are the input constraints, not a plan to adopt that stack.

## Five-key BLE macropad and text entry

Vallack carries a small five-key pad (nice!nano-class controller, ordinary switches, printed case). Four keys started as a chord pad. The fifth key is a modifier.

For command use, the four keys also drive a 16-item grid: two taps select one of sixteen cells. That is a menu accelerator, not a replacement for swipe-and-tap on a short Orrery list.

For text, he maps the pad onto a nine-cell letter grid in the MessagEase style:

- The four corner keys are the four corner cells.
- Adjacent two-key chords are the edge cells.
- All four keys together are the center cell.
- A hold stands in for an inward swipe on that cell.
- The fifth key plus a tap stands in for an outward swipe.

He reports roughly 30 to 40 words a minute on short drills, which is enough to fix a path, a URL, or a word that dictation got wrong. Orrery Vision does not need a full keyboard on day one. The same pad can still emit a handful of named actions without that letter layer.

The pad is meant to be used without looking, in either hand, while the glasses show the result.

## Custom BLE when the phone is locked

A normal Bluetooth HID keyboard is a poor fit for this product. Phone OS policy often drops or ignores HID keyboard input while the phone is locked, and a glasses session is exactly when the phone may be in a pocket.

Vallack's pad does not present as HID. It speaks a custom BLE GATT protocol to a companion app on the phone. That path can keep delivering key events with the phone locked, which a standard keyboard profile does not reliably do. Round-trip latency in his demo (pad to phone, phone to a desktop over Tailscale, result back to the glasses) was low enough that a command felt immediate.

The glasses themselves stay a BLE peripheral of the phone. They have no Wi-Fi. Networking stays on the phone, which matches Even Hub: the Plugin WebView runs on the phone, and the glasses show containers.

## Android companion forwarding over Tailscale

In the developer video, the companion is an Android app. It owns the custom BLE connection to the pad, then forwards commands over Tailscale to the desktop service that actually updates what the glasses show. The Even Realities app still draws the Plugin. The companion is a second phone process beside that WebView.

That split matters: Even Hub input events and a custom pad do not have to share one Bluetooth profile. The pad can talk to the companion. The companion can talk to the same tailnet host as the Orrery Vision bridge.

## BLE and microphone interference

Vallack found that another Bluetooth device talking to the phone could interfere with the glasses microphone stream while dictation was live. His workaround is explicit: the macropad disconnects itself as soon as the glasses mic goes live, then reconnects afterward.

Treat that as a real constraint until it is measured on Casey's phone. A unified input layer that also starts push-to-talk should assume the pad may need to drop its BLE link for the duration of a recording, or at least that concurrent pad traffic and G2 audio should be tested together. The same caution applies to AirPods on the iPhone: they are another Bluetooth audio route.

## G2 ring, temple touchpads, and SDK source

The optional Even ring (R1) repeats the temple gesture set: press, double press, swipe, long press. Vallack skipped the ring because he wanted a dedicated pad. The ring is still relevant here: it is one-handed, always on the finger, and already in the Even Hub input model.

From the installed SDK 0.0.16 types:

| `OsEventTypeList` | Value | Role in this app today |
| --- | --- | --- |
| `CLICK_EVENT` | 0 | Tap. Hosts often omit `eventType` because this value is zero. |
| `SCROLL_TOP_EVENT` | 1 | Swipe up / scroll toward the top. |
| `SCROLL_BOTTOM_EVENT` | 2 | Swipe down / scroll toward the bottom. |
| `DOUBLE_CLICK_EVENT` | 3 | Double tap. |
| `FOREGROUND_ENTER_EVENT` | 4 | Plugin returned to the foreground. |
| `LONG_PRESS_EVENT` | 9 | Sustained press starts. Mapped to refresh. |
| `LONG_PRESS_RELEASE_EVENT` | 10 | Sustained press ends. Not handled yet. |

`Sys_ItemEvent` carries `eventSource`. The type comment says click, double-click, long-press, and long-press-release all use that field to mark right temple, ring, or left temple, and that long-press parsing must keep the source, not only `eventType`.

`EventSourceType` values:

| Name | Value |
| --- | --- |
| `TOUCH_EVENT_FORM_DUMMY_NULL` | 0 |
| `TOUCH_EVENT_FROM_GLASSES_R` | 1 |
| `TOUCH_EVENT_FROM_RING` | 2 |
| `TOUCH_EVENT_FROM_GLASSES_L` | 3 |

`List_ItemEvent` and `Text_ItemEvent` expose `eventType` and do not declare `eventSource`. Ring vs temple differentiation, when the host provides it, is on the system event.

Orrery Vision's `interpretHubEvent` currently ignores `eventSource` and ignores `LONG_PRESS_RELEASE_EVENT`. A later action-mapping layer should read the source when it is present, and should keep a tap-reachable fallback: hosts can omit the source, and a long press can be claimed by the system menu.

The community list also tracks other BLE inputs (cheap rings, wristbands, HID keyboards). Those are extra sources for the same action map, not separate UIs.

## Implications for Orrery Vision

Keep one action vocabulary, then bind devices to it:

| Action | Touchpads today | Ring | Macropad / other BLE | Voice |
| --- | --- | --- | --- | --- |
| Up / down | Swipe | Swipe | Dedicated keys or chords | optional spoken command |
| Select | Tap, second tap confirms a gate | Tap | Primary key | no, except a confirmed spoken yes after a visible arm |
| Back | Double tap | Double tap | Dedicated key | optional |
| Macros | none | possible long-press source split | chords | command grammar |
| Push-to-talk | long press is refresh today | long press, if the OS does not claim it | hold a key, and drop BLE if the mic path requires it | the capture itself |

Rules that should survive any new device:

- Gate answers stay two-step. A macro or a ring tap must not skip the confirm.
- "Always" stays unavailable, whatever device sent select.
- Tokens stay on the bridge. A companion app may forward button events. It must not receive Orrery or GitHub credentials.
- Pairing confirm stays on localhost.

Voice is the planned path for free-text Orrery questions. Push-to-talk should be an action in this map, using the existing `audioControl` sources (`glasses` or `phone`) after the pending mic comparison says which source is usable.

A custom pad that works with the phone locked is more useful than a HID keyboard for this product. The Even Hub Plugin cannot open arbitrary BLE GATT by itself. A phone companion, or a future host API, would sit beside the WebView and feed actions in.

## Open questions for iPhone

Casey uses an iPhone, not Android. Vallack's locked-phone demo is an Android companion. These need answers before that design is copied:

- Can a custom iOS app keep a BLE GATT connection to a macropad while the phone is locked, and deliver events with low latency?
- Does iOS treat a BLE HID keyboard differently from custom GATT when the phone is locked, the same way Android does in Vallack's report?
- Can that companion run beside the Even Realities app, or does iOS suspend one of them in the background?
- Does a connected macropad, AirPods, or both interfere with G2 microphone capture on this iPhone, the way Vallack saw on his phone?
- Can the companion reach the Orrery Vision bridge over Tailscale without putting tokens on the phone beyond the existing bridge session?
- Does the R1 ring already cover one-handed up / down / select well enough that a pad is only needed for macros and push-to-talk?
- When `eventSource` is missing on a real iPhone host, can the app still tell ring input from temple input?

Until those are measured, temple touchpads remain the supported input, and the mic test page remains the way to compare iPhone / AirPods capture with the G2 microphones.
