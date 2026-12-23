import { CalcStatus, missing, ok } from './types';

export function calcMarkerEfficiencyPct(input: {
  patternArea?: number;
  markerLength?: number;
  usableFabricWidth?: number;
}): CalcStatus<number> {
  const miss: string[] = [];
  if (input.patternArea == null || input.patternArea <= 0) miss.push('patternArea');
  if (input.markerLength == null || input.markerLength <= 0) miss.push('markerLength');
  if (input.usableFabricWidth == null || input.usableFabricWidth <= 0) miss.push('usableFabricWidth');
  if (miss.length > 0) return missing(miss);

  const markerArea = input.markerLength! * input.usableFabricWidth!;
  return ok(Number(((input.patternArea! / markerArea) * 100).toFixed(2)));
}

export function calcFabricConsumptionPerGarment(
  markerLength?: number,
  garmentsInMarker?: number
): CalcStatus<number> {
  const miss: string[] = [];
  if (markerLength == null || markerLength <= 0) miss.push('markerLength');
  if (garmentsInMarker == null || garmentsInMarker <= 0) miss.push('garmentsInMarker');
  if (miss.length > 0) return missing(miss);
  return ok(Number((markerLength! / garmentsInMarker!).toFixed(4)));
}

export function calcFabricRequirement(input: {
  consumptionPerGarment?: number;
  plannedCutQty?: number;
  allowancePct?: number;
}): CalcStatus<{ baseFabric: number; withAllowance: number }> {
  const miss: string[] = [];
  if (input.consumptionPerGarment == null || input.consumptionPerGarment <= 0) {
    miss.push('consumptionPerGarment');
  }
  if (input.plannedCutQty == null || input.plannedCutQty < 0) miss.push('plannedCutQty');
  if (input.allowancePct == null || input.allowancePct < 0) miss.push('allowancePct');
  if (miss.length > 0) return missing(miss);

  const baseFabric = input.consumptionPerGarment! * input.plannedCutQty!;
  const withAllowance = baseFabric * (1 + input.allowancePct! / 100);
  return ok({
    baseFabric: Number(baseFabric.toFixed(2)),
    withAllowance: Number(withAllowance.toFixed(2)),
  });
}

export function calcGarmentsPerLay(pliesPerLay?: number, garmentsInMarker?: number): CalcStatus<number> {
  const miss: string[] = [];
  if (pliesPerLay == null || pliesPerLay <= 0) miss.push('pliesPerLay');
  if (garmentsInMarker == null || garmentsInMarker <= 0) miss.push('garmentsInMarker');
  if (miss.length > 0) return missing(miss);
  return ok(pliesPerLay! * garmentsInMarker!);
}

export function calcNumberOfLays(
  remainingCutQty?: number,
  garmentsPerLay?: number,
  allowPartialFinalLay = true
): CalcStatus<{ lays: number; plannedCutQty: number; excessQty: number }> {
  const miss: string[] = [];
  if (remainingCutQty == null || remainingCutQty < 0) miss.push('remainingCutQty');
  if (garmentsPerLay == null || garmentsPerLay <= 0) miss.push('garmentsPerLay');
  if (miss.length > 0) return missing(miss);

  if (remainingCutQty === 0) return ok({ lays: 0, plannedCutQty: 0, excessQty: 0 });
  const lays = allowPartialFinalLay
    ? Math.ceil(remainingCutQty! / garmentsPerLay!)
    : Math.floor(remainingCutQty! / garmentsPerLay!);
  const plannedCutQty = allowPartialFinalLay ? remainingCutQty! : lays * garmentsPerLay!;
  const excessQty = Math.max(0, lays * garmentsPerLay! - remainingCutQty!);
  return ok({ lays, plannedCutQty, excessQty });
}

export function calcCuttingDailyCapacity(input: {
  availableCuttingMinutesPerDay?: number;
  avgMinutesPerLay?: number;
  pliesPerLay?: number;
  garmentsInMarker?: number;
}): CalcStatus<{ laysPerDay: number; capacityPiecesPerDay: number }> {
  const miss: string[] = [];
  if (input.availableCuttingMinutesPerDay == null || input.availableCuttingMinutesPerDay <= 0) {
    miss.push('availableCuttingMinutesPerDay');
  }
  if (input.avgMinutesPerLay == null || input.avgMinutesPerLay <= 0) miss.push('avgMinutesPerLay');
  if (input.pliesPerLay == null || input.pliesPerLay <= 0) miss.push('pliesPerLay');
  if (input.garmentsInMarker == null || input.garmentsInMarker <= 0) miss.push('garmentsInMarker');
  if (miss.length > 0) return missing(miss);

  const laysPerDay = input.availableCuttingMinutesPerDay! / input.avgMinutesPerLay!;
  const capacityPiecesPerDay = laysPerDay * input.pliesPerLay! * input.garmentsInMarker!;
  return ok({
    laysPerDay: Number(laysPerDay.toFixed(2)),
    capacityPiecesPerDay: Number(capacityPiecesPerDay.toFixed(0)),
  });
}

export function calcCuttingAchievementPct(
  acceptedCutQty?: number,
  plannedCutQty?: number
): CalcStatus<number> {
  const miss: string[] = [];
  if (acceptedCutQty == null || acceptedCutQty < 0) miss.push('acceptedCutQty');
  if (plannedCutQty == null || plannedCutQty <= 0) miss.push('plannedCutQty');
  if (miss.length > 0) return missing(miss);
  return ok(Number(((acceptedCutQty! / plannedCutQty!) * 100).toFixed(2)));
}
