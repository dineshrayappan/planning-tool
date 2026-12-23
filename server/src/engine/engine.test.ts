import { describe, expect, it } from 'vitest';
import {
  addWorkingDays,
  buildDeliveryBasedSchedule,
  calcCuttingDailyCapacity,
  calcGarmentsPerLay,
  calcLineBalanceEfficiency,
  calcMarkerEfficiencyPct,
  calcMaterialAvailability,
  calcNetAvailableMinutesPerDay,
  calcNumberOfLays,
  calcOrderThreadRequirement,
  calcRequiredSewingDays,
  calcSewingDailyCapacity,
  calcSewingScheduleWithLearningCurve,
  calcTotalGarmentSmv,
  calcVariance,
  classifyUtilisation,
  evaluate4MReadiness,
  getWorkingDaysBetween,
  WorkingCalendarConfig,
} from './index';

const standardCalendar: WorkingCalendarConfig = {
  workingDaysOfWeek: [1, 2, 3, 4, 5, 6], // Mon-Sat
  holidays: ['2027-01-01'],
  shiftMinutes: 540,
  breakMinutes: 60,
};

describe('Smart Production Planning Engine — Mandatory Worked Examples (Section 23)', () => {
  it('calculates sewing daily capacity: 30 operators x 480 min x 60% / SMV 12 = 720 pcs/day', () => {
    const res = calcSewingDailyCapacity({
      operators: 30,
      helpers: 8, // must NOT be counted by default
      countHelpers: false,
      netMinutesPerDay: 480,
      efficiency: 0.6,
      garmentSmv: 12,
    });
    expect(res.status).toBe('calculated');
    if (res.status === 'calculated') {
      expect(res.value).toBe(720);
    }
  });

  it('calculates required sewing days: 3000 pcs / 720 = 5 days', () => {
    const res = calcRequiredSewingDays(3000, 720);
    expect(res.status).toBe('calculated');
    if (res.status === 'calculated') {
      expect(res.value).toBe(5);
    }
  });

  it('calculates thread requirement: 18 m x 2000 pcs x 1.05 = 37800 m', () => {
    const res = calcOrderThreadRequirement({
      consumptionPerGarmentMetres: 18,
      orderQuantity: 2000,
      wastagePct: 5,
      usableMetresPerCone: 5000,
    });
    expect(res.status).toBe('calculated');
    if (res.status === 'calculated') {
      expect(res.value.baseRequirementMetres).toBe(36000);
      expect(res.value.wastageMetres).toBe(1800);
      expect(res.value.netRequirementMetres).toBe(37800);
      expect(res.value.conesRequired).toBe(8);
    }
  });

  it('never treats missing inputs as zero', () => {
    const res = calcSewingDailyCapacity({
      operators: 30,
      netMinutesPerDay: 480,
      efficiency: 0.6,
      // garmentSmv missing
    });
    expect(res.status).toBe('not_calculated');
    if (res.status === 'not_calculated') {
      expect(res.missing).toContain('garmentSmv');
      expect(res.message).toContain('Not calculated');
    }
  });
});

describe('Cutting & Marker Calculations', () => {
  it('calculates marker efficiency 8.4 / 12 = 70%', () => {
    const res = calcMarkerEfficiencyPct({
      patternArea: 8.4,
      markerLength: 6,
      usableFabricWidth: 2,
    });
    expect(res.status).toBe('calculated');
    if (res.status === 'calculated') expect(res.value).toBe(70);
  });

  it('calculates garments per lay 80 * 2 = 160 and lays 1000 / 160 = 7', () => {
    const gpl = calcGarmentsPerLay(80, 2);
    expect(gpl.status).toBe('calculated');
    const lays = calcNumberOfLays(1000, 160, true);
    expect(lays.status).toBe('calculated');
    if (gpl.status === 'calculated' && lays.status === 'calculated') {
      expect(gpl.value).toBe(160);
      expect(lays.value.lays).toBe(7);
      expect(lays.value.excessQty).toBe(120);
    }
  });

  it('calculates cutting daily capacity', () => {
    const res = calcCuttingDailyCapacity({
      availableCuttingMinutesPerDay: 480,
      avgMinutesPerLay: 60,
      pliesPerLay: 80,
      garmentsInMarker: 2,
    });
    expect(res.status).toBe('calculated');
    if (res.status === 'calculated') {
      expect(res.value.laysPerDay).toBe(8);
      expect(res.value.capacityPiecesPerDay).toBe(1280);
    }
  });
});

