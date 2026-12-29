import React, { useMemo, useState } from 'react';
import {
  Card,
  Input,
  InputNumber,
  Button,
  Space,
  Tag,
  Modal,
  Select,
  Switch,
  Slider,
  Alert,
  Typography,
  Spin,
  message,
  Popconfirm,
  Drawer,
  Table,
  Row,
  Col,
  Statistic,
  Segmented,
} from 'antd';
import {
  SearchOutlined,
  ThunderboltOutlined,
  DeleteOutlined,
  PlusOutlined,
  SaveOutlined,
  AppstoreOutlined,
  WarningOutlined,
  CheckCircleOutlined,
  CloseOutlined,
  TableOutlined,
  PrinterOutlined,
  FileExcelOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, TableExportPayload } from '../api';
import { useAuth } from '../context/AuthContext';
import { ExcelSheetPage } from './ExcelSheetPage';
import { LinePlanSheetView } from '../components/LinePlanSheetView';
import { PageExportButtons } from '../components/PageExportButtons';

const DARK_STYLE_PALETTE = [
  '#1E3A8A', // Deep Navy Blue
  '#065F46', // Deep Emerald Green
  '#581C87', // Deep Royal Purple
  '#7C2D12', // Deep Burnt Rust
  '#155E75', // Deep Ocean Teal
  '#831843', // Deep Berry Maroon
  '#312E81', // Deep Indigo
  '#14532D', // Deep Forest Green
  '#713F12', // Deep Bronze Amber
  '#1F2937', // Deep Charcoal Slate
  '#4C1D95', // Deep Violet
  '#0C4A6E', // Deep Steel Blue
  '#881337', // Deep Crimson Wine
  '#365314', // Deep Olive Moss
  '#3F3F46', // Deep Graphite
  '#6B21A8', // Deep Plum
];

function getStyleDarkColor(styleKey: string): string {
  const s = String(styleKey || 'default').toUpperCase();
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  return DARK_STYLE_PALETTE[hash % DARK_STYLE_PALETTE.length];
}

interface AlarmState {
  order: any;
  attemptedLine: any;
  attemptedStart: string;
  projectedEnd: string;
  durationDays: number;
  daysUntilDelivery: number;
  bufferDays: number;
  riskPct: number;
  alternativeLines: Array<{ line: any; projectedEnd: string; bufferDays: number; cap: number }>;
}

