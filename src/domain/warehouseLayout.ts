/**
 * Single source of truth for StokCek's physical warehouse layout.
 * Used by both 2D rack map (Fase 1) and 3D rack map (Fase 2–3).
 *
 * Physical orientation (top-down, entrance/front at bottom, back at top):
 * - 9 racks, each running front (door, col 1) -> back (col 5).
 * - Level 1 at bottom, Level 4 at top.
 * - Left to right:
 *   [Left Wall | Rak 1→] [Lorong 1|2] [←Rak 2 | Rak 3→] [Lorong 3|4]
 *   [←Rak 4 | Rak 5→] [Lorong 5|6] [←Rak 6 | Rak 7→] [Lorong 7|8]
 *   [←Rak 8 | Rak 9→] [Lorong kanan Rak 9]
 * - Odd racks (1, 3, 5, 7, 9) face right; even racks (2, 4, 6, 8) face left.
 * - Entrance door sits in front of the Rak 6–7 pair.
 */

export const RACK_COUNT = 9;
export const RACK_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export const RACK_COLS = 5;
export const RACK_LEVELS = 4;
export const BIN_LETTERS = 'ABCDEFGHIJKLMNOPQRST';
export const ENTRANCE_AFTER_RACK = 6;
export const ENTRANCE_RACK_PAIR = [6, 7] as const;

export type RackFacing = 'right' | 'left';

export interface WarehouseAisle {
  id: string;
  label: string;
  shortLabel: string;
  racks: readonly number[];
  /** 0 = first aisle visited starting from the entrance door */
  pickPriority: number;
  /** Center X coordinate in warehouse meters/units (aligned with reference 3D layout) */
  centerX: number;
}

export interface RackPlanGroup {
  id: string;
  racks: readonly number[];
  attachedToLeftWall?: boolean;
  hasEntranceInFront?: boolean;
  aisleAfter: WarehouseAisle;
}

/**
 * Physical rack center X coordinates (left -> right).
 * Back-to-back pairs (2–3, 4–5, 6–7, 8–9) sit 1.4 units apart (width 1.3).
 * Aisles between facing racks sit 3.8 units apart center-to-center (2.5 clear walkway).
 */
export const RACK_X_POSITIONS = [-10.4, -6.6, -5.2, -1.4, 0, 3.8, 5.2, 9, 10.4] as const;
export const LEFT_WALL_X = -11.5;
export const DOOR_X = 4.5; // Midpoint between Rak 6 (3.8) and Rak 7 (5.2)
export const RACK_WIDTH = 1.3;
export const COL_SPACING = 1.5;
export const LEVEL_HEIGHT = 1.3;
export const RACK_DEPTH = RACK_COLS * COL_SPACING + 0.1; // 7.6
export const RACK_HEIGHT = RACK_LEVELS * LEVEL_HEIGHT + 0.1; // 5.3

/**
 * Walking route order per aisle starting from the entrance door:
 * (7, 8) -> (9) -> (5, 6) -> (3, 4) -> (1, 2).
 */
export const PICK_AISLE_ORDER: readonly (readonly number[])[] = [
  [7, 8],
  [9],
  [5, 6],
  [3, 4],
  [1, 2],
];

export const WAREHOUSE_AISLES: readonly WarehouseAisle[] = [
  {
    id: '1-2',
    label: 'Lorong 1–2',
    shortLabel: '1|2',
    racks: [1, 2],
    pickPriority: 4,
    centerX: (-10.4 + -6.6) / 2, // -8.5
  },
  {
    id: '3-4',
    label: 'Lorong 3–4',
    shortLabel: '3|4',
    racks: [3, 4],
    pickPriority: 3,
    centerX: (-5.2 + -1.4) / 2, // -3.3
  },
  {
    id: '5-6',
    label: 'Lorong 5–6',
    shortLabel: '5|6',
    racks: [5, 6],
    pickPriority: 2,
    centerX: (0 + 3.8) / 2, // 1.9
  },
  {
    id: '7-8',
    label: 'Lorong 7–8',
    shortLabel: '7|8',
    racks: [7, 8],
    pickPriority: 0,
    centerX: (5.2 + 9) / 2, // 7.1
  },
  {
    id: '9',
    label: 'Lorong kanan Rak 9',
    shortLabel: '9→',
    racks: [9],
    pickPriority: 1,
    centerX: 10.4 + 1.9, // 12.3
  },
];

