import type {
  FlatMaterialPlan,
  FlatTileAreaType,
  FlatTileRequirementItem,
  MaterialArrivalStatus,
} from '../types/avy';

export const DEFAULT_FLAT_TILE_AREAS: FlatTileAreaType[] = [
  'Flooring',
  'Bathroom',
  'Kitchen',
  'Bathroom Dado',
  'Utility Dado',
  'Corridor',
];

export const COMMON_TILE_SIZE_PRESETS: string[] = [
  '600 x 600 mm',
  '800 x 800 mm',
  '600 x 1200 mm',
  '800 x 1600 mm',
  '300 x 450 mm',
  '300 x 600 mm',
  '300 x 300 mm',
  '400 x 400 mm',
];

export function createDefaultTileRequirementItems(unitType: string): FlatTileRequirementItem[] {
  const isLargerUnit = /3\s*bhk|4\s*bhk|duplex|penthouse/i.test(unitType || '');
  const flooringPieces = isLargerUnit ? 260 : 185;
  const bathFloorPieces = isLargerUnit ? 68 : 44;
  const bathDadoPieces = isLargerUnit ? 210 : 140;

  return [
    {
      id: 'tile_flooring',
      areaName: 'Flooring',
      tileType: 'GVT Vitrified Main Floor',
      tileSize: '800 x 800 mm',
      quantityPieces: flooringPieces,
      quantityBoxes: Math.ceil(flooringPieces / 3),
    },
    {
      id: 'tile_bathroom',
      areaName: 'Bathroom',
      tileType: 'Anti-Skid Ceramic Floor',
      tileSize: '300 x 300 mm',
      quantityPieces: bathFloorPieces,
      quantityBoxes: Math.ceil(bathFloorPieces / 9),
    },
    {
      id: 'tile_kitchen',
      areaName: 'Kitchen',
      tileType: 'GVT Floor & Kitchen Dado',
      tileSize: '600 x 1200 mm',
      quantityPieces: 48,
      quantityBoxes: 24,
    },
    {
      id: 'tile_bathroom_dado',
      areaName: 'Bathroom Dado',
      tileType: 'Glossy Wall Ceramic Dado',
      tileSize: '300 x 600 mm',
      quantityPieces: bathDadoPieces,
      quantityBoxes: Math.ceil(bathDadoPieces / 6),
    },
    {
      id: 'tile_utility_dado',
      areaName: 'Utility Dado',
      tileType: 'Rustic Wall & Utility Dado',
      tileSize: '300 x 450 mm',
      quantityPieces: 64,
      quantityBoxes: 11,
    },
    {
      id: 'tile_corridor',
      areaName: 'Corridor',
      tileType: 'Heavy-Duty Passage Vitrified',
      tileSize: '600 x 1200 mm',
      quantityPieces: 36,
      quantityBoxes: 18,
    },
  ];
}

export interface FlatPreWorkReadinessResult {
  hasPlan: boolean;
  isAllReached: boolean;
  hasAnyIssueOrMissing: boolean;
  tilesStatus: MaterialArrivalStatus;
  cementStatus: MaterialArrivalStatus;
  chemicalStatus: MaterialArrivalStatus;
  missingItems: string[];
  partialItems: string[];
  totalTilePieces: number;
  totalTileBoxes: number;
  summaryLabel: string;
}

export function evaluateFlatPreWorkReadiness(
  plan?: FlatMaterialPlan | null
): FlatPreWorkReadinessResult {
  if (!plan) {
    return {
      hasPlan: false,
      isAllReached: false,
      hasAnyIssueOrMissing: true,
      tilesStatus: 'pending',
      cementStatus: 'pending',
      chemicalStatus: 'pending',
      missingItems: ['Tiles', 'Cement', 'Chemical'],
      partialItems: [],
      totalTilePieces: 0,
      totalTileBoxes: 0,
      summaryLabel: 'No Material Plan & Arrival Check Recorded',
    };
  }

  const missingItems: string[] = [];
  const partialItems: string[] = [];

  const checkMat = (label: string, st: MaterialArrivalStatus) => {
    if (st === 'pending') missingItems.push(label);
    else if (st === 'partial') partialItems.push(label);
  };

  checkMat('Tiles', plan.tilesStatus);
  checkMat('Cement', plan.cementStatus);
  checkMat('Chemical', plan.chemicalStatus);

  const totalTilePieces = (plan.tileItems || []).reduce(
    (sum, it) => sum + Math.max(0, Number(it.quantityPieces) || 0),
    0
  );
  const totalTileBoxes = (plan.tileItems || []).reduce(
    (sum, it) => sum + Math.max(0, Number(it.quantityBoxes) || 0),
    0
  );

  const isAllReached =
    plan.tilesStatus === 'reached' &&
    plan.cementStatus === 'reached' &&
    plan.chemicalStatus === 'reached';

  let summaryLabel = 'All Pre-Work Materials Reached';
  if (!isAllReached) {
    const gaps = [...missingItems.map((m) => `${m} pending`), ...partialItems.map((p) => `${p} partial`)];
    summaryLabel = gaps.join(' · ') || 'Material arrival pending';
  }

  return {
    hasPlan: true,
    isAllReached,
    hasAnyIssueOrMissing: !isAllReached,
    tilesStatus: plan.tilesStatus,
    cementStatus: plan.cementStatus,
    chemicalStatus: plan.chemicalStatus,
    missingItems,
    partialItems,
    totalTilePieces,
    totalTileBoxes,
    summaryLabel,
  };
}
