import React, { useMemo, useState } from 'react';
import {
  Spin,
  Tag,
  Table,
  Empty,
  Segmented,
  Button,
  Row,
  Col,
  Card,
  Modal,
  Input,
} from 'antd';
import {
  PlusOutlined,
  ScheduleOutlined,
  ScissorOutlined,
  CalendarOutlined,
  ShoppingOutlined,
  CheckCircleOutlined,
  WarningOutlined,
  CloseCircleOutlined,
  DownOutlined,
  UpOutlined,
  ArrowRightOutlined,
  ClockCircleOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';

export const DashboardPage: React.FC = () => {
  const { selectedFactoryId } = useAuth();
  const navigate = useNavigate();

  const [alertsExpanded, setAlertsExpanded] = useState(false);
  const [alertTypeFilter, setAlertTypeFilter] = useState<'all' | 'stoppage' | 'speed_drop' | 'late_start'>('all');
  const [rightTab, setRightTab] = useState<'buyers' | 'upcoming'>('buyers');
  const [chartWindow, setChartWindow] = useState<'7d' | '14d'>('14d');
  const [drilldown, setDrilldown] = useState<{
    title: string;
    subtitle: string;
    accent: string;
    route: string;
    routeLabel: string;
    mode: 'table' | 'tiles';
    columns?: any[];
    rows?: any[];
    tiles?: Array<{ label: string; value: string; danger?: boolean }>;
  } | null>(null);
  const [drillSearch, setDrillSearch] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', selectedFactoryId],
    queryFn: async () =>
      (await api.get('/reports/dashboard', { params: { factoryId: selectedFactoryId || undefined } })).data,
  });

  const { data: prodBoard } = useQuery({
    queryKey: ['production-board', selectedFactoryId],
    queryFn: async () =>
      (
        await api.get('/planning-management/production-board', {
          params: { factoryId: selectedFactoryId || undefined },
        })
      ).data,
  });

  const { data: cutBoard } = useQuery({
    queryKey: ['cutting-board', selectedFactoryId],
    queryFn: async () =>
      (
        await api.get('/planning-management/cutting-board', {
          params: { factoryId: selectedFactoryId || undefined },
        })
      ).data,
  });

  const { data: tnaTracker = [] } = useQuery({
    queryKey: ['tna-tracker'],
    queryFn: async () => (await api.get('/planning-management/tna-tracker')).data,
  });

  const { data: iotInsights } = useQuery({
    queryKey: ['iot-insights-dashboard'],
    refetchInterval: 5 * 60 * 1000,
    queryFn: async () => (await api.get('/iot/insights')).data,
  });

  const stats = useMemo(() => {
    const bars: any[] = prodBoard?.scheduledBars || [];
    const lines: any[] = prodBoard?.lines || [];
    const holidays = new Set<string>(prodBoard?.holidays || []);
    const activeLineIds = new Set(bars.map((b) => String(b.sewingLineId)));
    const onTimeBars = bars.filter((b) => b.status === 'on-time').length;
    const tightBars = bars.filter((b) => b.status === 'tight').length;
    const delayedBars = bars.filter((b) => b.status === 'delayed').length;
    const totalPlannedQty = bars.reduce((s, b) => s + (Number(b?.totalQuantity) || 0), 0);

    const todayIso = new Date().toISOString().slice(0, 10);

    // Combined daily Sewing + Cutting trend
    const sewMap = new Map<string, number>();
    for (const bar of bars) {
      if (!bar.startDate || !bar.endDate) continue;
      const cap = Math.max(1, Number(bar.dailyCapacity) || 600);
      let rem = Math.max(0, Number(bar.totalQuantity) || 0);
      const cur = new Date(`${bar.startDate}T00:00:00Z`);
      let guard = 0;
      while (cur.toISOString().slice(0, 10) <= bar.endDate && rem > 0 && guard < 120) {
        const iso = cur.toISOString().slice(0, 10);
        if (cur.getUTCDay() !== 0 && !holidays.has(iso)) {
          const take = Math.min(rem, cap);
          sewMap.set(iso, (sewMap.get(iso) || 0) + take);
          rem -= take;
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
        guard++;
      }
    }

    const cutTables: any[] = cutBoard?.tables || [];
    const cutBars: any[] = cutBoard?.scheduledBars || [];
    const cutMap = new Map<string, number>();
    for (const cb of cutBars) {
      if (!cb.startDate || !cb.endDate) continue;
      const span = Math.max(1, Number(cb.durationDays) || 1);
      const perDay = Math.ceil((Number(cb.totalQuantity) || 0) / span);
      const cur = new Date(`${cb.startDate}T00:00:00Z`);
      let guard = 0;
      while (cur.toISOString().slice(0, 10) <= cb.endDate && guard < 60) {
        const iso = cur.toISOString().slice(0, 10);
        if (cur.getUTCDay() !== 0 && !holidays.has(iso)) {
          cutMap.set(iso, (cutMap.get(iso) || 0) + perDay);
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
        guard++;
      }
    }

    const allDates = Array.from(new Set([...sewMap.keys(), ...cutMap.keys()])).sort();
    const upcomingDates = allDates.filter((d) => d >= todayIso);
    const chosenDates = (upcomingDates.length >= 4 ? upcomingDates : allDates).slice(0, 14);
    const combinedTrend = chosenDates.map((iso) => ({
      date: `${iso.slice(8, 10)}/${iso.slice(5, 7)}`,
      sewing: sewMap.get(iso) || 0,
      cutting: cutMap.get(iso) || 0,
    }));

    // Cutting table load
    const tableSummary = cutTables.map((t: any) => {
      const tb = cutBars.filter((b) => String(b.cuttingTableId) === String(t._id));
      const qty = tb.reduce((s, b) => s + (Number(b.totalQuantity) || 0), 0);
      const cap = Math.max(1, Number(t.capacityPcsPerDay) || 2000);
      const loadPct = Math.min(100, Math.round((qty / (cap * 8)) * 100));
      const nextDate = tb.map((b) => b.startDate).filter(Boolean).sort()[0] || '';
      const lastDate = tb.map((b) => b.endDate).filter(Boolean).sort().pop() || '';
      return {
        key: String(t._id),
        name: t.name,
        orders: tb.length,
        qty,
        capPerDay: Number(t.capacityPcsPerDay) || 0,
        loadPct,
        window: tb.length > 0 ? `${nextDate.slice(5)} → ${lastDate.slice(5)}` : 'Idle',
      };
    });
    const totalCuttingQty = tableSummary.reduce((s, t) => s + t.qty, 0);

    // T&A Summary
    let tnaReceived = 0;
    let tnaSent = 0;
    let tnaPending = 0;
    let tnaDelayed = 0;
    const delayedStages: any[] = [];
    const allTnaStages: any[] = [];
    for (const item of tnaTracker) {
      for (const st of item.stages || []) {
        const isDelayedSt = st.status === 'Not Received' || st.isOverdue;
        const bucket =
          st.status === 'Received'
            ? 'Received'
            : isDelayedSt
            ? 'Delayed'
            : st.status === 'Sent'
            ? 'In Progress'
            : 'Pending';
        const rec = {
          key: `${item.orderId}-${st.stageId}`,
          orderNo: item.internalOrderNo,
          styleNo: item.styleNo,
          buyerName: item.buyerName || '',
          stageName: st.stageName,
          vendorName: st.vendorName || '—',
          sentDate: st.sentDate || '—',
          plannedDate: st.plannedReceiveDate || '—',
          actualDate: st.actualReceiveDate || '—',
          remarks: st.remarks || '—',
          status: st.status,
          bucket,
        };
        allTnaStages.push(rec);
        if (bucket === 'Received') tnaReceived++;
        else if (bucket === 'Delayed') {
          tnaDelayed++;
          delayedStages.push(rec);
        } else if (bucket === 'In Progress') tnaSent++;
        else tnaPending++;
      }
    }
    const tnaTotal = tnaReceived + tnaSent + tnaPending + tnaDelayed;
    const tnaBreakdown = [
      { label: 'Received', count: tnaReceived, color: '#059669', bg: '#ECFDF5' },
      { label: 'In Progress', count: tnaSent, color: '#0284C7', bg: '#E0F2FE' },
      { label: 'Pending', count: tnaPending, color: '#64748B', bg: '#F1F5F9' },
      { label: 'Delayed', count: tnaDelayed, color: '#E11D48', bg: '#FFF1F2' },
    ];

    // Sewing line rows
    const lineRows = lines.map((ln: any) => {
      const lb = bars.filter((b) => String(b.sewingLineId) === String(ln._id));
      const qty = lb.reduce((s, b) => s + (Number(b.totalQuantity) || 0), 0);
      const days = lb.reduce((s, b) => s + (Number(b.durationDays) || 0), 0);
      const utilPct = Math.min(100, Math.round((days / 14) * 100));
      const hasDelayed = lb.some((b) => b.status === 'delayed');
      const hasTight = lb.some((b) => b.status === 'tight');
      const firstStart = lb.map((b) => b.startDate).filter(Boolean).sort()[0] || '';
      const lastEnd = lb.map((b) => b.endDate).filter(Boolean).sort().pop() || '';
      return {
        key: String(ln._id || ln.lineCode),
        name: ln.name,
        orders: lb.length,
        qty,
        eff: ln.standardEfficiency || 55,
        utilPct,
        state: hasDelayed ? 'delayed' : hasTight ? 'tight' : 'ok',
        window: lb.length > 0 ? `${firstStart.slice(5)} → ${lastEnd.slice(5)}` : 'Free',
      };
    });

    // Buyer breakdown
    const buyerMap = new Map<string, { key: string; buyer: string; orders: number; qty: number; onTime: number; delayed: number }>();
    for (const b of bars) {
      const k = String(b.buyerName || 'Other');
      const cur = buyerMap.get(k) || { key: k, buyer: k, orders: 0, qty: 0, onTime: 0, delayed: 0 };
      cur.orders += 1;
      cur.qty += Number(b.totalQuantity) || 0;
      if (b.status === 'delayed') cur.delayed += 1;
      else cur.onTime += 1;
      buyerMap.set(k, cur);
    }
    const buyerRows = Array.from(buyerMap.values()).sort((a, b) => b.qty - a.qty);

    // Upcoming shipments (next 14 days) — uses deliveryDate from production-board bars
    const upcomingShips = bars
      .filter((b) => b.deliveryDate || b.shipmentDate)
      .map((b) => {
        const ship = String(b.deliveryDate || b.shipmentDate);
        const diff = Math.round(
          (new Date(`${ship}T00:00:00Z`).getTime() - new Date(`${todayIso}T00:00:00Z`).getTime()) / 86400000
        );
        return {
          key: String(b.barKey || b.orderId || b.internalOrderNo),
          orderNo: b.internalOrderNo,
          styleNo: b.styleNo,
          buyerName: b.buyerName,
          line: b.sewingLineName || '—',
          qty: Number(b.totalQuantity) || 0,
          shipDate: ship,
          daysLeft: diff,
          status: b.status,
        };
      })
      .filter((x) => x.daysLeft >= 0 && x.daysLeft <= 14)
      .sort((a, b) => a.daysLeft - b.daysLeft);

    const otdPct = bars.length > 0 ? Math.round(((bars.length - delayedBars) / bars.length) * 100) : 100;
    const deliveryPie = [
      { name: 'On Time', value: onTimeBars, color: '#059669' },
      { name: 'Tight', value: tightBars, color: '#D97706' },
      { name: 'Delayed', value: delayedBars, color: '#E11D48' },
    ].filter((s) => s.value > 0);

    return {
      totalOrders: Number(data?.orders?.total) || bars.length,
      barsCount: bars.length,
      totalLines: lines.length,
      activeLinesCount: activeLineIds.size,
      onTimeBars,
      tightBars,
      delayedBars,
      otdPct,
      totalPlannedQty,
      totalCuttingQty,
      combinedTrend,
      cutTablesCount: cutTables.length,
      cutActiveTables: tableSummary.filter((t) => t.orders > 0).length,
      tableSummary,
      tnaTotal,
      tnaReceived,
      tnaDelayed,
      tnaBreakdown,
      delayedStages,
      allTnaStages,
      allSewingBars: bars,
      allCuttingBars: cutBars,
      lineRows,
      buyerRows,
      upcomingShips,
      deliveryPie,
    };
  }, [data, prodBoard, cutBoard, tnaTracker]);

  const stoppageCount = (iotInsights?.stoppageAlerts || []).length;
  const speedDropCount = (iotInsights?.speedDropAlerts || []).length;
  const lateStartCount = (iotInsights?.lateStartAlerts || []).length;
  const totalIotAlerts = stoppageCount + speedDropCount + lateStartCount;

  const iotAlertRows = useMemo(() => {
    const all = [
      ...(iotInsights?.stoppageAlerts || []).map((a: any, i: number) => ({
        key: `stop-${i}`,
        kind: 'stoppage',
        type: 'Stoppage',
        color: 'error',
        detail: a.message,
        target: '/actuals',
        action: 'Live IoT',
      })),
      ...(iotInsights?.speedDropAlerts || []).map((a: any, i: number) => ({
        key: `drop-${i}`,
        kind: 'speed_drop',
        type: 'Speed Drop',
        color: 'warning',
        detail: a.message,
        target: '/actuals',
        action: 'Live IoT',
      })),
      ...(iotInsights?.lateStartAlerts || []).map((a: any, i: number) => ({
        key: `late-${i}`,
        kind: 'late_start',
        type: a.type === 'not_started' ? 'Not Started' : 'Start Delay',
        color: 'error',
        detail: a.message,
        target: '/production',
        action: 'Production',
      })),
    ];
    if (alertTypeFilter === 'all') return all;
    return all.filter((item) => item.kind === alertTypeFilter);
  }, [iotInsights, alertTypeFilter]);

  if (isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" tip="Loading planning dashboard..." />
      </div>
    );
  }

  const trendSlice = chartWindow === '7d' ? stats.combinedTrend.slice(-7) : stats.combinedTrend;

  const sewingCols = [
    {
      title: 'Order / Style',
      width: 215,
      render: (_: any, r: any) => (
        <div style={{ lineHeight: 1.3 }}>
          <strong style={{ color: '#0F4C5C', fontSize: 13 }}>{r.internalOrderNo}</strong>
          <div style={{ fontSize: 11.5, color: '#64748B', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {r.styleNo} · {r.buyerName}
          </div>
        </div>
      ),
    },
    {
      title: 'Line',
      dataIndex: 'sewingLineName',
      width: 155,
      render: (v: string) => <span style={{ whiteSpace: 'nowrap', color: '#1E293B' }}>{v || '—'}</span>,
    },
    {
      title: 'Schedule',
      width: 150,
      align: 'center' as const,
      render: (_: any, r: any) => (
        <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: '#334155', fontWeight: 500 }}>
          {r.startDate ? `${String(r.startDate).slice(5)} → ${String(r.endDate || r.startDate).slice(5)}` : '—'}
        </span>
      ),
    },
    {
      title: 'Qty (pcs)',
      dataIndex: 'totalQuantity',
      width: 96,
      align: 'right' as const,
      render: (v: number) => (
        <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: '#0F172A' }}>
          {(Number(v) || 0).toLocaleString()}
        </span>
      ),
    },
    {
      title: 'Ship Date',
      width: 98,
      align: 'center' as const,
      render: (_: any, r: any) => {
        const d = r.deliveryDate || r.shipmentDate;
        return (
          <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: '#334155' }}>
            {d ? String(d).slice(5) : '—'}
          </span>
        );
      },
    },
    {
      title: 'Status',
      dataIndex: 'status',
      width: 102,
      align: 'center' as const,
      render: (v: string) => (
        <Tag
          color={v === 'delayed' ? 'error' : v === 'tight' ? 'warning' : 'success'}
          style={{ margin: 0, whiteSpace: 'nowrap' }}
        >
          {v === 'delayed' ? 'Delayed' : v === 'tight' ? 'Tight' : 'On Time'}
        </Tag>
      ),
    },
  ];

  const cuttingCols = [
    {
      title: 'Order / Style',
      width: 220,
      render: (_: any, r: any) => (
        <div style={{ lineHeight: 1.3 }}>
          <strong style={{ color: '#4F46E5', fontSize: 13 }}>{r.internalOrderNo}</strong>
          <div style={{ fontSize: 11.5, color: '#64748B', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {r.styleNo} · {r.buyerName}
          </div>
        </div>
      ),
    },
    {
      title: 'Cutting Table',
      dataIndex: 'cuttingTableName',
      width: 220,
      render: (v: string) => <span style={{ whiteSpace: 'nowrap' }}>{v || '—'}</span>,
    },
    {
      title: 'Window',
      width: 155,
      align: 'center' as const,
      render: (_: any, r: any) => (
        <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}>
          {r.startDate ? `${String(r.startDate).slice(5)} → ${String(r.endDate || r.startDate).slice(5)}` : '—'}
        </span>
      ),
    },
    {
      title: 'Qty (pcs)',
      dataIndex: 'totalQuantity',
      width: 100,
      align: 'right' as const,
      render: (v: number) => (
        <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
          {(Number(v) || 0).toLocaleString()}
        </span>
      ),
    },
  ];

  const tnaCols = [
    {
      title: 'Order / Style',
      width: 205,
      render: (_: any, r: any) => (
        <div style={{ lineHeight: 1.3 }}>
          <strong style={{ color: '#0F172A', fontSize: 13 }}>{r.orderNo}</strong>
          <div style={{ fontSize: 11.5, color: '#64748B', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {r.styleNo} · {r.buyerName}
          </div>
        </div>
      ),
    },
    { title: 'Stage', dataIndex: 'stageName', width: 145, render: (v: string) => <span style={{ whiteSpace: 'nowrap' }}>{v}</span> },
    { title: 'Vendor', dataIndex: 'vendorName', width: 160, render: (v: string) => <span style={{ whiteSpace: 'nowrap' }}>{v}</span> },
    { title: 'Planned', dataIndex: 'plannedDate', align: 'center' as const, width: 106, render: (v: string) => <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{v}</span> },
    { title: 'Actual', dataIndex: 'actualDate', align: 'center' as const, width: 106, render: (v: string) => <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{v}</span> },
    {
      title: 'Status',
      dataIndex: 'bucket',
      align: 'center' as const,
      width: 112,
      render: (v: string) => (
        <Tag
          color={v === 'Received' ? 'success' : v === 'Delayed' ? 'error' : v === 'In Progress' ? 'blue' : 'default'}
          style={{ margin: 0, whiteSpace: 'nowrap' }}
        >
          {v}
        </Tag>
      ),
    },
  ];

  const openOrdersDrill = (title: string, subtitle: string, accent: string, rows: any[], route = '/production', routeLabel = 'Open Production Gantt') => {
    setDrillSearch('');
    setDrilldown({ title, subtitle, accent, route, routeLabel, mode: 'table', columns: sewingCols, rows });
  };

  const openCuttingDrill = (title: string, subtitle: string, rows: any[]) => {
    setDrillSearch('');
    setDrilldown({
      title,
      subtitle,
      accent: '#4F46E5',
      route: '/cutting-board',
      routeLabel: 'Open Cutting Board',
      mode: 'table',
      columns: cuttingCols,
      rows,
    });
  };

  const openTnaDrill = (title: string, subtitle: string, accent: string, rows: any[]) => {
    setDrillSearch('');
    setDrilldown({
      title,
      subtitle,
      accent,
      route: '/ta-calendar',
      routeLabel: 'Open T&A Route Grids',
      mode: 'table',
      columns: tnaCols,
      rows,
    });
  };

  const kpiCards = [
    {
      label: 'Total Orders',
      value: `${stats.totalOrders}`,
      sub: `${stats.totalPlannedQty.toLocaleString()} pcs planned`,
      color: '#0F4C5C',
      bg: '#E6F2F5',
      icon: <ShoppingOutlined />,
      onClick: () =>
        openOrdersDrill(
          'All Scheduled Orders',
          `${stats.barsCount} scheduled · ${stats.totalOrders} total in ESSTEE · ${stats.totalPlannedQty.toLocaleString()} pcs`,
          '#0F4C5C',
          stats.allSewingBars,
          '/orders',
          'Open Orders Page'
        ),
    },
    {
      label: 'On-Time Delivery',
      value: `${stats.otdPct}%`,
      sub: `${stats.onTimeBars} / ${stats.barsCount} orders safe`,
      color: '#059669',
      bg: '#ECFDF5',
      icon: <CheckCircleOutlined />,
      onClick: () =>
        openOrdersDrill(
          'On-Time Orders',
          `${stats.onTimeBars} orders safely ahead of shipment date`,
          '#059669',
          stats.allSewingBars.filter((b: any) => b.status === 'on-time')
        ),
    },
    {
      label: 'Tight Buffer (0–2d)',
      value: `${stats.tightBars}`,
      sub: 'Monitor closely',
      color: '#D97706',
      bg: '#FFFBEB',
      icon: <WarningOutlined />,
      onClick: () =>
        openOrdersDrill(
          'Tight Buffer Orders (0–2 Working Days)',
          `${stats.tightBars} orders close to shipment date`,
          '#D97706',
          stats.allSewingBars.filter((b: any) => b.status === 'tight')
        ),
    },
    {
      label: 'Delayed Orders',
      value: `${stats.delayedBars}`,
      sub: 'Past ship date',
      color: '#E11D48',
      bg: '#FFF1F2',
      icon: <CloseCircleOutlined />,
      onClick: () =>
        openOrdersDrill(
          'Delayed Orders',
          `${stats.delayedBars} orders finishing past shipment date`,
          '#E11D48',
          stats.allSewingBars.filter((b: any) => b.status === 'delayed')
        ),
    },
    {
      label: 'Cutting Load',
      value: `${stats.cutActiveTables} / ${stats.cutTablesCount}`,
      sub: `${stats.totalCuttingQty.toLocaleString()} pcs on tables`,
      color: '#4F46E5',
      bg: '#EEF2FF',
      icon: <ScissorOutlined />,
      onClick: () =>
        openCuttingDrill(
          'All Cutting Table Schedules',
          `${stats.allCuttingBars.length} orders · ${stats.totalCuttingQty.toLocaleString()} pcs across ${stats.cutActiveTables} active tables`,
          stats.allCuttingBars
        ),
    },
    {
      label: 'T&A / VAP Delayed',
      value: `${stats.tnaDelayed}`,
      sub: `${stats.tnaReceived} / ${stats.tnaTotal} cleared`,
      color: '#EA580C',
      bg: '#FFF7ED',
      icon: <ClockCircleOutlined />,
      onClick: () =>
        openTnaDrill(
          'Delayed T&A / VAP Stages',
          `${stats.tnaDelayed} overdue or Not Received vendor stages`,
          '#EA580C',
          stats.delayedStages
        ),
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* 1. Vibrant Clean Header */}
      <div
        className="page-header"
        style={{ marginBottom: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}
      >
        <div>
          <h2 style={{ margin: 0, color: '#0F4C5C', fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em' }}>
            Dashboard
          </h2>
          <div style={{ fontSize: 13, color: '#64748B' }}>
            ESSTEE EXPORTS live command view across Orders, Sewing, Cutting, T&amp;A / VAP, and Floor IoT.
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          {totalIotAlerts > 0 && (
            <Button
              danger
              shape="round"
              icon={alertsExpanded ? <UpOutlined /> : <DownOutlined />}
              onClick={() => setAlertsExpanded((v) => !v)}
              style={{
                background: alertsExpanded ? '#E11D48' : '#FFF1F2',
                borderColor: '#FECDD3',
                color: alertsExpanded ? '#FFFFFF' : '#BE123C',
                fontWeight: 600,
              }}
            >
              Live IoT Alerts ({totalIotAlerts})
            </Button>
          )}
          <Button icon={<CalendarOutlined />} onClick={() => navigate('/ta-calendar')}>
            T&amp;A Grids
          </Button>
          <Button icon={<ScissorOutlined />} onClick={() => navigate('/cutting-board')}>
            Cutting Board
          </Button>
          <Button icon={<ScheduleOutlined />} onClick={() => navigate('/production')}>
            Production Gantt
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/orders')}>
            New Order
          </Button>
        </div>
      </div>

      {/* 2. Collapsible Live Floor IoT Alerts Dropdown (Closed by Default) */}
      {totalIotAlerts > 0 && alertsExpanded && (
        <Card
          size="small"
          style={{
            borderRadius: 14,
            borderColor: '#FECDD3',
            borderTop: '3px solid #E11D48',
            background: '#FFFFFF',
          }}
          bodyStyle={{ padding: '12px 14px' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <strong style={{ color: '#9F1239', fontSize: 13.5 }}>Live Floor IoT Alerts</strong>
              <Segmented
                size="small"
                value={alertTypeFilter}
                onChange={(v) => setAlertTypeFilter(v as any)}
                options={[
                  { value: 'all', label: `All (${totalIotAlerts})` },
                  { value: 'stoppage', label: `Stoppage (${stoppageCount})` },
                  { value: 'speed_drop', label: `Speed Drop (${speedDropCount})` },
                  { value: 'late_start', label: `Start Delay (${lateStartCount})` },
                ]}
              />
            </div>
            <Button size="small" type="primary" ghost onClick={() => navigate('/actuals')}>
              Open Live IoT <ArrowRightOutlined />
            </Button>
          </div>
          <Table
            size="small"
            bordered
            sticky
            pagination={false}
            rowKey="key"
            dataSource={iotAlertRows}
            scroll={{ x: 640, y: 210 }}
            columns={[
              {
                title: 'Type',
                dataIndex: 'type',
                width: 118,
                align: 'center' as const,
                render: (v: string, r: any) => <Tag color={r.color} style={{ margin: 0 }}>{v}</Tag>,
              },
              { title: 'Alert Details', dataIndex: 'detail' },
              {
                title: 'Open',
                width: 96,
                align: 'center' as const,
                render: (_: any, r: any) => (
                  <Button size="small" type="link" onClick={() => navigate(r.target)}>
                    {r.action}
                  </Button>
                ),
              },
            ]}
          />
        </Card>
      )}

      {/* 3. 6 Vibrant Color-Coded KPI Cards */}
      <Row gutter={[12, 12]}>
        {kpiCards.map((k, idx) => (
          <Col xs={12} sm={8} lg={4} key={k.label}>
            <div
              onClick={k.onClick}
              title={`Tap to view ${k.label} details right here`}
              style={{
                background: '#FFFFFF',
                borderRadius: 14,
                border: '1px solid #E2E8F0',
                borderTop: `4px solid ${k.color}`,
                padding: '14px 14px 12px',
                cursor: 'pointer',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                boxShadow: '0 3px 12px rgba(15, 23, 42, 0.04)',
                animation: `talmoFadeUp 0.4s cubic-bezier(0.22, 1, 0.36, 1) ${idx * 45}ms both`,
                transition: 'transform 0.16s ease, box-shadow 0.16s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)';
                e.currentTarget.style.boxShadow = '0 10px 22px rgba(15, 23, 42, 0.08)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.boxShadow = '0 3px 12px rgba(15, 23, 42, 0.04)';
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: '#475569' }}>{k.label}</span>
                <span
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 8,
                    background: k.bg,
                    color: k.color,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 14,
                    flexShrink: 0,
                  }}
                >
                  {k.icon}
                </span>
              </div>
              <div style={{ fontSize: 24, fontWeight: 800, color: k.color, marginTop: 8, lineHeight: 1.15, fontVariantNumeric: 'tabular-nums' }}>
                {k.value}
              </div>
              <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 5 }}>{k.sub}</div>
            </div>
          </Col>
        ))}
      </Row>

      {/* 4. 3-Column Colored Visual Analytics Row (Animated Area + Delivery Donut + T&A Status Bars) */}
      <Row gutter={[12, 12]}>
        {/* Left: Sewing vs Cutting Animated Area Chart */}
        <Col xs={24} lg={11}>
          <Card
            size="small"
            style={{ borderRadius: 14, borderColor: '#E2E8F0', height: '100%' }}
            bodyStyle={{ padding: '14px 16px' }}
            title={
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: '#0F4C5C' }}>
                  Daily Sewing vs Cutting Output
                </span>
                <Segmented
                  size="small"
                  value={chartWindow}
                  onChange={(v) => setChartWindow(v as '7d' | '14d')}
                  options={[
                    { value: '7d', label: '7d' },
                    { value: '14d', label: '14d' },
                  ]}
                />
              </div>
            }
          >
            <div style={{ width: '100%', height: 228 }}>
              {trendSlice.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No planned daily output yet." />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trendSlice} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                    <defs>
                      <linearGradient id="sewGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#0F4C5C" stopOpacity={0.28} />
                        <stop offset="100%" stopColor="#0F4C5C" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="cutGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#4F46E5" stopOpacity={0.22} />
                        <stop offset="100%" stopColor="#4F46E5" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        borderRadius: 10,
                        border: '1px solid #CBD5E1',
                        fontSize: 12,
                        boxShadow: '0 8px 22px rgba(15, 23, 42, 0.1)',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Area
                      type="monotone"
                      dataKey="sewing"
                      name="Sewing (pcs)"
                      stroke="#0F4C5C"
                      strokeWidth={2.5}
                      fill="url(#sewGrad)"
                      isAnimationActive
                      animationDuration={850}
                    />
                    <Area
                      type="monotone"
                      dataKey="cutting"
                      name="Cutting (pcs)"
                      stroke="#4F46E5"
                      strokeWidth={2.2}
                      fill="url(#cutGrad)"
                      isAnimationActive
                      animationDuration={950}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </Card>
        </Col>

        {/* Middle: Delivery Health Donut */}
        <Col xs={24} md={12} lg={6}>
          <Card
            size="small"
            style={{ borderRadius: 14, borderColor: '#E2E8F0', height: '100%' }}
            bodyStyle={{ padding: '14px 16px' }}
            title={<span style={{ fontSize: 14, fontWeight: 700, color: '#0F4C5C' }}>Delivery Health</span>}
          >
            <div style={{ width: '100%', height: 228, position: 'relative' }}>
              {stats.deliveryPie.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No scheduled orders." />
              ) : (
                <>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={stats.deliveryPie}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={54}
                        outerRadius={78}
                        paddingAngle={3}
                        isAnimationActive
                        animationDuration={800}
                        style={{ cursor: 'pointer' }}
                        onClick={(entry: any) => {
                          const name = String(entry?.name || '');
                          const statusKey = name === 'On Time' ? 'on-time' : name === 'Tight' ? 'tight' : 'delayed';
                          const col = name === 'On Time' ? '#059669' : name === 'Tight' ? '#D97706' : '#E11D48';
                          openOrdersDrill(
                            `${name} Orders`,
                            `Filtered directly from Delivery Health chart`,
                            col,
                            stats.allSewingBars.filter((b: any) => b.status === statusKey)
                          );
                        }}
                      >
                        {stats.deliveryPie.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11.5 }} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div
                    style={{
                      position: 'absolute',
                      top: '43%',
                      left: '50%',
                      transform: 'translate(-50%, -50%)',
                      textAlign: 'center',
                      pointerEvents: 'none',
                    }}
                  >
                    <div style={{ fontSize: 22, fontWeight: 800, color: '#059669', lineHeight: 1.1 }}>
                      {stats.otdPct}%
                    </div>
                    <div style={{ fontSize: 10.5, color: '#64748B', fontWeight: 600 }}>OTD</div>
                  </div>
                </>
              )}
            </div>
          </Card>
        </Col>

        {/* Right: T&A Stage Status Animated Bars */}
        <Col xs={24} md={12} lg={7}>
          <Card
            size="small"
            style={{ borderRadius: 14, borderColor: '#E2E8F0', height: '100%' }}
            bodyStyle={{ padding: '14px 16px' }}
            title={
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: '#0F4C5C' }}>T&amp;A Stage Breakdown</span>
                <Button size="small" type="link" style={{ padding: 0 }} onClick={() => navigate('/ta-calendar')}>
                  View All <ArrowRightOutlined />
                </Button>
              </div>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 14, height: 228 }}>
              {stats.tnaBreakdown.map((item, idx) => {
                const pct = stats.tnaTotal > 0 ? Math.round((item.count / stats.tnaTotal) * 100) : 0;
                return (
                  <div
                    key={item.label}
                    onClick={() =>
                      openTnaDrill(
                        `T&A Stages — ${item.label}`,
                        `${item.count} stage(s) currently in "${item.label}" status`,
                        item.color,
                        stats.allTnaStages.filter((st: any) => st.bucket === item.label)
                      )
                    }
                    title={`Tap to view ${item.label} T&A stages`}
                    style={{ cursor: 'pointer', padding: '4px 6px', borderRadius: 8, transition: 'background 0.15s ease' }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = item.bg)}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: '#334155' }}>{item.label}</span>
                      <span style={{ fontSize: 12.5, fontWeight: 700, color: item.color, fontVariantNumeric: 'tabular-nums' }}>
                        {item.count} <span style={{ color: '#94A3B8', fontWeight: 500 }}>({pct}%)</span>
                      </span>
                    </div>
                    <div style={{ height: 10, borderRadius: 999, background: item.bg, overflow: 'hidden' }}>
                      <div
                        className="talmo-progress-fill"
                        style={{
                          width: `${pct}%`,
                          background: item.color,
                          animationDelay: `${idx * 70}ms`,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
              <div
                style={{
                  marginTop: 4,
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: '#F0F9FF',
                  border: '1px solid #BAE6FD',
                  fontSize: 12,
                  color: '#0369A1',
                  fontWeight: 600,
                  display: 'flex',
                  justifyContent: 'space-between',
                }}
              >
                <span>Total Stages Tracked</span>
                <span>{stats.tnaTotal} stages</span>
              </div>
            </div>
          </Card>
        </Col>
      </Row>

      {/* 5. 2-Column Rich Operational Row (Sewing Lines + Buyer / Upcoming Shipments) */}
      <Row gutter={[12, 12]}>
        {/* Sewing Line Summary */}
        <Col xs={24} lg={13}>
          <Card
            size="small"
            style={{ borderRadius: 14, borderColor: '#E2E8F0', height: '100%' }}
            bodyStyle={{ padding: '12px 14px' }}
            title={
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: '#0F4C5C' }}>
                  Sewing Line Summary ({stats.activeLinesCount}/{stats.totalLines} active)
                </span>
                <Button size="small" type="link" style={{ padding: 0 }} onClick={() => navigate('/production')}>
                  Open Gantt <ArrowRightOutlined />
                </Button>
              </div>
            }
          >
            <div style={{ maxHeight: 270, overflowY: 'auto', paddingRight: 4 }}>
              {stats.lineRows.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No sewing lines configured." />
              ) : (
                stats.lineRows.map((l, idx) => {
                  const barCol = l.state === 'delayed' ? '#E11D48' : l.state === 'tight' ? '#D97706' : '#0284C7';
                  const tagColor = l.state === 'delayed' ? 'error' : l.state === 'tight' ? 'warning' : 'success';
                  const tagLabel = l.orders === 0 ? 'Free' : l.state === 'delayed' ? 'Delayed' : l.state === 'tight' ? 'Tight' : 'On Track';
                  return (
                    <div
                      key={l.key}
                      onClick={() =>
                        openOrdersDrill(
                          `${l.name} — Scheduled Orders`,
                          `${l.orders} order(s) · ${l.qty.toLocaleString()} pcs · ${l.eff}% efficiency · ${l.window}`,
                          l.state === 'delayed' ? '#E11D48' : l.state === 'tight' ? '#D97706' : '#0284C7',
                          stats.allSewingBars.filter(
                            (b: any) => String(b.sewingLineId) === l.key || b.sewingLineName === l.name
                          )
                        )
                      }
                      title={`Tap to view orders on ${l.name}`}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(145px, 1.2fr) minmax(120px, 1.4fr) 74px 72px',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 6px',
                        borderBottom: '1px solid #F1F5F9',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {l.name}
                        </div>
                        <div style={{ fontSize: 11, color: '#64748B' }}>
                          {l.orders} ord · {l.eff}% eff · {l.window}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{ flex: 1, height: 8, borderRadius: 999, background: '#F1F5F9', overflow: 'hidden' }}>
                          <div
                            className="talmo-progress-fill"
                            style={{ width: `${l.utilPct}%`, background: barCol, animationDelay: `${idx * 35}ms` }}
                          />
                        </div>
                        <span style={{ fontSize: 11.5, fontWeight: 700, color: '#334155', width: 32, textAlign: 'right' }}>
                          {l.utilPct}%
                        </span>
                      </div>
                      <div style={{ textAlign: 'right', fontSize: 12, fontWeight: 700, color: '#0F4C5C', fontVariantNumeric: 'tabular-nums' }}>
                        {l.qty.toLocaleString()}
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <Tag color={l.orders === 0 ? 'default' : tagColor} style={{ margin: 0, fontSize: 11 }}>
                          {tagLabel}
                        </Tag>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Card>
        </Col>

        {/* Buyer Breakdown + Upcoming Shipments */}
        <Col xs={24} lg={11}>
          <Card
            size="small"
            style={{ borderRadius: 14, borderColor: '#E2E8F0', height: '100%' }}
            bodyStyle={{ padding: '12px 14px' }}
            title={
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: '#0F4C5C' }}>
                  {rightTab === 'buyers' ? 'Buyer Breakdown' : 'Upcoming Shipments (14d)'}
                </span>
                <Segmented
                  size="small"
                  value={rightTab}
                  onChange={(v) => setRightTab(v as 'buyers' | 'upcoming')}
                  options={[
                    { value: 'buyers', label: `Buyers (${stats.buyerRows.length})` },
                    { value: 'upcoming', label: `Shipping (${stats.upcomingShips.length})` },
                  ]}
                />
              </div>
            }
          >
            {rightTab === 'buyers' ? (
              <Table
                size="small"
                pagination={false}
                rowKey="key"
                dataSource={stats.buyerRows}
                scroll={{ y: 228 }}
                onRow={(r: any) => ({
                  style: { cursor: 'pointer' },
                  onClick: () =>
                    openOrdersDrill(
                      `Buyer: ${r.buyer}`,
                      `${r.orders} order(s) · ${r.qty.toLocaleString()} pcs · ${r.onTime} on time · ${r.delayed} delayed`,
                      '#0F4C5C',
                      stats.allSewingBars.filter((b: any) => String(b.buyerName || 'Other') === r.buyer)
                    ),
                })}
                columns={[
                  { title: 'Buyer', dataIndex: 'buyer', render: (v: string) => <strong style={{ color: '#0F4C5C' }}>{v}</strong> },
                  { title: 'Orders', dataIndex: 'orders', align: 'center' as const, width: 70 },
                  { title: 'Qty (pcs)', dataIndex: 'qty', align: 'right' as const, width: 95, render: (v: number) => v.toLocaleString() },
                  { title: 'On Time', dataIndex: 'onTime', align: 'center' as const, width: 76, render: (v: number) => <Tag color="success" style={{ margin: 0 }}>{v}</Tag> },
                  { title: 'Delayed', dataIndex: 'delayed', align: 'center' as const, width: 76, render: (v: number) => <Tag color={v > 0 ? 'error' : 'default'} style={{ margin: 0 }}>{v}</Tag> },
                ]}
              />
            ) : (
              <Table
                size="small"
                pagination={false}
                rowKey="key"
                dataSource={stats.upcomingShips}
                scroll={{ y: 228 }}
                onRow={(r: any) => ({
                  style: { cursor: 'pointer' },
                  onClick: () => {
                    setDrillSearch('');
                    setDrilldown({
                      title: `${r.orderNo} — ${r.styleNo}`,
                      subtitle: `Shipment due in ${r.daysLeft} day(s)`,
                      accent: r.daysLeft <= 3 ? '#E11D48' : '#0284C7',
                      route: '/production',
                      routeLabel: 'Open Production Gantt',
                      mode: 'tiles',
                      tiles: [
                        { label: 'Order No', value: r.orderNo },
                        { label: 'Style No', value: r.styleNo },
                        { label: 'Buyer', value: r.buyerName },
                        { label: 'Sewing Line', value: r.line },
                        { label: 'Order Qty', value: `${r.qty.toLocaleString()} pcs` },
                        { label: 'Ship Date', value: r.shipDate },
                        { label: 'Days Left', value: `${r.daysLeft} day(s)`, danger: r.daysLeft <= 3 },
                        { label: 'Status', value: r.status === 'delayed' ? 'Delayed' : r.status === 'tight' ? 'Tight' : 'On Time', danger: r.status === 'delayed' },
                      ],
                    });
                  },
                })}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No shipments due in next 14 days." /> }}
                columns={[
                  {
                    title: 'Order / Style',
                    render: (_: any, r: any) => (
                      <div>
                        <strong style={{ color: '#0F172A' }}>{r.orderNo}</strong>
                        <div style={{ fontSize: 11, color: '#64748B' }}>{r.styleNo} · {r.buyerName}</div>
                      </div>
                    ),
                  },
                  { title: 'Qty', dataIndex: 'qty', align: 'right' as const, width: 75, render: (v: number) => v.toLocaleString() },
                  { title: 'Ship', dataIndex: 'shipDate', align: 'center' as const, width: 76, render: (v: string) => v.slice(5) },
                  {
                    title: 'Due',
                    dataIndex: 'daysLeft',
                    align: 'center' as const,
                    width: 68,
                    render: (v: number) => <Tag color={v <= 3 ? 'error' : v <= 7 ? 'warning' : 'blue'} style={{ margin: 0 }}>{v}d</Tag>,
                  },
                ]}
              />
            )}
          </Card>
        </Col>
      </Row>

      {/* 6. 2-Column Control Row (Attention Required Delayed T&A + Cutting Board Load) */}
      <Row gutter={[12, 12]}>
        <Col xs={24} lg={13}>
          <Card
            size="small"
            style={{ borderRadius: 14, borderColor: stats.delayedStages.length > 0 ? '#FECDD3' : '#E2E8F0', height: '100%' }}
            bodyStyle={{ padding: '12px 14px' }}
            title={
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: '#BE123C' }}>
                  Attention Required — Delayed T&amp;A Stages ({stats.delayedStages.length})
                </span>
                <Button size="small" type="link" style={{ padding: 0 }} onClick={() => navigate('/ta-calendar')}>
                  Open T&amp;A <ArrowRightOutlined />
                </Button>
              </div>
            }
          >
            <Table
              size="small"
              sticky
              pagination={false}
              rowKey="key"
              dataSource={stats.delayedStages}
              scroll={{ x: 580, y: 225 }}
              onRow={(r: any) => ({
                style: { cursor: 'pointer' },
                onClick: () => {
                  setDrillSearch('');
                  setDrilldown({
                    title: `${r.orderNo} — ${r.stageName}`,
                    subtitle: `Delayed T&A Stage Details`,
                    accent: '#BE123C',
                    route: '/ta-calendar',
                    routeLabel: 'Open & Update in T&A',
                    mode: 'tiles',
                    tiles: [
                      { label: 'Order No', value: r.orderNo },
                      { label: 'Style No', value: r.styleNo },
                      { label: 'Buyer', value: r.buyerName || '—' },
                      { label: 'Stage', value: r.stageName },
                      { label: 'Vendor', value: r.vendorName },
                      { label: 'Sent Date', value: r.sentDate || '—' },
                      { label: 'Planned Receive', value: r.plannedDate || '—', danger: true },
                      { label: 'Actual Receive', value: r.actualDate || '—' },
                      { label: 'Status', value: r.status === 'Not Received' ? 'Not Received' : 'Overdue', danger: true },
                      { label: 'Remarks', value: r.remarks || '—' },
                    ],
                  });
                },
              })}
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="All T&A stages are on track!" /> }}
              columns={[
                {
                  title: 'Order / Style',
                  width: 140,
                  render: (_: any, r: any) => (
                    <div>
                      <strong style={{ color: '#0F172A' }}>{r.orderNo}</strong>
                      <div style={{ fontSize: 11, color: '#64748B' }}>{r.styleNo} · {r.buyerName}</div>
                    </div>
                  ),
                },
                { title: 'Stage', dataIndex: 'stageName' },
                { title: 'Vendor', dataIndex: 'vendorName' },
                { title: 'Planned', dataIndex: 'plannedDate', align: 'center' as const, width: 92 },
                {
                  title: 'Status',
                  dataIndex: 'status',
                  align: 'center' as const,
                  width: 108,
                  render: (v: string) => <Tag color="error" style={{ margin: 0 }}>{v === 'Not Received' ? 'Not Received' : 'Overdue'}</Tag>,
                },
              ]}
            />
          </Card>
        </Col>

        <Col xs={24} lg={11}>
          <Card
            size="small"
            style={{ borderRadius: 14, borderColor: '#E2E8F0', height: '100%' }}
            bodyStyle={{ padding: '12px 14px' }}
            title={
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: '#4F46E5' }}>
                  Cutting Board Load ({stats.cutActiveTables}/{stats.cutTablesCount} active)
                </span>
                <Button size="small" type="link" style={{ padding: 0 }} onClick={() => navigate('/cutting-board')}>
                  Open Cutting <ArrowRightOutlined />
                </Button>
              </div>
            }
          >
            <div style={{ maxHeight: 235, overflowY: 'auto', paddingRight: 4 }}>
              {stats.tableSummary.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No cutting tables added yet." />
              ) : (
                stats.tableSummary.map((t, idx) => (
                  <div
                    key={t.key}
                    onClick={() =>
                      openCuttingDrill(
                        `${t.name} — Cutting Schedule`,
                        `${t.orders} order(s) · ${t.qty.toLocaleString()} pcs · Cap ${t.capPerDay.toLocaleString()}/day · ${t.window}`,
                        stats.allCuttingBars.filter(
                          (b: any) => String(b.cuttingTableId) === t.key || b.cuttingTableName === t.name
                        )
                      )
                    }
                    title={`Tap to view orders on ${t.name}`}
                    style={{
                      padding: '10px 6px',
                      borderBottom: '1px solid #F1F5F9',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                      <strong style={{ fontSize: 13, color: '#0F172A' }}>{t.name}</strong>
                      <span style={{ fontSize: 12, fontWeight: 700, color: '#4F46E5', fontVariantNumeric: 'tabular-nums' }}>
                        {t.qty.toLocaleString()} pcs · {t.orders} ord
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ flex: 1, height: 8, borderRadius: 999, background: '#EEF2FF', overflow: 'hidden' }}>
                        <div
                          className="talmo-progress-fill"
                          style={{ width: `${t.loadPct}%`, background: '#4F46E5', animationDelay: `${idx * 60}ms` }}
                        />
                      </div>
                      <span style={{ fontSize: 11.5, color: '#64748B', minWidth: 96, textAlign: 'right' }}>
                        {t.window}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </Col>
      </Row>

      {/* 7. Tap-to-View In-Dashboard Drilldown Modal (no page navigation needed!) */}
      <Modal
        centered
        open={Boolean(drilldown)}
        onCancel={() => setDrilldown(null)}
        width={drilldown?.mode === 'tiles' ? 620 : '90vw'}
        style={{ maxWidth: drilldown?.mode === 'tiles' ? 620 : 1020 }}
        bodyStyle={{ padding: '14px 18px 18px' }}
        title={
          drilldown ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingRight: 28 }}>
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 999,
                  background: drilldown.accent,
                  flexShrink: 0,
                }}
              />
              <div>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#0F172A', lineHeight: 1.2 }}>
                  {drilldown.title}
                </div>
                <div style={{ fontSize: 12, fontWeight: 400, color: '#64748B' }}>
                  {drilldown.subtitle}
                </div>
              </div>
            </div>
          ) : (
            'Details'
          )
        }
        footer={
          drilldown && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
              <span style={{ fontSize: 12, color: '#64748B' }}>
                {drilldown.mode === 'table'
                  ? `Showing ${(drilldown.rows || []).length} record(s)`
                  : 'Brief details view'}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button onClick={() => setDrilldown(null)}>Close</Button>
                <Button
                  type="primary"
                  onClick={() => {
                    const target = drilldown.route;
                    setDrilldown(null);
                    navigate(target);
                  }}
                >
                  {drilldown.routeLabel} <ArrowRightOutlined />
                </Button>
              </div>
            </div>
          )
        }
      >
        {drilldown && drilldown.mode === 'tiles' && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
              gap: 10,
            }}
          >
            {(drilldown.tiles || []).map((t) => (
              <div
                key={t.label}
                style={{
                  background: t.danger ? '#FEF2F2' : '#F8FAFC',
                  border: `1px solid ${t.danger ? '#FECACA' : '#E2E8F0'}`,
                  borderRadius: 10,
                  padding: '9px 12px',
                }}
              >
                <div
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    color: t.danger ? '#B91C1C' : '#64748B',
                    textTransform: 'uppercase',
                    letterSpacing: '0.03em',
                    marginBottom: 2,
                  }}
                >
                  {t.label}
                </div>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: t.danger ? '#991B1B' : '#0F172A' }}>
                  {t.value}
                </div>
              </div>
            ))}
          </div>
        )}

        {drilldown && drilldown.mode === 'table' && (() => {
          const q = drillSearch.trim().toLowerCase();
          const filtered = (drilldown.rows || []).filter((r: any) =>
            !q ? true : JSON.stringify(r).toLowerCase().includes(q)
          );
          return (
            <div>
              <Input
                allowClear
                prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
                placeholder="Search order, style, buyer, line, stage..."
                value={drillSearch}
                onChange={(e) => setDrillSearch(e.target.value)}
                style={{ marginBottom: 10, maxWidth: 320 }}
              />
              <Table
                size="small"
                bordered
                sticky
                tableLayout="fixed"
                pagination={false}
                rowKey={(r: any, i) => r.barKey || r.key || String(r.orderId || r.internalOrderNo || i)}
                columns={drilldown.columns}
                dataSource={filtered}
                scroll={{ x: 810, y: '54vh' }}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No matching records found." /> }}
              />
            </div>
          );
        })()}
      </Modal>
    </div>
  );
};
