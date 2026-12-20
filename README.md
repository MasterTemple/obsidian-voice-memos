# Obsidian Voice Memos

Record voice memos in Obsidian with a floating recorder. Built for iPhone, and works on desktop too.

## Features

- Floating recorder with a live level meter, timer, pause/resume, stop and discard (tap the timer to make it smaller)
- **Your audio is safe if the app is interrupted.** It's written to disk every couple of seconds while you record. If iOS suspends or closes Obsidian (screen lock, low memory, a crash), the recording is recovered and saved the next time Obsidian starts.
- Keeps the screen awake while recording, and asks again after Obsidian returns from the background
- Handles phone calls, Siri and other interruptions: the timer pauses while the system has the microphone, and if the microphone is taken away for good, what you have so far is saved
- Records in M4A (AAC) on iPhone, iPad and Mac, and WebM (Opus) elsewhere, at a quality you choose
- Custom folder and file name using date tokens
- After recording: embed it in the note you were editing, copy a link, open it, or show a summary with playback

## Commands

| Command | |
| --- | --- |
| Start recording | Also on the ribbon microphone icon (which starts or stops) |
| Start or stop recording | Good for a toolbar button or hotkey |
| Stop and save recording | |
| Pause or resume recording | |
| Discard recording | |

## Tips for iPhone

- Keep **Keep screen awake** on. iOS stops apps that aren't playing audio from using the microphone in the background, so locking the screen can pause or end a recording. If the system wake lock isn't available on your iOS version, set **Settings → Display & Brightness → Auto-Lock** to a longer time.
- If the microphone is blocked, allow it in **Settings → Obsidian → Microphone**.

## Screenshot

![](./assets/screenshot.webp)

## Settings

![](./assets/settings.png)
