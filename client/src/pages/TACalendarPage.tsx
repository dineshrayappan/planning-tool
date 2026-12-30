import React, { useMemo, useState } from 'react';
import {
  Card,
  Typography,
  Empty,
  Row,
  Col,
  Statistic,
  Input,
  Segmented,
  Drawer,
  Modal,
  Space,
  Table,
  Tag,
  Button,
  Select,
  Alert,
  Spin,
  message,
} from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, TableExportPayload } from '../api';
import { useAuth } from '../context/AuthContext';
import { PageExportButtons } from '../components/PageExportButtons';

type RouteGridKey =
  | 'direct'
  | 'single_wap'
  | 'double_wap'
  | 'auto_machine'
  | 'preparation'
  | 'buyer'
  | 'season';

const VAP_RX = /wap|vap|print|embroid|appliqu|foil|sequin|sublim/i;
const AUTO_RX = /auto|automatic|bartack|button|snap|heat\s*seal|laser|programmable/i;
const PREP_RX = /prep|prepar|fusing|kitting|pre-?sew|collar|cuff/i;

function calcAgeingDays(planned: string, todayIso: string): number {
  if (!planned || planned >= todayIso) return 0;
  const t1 = new Date(`${planned}T00:00:00Z`).getTime();
  const t2 = new Date(`${todayIso}T00:00:00Z`).getTime();
  return Math.max(0, Math.round((t2 - t1) / 86400000));
}

function classifyOrderRoutes(row: any): {
  isDirect: boolean;
  isSingleWap: boolean;
  isDoubleWap: boolean;
  isAutoMachine: boolean;
  isPreparation: boolean;
  vapCount: number;
} {
  const stages: any[] = Array.isArray(row.stages) ? row.stages : [];
  const vapCount = stages.filter((s) => VAP_RX.test(String(s.stageName || ''))).length;
  const hasAutoStage = stages.some((s) => AUTO_RX.test(`${s.stageName || ''} ${s.vendorName || ''}`));
  const hasPrepStage = stages.some((s) => PREP_RX.test(`${s.stageName || ''} ${s.vendorName || ''}`));
  return {
    isDirect: vapCount === 0,
    isSingleWap: vapCount === 1,
    isDoubleWap: vapCount >= 2,
    isAutoMachine: hasAutoStage,
    isPreparation: hasPrepStage,
    vapCount,
  };
}

