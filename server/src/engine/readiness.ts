import { CalcStatus, missing, ok, ReadinessStatus } from './types';

export interface MaterialCheckInput {
  materialName: string;
  requiredQty: number;
  allowancePct: number;
  usableStock: number;
  confirmedReceiptsByNeedDate: number;
  allocatedStock: number;
  blockedStock: number;
  expectedReadyDate?: string;
}

export interface MaterialCheckResult {
  materialName: string;
  netRequirement: number;
  availableMaterial: number;
  shortage: number;
  surplus: number;
  coveragePct: number;
  status: 'Ready' | 'Shortage';
  expectedReadyDate?: string;
}

export function calcMaterialAvailability(input: MaterialCheckInput): CalcStatus<MaterialCheckResult> {
  const miss: string[] = [];
  if (input.requiredQty == null || input.requiredQty < 0) miss.push('requiredQty');
  if (input.allowancePct == null || input.allowancePct < 0) miss.push('allowancePct');
  if (miss.length > 0) return missing(miss);

  const netRequirement = input.requiredQty * (1 + input.allowancePct / 100);
  const availableMaterial = Math.max(
    0,
    input.usableStock + input.confirmedReceiptsByNeedDate - input.allocatedStock - input.blockedStock
  );
  const shortage = Math.max(0, netRequirement - availableMaterial);
  const surplus = Math.max(0, availableMaterial - netRequirement);
  const coveragePct = netRequirement === 0 ? 100 : (availableMaterial / netRequirement) * 100;

  return ok({
    materialName: input.materialName,
    netRequirement: Number(netRequirement.toFixed(2)),
    availableMaterial: Number(availableMaterial.toFixed(2)),
    shortage: Number(shortage.toFixed(2)),
    surplus: Number(surplus.toFixed(2)),
    coveragePct: Number(coveragePct.toFixed(2)),
    status: shortage > 0.001 ? 'Shortage' : 'Ready',
    expectedReadyDate: input.expectedReadyDate,
  });
}

export function evaluate4MReadiness(checks: {
  manpower: { status: ReadinessStatus; details: string; gap?: number };
  machine: { status: ReadinessStatus; details: string; gap?: number };
  material: { status: ReadinessStatus; details: string; shortageCount?: number };
  method: { status: ReadinessStatus; details: string };
}): {
  overallStatus: ReadinessStatus;
  reasons: string[];
} {
  const statuses = [checks.manpower.status, checks.machine.status, checks.material.status, checks.method.status];
  const reasons: string[] = [];

  for (const [key, val] of Object.entries(checks)) {
    if (val.status !== 'Ready') {
      reasons.push(`${key.toUpperCase()}: ${val.status} — ${val.details}`);
    }
  }

  let overallStatus: ReadinessStatus = 'Ready';
  if (statuses.includes('Not Ready')) {
    overallStatus = 'Not Ready';
  } else if (statuses.includes('Pending Approval')) {
    overallStatus = 'Pending Approval';
  } else if (statuses.includes('Partially Ready')) {
    overallStatus = 'Partially Ready';
  }

  return { overallStatus, reasons };
}