const AISLE_BY_ID = new Map(WAREHOUSE_AISLES.map((a) => [a.id, a]));
const AISLE_BY_RACK = new Map<number, WarehouseAisle>();
for (const aisle of WAREHOUSE_AISLES) {
  for (const r of aisle.racks) {
    AISLE_BY_RACK.set(r, aisle);
  }
}

/**
 * Physical top-down floor plan blocks ordered left -> right.
 */
export const RACK_PLAN_GROUPS: readonly RackPlanGroup[] = [
  {
    id: 'group-1',
    racks: [1],
    attachedToLeftWall: true,
    aisleAfter: AISLE_BY_ID.get('1-2')!,
  },
  {
    id: 'group-2-3',
    racks: [2, 3],
    aisleAfter: AISLE_BY_ID.get('3-4')!,
  },
  {
    id: 'group-4-5',
    racks: [4, 5],
    aisleAfter: AISLE_BY_ID.get('5-6')!,
  },
  {
    id: 'group-6-7',
    racks: [6, 7],
    hasEntranceInFront: true,
    aisleAfter: AISLE_BY_ID.get('7-8')!,
  },
  {
    id: 'group-8-9',
    racks: [8, 9],
    aisleAfter: AISLE_BY_ID.get('9')!,
  },
];

export const PICK_ROUTE_LABEL = '(7,8) → (9) → (5,6) → (3,4) → (1,2)';

export function getRackX(rackNumber: number): number {
  return RACK_X_POSITIONS[rackNumber - 1] ?? 0;
}

/** Z coordinate for 1-based column (1 = front/door +3.0, 5 = back -3.0). */
export function getColumnZ(col: number): number {
  return (3 - col) * COL_SPACING;
}

/** Center Y coordinate for 1-based level (1 = bottom, 4 = top). */
export function getLevelY(level: number): number {
  return 0.1 + (level - 1) * LEVEL_HEIGHT + LEVEL_HEIGHT / 2;
}

/** Odd racks face right; even racks face left. */
export function getRackFacing(rackNumber: number): RackFacing {
  return rackNumber % 2 === 1 ? 'right' : 'left';
}

export function getRackFacingLabel(rackNumber: number): string {
  return getRackFacing(rackNumber) === 'right' ? 'Menghadap kanan' : 'Menghadap kiri';
}

export function getAisleForRack(rackNumber: number): WarehouseAisle {
  return AISLE_BY_RACK.get(rackNumber) ?? WAREHOUSE_AISLES[0];
}

export function getAislePickPriority(rackNumber: number): number {
  return AISLE_BY_RACK.get(rackNumber)?.pickPriority ?? 99;
}

const ODD_DISPLAY_COLUMNS = [1, 2, 3, 4, 5] as const;
const EVEN_DISPLAY_COLUMNS = [5, 4, 3, 2, 1] as const;

/**
 * Column order when standing in the rack's own aisle looking at the rack face:
 * - Odd rack (facing right, viewer looks left): front (door, col 1) is on the LEFT -> [1,2,3,4,5].
 * - Even rack (facing left, viewer looks right): front (door, col 1) is on the RIGHT -> [5,4,3,2,1].
 */
export function getRackDisplayColumns(rackNumber: number): readonly number[] {
  return getRackFacing(rackNumber) === 'right' ? ODD_DISPLAY_COLUMNS : EVEN_DISPLAY_COLUMNS;
}

/**
 * Side labels matching `getRackDisplayColumns(rackNumber)`.
 */
export function getRackEndLabels(rackNumber: number): { left: string; right: string } {
  return getRackFacing(rackNumber) === 'right'
    ? { left: 'Depan (pintu)', right: 'Belakang' }
    : { left: 'Belakang', right: 'Depan (pintu)' };
}
