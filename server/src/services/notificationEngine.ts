import { Order } from '../models/Order';
import { OrderPlanningProfile } from '../models/OrderPlanningProfile';
import { SewingLine } from '../models/SewingLine';
import { AuditLog } from '../models/AuditLog';
import { NotificationRule, INotificationRule } from '../models/NotificationRule';
import { NotificationAck } from '../models/NotificationAck';
import { StyleChangeoverLog } from '../models/StyleChangeoverLog';
import { computeIotInsights } from './iotAnalytics';

export const DEFAULT_NOTIFICATION_RULES: Array<Omit<Partial<INotificationRule>, '_id'>> = [
  {
    ruleKey: 'SHIPMENT_MISS',
    title: 'Shipment / Delivery Date Miss',
    category: 'Executive',
    severity: 'critical',
    channel: 'push',
    enabled: true,
    thresholdValue: 1,
    thresholdUnit: 'days late',
    recipients: ['MD / CEO / ED', 'PPC Manager', 'Merchandising / T&A'],
    description: 'Projected sewing end date misses order shipment date by at least the configured days.',
  },
  {
    ruleKey: 'LINE_STOPPAGE',
    title: 'Line Stoppage / Zero IoT Output',
    category: 'Production',
    severity: 'critical',
    channel: 'push',
    enabled: true,
    thresholdValue: 2,
    thresholdUnit: 'hours',
    recipients: ['MD / CEO / ED', 'PPC Manager', 'Sewing Supervisor', 'Maintenance'],
    description: 'Running sewing line produces 0 pcs in consecutive hourly IoT snapshots.',
  },
  {
    ruleKey: 'OUTPUT_DROP',
    title: 'Major Output / Efficiency Drop',
    category: 'Production',
    severity: 'warning',
    channel: 'push',
    enabled: true,
    thresholdValue: 20,
    thresholdUnit: '% drop',
    recipients: ['MD / CEO / ED', 'PPC Manager', 'Sewing Supervisor', 'IE / Technical'],
    description: 'Hourly run-rate drops sharply mid-shift compared to earlier peak hour.',
  },
  {
    ruleKey: 'TNA_DELAY',
    title: 'T&A Vendor Stage Delay (Fabric / VAP / Emb)',
    category: 'T&A',
    severity: 'critical',
    channel: 'push',
    enabled: true,
    thresholdValue: 1,
    thresholdUnit: 'days overdue',
    recipients: ['MD / CEO / ED', 'Merchandising / T&A', 'PPC Manager', 'Stores / Fabric'],
    description: 'Fabric, VAP/Print, Embroidery, or Wash stage marked Not Received or overdue past planned date.',
  },
  {
    ruleKey: 'CUTTING_STARVATION',
    title: 'Cutting Starvation Risk vs Sewing',
    category: 'Cutting',
    severity: 'critical',
    channel: 'push',
    enabled: true,
    thresholdValue: 0,
    thresholdUnit: 'days buffer',
    recipients: ['Cutting Dept', 'PPC Manager', 'Sewing Supervisor'],
    description: 'Planned cutting completion finishes after the scheduled sewing start date.',
  },
  {
    ruleKey: 'SEWING_LATE_START',
    title: 'Sewing Line Late Start / Not Started',
    category: 'Production',
    severity: 'warning',
    channel: 'in_app',
    enabled: true,
    thresholdValue: 1,
    thresholdUnit: 'days',
    recipients: ['PPC Manager', 'Sewing Supervisor'],
    description: 'Order planned start date has passed without recorded production start.',
  },
  {
    ruleKey: 'MATERIAL_HOLD',
    title: '4M Material / Fabric Shortage Hold',
    category: 'Stores',
    severity: 'critical',
    channel: 'push',
    enabled: true,
    thresholdValue: 1,
    thresholdUnit: 'items',
    recipients: ['MD / CEO / ED', 'Stores / Fabric', 'Merchandising / T&A', 'PPC Manager'],
    description: 'Order held from starting due to missing fabric, trims, or pending approval.',
  },
  {
    ruleKey: 'MISSING_OB_SMV',
    title: 'Order Missing OB / SMV Value',
    category: 'IE / Technical',
    severity: 'warning',
    channel: 'in_app',
    enabled: true,
    thresholdValue: 0,
    thresholdUnit: 'min',
    recipients: ['IE / Technical', 'PPC Manager'],
    description: 'Active order has no saved OB&TC chart or total SMV is 0 min.',
  },
  {
    ruleKey: 'MANPOWER_GAP',
    title: 'Line Manpower Shortage Gap',
    category: 'HR',
    severity: 'warning',
    channel: 'in_app',
    enabled: true,
    thresholdValue: 2,
    thresholdUnit: 'operators',
    recipients: ['HR / Admin', 'PPC Manager', 'Sewing Supervisor'],
    description: 'Assigned sewing line reports operator shortage below required headcount.',
  },
  {
    ruleKey: 'UPCOMING_DISPATCH',
    title: 'Upcoming Shipment Countdown',
    category: 'Quality',
    severity: 'info',
    channel: 'digest',
    enabled: true,
    thresholdValue: 7,
    thresholdUnit: 'days',
    recipients: ['Quality / Dispatch', 'Merchandising / T&A', 'PPC Manager'],
    description: 'Orders with shipment date due within the next configured days.',
  },
  {
    ruleKey: 'GOVERNANCE_CHANGE',
    title: 'Order Deleted / Plan Override Audit',
    category: 'Executive',
    severity: 'warning',
    channel: 'push',
    enabled: true,
    thresholdValue: 1,
    thresholdUnit: 'events',
    recipients: ['MD / CEO / ED', 'PPC Manager'],
    description: 'High-impact governance actions such as deleting an order or unlocking a locked plan.',
  },
  {
    ruleKey: 'DAILY_DIGEST',
    title: 'MD / CEO / ED Daily Summary Digest',
    category: 'Executive',
    severity: 'info',
    channel: 'digest',
    enabled: true,
    thresholdValue: 1,
    thresholdUnit: 'daily',
    digestTime: '18:30',
    recipients: ['MD / CEO / ED', 'PPC Manager'],
    description: 'Scheduled 1-page executive digest summarizing OTD %, delayed orders, lines, and T&A risks.',
  },
  {
    ruleKey: 'STYLE_COMPLETED',
    title: 'Style Completed on Sewing Line',
    category: 'Production',
    severity: 'info',
    channel: 'push',
    enabled: true,
    thresholdValue: 100,
    thresholdUnit: '% completed',
    recipients: ['Sewing Supervisor', 'PPC Manager', 'Quality / Dispatch', 'MD / CEO / ED'],
    description: 'Style reached 100% order qty or was manually marked completed on a line.',
  },
  {
    ruleKey: 'STYLE_CHANGEOVER',
    title: 'Style Changeover Detected on Line',
    category: 'Production',
    severity: 'warning',
    channel: 'push',
    enabled: true,
    thresholdValue: 1,
    thresholdUnit: 'events',
    recipients: ['Sewing Supervisor', 'PPC Manager', 'IE / Technical', 'Cutting Dept', 'Maintenance'],
    description: 'Line switched from outgoing style to incoming style; schedule auto-updated with Day 1 ramp-up.',
  },
  {
    ruleKey: 'LEAD_TIME_RISK',
    title: 'Confirmed Style Lead-Time Cannot Be Met',
    category: 'Executive',
    severity: 'critical',
    channel: 'push',
    enabled: true,
    thresholdValue: 1,
    thresholdUnit: 'days short',
    recipients: ['MD / CEO / ED', 'PPC Manager', 'Merchandising / T&A'],
    description: 'Confirmed style lead time (incl. Preparation & Auto Machine Setup) exceeds available working days before shipment.',
  },
];

