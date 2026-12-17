# Year 4 — An Interactive Anniversary Journal for Aliah

A quiet, tactile, five-spread interactive web keepsake built with **React**, **TypeScript**, **Three.js**, **Framer Motion**, and **PeerJS**.

---

## Local Development

```bash
# 1. Install dependencies
npm install

# 2. Start the local dev server
npm run dev

# 3. Typecheck and build production bundle into dist/
npm run build

# 4. Preview the production build locally
npm run preview
```

---

## Adding Your Real Photos & Videos

1. Place your image (`.jpg`, `.png`, `.webp`) and video (`.mp4`, `.webm`) files inside **`public/memories/`** (create the folder if it does not exist yet):
   ```
   public/
     memories/
       year1-coffee.jpg
       year1-train.mp4
       ...
   ```
2. Open [`src/data/memories.ts`](src/data/memories.ts) and set `src` on each entry (or add as many new entries as you want — the vertical scroll carousel, segmented progress bar, chapter pills, and Lightbox automatically scale to any `N` memories):
   ```ts
   {
     id: 'mem-01',
     chapter: 0,
     chapterLabel: 'I · Year 1',
     date: 'Oct 2022 · Chapter I',
     title: 'First Rainy Coffee Date',
     note: 'Your handwritten note here.',
     type: 'photo', // or 'video'
     src: '/memories/year1-coffee.jpg',
     aspect: '4 / 3',
     paletteTone: '#e8e5df',
   }
   ```
   > **Tip:** Entries without a `src` gracefully display a soft archival letterpress plate so you can preview or add memories gradually.

---

## Adding Your Original Songs (Mixtape)

1. Place your audio files (`.mp3`, `.m4a`, `.wav`, `.ogg`) inside **`public/audio/`**:
   ```
   public/
     audio/
       tape-01.mp3
       tape-02.mp3
       tape-03.mp3
       tape-04.mp3
   ```
2. Update the track titles, subtitles, durations, and `audioUrl` paths in [`src/data/tapes.ts`](src/data/tapes.ts):
   ```ts
   {
     id: 'tape-01',
     number: '01',
     title: 'Late October Demo',
     subtitle: 'Acoustic chords & rain outside the window',
     duration: '03:28',
     audioUrl: '/audio/tape-01.mp3',
     chordPreset: 0,
   }
   ```
   > **Built-in Fallback:** Whenever an `audioUrl` file is not present yet, the Web Audio engine automatically synthesizes a warm ambient Rhodes & music-box chord loop tuned to each tape's `chordPreset`, and smoothly ducks volume whenever a Memory video plays with sound.

---

## Pages Overview

| Page | Title | Highlights |
| :--- | :--- | :--- |
| **01** | **Cover** | Procedural 3D satin-silver & porcelain keepsake rings, `Enter with Sound` (unlocks persistent Web Audio), or `Enter silently`. |
| **02** | **Memories** | Physical journal-shaped open notebook with linen cover, stacked page edges, spine crease, peeking `I`–`IV` chapter bookmark tabs, alternating 2-page spreads with taped archival prints & folio ephemera, 3D perspective page-flip transitions, Spread Index Bar, single-page mobile leaf, and full-bleed Lightbox. |
| **03** | **Mixtape** | Procedural 3D cassette deck with smoked acrylic lid, spinning toothed spools tracking playback progress, dynamic `CanvasTexture` label, eject/swap animation, and seekable transport strip. |
| **04** | **Photobooth** | LDR Couple Photobooth with **Real-Time Synced** (`?room=XXXXXX` PeerJS WebRTC), **Async Turn-Based** ghost framing, **Solo Studio Preview**, and client-side Canvas **4-Cut Keepsake Strip** PNG export. |
| **05** | **Closing** | Procedural 3D embossed porcelain wax seal, archival dedication letter (editable in `src/pages/ClosingPage.tsx`), and `Return to Cover`. |