export const ProductionPage: React.FC = () => {
  const { selectedFactoryId } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [dockSearch, setDockSearch] = useState('');
  const [ganttSearch, setGanttSearch] = useState('');
  const [ganttLineFilter, setGanttLineFilter] = useState<string>('');
  const [ganttBuyerFilter, setGanttBuyerFilter] = useState<string>('');
  const [ganttStatusFilter, setGanttStatusFilter] = useState<string>('');
  const [ganttDateFrom, setGanttDateFrom] = useState<string>('');
  const [ganttDateTo, setGanttDateTo] = useState<string>('');
  const [lineCaps, setLineCaps] = useState<Record<string, number>>({});
  const [dragPayload, setDragPayload] = useState<{ order: any; dailyCapacity: number } | null>(null);
  const [dragOverCell, setDragOverCell] = useState<{ lineId: string; dateIso: string } | null>(null);
  const [editingBar, setEditingBar] = useState<any | null>(null);
  const [alarm, setAlarm] = useState<AlarmState | null>(null);
  const [overlapWarn, setOverlapWarn] = useState<{
    order: any;
    targetLine: any;
    attemptedStart: string;
    cap: number;
    clashingBar: any;
    nextFreeDate: string;
  } | null>(null);
  const [splitKeepQty, setSplitKeepQty] = useState<number>(0);
  const [splitTargetLineId, setSplitTargetLineId] = useState<string>('');
  const [splitStartDate, setSplitStartDate] = useState<string>('');

  // Connection #7: What-If Simulation state (never mutates DB!)
  const [whatIfMode, setWhatIfMode] = useState(false);
  const [simExtraOps, setSimExtraOps] = useState(0);
  const [simOvertimeHrs, setSimOvertimeHrs] = useState(0);

  // Quick View (Production Mirror Drawer) state
  const [quickViewOpen, setQuickViewOpen] = useState(false);
  const [lateAlertsOpen, setLateAlertsOpen] = useState(false);
  const [quickViewMode, setQuickViewMode] = useState<'lineplan' | 'excel' | 'summary'>('lineplan');
  const [quickViewFilter, setQuickViewFilter] = useState<'all' | 'active' | 'risk' | 'idle'>('all');
  const [quickViewSearch, setQuickViewSearch] = useState('');

  // Live Factovize IoT insights for Actual Output Today & Live Eff% inside Quick View
  const { data: iotInsights } = useQuery({
    queryKey: ['iot-insights-production'],
    enabled: quickViewOpen && quickViewMode === 'summary',
    refetchInterval: 5 * 60 * 1000,
    queryFn: async () => (await api.get('/iot/insights')).data,
  });

  // Connection #2 & #4: Cutting Dependency / Machine Fit warnings
  const [depWarn, setDepWarn] = useState<{
    title: string;
    message: string;
    suggestedDate?: string;
    order: any;
    targetLine: any;
    startIso: string;
    cap: number;
  } | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['production-board', selectedFactoryId],
    queryFn: async () =>
      (
        await api.get('/planning-management/production-board', {
          params: { factoryId: selectedFactoryId || undefined },
        })
      ).data,
  });

  const lines: any[] = data?.lines || [];
  const holidays: string[] = data?.holidays || [];
  const dockOrders: any[] = data?.dockOrders || [];
  const scheduledBarsRaw: any[] = data?.scheduledBars || [];

  const holidaySet = useMemo(() => new Set(holidays), [holidays]);

  const isOffDay = (iso: string) => {
    const dt = new Date(`${iso}T00:00:00Z`);
    return dt.getUTCDay() === 0 || holidaySet.has(iso);
  };

  const addWorkingDays = (startIso: string, durationDays: number): string => {
    const cur = new Date(`${startIso}T00:00:00Z`);
    while (isOffDay(cur.toISOString().slice(0, 10))) {
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    let added = 1;
    while (added < durationDays) {
      cur.setUTCDate(cur.getUTCDate() + 1);
      if (!isOffDay(cur.toISOString().slice(0, 10))) added++;
    }
    return cur.toISOString().slice(0, 10);
  };

  const workingDayDiff = (fromIso: string, toIso: string): number => {
    if (!fromIso || !toIso) return 0;
    const from = new Date(`${fromIso}T00:00:00Z`);
    const to = new Date(`${toIso}T00:00:00Z`);
    if (from.getTime() === to.getTime()) return 0;
    const step = to > from ? 1 : -1;
    let count = 0;
    const cur = new Date(from.getTime());
    let guard = 0;
    while (cur.toISOString().slice(0, 10) !== to.toISOString().slice(0, 10) && guard < 400) {
      cur.setUTCDate(cur.getUTCDate() + step);
      if (!isOffDay(cur.toISOString().slice(0, 10))) count += step;
      guard++;
    }
    return count;
  };

  // Connection #7: Apply live What-If Simulation multipliers (client-side only, DB untouched!)
  const scheduledBars = useMemo(() => {
    if (!whatIfMode || (simExtraOps === 0 && simOvertimeHrs === 0)) return scheduledBarsRaw;
    return scheduledBarsRaw.map((bar) => {
      const baseOps = Number(bar.assignedOperators) || 25;
      const opsRatio = (baseOps + simExtraOps) / baseOps;
      const otRatio = (480 + simOvertimeHrs * 60) / 480;
      const simCap = Math.max(1, Math.round(bar.dailyCapacity * opsRatio * otRatio));
      const simDur = Math.max(1, Math.ceil(bar.totalQuantity / simCap));
      const simEnd = addWorkingDays(bar.startDate, simDur);
      const simBuf = bar.deliveryDate ? workingDayDiff(simEnd, bar.deliveryDate) : bar.bufferDays;
      const simStatus = simBuf < 0 ? 'delayed' : simBuf <= 2 ? 'tight' : 'on-time';
      return {
        ...bar,
        dailyCapacity: simCap,
        durationDays: simDur,
        endDate: simEnd,
        bufferDays: simBuf,
        status: simStatus,
        isSimulated: true,
      };
    });
  }, [scheduledBarsRaw, whatIfMode, simExtraOps, simOvertimeHrs, holidaySet]);

  const defaultExcelMonth = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const b of scheduledBars) {
      const m1 = b.startDate?.slice(0, 7);
      const m2 = b.endDate?.slice(0, 7);
      if (m1) counts[m1] = (counts[m1] || 0) + 1;
      if (m2 && m2 !== m1) counts[m2] = (counts[m2] || 0) + 1;
    }
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
    return best || '2027-01';
  }, [scheduledBars]);

  // Dynamic timeline spanning from earliest active sewing start to cover full end dates (32–65 days)
  const dates = useMemo(() => {
    const allStarts = scheduledBars.map((b) => b.startDate).filter(Boolean).sort();
    const allEnds = scheduledBars.map((b) => b.endDate).filter(Boolean).sort();
    const todayIso = new Date().toISOString().slice(0, 10);
    const startIso = allStarts[0] || todayIso;
    const latestEnd = allEnds[allEnds.length - 1] || startIso;
    const start = new Date(`${startIso}T00:00:00Z`);
    const diffDays = Math.ceil((new Date(`${latestEnd}T00:00:00Z`).getTime() - start.getTime()) / 86400000) + 5;
    const totalCols = Math.min(65, Math.max(32, diffDays));
    const arr: Array<{ iso: string; dow: string; day: string; mon: string; isOff: boolean }> = [];
    const dowNames = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
    const monNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    for (let i = 0; i < totalCols; i++) {
      const dt = new Date(start.getTime());
      dt.setUTCDate(start.getUTCDate() + i);
      const iso = dt.toISOString().slice(0, 10);
      arr.push({
        iso,
        dow: dowNames[dt.getUTCDay()],
        day: String(dt.getUTCDate()),
        mon: monNames[dt.getUTCMonth()],
        isOff: isOffDay(iso),
      });
    }
    return arr;
  }, [scheduledBars, holidaySet]);

  const scheduleMutation = useMutation({
    mutationFn: (payload: any) => api.post('/planning-management/production-board/schedule', payload),
    onSuccess: (_res, vars) => {
      message.success(
        vars.unschedule
          ? 'Moved back to Upcoming Styles Dock'
          : 'Perfectly placed! On-time schedule saved.'
      );
      queryClient.invalidateQueries({ queryKey: ['production-board'] });
      queryClient.invalidateQueries({ queryKey: ['excel-ledger'] });
      queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['cutting-board'] });
      queryClient.invalidateQueries({ queryKey: ['plans'] });
      setEditingBar(null);
      setAlarm(null);
      setOverlapWarn(null);
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not update schedule'),
  });

  const splitMutation = useMutation({
    mutationFn: (payload: any) => api.post('/planning-management/production-board/split', payload),
    onSuccess: () => {
      message.success('Order split successfully — both lines now run in parallel!');
      queryClient.invalidateQueries({ queryKey: ['production-board'] });
      queryClient.invalidateQueries({ queryKey: ['excel-ledger'] });
      queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
      setEditingBar(null);
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not split order'),
  });

  // Strict Cutting Dependency + Machine Fit + Line Overlap + Delivery Feasibility Check on Drop
  const tryPlaceOrder = (
    order: any,
    targetLine: any,
    startIso: string,
    capOverride?: number,
    skipOverlapCheck = false,
    skipDepCheck = false
  ) => {
    const cap = Math.max(1, capOverride ?? lineCaps[targetLine._id] ?? targetLine.dailyCapacity ?? 600);

    // Connection #2: Cutting -> Sewing Dependency check
    if (!skipDepCheck && order.cuttingStartDate && startIso <= order.cuttingStartDate) {
      const earliestSew = addWorkingDays(order.cuttingStartDate, 2);
      setDepWarn({
        title: 'Cutting Dependency Warning',
        message: `Cutting for ${order.styleNo} starts on ${order.cuttingStartDate}. Sewing should start at least 1 working day after cutting starts (earliest: ${earliestSew}).`,
        suggestedDate: earliestSew,
        order,
        targetLine,
        startIso,
        cap,
      });
      return;
    }

    // Connection #4: Machine Fit Check (warn if target line lacks a required machine type)
    if (!skipDepCheck && Array.isArray(order.requiredMachineTypes) && order.requiredMachineTypes.length > 0 && Array.isArray(targetLine.machineConfig) && targetLine.machineConfig.length > 0) {
      const lineTypes = targetLine.machineConfig.map((m: any) => String(m.machineType).toLowerCase());
      const missing = order.requiredMachineTypes.filter(
        (reqType: string) => !lineTypes.some((lt: string) => lt.includes(reqType.toLowerCase()) || reqType.toLowerCase().includes(lt))
      );
      if (missing.length > 0 && missing.length < order.requiredMachineTypes.length) {
        setDepWarn({
          title: `Machine Check — ${targetLine.lineCode}`,
          message: `${targetLine.name} may be missing required machine type(s): ${missing.join(', ')}. You can continue anyway or move to another line.`,
          order,
          targetLine,
          startIso,
          cap,
        });
        return;
      }
    }

    const qty = Number(order.totalQuantity) || 0;
    const durationDays = Math.max(1, Math.ceil(qty / cap));
    const projectedEnd = addWorkingDays(startIso, durationDays);

    // 1) Check Line Overlap first (prevent placing two styles on the exact same line & date!)
    if (!skipOverlapCheck) {
      const othersOnLine = scheduledBars.filter(
        (b) => b.sewingLineId === targetLine._id && b.orderId !== order.orderId
      );
      const clash = othersOnLine.find(
        (b) => startIso <= b.endDate && projectedEnd >= b.startDate
      );
      if (clash) {
        const lastEnd = othersOnLine
          .map((b) => b.endDate)
          .sort()
          .pop()!;
        const nextFreeDate = addWorkingDays(lastEnd, 2);
        setOverlapWarn({
          order,
          targetLine,
          attemptedStart: startIso,
          cap,
          clashingBar: clash,
          nextFreeDate,
        });
        return;
      }
    }

    // 2) Delivery Feasibility Check (block unfit drops & launch 3D Water-Level Alarm!)
    const delDate = order.deliveryDate;
    const bufferDays = delDate ? workingDayDiff(projectedEnd, delDate) : 10;

    if (delDate && bufferDays < 0) {
      // Blocked! Calculate days until delivery & find alternative lines that DO fit
      const daysUntilDelivery = Math.max(0, workingDayDiff(startIso, delDate) + 1);
      const delayDays = Math.abs(bufferDays);
      const riskPct = Math.min(98, Math.max(58, Math.round(55 + delayDays * 8)));

      const alternativeLines = lines
        .filter((l) => l.status === 'Active' && l._id !== targetLine._id)
        .map((l) => {
          const altCap = Math.max(1, lineCaps[l._id] ?? l.dailyCapacity ?? 600);
          const altDur = Math.max(1, Math.ceil(qty / altCap));
          const altEnd = addWorkingDays(startIso, altDur);
          const altBuf = workingDayDiff(altEnd, delDate);
          return { line: l, projectedEnd: altEnd, bufferDays: altBuf, cap: altCap };
        })
        .filter((x) => x.bufferDays >= 0)
        .sort((a, b) => b.bufferDays - a.bufferDays);

      setAlarm({
        order,
        attemptedLine: targetLine,
        attemptedStart: startIso,
        projectedEnd,
        durationDays,
        daysUntilDelivery,
        bufferDays,
        riskPct,
        alternativeLines,
      });
      return;
    }

    scheduleMutation.mutate({
      orderId: order.orderId,
      sewingLineId: targetLine._id,
      startDate: startIso,
      dailyCapacity: cap,
      totalQuantity: qty > 0 ? qty : undefined,
      assignedOperators: order.assignedOperators || targetLine.standardManpower,
    });
  };

  const filteredDock = useMemo(() => {
    const q = dockSearch.trim().toLowerCase();
    if (!q) return dockOrders;
    return dockOrders.filter((o) =>
      `${o.styleNo} ${o.internalOrderNo} ${o.buyerName} ${o.styleDescription}`.toLowerCase().includes(q)
    );
  }, [dockOrders, dockSearch]);

  const ganttBuyerOptions = useMemo(
    () => Array.from(new Set(scheduledBars.map((b) => b.buyerName).filter(Boolean))).sort().map((v) => ({ value: v, label: v })),
    [scheduledBars]
  );

  const lineLabelById = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of lines) m.set(String(l._id), `${l.lineCode} (${l.name})`);
    return m;
  }, [lines]);

  const filteredBars = useMemo(() => {
    const q = ganttSearch.trim().toLowerCase();
    return scheduledBars.filter((b) => {
      if (ganttLineFilter && String(b.sewingLineId) !== ganttLineFilter) return false;
      if (ganttBuyerFilter && b.buyerName !== ganttBuyerFilter) return false;
      if (ganttStatusFilter === 'on-time' && b.status !== 'on-time') return false;
      if (ganttStatusFilter === 'tight' && b.status !== 'tight') return false;
      if (ganttStatusFilter === 'delayed' && b.status !== 'delayed') return false;
      if (ganttStatusFilter === 'late-start' && !(Number(b.lateStartDays) > 0)) return false;
      if (ganttDateFrom && b.endDate < ganttDateFrom) return false;
      if (ganttDateTo && b.startDate > ganttDateTo) return false;
      if (!q) return true;
      return `${b.styleNo} ${b.internalOrderNo} ${b.buyerName} ${b.sewingLineName || ''}`.toLowerCase().includes(q);
    });
  }, [scheduledBars, ganttSearch, ganttLineFilter, ganttBuyerFilter, ganttStatusFilter, ganttDateFrom, ganttDateTo]);

  const visibleLines = useMemo(
    () => (ganttLineFilter ? lines.filter((l) => String(l._id) === ganttLineFilter) : lines),
    [lines, ganttLineFilter]
  );

  const hasGanttFilters = Boolean(ganttSearch || ganttLineFilter || ganttBuyerFilter || ganttStatusFilter || ganttDateFrom || ganttDateTo);

  const buildProductionExport = (): TableExportPayload => {
    const parts: string[] = [];
    if (whatIfMode) parts.push(`What-If (+${simExtraOps} ops, +${simOvertimeHrs}h OT)`);
    if (ganttSearch) parts.push(`Search: ${ganttSearch}`);
    if (ganttLineFilter) parts.push(`Line: ${lineLabelById.get(ganttLineFilter) || ganttLineFilter}`);
    if (ganttBuyerFilter) parts.push(`Buyer: ${ganttBuyerFilter}`);
    if (ganttStatusFilter) parts.push(`Status: ${ganttStatusFilter}`);
    if (ganttDateFrom || ganttDateTo) parts.push(`Dates: ${ganttDateFrom || 'Any'} to ${ganttDateTo || 'Any'}`);

    const sorted = [...filteredBars].sort(
      (a, b) =>
        String(lineLabelById.get(String(a.sewingLineId)) || '').localeCompare(
          String(lineLabelById.get(String(b.sewingLineId)) || '')
        ) || String(a.startDate).localeCompare(String(b.startDate))
    );
    const totalQty = sorted.reduce((s, b) => s + (Number(b.totalQuantity) || 0), 0);

    return {
      title: 'Production Schedule Report — Sewing',
      subtitle: whatIfMode ? 'Smart Production Planning Tool (SIMULATED PREVIEW)' : 'Smart Production Planning Tool',
      filtersSummary: parts.length > 0 ? parts.join(' · ') : 'All Scheduled Bars',
      fileName: `production-schedule-${new Date().toISOString().slice(0, 10)}`,
      columns: [
        { header: 'Line', width: 16 },
        { header: 'Order No', width: 14 },
        { header: 'Buyer', width: 11 },
        { header: 'Style No', width: 12 },
        { header: 'Qty (pcs)', width: 10, align: 'right' },
        { header: 'Cap/Day', width: 9, align: 'right' },
        { header: 'SMV', width: 7, align: 'right' },
        { header: 'Start Date', width: 11, align: 'center' },
        { header: 'End Date', width: 11, align: 'center' },
        { header: 'Days', width: 7, align: 'center' },
        { header: 'Delivery', width: 11, align: 'center' },
        { header: 'Buffer (d)', width: 9, align: 'center' },
        { header: 'Late / Ext', width: 12, align: 'center' },
        { header: 'Status', width: 11, align: 'center' },
      ],
      rows: sorted.map((b) => {
        const flags: string[] = [];
        if (Number(b.lateStartDays) > 0) flags.push(`Late +${b.lateStartDays}d`);
        if (Number(b.extendedDays) > 0) flags.push(`Ext +${b.extendedDays}d`);
        return [
          lineLabelById.get(String(b.sewingLineId)) || b.sewingLineName || '',
          b.internalOrderNo,
          b.buyerName,
          b.styleNo,
          Number(b.totalQuantity) || 0,
          Number(b.dailyCapacity) || 0,
          Number(b.totalSmv) || 0,
          b.startDate || '',
          b.endDate || '',
          Number(b.durationDays) || 0,
          b.deliveryDate || '',
          b.bufferDays ?? '',
          flags.join(', ') || '—',
          b.status === 'delayed' ? 'Delayed' : b.status === 'tight' ? 'Tight' : 'On Time',
        ];
      }),
      totalsRow: ['TOTAL', `${sorted.length} bars`, '', '', totalQty, '', '', '', '', '', '', '', '', ''],
    };
  };

  const handleAutoSchedule = (order: any) => {
    const activeLines = lines.filter((l) => l.status === 'Active');
    if (activeLines.length === 0) {
      message.warning('No active sewing lines available.');
      return;
    }
    const firstWorking = dates.find((d) => !d.isOff)?.iso || '2026-12-24';

    // Prefer a line where this order actually FITS before delivery date
    let chosenLine = activeLines[0];
    let chosenDate = firstWorking;
    let foundFit = false;

    for (const line of activeLines) {
      const lineBars = scheduledBars
        .filter((b) => b.sewingLineId === line._id)
        .sort((a, b) => a.endDate.localeCompare(b.endDate));
      const startCandidate =
        lineBars.length === 0 ? firstWorking : addWorkingDays(lineBars[lineBars.length - 1].endDate, 2);
      const cap = lineCaps[line._id] ?? line.dailyCapacity ?? 720;
      const dur = Math.max(1, Math.ceil((order.totalQuantity || 1) / cap));
      const endCandidate = addWorkingDays(startCandidate, dur);
      const buf = order.deliveryDate ? workingDayDiff(endCandidate, order.deliveryDate) : 10;
      if (buf >= 0) {
        chosenLine = line;
        chosenDate = startCandidate;
        foundFit = true;
        break;
      }
    }

    if (!foundFit) {
      tryPlaceOrder(order, chosenLine, chosenDate);
      return;
    }

    tryPlaceOrder(order, chosenLine, chosenDate);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Top Dock: Upcoming Styles Dock (Drag & Drop) */}
      <Card className="stat-card" bodyStyle={{ padding: '16px 20px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 14,
          }}
        >
          <Space size={10} align="start">
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 10,
                background: '#EFF6FF',
                color: '#2563EB',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <AppstoreOutlined style={{ fontSize: 16 }} />
            </div>
            <div>
              <Space size={8}>
                <Typography.Text strong style={{ fontSize: 15, color: '#0F172A' }}>
                  Upcoming Styles Dock (Drag &amp; Drop)
                </Typography.Text>
                <Tag color="blue" style={{ borderRadius: 999, margin: 0 }}>{filteredDock.length}</Tag>
              </Space>
              <div style={{ fontSize: 12, color: '#64748B' }}>
                Drag any style onto a line below. If it misses the delivery date, placement is blocked and a <strong>3D Risk Alarm</strong> shows buffer days &amp; alternative lines that fit.
              </div>
            </div>
          </Space>

          <Space wrap>
            <Input
              allowClear
              prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
              placeholder="Filter style, OC, buyer..."
              value={dockSearch}
              onChange={(e) => setDockSearch(e.target.value)}
              style={{ width: 220, borderRadius: 999 }}
            />
            <Button
              type="primary"
              icon={<PlusOutlined />}
              style={{ background: '#0F172A', borderColor: '#0F172A', borderRadius: 999 }}
              onClick={() => navigate('/orders')}
            >
              Quick Add Style
            </Button>
          </Space>
        </div>

        {isLoading ? (
          <div style={{ padding: 24, textAlign: 'center' }}><Spin /></div>
        ) : filteredDock.length === 0 ? (
          <div style={{ padding: '16px 0', color: '#64748B', fontSize: 13 }}>
            All orders are scheduled on the production board below.
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 12, overflowX: 'auto', paddingBottom: 4 }}>
            {filteredDock.map((o) => (
              <div
                key={o.orderId}
                draggable
                onDragStart={() => setDragPayload({ order: o, dailyCapacity: o.defaultCapacity || 600 })}
                onDragEnd={() => {
                  setDragPayload(null);
                  setDragOverCell(null);
                }}
                style={{
                  minWidth: 220,
                  border: '1px solid #E2E8F0',
                  borderRadius: 12,
                  padding: '12px 14px',
                  background: '#FFFFFF',
                  cursor: 'grab',
                  flexShrink: 0,
                  boxShadow: '0 1px 2px rgba(15,23,42,0.03)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13, color: '#0F172A' }}>{o.styleNo}</div>
                    <div style={{ fontSize: 11, color: '#64748B' }}>{o.internalOrderNo}</div>
                  </div>
                  <Tag
                    style={{
                      margin: 0,
                      fontSize: 10,
                      fontWeight: 700,
                      borderRadius: 999,
                      background: '#EFF6FF',
                      borderColor: '#BFDBFE',
                      color: '#2563EB',
                    }}
                  >
                    LIVE
                  </Tag>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: '#0F172A' }}>
                    {(o.totalQuantity || 0).toLocaleString()} pcs
                  </span>
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 600,
                      color: '#DC2626',
                      background: '#FFF1F2',
                      border: '1px solid #FECDD3',
                      borderRadius: 6,
                      padding: '2px 6px',
                    }}
                  >
                    Del: {o.deliveryDate ? o.deliveryDate.split('-').reverse().join('-') : '—'}
                  </span>
                </div>

                {/* Connection #3: Material Shortage Auto-Hold Warning Badge */}
                {o.materialStatus === 'Shortage' && (
                  <div
                    title={o.materialShortageNote}
                    style={{
                      fontSize: 10.5,
                      fontWeight: 600,
                      color: '#9F1239',
                      background: '#FFF1F2',
                      border: '1px solid #FECDD3',
                      borderRadius: 6,
                      padding: '2px 6px',
                      marginBottom: 8,
                    }}
                  >
                    ⚠ Material Short (3M Hold)
                  </div>
                )}

                <Button
                  size="small"
                  block
                  icon={<ThunderboltOutlined />}
                  style={{
                    background: '#F8FAFF',
                    borderColor: '#BFDBFE',
                    color: '#2563EB',
                    fontWeight: 600,
                    fontSize: 12,
                  }}
                  onClick={() => handleAutoSchedule(o)}
                >
                  Auto-Schedule
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Connection #7: What-If Simulation Control Bar */}
      <Card className="stat-card" bodyStyle={{ padding: '12px 20px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
          <Space size={10} wrap>
            <Switch checked={whatIfMode} onChange={setWhatIfMode} />
            <Typography.Text strong style={{ fontSize: 13 }}>
              What-If Simulation Mode
            </Typography.Text>
            {whatIfMode && <Tag color="purple">LIVE PREVIEW — DB Untouched</Tag>}
          </Space>
          <Space size={12} wrap>
            {whatIfMode && (
              <Space size={24} wrap>
                <div style={{ width: 170 }}>
                  <div style={{ fontSize: 11, color: '#475569' }}>Extra Operators: <strong>+{simExtraOps} ops</strong></div>
                  <Slider min={0} max={15} value={simExtraOps} onChange={setSimExtraOps} style={{ margin: '4px 0' }} />
                </div>
                <div style={{ width: 170 }}>
                  <div style={{ fontSize: 11, color: '#475569' }}>Overtime: <strong>+{simOvertimeHrs} hr/day</strong></div>
                  <Slider min={0} max={4} step={0.5} value={simOvertimeHrs} onChange={setSimOvertimeHrs} style={{ margin: '4px 0' }} />
                </div>
                <Button size="small" onClick={() => { setSimExtraOps(0); setSimOvertimeHrs(0); }}>
                  Reset
                </Button>
              </Space>
            )}
            {scheduledBars.some((b) => (b.lateStartDays || 0) > 0) && (
              <Button
                danger
                icon={<WarningOutlined />}
                style={{ background: '#FFF1F2', borderColor: '#FCA5A5', color: '#9F1239', fontWeight: 600 }}
                onClick={() => setLateAlertsOpen(true)}
              >
                Late Alerts ({scheduledBars.filter((b) => (b.lateStartDays || 0) > 0).length})
              </Button>
            )}
            <Button
              type="primary"
              ghost
              icon={<TableOutlined />}
              onClick={() => setQuickViewOpen(true)}
            >
              Quick View
            </Button>
          </Space>
        </div>
        {whatIfMode && (
          <Alert
            type="info"
            showIcon
            style={{ marginTop: 10 }}
            message="Simulation is active! All Gantt bar lengths, end dates, and buffer pills reflect extra operators & overtime in real time without saving to MongoDB."
          />
        )}
      </Card>

      {/* Clean Centered Late Start / Not Started Alerts Modal (keeps Gantt front & center!) */}
      <Modal
        centered
        open={lateAlertsOpen}
        onCancel={() => setLateAlertsOpen(false)}
        footer={null}
        width={920}
        zIndex={1350}
        title={
          <Space>
            <WarningOutlined style={{ color: '#E11D48' }} />
            <span style={{ color: '#9F1239' }}>
              Late Start / Not Started Alerts ({scheduledBars.filter((b) => (b.lateStartDays || 0) > 0).length})
            </span>
          </Space>
        }
      >
        <Table
          size="small"
          bordered
          sticky
          pagination={false}
          scroll={{ x: 760, y: 420 }}
          rowKey={(b: any) => b.barKey || b.orderId}
          dataSource={scheduledBars
            .filter((b) => (b.lateStartDays || 0) > 0)
            .sort((a, b) => (Number(b.lateStartDays) || 0) - (Number(a.lateStartDays) || 0))}
          columns={[
            {
              title: 'Status',
              width: 120,
              align: 'center' as const,
              render: (_: any, b: any) => (
                <Tag color={b.lateStartStatus === 'not-started' ? 'error' : 'warning'} style={{ margin: 0, fontWeight: 600 }}>
                  {b.lateStartStatus === 'not-started' ? 'Not Started' : 'Started Late'}
                </Tag>
              ),
            },
            {
              title: 'Style / Order',
              render: (_: any, b: any) => (
                <div>
                  <strong>{b.styleNo}</strong>
                  <div style={{ fontSize: 11, color: '#64748B' }}>{b.internalOrderNo} · {b.buyerName}</div>
                </div>
              ),
            },
            { title: 'Line', dataIndex: 'sewingLineName', width: 135, render: (v: string) => v || 'Line' },
            { title: 'Planned Start', dataIndex: 'originalStartDate', width: 115, align: 'center' as const },
            {
              title: 'Start Delay',
              dataIndex: 'lateStartDays',
              width: 110,
              align: 'center' as const,
              render: (v: number) => <strong style={{ color: '#991B1B' }}>+{v}d late</strong>,
            },
            { title: 'New End', dataIndex: 'endDate', width: 110, align: 'center' as const },
          ]}
        />
      </Modal>

      {/* Main Section: Production Gantt Schedule — Sewing */}
      <Card className="stat-card" bodyStyle={{ padding: 0, overflowX: 'auto' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            padding: '14px 20px',
            borderBottom: '1px solid #E2E8F0',
          }}
        >
          <div>
            <Typography.Text strong style={{ fontSize: 15, color: '#0F172A' }}>
              {lines.length}-Line Production Gantt Schedule —{' '}
              <span style={{ color: '#2563EB' }}>Sewing</span>
            </Typography.Text>
            <div style={{ fontSize: 12, color: '#64748B' }}>
              Synced from Planning Management Sewing Plans. Shortfalls automatically extend the end date to the next working day.
            </div>
          </div>

          <Space size={14} wrap style={{ fontSize: 12, fontWeight: 500 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#0F172A' }}>
              <span style={{ width: 9, height: 9, borderRadius: '50%', background: '#1E3A8A', display: 'inline-block' }} />
              Unique Dark Color / Style
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#D97706' }}>
              <span style={{ width: 9, height: 9, borderRadius: '50%', border: '2px solid #F59E0B', display: 'inline-block' }} />
              Tight Border (0–2d)
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#DC2626' }}>
              <span style={{ width: 9, height: 9, borderRadius: '50%', border: '2px solid #EF4444', display: 'inline-block' }} />
              Delayed Border
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#64748B' }}>
              <span
                style={{
                  width: 11,
                  height: 11,
                  borderRadius: 2,
                  border: '1px solid #CBD5E1',
                  background: 'repeating-linear-gradient(-45deg, #F1F5F9, #F1F5F9 3px, #E2E8F0 3px, #E2E8F0 5px)',
                  display: 'inline-block',
                }}
              />
              Sun / Holiday
            </span>
          </Space>
        </div>

        {/* Inline Production Filters & PDF / Excel Downloads */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            padding: '10px 20px',
            borderBottom: '1px solid #EDF2F7',
            background: '#F8FAFC',
          }}
        >
          <Space wrap size={8}>
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
              placeholder="Search style, order, buyer..."
              value={ganttSearch}
              onChange={(e) => setGanttSearch(e.target.value)}
              style={{ width: 195 }}
            />
            <Select
              allowClear
              size="small"
              placeholder="All Lines"
              value={ganttLineFilter || undefined}
              onChange={(v) => setGanttLineFilter(v || '')}
              style={{ width: 145 }}
              options={lines.map((l) => ({ value: String(l._id), label: `${l.lineCode} · ${l.name}` }))}
            />
            <Select
              allowClear
              size="small"
              placeholder="All Buyers"
              value={ganttBuyerFilter || undefined}
              onChange={(v) => setGanttBuyerFilter(v || '')}
              style={{ width: 120 }}
              options={ganttBuyerOptions}
            />
            <Select
              allowClear
              size="small"
              placeholder="All Status"
              value={ganttStatusFilter || undefined}
              onChange={(v) => setGanttStatusFilter(v || '')}
              style={{ width: 120 }}
              options={[
                { value: 'on-time', label: 'On Time' },
                { value: 'tight', label: 'Tight (0–2d)' },
                { value: 'delayed', label: 'Delayed' },
                { value: 'late-start', label: 'Late Start' },
              ]}
            />
            <Input
              size="small"
              type="date"
              value={ganttDateFrom}
              onChange={(e) => setGanttDateFrom(e.target.value)}
              title="Schedule From Date"
              style={{ width: 132 }}
            />
            <Input
              size="small"
              type="date"
              value={ganttDateTo}
              onChange={(e) => setGanttDateTo(e.target.value)}
              title="Schedule To Date"
              style={{ width: 132 }}
            />
            {hasGanttFilters && (
              <Button
                size="small"
                type="link"
                onClick={() => {
                  setGanttSearch('');
                  setGanttLineFilter('');
                  setGanttBuyerFilter('');
                  setGanttStatusFilter('');
                  setGanttDateFrom('');
                  setGanttDateTo('');
                }}
              >
                Clear
              </Button>
            )}
          </Space>

          <Space size={8} wrap>
            <Tag style={{ margin: 0, background: '#E6F2F5', borderColor: '#B5D2D9', color: '#0F4C5C' }}>
              {filteredBars.length} scheduled
            </Tag>
            <PageExportButtons size="small" buildPayload={buildProductionExport} disabled={isLoading} />
          </Space>
        </div>

        <table style={{ borderCollapse: 'collapse', width: 'max-content', minWidth: '100%' }}>
          <thead>
            <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
              <th
                style={{
                  position: 'sticky',
                  left: 0,
                  zIndex: 6,
                  background: '#FFFFFF',
                  padding: '10px 14px',
                  textAlign: 'left',
                  minWidth: 195,
                  fontSize: 12,
                  fontWeight: 600,
                  color: '#475569',
                  borderRight: '1px solid #E2E8F0',
                }}
              >
                Production Line
              </th>
              {dates.map((d) => (
                <th
                  key={d.iso}
                  style={{
                    minWidth: 46,
                    padding: '6px 2px',
                    textAlign: 'center',
                    fontSize: 10,
                    lineHeight: 1.2,
                    borderRight: '1px solid #EDF2F7',
                    background: d.isOff ? '#F1F5F9' : '#FFFFFF',
                    color: d.isOff ? '#94A3B8' : '#334155',
                  }}
                >
                  <div style={{ fontWeight: 500 }}>{d.dow}</div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: d.isOff ? '#94A3B8' : '#0F172A' }}>{d.day}</div>
                  <div style={{ fontSize: 9.5, opacity: 0.75 }}>{d.mon}</div>
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {visibleLines.map((line) => {
              const capVal = lineCaps[line._id] ?? line.dailyCapacity ?? 720;
              const lineBarsRaw = filteredBars
                .filter((b) => b.sewingLineId === line._id)
                .sort(
                  (a, b) =>
                    String(a.startDate).localeCompare(String(b.startDate)) ||
                    String(a.internalOrderNo).localeCompare(String(b.internalOrderNo))
                );

              // Auto Stacked Sub-Lanes: if 2+ styles overlap on the same line & day (e.g. changeover),
              // stack them vertically in clean sub-lanes so ZERO bars ever overlap or hide!
              const laneEndDates: string[] = [];
              const lineBars = lineBarsRaw.map((bar) => {
                let laneIdx = laneEndDates.findIndex((endIso) => bar.startDate > endIso);
                if (laneIdx === -1) {
                  laneIdx = laneEndDates.length;
                  laneEndDates.push(bar.endDate);
                } else {
                  laneEndDates[laneIdx] = bar.endDate;
                }
                return { ...bar, __laneIdx: laneIdx };
              });
              const laneCount = Math.max(1, laneEndDates.length);
              const rowHeight = Math.max(66, laneCount * 52 + 14);

              return (
                <tr key={line._id} style={{ borderBottom: '1px solid #EDF2F7', height: rowHeight }}>
                  <td
                    style={{
                      position: 'sticky',
                      left: 0,
                      zIndex: 5,
                      background: '#FFFFFF',
                      padding: '8px 14px',
                      borderRight: '1px solid #E2E8F0',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <Space size={8}>
                        <span
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: 6,
                            background: '#0F172A',
                            color: '#FFFFFF',
                            fontSize: 10.5,
                            fontWeight: 700,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {line.shortCode}
                        </span>
                        <span style={{ fontWeight: 600, fontSize: 12.5, color: '#0F172A' }}>
                          {line.lineCode}
                        </span>
                      </Space>
                      <span style={{ fontSize: 11, color: '#64748B' }}>{line.standardManpower} MP</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 4 }}>
                      <span style={{ fontSize: 10.5, color: '#64748B' }}>Cap:</span>
                      <InputNumber
                        size="small"
                        min={50}
                        value={capVal}
                        style={{ width: 64, fontSize: 11 }}
                        onChange={(v) => setLineCaps((prev) => ({ ...prev, [line._id]: Number(v) || 100 }))}
                      />
                      <span style={{ fontSize: 10.5, color: '#64748B' }}>/day</span>
                    </div>
                  </td>

                  {dates.map((d) => {
                    const barStartingHere = lineBars.filter((b) => b.startDate === d.iso);

                    return (
                      <td
                        key={d.iso}
                        onDragOver={(e) => {
                          if (!d.isOff) {
                            e.preventDefault();
                            if (dragOverCell?.lineId !== line._id || dragOverCell?.dateIso !== d.iso) {
                              setDragOverCell({ lineId: line._id, dateIso: d.iso });
                            }
                          }
                        }}
                        onDragLeave={() => {
                          if (dragOverCell?.lineId === line._id && dragOverCell?.dateIso === d.iso) {
                            setDragOverCell(null);
                          }
                        }}
                        onDrop={() => {
                          setDragOverCell(null);
                          if (d.isOff || !dragPayload) return;
                          tryPlaceOrder(dragPayload.order, line, d.iso, capVal);
                          setDragPayload(null);
                        }}
                        style={{
                          padding: 2,
                          verticalAlign: 'middle',
                          position: 'relative',
                          borderRight: '1px solid #F1F5F9',
                          outline:
                            dragOverCell?.lineId === line._id && dragOverCell?.dateIso === d.iso
                              ? '2px dashed #2563EB'
                              : undefined,
                          outlineOffset: -2,
                          background:
                            dragOverCell?.lineId === line._id && dragOverCell?.dateIso === d.iso
                              ? '#EFF6FF'
                              : d.isOff
                              ? 'repeating-linear-gradient(-45deg, #F8FAFC, #F8FAFC 4px, #E2E8F0 4px, #E2E8F0 6px)'
                              : '#FFFFFF',
                        }}
                      >
                        {barStartingHere.map((bar: any) => {
                          const startIdx = dates.findIndex((x) => x.iso === bar.startDate);
                          const endIdx = dates.findIndex((x) => x.iso === bar.endDate);
                          const spanCols = Math.max(
                            1,
                            endIdx >= startIdx ? endIdx - startIdx + 1 : Math.min(bar.durationDays, dates.length - startIdx)
                          );
                          const bg = getStyleDarkColor(bar.styleNo || bar.internalOrderNo);
                          const statusBorder =
                            bar.status === 'delayed'
                              ? '2px solid #EF4444'
                              : bar.status === 'tight'
                              ? '2px solid #F59E0B'
                              : '1px solid rgba(255,255,255,0.22)';
                          const barTop = laneCount === 1 ? 10 : 7 + (bar.__laneIdx || 0) * 52;

                          return (
                            <div
                              key={bar.barKey || bar.orderId}
                              draggable
                              onDragStart={() =>
                                setDragPayload({ order: bar, dailyCapacity: bar.dailyCapacity })
                              }
                              onClick={() => {
                                setEditingBar({ ...bar });
                                setSplitKeepQty(Math.max(1, Math.floor(bar.totalQuantity / 2)));
                                setSplitTargetLineId('');
                                setSplitStartDate(bar.startDate);
                              }}
                              title={`${bar.styleNo} (${bar.internalOrderNo}) — ${bar.totalQuantity} pcs · ${bar.startDate} → ${bar.endDate}${bar.lateStartDays > 0 ? ` (${bar.lateStartStatus === 'not-started' ? 'Not Started' : 'Started Late'} from ${bar.originalStartDate}: shifted +${bar.lateStartDays}d)` : ''}${bar.extendedDays > 0 ? ` (Extended +${bar.extendedDays}d due to ${bar.shortfallQty} pcs net shortfall)` : ''}${bar.pushedDays > 0 ? ` (Auto-shifted +${bar.pushedDays}d because ${bar.pushedByStyle} overran)` : ''}`}
                              style={{
                                position: 'absolute',
                                top: barTop,
                                left: 2,
                                width: spanCols * 46 - 4,
                                height: laneCount === 1 ? 46 : 44,
                                borderRadius: 8,
                                background: bg,
                                border: statusBorder,
                                color: '#FFFFFF',
                                padding: '4px 8px',
                                zIndex: 3,
                                cursor: 'pointer',
                                overflow: 'hidden',
                                boxShadow: '0 2px 8px rgba(15,23,42,0.24)',
                                display: 'flex',
                                flexDirection: 'column',
                                justifyContent: 'center',
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                                <span style={{ fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {bar.splitLabel ? `[${bar.splitLabel}] ` : ''}{bar.styleNo}
                                </span>
                                <Space size={3}>
                                  {bar.lateStartDays > 0 && (
                                    <span style={{ fontSize: 9, fontWeight: 700, background: '#E11D48', color: '#FFFFFF', padding: '0 4px', borderRadius: 4 }}>
                                      Late +{bar.lateStartDays}d
                                    </span>
                                  )}
                                  {bar.pushedDays > 0 && (
                                    <span style={{ fontSize: 9, fontWeight: 700, background: 'rgba(245,158,11,0.85)', color: '#0F172A', padding: '0 4px', borderRadius: 4 }}>
                                      +{bar.pushedDays}d push
                                    </span>
                                  )}
                                  {bar.extendedDays > 0 && (
                                    <span style={{ fontSize: 9, fontWeight: 700, background: 'rgba(15,23,42,0.35)', padding: '0 4px', borderRadius: 4 }}>
                                      +{bar.extendedDays}d ext
                                    </span>
                                  )}
                                  <span style={{ fontSize: 9.5, fontWeight: 700, background: 'rgba(255,255,255,0.25)', padding: '0 5px', borderRadius: 4 }}>
                                    {bar.bufferDays >= 0 ? `+${bar.bufferDays}d` : `${bar.bufferDays}d`}
                                  </span>
                                </Space>
                              </div>
                              <div style={{ fontSize: 9.5, opacity: 0.94, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {bar.totalQuantity.toLocaleString()} pcs · {bar.durationDays}d ({bar.startDate.slice(8)}-{bar.startDate.slice(5, 7)}→{bar.endDate.slice(8)}-{bar.endDate.slice(5, 7)})
                              </div>
                            </div>
                          );
                        })}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      {/* FULL-SCREEN 3D WATER-LEVEL CRITICAL DELIVERY ALARM */}
      {alarm && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            background: 'radial-gradient(circle at 50% 35%, rgba(159, 18, 57, 0.92) 0%, rgba(15, 23, 42, 0.96) 72%)',
            backdropFilter: 'blur(12px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            color: '#FFFFFF',
            overflowY: 'auto',
          }}
        >
          <div
            style={{
              maxWidth: 960,
              width: '100%',
              background: 'rgba(255, 255, 255, 0.07)',
              border: '1px solid rgba(255, 255, 255, 0.22)',
              borderRadius: 24,
              padding: '28px 32px',
              boxShadow: '0 32px 80px rgba(0, 0, 0, 0.6)',
              position: 'relative',
            }}
          >
            <Button
              type="text"
              icon={<CloseOutlined style={{ color: '#FFFFFF', fontSize: 18 }} />}
              onClick={() => setAlarm(null)}
              style={{ position: 'absolute', top: 18, right: 18 }}
            />

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 32, alignItems: 'center' }}>
              {/* 3D Animated Water-Level Glass Tank */}
              <div className="alarm-3d-stage" style={{ flex: '0 0 240px', flexDirection: 'column', gap: 14 }}>
                <div className="alarm-3d-tank">
                  <div className="alarm-3d-gloss" />
                  <div className="alarm-3d-water" style={{ height: `${alarm.riskPct}%` }}>
                    <div className="alarm-wave" />
                    <div className="alarm-wave wave2" />
                  </div>
                  <div
                    style={{
                      position: 'relative',
                      zIndex: 5,
                      height: '100%',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      textShadow: '0 2px 10px rgba(0,0,0,0.45)',
                    }}
                  >
                    <div style={{ fontSize: 44, fontWeight: 800, lineHeight: 1 }}>{alarm.riskPct}%</div>
                    <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.12em', marginTop: 6, opacity: 0.92 }}>
                      CRITICAL RISK
                    </div>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: '#FECDD3', fontWeight: 600, letterSpacing: '0.06em' }}>
                  PLACEMENT BLOCKED — DELIVERY MISS
                </div>
              </div>

              {/* Exact Alarm Details & Alternative Fitting Lines */}
              <div style={{ flex: 1, minWidth: 280 }}>
                <Space size={10} style={{ marginBottom: 10 }}>
                  <span
                    className="alarm-pulse-badge"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      background: '#E11D48',
                      color: '#FFFFFF',
                      padding: '4px 12px',
                      borderRadius: 999,
                      fontSize: 12,
                      fontWeight: 700,
                    }}
                  >
                    <WarningOutlined /> CRITICAL DELIVERY ALARM
                  </span>
                </Space>

                <div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.25 }}>
                  {alarm.order.styleNo} cannot finish on {alarm.attemptedLine.lineCode}
                </div>
                <div style={{ fontSize: 13, color: '#E2E8F0', marginTop: 6 }}>
                  Order <strong>{alarm.order.internalOrderNo}</strong> ({alarm.order.totalQuantity.toLocaleString()} pcs) · Delivery Date: <strong>{alarm.order.deliveryDate}</strong>
                </div>

                {/* Metric Grid */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, marginTop: 18 }}>
                  <div style={{ background: 'rgba(15,23,42,0.45)', border: '1px solid rgba(255,255,255,0.14)', borderRadius: 12, padding: 12 }}>
                    <div style={{ fontSize: 11, color: '#CBD5E1' }}>Days Needed to Finish</div>
                    <div style={{ fontSize: 20, fontWeight: 700 }}>{alarm.durationDays} working days</div>
                  </div>
                  <div style={{ background: 'rgba(15,23,42,0.45)', border: '1px solid rgba(255,255,255,0.14)', borderRadius: 12, padding: 12 }}>
                    <div style={{ fontSize: 11, color: '#CBD5E1' }}>Working Days Left</div>
                    <div style={{ fontSize: 20, fontWeight: 700 }}>{alarm.daysUntilDelivery} working days</div>
                  </div>
                  <div style={{ background: 'rgba(225,29,72,0.3)', border: '1px solid rgba(251,113,133,0.45)', borderRadius: 12, padding: 12 }}>
                    <div style={{ fontSize: 11, color: '#FECDD3' }}>Critical Delay / Buffer</div>
                    <div style={{ fontSize: 20, fontWeight: 700, color: '#FFE4E6' }}>
                      {alarm.bufferDays} days ({Math.abs(alarm.bufferDays)}d late)
                    </div>
                  </div>
                  <div style={{ background: 'rgba(15,23,42,0.45)', border: '1px solid rgba(255,255,255,0.14)', borderRadius: 12, padding: 12 }}>
                    <div style={{ fontSize: 11, color: '#CBD5E1' }}>Projected End Date</div>
                    <div style={{ fontSize: 20, fontWeight: 700 }}>{alarm.projectedEnd}</div>
                  </div>
                </div>

                {/* Alternative Lines That DO Fit */}
                <div style={{ marginTop: 18 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#A7F3D0', marginBottom: 8 }}>
                    <CheckCircleOutlined /> Alternative Lines Where This Order FITS On Time:
                  </div>
                  {alarm.alternativeLines.length === 0 ? (
                    <div style={{ fontSize: 12, color: '#FECDD3', background: 'rgba(15,23,42,0.4)', padding: '10px 14px', borderRadius: 10 }}>
                      No single line fits starting {alarm.attemptedStart}. Try an earlier start date, increase line capacity, or split quantity across two lines.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {alarm.alternativeLines.slice(0, 4).map((alt) => (
                        <Button
                          key={alt.line._id}
                          type="primary"
                          style={{ background: '#10B981', borderColor: '#10B981', fontWeight: 600 }}
                          onClick={() =>
                            scheduleMutation.mutate({
                              orderId: alarm.order.orderId,
                              sewingLineId: alt.line._id,
                              startDate: alarm.attemptedStart,
                              dailyCapacity: alt.cap,
                              assignedOperators: alt.line.standardManpower,
                            })
                          }
                        >
                          Move to {alt.line.lineCode} (+{alt.bufferDays}d buffer)
                        </Button>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ marginTop: 20, textAlign: 'right' }}>
                  <Button size="large" onClick={() => setAlarm(null)}>
                    Close &amp; Try Another Line
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Connection #2 & #4: Cutting Dependency / Machine Fit Warning Modal */}
      <Modal
        zIndex={1350}
        title={
          <Space>
            <WarningOutlined style={{ color: '#D97706' }} />
            <span>{depWarn?.title}</span>
          </Space>
        }
        open={Boolean(depWarn)}
        onCancel={() => setDepWarn(null)}
        footer={
          depWarn && (
            <Space>
              <Button onClick={() => setDepWarn(null)}>Cancel</Button>
              <Button
                onClick={() => {
                  const w = depWarn;
                  setDepWarn(null);
                  tryPlaceOrder(w.order, w.targetLine, w.startIso, w.cap, false, true);
                }}
              >
                Place Anyway
              </Button>
              {depWarn.suggestedDate && (
                <Button
                  type="primary"
                  onClick={() => {
                    const w = depWarn;
                    setDepWarn(null);
                    tryPlaceOrder(w.order, w.targetLine, w.suggestedDate!, w.cap, false, true);
                  }}
                >
                  Shift After Cutting ({depWarn.suggestedDate})
                </Button>
              )}
            </Space>
          )
        }
      >
        {depWarn && (
          <Typography.Text style={{ whiteSpace: 'pre-line', display: 'block', lineHeight: 1.6 }}>
            {depWarn.message}
          </Typography.Text>
        )}
      </Modal>

      {/* Line Overlap Warning Modal */}
      <Modal
        zIndex={1350}
        title={
          <Space>
            <WarningOutlined style={{ color: '#D97706' }} />
            <span>Line Overlap Detected — {overlapWarn?.targetLine?.lineCode}</span>
          </Space>
        }
        open={Boolean(overlapWarn)}
        onCancel={() => setOverlapWarn(null)}
        footer={
          overlapWarn && (
            <Space>
              <Button onClick={() => setOverlapWarn(null)}>Cancel</Button>
              <Button
                type="primary"
                onClick={() => {
                  const w = overlapWarn;
                  setOverlapWarn(null);
                  tryPlaceOrder(w.order, w.targetLine, w.nextFreeDate, w.cap, true);
                }}
              >
                Auto-Shift ({overlapWarn.nextFreeDate})
              </Button>
            </Space>
          )
        }
      >
        {overlapWarn && (
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <Typography.Text>
              <strong>{overlapWarn.order.styleNo}</strong> ({overlapWarn.order.internalOrderNo}) starting{' '}
              <strong>{overlapWarn.attemptedStart}</strong> overlaps with{' '}
              <strong>{overlapWarn.clashingBar.styleNo}</strong> ({overlapWarn.clashingBar.startDate} →{' '}
              {overlapWarn.clashingBar.endDate}) on <strong>{overlapWarn.targetLine.name}</strong>.
            </Typography.Text>
            <div style={{ fontSize: 12, color: '#475569', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 8, padding: '8px 12px' }}>
              Click <strong>Auto-Shift</strong> to place it right after the existing style ends on{' '}
              <strong>{overlapWarn.nextFreeDate}</strong> (delivery feasibility will be checked automatically).
            </div>
          </Space>
        )}
      </Modal>

      {/* Click-to-Adjust / Edit Dates & Qty / Split Balance / Unschedule Modal */}
      <Modal
        zIndex={1300}
        title={
          editingBar
            ? `Adjust Production Bar — ${editingBar.styleNo} (${editingBar.internalOrderNo})`
            : 'Adjust Schedule'
        }
        open={Boolean(editingBar)}
        onCancel={() => setEditingBar(null)}
        footer={
          editingBar && (
            <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
              <Popconfirm
                title="Unschedule this order back to Upcoming Styles Dock?"
                onConfirm={() =>
                  scheduleMutation.mutate({ orderId: editingBar.orderId, unschedule: true })
                }
                okText="Unschedule"
              >
                <Button danger icon={<DeleteOutlined />}>
                  Unschedule
                </Button>
              </Popconfirm>
              <Space>
                <Button onClick={() => setEditingBar(null)}>Cancel</Button>
                <Button
                  type="primary"
                  icon={<SaveOutlined />}
                  loading={scheduleMutation.isPending}
                  onClick={() => {
                    const targetLine = lines.find((l) => l._id === editingBar.sewingLineId);
                    if (targetLine) {
                      tryPlaceOrder(editingBar, targetLine, editingBar.startDate, editingBar.dailyCapacity);
                    }
                  }}
                >
                  Validate &amp; Save
                </Button>
              </Space>
            </div>
          )
        }
      >
        {editingBar && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div>
              <div style={{ fontSize: 12, color: '#64748B', marginBottom: 4 }}>Production Line</div>
              <Select
                style={{ width: '100%' }}
                value={editingBar.sewingLineId}
                options={lines.map((l) => ({ value: l._id, label: `${l.shortCode} — ${l.name}` }))}
                onChange={(v) => setEditingBar({ ...editingBar, sewingLineId: v })}
              />
            </div>
            <Space size={16} wrap>
              <div>
                <div style={{ fontSize: 12, color: '#64748B', marginBottom: 4 }}>Start Date</div>
                <Input
                  type="date"
                  style={{ width: 155 }}
                  value={editingBar.startDate}
                  onChange={(e) => {
                    const ns = e.target.value;
                    const dur = Math.max(1, Math.ceil((Number(editingBar.totalQuantity) || 1) / Math.max(1, Number(editingBar.dailyCapacity) || 600)));
                    setEditingBar({
                      ...editingBar,
                      startDate: ns,
                      endDate: ns ? addWorkingDays(ns, dur) : editingBar.endDate,
                    });
                  }}
                />
              </div>
              <div>
                <div style={{ fontSize: 12, color: '#64748B', marginBottom: 4 }}>Projected End Date</div>
                <Input
                  type="date"
                  style={{ width: 155 }}
                  value={editingBar.endDate}
                  onChange={(e) => {
                    const ne = e.target.value;
                    if (ne && editingBar.startDate && ne >= editingBar.startDate) {
                      const days = Math.max(1, workingDayDiff(editingBar.startDate, ne) + 1);
                      const derivedCap = Math.max(50, Math.ceil((Number(editingBar.totalQuantity) || 1) / days));
                      setEditingBar({
                        ...editingBar,
                        endDate: ne,
                        dailyCapacity: derivedCap,
                      });
                    } else {
                      setEditingBar({ ...editingBar, endDate: ne });
                    }
                  }}
                />
              </div>
            </Space>
            <Space size={16} wrap>
              <div>
                <div style={{ fontSize: 12, color: '#64748B', marginBottom: 4 }}>Order Quantity (pcs)</div>
                <InputNumber
                  min={1}
                  style={{ width: 135 }}
                  value={editingBar.totalQuantity}
                  onChange={(v) => {
                    const nq = Math.max(1, Number(v) || 1);
                    const dur = Math.max(1, Math.ceil(nq / Math.max(1, Number(editingBar.dailyCapacity) || 600)));
                    setEditingBar({
                      ...editingBar,
                      totalQuantity: nq,
                      endDate: editingBar.startDate ? addWorkingDays(editingBar.startDate, dur) : editingBar.endDate,
                    });
                  }}
                />
              </div>
              <div>
                <div style={{ fontSize: 12, color: '#64748B', marginBottom: 4 }}>Daily Output (pcs/day)</div>
                <InputNumber
                  min={50}
                  style={{ width: 130 }}
                  value={editingBar.dailyCapacity}
                  onChange={(v) => {
                    const nc = Math.max(50, Number(v) || 100);
                    const dur = Math.max(1, Math.ceil((Number(editingBar.totalQuantity) || 1) / nc));
                    setEditingBar({
                      ...editingBar,
                      dailyCapacity: nc,
                      endDate: editingBar.startDate ? addWorkingDays(editingBar.startDate, dur) : editingBar.endDate,
                    });
                  }}
                />
              </div>
              <div>
                <div style={{ fontSize: 12, color: '#64748B', marginBottom: 4 }}>Manpower (MP/day)</div>
                <InputNumber
                  min={1}
                  style={{ width: 110 }}
                  value={editingBar.assignedOperators}
                  onChange={(v) => setEditingBar({ ...editingBar, assignedOperators: Number(v) || 1 })}
                />
              </div>
            </Space>
            {editingBar.extendedDays > 0 && (
              <div style={{ fontSize: 12, color: '#D97706', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 8, padding: '8px 12px' }}>
                Auto-extended by <strong>+{editingBar.extendedDays} working day(s)</strong> due to{' '}
                <strong>{editingBar.shortfallQty} pcs</strong> daily output shortfall.
              </div>
            )}

            {/* Split Remaining Balance onto Another Line (e.g. Line 1 -> Line 5!) */}
            {!editingBar.splitId && editingBar.totalQuantity > 1 && (
              <div style={{ marginTop: 6, padding: 12, borderRadius: 10, background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                <div style={{ fontWeight: 600, fontSize: 12.5, color: '#0F172A', marginBottom: 8 }}>
                  Split Remaining Balance to Another Line (Parallel Run)
                </div>
                <Space size={10} wrap style={{ marginBottom: 8 }}>
                  <div>
                    <div style={{ fontSize: 11, color: '#64748B' }}>Keep on Current Line</div>
                    <InputNumber
                      size="small"
                      min={1}
                      max={editingBar.totalQuantity - 1}
                      value={splitKeepQty}
                      onChange={(v) => setSplitKeepQty(Math.max(1, Math.min(editingBar.totalQuantity - 1, Number(v) || 1)))}
                    />
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: '#64748B' }}>Move Balance Qty</div>
                    <Tag color="blue" style={{ padding: '3px 10px', marginTop: 2 }}>
                      {Math.max(0, editingBar.totalQuantity - splitKeepQty).toLocaleString()} pcs
                    </Tag>
                  </div>
                </Space>
                <Space size={10} wrap style={{ width: '100%' }}>
                  <Select
                    size="small"
                    placeholder="Select target line (e.g. Line 5)"
                    style={{ width: 220 }}
                    value={splitTargetLineId || undefined}
                    options={lines
                      .filter((l) => l.status === 'Active' && l._id !== editingBar.sewingLineId)
                      .map((l) => ({ value: l._id, label: `${l.shortCode} — ${l.name}` }))}
                    onChange={setSplitTargetLineId}
                  />
                  <Input
                    size="small"
                    type="date"
                    style={{ width: 145 }}
                    value={splitStartDate}
                    onChange={(e) => setSplitStartDate(e.target.value)}
                  />
                  <Button
                    size="small"
                    type="primary"
                    loading={splitMutation.isPending}
                    disabled={!splitTargetLineId}
                    onClick={() =>
                      splitMutation.mutate({
                        orderId: editingBar.orderId,
                        keepQty: splitKeepQty,
                        moveQty: editingBar.totalQuantity - splitKeepQty,
                        targetLineId: splitTargetLineId,
                        targetStartDate: splitStartDate,
                      })
                    }
                  >
                    Split &amp; Run Parallel
                  </Button>
                </Space>
              </div>
            )}
          </Space>
        )}
      </Modal>

      {/* Option A: Full-Width Production Quick View Drawer (Exact UNIT - 1 Line Plan Sheet + Monthly 1–31 + Line Summary) */}
      <Drawer
        title={
          <Space wrap>
            {quickViewMode === 'summary' ? (
              <TableOutlined style={{ color: '#2563EB' }} />
            ) : (
              <FileExcelOutlined style={{ color: '#217346' }} />
            )}
            <span>
              {quickViewMode === 'lineplan'
                ? 'Production Quick View — UNIT - 1 (LINE PLAN)'
                : quickViewMode === 'excel'
                ? 'Production Quick View — Monthly Excel Ledger'
                : 'Production Quick View — Live Table Mirror'}
            </span>
            {whatIfMode && <Tag color="purple">SIMULATED VIEW</Tag>}
          </Space>
        }
        open={quickViewOpen}
        onClose={() => setQuickViewOpen(false)}
        width="96%"
        destroyOnClose
        extra={
          <Space wrap>
            <Segmented
              value={quickViewMode}
              onChange={(v) => setQuickViewMode(v as 'lineplan' | 'excel' | 'summary')}
              options={[
                { value: 'lineplan', label: 'Line Plan Sheet', icon: <FileExcelOutlined /> },
                { value: 'excel', label: 'Monthly 1–31', icon: <FileExcelOutlined /> },
                { value: 'summary', label: 'Line Summary', icon: <TableOutlined /> },
              ]}
            />
            {quickViewMode === 'summary' && (
              <Button icon={<PrinterOutlined />} onClick={() => window.print()}>
                Print
              </Button>
            )}
          </Space>
        }
      >
        {quickViewMode === 'lineplan' ? (
          <LinePlanSheetView
            linesOverride={lines}
            scheduledBarsOverride={scheduledBars}
            holidaysOverride={holidays}
            embedded
            onCellClick={(bar) => {
              setEditingBar({ ...bar });
              setSplitKeepQty(Math.max(1, Math.floor((bar.totalQuantity || 1) / 2)));
              setSplitTargetLineId('');
              setSplitStartDate(bar.startDate);
            }}
          />
        ) : quickViewMode === 'excel' ? (
          <ExcelSheetPage
            embedded
            defaultMonth={defaultExcelMonth}
            onOrderClick={(orderId) => {
              const bar = scheduledBars.find((b) => String(b.orderId) === String(orderId));
              if (bar) {
                setEditingBar({ ...bar });
                setSplitKeepQty(Math.max(1, Math.floor((bar.totalQuantity || 1) / 2)));
                setSplitTargetLineId('');
                setSplitStartDate(bar.startDate);
              } else {
                message.info('This order is not currently scheduled on a line.');
              }
            }}
          />
        ) : (() => {
          const iotByLineNum = new Map<string, any>();
          for (const li of iotInsights?.lineInsights || []) {
            iotByLineNum.set(String(li.line).trim(), li);
          }

          const lineSummaries = lines.map((line: any) => {
            const lineBars = scheduledBars
              .filter((b) => String(b.sewingLineId) === String(line._id))
              .sort((a, b) => a.startDate.localeCompare(b.startDate));
            const numMatch = String(line.name || line.shortCode || '').match(/\d+/);
            const lineNumKey = numMatch ? numMatch[0] : '';
            const iot = iotByLineNum.get(lineNumKey) || null;

            const totalQty = lineBars.reduce((s, b) => s + (Number(b.totalQuantity) || 0), 0);
            const totalDays = lineBars.reduce((s, b) => s + (Number(b.durationDays) || 0), 0);
            const startDate = lineBars[0]?.startDate || null;
            const endDate =
              lineBars.length > 0
                ? [...lineBars].sort((a, b) => b.endDate.localeCompare(a.endDate))[0].endDate
                : null;
            const dailyCap = lineCaps[line._id] ?? line.dailyCapacity ?? 600;
            const actualToday = iot ? Number(iot.actualPcs) || 0 : null;
            const effToday = iot ? Number(iot.actualEffPct) || 0 : null;
            const varianceToday = actualToday !== null ? actualToday - dailyCap : null;
            const hasDelayed = lineBars.some((b) => b.status === 'delayed');
            const hasTight = lineBars.some((b) => b.status === 'tight');
            const lineStatus =
              lineBars.length === 0
                ? 'idle'
                : hasDelayed
                ? 'delayed'
                : hasTight
                ? 'tight'
                : 'on-time';

            return {
              key: line._id,
              lineId: line._id,
              shortCode: line.shortCode || `L`,
              lineName: line.name,
              stylesCount: lineBars.length,
              startDate,
              endDate,
              totalDays,
              totalQty,
              dailyCap,
              actualToday,
              effToday,
              varianceToday,
              projectedEod: iot?.projectedDayTotal ?? null,
              lineStatus,
              styles: lineBars,
            };
          });

          const q = quickViewSearch.trim().toLowerCase();
          const filteredRows = lineSummaries.filter((ls) => {
            if (quickViewFilter === 'active' && ls.stylesCount === 0) return false;
            if (quickViewFilter === 'risk' && ls.lineStatus !== 'delayed' && ls.lineStatus !== 'tight') return false;
            if (quickViewFilter === 'idle' && ls.stylesCount > 0) return false;
            if (!q) return true;
            const hay = [
              ls.lineName,
              ls.shortCode,
              ...ls.styles.map((s: any) => `${s.styleNo} ${s.internalOrderNo}`),
            ]
              .join(' ')
              .toLowerCase();
            return hay.includes(q);
          });

          const totalActiveLines = lineSummaries.filter((l) => l.stylesCount > 0).length;
          const totalStylesPlanned = lineSummaries.reduce((s, l) => s + l.stylesCount, 0);
          const totalPlannedQty = lineSummaries.reduce((s, l) => s + l.totalQty, 0);
          const totalActualToday = iotInsights?.currentFloorTotal ?? lineSummaries.reduce((s, l) => s + (l.actualToday || 0), 0);
          const floorAvgEff = iotInsights?.floorAvgEffPct ?? null;
          const riskLinesCount = lineSummaries.filter((l) => l.lineStatus === 'delayed' || l.lineStatus === 'tight').length;

          return (
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              {/* Top Mirror KPI Strip */}
              <Row gutter={[12, 12]}>
                <Col xs={12} md={4}>
                  <Card size="small" style={{ background: '#F8FAFC' }}>
                    <Statistic title="Active Lines" value={totalActiveLines} suffix={`/ ${lines.length}`} valueStyle={{ fontSize: 18 }} />
                  </Card>
                </Col>
                <Col xs={12} md={4}>
                  <Card size="small" style={{ background: '#F8FAFC' }}>
                    <Statistic title="Styles Planned" value={totalStylesPlanned} valueStyle={{ fontSize: 18, color: '#1E3A8A' }} />
                  </Card>
                </Col>
                <Col xs={12} md={4}>
                  <Card size="small" style={{ background: '#F8FAFC' }}>
                    <Statistic title="Total Order Qty" value={totalPlannedQty} valueStyle={{ fontSize: 18 }} />
                  </Card>
                </Col>
                <Col xs={12} md={4}>
                  <Card size="small" style={{ background: '#EFF6FF', borderColor: '#BFDBFE' }}>
                    <Statistic title="Actual Today (IoT)" value={totalActualToday} suffix="pcs" valueStyle={{ fontSize: 18, color: '#1D4ED8' }} />
                  </Card>
                </Col>
                <Col xs={12} md={4}>
                  <Card size="small" style={{ background: '#F0FDF4', borderColor: '#BBF7D0' }}>
                    <Statistic title="Live Floor Eff%" value={floorAvgEff !== null ? `${floorAvgEff}%` : '—'} valueStyle={{ fontSize: 18, color: '#15803D' }} />
                  </Card>
                </Col>
                <Col xs={12} md={4}>
                  <Card size="small" style={{ background: riskLinesCount > 0 ? '#FFF1F2' : '#F8FAFC' }}>
                    <Statistic title="At Risk / Delayed" value={riskLinesCount} valueStyle={{ fontSize: 18, color: riskLinesCount > 0 ? '#E11D48' : '#0F172A' }} />
                  </Card>
                </Col>
              </Row>

              {/* Toolbar */}
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                <Input
                  allowClear
                  prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
                  placeholder="Search line, style no, or order no..."
                  value={quickViewSearch}
                  onChange={(e) => setQuickViewSearch(e.target.value)}
                  style={{ width: 280 }}
                />
                <Segmented
                  value={quickViewFilter}
                  onChange={(v) => setQuickViewFilter(v as any)}
                  options={[
                    { value: 'all', label: `All (${lineSummaries.length})` },
                    { value: 'active', label: `Running (${totalActiveLines})` },
                    { value: 'risk', label: `At Risk (${riskLinesCount})` },
                    { value: 'idle', label: `Free (${lineSummaries.length - totalActiveLines})` },
                  ]}
                />
              </div>

              {/* Expandable Line-by-Line Mirror Table */}
              <Table
                size="small"
                bordered
                pagination={{ pageSize: 20 }}
                dataSource={filteredRows}
                scroll={{ x: 1060 }}
                expandable={{
                  rowExpandable: (record) => record.styles.length > 0,
                  expandedRowRender: (record) => (
                    <Table
                      size="small"
                      pagination={false}
                      rowKey={(s: any) => s.barKey || s.orderId}
                      dataSource={record.styles}
                      columns={[
                        {
                          title: 'Style No',
                          render: (_: any, s: any) => (
                            <Space size={6}>
                              <span
                                style={{
                                  width: 10,
                                  height: 10,
                                  borderRadius: 3,
                                  background: getStyleDarkColor(s.styleNo || s.internalOrderNo),
                                  display: 'inline-block',
                                }}
                              />
                              <strong>{s.splitLabel ? `[${s.splitLabel}] ` : ''}{s.styleNo}</strong>
                            </Space>
                          ),
                        },
                        { title: 'Order No', dataIndex: 'internalOrderNo' },
                        { title: 'Start → End', render: (_: any, s: any) => `${s.startDate} → ${s.endDate}` },
                        { title: 'Days', dataIndex: 'durationDays', render: (v: number) => `${v}d` },
                        { title: 'Order Qty', dataIndex: 'totalQuantity', render: (v: number) => v.toLocaleString() },
                        { title: 'Daily Cap', dataIndex: 'dailyCapacity', render: (v: number) => `${v}/day` },
                        {
                          title: 'Extended',
                          dataIndex: 'extendedDays',
                          render: (v: number) => (v > 0 ? <Tag color="warning">+{v}d ext</Tag> : '—'),
                        },
                        {
                          title: 'Buffer vs Delivery',
                          dataIndex: 'bufferDays',
                          render: (v: number) => (
                            <Tag color={v < 0 ? 'error' : v <= 2 ? 'warning' : 'success'}>
                              {v >= 0 ? `+${v}d` : `${v}d`}
                            </Tag>
                          ),
                        },
                        {
                          title: 'Action',
                          width: 90,
                          render: (_: any, s: any) => (
                            <Button
                              size="small"
                              type="link"
                              onClick={() => {
                                setEditingBar({ ...s });
                                setSplitKeepQty(Math.max(1, Math.floor((s.totalQuantity || 1) / 2)));
                                setSplitTargetLineId('');
                                setSplitStartDate(s.startDate);
                              }}
                            >
                              Edit
                            </Button>
                          ),
                        },
                      ]}
                    />
                  ),
                }}
                columns={[
                  {
                    title: 'Line',
                    width: 180,
                    render: (_: any, r: any) => (
                      <Space size={8}>
                        <span style={{ background: '#0F172A', color: '#FFFFFF', fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 6 }}>
                          {r.shortCode}
                        </span>
                        <strong>{r.lineName}</strong>
                      </Space>
                    ),
                  },
                  {
                    title: 'Styles Planned',
                    dataIndex: 'stylesCount',
                    width: 120,
                    align: 'center' as const,
                    render: (v: number) => (v > 0 ? <Tag color="blue">{v} style{v > 1 ? 's' : ''}</Tag> : <Tag>Free</Tag>),
                  },
                  {
                    title: 'Date Range (Start → End)',
                    width: 210,
                    render: (_: any, r: any) => (r.startDate ? `${r.startDate} → ${r.endDate}` : '—'),
                  },
                  {
                    title: 'Total Days',
                    dataIndex: 'totalDays',
                    width: 95,
                    align: 'center' as const,
                    render: (v: number) => (v > 0 ? <strong>{v}d</strong> : '—'),
                  },
                  {
                    title: 'Total Order Qty',
                    dataIndex: 'totalQty',
                    width: 125,
                    align: 'right' as const,
                    render: (v: number) => (v > 0 ? <strong>{v.toLocaleString()}</strong> : '0'),
                  },
                  {
                    title: 'Plan / Day',
                    dataIndex: 'dailyCap',
                    width: 100,
                    align: 'right' as const,
                    render: (v: number) => `${v}/day`,
                  },
                  {
                    title: 'Actual Today (IoT)',
                    dataIndex: 'actualToday',
                    width: 130,
                    align: 'right' as const,
                    render: (v: number | null) => (v !== null ? <strong style={{ color: '#1D4ED8' }}>{v} pcs</strong> : '—'),
                  },
                  {
                    title: 'Vs Plan Today',
                    dataIndex: 'varianceToday',
                    width: 115,
                    align: 'center' as const,
                    render: (v: number | null) =>
                      v !== null ? (
                        <Tag color={v >= 0 ? 'success' : 'error'}>{v >= 0 ? `+${v}` : v}</Tag>
                      ) : (
                        '—'
                      ),
                  },
                  {
                    title: 'Live Eff%',
                    dataIndex: 'effToday',
                    width: 95,
                    align: 'center' as const,
                    render: (v: number | null) => (v !== null ? `${v.toFixed(1)}%` : '—'),
                  },
                  {
                    title: 'Status',
                    dataIndex: 'lineStatus',
                    width: 110,
                    align: 'center' as const,
                    render: (s: string) =>
                      s === 'delayed' ? (
                        <Tag color="error">Delayed</Tag>
                      ) : s === 'tight' ? (
                        <Tag color="warning">Tight</Tag>
                      ) : s === 'on-time' ? (
                        <Tag color="success">On-Time</Tag>
                      ) : (
                        <Tag>Idle</Tag>
                      ),
                  },
                ]}
              />
            </Space>
          );
        })()}
      </Drawer>
    </div>
  );
};
