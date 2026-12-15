/** How far one shot's colour spreads, in yards. */
const SPREAD = 2.2;
export interface Heat { across: number; down: number; cells: number[] }

/** How thick the shots are in every part of the field: 0 = none close by, 1 = the busiest spot. */
export function heat(spots: { x: number; y: number }[], left: number, wide: number, deep: number, perYard = 2): Heat {
  const across = wide * perYard, down = deep * perYard, cells = new Array<number>(across * down).fill(0);
  for (const s of spots)
    for (let j = 0; j < down; j++)
      for (let i = 0; i < across; i++) {
        const dx = left + (i + 0.5) / perYard - s.x, dy = (j + 0.5) / perYard - s.y, far = dx * dx + dy * dy;
        if (far < 9 * SPREAD * SPREAD) cells[j * across + i] += Math.exp(-far / (2 * SPREAD * SPREAD));
      }
  const top = Math.max(0, ...cells);
  return { across, down, cells: top ? cells.map((c) => c / top) : cells };
}
