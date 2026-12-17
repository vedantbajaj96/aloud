# Aloud

A fast, offline-capable text-to-speech reader PWA. No subscription, no account required. Works on desktop and mobile.

**[Open the app →](https://vedantbajaj96.github.io/aloud/)**

---

## Features

**Reading**
- Word-by-word highlighting synced to speech
- Tap any word to jump playback to that position
- Preserves Markdown formatting — `#` headers, paragraphs, line breaks render correctly in the reader
- PDF extraction with automatic header detection (font-size based)

**Controls**
- Speed: 0.5× – 3× adjustable mid-playback
- ±15 second skip buttons
- Click/tap anywhere on the progress bar to seek
- Keyboard: `Space` play/pause, `←` / `→` skip

**Voices**
- Uses your browser's built-in TTS by default
- **ElevenLabs integration** — paste your API key for natural, high-quality voices with accurate word-level highlighting. Automatically falls back to system voice if your quota runs out.

**Import**
- Drag and drop files onto the app
- File picker — `.txt`, `.pdf`, `.md`
- Paste text directly

**Smart features**
- **Autoskip** — toggle skipping of URLs, citations `[1]`, and parenthetical content
- **Speed ramp** — gradually increase speed every 500 words to train your listening speed
- **Session resume** — remembers exactly where you left off across browser sessions
- **Google Drive sync** — sync reading position and settings across devices (Mac ↔ phone)

**Display**
- Font size slider (14px – 32px)
- Light and dark themes
- Warm editorial typography — Cormorant Garamond + Crimson Pro

**PWA**
- Install to home screen on iPhone and Android
- Fully offline after first load

---

## Setup

### Basic use
No setup required. Open [the app](https://vedantbajaj96.github.io/aloud/), drop in a file or paste text, and hit play.

### ElevenLabs (better voices)
1. Sign up free at [elevenlabs.io](https://elevenlabs.io)
2. Go to **Profile → API Keys** → create a key with **Text to Speech** access
3. In Aloud, tap the ⚙️ gear icon → paste your key under **ElevenLabs — Better Voices**
4. Pick a voice and start listening

Free tier: 10,000 characters/month. Aloud automatically falls back to your system voice if the quota is reached.

### Google Drive sync
Sync reading position and settings across devices without a server.

**One-time setup:**
1. Go to [console.cloud.google.com](https://console.cloud.google.com)
2. Create a new project → enable the **Google Drive API**
3. Configure the **OAuth consent screen** (External, fill in app name)
4. Create an **OAuth 2.0 Client ID** → Web application
5. Add `https://vedantbajaj96.github.io` as an authorized JavaScript origin
6. Copy the Client ID

**In Aloud:**
1. Open ⚙️ settings → paste Client ID under **Google Drive Sync**
2. Click **Connect** → sign in with Google
3. Done — position and settings sync automatically every 30 seconds

---

## Self-hosting

The entire app is a single `index.html` with no build step, no dependencies, no server.

```bash
git clone https://github.com/vedantbajaj96/aloud
cd aloud
python3 -m http.server 8080
# → http://localhost:8080
```

To deploy your own copy, fork this repo and enable GitHub Pages on the `main` branch.

---

## Stack

| Concern | Solution |
|---|---|
| TTS | Web Speech API + optional ElevenLabs API |
| PDF parsing | pdf.js (CDN, loaded on demand) |
| State | localStorage |
| Cross-device sync | Google Drive REST API (client-side OAuth) |
| Fonts | Google Fonts — Cormorant Garamond, Crimson Pro, Jost |
| Offline | Service Worker |
| Hosting | GitHub Pages |

No framework. No build tool. No backend.

---

## License

MIT