export const TACalendarPage: React.FC = () => {
  const { selectedFactoryId } = useAuth();
  const queryClient = useQueryClient();

  const [selectedGrid, setSelectedGrid] = useState<RouteGridKey>('single_wap');
  const [gridModalOpen, setGridModalOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [buyerFilter, setBuyerFilter] = useState<string>('');
  const [seasonFilter, setSeasonFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'delayed' | 'ontime'>('all');
  const [activeCustom, setActiveCustom] = useState<{ order: any; stageIdx: number; draft: any } | null>(null);

  const todayIso = new Date().toISOString().slice(0, 10);

  const { data: tnaOrders = [], isLoading: tnaLoading } = useQuery({
    queryKey: ['tna-tracker'],
    queryFn: async () => (await api.get('/planning-management/tna-tracker')).data,
  });

  const { data: allPmOrders = [], isLoading: ordersLoading } = useQuery({
    queryKey: ['tna-pm-orders', selectedFactoryId],
    queryFn: async () =>
      (
        await api.get('/planning-management/orders', {
          params: { factoryId: selectedFactoryId || undefined },
        })
      ).data,
  });

  const updateCustomStageMutation = useMutation({
    mutationFn: async () => {
      if (!activeCustom) return null;
      const updatedStages = [...(activeCustom.order.stages || [])];
      updatedStages[activeCustom.stageIdx] = { ...activeCustom.draft };
      return (
        await api.post(`/planning-management/orders/${activeCustom.order.orderId}/tna-stages`, {
          hasCustomTna: true,
          stages: updatedStages,
        })
      ).data;
    },
    onSuccess: () => {
      message.success('T&A stage updated!');
      queryClient.invalidateQueries({ queryKey: ['tna-tracker'] });
      setActiveCustom(null);
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not update T&A stage'),
  });

  // Merge custom T&A tracked orders + Direct orders (no custom T&A stages: Order -> Cutting -> Sewing)
  const unifiedOrders = useMemo(() => {
    const tnaByOrderId = new Map<string, any>();
    for (const t of tnaOrders as any[]) {
      tnaByOrderId.set(String(t.orderId), t);
    }

    const merged: any[] = [];
    for (const o of allPmOrders as any[]) {
      const tna = tnaByOrderId.get(String(o._id));
      const stages: any[] = tna?.stages
        ? tna.stages
        : [
            {
              stageId: 'direct-order',
              stageName: 'Order Creation',
              vendorName: 'Internal',
              plannedReceiveDate: o.orderDate || todayIso,
              actualReceiveDate: o.orderDate || todayIso,
              status: 'Received',
              delayDays: 0,
              isOverdue: false,
            },
            {
              stageId: 'direct-cutting',
              stageName: 'Cutting',
              vendorName: o.planningProfile?.cuttingTableName || 'Internal Cutting',
              plannedReceiveDate: o.planningProfile?.cuttingStartDate || '',
              actualReceiveDate: '',
              status: o.hasCuttingPlan ? 'Sent' : 'Pending',
              delayDays: 0,
              isOverdue: false,
            },
            {
              stageId: 'direct-sewing',
              stageName: 'Sewing',
              vendorName: o.planningProfile?.sewingLineName || 'Internal Sewing',
              plannedReceiveDate: o.planningProfile?.sewingStartDate || o.shipmentDate || '',
              actualReceiveDate: '',
              status: o.hasSewingPlan ? 'Sent' : 'Pending',
              delayDays: 0,
              isOverdue: false,
            },
          ];

      const delayedStages = stages.filter((s) => s.status === 'Not Received' || s.isOverdue);
      const maxAgeing = delayedStages.reduce((mx, s) => {
        const d = s.delayDays > 0 ? s.delayDays : calcAgeingDays(s.plannedReceiveDate || '', todayIso);
        return Math.max(mx, d);
      }, 0);

      const isDelayed = delayedStages.length > 0;
      const route = classifyOrderRoutes({ stages });

      merged.push({
        orderId: String(o._id),
        internalOrderNo: o.internalOrderNo,
        buyerName: o.buyerName || 'Unknown',
        styleNo: o.styleNo || '—',
        styleName: o.styleDescription || '',
        season: o.season || 'Not Set',
        totalQuantity: Number(o.totalQuantity) || 0,
        shipmentDate: o.shipmentDate || '',
        hasCustomTna: Boolean(tna),
        stages,
        delayedStageCount: delayedStages.length,
        isDelayed,
        ageingDays: maxAgeing,
        ...route,
      });
    }
    return merged;
  }, [tnaOrders, allPmOrders, todayIso]);

  const buyerOptions = useMemo(
    () =>
      Array.from(new Set(unifiedOrders.map((o) => o.buyerName).filter(Boolean)))
        .sort()
        .map((v) => ({ value: v, label: v })),
    [unifiedOrders]
  );

  const seasonOptions = useMemo(
    () =>
      Array.from(new Set(['Spring', 'Summer', 'Fall', 'Winter', ...unifiedOrders.map((o) => o.season).filter(Boolean)]))
        .map((v) => ({ value: v, label: v })),
    [unifiedOrders]
  );

  const applyGlobalFilters = (list: any[]) => {
    const q = search.trim().toLowerCase();
    return list.filter((o) => {
      if (buyerFilter && o.buyerName !== buyerFilter) return false;
      if (seasonFilter && o.season !== seasonFilter) return false;
      if (!q) return true;
      return `${o.internalOrderNo} ${o.styleNo} ${o.buyerName} ${o.season}`.toLowerCase().includes(q);
    });
  };

  const gridDefinitions: Array<{
    key: RouteGridKey;
    label: string;
    subtitle: string;
    filterFn: (o: any) => boolean;
  }> = [
    {
      key: 'direct',
      label: 'Direct Orders',
      subtitle: 'Order → Cutting → Sewing (No VAP)',
      filterFn: (o) => o.isDirect,
    },
    {
      key: 'single_wap',
      label: 'Single VAP',
      subtitle: '1 Embroidery / Print / VAP stage',
      filterFn: (o) => o.isSingleWap,
    },
    {
      key: 'double_wap',
      label: 'Double VAP',
      subtitle: '2+ Embroidery / Print / VAP stages',
      filterFn: (o) => o.isDoubleWap,
    },
    {
      key: 'auto_machine',
      label: 'Auto Machine',
      subtitle: 'Automatic / Bartack / Heat Seal',
      filterFn: (o) => o.isAutoMachine,
    },
    {
      key: 'preparation',
      label: 'Preparation',
      subtitle: 'Fusing / Kitting / Pre-Sewing',
      filterFn: (o) => o.isPreparation,
    },
    {
      key: 'buyer',
      label: 'By Buyer',
      subtitle: buyerFilter ? `Buyer: ${buyerFilter}` : 'All Buyers Breakdown',
      filterFn: () => true,
    },
    {
      key: 'season',
      label: 'By Season',
      subtitle: seasonFilter ? `Season: ${seasonFilter}` : 'All Seasons Breakdown',
      filterFn: () => true,
    },
  ];

  const gridSummaries = useMemo(() => {
    const base = applyGlobalFilters(unifiedOrders);
    return gridDefinitions.map((g) => {
      const items = base.filter(g.filterFn);
      const delayed = items.filter((x) => x.isDelayed);
      const maxAge = delayed.reduce((mx, x) => Math.max(mx, x.ageingDays), 0);
      return {
        ...g,
        total: items.length,
        onTime: items.length - delayed.length,
        delayed: delayed.length,
        maxAge,
      };
    });
  }, [unifiedOrders, search, buyerFilter, seasonFilter]);

  const activeGridDef = gridDefinitions.find((g) => g.key === selectedGrid) || gridDefinitions[0];

  const activeGridOrders = useMemo(() => {
    const base = applyGlobalFilters(unifiedOrders).filter(activeGridDef.filterFn);
    if (statusFilter === 'delayed') return base.filter((o) => o.isDelayed);
    if (statusFilter === 'ontime') return base.filter((o) => !o.isDelayed);
    return base;
  }, [unifiedOrders, search, buyerFilter, seasonFilter, selectedGrid, statusFilter]);

  // Per-Grid Reports (On Time / Delayed / Style Delayed / Ageing)
  const gridReport = useMemo(() => {
    const fullInGrid = applyGlobalFilters(unifiedOrders).filter(activeGridDef.filterFn);
    const total = fullInGrid.length;
    const delayedItems = fullInGrid.filter((o) => o.isDelayed);
    const onTimeCount = total - delayedItems.length;
    const uniqueStylesDelayed = new Set(delayedItems.map((o) => o.styleNo)).size;
    const avgAgeing =
      delayedItems.length > 0
        ? Math.round((delayedItems.reduce((s, o) => s + o.ageingDays, 0) / delayedItems.length) * 10) / 10
        : 0;
    const maxAgeing = delayedItems.reduce((mx, o) => Math.max(mx, o.ageingDays), 0);
    const b0_2 = delayedItems.filter((o) => o.ageingDays <= 2).length;
    const b3_5 = delayedItems.filter((o) => o.ageingDays >= 3 && o.ageingDays <= 5).length;
    const b6p = delayedItems.filter((o) => o.ageingDays > 5).length;
    return {
      total,
      onTimeCount,
      onTimePct: total > 0 ? Math.round((onTimeCount / total) * 100) : 100,
      delayedCount: delayedItems.length,
      delayedPct: total > 0 ? Math.round((delayedItems.length / total) * 100) : 0,
      uniqueStylesDelayed,
      avgAgeing,
      maxAgeing,
      b0_2,
      b3_5,
      b6p,
    };
  }, [unifiedOrders, search, buyerFilter, seasonFilter, selectedGrid]);

  const maxStages = Math.max(0, ...activeGridOrders.map((o) => (o.stages || []).length));
  const stageHeaders = Array.from({ length: maxStages }, (_, idx) => {
    const sample = activeGridOrders.find((o) => o.stages?.[idx])?.stages?.[idx]?.stageName || `Stage ${idx + 1}`;
    return sample;
  });

  const buildGridExport = (): TableExportPayload => {
    const parts: string[] = [`Grid: ${activeGridDef.label}`];
    if (buyerFilter) parts.push(`Buyer: ${buyerFilter}`);
    if (seasonFilter) parts.push(`Season: ${seasonFilter}`);
    if (statusFilter !== 'all') parts.push(`Status: ${statusFilter}`);
    return {
      title: `T&A Report — ${activeGridDef.label}`,
      subtitle: `On Time: ${gridReport.onTimeCount} (${gridReport.onTimePct}%) · Delayed: ${gridReport.delayedCount} · Style Delayed: ${gridReport.uniqueStylesDelayed} · Max Ageing: ${gridReport.maxAgeing}d`,
      filtersSummary: parts.join(' · '),
      fileName: `tna-${selectedGrid}-${todayIso}`,
      columns: [
        { header: 'Order No', width: 14 },
        { header: 'Buyer', width: 12 },
        { header: 'Style', width: 12 },
        { header: 'Season', width: 10, align: 'center' },
        { header: 'Qty', width: 10, align: 'right' },
        { header: 'Ship Date', width: 12, align: 'center' },
        { header: 'Delayed Stages', width: 12, align: 'center' },
        { header: 'Ageing (d)', width: 10, align: 'center' },
        { header: 'Status', width: 11, align: 'center' },
      ],
      rows: activeGridOrders.map((o) => [
        o.internalOrderNo,
        o.buyerName,
        o.styleNo,
        o.season,
        o.totalQuantity,
        o.shipmentDate,
        o.delayedStageCount,
        o.ageingDays,
        o.isDelayed ? 'Delayed' : 'On Time',
      ]),
      totalsRow: [
        'TOTAL',
        `${activeGridOrders.length} orders`,
        `${gridReport.uniqueStylesDelayed} styles delayed`,
        '',
        activeGridOrders.reduce((s, o) => s + o.totalQuantity, 0),
        '',
        '',
        `Max ${gridReport.maxAgeing}d`,
        `${gridReport.onTimePct}% OK`,
      ],
    };
  };

  const renderStageCell = (ord: any, idx: number) => {
    const st = ord.stages?.[idx];
    if (!st) return <span style={{ color: '#CBD5E1' }}>—</span>;

    const isDelayed = st.status === 'Not Received' || st.isOverdue;
    const isEarly = st.status === 'Received' && st.delayDays < 0;
    const isDone = st.status === 'Received' && !isEarly;
    const isSent = st.status === 'Sent';

    const bg = isDelayed ? '#FFF1F2' : isEarly ? '#EFF6FF' : isDone ? '#ECFDF5' : isSent ? '#F0F9FF' : '#F8FAFC';
    const border = isDelayed ? '#FDA4AF' : isEarly ? '#93C5FD' : isDone ? '#86EFAC' : isSent ? '#7DD3FC' : '#E2E8F0';
    const accent = isDelayed ? '#BE123C' : isEarly ? '#1D4ED8' : isDone ? '#15803D' : isSent ? '#0369A1' : '#64748B';
    const shortLbl = isDelayed
      ? 'Delayed'
      : isEarly
      ? `Early ${Math.abs(st.delayDays)}d`
      : isDone
      ? 'On Time'
      : isSent
      ? 'In Prog'
      : 'Pending';

    return (
      <div
        onClick={() => ord.hasCustomTna && setActiveCustom({ order: ord, stageIdx: idx, draft: { ...st } })}
        title={ord.hasCustomTna ? `Click to update ${st.stageName}` : `${st.stageName} (Direct Order)`}
        style={{
          background: bg,
          border: `1px solid ${border}`,
          padding: '4px 7px',
          cursor: ord.hasCustomTna ? 'pointer' : 'default',
          textAlign: 'center',
          lineHeight: 1.25,
          minWidth: 96,
        }}
      >
        <div style={{ fontSize: 10.5, fontWeight: 700, color: accent, whiteSpace: 'nowrap' }}>{shortLbl}</div>
        <div style={{ fontSize: 10, color: '#475569', whiteSpace: 'nowrap' }}>
          {st.plannedReceiveDate ? String(st.plannedReceiveDate).slice(5) : '—'}
        </div>
      </div>
    );
  };

  if (tnaLoading || ordersLoading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" tip="Loading T&A Route Grids..." />
      </div>
    );
  }

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* Header + Global Filters */}
      <div
        className="page-header"
        style={{ marginBottom: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}
      >
        <div>
          <h2 style={{ margin: 0 }}>T&amp;A Route Grids &amp; Reports</h2>
          <Typography.Text style={{ color: '#64748B', fontSize: 13 }}>
            Click any process grid below (Direct Orders, Single VAP, Double VAP, Auto Machine, Preparation, Buyer, or Season) to view stages, delay reports &amp; ageing.
          </Typography.Text>
        </div>
        <Space wrap size={8}>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
            placeholder="Search order, style..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 190 }}
          />
          <Select
            allowClear
            placeholder="All Buyers"
            value={buyerFilter || undefined}
            onChange={(v) => setBuyerFilter(v || '')}
            style={{ width: 140 }}
            options={buyerOptions}
          />
          <Select
            allowClear
            placeholder="All Seasons"
            value={seasonFilter || undefined}
            onChange={(v) => setSeasonFilter(v || '')}
            style={{ width: 135 }}
            options={seasonOptions}
          />
        </Space>
      </div>

      {/* 7 Neat Curved Route / Process Grid Cards — Balanced Full-Width (4 + 3), Zero Empty Space */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        {gridSummaries.map((g, idx) => {
          const hasDelay = g.delayed > 0;
          const accent = hasDelay ? '#BE123C' : '#0F4C5C';
          const basis = idx < 4 ? 'calc(25% - 9px)' : 'calc(33.333% - 8px)';
          return (
            <div
              key={g.key}
              onClick={() => {
                setSelectedGrid(g.key);
                setStatusFilter('all');
                setGridModalOpen(true);
              }}
              style={{
                flex: `1 1 ${basis}`,
                minWidth: 210,
                borderRadius: 14,
                border: hasDelay ? '1px solid #FECDD3' : '1px solid #E2E8F0',
                borderTop: `4px solid ${accent}`,
                background: '#FFFFFF',
                padding: '14px 16px',
                cursor: 'pointer',
                boxShadow: '0 3px 12px rgba(15, 23, 42, 0.05)',
                transition: 'transform 0.15s ease, box-shadow 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)';
                e.currentTarget.style.boxShadow = '0 10px 24px rgba(15, 23, 42, 0.09)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.boxShadow = '0 4px 16px rgba(15, 23, 42, 0.05)';
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <strong style={{ fontSize: 15, color: '#0F172A' }}>{g.label}</strong>
                <span
                  style={{
                    minWidth: 34,
                    height: 34,
                    borderRadius: 12,
                    background: hasDelay ? '#FFF1F2' : '#E6F2F5',
                    color: accent,
                    fontSize: 16,
                    fontWeight: 800,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    paddingInline: 8,
                  }}
                >
                  {g.total}
                </span>
              </div>
              <div style={{ fontSize: 12, color: '#64748B', marginTop: 6, marginBottom: 14 }}>{g.subtitle}</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
                <Tag color="success" style={{ margin: 0, borderRadius: 999, paddingInline: 10 }}>
                  On Time: {g.onTime}
                </Tag>
                <Tag color={hasDelay ? 'error' : 'default'} style={{ margin: 0, borderRadius: 999, paddingInline: 10 }}>
                  Delayed: {g.delayed}
                </Tag>
                {g.maxAge > 0 && (
                  <Tag color="warning" style={{ margin: 0, borderRadius: 999, paddingInline: 10 }}>
                    Max {g.maxAge}d
                  </Tag>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Compact Lower Summary Row — Uses Full Screen Cleanly With No Empty Void */}
      <Row gutter={[12, 12]}>
        <Col xs={24} lg={12}>
          <Card
            size="small"
            title={<span style={{ fontSize: 13.5, fontWeight: 700, color: '#991B1B' }}>Delayed Orders Snapshot</span>}
            style={{ borderRadius: 12, borderColor: '#E2E8F0', height: '100%' }}
            bodyStyle={{ padding: '10px 12px' }}
          >
            {(() => {
              const delayedList = applyGlobalFilters(unifiedOrders)
                .filter((o) => o.isDelayed)
                .sort((a, b) => b.ageingDays - a.ageingDays);
              if (delayedList.length === 0) {
                return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="All orders on track." />;
              }
              return (
                <Table
                  size="small"
                  pagination={false}
                  rowKey="orderId"
                  dataSource={delayedList.slice(0, 6)}
                  columns={[
                    { title: 'Order / Style', render: (_: any, r: any) => <div><strong>{r.internalOrderNo}</strong><div style={{ fontSize: 11, color: '#64748B' }}>{r.styleNo} · {r.buyerName}</div></div> },
                    { title: 'Route', render: (_: any, r: any) => (r.isDoubleWap ? 'Double VAP' : r.isSingleWap ? 'Single VAP' : 'Direct') },
                    { title: 'Ship', dataIndex: 'shipmentDate', align: 'center' as const, render: (v: string) => (v ? v.slice(5) : '—') },
                    { title: 'Ageing', dataIndex: 'ageingDays', align: 'center' as const, render: (v: number) => <Tag color="error" style={{ margin: 0, borderRadius: 999 }}>{v}d</Tag> },
                  ]}
                />
              );
            })()}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card
            size="small"
            title={<span style={{ fontSize: 13.5, fontWeight: 700, color: '#0F4C5C' }}>Buyer &amp; Season Summary</span>}
            style={{ borderRadius: 12, borderColor: '#E2E8F0', height: '100%' }}
            bodyStyle={{ padding: '10px 12px' }}
          >
            {(() => {
              const map = new Map<string, { key: string; buyer: string; season: string; total: number; delayed: number }>();
              for (const o of applyGlobalFilters(unifiedOrders)) {
                const k = `${o.buyerName}__${o.season}`;
                const cur = map.get(k) || { key: k, buyer: o.buyerName, season: o.season, total: 0, delayed: 0 };
                cur.total += 1;
                if (o.isDelayed) cur.delayed += 1;
                map.set(k, cur);
              }
              const rows = Array.from(map.values()).sort((a, b) => b.delayed - a.delayed || b.total - a.total);
              return (
                <Table
                  size="small"
                  pagination={false}
                  rowKey="key"
                  dataSource={rows.slice(0, 6)}
                  columns={[
                    { title: 'Buyer', dataIndex: 'buyer', render: (v: string) => <strong>{v}</strong> },
                    { title: 'Season', dataIndex: 'season' },
                    { title: 'Orders', dataIndex: 'total', align: 'center' as const },
                    { title: 'On Time', align: 'center' as const, render: (_: any, r: any) => <Tag color="success" style={{ margin: 0, borderRadius: 999 }}>{r.total - r.delayed}</Tag> },
                    { title: 'Delayed', dataIndex: 'delayed', align: 'center' as const, render: (v: number) => <Tag color={v > 0 ? 'error' : 'default'} style={{ margin: 0, borderRadius: 999 }}>{v}</Tag> },
                  ]}
                />
              );
            })()}
          </Card>
        </Col>
      </Row>

      {/* Centered Modal Detail Table (Frozen KPI Strip + Frozen Table Header, Scrollable Rows) */}
      <Modal
        centered
        open={gridModalOpen}
        onCancel={() => setGridModalOpen(false)}
        footer={null}
        width="94vw"
        style={{ maxWidth: 1260 }}
        bodyStyle={{ padding: '14px 18px 18px' }}
        title={
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingRight: 28 }}>
            <Space size={8}>
              <span style={{ color: '#0F4C5C', fontWeight: 700, fontSize: 16 }}>{activeGridDef.label}</span>
              <Tag style={{ margin: 0, borderRadius: 999 }}>{activeGridOrders.length} orders</Tag>
            </Space>
            <Space wrap size={8}>
              <Segmented
                size="small"
                value={statusFilter}
                onChange={(v) => setStatusFilter(v as any)}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'delayed', label: 'Delayed' },
                  { value: 'ontime', label: 'On Time' },
                ]}
              />
              <PageExportButtons size="small" buildPayload={buildGridExport} />
            </Space>
          </div>
        }
      >
        {/* Frozen Per-Grid Reports Strip */}
        <Row gutter={[10, 10]} style={{ marginBottom: 12 }}>
          <Col xs={12} md={6}>
            <Card size="small" style={{ borderColor: '#86EFAC', background: '#F0FDF4', borderRadius: 10 }}>
              <Statistic
                title={`${activeGridDef.label} On Time`}
                value={gridReport.onTimeCount}
                suffix={`/ ${gridReport.total} (${gridReport.onTimePct}%)`}
                valueStyle={{ fontSize: 17, color: '#166534', fontWeight: 700 }}
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small" style={{ borderColor: gridReport.delayedCount > 0 ? '#FCA5A5' : '#CBD5E1', background: gridReport.delayedCount > 0 ? '#FEF2F2' : '#FFFFFF', borderRadius: 10 }}>
              <Statistic
                title={`${activeGridDef.label} Delayed`}
                value={gridReport.delayedCount}
                suffix={`(${gridReport.delayedPct}%)`}
                valueStyle={{ fontSize: 17, color: gridReport.delayedCount > 0 ? '#991B1B' : '#0F172A', fontWeight: 700 }}
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small" style={{ borderColor: '#CBD5E1', background: '#FFFFFF', borderRadius: 10 }}>
              <Statistic
                title="Style Delayed (Unique)"
                value={gridReport.uniqueStylesDelayed}
                valueStyle={{ fontSize: 17, color: gridReport.uniqueStylesDelayed > 0 ? '#991B1B' : '#0F172A', fontWeight: 700 }}
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small" style={{ borderColor: '#CBD5E1', background: '#F8FAFC', borderRadius: 10 }}>
              <div style={{ fontSize: 12, color: '#64748B', marginBottom: 4 }}>Ageing (Avg / Max Days)</div>
              <div style={{ fontSize: 17, fontWeight: 700, color: '#0F172A' }}>
                {gridReport.avgAgeing}d <span style={{ color: '#64748B', fontWeight: 400 }}>/</span> {gridReport.maxAgeing}d
              </div>
              <div style={{ fontSize: 11, color: '#475569' }}>
                0–2d: {gridReport.b0_2} · 3–5d: {gridReport.b3_5} · &gt;5d: {gridReport.b6p}
              </div>
            </Card>
          </Col>
        </Row>

        {activeGridOrders.length === 0 ? (
          <Empty
            description={`No orders currently classified under "${activeGridDef.label}". Add matching stages in Planning Management → Custom T&A tab.`}
          />
        ) : (
          <Table
            size="small"
            bordered
            sticky
            rowKey="orderId"
            dataSource={activeGridOrders}
            pagination={false}
            scroll={{ x: Math.max(960, 480 + stageHeaders.length * 108), y: '52vh' }}
            columns={[
              {
                title: 'Order / Style',
                fixed: 'left',
                width: 170,
                render: (_: any, r: any) => (
                  <div>
                    <strong style={{ color: '#0F172A' }}>{r.internalOrderNo}</strong>
                    <div style={{ fontSize: 11, color: '#475569' }}>{r.styleNo} · {r.buyerName}</div>
                  </div>
                ),
              },
              {
                title: 'Season',
                dataIndex: 'season',
                width: 85,
                align: 'center' as const,
              },
              {
                title: 'Qty',
                dataIndex: 'totalQuantity',
                width: 85,
                align: 'right' as const,
                render: (v: number) => v.toLocaleString(),
              },
              {
                title: 'Ship',
                dataIndex: 'shipmentDate',
                width: 90,
                align: 'center' as const,
                render: (v: string) => (v ? v.slice(5) : '—'),
              },
              ...stageHeaders.map((hdr, idx) => ({
                title: `${idx + 1}. ${hdr}`,
                width: 112,
                align: 'center' as const,
                render: (_: any, r: any) => renderStageCell(r, idx),
              })),
              {
                title: 'Ageing',
                dataIndex: 'ageingDays',
                width: 78,
                align: 'center' as const,
                render: (v: number) =>
                  v > 0 ? (
                    <Tag color={v > 5 ? 'error' : v >= 3 ? 'warning' : 'gold'} style={{ margin: 0 }}>
                      {v}d
                    </Tag>
                  ) : (
                    <span style={{ color: '#64748B' }}>0d</span>
                  ),
              },
              {
                title: 'Status',
                width: 90,
                align: 'center' as const,
                render: (_: any, r: any) =>
                  r.isDelayed ? (
                    <Tag color="error" style={{ margin: 0 }}>Delayed</Tag>
                  ) : (
                    <Tag color="success" style={{ margin: 0 }}>On Time</Tag>
                  ),
              },
            ]}
          />
        )}
      </Modal>

      {/* Edit Custom T&A Stage Drawer */}
      <Drawer
        open={Boolean(activeCustom)}
        onClose={() => setActiveCustom(null)}
        width={420}
        title={
          activeCustom
            ? `${activeCustom.order.internalOrderNo} — ${activeCustom.draft.stageName}`
            : 'Update Stage'
        }
        extra={
          <Button
            type="primary"
            loading={updateCustomStageMutation.isPending}
            onClick={() => updateCustomStageMutation.mutate()}
          >
            Save Stage
          </Button>
        }
      >
        {activeCustom && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message={`Planned Receive: ${activeCustom.draft.plannedReceiveDate || '—'} · Vendor: ${activeCustom.draft.vendorName || 'Internal'}`}
            />
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Status</div>
              <Select
                style={{ width: '100%' }}
                value={activeCustom.draft.status}
                onChange={(v) =>
                  setActiveCustom({
                    ...activeCustom,
                    draft: { ...activeCustom.draft, status: v },
                  })
                }
                options={[
                  { value: 'Pending', label: 'Pending' },
                  { value: 'Sent', label: 'Sent / In Progress' },
                  { value: 'Received', label: 'Received' },
                  { value: 'Not Received', label: 'Not Received (Delayed)' },
                ]}
              />
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Actual Receive Date</div>
              <Input
                type="date"
                value={activeCustom.draft.actualReceiveDate || ''}
                onChange={(e) =>
                  setActiveCustom({
                    ...activeCustom,
                    draft: { ...activeCustom.draft, actualReceiveDate: e.target.value },
                  })
                }
              />
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Remarks</div>
              <Input.TextArea
                rows={3}
                value={activeCustom.draft.remarks || ''}
                onChange={(e) =>
                  setActiveCustom({
                    ...activeCustom,
                    draft: { ...activeCustom.draft, remarks: e.target.value },
                  })
                }
              />
            </div>
          </Space>
        )}
      </Drawer>
    </Space>
  );
};