export async function ensureNotificationRules(tenantId = 'default'): Promise<any[]> {
  const existing = await NotificationRule.find({ tenantId }).sort({ category: 1, title: 1 }).lean();
  const existingKeys = new Set(existing.map((r) => r.ruleKey));
  const missing = DEFAULT_NOTIFICATION_RULES.filter((d) => !existingKeys.has(String(d.ruleKey)));
  if (missing.length > 0) {
    await NotificationRule.insertMany(
      missing.map((m) => ({
        ...m,
        tenantId,
      })),
      { ordered: false }
    ).catch(() => {});
    return NotificationRule.find({ tenantId }).sort({ category: 1, title: 1 }).lean();
  }
  return existing;
}

export interface LiveAlertItem {
  alertKey: string;
  ruleKey: string;
  title: string;
  message: string;
  severity: 'critical' | 'warning' | 'info';
  channel: 'push' | 'digest' | 'in_app';
  recipients: string[];
  orderNo?: string;
  styleNo?: string;
  buyerName?: string;
  modulePath: string;
  moduleLabel: string;
  createdAt: string;
  isRead: boolean;
}

function workDayDiff(fromIso: string, toIso: string): number {
  if (!fromIso || !toIso) return 0;
  const from = new Date(`${fromIso}T00:00:00Z`);
  const to = new Date(`${toIso}T00:00:00Z`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from.getTime() === to.getTime()) return 0;
  const step = to > from ? 1 : -1;
  let count = 0;
  const cur = new Date(from.getTime());
  let guard = 0;
  while (cur.toISOString().slice(0, 10) !== to.toISOString().slice(0, 10) && guard < 400) {
    cur.setUTCDate(cur.getUTCDate() + step);
    if (cur.getUTCDay() !== 0) count += step;
    guard++;
  }
  return count;
}

