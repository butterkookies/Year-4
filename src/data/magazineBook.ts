export interface MagazineFaceSpec {
  pageNumber: number; // 2..47 (Page 1 is mounted on the front cover)
  sheetIndex: number; // 0..22
  side: 'front' | 'back'; // front = recto (right side, even pages 2,4..46), back = verso (left side, odd pages 3,5..47)
  filename: string; // 'page-02.jpg' .. 'page-47.jpg'
  src: string; // '/magazine/page-02.jpg'
}

export interface MagazineSheetSpec {
  id: string; // 'sheet-01' .. 'sheet-23'
  sheetIndex: number;
  front: MagazineFaceSpec;
  back: MagazineFaceSpec;
}

export const MAGAZINE_TOTAL_PAGES = 47;
export const MAGAZINE_SHEET_COUNT = 23; // 23 double-sided inner sheets (pages 2..47)
export const MAGAZINE_COVER_SRC = '/magazine/page-01.jpg';

const padTwo = (n: number): string => String(n).padStart(2, '0');

function createFaceSpec(
  pageNumber: number,
  sheetIndex: number,
  side: 'front' | 'back'
): MagazineFaceSpec {
  const filename = `page-${padTwo(pageNumber)}.jpg`;
  return {
    pageNumber,
    sheetIndex,
    side,
    filename,
    src: `/magazine/${filename}`,
  };
}

export function createMagazineSheets(count = MAGAZINE_SHEET_COUNT): MagazineSheetSpec[] {
  const safeCount = Math.max(0, Math.floor(count));
  const sheets: MagazineSheetSpec[] = [];

  for (let sheetIndex = 0; sheetIndex < safeCount; sheetIndex++) {
    const frontPageNumber = sheetIndex * 2 + 2; // 2, 4, ..., 46
    const backPageNumber = sheetIndex * 2 + 3; // 3, 5, ..., 47
    sheets.push({
      id: `sheet-${padTwo(sheetIndex + 1)}`,
      sheetIndex,
      front: createFaceSpec(frontPageNumber, sheetIndex, 'front'),
      back: createFaceSpec(backPageNumber, sheetIndex, 'back'),
    });
  }

  return sheets;
}

export const MAGAZINE_SHEETS: MagazineSheetSpec[] = createMagazineSheets();
