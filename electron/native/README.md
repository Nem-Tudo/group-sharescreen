# Native helpers

Three small Win32 executables, built the same way and for the same reasons (see
"Why it is an executable" in the header of `src/audiocap.cpp`):

- **golive-audiocap** — system audio without GoLive in it. Most of this file.
- **golive-videocap** — the screen captured and encoded on the GPU; see
  [its section](#golive-videocap).
- **golive-input** — the mouse and keyboard for "Controle remoto"; see
  [the section at the end](#golive-input).

# golive-audiocap

A ~15 KB Win32 executable that captures the system audio mix **with GoLive
left out of it**, and writes it to stdout as raw PCM.

## Why it exists

Share your screen "with system audio" and the capture includes everything the
machine is playing — which includes GoLive: every other participant's voice,
and the audio of any share you are watching. All of it goes straight back out
to the room, so everyone hears themselves a beat late.

Windows can capture the mix minus one process tree
([`AUDIOCLIENT_ACTIVATION_PARAMS`][params] with
`PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE`), which is exactly the
shape of this problem. Nothing in Chromium or Electron exposes it: Electron's
`audio: "loopback"` captures the endpoint mix with no exclusion, and there is
no process-loopback device id to ask for instead. Hence this.

The excluded target is Electron's **main** process id, and "process tree"
covers its children. That matters more than it looks: Chromium does not render
audio in the renderer, it renders it in the audio service — a child utility
process — so excluding the renderer alone would exclude nothing at all.

## Leaving more than one app out

The picker lets a person tick applications whose sound should stay out of the
share — a voice call happening next to the shared screen is the usual reason.
Windows cannot be asked for that directly: `AUDIOCLIENT_ACTIVATION_PARAMS`
carries exactly **one** `TargetProcessId`, so "everything except GoLive *and*
Discord" is not a request this API has a shape for.

So it is assembled from the other side. `--list-sessions` reports which
processes currently hold an audio stream, the shell drops the muted ones, and
what is left gets one `--include-pid` capture each, mixed back together in
`electron/systemAudio.ts`. A scan every few seconds catches applications that
start playing mid-share.

The list the picker *shows* comes from `--list-windows` instead: a person
mutes a program they have open, not an audio stream they cannot see. The two
listings meet at the executable name.

That path costs a helper process per audible application and cannot react to a
new one instantly, which is why it is not the default: with nothing muted — or
nothing muted that is actually running — the single `--exclude-pid` capture
above is still what runs, unchanged.

## What that trades away

Everything GoLive plays is excluded, not just the participants: the join and
leave chimes, an embedded YouTube/Twitch tile. Nothing distinguishes them at
the process level.

That is the right outcome anyway. Every one of those is already playing
locally for everyone in the room, so putting them in the stream would double
them rather than add them.

## Which Windows this works on

Decided at runtime, not from a build number — and that is worth explaining,
because the obvious check is wrong.

Microsoft documents process loopback as requiring **build 20348**. That number
reads as "Windows 11 only", since consumer Windows 10 stops at 19045 (22H2).
But 20348 is *Server 2022*, and the sample is reported working on Windows 10
22H2 all the same: what actually fails there is `GetMixFormat()` and
`IsFormatSupported()`, which return `E_NOTIMPL`
([Windows-classic-samples#343][issue343]).

This tool calls neither. Process loopback is not tied to an audio endpoint, so
it *states* its format rather than negotiating one — which means the one
documented Windows 10 failure is not on its path.

So support is answered by trying it: the helper prints `READY` on stderr once
the capture is actually running, and exits `3` when activation is refused.
`electron/systemAudio.ts` waits for one or the other before the share commits
to this path. A version gate would only have been a guess at that answer, and
guessing high disables the feature on machines that run it perfectly well.

## You almost certainly do not need to build this

`bin/golive-audiocap.exe` is **committed to the repository**, built by
[`.github/workflows/build-audiocap.yml`][wf] whenever `audiocap.cpp` changes.
A clone has a current binary already, so `npm run electron:dev` and
`electron-builder` work with no compiler installed — on Windows, macOS or
Linux. Users installing the app never compile anything either; the .exe ships
inside the installer via `extraResources`.

`bin/golive-audiocap.exe.sha256` holds the hash of the `audiocap.cpp` the
binary was built from. `build.mjs` checks it on every build, which is what
makes a committed binary trustworthy: a stale one is reported rather than
silently used, and anyone can tell whether the .exe matches the .cpp beside
it. It is a content hash and not a timestamp because git does not preserve
mtimes — in a fresh clone every file is stamped at checkout time, so
comparing dates would decide "is this stale" by coin flip.

So the only reason to build locally is to change `audiocap.cpp` itself. Edit
it, push, and CI recompiles and commits the result; the warning you get
meanwhile tells you the binary predates your edit.

## Your editor will show this file as full of errors

Expected, on any machine without a Windows SDK — which is most of them, and
all of the macOS and Linux ones. IntelliSense cannot find `audioclient.h` or
`audioclientactivationparams.h`, so every COM type in the file is unknown and
the errors cascade into the hundreds. A C/C++ extension configured for MinGW
or clang adds to it: `__uuidof`, `STDMETHODIMP` and `__declspec(uuid)` are
MSVC extensions this file uses deliberately.

None of that says anything about whether it compiles. The build runs `cl.exe`
against the real SDK in CI, and that is the only opinion that counts. There is
no editor configuration that fixes this without installing the SDK — the
headers genuinely are not on the machine — so the choice is to install it (see
below, it is the same install that lets you build locally) or to ignore the
squiggles.

## Building it anyway

```bash
npm run electron:native                     # part of electron:build too
node electron/native/build.mjs --force      # rebuild even if the hash matches
node electron/native/build.mjs --required   # exit 1 instead of warning (CI)
```

Needs the **"Desktop development with C++"** workload from Visual Studio (the
free Build Tools are enough), which supplies `cl.exe` and the Windows SDK.
`build.mjs` finds it with `vswhere` and shells out to `VsDevCmd.bat`.

Without that toolchain the build **warns and carries on**, using the committed
binary. `--required` turns the warning into a failure, and is what the release
workflow uses — that one also passes `--force`, so what ships to users is
compiled from the tagged source rather than taken on trust from git.

There is no node-gyp here and no Node addon. That is deliberate: an addon is
bound to an Electron ABI, so every Electron bump would need a rebuild and a
matching prebuild per architecture, and a mismatch is a hard crash at load
time — in an app that auto-updates its own shell. A plain executable has no
ABI to match. It also isolates a real-time audio thread, and a crash, away
from the process running the call. See the header comment in
`src/audiocap.cpp`.

## Interface

```
golive-audiocap.exe --exclude-pid <pid>    everything except that process tree
golive-audiocap.exe --include-pid <pid>    only that process tree

  stdout   raw PCM, 48 kHz, stereo, interleaved little-endian signed 16-bit
  stderr   "READY" once capturing; otherwise diagnostics (an activation HRESULT)
  stdin    closing it is the shutdown signal
  exit 3   process loopback unavailable or refused — caller should fall back

golive-audiocap.exe --list-sessions        processes holding an audio stream
golive-audiocap.exe --list-windows         applications a person has open

  stdout   "<pid>\t<display name>\t<full path to the exe>", one per line, UTF-8
  exit 3   --list-sessions only: no default output device to enumerate

  The name comes from the executable's FileDescription version resource
  ("Discord"), falling back to its file name.

  --list-sessions is what the *capture* acts on: a stream is the only thing
  there is to leave out of a mix, and a process without one cannot make a
  sound. An application holds its session for as long as it keeps an audio
  client open, not only while something is playing, so this is not a list that
  flickers. The system-sounds session, which has no process behind it, is left
  out.

  --list-windows is what the *picker shows*: visible, titled, unowned,
  non-cloaked top-level windows — the alt-tab list — reduced to one row per
  process. Somebody mutes "Discord", a program they have open, and has no idea
  which processes are holding audio streams. The two listings meet at the
  executable name, which is what the mute list is written in.

golive-audiocap.exe --window-screen <hwnd> one window, for the share picker

  stdout   "WINDOW\t<pid>\t<above>\t<fills>\t<left>\t<top>\t<right>\t<bottom>\t<name>"
           above = 1 when the program runs above this one (elevated); fills =
           1 when its frame covers its whole monitor; the rectangle is that
           monitor in physical pixels
  exit 3   the window is gone

  Used by electron/elevatedWindow.ts: a window of an elevated program cannot
  be captured, and in full screen its monitor is offered instead.

No mode is the default; without one of them the tool exits 2.
```

The format is fixed rather than negotiated because process loopback is not
tied to an audio endpoint: the capture asks the audio engine for a format and
gets it, instead of accepting whatever a device's mix format happens to be.
It is declared once in `electron/channels.ts` as `SYSTEM_AUDIO_FORMAT` and
mirrored here and in `public/worklets/system-audio.js`.

## Windows Defender quarantines it

Some users have had the helper blocked or quarantined by Windows Defender.
The detections are the machine-learning ones (names ending in `!ml`, such as
`Wacatac.B!ml`). They fire on how a binary looks, not on anything it was
caught doing. This one looks bad on every axis:

- it is unsigned;
- almost nobody has it;
- it runs hidden;
- it lists processes and windows;
- it records the system's audio;
- every CI rebuild used to give it a new hash, which reset whatever
  reputation the last one had built up. The helpers are now built with
  `/Brepro` (see `build.mjs`), so the hash only changes when the code or the
  runner's MSVC does.

What is done about it, from most to least effective:

1. **Sign it.** This is the fix; everything else only reduces the chance of a
   detection. An Authenticode signature ties the binary to a publisher, and
   Defender and SmartScreen build reputation per publisher rather than per
   hash, so a rebuild no longer starts from zero. Sign the app and the
   installer at the same time. electron-builder already signs when
   `CSC_LINK`/`CSC_KEY_PASSWORD` are set (see `electron-builder.yml`), but
   check that `resources/golive-audiocap.exe` comes out signed too, not only
   `GoLive.exe`. Options:
   - [SignPath Foundation](https://signpath.org/): free for open-source
     projects, signs from GitHub Actions;
   - Azure Artifact Signing (formerly Trusted Signing): a few dollars a month;
   - an ordinary OV code-signing certificate.
2. **Report the false positive to Microsoft** at
   <https://www.microsoft.com/en-us/wdsi/filesubmission>, choosing "Software
   developer" and "Incorrectly detected". Microsoft usually clears it within
   days and the definition update reaches everyone. The report is per file,
   so repeat it for each rebuilt helper until the binary is signed.
3. **Say what it is.** `src/audiocap.rc` gives the binary a publisher, a
   product, a description and a manifest that never asks for elevation. That
   takes away the most generic reason to distrust an anonymous executable, and
   it is what shows up in the file's properties and in a vendor report.
4. **Fail loudly into something that works.** When the helper cannot be
   started at all, `electron/systemAudio.ts` (`markHelperUnstartable`) stops
   trying for the session. The share then falls back to Electron's own
   loopback audio, echo included, rather than going out silent.

A user who hits this right now can restore the file from Defender's
protection history, or add `resources\golive-audiocap.exe` under the app's
install folder as an exclusion. Neither is something to ask of everyone. The
signature is.

## The rest of the path

| Where                             | What it does                                              |
| --------------------------------- | --------------------------------------------------------- |
| `src/audiocap.cpp`                | This. WASAPI process loopback → stdout                     |
| `electron/systemAudio.ts`         | Spawns it, mixes the sources, forwards 20 ms chunks         |
| `electron/audioSettings.ts`       | The picker's audio switch and mute list, on disk            |
| `electron/picker.html`            | Where a person turns the sound off, or mutes an app         |
| `electron/main.ts`                | Withholds Electron's loopback track while it runs          |
| `electron/preload.ts`             | `window.golive.systemAudio`, exposed only where supported  |
| `lib/desktopSystemAudio.ts`       | PCM → `MediaStreamTrack`                                   |
| `public/worklets/system-audio.js` | Jitter buffer and clock-drift correction                   |
| `lib/useRoomMedia.ts`             | Starts it before `getDisplayMedia`, adds the track after   |

Derived from Microsoft's [ApplicationLoopback sample][sample].

[wf]: ../../.github/workflows/build-audiocap.yml
[issue343]: https://github.com/microsoft/Windows-classic-samples/issues/343
[params]: https://learn.microsoft.com/en-us/windows/win32/api/audioclientactivationparams/ns-audioclientactivationparams-audioclient_activation_params
[sample]: https://learn.microsoft.com/en-us/samples/microsoft/windows-classic-samples/applicationloopbackaudio-sample/

# golive-videocap

A screen share captured, scaled and H.264-encoded without the frame ever
leaving the GPU, at raised CPU and GPU-scheduler priority. It exists because
Chromium's own share copies every frame to system memory and encodes it at
normal priority, so a game in the foreground starves it — the share stutters
exactly while the game is in front. It is an **experiment**, behind the
`native-video-capture` feature rollout (admin panel → Features; target
"user", platform "desktop-app").

```
Desktop Duplication (a monitor) or Windows Graphics Capture (a window)
  -> ID3D11VideoProcessor (BGRA -> NV12, scaled)
  -> Media Foundation hardware H.264 (NVENC/AMF/QSV)
  -> stdout
```

A monitor goes through Desktop Duplication because Graphics Capture draws a
yellow frame around whatever it captures on Windows 10, with no way to turn
it off. Duplication draws no frame, but leaves the mouse pointer out, so the
helper draws it back in with Direct2D on the same device. A window still
needs Graphics Capture (and keeps the frame on Windows 10); so does a monitor
on another adapter than the encoder, or a rotated one.

## Interface

```
golive-videocap.exe --probe
  exit 0, "OK <encoder name>" on stdout   Graphics Capture + a hardware H.264 encoder
  exit 3                                  not on this machine

golive-videocap.exe (--window <hwnd> | --monitor <x> <y>)
                    --max-width <px> --max-height <px> --fps <n> --bitrate <kbps>
                    [--cursor 0|1]

  stdout   one record per frame: 24-byte little-endian header
           ("GLVF", length, flags bit0 = IDR, sequence, u16 width, u16 height,
           u32 time ms), then Annex B H.264. Every IDR carries SPS/PPS.
  stderr   "READY <width> <height> <encoder>" once frames can flow
  stdin    "bitrate <kbps>", "key"; closing it stops the helper
  exit     0 stopped, 2 bad args, 3 unsupported, 4 target gone, 1 failure
```

The header is mirrored in `lib/nativeVideoFrames.ts` (and pinned by its test).

## How the page sends it

WebRTC in the browser only takes raw frames, so each peer connection gets a
16x16 stand-in track whose encoded frames are swapped, one for one, for the
helper's (encoded insertable streams). The rules that keep the two in step —
lockstep writing, holding a stand-in keyframe until a fresh IDR exists,
SPS/PPS on every IDR — were found by experiment and are written down at the
top of `lib/nativeVideoCapture.ts`. Every failure to start falls back to
Chromium's capture.

Known limits of the experiment: one stream for every viewer (the bitrate
follows the weakest direct link, no per-viewer tiers); a resolution or frame
rate change mid-share applies from the next share; viewers must be able to
decode H.264.

## Building

Same as audiocap: `build.mjs` compiles both, CI commits both binaries. It
cannot be compiled on a machine without MSVC and the Windows SDK (C++/WinRT
headers included), so every change goes through
`.github/workflows/build-audiocap.yml`, whose smoke test also runs
`--probe` on the runner.

| Where                              | What it does                                         |
| ---------------------------------- | ---------------------------------------------------- |
| `src/videocap.cpp`                 | This. Capture and encode -> stdout                   |
| `electron/nativeVideo.ts`          | Probe, spawn on the picked surface, forward frames   |
| `electron/main.ts`                 | Remembers the picked surface; IPC handlers           |
| `electron/preload.ts`              | `window.golive.nativeVideo`                          |
| `lib/nativeVideoFrames.ts`         | Record reader, SPS/PPS keeper, bitrate target        |
| `lib/nativeVideoCapture.ts`        | Stand-in tracks, the swap, preview, bitrate control  |
| `lib/useRoomMedia.ts`              | Swaps the track after the picker; per-peer attach    |

# golive-input

"Controle remoto": moves the mouse and presses keys on this computer for the
person in the room it was handed to. Started by `electron/remoteControl.ts`
only after the person at the computer clicked "Permitir" in the app's own
window, and stopped with the session. The full contract — arguments, the
stdin commands, what it prints — is the header of `src/input.cpp`.

## What keeps it safe

- **Nothing stays pressed.** Every key and button it pressed is released when
  it exits for any reason it can see: stdin closing, `q`, three seconds
  without a `p` ping from the shell, the hotkey, the shared surface going
  away.
- **The person at the computer wins.** Low-level hooks watch the real mouse
  and keyboard (events Windows marks `LL*_INJECTED` are ignored); real input
  pauses the remote one for 750 ms.
- **Ctrl+Alt+Esc on the real keyboard stops it**, and the same keys sent from
  afar do not — the injected flag tells them apart.
- **GoLive's own windows can't be touched.** Clicks, wheel turns and keys
  aimed at a window of `--protect-pid` (Electron's main process, which owns
  every top-level window) are dropped, so the prompt, the banner and the room
  are out of reach of the person controlling.
- **Windows' own line stays.** `asInvoker`, no `uiAccess`: elevated windows
  and the UAC prompt can't be reached, and Ctrl+Alt+Del can't be injected.

## Defender

A program that injects input is the first thing heuristic scanners look hard
at — the section on golive-audiocap above applies with more force. It is a
separate executable for exactly that reason: if it is quarantined, remote
control goes and the share keeps working. Signing the binaries is the fix.

## Building

Same as the others: `node electron/native/build.mjs`, normally done by
`.github/workflows/build-audiocap.yml`, which commits `bin/golive-input.exe`
with its `.sha256`. Until that has run, the shell does not offer remote
control at all (`isRemoteControlAvailable` checks for the file).
