<p align="center">
  <img src="icon.png" alt="Melzo — JioSaavn" width="140">
</p>

<h1 align="center">Melzo — JioSaavn</h1>

<p align="center">
  <b>JioSaavn audio for Melzo.</b> Plays and downloads the song you are playing straight from JioSaavn, in AAC up to 320 kbps — no server of mine in between.
</p>

<p align="center">
  <a href="https://github.com/prakha194/Melzo-JioSaavn-Extension/releases/latest"><img src="https://img.shields.io/github/v/release/prakha194/Melzo-JioSaavn-Extension?style=flat-square" alt="Release"></a>
  <a href="https://github.com/prakha194/Melzo-JioSaavn-Extension/releases"><img src="https://img.shields.io/github/downloads/prakha194/Melzo-JioSaavn-Extension/total?label=downloads&color=1DB954&style=flat-square" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-green?style=flat-square" alt="License"></a>
  <a href="https://github.com/prakha194/Melzo"><img src="https://img.shields.io/badge/made_for-Melzo-1DB954&style=flat-square" alt="Made for Melzo"></a>
</p>

---

## Rate it

👍 or 👎 on the [ratings issue](https://github.com/prakha194/Melzo-JioSaavn-Extension/issues/2). Melzo's store reads those reactions and shows them on the extension's page. Please react rather than comment — and if you vote 👎, add a comment with the song's name and what happened; that is the fastest way to get it fixed.

## Install

1. Melzo → **Settings → Extensions → Store** → add `https://github.com/prakha194/Melzo-JioSaavn-Extension` as a repository, then install **Melzo — JioSaavn**
2. **Settings → Playback → audio sources** → drag this extension **above Spotify**
3. **Settings → Downloads → downloads** → keep it first, so downloads come from JioSaavn too

On the extension's page you can pick the quality: **320 kbps by default**, or 160 / 96 kbps to save data.

## What it does

| Hook | Answer |
|---|---|
| `audio.source` | The song's JioSaavn file, streamed in Melzo's own player (`audio/mp4`, AAC) |
| `download.source` | The same file as an `.m4a` — 320, then 160, then 96 kbps |
| `status` | Whether JioSaavn answers right now |

The song stays the Spotify song: like, lyrics, queue, Canvas and the rest keep working. Only the sound comes from JioSaavn.

It sends **no metadata**: no titles, no artists, no playlists, no covers. Everything you see in the app is Spotify's own data; the extension only hands over an audio address.

## How it talks to JioSaavn

The extension calls JioSaavn's own API from the phone — no worker, no proxy, no key of mine:

1. **Search** — `api.php?__call=search.getResults&…&q=<title artist>` returns the catalogue entries, each with a `more_info.encrypted_media_url`.
2. **Details** — `api.php?__call=song.getDetails&…&pids=<id>` when the search answer carries no address.
3. **Decrypt** — the address is DES/ECB encrypted; the extension decrypts it with JioSaavn's own key and gets a plain `aac.saavncdn.com` file.
4. **Rendition** — the file name carries its bitrate (`_96.mp4`); when the song reports `320kbps: true` it is asked for as `_320.mp4`.

Because nothing sits in between, a free server quota can never stop your music.

## How the song is matched

JioSaavn holds many songs under one title by different artists — `Alfaaz` alone has six, and covers carry the original's title. So the match is strict, and a silence is better than another singer:

- **Title** — the same title once film, album, `feat.` and dashed suffixes are off, and once page words (`Full Song`, `Lyrical`, `Official Video`, `Audio`) are dropped: `Tum Hi Ho (From "Aashiqui 2")` is `Tum Hi Ho`.
- **A different title is a different song** — `Tum Hi Ho 2.0`, `Kesariya Lofi Flip`, `Maya (Remix)` never stand in.
- **Singer** — one of the song's artists must be in JioSaavn's credits. A name must also *start* the credit it is compared with: `Pritam` is `Pritam Chakraborty`, but `Malik` is not `Hamza Malik`.
- **Length** — within 30 s of the Spotify length, or nothing.
- **The file itself** — before answering, one byte is read to learn the file's size, and the size at its bitrate must agree with the song's length. A file of another length is a different recording, and the next candidate is tried.

No confident match means no answer, and Melzo plays that song on Spotify as usual.

## If a song does not play

Open the extension's page and look at **Log**. Every ask is written there:

```
asked: Kesariya — Pritam · Brahmastra · 4:28
file 206 audio/mp4 10469 KB
playing Kesariya · 4:28 · Brahmastra · AAC 320 kbps
```

| What the log says | What it means |
|---|---|
| no `asked:` line at all | Melzo never called the extension — drag it **above Spotify** in Settings → Playback → audio sources |
| `No JioSaavn song matched … (no JioSaavn entry credits <artist>)` | JioSaavn has no recording of that song by that singer |
| `file of … is 3:12, not 4:28: another recording` | the file was a different length, so it was refused |
| `JioSaavn had no playable file` | the song is in the catalogue but the CDN gave nothing usable |
| `Could not reach JioSaavn` | the request failed — try again in a minute |

Melzo also remembers a miss for about a minute, so play another song before retrying the same one.

## Privacy

Nothing is collected, stored or sent anywhere. The only hosts the extension may reach are `www.jiosaavn.com` and `*.saavncdn.com`, both listed in the manifest. There is no account, no login, no token, and no analytics.

## Build

```
manifest.json   identity, actions, settings
main.js         the whole extension — ES5, Rhino-safe, DES included
icon.png        256 px
index.json      the store entry (release URL, sha256, size)
```

The package is a zip of `manifest.json`, `main.js`, `icon.png`, `README.md` and `LICENSE` at its root — nothing else. Melzo reads it from the release asset named in `index.json`.

## Credits

- The approach — JioSaavn's API plus its DES key — follows [LastWave](https://github.com/Clash-Projects/LastWave-native), which does the same in Kotlin.
- JioSaavn is a trademark of its owners. This extension is unofficial, not affiliated with JioSaavn or Spotify, and it hosts no audio.

## License

GPL-3.0 — see [LICENSE](LICENSE). Made for [Melzo](https://github.com/prakha194/Melzo).
