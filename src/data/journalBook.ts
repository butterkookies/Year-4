export interface JournalFaceSpec {
  pageNumber: number; // 1..20
  sheetIndex: number; // 0..9
  side: 'front' | 'back'; // front = recto (odd, right side), back = verso (even, left side)
  filename: string; // 'page-01.png' .. 'page-20.png'
  src: string; // '/journal/page-01.png'
}

export interface JournalSheetSpec {
  id: string; // 'sheet-01' .. 'sheet-10'
  sheetIndex: number;
  front: JournalFaceSpec;
  back: JournalFaceSpec;
}

/**
 * Total number of physical paper sheets bound inside the journal.
 *
 * Changing `JOURNAL_SHEET_COUNT` scales the entire book dynamically:
 * - Generates `count` physical sheets and `count * 2` printable faces (`page-01.png` .. `page-NN.png`).
 * - Updates the 3D notebook's total steps (`count + 2`: closed front, spreads, closed back).
 * - Scales per-sheet stack thickness and leather spine hinge width automatically in `LeatherJournal3D`.
 */
export const JOURNAL_SHEET_COUNT = 10;

const padTwo = (n: number): string => String(n).padStart(2, '0');

function createFaceSpec(
  pageNumber: number,
  sheetIndex: number,
  side: 'front' | 'back'
): JournalFaceSpec {
  const filename = `page-${padTwo(pageNumber)}.png`;
  return {
    pageNumber,
    sheetIndex,
    side,
    filename,
    src: `/journal/${filename}`,
  };
}

export function createJournalSheets(count = JOURNAL_SHEET_COUNT): JournalSheetSpec[] {
  const safeCount = Math.max(0, Math.floor(count));
  const sheets: JournalSheetSpec[] = [];

  for (let sheetIndex = 0; sheetIndex < safeCount; sheetIndex++) {
    const frontPageNumber = sheetIndex * 2 + 1;
    const backPageNumber = sheetIndex * 2 + 2;
    sheets.push({
      id: `sheet-${padTwo(sheetIndex + 1)}`,
      sheetIndex,
      front: createFaceSpec(frontPageNumber, sheetIndex, 'front'),
      back: createFaceSpec(backPageNumber, sheetIndex, 'back'),
    });
  }

  return sheets;
}

export const JOURNAL_SHEETS: JournalSheetSpec[] = createJournalSheets();
