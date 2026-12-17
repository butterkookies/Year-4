import type { TapeTrack } from '../types/journal';

/**
 * ORIGINAL MIXTAPE TRACKS (SIDE A)
 * ---------------------------------------------------------------------------
 * Andrei: Drop your real audio tracks (.mp3, .m4a, .wav, .ogg) into
 * `public/audio/` (for example: `public/audio/tape-01.mp3`).
 *
 * If an `audioUrl` file is missing or not yet placed in `public/audio/`,
 * the built-in Web Audio synth automatically plays a warm, gentle Rhodes &
 * music-box chord progression tuned to each track's `chordPreset`.
 */
export const TAPES: TapeTrack[] = [
  {
    id: 'tape-01',
    number: '01',
    title: 'Your Favorites',
    subtitle: 'Man I Need · Olivia Dean',
    duration: '03:04',
    audioUrl: '/audio/man-i-need.mp4',
    chordPreset: 0,
  },
  {
    id: 'tape-02',
    number: '02',
    title: 'Placeholder Track 01',
    subtitle: 'Warm Rhodes chords · Side A demo',
    duration: '03:28',
    audioUrl: '/audio/tape-02.mp3',
    chordPreset: 1,
  },
  {
    id: 'tape-03',
    number: '03',
    title: 'Placeholder Track 02',
    subtitle: 'Late-night music-box interlude · Side A',
    duration: '02:45',
    audioUrl: '/audio/tape-03.mp3',
    chordPreset: 2,
  },
];