export function buildPushPayloadPreview(alert: LiveAlertItem) {
  return {
    notification: {
      title: `[${alert.severity.toUpperCase()}] ${alert.title}`,
      body: alert.message,
    },
    data: {
      alertKey: alert.alertKey,
      ruleKey: alert.ruleKey,
      severity: alert.severity,
      orderNo: alert.orderNo || '',
      styleNo: alert.styleNo || '',
      route: alert.modulePath,
    },
    targets: {
      recipients: alert.recipients,
      channel: 'fcm_android_high_priority',
    },
    status: 'queued_ready_for_fcm',
  };
}

export async function buildNotificationsAndDigest(tenantId = 'default', userId?: string) {
  const today = new Date().toISOString().slice(0, 10);
  const rules = await ensureNotificationRules(tenantId);
  const ruleMap = new Map<string, any>(rules.map((r) => [r.ruleKey, r]));

  const orderFilter: Record<string, any> = { active: { $ne: false } };
  if (tenantId && tenantId !== 'default') {
    orderFilter.tenantId = tenantId;
  } else {
    orderFilter.$or = [{ tenantId: 'default' }, { tenantId: { $exists: false } }, { tenantId: null }];
  }

  const [orders, profiles, lines, recentLogs, acks, iot, changeoverLogs] = await Promise.all([
    Order.find(orderFilter).sort({ shipmentDate: 1 }).lean(),
    OrderPlanningProfile.find({}).lean(),
    SewingLine.find({ active: { $ne: false } }).lean(),
    AuditLog.find({}).sort({ createdAt: -1 }).limit(30).lean(),
    userId ? NotificationAck.find({ userId }).lean() : Promise.resolve([]),
    computeIotInsights().catch(() => ({
      hasData: false,
      snapshotDate: null,
      fetchedAt: null,
      activeHourIndex: 0,
      bestLine: null,
      stoppageAlerts: [],
      speedDropAlerts: [],
      splitSuggestions: [],
      projectedFloorTotal: 0,
      lineInsights: [],
    })),
    StyleChangeoverLog.find({ tenantId }).sort({ createdAt: -1 }).limit(15).lean().catch(() => []),
  ]);

  const ackSet = new Set(acks.map((a: any) => String(a.alertKey)));
  const profileMap = new Map<string, any>(profiles.map((p: any) => [String(p.orderId), p]));

  const alerts: LiveAlertItem[] = [];
  const pushAlert = (
    ruleKey: string,
    alertKey: string,
    message: string,
    extra: Partial<Pick<LiveAlertItem, 'orderNo' | 'styleNo' | 'buyerName' | 'modulePath' | 'moduleLabel' | 'createdAt'>>
  ) => {
    const rule = ruleMap.get(ruleKey);
    if (!rule || !rule.enabled) return;
    alerts.push({
      alertKey,
      ruleKey,
      title: rule.title,
      message,
      severity: rule.severity,
      channel: rule.channel,
      recipients: rule.recipients || [],
      orderNo: extra.orderNo,
      styleNo: extra.styleNo,
      buyerName: extra.buyerName,
      modulePath: extra.modulePath || '/alerts',
      moduleLabel: extra.moduleLabel || 'Alerts',
      createdAt: extra.createdAt || new Date().toISOString(),
      isRead: ackSet.has(alertKey),
    });
  };

  let onTimeOrders = 0;
  let atRiskOrders = 0;
  let delayedOrders = 0;
  let waitingOrders = 0;
  let delayedTnaStages = 0;
  let pendingObOrders = 0;
  let totalOrderQty = 0;
  const activeLineIds = new Set<string>();
  const topDelayedOrders: any[] = [];
  const upcomingShipments7d: any[] = [];

  for (const o of orders) {
    const p = profileMap.get(String(o._id));
    const qty = Number(o.totalQuantity) || 0;
    totalOrderQty += qty;

    const sp = p?.sewingPlan;
    const cp = p?.cuttingPlan;
    const shipDate = o.shipmentDate || o.requiredDeliveryDate || '';

    // Active / waiting line stats
    if (sp?.sewingLineId && sp?.plannedStartDate) {
      activeLineIds.add(String(sp.sewingLineId));
    } else if (sp?.sewingLineName && sp?.plannedStartDate) {
      activeLineIds.add(String(sp.sewingLineName));
    } else {
      waitingOrders += 1;
    }

    // 0. Style Confirmation Lead-Time Risk
    const sc: any = (o as any).styleConfirmation;
    if (sc?.confirmed && sc.canMeetLeadTime === false) {
      pushAlert(
        'LEAD_TIME_RISK',
        `LEAD_TIME_RISK:${o.internalOrderNo}:${sc.totalRequiredDays}`,
        `${o.internalOrderNo} (${o.styleNo}, ${o.buyerName}) needs ${sc.totalRequiredDays}d (Prep: ${sc.prepApplicable ? `${sc.prepLeadDays}d` : 'N/A'}, Auto-MC: ${sc.autoMachineApplicable ? `${sc.autoMachineLeadDays}d` : 'N/A'}) vs ${sc.availableWorkDays}d available — ${sc.shortfallDays}d short! Escalated to ${sc.escalationLevel}.`,
        {
          orderNo: o.internalOrderNo,
          styleNo: o.styleNo,
          buyerName: o.buyerName,
          modulePath: '/orders',
          moduleLabel: 'Orders',
        }
      );
    }

    // 1. Missing OB / SMV
    const smv = Number(p?.totalSmv) || 0;
    if (!p || smv <= 0) {
      pendingObOrders += 1;
      pushAlert(
        'MISSING_OB_SMV',
        `MISSING_OB_SMV:${o.internalOrderNo}`,
        `${o.internalOrderNo} (${o.styleNo}) has no saved OB/SMV (0 min). IE team action needed.`,
        {
          orderNo: o.internalOrderNo,
          styleNo: o.styleNo,
          buyerName: o.buyerName,
          modulePath: '/planning-management',
          moduleLabel: 'Planning Mgmt',
        }
      );
    }

    // 2. Delivery Miss / Tight Buffer
    const sewEnd = sp?.plannedEndDate || '';
    const buf = sewEnd && shipDate ? workDayDiff(sewEnd, shipDate) : null;
    const missThresh = Math.max(1, Number(ruleMap.get('SHIPMENT_MISS')?.thresholdValue ?? 1));
    if (buf !== null && buf < 0) {
      const delayDays = Math.abs(buf);
      delayedOrders += 1;
      topDelayedOrders.push({
        orderNo: o.internalOrderNo,
        styleNo: o.styleNo,
        buyerName: o.buyerName,
        qty,
        line: sp?.sewingLineName || 'Unassigned',
        sewEnd,
        shipDate,
        delayDays,
        reason: `Sewing finishes ${delayDays} working day(s) after shipment`,
      });
      if (delayDays >= missThresh) {
        pushAlert(
          'SHIPMENT_MISS',
          `SHIPMENT_MISS:${o.internalOrderNo}:${sewEnd}`,
          `${o.internalOrderNo} (${o.styleNo}, ${o.buyerName}) finishes ${sewEnd} vs Ship ${shipDate} — ${delayDays}d late!`,
          {
            orderNo: o.internalOrderNo,
            styleNo: o.styleNo,
            buyerName: o.buyerName,
            modulePath: '/production',
            moduleLabel: 'Production',
          }
        );
      }
    } else if (buf !== null && buf <= 2) {
      atRiskOrders += 1;
      onTimeOrders += 1;
    } else {
      onTimeOrders += 1;
    }

    // 3. Cutting Starvation Risk
    if (cp?.cuttingEndDate && sp?.plannedStartDate) {
      const cutBuf = workDayDiff(cp.cuttingEndDate, sp.plannedStartDate);
      const cutThresh = Number(ruleMap.get('CUTTING_STARVATION')?.thresholdValue ?? 0);
      if (cutBuf < cutThresh) {
        pushAlert(
          'CUTTING_STARVATION',
          `CUTTING_STARVATION:${o.internalOrderNo}:${cp.cuttingEndDate}`,
          `${o.internalOrderNo} (${o.styleNo}) Cutting ends ${cp.cuttingEndDate} after Sewing start ${sp.plannedStartDate} (${Math.abs(cutBuf)}d behind).`,
          {
            orderNo: o.internalOrderNo,
            styleNo: o.styleNo,
            buyerName: o.buyerName,
            modulePath: '/cutting-board',
            moduleLabel: 'Cutting Board',
          }
        );
      }
    }

    // 4. Sewing Late Start
    if (sp?.plannedStartDate && sp.plannedStartDate < today) {
      const hasAnyActual = (sp.schedule || []).some((r: any) => (Number(r.actualQty) || 0) > 0);
      const daysLate = workDayDiff(sp.plannedStartDate, today);
      const lateStartThresh = Math.max(1, Number(ruleMap.get('SEWING_LATE_START')?.thresholdValue ?? 1));
      if (!hasAnyActual && daysLate >= lateStartThresh && (sp.plannedEndDate || '') >= today) {
        pushAlert(
          'SEWING_LATE_START',
          `SEWING_LATE_START:${o.internalOrderNo}:${sp.plannedStartDate}`,
          `${o.internalOrderNo} (${o.styleNo}) on ${sp.sewingLineName || 'Line'} was planned ${sp.plannedStartDate} — no actual output yet (+${daysLate}d).`,
          {
            orderNo: o.internalOrderNo,
            styleNo: o.styleNo,
            buyerName: o.buyerName,
            modulePath: '/production',
            moduleLabel: 'Production',
          }
        );
      }
    }

    // 5. Manpower Gap
    const mpGap = Number(sp?.manpowerShortage) || 0;
    const mpThresh = Math.max(1, Number(ruleMap.get('MANPOWER_GAP')?.thresholdValue ?? 2));
    if (mpGap >= mpThresh) {
      pushAlert(
        'MANPOWER_GAP',
        `MANPOWER_GAP:${o.internalOrderNo}`,
        `${o.internalOrderNo} (${sp?.sewingLineName || 'Line'}) reports ${mpGap} operator shortage.`,
        {
          orderNo: o.internalOrderNo,
          styleNo: o.styleNo,
          buyerName: o.buyerName,
          modulePath: '/planning-management',
          moduleLabel: 'Planning Mgmt',
        }
      );
    }

    // 6. T&A Vendor Delays
    if (p?.hasCustomTna && Array.isArray(p.customTnaStages)) {
      const tnaThresh = Math.max(1, Number(ruleMap.get('TNA_DELAY')?.thresholdValue ?? 1));
      for (const st of p.customTnaStages) {
        const isNotRec = st.status === 'Not Received';
        const isOverdue =
          st.status !== 'Received' && Boolean(st.plannedReceiveDate) && st.plannedReceiveDate < today;
        if (isNotRec || isOverdue) {
          delayedTnaStages += 1;
          const late = st.plannedReceiveDate ? Math.max(1, workDayDiff(st.plannedReceiveDate, today)) : 1;
          if (isNotRec || late >= tnaThresh) {
            pushAlert(
              'TNA_DELAY',
              `TNA_DELAY:${o.internalOrderNo}:${st.stageId || st.stageName}`,
              `${o.internalOrderNo} (${o.styleNo}) — "${st.stageName}" (${st.vendorName || 'Vendor'}) ${isNotRec ? 'marked Not Received' : `overdue ${late}d (Plan ${st.plannedReceiveDate})`}${st.remarks ? ` · ${st.remarks}` : ''}.`,
              {
                orderNo: o.internalOrderNo,
                styleNo: o.styleNo,
                buyerName: o.buyerName,
                modulePath: '/ta-calendar',
                moduleLabel: 'T&A',
              }
            );
          }
        }
      }
    }

    // 7. Upcoming Shipments Countdown
    if (shipDate) {
      const calDays = Math.round(
        (new Date(`${shipDate}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86400000
      );
      const dispThresh = Math.max(1, Number(ruleMap.get('UPCOMING_DISPATCH')?.thresholdValue ?? 7));
      if (calDays >= 0 && calDays <= dispThresh) {
        upcomingShipments7d.push({
          orderNo: o.internalOrderNo,
          styleNo: o.styleNo,
          buyerName: o.buyerName,
          qty,
          shipDate,
          daysLeft: calDays,
          line: sp?.sewingLineName || 'Unassigned',
        });
        pushAlert(
          'UPCOMING_DISPATCH',
          `UPCOMING_DISPATCH:${o.internalOrderNo}:${shipDate}`,
          `${o.internalOrderNo} (${o.styleNo}, ${qty.toLocaleString()} pcs) ships in ${calDays} day(s) (${shipDate}).`,
          {
            orderNo: o.internalOrderNo,
            styleNo: o.styleNo,
            buyerName: o.buyerName,
            modulePath: '/orders',
            moduleLabel: 'Orders',
          }
        );
      }
    }
  }

  // 8. Live IoT Stoppage & Speed Drop Alerts
  for (const s of iot.stoppageAlerts || []) {
    pushAlert(
      'LINE_STOPPAGE',
      `LINE_STOPPAGE:${s.line}:${iot.snapshotDate || today}`,
      `${s.line} (${s.styleNo || 'No Style'}) — ${s.message}`,
      {
        styleNo: s.styleNo,
        modulePath: '/actuals',
        moduleLabel: 'Actuals (IoT)',
      }
    );
  }
  const dropThresh = Number(ruleMap.get('OUTPUT_DROP')?.thresholdValue ?? 20);
  for (const d of iot.speedDropAlerts || []) {
    if ((Number(d.dropPct) || 0) >= dropThresh) {
      pushAlert(
        'OUTPUT_DROP',
        `OUTPUT_DROP:${d.line}:${iot.snapshotDate || today}`,
        `${d.line} (${d.styleNo || ''}) — ${d.message}`,
        {
          styleNo: d.styleNo,
          modulePath: '/actuals',
          moduleLabel: 'Actuals (IoT)',
        }
      );
    }
  }

  // 9. Recent Governance / Audit Events (Deletions, Unlocks, Locks)
  const governanceEvents: any[] = [];
  for (const log of recentLogs) {
    const act = String(log.action || '').toUpperCase();
    const isGov =
      act.includes('DELETE') || act.includes('UNLOCK') || act.includes('REMOVE') || act.includes('UNSCHEDULE');
    if (isGov) {
      governanceEvents.push({
        id: String(log._id),
        userName: log.userName,
        userRole: log.userRole,
        action: log.action,
        summary: log.summary,
        createdAt: log.createdAt ? new Date(log.createdAt).toISOString() : today,
      });
      if (governanceEvents.length <= 6) {
        pushAlert(
          'GOVERNANCE_CHANGE',
          `GOVERNANCE_CHANGE:${String(log._id)}`,
          `${log.userName} (${log.userRole}): ${log.summary}`,
          {
            modulePath: '/history',
            moduleLabel: 'History',
            createdAt: log.createdAt ? new Date(log.createdAt).toISOString() : new Date().toISOString(),
          }
        );
      }
    }
  }

  // 10. Style Completions & Changeovers
  for (const ch of changeoverLogs as any[]) {
    if (ch.eventType === 'changeover') {
      pushAlert(
        'STYLE_CHANGEOVER',
        `STYLE_CHANGEOVER:${String(ch._id)}`,
        `${ch.lineName}: ${ch.fromStyleNo || '?'} (${ch.fromOutcome || 'Completed'}${ch.remainingQty > 0 ? ` · ${ch.remainingQty} left` : ''}) → ${ch.toStyleNo || '?'} [${ch.source === 'iot' ? 'IoT Auto' : 'Manual'}]`,
        {
          orderNo: ch.toOrderNo || ch.fromOrderNo,
          styleNo: ch.toStyleNo || ch.fromStyleNo,
          buyerName: ch.toBuyerName || ch.fromBuyerName,
          modulePath: '/actuals',
          moduleLabel: 'Actuals',
          createdAt: ch.createdAt ? new Date(ch.createdAt).toISOString() : new Date().toISOString(),
        }
      );
    } else {
      pushAlert(
        'STYLE_COMPLETED',
        `STYLE_COMPLETED:${String(ch._id)}`,
        `${ch.lineName}: ${ch.fromOrderNo || ''} (${ch.fromStyleNo || ''}) ${ch.fromOutcome === 'Partial' ? `Partial (${ch.remainingQty} left)` : 'Completed 100%'}`,
        {
          orderNo: ch.fromOrderNo,
          styleNo: ch.fromStyleNo,
          buyerName: ch.fromBuyerName,
          modulePath: '/actuals',
          moduleLabel: 'Actuals',
          createdAt: ch.createdAt ? new Date(ch.createdAt).toISOString() : new Date().toISOString(),
        }
      );
    }
  }

  // Sort alerts: Critical -> Warning -> Info, then unread first
  const sevRank: Record<string, number> = { critical: 0, warning: 1, info: 2 };
  alerts.sort(
    (a, b) =>
      sevRank[a.severity] - sevRank[b.severity] ||
      Number(a.isRead) - Number(b.isRead) ||
      String(b.createdAt).localeCompare(String(a.createdAt))
  );

  // Department alert load counts
  const departmentCounts: Record<string, { total: number; critical: number; unread: number }> = {};
  for (const a of alerts) {
    for (const r of a.recipients) {
      if (!departmentCounts[r]) departmentCounts[r] = { total: 0, critical: 0, unread: 0 };
      departmentCounts[r].total += 1;
      if (a.severity === 'critical') departmentCounts[r].critical += 1;
      if (!a.isRead) departmentCounts[r].unread += 1;
    }
  }

  topDelayedOrders.sort((a, b) => b.delayDays - a.delayDays);
  upcomingShipments7d.sort((a, b) => a.daysLeft - b.daysLeft);

  const totalOrders = orders.length;
  const otdPct = totalOrders > 0 ? Math.round(((totalOrders - delayedOrders) / totalOrders) * 100) : 100;
  const criticalCount = alerts.filter((a) => a.severity === 'critical').length;
  const unreadCount = alerts.filter((a) => !a.isRead).length;
  const unreadCriticalCount = alerts.filter((a) => a.severity === 'critical' && !a.isRead).length;

  return {
    generatedAt: new Date().toISOString(),
    snapshotDate: today,
    kpis: {
      totalOrders,
      totalOrderQty,
      onTimeOrders,
      atRiskOrders,
      delayedOrders,
      otdPct,
      activeLines: activeLineIds.size,
      totalLines: lines.length,
      waitingOrders,
      delayedTnaStages,
      pendingObOrders,
      criticalCount,
      unreadCount,
      unreadCriticalCount,
      iotHasData: iot.hasData,
      iotProjectedTotal: iot.projectedFloorTotal || 0,
    },
    departmentCounts,
    topDelayedOrders: topDelayedOrders.slice(0, 8),
    upcomingShipments7d: upcomingShipments7d.slice(0, 8),
    recentGovernanceEvents: governanceEvents.slice(0, 8),
    alerts,
    pushQueuePreview: alerts
      .filter((a) => a.channel === 'push' && !a.isRead)
      .slice(0, 10)
      .map(buildPushPayloadPreview),
  };
}
