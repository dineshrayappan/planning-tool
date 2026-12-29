import React, { useMemo, useState } from 'react';
import {
  Card,
  Tabs,
  Table,
  Input,
  Select,
  Button,
  Space,
  Tag,
  Row,
  Col,
  Statistic,
  Typography,
  Spin,
} from 'antd';
import { SearchOutlined, FileExcelOutlined, FilePdfOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { api, downloadFile, TableExportPayload } from '../api';
import { PageExportButtons } from '../components/PageExportButtons';

type ReportKey = 'orders' | 'sewing' | 'cutting' | 'tna' | 'ageing' | 'readiness';

const VAP_RX = /wap|vap|print|embroid|appliqu|foil|sequin|sublim/i;

function calcAgeingDays(planned: string, todayIso: string): number {
  if (!planned || planned >= todayIso) return 0;
  const t1 = new Date(`${planned}T00:00:00Z`).getTime();
  const t2 = new Date(`${todayIso}T00:00:00Z`).getTime();
  return Math.max(0, Math.round((t2 - t1) / 86400000));
}

function matchesAgeingBucket(days: number, bucket: string): boolean {
  if (!bucket || bucket === 'all') return true;
  if (bucket === 'ontime') return days === 0;
  if (bucket === '0_2') return days >= 1 && days <= 2;
  if (bucket === '3_5') return days >= 3 && days <= 5;
  if (bucket === '6p') return days > 5;
  return true;
}

export const ReportsPage: React.FC = () => {
  const todayIso = new Date().toISOString().slice(0, 10);

  const [activeReport, setActiveReport] = useState<ReportKey>('orders');
  const [search, setSearch] = useState('');
  const [buyerFilter, setBuyerFilter] = useState('');
  const [seasonFilter, setSeasonFilter] = useState('');
  const [lineFilter, setLineFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [ageingBucket, setAgeingBucket] = useState<string>('all');

  const { data: pmOrders = [], isLoading: ordersLoading } = useQuery({
    queryKey: ['reports-pm-orders'],
    queryFn: async () => (await api.get('/planning-management/orders')).data,
  });

  const { data: prodBoard, isLoading: prodLoading } = useQuery({
    queryKey: ['reports-prod-board'],
    queryFn: async () => (await api.get('/planning-management/production-board')).data,
  });

  const { data: cutBoard, isLoading: cutLoading } = useQuery({
    queryKey: ['reports-cut-board'],
    queryFn: async () => (await api.get('/planning-management/cutting-board')).data,
  });

  const { data: tnaOrders = [], isLoading: tnaLoading } = useQuery({
    queryKey: ['reports-tna'],
    queryFn: async () => (await api.get('/planning-management/tna-tracker')).data,
  });

  const { data: plans = [], isLoading: plansLoading } = useQuery({
    queryKey: ['reports-plans'],
    queryFn: async () => (await api.get('/plans')).data,
  });

  const isLoading = ordersLoading || prodLoading || cutLoading || tnaLoading || plansLoading;

  const tnaByOrderId = useMemo(() => {
    const m = new Map<string, any>();
    for (const t of tnaOrders as any[]) m.set(String(t.orderId), t);
    return m;
  }, [tnaOrders]);

  const buyerOptions = useMemo(
    () => Array.from(new Set((pmOrders as any[]).map((o) => o.buyerName).filter(Boolean))).sort().map((v) => ({ value: v, label: v })),
    [pmOrders]
  );
  const seasonOptions = useMemo(
    () => Array.from(new Set(['Spring', 'Summer', 'Fall', 'Winter', ...(pmOrders as any[]).map((o) => o.season).filter(Boolean)])).map((v) => ({ value: v, label: v })),
    [pmOrders]
  );
  const lineOptions = useMemo(
    () => ((prodBoard?.lines || []) as any[]).map((l) => ({ value: String(l.name || l.lineCode), label: `${l.lineCode || ''} · ${l.name}` })),
    [prodBoard]
  );

  // Enrich orders with ageing & route for unified filtering across tabs
  const enrichedOrders = useMemo(() => {
    return (pmOrders as any[]).map((o) => {
      const tna = tnaByOrderId.get(String(o._id));
      const stages: any[] = tna?.stages || [];
      const vapCount = stages.filter((s) => VAP_RX.test(String(s.stageName || ''))).length;
      const route = vapCount === 0 ? 'Direct' : vapCount === 1 ? 'Single WAP' : 'Double WAP';
      const delayedStages = stages.filter((s) => s.status === 'Not Received' || s.isOverdue);
      const tnaAgeing = delayedStages.reduce((mx, s) => Math.max(mx, s.delayDays > 0 ? s.delayDays : calcAgeingDays(s.plannedReceiveDate || '', todayIso)), 0);
      const sewEnd = o.planningProfile?.sewingEndDate || '';
      const ship = o.shipmentDate || '';
      const shipAgeing = sewEnd && ship && sewEnd > ship ? calcAgeingDays(ship, sewEnd) : 0;
      const ageingDays = Math.max(tnaAgeing, shipAgeing);
      const isDelayed = ageingDays > 0 || delayedStages.length > 0;

      return {
        ...o,
        route,
        delayedStageCount: delayedStages.length,
        ageingDays,
        isDelayed,
        delayReason: delayedStages.length > 0 ? `${delayedStages.length} T&A stage(s) overdue` : shipAgeing > 0 ? `Sewing ends ${shipAgeing}d after ship` : 'On Time',
      };
    });
  }, [pmOrders, tnaByOrderId, todayIso]);

  const filterCommon = (item: { orderNo?: string; styleNo?: string; buyer?: string; season?: string; line?: string; date?: string; ageing?: number }) => {
    const q = search.trim().toLowerCase();
    if (buyerFilter && item.buyer !== buyerFilter) return false;
    if (seasonFilter && item.season !== seasonFilter) return false;
    if (lineFilter && String(item.line || '') !== lineFilter) return false;
    if (dateFrom && item.date && item.date < dateFrom) return false;
    if (dateTo && item.date && item.date > dateTo) return false;
    if (!matchesAgeingBucket(Number(item.ageing) || 0, ageingBucket)) return false;
    if (!q) return true;
    return `${item.orderNo || ''} ${item.styleNo || ''} ${item.buyer || ''}`.toLowerCase().includes(q);
  };

  const filteredOrders = useMemo(
    () =>
      enrichedOrders.filter((o) =>
        filterCommon({
          orderNo: o.internalOrderNo,
          styleNo: o.styleNo,
          buyer: o.buyerName,
          season: o.season,
          line: o.planningProfile?.sewingLineName,
          date: o.shipmentDate,
          ageing: o.ageingDays,
        })
      ),
    [enrichedOrders, search, buyerFilter, seasonFilter, lineFilter, dateFrom, dateTo, ageingBucket]
  );

  const filteredSewing = useMemo(() => {
    const orderMap = new Map(enrichedOrders.map((o) => [String(o._id), o]));
    return ((prodBoard?.scheduledBars || []) as any[]).filter((b) => {
      const ord = orderMap.get(String(b.orderId));
      return filterCommon({
        orderNo: b.internalOrderNo,
        styleNo: b.styleNo,
        buyer: b.buyerName,
        season: ord?.season,
        line: b.sewingLineName,
        date: b.startDate,
        ageing: b.bufferDays < 0 ? Math.abs(b.bufferDays) : 0,
      });
    });
  }, [prodBoard, enrichedOrders, search, buyerFilter, seasonFilter, lineFilter, dateFrom, dateTo, ageingBucket]);

  const filteredCutting = useMemo(() => {
    const orderMap = new Map(enrichedOrders.map((o) => [String(o._id), o]));
    return ((cutBoard?.scheduledBars || []) as any[]).filter((b) => {
      const ord = orderMap.get(String(b.orderId));
      return filterCommon({
        orderNo: b.internalOrderNo,
        styleNo: b.styleNo,
        buyer: b.buyerName,
        season: ord?.season,
        line: ord?.planningProfile?.sewingLineName,
        date: b.startDate,
        ageing: b.bufferVsSewing !== null && b.bufferVsSewing < 0 ? Math.abs(b.bufferVsSewing) : 0,
      });
    });
  }, [cutBoard, enrichedOrders, search, buyerFilter, seasonFilter, lineFilter, dateFrom, dateTo, ageingBucket]);

  const filteredAgeing = useMemo(
    () =>
      filteredOrders
        .filter((o) => o.isDelayed)
        .sort((a, b) => b.ageingDays - a.ageingDays),
    [filteredOrders]
  );

  const filteredReadiness = useMemo(() => {
    return (plans as any[]).filter((p) =>
      filterCommon({
        orderNo: p.orderId?.internalOrderNo,
        styleNo: p.orderId?.styleNo,
        buyer: p.orderId?.buyerName,
        season: p.orderId?.season,
        line: p.sewingPlan?.lineName,
        date: p.orderId?.shipmentDate,
        ageing: 0,
      })
    );
  }, [plans, search, buyerFilter, seasonFilter, lineFilter, dateFrom, dateTo, ageingBucket]);

  const hasFilters = Boolean(search || buyerFilter || seasonFilter || lineFilter || dateFrom || dateTo || ageingBucket !== 'all');

  const kpiStats = useMemo(() => {
    const total = filteredOrders.length;
    const qty = filteredOrders.reduce((s, o) => s + (Number(o.totalQuantity) || 0), 0);
    const delayed = filteredOrders.filter((o) => o.isDelayed);
    const avgAge = delayed.length > 0 ? Math.round((delayed.reduce((s, o) => s + o.ageingDays, 0) / delayed.length) * 10) / 10 : 0;
    const maxAge = delayed.reduce((mx, o) => Math.max(mx, o.ageingDays), 0);
    return { total, qty, delayedCount: delayed.length, avgAge, maxAge };
  }, [filteredOrders]);

  const buildFilterSummary = () => {
    const parts: string[] = [];
    if (buyerFilter) parts.push(`Buyer: ${buyerFilter}`);
    if (seasonFilter) parts.push(`Season: ${seasonFilter}`);
    if (lineFilter) parts.push(`Line: ${lineFilter}`);
    if (dateFrom || dateTo) parts.push(`Dates: ${dateFrom || 'Any'} to ${dateTo || 'Any'}`);
    if (ageingBucket !== 'all') parts.push(`Ageing: ${ageingBucket}`);
    return parts.join(' · ') || 'All Records';
  };

  const buildExportPayload = (): TableExportPayload => {
    const filtersSummary = buildFilterSummary();
    if (activeReport === 'sewing') {
      return {
        title: 'Sewing Line Plan Report',
        filtersSummary,
        fileName: `sewing-line-plan-${todayIso}`,
        columns: [
          { header: 'Line', width: 15 },
          { header: 'Order No', width: 14 },
          { header: 'Buyer', width: 12 },
          { header: 'Style', width: 12 },
          { header: 'Qty', width: 10, align: 'right' },
          { header: 'Start', width: 11, align: 'center' },
          { header: 'End', width: 11, align: 'center' },
          { header: 'Days', width: 8, align: 'center' },
          { header: 'Ship Date', width: 11, align: 'center' },
          { header: 'Status', width: 11, align: 'center' },
        ],
        rows: filteredSewing.map((b) => [
          b.sewingLineName || '',
          b.internalOrderNo,
          b.buyerName,
          b.styleNo,
          Number(b.totalQuantity) || 0,
          b.startDate || '',
          b.endDate || '',
          Number(b.durationDays) || 0,
          b.deliveryDate || '',
          b.status || '',
        ]),
        totalsRow: ['TOTAL', `${filteredSewing.length} bars`, '', '', filteredSewing.reduce((s, b) => s + (Number(b.totalQuantity) || 0), 0), '', '', '', '', ''],
      };
    }
    if (activeReport === 'cutting') {
      return {
        title: 'Cutting Plan Report',
        filtersSummary,
        fileName: `cutting-plan-${todayIso}`,
        columns: [
          { header: 'Table', width: 14 },
          { header: 'Order No', width: 14 },
          { header: 'Style', width: 12 },
          { header: 'Qty', width: 10, align: 'right' },
          { header: 'Cut Start', width: 11, align: 'center' },
          { header: 'Cut End', width: 11, align: 'center' },
          { header: 'Sew Start', width: 11, align: 'center' },
          { header: 'Status', width: 11, align: 'center' },
        ],
        rows: filteredCutting.map((b) => [
          b.cuttingTableName || '',
          b.internalOrderNo,
          b.styleNo,
          Number(b.totalQuantity) || 0,
          b.startDate || '',
          b.endDate || '',
          b.sewingStartDate || '',
          b.status || '',
        ]),
        totalsRow: ['TOTAL', `${filteredCutting.length} orders`, '', filteredCutting.reduce((s, b) => s + (Number(b.totalQuantity) || 0), 0), '', '', '', ''],
      };
    }
    if (activeReport === 'tna' || activeReport === 'ageing') {
      const list = activeReport === 'ageing' ? filteredAgeing : filteredOrders;
      return {
        title: activeReport === 'ageing' ? 'Ageing & Delay Analysis Report' : 'T&A & Route Report',
        filtersSummary,
        fileName: `${activeReport}-report-${todayIso}`,
        columns: [
          { header: 'Order No', width: 14 },
          { header: 'Buyer', width: 12 },
          { header: 'Style', width: 12 },
          { header: 'Season', width: 10, align: 'center' },
          { header: 'Route', width: 12, align: 'center' },
          { header: 'Qty', width: 10, align: 'right' },
          { header: 'Ship Date', width: 11, align: 'center' },
          { header: 'Ageing (d)', width: 10, align: 'center' },
          { header: 'Reason', width: 24 },
        ],
        rows: list.map((o) => [
          o.internalOrderNo,
          o.buyerName,
          o.styleNo,
          o.season || '',
          o.route,
          Number(o.totalQuantity) || 0,
          o.shipmentDate || '',
          o.ageingDays,
          o.delayReason,
        ]),
        totalsRow: ['TOTAL', `${list.length} orders`, '', '', '', list.reduce((s, o) => s + (Number(o.totalQuantity) || 0), 0), '', `Max ${kpiStats.maxAge}d`, ''],
      };
    }
    if (activeReport === 'readiness') {
      return {
        title: '3M Readiness Report',
        filtersSummary,
        fileName: `3m-readiness-${todayIso}`,
        columns: [
          { header: 'Order No', width: 14 },
          { header: 'Style', width: 12 },
          { header: 'Qty', width: 10, align: 'right' },
          { header: 'Manpower', width: 12, align: 'center' },
          { header: 'Machine', width: 12, align: 'center' },
          { header: 'Material', width: 12, align: 'center' },
          { header: 'Overall 3M', width: 12, align: 'center' },
        ],
        rows: filteredReadiness.map((p) => [
          p.orderId?.internalOrderNo || '',
          p.orderId?.styleNo || '',
          Number(p.orderId?.totalQuantity) || 0,
          p.readiness?.manpower?.status || '',
          p.readiness?.machine?.status || '',
          p.readiness?.material?.status || '',
          p.readiness?.overallStatus || '',
        ]),
      };
    }
    return {
      title: 'Orders Summary Report',
      filtersSummary,
      fileName: `orders-summary-${todayIso}`,
      columns: [
        { header: 'Order No', width: 14 },
        { header: 'Buyer', width: 12 },
        { header: 'Style', width: 12 },
        { header: 'Season', width: 10, align: 'center' },
        { header: 'Qty', width: 10, align: 'right' },
        { header: 'Line', width: 14 },
        { header: 'Ship Date', width: 11, align: 'center' },
        { header: 'Route', width: 12, align: 'center' },
        { header: 'Status', width: 11, align: 'center' },
      ],
      rows: filteredOrders.map((o) => [
        o.internalOrderNo,
        o.buyerName,
        o.styleNo,
        o.season || '',
        Number(o.totalQuantity) || 0,
        o.planningProfile?.sewingLineName || '—',
        o.shipmentDate || '',
        o.route,
        o.isDelayed ? 'Delayed' : 'On Time',
      ]),
      totalsRow: ['TOTAL', `${filteredOrders.length} orders`, '', '', kpiStats.qty, '', '', '', ''],
    };
  };

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h2 style={{ margin: 0 }}>Reports &amp; Analytics</h2>
          <Typography.Text style={{ color: '#64748B', fontSize: 13 }}>
            Filter by date range, buyer, season, line, or ageing range — preview and export any report to Excel or PDF.
          </Typography.Text>
        </div>
        <Space wrap size={8}>
          <PageExportButtons buildPayload={buildExportPayload} disabled={isLoading} />
          <Button
            size="small"
            icon={<FileExcelOutlined />}
            onClick={() => downloadFile('/reports/export/excel/planned-vs-actual', 'planned-vs-actual.xlsx')}
          >
            Actuals Excel
          </Button>
          <Button
            size="small"
            icon={<FilePdfOutlined />}
            onClick={() => downloadFile('/reports/export/pdf/production-plan', 'production-plan-report.pdf')}
          >
            Plan PDF
          </Button>
        </Space>
      </div>

      {/* Global Filter Bar */}
      <Card size="small" style={{ borderRadius: 10, borderColor: '#E2E8F0' }}>
        <Space wrap size={8}>
          <Input
            allowClear
            size="small"
            prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
            placeholder="Search order, style, buyer..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 195 }}
          />
          <Select allowClear size="small" placeholder="All Buyers" value={buyerFilter || undefined} onChange={(v) => setBuyerFilter(v || '')} style={{ width: 130 }} options={buyerOptions} />
          <Select allowClear size="small" placeholder="All Seasons" value={seasonFilter || undefined} onChange={(v) => setSeasonFilter(v || '')} style={{ width: 120 }} options={seasonOptions} />
          <Select allowClear size="small" placeholder="All Lines" value={lineFilter || undefined} onChange={(v) => setLineFilter(v || '')} style={{ width: 145 }} options={lineOptions} />
          <Input size="small" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} title="From Date" style={{ width: 132 }} />
          <Input size="small" type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} title="To Date" style={{ width: 132 }} />
          <Select
            size="small"
            value={ageingBucket}
            onChange={setAgeingBucket}
            style={{ width: 145 }}
            options={[
              { value: 'all', label: 'Ageing: All' },
              { value: 'ontime', label: 'On Time (0d)' },
              { value: '0_2', label: 'Ageing: 1–2 days' },
              { value: '3_5', label: 'Ageing: 3–5 days' },
              { value: '6p', label: 'Ageing: > 5 days' },
            ]}
          />
          {hasFilters && (
            <Button
              size="small"
              type="link"
              onClick={() => {
                setSearch('');
                setBuyerFilter('');
                setSeasonFilter('');
                setLineFilter('');
                setDateFrom('');
                setDateTo('');
                setAgeingBucket('all');
              }}
            >
              Clear
            </Button>
          )}
        </Space>
      </Card>

      {/* Summary KPI Strip */}
      <Row gutter={[10, 10]}>
        <Col xs={12} md={6}>
          <Card size="small" style={{ borderRadius: 10, borderColor: '#E2E8F0' }}>
            <Statistic title="Filtered Orders" value={kpiStats.total} valueStyle={{ fontSize: 20, fontWeight: 700 }} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" style={{ borderRadius: 10, borderColor: '#E2E8F0' }}>
            <Statistic title="Total Quantity" value={kpiStats.qty} suffix="pcs" valueStyle={{ fontSize: 20, fontWeight: 700 }} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" style={{ borderRadius: 10, borderColor: kpiStats.delayedCount > 0 ? '#FECDD3' : '#E2E8F0' }}>
            <Statistic title="Delayed Orders" value={kpiStats.delayedCount} valueStyle={{ fontSize: 20, fontWeight: 700, color: kpiStats.delayedCount > 0 ? '#DC2626' : '#166534' }} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" style={{ borderRadius: 10, borderColor: '#E2E8F0' }}>
            <Statistic title="Ageing (Avg / Max)" value={`${kpiStats.avgAge}d / ${kpiStats.maxAge}d`} valueStyle={{ fontSize: 20, fontWeight: 700 }} />
          </Card>
        </Col>
      </Row>

      {/* Tabbed Reports */}
      <Card size="small" style={{ borderRadius: 10, borderColor: '#E2E8F0' }}>
        {isLoading ? (
          <div style={{ textAlign: 'center', padding: 60 }}><Spin size="large" /></div>
        ) : (
          <Tabs
            activeKey={activeReport}
            onChange={(k) => setActiveReport(k as ReportKey)}
            items={[
              {
                key: 'orders',
                label: `Orders (${filteredOrders.length})`,
                children: (
                  <Table
                    size="small"
                    bordered
                    rowKey="_id"
                    dataSource={filteredOrders}
                    pagination={{ pageSize: 12 }}
                    scroll={{ x: 900 }}
                    columns={[
                      { title: 'Order No', dataIndex: 'internalOrderNo', render: (v: string) => <strong>{v}</strong> },
                      { title: 'Buyer', dataIndex: 'buyerName' },
                      { title: 'Style', dataIndex: 'styleNo' },
                      { title: 'Season', dataIndex: 'season' },
                      { title: 'Qty', dataIndex: 'totalQuantity', align: 'right' as const, render: (v: number) => Number(v || 0).toLocaleString() },
                      { title: 'Line', render: (_: any, r: any) => r.planningProfile?.sewingLineName || '—' },
                      { title: 'Ship Date', dataIndex: 'shipmentDate', align: 'center' as const },
                      { title: 'Route', dataIndex: 'route', align: 'center' as const },
                      { title: 'Status', align: 'center' as const, render: (_: any, r: any) => <Tag color={r.isDelayed ? 'error' : 'success'} style={{ margin: 0 }}>{r.isDelayed ? 'Delayed' : 'On Time'}</Tag> },
                    ]}
                  />
                ),
              },
              {
                key: 'sewing',
                label: `Sewing Plan (${filteredSewing.length})`,
                children: (
                  <Table
                    size="small"
                    bordered
                    rowKey={(r: any) => r.barKey || r.orderId}
                    dataSource={filteredSewing}
                    pagination={{ pageSize: 12 }}
                    scroll={{ x: 920 }}
                    columns={[
                      { title: 'Line', dataIndex: 'sewingLineName', render: (v: string) => <strong>{v}</strong> },
                      { title: 'Order No', dataIndex: 'internalOrderNo' },
                      { title: 'Buyer', dataIndex: 'buyerName' },
                      { title: 'Style', dataIndex: 'styleNo' },
                      { title: 'Qty', dataIndex: 'totalQuantity', align: 'right' as const, render: (v: number) => Number(v || 0).toLocaleString() },
                      { title: 'Start', dataIndex: 'startDate', align: 'center' as const },
                      { title: 'End', dataIndex: 'endDate', align: 'center' as const },
                      { title: 'Days', dataIndex: 'durationDays', align: 'center' as const },
                      { title: 'Ship', dataIndex: 'deliveryDate', align: 'center' as const },
                      { title: 'Status', dataIndex: 'status', align: 'center' as const, render: (v: string) => <Tag color={v === 'delayed' ? 'error' : v === 'tight' ? 'warning' : 'success'} style={{ margin: 0 }}>{v}</Tag> },
                    ]}
                  />
                ),
              },
              {
                key: 'cutting',
                label: `Cutting Plan (${filteredCutting.length})`,
                children: (
                  <Table
                    size="small"
                    bordered
                    rowKey="orderId"
                    dataSource={filteredCutting}
                    pagination={{ pageSize: 12 }}
                    scroll={{ x: 820 }}
                    columns={[
                      { title: 'Table', dataIndex: 'cuttingTableName', render: (v: string) => <strong>{v}</strong> },
                      { title: 'Order No', dataIndex: 'internalOrderNo' },
                      { title: 'Style', dataIndex: 'styleNo' },
                      { title: 'Qty', dataIndex: 'totalQuantity', align: 'right' as const, render: (v: number) => Number(v || 0).toLocaleString() },
                      { title: 'Cut Start', dataIndex: 'startDate', align: 'center' as const },
                      { title: 'Cut End', dataIndex: 'endDate', align: 'center' as const },
                      { title: 'Sew Start', dataIndex: 'sewingStartDate', align: 'center' as const },
                      { title: 'Status', dataIndex: 'status', align: 'center' as const, render: (v: string) => <Tag color={v === 'starvation' ? 'error' : v === 'tight' ? 'warning' : 'success'} style={{ margin: 0 }}>{v}</Tag> },
                    ]}
                  />
                ),
              },
              {
                key: 'tna',
                label: `T&A & Route (${filteredOrders.length})`,
                children: (
                  <Table
                    size="small"
                    bordered
                    rowKey="_id"
                    dataSource={filteredOrders}
                    pagination={{ pageSize: 12 }}
                    scroll={{ x: 880 }}
                    columns={[
                      { title: 'Order No', dataIndex: 'internalOrderNo', render: (v: string) => <strong>{v}</strong> },
                      { title: 'Buyer', dataIndex: 'buyerName' },
                      { title: 'Style', dataIndex: 'styleNo' },
                      { title: 'Season', dataIndex: 'season' },
                      { title: 'Route', dataIndex: 'route', align: 'center' as const },
                      { title: 'Delayed Stages', dataIndex: 'delayedStageCount', align: 'center' as const },
                      { title: 'Ageing', dataIndex: 'ageingDays', align: 'center' as const, render: (v: number) => <Tag color={v > 5 ? 'error' : v > 0 ? 'warning' : 'default'} style={{ margin: 0 }}>{v}d</Tag> },
                      { title: 'Reason', dataIndex: 'delayReason' },
                    ]}
                  />
                ),
              },
              {
                key: 'ageing',
                label: `Ageing & Delay (${filteredAgeing.length})`,
                children: (
                  <Table
                    size="small"
                    bordered
                    rowKey="_id"
                    dataSource={filteredAgeing}
                    pagination={{ pageSize: 12 }}
                    scroll={{ x: 840 }}
                    columns={[
                      { title: 'Order No', dataIndex: 'internalOrderNo', render: (v: string) => <strong>{v}</strong> },
                      { title: 'Buyer', dataIndex: 'buyerName' },
                      { title: 'Style', dataIndex: 'styleNo' },
                      { title: 'Route', dataIndex: 'route', align: 'center' as const },
                      { title: 'Qty', dataIndex: 'totalQuantity', align: 'right' as const, render: (v: number) => Number(v || 0).toLocaleString() },
                      { title: 'Ship Date', dataIndex: 'shipmentDate', align: 'center' as const },
                      { title: 'Ageing Days', dataIndex: 'ageingDays', align: 'center' as const, render: (v: number) => <Tag color={v > 5 ? 'error' : v >= 3 ? 'warning' : 'gold'} style={{ margin: 0 }}>{v}d</Tag> },
                      { title: 'Reason', dataIndex: 'delayReason' },
                    ]}
                  />
                ),
              },
              {
                key: 'readiness',
                label: `3M Readiness (${filteredReadiness.length})`,
                children: (
                  <Table
                    size="small"
                    bordered
                    rowKey="_id"
                    dataSource={filteredReadiness}
                    pagination={{ pageSize: 12 }}
                    scroll={{ x: 760 }}
                    columns={[
                      { title: 'Order No', render: (_: any, p: any) => <strong>{p.orderId?.internalOrderNo}</strong> },
                      { title: 'Style', render: (_: any, p: any) => p.orderId?.styleNo },
                      { title: 'Qty', align: 'right' as const, render: (_: any, p: any) => Number(p.orderId?.totalQuantity || 0).toLocaleString() },
                      { title: 'Manpower', align: 'center' as const, render: (_: any, p: any) => p.readiness?.manpower?.status || '—' },
                      { title: 'Machine', align: 'center' as const, render: (_: any, p: any) => p.readiness?.machine?.status || '—' },
                      { title: 'Material', align: 'center' as const, render: (_: any, p: any) => p.readiness?.material?.status || '—' },
                      { title: 'Overall 3M', align: 'center' as const, render: (_: any, p: any) => p.readiness?.overallStatus || '—' },
                    ]}
                  />
                ),
              },
            ]}
          />
        )}
      </Card>
    </Space>
  );
};
