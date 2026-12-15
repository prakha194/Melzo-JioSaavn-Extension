<p align="center">
  <img src="icon.png" alt="Melzo — JioSaavn" width="140">
</p>

<h1 align="center">Melzo — JioSaavn</h1>

<p align="center">
  <b>JioSaavn audio for Melzo.</b> Plays and downloads the official recording of the song you are playing, in AAC up to 320 kbps.
</p>

<p align="center">
  <a href="https://github.com/prakha194/Melzo-JioSaavn-Extension/releases/latest"><img src="https://img.shields.io/github/v/release/prakha194/Melzo-JioSaavn-Extension?style=flat-square" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-green?style=flat-square" alt="License"></a>
  <a href="https://github.com/prakha194/Melzo"><img src="https://img.shields.io/badge/made_for-Melzo-1DB954?style=flat-square" alt="Made for Melzo"></a>
</p>

---

## Rate it

👍 or 👎 on the [ratings issue](https://github.com/prakha194/Melzo-JioSaavn-Extension/issues/2) — Melzo's store reads those reactions and shows them on the extension's page. Please react rather than comment; a 👎 with a comment (which song, what happened) is the fastest way to get it fixed.

## Install

1. Melzo → **Settings → Extensions → Store**, add `https://github.com/prakha194/Melzo-JioSaavn-Extension` as a repository and install **Melzo — JioSaavn**
2. **Settings → Playback → audio sources** → drag this extension **above Spotify**
3. **Settings → Downloads → downloads** → keep it first, to download from JioSaavn too

Open the extension's page to pick the quality: **320 kbps by default**, or 160 / 96 to save data.

## What it does

| Hook | Answer |
|---|---|
| `audio.source` | The song's JioSaavn file, streamed in Melzo's own player (`audio/mp4`, AAC) |
| `download.source` | The same file as an `.m4a`, 320 → 160 → 96 kbps, best first |
| `status` | Whether the JioSaavn API answers right now |

The song stays the Spotify song: like, lyrics, queue and Canvas work as usual. Only the sound comes from JioSaavn.

## How the match is made

Every play is a search on JioSaavn (`/api/search/songs`): the **bare title** first — an artist in the query ruins JioSaavn's ranking — then the title with the album, then with the artist, reading up to three pages of 20 results. When the search still has nothing, the album named on the track is looked up and its track list searched. Every candidate is then scored:

- **Title** — the same title once a film, album, `feat.` or dashed suffix is off: `Tum Hi Ho (From "Aashiqui 2")` is `Tum Hi Ho`. A different title that merely contains it — `Tum Hi Ho 2.0`, `Kesariya Lofi Flip` — is another song and is dropped.
- **Version words** — `lofi`, `remix`, `cover`, `unplugged`, `slowed`, `instrumental`, `karaoke`, `8d`, `live`… must be on both sides or neither. A lofi flip never stands in for the song.
- **Artist** — one of the song's artists must appear among the JioSaavn credits (primary or featured). `A.R. Rahman` and `A R Rahman` are the same name. Without it, the same album, or a length that matches to the second, still answers.
- **Length** — the hard proof. Within 3 s scores best, up to 25 s is accepted (a film cut and an album cut), and past that the candidate is refused: same title, different recording.
- **Album** and **play count** break ties, so the official upload wins over duplicates.

Before answering, the extension reads one byte of the file with a `Range` request to be sure the address answers with audio, and to learn its size. No confident match → no answer, and Melzo plays the song on Spotify as before.

## Privacy

Nothing is collected or sent anywhere except to the JioSaavn API and its CDN. The only hosts the extension may reach are `jio-saavn-api.ritubot.workers.dev` and `*.saavncdn.com`, both listed in the manifest. There is no account, no login, no token.

## If a song does not play

The extension's own log (its page, **Log**) now says, for every song:

```
asked: Maya — Ashutosh KC
file 206 audio/mp4 4123 KB
playing Maya (Acoustic) · AAC 320 kbps
```

- **No `asked:` line at all** — Melzo never called the extension. In Settings → Playback → audio sources the row says *"Not asked: Spotify is above"*: drag **Melzo — JioSaavn** above **Spotify**. Sources under Spotify are never asked.
- **`asked:` then `No JioSaavn song matched`** — JioSaavn has no recording of that song that passes the match. Melzo plays it on Spotify as usual.
- **`asked:` then `JioSaavn had no playable file`** — the song is in the catalogue but the CDN gave nothing usable.
- **`Could not reach JioSaavn`** — the API did not answer; try again in a minute.
- **`retry 1: AAC 160 kbps`** — Melzo refused the 320 kbps address and asked again; the next quality is handed over.

Melzo also remembers a miss for about a minute: a song that got no answer is not asked again at once, so play another song before retrying.

## Build

```
manifest.json   the extension's identity, actions and settings
main.js         the whole extension (ES5, Rhino-safe)
icon.png        256 px
```

The package is a zip of `manifest.json`, `main.js`, `icon.png`, `README.md` and `LICENSE` at its root — nothing else. Melzo reads it from the release asset named in `index.json`.


GPL-3.0. Made for [Melzo](https://github.com/prakha194/Melzo).
