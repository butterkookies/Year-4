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
];
