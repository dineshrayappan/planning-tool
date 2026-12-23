import { CalcStatus, missing, ok } from './types';

export interface ThreadOrderRequirement {
  baseRequirementMetres: number;
  wastageMetres: number;
  netRequirementMetres: number;
  conesRequired?: number;
}

/**
 * Thread requirement = consumption per garment * order quantity * (1 + wastagePct/100)
 * Example: 18 m/garment * 2000 pcs * 1.05 = 37,800 m
 */
export function calcOrderThreadRequirement(input: {
  consumptionPerGarmentMetres?: number;
  orderQuantity?: number;
  wastagePct?: number;
  usableMetresPerCone?: number;
}): CalcStatus<ThreadOrderRequirement> {
  const miss: string[] = [];
  if (input.consumptionPerGarmentMetres == null || input.consumptionPerGarmentMetres < 0) {
    miss.push('consumptionPerGarmentMetres');
  }
  if (input.orderQuantity == null || input.orderQuantity < 0) miss.push('orderQuantity');
  if (input.wastagePct == null || input.wastagePct < 0) miss.push('wastagePct');
  if (miss.length > 0) return missing(miss);

  const base = input.consumptionPerGarmentMetres! * input.orderQuantity!;
  const wastage = base * (input.wastagePct! / 100);
  const net = base + wastage;

  let conesRequired: number | undefined;
  if (input.usableMetresPerCone != null && input.usableMetresPerCone > 0) {
    conesRequired = Math.ceil(net / input.usableMetresPerCone);
  }

  return ok({
    baseRequirementMetres: Number(base.toFixed(2)),
    wastageMetres: Number(wastage.toFixed(2)),
    netRequirementMetres: Number(net.toFixed(2)),
    conesRequired,
  });
}

export function calcThreadBySeam(seamLength?: number, stitchFactor?: number): CalcStatus<number> {
  const miss: string[] = [];
  if (seamLength == null || seamLength < 0) miss.push('seamLength');
  if (stitchFactor == null || stitchFactor <= 0) miss.push('stitchFactor');
  if (miss.length > 0) return missing(miss);
  return ok(Number((seamLength! * stitchFactor!).toFixed(4)));
}
