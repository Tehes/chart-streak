# 🎵 Chart Streak

**Chart Streak** is a single-player music quiz where the goal is to place songs in the correct chronological order based on their **official release year**. The game runs directly in the browser and includes a Deezer player for previewing tracks.

## 📌 Overview

- **Chart data:** 1978 – today  
- **Goal:** Place as many songs correctly as possible  
- **Game Over:** After 3 mistakes (strikes) or when no playable songs remain

The reference year is the release year of the charted recording. The annual chart position can come from a later year.

---

## 🛠️ How It Works

The annual lists from [Offizielle Deutsche Charts](https://www.offiziellecharts.de/) identify the singles. Where available, a release barcode links a single to a [MusicBrainz](https://musicbrainz.org/) track list. The recording’s ISRC distinguishes, for example, a radio edit from an extended mix.

Each annual list keeps the chart position, artist, title, source link, release year and reviewed ISRC. A compact game file combines repeat appearances and groups songs by release year. Releases before 1978 share the first selection group and retain their actual years. Unresolved entries stay in the annual lists.

When a song is drawn, a Cloudflare Worker looks up its ISRC on Deezer and checks for an exact ISRC match, a playable preview and a cover. Artist and title spellings can vary across releases. It can try a verified equivalent reissue if necessary. The game skips unavailable recordings.

The browser uses [Color Thief](https://lokeshdhakar.com/projects/color-thief/) to choose two distinct hues from the current song’s cover for the background gradient. If the cover has only one main hue, the game derives a second one. Black-and-white covers get a grayscale gradient.

---

## 🎮 Gameplay

1️⃣ **New Song Appears**  

- A song is shown with its **cover, title, and artist** in the Deezer player.  
- You can listen to the song for reference.

2️⃣ **Placing the Song in the Timeline**  

- Songs are sorted **from left (earlier reference year) to right (later reference year)**.  
- Click on a **“+”** sign to place the song:  
  - **Left of an existing song:** The new song has an **earlier reference year**.  
  - **Right of an existing song:** The new song has a **later reference year**.  
- **Correct placement:** 🎉 +1 point  
- **Wrong placement:** ❌ 1 strike  

3️⃣ **Strikes & Shuffle**  

- **Three mistakes = Game Over**  
- **Shuffle:** Swap the current song (max. 3 times, no strike penalty).  

4️⃣ **Game End & Highscore**  

- The game ends when you get **3 strikes** or when no playable songs remain.
- The results screen shows your **final score** (the number of correctly placed songs) and your **personal highscore**.
- The trophy shows your personal highscore from completed games. New records are saved in the browser's `localStorage` and are available after reloading the page.

---

## 📊 Data Sources

- **🎵 Official German Charts** – Data is scraped from [offiziellecharts.de](https://www.offiziellecharts.de/).  
- **🎧 Deezer API** – Provides song covers, track IDs, and player links.  
- **[MusicBrainz](https://musicbrainz.org/)** – Release, track and recording metadata.

> **Note:** This project is for **personal use only** and has no affiliation with Deezer or the official chart providers.

---

## 📜 Disclaimer

Chart Streak is a **non-commercial project** built for fun and personal use.  
The project does not provide downloadable software and is not intended for redistribution.
