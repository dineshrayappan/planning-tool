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
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';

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
  const [lineCaps, setLineCaps] = useState<Record<string, number>>({});
  const [dragPayload, setDragPayload] = useState<{ order: any; dailyCapacity: number } | null>(null);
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

  // Dynamic 32-day timeline anchored to earliest active sewing start date (or 2026-12-21)
  const dates = useMemo(() => {
    const allStarts = scheduledBars.map((b) => b.startDate).filter(Boolean).sort();
    const startIso = allStarts[0] && allStarts[0] < '2026-12-24' ? allStarts[0] : '2026-12-21';
    const start = new Date(`${startIso}T00:00:00Z`);
    const arr: Array<{ iso: string; dow: string; day: string; mon: string; isOff: boolean }> = [];
    const dowNames = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
    const monNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    for (let i = 0; i < 32; i++) {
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
      message.success(vars.unschedule ? 'Moved back to Upcoming Styles Dock' : 'Production schedule updated!');
      queryClient.invalidateQueries({ queryKey: ['production-board'] });
      queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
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
      assignedOperators: targetLine.standardManpower,
    });
  };

  const filteredDock = useMemo(() => {
    const q = dockSearch.trim().toLowerCase();
    if (!q) return dockOrders;
    return dockOrders.filter((o) =>
      `${o.styleNo} ${o.internalOrderNo} ${o.buyerName} ${o.styleDescription}`.toLowerCase().includes(q)
    );
  }, [dockOrders, dockSearch]);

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
                    ⚠ Material Short (4M Hold)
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
          <Space size={10}>
            <Switch checked={whatIfMode} onChange={setWhatIfMode} />
            <Typography.Text strong style={{ fontSize: 13 }}>
              What-If Simulation Mode
            </Typography.Text>
            {whatIfMode && <Tag color="purple">LIVE PREVIEW — DB Untouched</Tag>}
          </Space>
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
            {lines.map((line) => {
              const capVal = lineCaps[line._id] ?? line.dailyCapacity ?? 720;
              const lineBars = scheduledBars.filter((b) => b.sewingLineId === line._id);

              return (
                <tr key={line._id} style={{ borderBottom: '1px solid #EDF2F7', height: 66 }}>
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
                          if (!d.isOff) e.preventDefault();
                        }}
                        onDrop={() => {
                          if (d.isOff || !dragPayload) return;
                          tryPlaceOrder(dragPayload.order, line, d.iso, capVal);
                          setDragPayload(null);
                        }}
                        style={{
                          padding: 2,
                          verticalAlign: 'middle',
                          position: 'relative',
                          borderRight: '1px solid #F1F5F9',
                          background: d.isOff
                            ? 'repeating-linear-gradient(-45deg, #F8FAFC, #F8FAFC 4px, #E2E8F0 4px, #E2E8F0 6px)'
                            : '#FFFFFF',
                        }}
                      >
                        {barStartingHere.map((bar) => {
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
                              title={`${bar.styleNo} (${bar.internalOrderNo}) — ${bar.totalQuantity} pcs · ${bar.startDate} → ${bar.endDate}${bar.extendedDays > 0 ? ` (Extended +${bar.extendedDays}d due to ${bar.shortfallQty} pcs shortfall)` : ''}`}
                              style={{
                                position: 'absolute',
                                top: 10,
                                left: 2,
                                width: spanCols * 46 - 4,
                                height: 46,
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
        {depWarn && <Typography.Text>{depWarn.message}</Typography.Text>}
      </Modal>

      {/* Line Overlap Warning Modal */}
      <Modal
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
                Auto-Shift to Next Free Slot ({overlapWarn.nextFreeDate})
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

      {/* Click-to-Adjust / Split Balance / Unschedule Modal */}
      <Modal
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
            <div>
              <div style={{ fontSize: 12, color: '#64748B', marginBottom: 4 }}>Start Date</div>
              <Input
                type="date"
                value={editingBar.startDate}
                onChange={(e) => setEditingBar({ ...editingBar, startDate: e.target.value })}
              />
            </div>
            <Space size={16}>
              <div>
                <div style={{ fontSize: 12, color: '#64748B', marginBottom: 4 }}>Daily Output (pcs/day)</div>
                <InputNumber
                  min={50}
                  value={editingBar.dailyCapacity}
                  onChange={(v) => setEditingBar({ ...editingBar, dailyCapacity: Number(v) || 100 })}
                />
              </div>
              <div>
                <div style={{ fontSize: 12, color: '#64748B', marginBottom: 4 }}>Manpower (MP/day)</div>
                <InputNumber
                  min={1}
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
    </div>
  );
};
