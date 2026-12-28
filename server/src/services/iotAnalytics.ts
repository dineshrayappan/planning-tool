import { IotData, IIotRow } from '../models/IotData';
import { Order } from '../models/Order';
import { OrderPlanningProfile } from '../models/OrderPlanningProfile';
import { ActualProduction } from '../models/ActualProduction';

export function cleanStyleCode(raw: string): string {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function nextWorkingDate(iso: string): string {
  const dt = iso ? new Date(`${iso}T00:00:00Z`) : new Date();
  dt.setUTCDate(dt.getUTCDate() + 1);
  if (dt.getUTCDay() === 0) dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

export interface IotLineInsight {
  line: string;
  styleNo: string;
  smv: number;
  actualPcs: number;
  activeHours: number;
  remainingHours: number;
  runRatePerHr: number;
  projectedDayTotal: number;
  actualEffPct: number;
  plannedEffPct: number | null;
  efficiencyGap: number | null;
  plannedDailyCap: number | null;
  projectedShortfall: number;
  realisticDaysRemaining: number | null;
  matchedOrderNo: string | null;
  matchedOrderId: string | null;
  stoppageAlert: string | null;
  speedDropAlert: string | null;
  splitSuggestion: string | null;
}

export async function computeIotInsights(date?: string) {
  const filter: Record<string, any> = { status: 'ok' };
  if (date) filter.date = date;

  let snapshot = await IotData.findOne(filter, { rawResponse: 0 }).sort({ fetchedAt: -1 }).lean();
  if (!snapshot) {
    snapshot = await IotData.findOne({ status: 'ok' }, { rawResponse: 0 }).sort({ fetchedAt: -1 }).lean();
  }
  if (!snapshot || !snapshot.rows || snapshot.rows.length === 0) {
    return {
      hasData: false,
      snapshotDate: null,
      fetchedAt: null,
      activeHourIndex: 0,
      bestLine: null,
      stoppageAlerts: [] as any[],
      speedDropAlerts: [] as any[],
      splitSuggestions: [] as any[],
      projectedFloorTotal: 0,
      lineInsights: [] as IotLineInsight[],
    };
  }

  // Load orders & planning profiles for 3-step safe matching (exact -> cleaned alphanumeric)
  const [orders, profiles] = await Promise.all([
    Order.find({ active: { $ne: false } }).lean(),
    OrderPlanningProfile.find({}).lean(),
  ]);

  const orderByExact = new Map<string, any>();
  const orderByClean = new Map<string, any>();
  for (const o of orders) {
    orderByExact.set(String(o.styleNo).toUpperCase().trim(), o);
    orderByClean.set(cleanStyleCode(o.styleNo), o);
  }
  const profileByOrderId = new Map<string, any>();
  for (const p of profiles) profileByOrderId.set(String(p.orderId), p);

  // Detect the latest active hour across the floor (e.g., H6 = 6)
  let maxActiveHour = 0;
  for (const row of snapshot.rows as IIotRow[]) {
    (row.hours || []).forEach((h, idx) => {
      if (h.pcs > 0 && idx + 1 > maxActiveHour) maxActiveHour = idx + 1;
    });
  }
  if (maxActiveHour === 0) maxActiveHour = 1;
  const remainingHours = Math.max(0, 10 - maxActiveHour);

  // Feature #7: Best Line Auto-Recommendation (highest Factovize avgEfficiencyPct)
  const rankedLines = [...(snapshot.rows as IIotRow[])]
    .filter((r) => r.avgEfficiencyPct > 0)
    .sort((a, b) => b.avgEfficiencyPct - a.avgEfficiencyPct);
  const bestLine = rankedLines.length > 0
    ? {
        line: rankedLines[0].line,
        styleNo: rankedLines[0].styleNo,
        avgEfficiencyPct: rankedLines[0].avgEfficiencyPct,
        totalPcs: rankedLines[0].totalPcs,
      }
    : null;

  const stoppageAlerts: Array<{ line: string; styleNo: string; message: string; severity: 'critical' | 'warning' }> = [];
  const speedDropAlerts: Array<{ line: string; styleNo: string; message: string; dropPct: number }> = [];
  const splitSuggestions: Array<{ fromLine: string; toLine: string; styleNo: string; message: string }> = [];
  const lateStartAlerts: Array<{
    orderNo: string;
    styleNo: string;
    lineName: string;
    plannedStart: string;
    actualOrToday: string;
    lateDays: number;
    projectedNewEnd: string;
    message: string;
    type: 'not_started' | 'started_late';
  }> = [];

  // Working day helpers (skipping Sundays)
  const workDiff = (fromIso: string, toIso: string) => {
    if (!fromIso || !toIso || toIso <= fromIso) return 0;
    const cur = new Date(`${fromIso}T00:00:00Z`);
    let count = 0;
    let guard = 0;
    while (cur.toISOString().slice(0, 10) < toIso && guard < 365) {
      cur.setUTCDate(cur.getUTCDate() + 1);
      if (cur.getUTCDay() !== 0) count++;
      guard++;
    }
    return count;
  };
  const addWork = (startIso: string, days: number) => {
    const cur = new Date(`${startIso}T00:00:00Z`);
    let added = 0;
    while (added < days) {
      cur.setUTCDate(cur.getUTCDate() + 1);
      if (cur.getUTCDay() !== 0) added++;
    }
    return cur.toISOString().slice(0, 10);
  };

  // Detect any scheduled Sewing Plan that did NOT start on plannedStartDate (or started late!)
  const todayIso = new Date().toISOString().slice(0, 10);
  const iotByStyleClean = new Map<string, IIotRow>();
  for (const r of snapshot.rows as IIotRow[]) iotByStyleClean.set(cleanStyleCode(r.styleNo), r);

  for (const p of profiles as any[]) {
    const sp = p?.sewingPlan;
    if (!sp?.plannedStartDate) continue;
    const plannedStart = String(sp.plannedStartDate).slice(0, 10);
    const plannedEnd = String(sp.plannedEndDate || plannedStart).slice(0, 10);
    const sched = Array.isArray(sp.schedule) ? [...sp.schedule].sort((a: any, b: any) => String(a.date).localeCompare(String(b.date))) : [];
    const firstActualRow = sched.find((d: any) => (Number(d.actualQty) || 0) > 0);
    const iotLiveRow = iotByStyleClean.get(cleanStyleCode(p.styleNo));
    const hasLiveOutputToday = Boolean(iotLiveRow && iotLiveRow.totalPcs > 0);

    if (!firstActualRow && !hasLiveOutputToday && plannedStart < todayIso) {
      const lateDays = workDiff(plannedStart, todayIso);
      if (lateDays > 0) {
        const projectedNewEnd = addWork(plannedEnd >= plannedStart ? plannedEnd : todayIso, lateDays);
        lateStartAlerts.push({
          orderNo: p.internalOrderNo,
          styleNo: p.styleNo,
          lineName: sp.sewingLineName || 'Assigned Line',
          plannedStart,
          actualOrToday: todayIso,
          lateDays,
          projectedNewEnd,
          type: 'not_started',
          message: `${p.styleNo} (${p.internalOrderNo}): Planned sewing start ${plannedStart} NOT started — ${lateDays} working day(s) delayed! End shifts to ${projectedNewEnd}.`,
        });
      }
    } else if (firstActualRow && String(firstActualRow.date).slice(0, 10) > plannedStart) {
      const actualStart = String(firstActualRow.date).slice(0, 10);
      const lateDays = workDiff(plannedStart, actualStart);
      if (lateDays > 0) {
        const projectedNewEnd = addWork(plannedEnd >= plannedStart ? plannedEnd : actualStart, lateDays);
        lateStartAlerts.push({
          orderNo: p.internalOrderNo,
          styleNo: p.styleNo,
          lineName: sp.sewingLineName || 'Assigned Line',
          plannedStart,
          actualOrToday: actualStart,
          lateDays,
          projectedNewEnd,
          type: 'started_late',
          message: `${p.styleNo} (${p.internalOrderNo}): Started ${lateDays} day(s) late (Plan ${plannedStart} → Actual ${actualStart}) — pushes end to ${projectedNewEnd}.`,
        });
      }
    } else if (!firstActualRow && hasLiveOutputToday && snapshot.date > plannedStart) {
      const lateDays = workDiff(plannedStart, snapshot.date);
      if (lateDays > 0) {
        const projectedNewEnd = addWork(plannedEnd >= plannedStart ? plannedEnd : snapshot.date, lateDays);
        lateStartAlerts.push({
          orderNo: p.internalOrderNo,
          styleNo: p.styleNo,
          lineName: sp.sewingLineName || `Line ${iotLiveRow!.line}`,
          plannedStart,
          actualOrToday: snapshot.date,
          lateDays,
          projectedNewEnd,
          type: 'started_late',
          message: `${p.styleNo} (${p.internalOrderNo}): First IoT output arrived ${lateDays} day(s) late (${snapshot.date} vs Plan ${plannedStart}) — pushes end to ${projectedNewEnd}.`,
        });
      }
    }
  }

  const lineInsights: IotLineInsight[] = (snapshot.rows as IIotRow[]).map((row) => {
    const exactKey = String(row.styleNo).toUpperCase().trim();
    const matchedOrder = orderByExact.get(exactKey) || orderByClean.get(cleanStyleCode(row.styleNo)) || null;
    const profile = matchedOrder ? profileByOrderId.get(String(matchedOrder._id)) : null;

    const hours = row.hours || [];
    const activeSlice = hours.slice(0, maxActiveHour);
    const nonZeroHours = activeSlice.filter((h) => h.pcs > 0);
    const runRatePerHr =
      nonZeroHours.length > 0
        ? Number((row.totalPcs / nonZeroHours.length).toFixed(1))
        : 0;
    const projectedDayTotal = Math.round(row.totalPcs + runRatePerHr * remainingHours);

    const plannedDailyCap = profile?.sewingPlan?.dailyCapacity || null;
    const plannedEffPct = profile?.sewingPlan?.efficiencyPct || null;
    const efficiencyGap =
      plannedEffPct !== null ? Number((row.avgEfficiencyPct - plannedEffPct).toFixed(1)) : null;
    const projectedShortfall =
      plannedDailyCap !== null ? Math.max(0, plannedDailyCap - projectedDayTotal) : 0;

    // Realistic remaining days at current projected daily pace
    const totalActualAlready = (profile?.sewingPlan?.schedule || []).reduce(
      (s: number, d: any) => s + (Number(d.actualQty) || 0),
      0
    );
    const qtyRemaining = matchedOrder
      ? Math.max(0, (matchedOrder.totalQuantity || 0) - totalActualAlready)
      : 0;
    const realisticDaysRemaining =
      projectedDayTotal > 0 && qtyRemaining > 0
        ? Math.ceil(qtyRemaining / projectedDayTotal)
        : null;

    // Feature #5: Line Stoppage / Zero-Output Alarm (>= 2 zero hours in active shift window)
    let stoppageAlert: string | null = null;
    const zeroHours = activeSlice.filter((h) => h.pcs === 0);
    if (zeroHours.length >= 2 && maxActiveHour >= 2) {
      const zeroLabels = zeroHours.map((z) => z.hour.toUpperCase()).join(', ');
      stoppageAlert = `Line ${row.line} (${row.styleNo}): 0 pcs in ${zeroLabels} — Stopped / Waiting for Cut Panels`;
      stoppageAlerts.push({
        line: row.line,
        styleNo: row.styleNo,
        message: stoppageAlert,
        severity: zeroHours.length >= 3 ? 'critical' : 'warning',
      });
    }

    // Feature #6: Mid-Day Speed Drop Detection (>= 35% drop from peak hour to latest active hour)
    let speedDropAlert: string | null = null;
    if (nonZeroHours.length >= 2) {
      let peak = nonZeroHours[0];
      for (const h of nonZeroHours) {
        if (h.pcs > peak.pcs) peak = h;
      }
      const latest = activeSlice[maxActiveHour - 1];
      if (peak.pcs >= 20 && latest && latest.hour !== peak.hour) {
        const dropPct = Math.round(((peak.pcs - latest.pcs) / peak.pcs) * 100);
        if (dropPct >= 35) {
          speedDropAlert = `Line ${row.line} (${row.styleNo}): ${peak.hour.toUpperCase()} ${peak.pcs} pcs → ${latest.hour.toUpperCase()} ${latest.pcs} pcs (-${dropPct}% drop)`;
          speedDropAlerts.push({
            line: row.line,
            styleNo: row.styleNo,
            message: speedDropAlert,
            dropPct,
          });
        }
      }
    }

    // Feature #8: Split Line Suggestion when shortfall / low efficiency vs best line
    let splitSuggestion: string | null = null;
    if (
      bestLine &&
      bestLine.line !== row.line &&
      (projectedShortfall > 50 || (row.avgEfficiencyPct > 0 && row.avgEfficiencyPct < bestLine.avgEfficiencyPct - 18))
    ) {
      splitSuggestion = `Split ${row.styleNo} balance from Line ${row.line} (${row.avgEfficiencyPct}%) → Line ${bestLine.line} (${bestLine.avgEfficiencyPct}%)`;
      splitSuggestions.push({
        fromLine: row.line,
        toLine: bestLine.line,
        styleNo: row.styleNo,
        message: splitSuggestion,
      });
    }

    return {
      line: row.line,
      styleNo: row.styleNo,
      smv: row.smv,
      actualPcs: row.totalPcs,
      activeHours: maxActiveHour,
      remainingHours,
      runRatePerHr,
      projectedDayTotal,
      actualEffPct: row.avgEfficiencyPct,
      plannedEffPct,
      efficiencyGap,
      plannedDailyCap,
      projectedShortfall,
      realisticDaysRemaining,
      matchedOrderNo: matchedOrder?.internalOrderNo || null,
      matchedOrderId: matchedOrder ? String(matchedOrder._id) : null,
      stoppageAlert,
      speedDropAlert,
      splitSuggestion,
    };
  });

  const projectedFloorTotal = lineInsights.reduce((s, x) => s + x.projectedDayTotal, 0);

  return {
    hasData: true,
    snapshotDate: snapshot.date,
    unitName: snapshot.unitName,
    floorNo: snapshot.floorNo,
    fetchedAt: snapshot.fetchedAt,
    activeHourIndex: maxActiveHour,
    remainingHours,
    bestLine,
    stoppageAlerts,
    speedDropAlerts,
    splitSuggestions,
    lateStartAlerts,
    projectedFloorTotal,
    currentFloorTotal: snapshot.grandTotalPcs,
    floorAvgEffPct: snapshot.grandAvgEfficiencyPct,
    lineInsights,
  };
}

// Feature #1 & #3: Sync IOT-Data snapshot into ActualProduction + OrderPlanningProfile schedule (auto carry-forward!)
export async function syncIotSnapshotToActuals(opts?: { date?: string; enteredBy?: string }) {
  const filter: Record<string, any> = { status: 'ok' };
  if (opts?.date) filter.date = opts.date;

  const snapshot = await IotData.findOne(filter, { rawResponse: 0 }).sort({ fetchedAt: -1 }).lean();
  if (!snapshot || !snapshot.rows || snapshot.rows.length === 0) {
    throw new Error('No IOT-Data snapshot available to sync yet.');
  }

  const orders = await Order.find({ active: { $ne: false } }).lean();
  const orderByExact = new Map<string, any>();
  const orderByClean = new Map<string, any>();
  for (const o of orders) {
    orderByExact.set(String(o.styleNo).toUpperCase().trim(), o);
    orderByClean.set(cleanStyleCode(o.styleNo), o);
  }

  const syncedOrders: Array<{ orderNo: string; styleNo: string; line: string; actualQty: number; shortfallCarried: number }> = [];
  const unmatchedStyles: Array<{ line: string; styleNo: string; totalPcs: number }> = [];

  for (const row of snapshot.rows as IIotRow[]) {
    const exactKey = String(row.styleNo).toUpperCase().trim();
    const order = orderByExact.get(exactKey) || orderByClean.get(cleanStyleCode(row.styleNo)) || null;
    if (!order) {
      unmatchedStyles.push({ line: row.line, styleNo: row.styleNo, totalPcs: row.totalPcs });
      continue;
    }

    const profile = await OrderPlanningProfile.findOne({ orderId: order._id });
    const baseDaily = Number(profile?.sewingPlan?.dailyCapacity) || 600;
    const sched = (profile?.sewingPlan?.schedule || []) as Array<{
      date: string;
      targetQty: number;
      actualQty: number;
      balance: number;
    }>;
    const todayEntry = sched.find((d) => d.date === snapshot.date);
    const plannedQty = Number(todayEntry?.targetQty) || baseDaily;
    const dailyVariance = row.totalPcs - plannedQty;
    const achievementPct = plannedQty > 0 ? Number(((row.totalPcs / plannedQty) * 100).toFixed(1)) : null;

    // Upsert ActualProduction entry for (orderId, date, Sewing)
    await ActualProduction.findOneAndUpdate(
      { orderId: order._id, date: snapshot.date, processType: 'Sewing' },
      {
        $set: {
          factoryId: order.factoryId,
          lineName: `Line ${row.line}`,
          plannedQty,
          actualQty: row.totalPcs,
          rejectedQty: 0,
          dailyVariance,
          achievementPct,
          remarks: `Auto-synced from Factovize IoT (${row.avgEfficiencyPct}% eff)`,
          enteredBy: opts?.enteredBy || 'Factovize IoT Sync',
        },
      },
      { upsert: true, new: true }
    );

    // Sync into OrderPlanningProfile sewing schedule & auto carry-forward shortfall!
    let shortfallCarried = 0;
    if (profile && profile.sewingPlan) {
      const nextSched = sched.map((d) => ({ ...d }));
      const idx = nextSched.findIndex((d) => d.date === snapshot.date);
      if (idx >= 0) {
        nextSched[idx].actualQty = row.totalPcs;
        nextSched[idx].balance = Math.max(0, (Number(nextSched[idx].targetQty) || 0) - row.totalPcs);
        shortfallCarried = nextSched[idx].balance;
        if (shortfallCarried > 0 && row.totalPcs > 0) {
          if (idx + 1 < nextSched.length) {
            nextSched[idx + 1].targetQty = (Number(nextSched[idx + 1].targetQty) || baseDaily) + shortfallCarried;
            nextSched[idx + 1].balance = Math.max(0, nextSched[idx + 1].targetQty - (Number(nextSched[idx + 1].actualQty) || 0));
          } else {
            nextSched.push({
              date: nextWorkingDate(snapshot.date),
              targetQty: shortfallCarried,
              actualQty: 0,
              balance: shortfallCarried,
            });
          }
        }
        profile.sewingPlan.schedule = nextSched;
        profile.markModified('sewingPlan');
        await profile.save();
      }
    }

    syncedOrders.push({
      orderNo: order.internalOrderNo,
      styleNo: order.styleNo,
      line: row.line,
      actualQty: row.totalPcs,
      shortfallCarried,
    });
  }

  return {
    snapshotDate: snapshot.date,
    syncedCount: syncedOrders.length,
    syncedOrders,
    unmatchedStyles,
  };
}