describe('Operation Breakdown & Learning Curve', () => {
  it('sums total garment SMV and computes line balance', () => {
    const ops = [
      { sequence: 1, name: 'Shoulder Join', smv: 1.5, workstations: 1 },
      { sequence: 2, name: 'Side Seam', smv: 2.0, workstations: 1 },
      { sequence: 3, name: 'Hemming', smv: 1.5, workstations: 1 },
    ];
    const total = calcTotalGarmentSmv(ops);
    expect(total.status).toBe('calculated');
    if (total.status === 'calculated') expect(total.value).toBe(5);

    const balance = calcLineBalanceEfficiency(ops);
    expect(balance.status).toBe('calculated');
    if (balance.status === 'calculated') {
      expect(balance.value.bottleneckOperation).toBe('Side Seam');
      expect(balance.value.efficiencyPct).toBeCloseTo(83.33, 1);
    }
  });

  it('applies learning curve ramp-up day by day', () => {
    const res = calcSewingScheduleWithLearningCurve({
      quantity: 2000,
      operators: 30,
      netMinutesPerDay: 480,
      baseEfficiency: 0.6,
      garmentSmv: 12,
      learningCurve: [
        { day: 1, efficiencyFactor: 0.5 },
        { day: 2, efficiencyFactor: 0.75 },
        { day: 3, efficiencyFactor: 1.0 },
      ],
    });
    expect(res.status).toBe('calculated');
    if (res.status === 'calculated') {
      expect(res.value.days[0].targetQty).toBe(360); // 720 * 0.5
      expect(res.value.days[1].targetQty).toBe(540); // 720 * 0.75
      expect(res.value.days[2].targetQty).toBe(720); // 720 * 1.0
      expect(res.value.days[3].targetQty).toBe(380); // remainder
      expect(res.value.totalDays).toBe(4);
    }
  });
});

describe('Calendar, Utilisation, 4M & Delivery Scheduling', () => {
  it('excludes Sundays and holidays', () => {
    const net = calcNetAvailableMinutesPerDay(standardCalendar);
    expect(net.status).toBe('calculated');
    if (net.status === 'calculated') expect(net.value).toBe(480);

    // 2027-01-01 is Fri (holiday), 2027-01-02 Sat (working), 2027-01-03 Sun (off), 2027-01-04 Mon (working)
    const working = getWorkingDaysBetween('2026-12-31', '2027-01-04', standardCalendar);
    expect(working).toEqual(['2026-12-31', '2027-01-02', '2027-01-04']);
    expect(addWorkingDays('2026-12-31', 1, standardCalendar)).toBe('2027-01-02');
  });

  it('classifies utilisation bands accurately', () => {
    expect(classifyUtilisation(70)).toBe('Available');
    expect(classifyUtilisation(85)).toBe('Available');
    expect(classifyUtilisation(90)).toBe('High');
    expect(classifyUtilisation(105)).toBe('Overloaded');
    expect(classifyUtilisation(null, 85, 100, true)).toBe('Unavailable');
  });

  it('evaluates material availability and 4M readiness', () => {
    const mat = calcMaterialAvailability({
      materialName: 'Cotton Jersey',
      requiredQty: 1000,
      allowancePct: 5,
      usableStock: 800,
      confirmedReceiptsByNeedDate: 200,
      allocatedStock: 100,
      blockedStock: 0,
    });
    expect(mat.status).toBe('calculated');
    if (mat.status === 'calculated') {
      expect(mat.value.netRequirement).toBe(1050);
      expect(mat.value.availableMaterial).toBe(900);
      expect(mat.value.shortage).toBe(150);
      expect(mat.value.status).toBe('Shortage');
    }

    const r = evaluate4MReadiness({
      manpower: { status: 'Ready', details: 'All operators available' },
      machine: { status: 'Ready', details: 'Machines assigned' },
      material: { status: 'Not Ready', details: 'Shortage of 150 kg fabric' },
      method: { status: 'Ready', details: 'SMV approved' },
    });
    expect(r.overallStatus).toBe('Not Ready');
    expect(r.reasons).toHaveLength(1);
  });

  it('schedules configurable route and detects delivery risk / feasibility', () => {
    const res = buildDeliveryBasedSchedule({
      orderQuantity: 3000,
      earliestStartDate: '2026-12-28',
      requiredShipmentDate: '2027-01-20',
      calendar: standardCalendar,
      cuttingDailyCapacity: 1500,
      sewingDailyCapacity: 720,
      route: [
        { processCode: 'CUT', processName: 'Cutting', sequence: 1, leadTimeDays: 2, isInternal: true },
        { processCode: 'SEW', processName: 'Sewing', sequence: 2, leadTimeDays: 5, isInternal: true },
        { processCode: 'FIN', processName: 'Finishing & Packing', sequence: 3, leadTimeDays: 2, isInternal: true },
      ],
    });
    expect(res.deliveryStatus).toBe('On time');
    expect(res.processBlocks).toHaveLength(3);
    // Sewing starts 1 working day after cutting starts
    expect(res.processBlocks[1].startDate).toBe(addWorkingDays(res.processBlocks[0].startDate, 1, standardCalendar));
  });

  it('returns N/A variance when planned is zero', () => {
    expect(calcVariance(100, 0)).toEqual({ dailyVariance: 100, achievementPct: null });
  });
});
