# Canva Journal Page Drop-In Guide (10 Sheets · 20 Faces)

Drop exported Canva PNG pages into `public/journal/` using the filenames below (`page-01.png` through `page-20.png`).

- **Zero 404s for blank pages:** Any missing file renders natively as blank, tactile warm cotton paper (`#f8f4eb`) with subtle organic fibers and zero network requests.
- **Printed-on-cotton compositing:** Any present PNG is multiplied onto the warm cotton base so pure white (`#ffffff`) Canva backgrounds become natural warm cotton paper fibers, and ink/photos look physically printed onto the page.
- **Live hot reload:** Adding or removing `page-XX.png` files in `public/journal/` automatically updates the Vite virtual manifest (`virtual:journal-pages`) and reloads the dev preview.

---

## Canvas & Export Settings

| Setting | Value |
| --- | --- |
| **Dimensions** | `1600 x 2000 px` (`4:5` portrait aspect ratio) |
| **Format** | `PNG` (RGB, flat `#ffffff` white or warm `#fcfcfa` background) |
| **Inner Spine Safe Zone** | `96 px` along the **left edge** of odd/right-hand pages (`page-01`, `page-03`, …, `page-19`), and `96 px` along the **right edge** of even/left-hand pages (`page-02`, `page-04`, …, `page-20`) |
| **Outer Trim Margin** | `48 px` on top, bottom, and outer edge (keeps content clear of rounded outer page corners) |

> Design in Canva on a plain `#ffffff` white `1600 x 2000 px` canvas — the 3D compositor automatically blends `#ffffff` into the book's warm cotton stock (`#f8f4eb`).

---

## Sheet & Face Map (10 Sheets · 20 Faces)

| Sheet | Front / Recto (Right Side) | Back / Verso (Left Side) |
| --- | --- | --- |
| `sheet-01` | `page-01.png` *(Spread 1 Right)* | `page-02.png` *(Spread 2 Left)* |
| `sheet-02` | `page-03.png` *(Spread 2 Right)* | `page-04.png` *(Spread 3 Left)* |
| `sheet-03` | `page-05.png` *(Spread 3 Right)* | `page-06.png` *(Spread 4 Left)* |
| `sheet-04` | `page-07.png` *(Spread 4 Right)* | `page-08.png` *(Spread 5 Left)* |
| `sheet-05` | `page-09.png` *(Spread 5 Right)* | `page-10.png` *(Spread 6 Left)* |
| `sheet-06` | `page-11.png` *(Spread 6 Right)* | `page-12.png` *(Spread 7 Left)* |
| `sheet-07` | `page-13.png` *(Spread 7 Right)* | `page-14.png` *(Spread 8 Left)* |
| `sheet-08` | `page-15.png` *(Spread 8 Right)* | `page-16.png` *(Spread 9 Left)* |
| `sheet-09` | `page-17.png` *(Spread 9 Right)* | `page-18.png` *(Spread 10 Left)* |
| `sheet-10` | `page-19.png` *(Spread 10 Right)* | `page-20.png` *(Spread 11 Left)* |

---

## Scaling the Sheet Count

To add or remove physical sheets, update `JOURNAL_SHEET_COUNT` in `src/data/journalBook.ts`:

```ts
export const JOURNAL_SHEET_COUNT = 10; // 10 sheets = 20 faces (page-01.png .. page-20.png)
```

Changing `JOURNAL_SHEET_COUNT` automatically scales `JOURNAL_SHEETS`, total page faces (`2 * count`), leather spine width, and per-sheet 3D stack thickness.
