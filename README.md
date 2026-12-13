# BandPulse

An offline-first, real-time collaborative band metronome with setlists, count-ins and
automatic transitions. One device hosts; everyone else locks to the same bar over the
same **Wi-Fi or hotspot**. No internet, account or cloud is required for playback.

Song search and tempo data use [Deezer](https://www.deezer.com). Songs you add and
successful searches are cached on the device for instant repeat searches.

The Android host can keep the click running through the screen turning off or the app
being backgrounded: a foreground service drives a native AudioTrack click, with a
partial wake lock and a persistent notification.

Stack: **React + TypeScript + Vite**, installable as a PWA and wrapped as a native
**Capacitor** Android app with a mobile-first tab shell (Home / Setlists / Practice /
Settings) and
safe-area aware app bars. A tiny **Node WebSocket relay** provides the local room
transport and can also serve the built app over Wi-Fi or a hotspot.

---

## Quick start

```bash
npm install
npm run dev
```

Open <http://localhost:5173>:

1. **Host a room** → leave **Free play** or choose a setlist → **Open host stage** →
   **Start click**.
2. In the host stage, tap **Invite → Test connection** (or **Test this room** on the
   setup strip). A hidden client checks the relay, host handshake, clock and live state
   without needing a second phone.
3. Tap the back arrow on the host stage: the click keeps running and a docked
   mini-player appears on Home, Setlists and Settings until you press stop.
4. To hear a separate client, open the join link/QR in a second browser or phone. Don’t
   play the host and client through the same speaker — that doubles the click and can
   sound like a kick drum.

### Screens

| Host stage | Client mirror |
|---|---|
| ![Host stage](docs/screenshot-host.png) | ![Client view](docs/screenshot-client.png) |

| Home / room console | Setlist editor |
|---|---|
| ![Home](docs/screenshot-home.png) | ![Setlist editor](docs/screenshot-editor.png) |

| Mobile home | Mobile setlists | Mobile settings |
|---|---|---|
| ![Mobile home](docs/screenshot-mobile.png) | ![Mobile setlists](docs/screenshot-setlists-mobile.png) | ![Mobile settings](docs/screenshot-settings-mobile.png) |

| Now playing (host minimised) | App icon |
|---|---|
| ![Now playing](docs/screenshot-mini-player.png) | ![BandPulse icon](docs/icon.png) |

![Light theme](docs/screenshot-light.png)

### Real LAN / hotspot room

```bash
npm run build
npm run lan          # serves dist/ AND the WebSocket relay on port 8787
```

The terminal prints the LAN URLs (for example `http://192.168.1.20:8787`). On the host
device, open that URL, host a room, and let the band open the same URL on their phones.
Tap **Show QR** on the host stage and everyone can scan the join link instead of typing
the room code. All traffic stays inside the local network.

> A phone browser cannot listen on a TCP port by itself. For phone-only hosting the
> relay must run somewhere on the hotspot (this repo's `server/` via Node/Termux, or a
> future native Capacitor plugin). See [Known limits](#known-limits).

### Phone-only hosting (Android + Termux)

`npm run host` builds the app, starts the relay and prints a scannable QR for every LAN
address. That is enough to host from the phone itself under Termux — no laptop:

```bash
# In Termux (install it from F-Droid, not the Play Store build)
pkg update && pkg install -y nodejs-lts
# put this repo on the phone, then:
cd BandMetronome
bash scripts/termux-host.sh
```

1. Turn on the Android hotspot, or join the same Wi-Fi as the band.
2. Scan the printed QR with a bandmate's camera (or open the printed `http://<ip>:8787`).
3. On the host phone, open the same URL, host a room, then tap **Show QR** for the room
   link. Opening `localhost` also works: the app asks the relay for its LAN address and
   builds the QR from that.
4. Keep Termux in the foreground or take its wake lock (the script does this for you);
   disable battery optimization for Termux so Android does not suspend the relay.

If the phone has several interfaces, force the hotspot address with
`HOST_IP=192.168.43.1 npm run host`. iOS cannot run a listening relay this way — use a
laptop on the hotspot, or the Capacitor shell with a native plugin.

### Android app (embedded relay)

The `android/` project wraps the same web build and embeds the relay, so the phone hosts
with no Termux and no laptop. `LanRelayPlugin` starts NanoHTTPD + NanoWSD on port 8787,
serves the built app from `assets/public`, and speaks the same room protocol as
`server/index.mjs`.

Build requirements: JDK 21 available to Gradle (set `JAVA_HOME` to a JDK 21 if your
default JDK is newer — the native filesystem/share plugins request a 21 toolchain) and
the Android SDK with `compileSdk 37`. Android Studio is
the easiest path; from a terminal:

```bash
npm run cap:sync
cd android
./gradlew assembleDebug     # quick local build
./gradlew assembleRelease   # signed, minified build (Windows: gradlew.bat ...)
# APKs: android/app/build/outputs/apk/{debug,release}/
```

Or open the project in Android Studio with `npm run cap:open` and press Run.

The release build is signed by `android/bandpulse-release.jks` using
`android/keystore.properties` (both gitignored). **Back those two files up** — losing them
means you can never update an installed release build. Without `keystore.properties` the
release task still assembles, but leaves an unsigned APK. The ready-to-sideload artifact
is `BandPulse-1.5.0-release.apk` (versionCode 14).

Gradle needs a JDK 21 toolchain for the native filesystem/share plugins even when
`JAVA_HOME` points at a newer JDK. Point it at an existing 21 install instead of
downloading one:

```bash
./gradlew assembleRelease \
  -Porg.gradle.java.installations.paths="$HOME/.gradle/jdks/eclipse_adoptium-21-amd64-windows.2"
```

A release key differs from the debug key, so Android refuses to install one over the
other. Uninstall the old debug app first; that also clears its saved setlists, so export
them from Setlists beforehand.

On launch the app:

- defaults to **Wi-Fi / hotspot** with relay `ws://localhost:8787`;
- starts the embedded relay automatically (Home shows the phone's LAN URL);
- lets bandmates open that URL or scan the room QR — the host can be on a normal router
  Wi-Fi network, a phone hotspot is not required;
- can scan QR codes with the live camera, because the Capacitor WebView origin is
  `http://localhost`, a secure context. `CAMERA` permission is declared in the manifest;
- starts the background click service when the host starts playing. The click keeps
  running with the screen off; stop it from the host stage or the notification.

`npm run test:native` compiles `LanRelayServer` and `DiscoveryService` with `javac` and
runs the real relay plus UDP discovery protocol against `dist/` on the JVM — no Android
SDK needed. The Gradle build is the only
step that requires the SDK.

Known limit: the relay runs inside the app process, so the host app must stay in the
foreground until a foreground service is added. iOS needs its own Capacitor project and
native relay plugin.

### Deploying to Vercel (and what offline means)

The static app deploys to Vercel cleanly — `vercel.json` is included, and
`npm run build` also generates a build-specific service worker that precaches every
hashed asset and font.

```bash
vercel --prod
# or import the repo: framework Vite, build `npm run build`, output `dist`
```

What works from a Vercel URL:

- After the **first online visit**, the app shell is precached. It then reloads and runs
  with no internet, including installed-PWA mode.
- Setlist editing, count-ins, click audio, theme and tone settings work offline.
- Host + client over **BroadcastChannel** works offline between tabs on the same device.

What does **not** work from a Vercel URL:

- Vercel cannot host the room relay: serverless functions do not keep long-lived
  WebSocket connections.
- A Vercel page is HTTPS, so browsers block a plain `ws://` socket to a LAN relay
  (mixed content). The app now warns about this in the connection form.

Practical paths:

1. **Band night (recommended):** run `npm run lan` on a laptop/hotspot host and open the
   printed `http://<host-ip>:8787` URL on every device. The relay serves the app and the
   socket from the same LAN origin, so everything is fully offline. Vercel is optional.
2. **Vercel page + LAN sync:** put the relay behind TLS with a certificate the devices
   trust (Caddy with an internal CA or `mkcert`), then enter the `wss://` address in the
   app. This is advanced but avoids mixed content.
3. **Future:** a WebRTC data-channel transport would allow Vercel-origin peer sync with
   no relay, using QR/manual signaling on the LAN. Not implemented in this slice.

A PWA installed from Vercel is still useful offline for single-device click/setlists and
same-device client mirroring; use the LAN URL when multiple phones must stay in sync.

---

## What is implemented

### Real-time host → client sync

- **Host-authoritative state.** BPM, time signature, subdivision, play/stop, count-in,
  active song, setlist position, rest/auto-advance are all in one immutable
  `RoomSnapshot`, revisioned and broadcast from the host.
- **Live edits without phase jumps.** Changing BPM, meter or subdivision re-anchors the
  grid on the next whole beat. The host computes the anchor timestamp once; every device
  derives its own click schedule from it.
- **Clock offset estimation.** Clients send NTP-style `ping`/`pong` samples, keep the
  lowest-RTT sample and median-filter near-best offsets. The client maps host time to
  its own `performance.now()` timeline.
- **Scheduled audio lookahead.** A 25 ms JS wake-up loop only tops up a 300 ms Web Audio
  queue. Click times are scheduled on the `AudioContext` clock, so timer jitter never
  becomes rhythmic drift. Accents/downbeats are synthesized locally, fully offline.
- **Auto-reconnect.** WebSocket transport reconnects with capped exponential backoff.
  Clients re-handshake, reset the clock, and resume from the latest host snapshot;
  stale state is muted instead of clicking out of phase.
- **Phone host launcher.** `npm run host` builds if needed, serves `dist/` and the relay
  from one process, discovers LAN addresses, and prints a terminal QR for each one;
  `scripts/termux-host.sh` adds the Termux wake lock and dependency install.
- **Embedded Android host.** The Capacitor app's `LanRelayPlugin` starts the same relay
  in-process, serves the app from `assets/public`, defaults to LAN hosting, and reports
  the phone's LAN address to the UI.
- **Mobile-first setup.** Relay-served pages and the Android app default to LAN hosting,
  show a compact connection card (ready / unreachable / embedded), put the host CTA
  before the room code, and offer a scan-first join screen. With no bandmates connected,
  the host stage shows **Invite** and **Test this room**.
- **In-app self-test.** `RelayTest` opens a hidden client against the live room and
  checks the relay (including the phone's LAN address), WebSocket/handshake, host
  welcome, clock round trip and live snapshot — no second phone needed.
- **Background click (Android host).** `MetronomePlaybackService` is a `mediaPlayback`
  foreground service with a partial wake lock. It renders the count-in and current bar
  into one static `AudioTrack` buffer and loops it on the audio hardware, so the click
  continues with the screen off and cannot underrun. The Android host uses this engine
  instead of Web Audio; browsers keep the Web Audio scheduler.
- **Mobile app shell.** Home, Setlists, Practice and Settings live behind a safe-area-aware bottom
  tab bar; the marketing hero and desktop chrome are removed on phones. Tab state is kept
  mounted, so visiting Settings or Setlists and returning does not reset the host form.
  The host stage, client stage and editor keep their own app bars with status-bar/cutout
  insets supplied by the Android shell (or `env(safe-area-inset-*)` on iOS/PWA).
- **Native-feeling controls.** All pickers are anchored dropdown menus (not the OS
  `<select>` popup), and dark/light is chosen from Settings instead of a sun/moon button.
- **Spotify-inspired console UI.** Charcoal surfaces (`#121212` / `#181818` / `#1f1f1f`), one
  green accent (`#1ed760`) reserved for live state, the active beat, selected controls and
  focus, pill buttons, circular icon controls and soft depth shadows instead of gradients,
  glows or heavy borders. Sentence-case titles, uppercase 9–10px micro-labels, tabular tempo
  numbers and the system UI font. Green is the default accent with five alternates (Amber,
  Sky, Violet, Rose, Cyan), each with a matched light/dark value. The rules live in
  [`DESIGN.md`](DESIGN.md); `design-system/bandmetronome/` mirrors the tokens.
- **Persistent host mini-player.** Leaving the host stage no longer stops the click.
  The host session stays mounted behind a Spotify-style dock at the bottom with the
  current song, BPM, room and a stop control. Going Home, Setlists or Settings keeps the
  click and setlist automation running until the stop button is pressed.
- **Tab and editor polish.** Switching tabs scrolls back to the top; the Setlists actions
  sit in their own toolbar card instead of touching the header; redundant page labels,
  status copy and the Home footer were removed. The mobile Home console is centred
  between the app bar and bottom navigation.
- **Spacing and alignment pass.** Mobile page titles share one type scale and header
  height; inputs, dropdowns and buttons share a 44–48 px control height; card padding,
  section-heading icons and list gaps follow one rhythm. The song editor keeps reorder
  and delete controls on the title row, `Add song` no longer wraps, and the client footer
  splits transport and room actions across two balanced rows. A 390×844 layout audit found
  no touch targets under 44 px on Home or Settings.
- **Fast, stable LAN pairing.** Android hosts answer a UDP request on port 8788 with
  their relay address; the Join tab normally finds the room in well under a second, with
  the old TCP /24 scan kept as a fallback for networks that filter broadcast. Rooms use a
  stable per-band code — **New code** rotates it — and a typed code alone is enough: the
  client resolves the host, fills the relay and joins. A discovered room card joins in one
  tap. The host address is only a fallback under **Change**, and `ws://localhost:8787` is
  labelled as this device’s own relay. The host relay starts only when the host stage
  opens, so a client or parallel app instance cannot steal port 8787. QR/browser links
  remain the plan B.
- **Faster entry.** A new client starts its ping burst immediately on welcome (the first
  pong is enough to lock), and the WebSocket handshake runs while the audio context is
  still starting, so the stage appears before audio is ready and clicks start as soon as
  both are.
- **Per-device sync calibration.** The client stage has a **Sync offset** control with a
  typed millisecond field, ±10 ms nudges and a slider (− earlier, + later). It shifts only
  this device’s scheduled clicks and is saved locally. **Auto calibrate** records the
  host-only click, then blends in this device’s click on the same microphone timeline and
  measures the difference against the host’s beat grid; the microphone input latency
  cancels out. Best on the same phone/speakers or devices side by side. Bluetooth and
  headphones can invalidate the acoustic measurement — type the offset instead.
- **Click resilience.** The Web Audio lookahead is 300 ms with a late-tick grace window,
  so a briefly busy main thread plays a late tick instead of dropping it. The audio
  context resumes on focus/visibility/first tap, and clients re-seat after a material
  clock correction. The Android host now renders a count-in + one bar into a **static
  AudioTrack loop** instead of streaming buffers, so a busy main thread cannot underrun
  the audio device.
- **Branded launcher/PWA icon.** A flat metronome mark (off-white body, accent pendulum)
  is used for the Android adaptive icon, splash screens and the PWA manifest.
- **Live-edit timing fix.** When BPM, meter or subdivision changes, the old Web Audio
  lookahead queue is cleared before the grid is re-anchored. Previously the previous
  beat could overlap the new one, which sounded like an extra downbeat or a slightly
  different click tone. The Android background engine also restarts at the new anchor.
- **Latency work.** Clicks are mapped through `AudioContext.getOutputTimestamp()` so the
  device output latency is compensated, the client clock pings every second and bursts
  again when the app becomes visible. The native background engine starts at the next
  logical tick (including the downbeat grace window) instead of restarting the phase.
  The client **Sync offset** trims the remaining device-to-host difference; on a LAN the
  network is usually under a few milliseconds, so audio output latency is the term you
  actually hear. Calibrate once per device with the slider, not per song.

### Setlist and transition state machine

- Ordered songs, each with BPM, meter, subdivision (`1/2/3/4` clicks per beat), count-in
  bars, fixed length in bars (or open-ended), artist and stage note.
- Transitions: **hold for cue** or **auto advance**, configurable **silent gap**, and
  optional **count-in on advance**.
- Automatic count-in and gap countdown on every device.
- Live overrides: next / previous / jump to song, **+4 bars** extend, immediate “start
  next now” during a rest, hold-for-cue override.
- Setlist library persisted in `localStorage`; import/export a setlist as JSON for
  sharing (works with no network). Export all writes a versioned bundle; import shows a
  preview, validates the file, regenerates IDs, renames duplicates, and on Android uses
  the native share/save sheet.
- Optional online song search in the editor, host stage and Practice tab: check your
  saved song library first, then Deezer. Results appear live as you type, show BPM where
  available, and songs you add are cached locally so repeat searches never call the
  network. Offline editing, import/export and LAN sync are unchanged, and the dialog can
  always fall back to adding the typed title manually.
- Local song library: every song in a saved setlist and every result you add is cached in
  `localStorage` (500 songs). Searching a cached song shows it immediately with its saved
  BPM/meter and makes no network request. Search results and Deezer BPM lookups are also
  cached with a TTL; failed lookups expose a retry instead of pretending the tempo is
  missing.

### Practice mode and host-stage search

- **Practice tab**: a local-only click with free play or any saved setlist, BPM nudges,
  tap tempo, count-in, meter, subdivision, click tone and volume. It never joins a room
  and works offline.
- **Find a song**: search Deezer live as you type and load a result's BPM/meter into the
  practice click or the live host stage. In free play the title updates too; in a setlist
  the tempo/meter are live overrides and the saved setlist is unchanged.
- **Save the host’s set**: a client can save the host’s full setlist to local storage from
  the client footer, then tap **Practice set** to practise it immediately on that device.
  Saved sets also appear in the Practice tab selector.
- Search results are cached locally, so the second search for a song you have already
  added returns instantly without a Deezer request.

### Live stage UI

- High-contrast dark stage display with huge tabular BPM, song/position, bar countdown,
  beat grid and subdivision pips.
- Host stage mode hides the editing chrome; keyboard shortcuts: `Space` start/stop,
  `←`/`→` songs, `T` tap tempo.
- Host controls: ±1/±5 BPM, tap tempo, direct BPM entry, meter presets, subdivision,
  count-in, gap, transition mode, volume, connected-bandmate list, copy join link.
- Offline QR pairing: the host stage renders a QR of the join link; the join screen
  scans it with the live camera where HTTPS allows, or decodes a photo of the code on a
  plain hotspot URL. The QR carries the room code, transport and relay address.
- Client view: read-only BPM/song/beat mirror, clock-lock and RTT indicators, explicit
  audio-enable button.
- Dark/light theme toggle (persisted, no flash on reload).
- Five offline-synthesized click tones per device: Mechanical, Classic, Beep, Woodblock,
  Tick. Mechanical is the sharp analog-metronome tick most players expect.
- PWA install + build-versioned service-worker precache for offline reloads.

---

## Architecture

```
src/
  core/
    types.ts              Domain model + clamping
    timing.ts             Beat/tick maths, anchors, bar counts
    audio/
      click-player.ts     Offline sine/noise click synthesis (Web Audio)
      metronome-engine.ts Lookahead scheduler driven by RoomSnapshot
    host/engine.ts        Authoritative transport + setlist state machine
    session/
      host-session.ts     Engine ↔ transport, presence, ping/pong
      client-session.ts   Clock sync, read-only snapshots, reconnect
    sync/
      clock.ts            NTP-style offset estimator
      protocol.ts         Wire messages + transport interface
    storage.ts            Setlist/settings persistence + import/export
  transport/
    broadcast-transport.ts  Same-device tabs (zero setup demo/tests)
    websocket-transport.ts  LAN relay client with reconnect
  ui/                    Home, HostStage, ClientStage, PracticeScreen,
                         SetlistEditor, SongSearchDialog, StageControls,
                         BottomNav, SettingsScreen, RelayTest
  native/
    lan-relay.ts         Capacitor bridge + status for the embedded relay
    background-metronome.ts  Bridge to the Android playback service
android/app/src/main/java/com/bandpulse/app/
  MainActivity.java      Registers plugins; pushes safe-area insets into CSS
  LanRelayPlugin.java    Starts/stops the embedded server, reports LAN addresses
  BackgroundMetronomePlugin.java  Starts/updates/stops background playback
  PermissionsPlugin.java  Requests the Android notification permission
  relay/LanRelayServer.java  In-process static server + WebSocket room relay
  relay/AndroidAssetSource.java  Serves assets/public from the APK
  playback/MetronomePlaybackService.java  Foreground AudioTrack click engine
server/index.mjs         HTTP static server + star WebSocket relay
scripts/host.mjs         LAN/phone launcher with QR codes for each LAN URL
scripts/termux-host.sh   Phone-only host for Android/Termux
scripts/native-relay-smoke.mjs  JVM test for the embedded relay
tests/                   Pure timing, state machine, scheduler, clock, E2E sync
```

Data flow:

```
Host UI ──commands──► HostEngine ──snapshot──► HostSession ──WireMessage──► LAN relay
                                                   │                         │
                                         MetronomeEngine                   clients
                                                   │                         │
                                              ClickPlayer        ClientSession ──► MetronomeEngine
                                                                       │
                                                                  ClockSync (ping/pong)
```

The relay is deliberately dumb: it routes messages and reports disconnects. Musical
authority never lives on the server, so a relay restart cannot rewrite the grid.

### Timing model in one paragraph

The host stores an anchor `{ hostTime, tick }`. Tick length is
`60000 / bpm × (4 / denominator) / subdivision`. A client schedules ticks with
`hostTime + (tick − anchor.tick) × tickLength` after converting the host timestamp to
its own audio clock (`performance.now() + offset`, then `AudioContext.currentTime`).
BPM edits choose the next whole beat, so the new anchor is continuous with the old grid.
Count-in ticks are negative tick indices before tick 0 (the downbeat).

---

## Stack and transport trade-offs

**Why web + React + TypeScript.** The entire timing/setlist/sync core is framework-free
TypeScript and runs identically on host and client. It is testable in Node and ships to
any phone browser/PWA with no build toolchain on the band's devices. This environment had
no Flutter or Android SDK, and the browser path is the one that could be executed and
verified end-to-end here. Capacitor can wrap the same bundle later.

**Hotspot / LAN WebSockets vs Bluetooth.**

| | LAN WebSocket (chosen) | Bluetooth |
|---|---|---|
| Topology | One local relay, many clients, ~1–10 ms RTT | Point-to-point / small piconet, 7.5–30 ms connection intervals |
| Range | Full Wi-Fi/hotspot range | ~10 m, body-blocking |
| Platform | Any modern browser | Web Bluetooth is unavailable on iOS Safari; native plugins required |
| Failure mode | Relay must run on some device | Pairing/OS permission friction, GATT throughput |
| Band size | Effectively unlimited | 7 active peripherals typical |

LAN is the recommended default. Bluetooth is feasible as a native fallback for a
two-device click link but adds platform-specific pairing and latency variance; it is not
implemented here. Sub-10 ms LAN RTT is well below a 16th note at 300 BPM (50 ms), and
the lookahead scheduler absorbs UI/network jitter.

**Latency budget.** Web Audio `latencyHint: 'interactive'` typically adds 10–30 ms output
latency on phones. The scheduler now maps host time through
`AudioContext.getOutputTimestamp()` (or subtracts `baseLatency + outputLatency`) so the
click is scheduled for when it is heard, not when it is rendered. That latency is constant
on each device and does not accumulate. Clock offset error is roughly half the minimum
observed RTT (often < 2 ms on a Wi-Fi/hotspot), far smaller than a subdivision. Bluetooth
audio would be unusable for a shared click due to codec latency; Bluetooth transport
(state only) is a different matter.

**Online mode.** Playback never touches the network. Setlists/accounts can be layered
on later as an optional adapter around `SetlistStore` with a queue-and-merge policy:
compile/load from local storage first, sync in the background only when the host is
online and idle. No cloud code is required by the current vertical slice; import/export
covers offline sharing today. A cloud sync adapter must never block `HostEngine`.

---

## Verification

```bash
npm test              # 57 unit + integration tests
npm run typecheck
npm run build
npm run test:relay    # spawns the real relay; checks handshake/routing/disconnect
npm run test:ui       # Edge/Chrome E2E for host/client + theme + tone
npm run test:offline  # browser offline-mode PWA + same-device sync test
npm run test:native   # JVM test of the embedded Android relay (needs javac)
npm run host          # build if needed, serve + relay, print LAN QR codes
```

- `tests/timing.test.ts` — BPM/meter/subdivision maths, negative count-in ticks,
  anchors, bar counts.
- `tests/host-engine.test.ts` — count-in → playing, BPM/subdivision re-anchoring,
  hold/auto transitions, gaps, count-in on advance, manual next, extend, clamp.
- `tests/clock.test.ts` — zero/symmetric delay, low-RTT preference, median filtering.
- `tests/metronome-engine.test.ts` — Web Audio schedule spacing, accent/sub clicks,
  deduplication, re-anchor, count-in, stop silencing.
- `tests/setlists.test.ts` — JSON import/export round-trip and malformed-file handling.
- `tests/relay.test.ts` — ws:// acceptance, HTTPS mixed-content rejection, wss://
  acceptance.
- `tests/qr.test.ts` — join-link generation (including localhost → relay host swap) and
  QR payload parsing (links, bare codes, ws/wss derivation).
- `tests/sync-integration.test.ts` — real `HostSession` + `ClientSession` over
  BroadcastChannel; verifies welcome, clock lock, BPM, meter, subdivision, song skip
  and stop propagation.
- `scripts/smoke-relay.mjs` — starts `server/index.mjs`, joins a host and client over
  real WebSockets, checks hello/welcome, ping/pong, broadcast state and bye.
- `scripts/ui-smoke.mjs` (optional, needs Edge/Chrome) — opens the built app, hosts a
  room, starts the click, joins a second browser tab as a client, asserts
  “clock locked” and that a live 128 → 133 BPM edit reaches the client. It also switches
  light/dark theme and changes the click tone. Set `TRANSPORT=lan` (plus `APP_URL` /
  `RELAY`) to exercise the real relay instead of the same-device channel.
- `scripts/offline-smoke.mjs` — loads the app once, forces the browser fully offline,
  reloads from the service worker, hosts a room and checks that a second offline tab can
  join and follow a live BPM edit.

Last verified in this repo: typecheck clean, 80/80 tests, production build OK, relay
smoke PASS, browser E2E PASS on **both** the same-device channel and the real LAN relay
(host 128 BPM → client 128 → host +5 → client 133, client badge = 1, LAN RTT ≈ 1 ms),
light theme rendered, tone switched, QR modal rendered a scannable 480 px code, the join
scanner overlay opened with camera/photo fallback, the Join tab auto-queried the relay and
prefilled the open room, the in-app self-test passed on both
the same-device channel and a real LAN relay (relay + LAN address + host welcome + pong
+ live snapshot), `npm run host` started the relay and printed a terminal QR for each
LAN address, `npm run test:native` served `dist/`, passed the full host/client handshake
and answered the new UDP discovery request on the JVM, mobile 390×844 Home/Settings/Setlists screens rendered with the
bottom tab shell, safe-area app bars, flat surfaces and the accent chooser, accents
switched immediately without a theme toggle, the Mechanical tone appeared in the picker,
the v1.4.2 version footer rendered, the setlist editor's online song search returned
catalog results with BPM, marked songs already in the set, and fell back to manual add
when offline, repeat searches for songs already added returned from the local library
with zero catalog requests, live search produced results while typing without a second
tap in the editor, host stage and Practice tab, the host search loaded a 117 BPM song,
a client saved the host's setlist and opened Practice with that set loaded, Practice
fit 390×844 and 375×667 without page scrolling, the setlist delete/import confirmations
used the in-app modal, export produced a notice,
import preview/confirm added the set and regenerated IDs, the host stage fit one screen
at 1440×900, 390×844 and 375×667 with the inline tempo/meter/subdivision/output deck and
no side panel, the compact setlist editor rendered the merged settings card and five-field
song cards, the mobile-first stage rendered as one centred column with a draggable
circular BPM dial, a whole-ring pulse on every beat, oversized tempo numerals, full-width
beat bars and a two-column control deck, the host setlist opened as a bottom sheet, the
app-style Home and library rendered on desktop and phone, the app frame kept its header
and bottom dock fixed while only the content scrolled on Home, Setlists, Settings and
Practice, Settings used the same cards, labels and tab bar as the rest of the app, the host persisted its room code across a reload, the
client stage showed the typed/slider Sync offset and
Auto calibrate controls, the synthetic click-calibration tests recovered late/early/aligned
offsets and ignored subdivision pips,
the host minimised into the docked mini-player and stopped
from it, tab changes reset scroll, the Setlists mobile toolbar no longer touches the
header, Free play is the default host program, the Android host compiled with the static
one-bar AudioTrack loop, a 390×844 layout audit confirmed aligned section headings and no
touch targets under 44 px on Home/Settings, the generated launcher/PWA icon was inspected,
and a signed release APK (versionCode 13, R8-minified) built successfully against
compileSdk 37 with `LanRelayPlugin` (including the parallel LAN discovery scan),
`LanRelayServer`,
`BackgroundMetronomePlugin` and `MetronomePlaybackService` in the dex, including the
`mediaPlayback` foreground-service type, `WAKE_LOCK`, `FOREGROUND_SERVICE` and
`POST_NOTIFICATIONS` permissions. A full offline reload + host/client sync also PASSes
with the network disabled at the browser level. The APK was build-verified and statically
inspected; it has not been run on a physical phone in this environment, so R8-minified
plugin loading, the native join-address defaults, the camera permission and screen-off
click timing still need an on-device check. The scheduler offset and the acoustic onset
detector/measurement are unit-tested; the microphone capture and permission prompt still
need a real-phone check.

**1.5.0 (design release).** The merged `DESIGN.md` rules were applied to the live UI and
checked in the browser at 390×844 and 1440×900 in both themes: Home (host/join panes),
Setlists, Settings, Practice, host stage idle/playing, stage mode and the accent chooser.
`tsc -b`, the 80-test vitest suite and the Vite build all pass, and a signed release APK
(`versionCode 14`, same certificate as 1.4.2, so it installs as an update) was assembled
with `assembleRelease` after `cap:sync`. The release build needs the JDK 21 toolchain
described above. Screenshots in the table near the top of this file predate the palette
change and have not been refreshed.

---

## Known limits

- **Phone-only hosting:** a browser tab cannot open a listening socket. Android can host
  today either with the Capacitor app (embedded relay, one-tap) or with Termux
  (`bash scripts/termux-host.sh`). The relay still runs in the app process; while a click
  is playing, the foreground playback service keeps that process alive, but if you are
  idle on the home screen Android may still reclaim it. iOS still needs its own Capacitor
  project and native plugin; the transport interface is isolated so the timing and
  setlist core stays unchanged.
- **Same Wi-Fi:** any normal router Wi-Fi works; turn on the hotspot only when there is no
  shared network. Discovery uses a UDP request/reply plus a TCP /24 fallback. Guest
  networks and routers with AP/client isolation can block both broadcast and peer-to-peer
  traffic — use the host phone's hotspot, disable isolation, or fall back to the QR/manual
  address under **Change**.
- **Vercel cannot host the relay**, and an HTTPS Vercel page cannot open a plain `ws://`
  LAN socket. For offline multi-device rooms, use the relay-served LAN URL (the app now
  warns instead of silently failing); a trusted `wss://` relay is the alternative.
- **Background playback:** the Android **host** uses a foreground AudioTrack service, so
  the current tempo keeps clicking with the screen off. Setlist auto-advance is driven by
  the host engine, so leave the app open if the set must advance automatically; the
  background service keeps the current song's tempo until the app returns. Android
  **clients** still use Web Audio and should keep the app visible; client-side background
  playback is not implemented. Browsers also throttle background tabs.
- **Notification permission:** the Android shell requests notification permission at
  launch through the `Permissions` plugin so the playback notification can appear. If it
  is denied, the foreground service can still run but Android may hide the ongoing
  notification. Camera and microphone permissions are requested by the WebView when the
  QR scanner or **Auto calibrate** opens. If the microphone is denied, type the offset.
- **Auto calibration acoustics:** the microphone must hear the host and this device on
  speakers (not headphones), at similar volumes. Keep the devices close; on separate
  devices the air path biases the measurement. Bluetooth output adds 100–300 ms and can
  fall outside what the acoustic measurement can resolve.
- **Doubled click / kick-like sound:** if the host and a client play through the same
  speaker, their slightly different output latencies phase-cancel into a low thump. The
  app now stops the host when joining a client room on the same device and no longer
  exposes the test-client shortcut on Android. Subdivision pips are deliberately quieter
  and higher than the beat; use Subdivision 1/4 for a plain quarter-note click.
- **Background browser audio:** the Android host's foreground service is the reliable
  screen-off path. A PWA/browser tab or an Android *client* still relies on Web Audio and
  can be throttled when hidden; keep it visible or use headphones with the host.
- **Auto-advance gaps are silent by design.** A setlist with *Auto advance* and a gap
  stops the click between songs, then count-ins/restarts. Choose **Hold for cue** (or set
  the gap to 0) if you want an unbroken click. The Home form now defaults to **Free
  play** so a fresh host is continuous.
- **Clock sync quality** is shown as RTT on the client. Very congested Wi-Fi or a host
  under heavy CPU load can increase jitter; the lookahead queue still prevents
  cumulative drift but may reduce sync precision.
- **Bluetooth** and **cloud accounts** are designed-for but not implemented.
- iOS Safari may require a tap to start audio (the explicit Enable audio button), and
  PWA background behavior differs from Android.
- Live QR camera scanning needs a secure context (HTTPS or the Capacitor shell); on a
  plain `http://` hotspot URL use the photo option or the phone’s own camera app. The QR
  itself always encodes the full join link, so a native camera scan works offline.
- Live host edits to transition/meter are intentionally not written back to the saved
  setlist; edit the setlist in the library to persist changes.
