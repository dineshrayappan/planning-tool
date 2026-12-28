import React, { useMemo, useState } from 'react';
import {
  Row,
  Col,
  Card,
  Statistic,
  Table,
  Typography,
  Button,
  Empty,
  Spin,
  Space,
  Progress,
  Tag,
  message,
  Popconfirm,
} from 'antd';
import {
  ShoppingOutlined,
  CheckCircleOutlined,
  WarningOutlined,
  CloseCircleOutlined,
  PlusOutlined,
  DatabaseOutlined,
  ScheduleOutlined,
  ScissorOutlined,
  CalendarOutlined,
  RightOutlined,
} from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';

export const DashboardPage: React.FC = () => {
  const { selectedFactoryId, user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [seeding, setSeeding] = useState(false);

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

  // Live metrics calculated directly from active Production Gantt, Cutting Board & T&A Tracker
  const liveStats = useMemo(() => {
    const bars: any[] = prodBoard?.scheduledBars || [];
    const lines: any[] = prodBoard?.lines || [];
    const holidays = new Set<string>(prodBoard?.holidays || []);
    const activeLineIds = new Set(bars.map((b) => String(b.sewingLineId)));
    const onTimeBars = bars.filter((b) => b.status === 'on-time').length;
    const tightBars = bars.filter((b) => b.status === 'tight').length;
    const delayedBars = bars.filter((b) => b.status === 'delayed').length;
    const totalPlannedQty = bars.reduce((s, b) => s + (Number(b.totalQuantity) || 0), 0);

    // Daily Planned Output Trend across all scheduled working days (next 14 active dates)
    const dailyMap = new Map<string, number>();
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
          dailyMap.set(iso, (dailyMap.get(iso) || 0) + take);
          rem -= take;
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
        guard++;
      }
    }
    const dailyPlannedTrend = Array.from(dailyMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(0, 14)
      .map(([iso, planned]) => ({
        date: `${iso.slice(8, 10)}/${iso.slice(5, 7)}`,
        planned,
      }));

    // Cutting Board summary
    const cutTables: any[] = cutBoard?.tables || [];
    const cutBars: any[] = cutBoard?.scheduledBars || [];
    const tableSummary = cutTables.map((t: any) => {
      const tb = cutBars.filter((b) => String(b.cuttingTableId) === String(t._id));
      const qty = tb.reduce((s, b) => s + (Number(b.totalQuantity) || 0), 0);
      const nextDate = tb.map((b) => b.startDate).filter(Boolean).sort()[0] || '—';
      const lastDate = tb.map((b) => b.endDate).filter(Boolean).sort().pop() || '—';
      return {
        key: String(t._id),
        resourceId: t.resourceId,
        name: t.name,
        orders: tb.length,
        qty,
        capPerDay: Number(t.capacityPcsPerDay) || 0,
        window: tb.length > 0 ? `${nextDate.slice(5)} → ${lastDate.slice(5)}` : 'Idle',
      };
    });

    // T&A Tracker breakdown
    let tnaReceived = 0;
    let tnaSent = 0;
    let tnaPending = 0;
    let tnaDelayed = 0;
    const delayedStages: any[] = [];
    for (const item of tnaTracker) {
      for (const st of item.stages || []) {
        if (st.status === 'Received') tnaReceived++;
        else if (st.status === 'Not Received' || st.isOverdue) {
          tnaDelayed++;
          delayedStages.push({
            key: `${item.orderId}-${st.stageId}`,
            orderNo: item.internalOrderNo,
            styleNo: item.styleNo,
            stageName: st.stageName,
            vendorName: st.vendorName || '—',
            plannedDate: st.plannedReceiveDate || '—',
            rescheduledDate: st.rescheduledDate || '—',
            remarks: st.remarks || 'Pending vendor update',
            status: st.status,
          });
        } else if (st.status === 'Sent') tnaSent++;
        else tnaPending++;
      }
    }

    const tnaChart = [
      { name: 'Received', count: tnaReceived, color: '#16A34A' },
      { name: 'In Progress', count: tnaSent, color: '#2563EB' },
      { name: 'Pending', count: tnaPending, color: '#94A3B8' },
      { name: 'Delayed', count: tnaDelayed, color: '#E11D48' },
    ];

    // Live line load summary fallback (ensures table always shows real active lines even before Actuals!)
    const lineSummaryRows = lines.map((ln: any) => {
      const lb = bars.filter((b) => String(b.sewingLineId) === String(ln._id));
      const qty = lb.reduce((s, b) => s + (Number(b.totalQuantity) || 0), 0);
      const days = lb.reduce((s, b) => s + (Number(b.durationDays) || 0), 0);
      const utilPct = Math.min(100, Math.round((days / 12) * 100));
      const firstStart = lb.map((b) => b.startDate).sort()[0] || '—';
      const lastEnd = lb.map((b) => b.endDate).sort().pop() || '—';
      return {
        lineCode: ln.lineCode,
        name: ln.name,
        status: lb.length > 0 ? 'Active' : ln.status || 'Active',
        standardEfficiency: ln.standardEfficiency || 60,
        assignedOrders: lb.length,
        totalQty: qty,
        window: lb.length > 0 ? `${firstStart.slice(5)} → ${lastEnd.slice(5)}` : 'Free',
        utilisationPct: utilPct,
      };
    });

    return {
      barsCount: bars.length,
      totalLines: lines.length,
      activeLinesCount: activeLineIds.size,
      onTimeBars,
      tightBars,
      delayedBars,
      totalPlannedQty,
      dailyPlannedTrend,
      cutTablesCount: cutTables.length,
      cutActiveTables: tableSummary.filter((t) => t.orders > 0).length,
      cutOrdersCount: cutBars.length,
      tableSummary,
      tnaReceived,
      tnaSent,
      tnaPending,
      tnaDelayed,
      tnaTotal: tnaReceived + tnaSent + tnaPending + tnaDelayed,
      tnaChart,
      delayedStages,
      lineSummaryRows,
    };
  }, [prodBoard, cutBoard, tnaTracker]);

  const handleLoadDemoData = async () => {
    setSeeding(true);
    try {
      const res = await api.post('/auth/seed-demo');
      message.success(res.data?.message || 'Demo data loaded!');
      await queryClient.invalidateQueries();
    } catch (err: any) {
      message.error(err.response?.data?.error || 'Could not load demo data');
    } finally {
      setSeeding(false);
    }
  };

  if (isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" tip="Loading planning dashboard..." />
      </div>
    );
  }

  const trendData =
    (data?.productionTrend || []).length > 0 ? data.productionTrend : liveStats.dailyPlannedTrend;
  const hasActualTrend = (data?.productionTrend || []).length > 0;
  const lineRows =
    liveStats.lineSummaryRows.length > 0 ? liveStats.lineSummaryRows : data?.lines?.summary || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header */}
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h2>Dashboard</h2>
          <Typography.Text type="secondary">
            Live command view across Orders, Sewing Gantt, Cutting Board, T&amp;A Stages, and Floor IoT.
          </Typography.Text>
        </div>
        <Space wrap>
          {user?.role === 'Admin' && (data?.orders?.total ?? 0) === 0 && (
            <Popconfirm
              title="Load 20-entry demo dataset into this database?"
              description="Creates 4 factories, 20 lines, 20 styles, 20 orders, 16 plans & T&A stages."
              okText="Load Demo Data"
              onConfirm={handleLoadDemoData}
            >
              <Button icon={<DatabaseOutlined />} loading={seeding}>
                Load Demo Data
              </Button>
            </Popconfirm>
          )}
          <Button icon={<ScheduleOutlined />} onClick={() => navigate('/production')}>
            Production Gantt
          </Button>
          <Button icon={<ScissorOutlined />} onClick={() => navigate('/cutting-board')}>
            Cutting Board
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/orders')}>
            New Order / Upload PO
          </Button>
        </Space>
      </div>

      {/* Live Floor IoT Alerts */}
      {(iotInsights?.stoppageAlerts?.length > 0 ||
        iotInsights?.speedDropAlerts?.length > 0 ||
        iotInsights?.lateStartAlerts?.length > 0) && (
        <Card
          className="stat-card"
          size="small"
          style={{ borderColor: '#FECDD3', background: '#FFF1F2' }}
          title={
            <Space>
              <WarningOutlined style={{ color: '#E11D48' }} />
              <span style={{ color: '#9F1239' }}>
                Live Floor IoT Alerts (
                {(iotInsights.stoppageAlerts?.length || 0) +
                  (iotInsights.speedDropAlerts?.length || 0) +
                  (iotInsights.lateStartAlerts?.length || 0)}
                )
              </span>
            </Space>
          }
          extra={
            <Button size="small" onClick={() => navigate('/actuals')}>
              Open Live IoT
            </Button>
          }
        >
          <Space direction="vertical" size={6} style={{ width: '100%' }}>
            {(iotInsights.lateStartAlerts || []).map((a: any, i: number) => (
              <Tag key={`d-late-${i}`} color="error" style={{ whiteSpace: 'normal', padding: '2px 8px' }}>
                <strong>{a.type === 'not_started' ? 'NOT STARTED:' : 'LATE START:'}</strong> {a.message}
              </Tag>
            ))}
            {(iotInsights.stoppageAlerts || []).map((a: any, i: number) => (
              <Tag key={`d-stop-${i}`} color="error" style={{ whiteSpace: 'normal', padding: '2px 8px' }}>
                <strong>STOPPAGE:</strong> {a.message}
              </Tag>
            ))}
            {(iotInsights.speedDropAlerts || []).map((a: any, i: number) => (
              <Tag key={`d-drop-${i}`} color="warning" style={{ whiteSpace: 'normal', padding: '2px 8px' }}>
                <strong>SPEED DROP:</strong> {a.message}
              </Tag>
            ))}
          </Space>
        </Card>
      )}

      {/* 4 Live Executive KPI Cards */}
      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} lg={6}>
          <Card className="stat-card" hoverable onClick={() => navigate('/orders')}>
            <Statistic
              title="Active Orders"
              value={data?.orders?.active ?? 0}
              suffix={`/ ${data?.orders?.total ?? 0}`}
              prefix={<ShoppingOutlined style={{ color: '#2563EB' }} />}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              Total qty: <strong>{(data?.orders?.totalQuantity ?? 0).toLocaleString()} pcs</strong> ({data?.orders?.draftReview ?? 0} draft)
            </Typography.Text>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card className="stat-card" hoverable onClick={() => navigate('/production')}>
            <Statistic
              title="Delivery Health (Gantt)"
              value={liveStats.onTimeBars}
              suffix={`/ ${liveStats.barsCount}`}
              prefix={<CheckCircleOutlined style={{ color: '#16A34A' }} />}
              valueStyle={{ color: '#15803D' }}
            />
            <Space size={10} style={{ marginTop: 4 }}>
              <Typography.Text style={{ fontSize: 12, color: '#D97706' }}>
                <WarningOutlined /> {liveStats.tightBars} Tight
              </Typography.Text>
              <Typography.Text style={{ fontSize: 12, color: '#DC2626' }}>
                <CloseCircleOutlined /> {liveStats.delayedBars} Delayed
              </Typography.Text>
            </Space>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card className="stat-card" hoverable onClick={() => navigate('/production')}>
            <Statistic
              title="Active Sewing Lines"
              value={liveStats.activeLinesCount}
              suffix={`/ ${liveStats.totalLines}`}
              prefix={<ScheduleOutlined style={{ color: '#0F4C5C' }} />}
              valueStyle={{ color: '#0F4C5C' }}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              Planned: <strong>{liveStats.totalPlannedQty.toLocaleString()} pcs</strong> · Cutting: {liveStats.cutActiveTables}/{liveStats.cutTablesCount} tables
            </Typography.Text>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card className="stat-card" hoverable onClick={() => navigate('/ta-calendar')}>
            <Statistic
              title="T&A Stages Tracked"
              value={liveStats.tnaReceived}
              suffix={`/ ${liveStats.tnaTotal}`}
              prefix={<CalendarOutlined style={{ color: '#7C3AED' }} />}
              valueStyle={{ color: '#5B21B6' }}
            />
            <Space size={10} style={{ marginTop: 4 }}>
              <Typography.Text style={{ fontSize: 12, color: '#2563EB' }}>
                {liveStats.tnaSent} In Progress
              </Typography.Text>
              <Typography.Text style={{ fontSize: 12, color: liveStats.tnaDelayed > 0 ? '#E11D48' : '#64748B' }}>
                {liveStats.tnaDelayed} Delayed
              </Typography.Text>
            </Space>
          </Card>
        </Col>
      </Row>

      {/* Live Charts Row */}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={15}>
          <Card
            className="stat-card"
            title={hasActualTrend ? 'Planned vs Actual Sewing Output' : 'Daily Planned Sewing Output (Live Gantt)'}
            extra={
              <Button size="small" type="link" onClick={() => navigate('/production')}>
                Open Production <RightOutlined />
              </Button>
            }
          >
            {trendData.length === 0 ? (
              <Empty description="No sewing plans scheduled yet. Open Planning Management to schedule orders." />
            ) : (
              <ResponsiveContainer width="100%" height={265}>
                <BarChart data={trendData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="planned" name="Planned Qty (pcs)" fill="#0F4C5C" radius={[4, 4, 0, 0]} />
                  {hasActualTrend && (
                    <Bar dataKey="actual" name="Actual Qty (pcs)" fill="#2563EB" radius={[4, 4, 0, 0]} />
                  )}
                </BarChart>
              </ResponsiveContainer>
            )}
          </Card>
        </Col>

        <Col xs={24} lg={9}>
          <Card
            className="stat-card"
            title="T&A Stage Health Breakdown"
            extra={
              <Button size="small" type="link" onClick={() => navigate('/ta-calendar')}>
                Open T&amp;A <RightOutlined />
              </Button>
            }
          >
            {liveStats.tnaTotal === 0 ? (
              <Empty description="No custom T&A stages tracked yet." />
            ) : (
              <ResponsiveContainer width="100%" height={265}>
                <BarChart data={liveStats.tnaChart} layout="vertical" margin={{ left: 12, right: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="name" width={85} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Stages" radius={[0, 4, 4, 0]}>
                    {liveStats.tnaChart.map((entry, idx) => (
                      <Cell key={idx} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </Card>
        </Col>
      </Row>

      {/* Cutting Board + Delayed T&A Stages */}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={11}>
          <Card
            className="stat-card"
            title={`Cutting Board Load (${liveStats.cutOrdersCount} orders across ${liveStats.cutTablesCount} tables)`}
            extra={
              <Button size="small" type="link" onClick={() => navigate('/cutting-board')}>
                View Board <RightOutlined />
              </Button>
            }
          >
            <Table
              size="small"
              pagination={false}
              rowKey="key"
              dataSource={liveStats.tableSummary}
              locale={{ emptyText: 'No cutting tables configured.' }}
              columns={[
                { title: 'Table', dataIndex: 'resourceId', width: 70, render: (v: string) => <Tag color="cyan" style={{ margin: 0 }}>{v}</Tag> },
                { title: 'Name', dataIndex: 'name', ellipsis: true },
                { title: 'Orders', dataIndex: 'orders', width: 65, align: 'center' as const, render: (v: number) => <strong>{v}</strong> },
                { title: 'Qty', dataIndex: 'qty', width: 85, align: 'right' as const, render: (v: number) => v.toLocaleString() },
                { title: 'Window', dataIndex: 'window', width: 115, render: (v: string) => <span style={{ fontSize: 11.5 }}>{v}</span> },
              ]}
            />
          </Card>
        </Col>

        <Col xs={24} lg={13}>
          <Card
            className="stat-card"
            title={
              <Space>
                <span>Attention Required — Delayed T&amp;A Stages</span>
                {liveStats.delayedStages.length > 0 && (
                  <Tag color="error" style={{ margin: 0 }}>{liveStats.delayedStages.length}</Tag>
                )}
              </Space>
            }
            extra={
              <Button size="small" type="link" onClick={() => navigate('/ta-calendar')}>
                Update Status <RightOutlined />
              </Button>
            }
          >
            <Table
              size="small"
              pagination={false}
              rowKey="key"
              dataSource={liveStats.delayedStages}
              locale={{ emptyText: 'All vendor & process T&A stages are on track!' }}
              columns={[
                { title: 'Order', dataIndex: 'orderNo', width: 120, render: (v: string) => <strong>{v}</strong> },
                { title: 'Style', dataIndex: 'styleNo', width: 95 },
                { title: 'Stage', dataIndex: 'stageName', width: 120 },
                { title: 'Due', dataIndex: 'plannedDate', width: 95 },
                { title: 'Next Date', dataIndex: 'rescheduledDate', width: 95, render: (v: string) => <strong style={{ color: '#DC2626' }}>{v}</strong> },
                { title: 'Status', dataIndex: 'status', width: 105, render: (s: string) => <StatusBadge status={s} /> },
              ]}
            />
          </Card>
        </Col>
      </Row>

      {/* Action Needed Today Feed */}
      {(data?.actionFeed || []).length > 0 && (
        <Card
          title={
            <Space>
              <WarningOutlined style={{ color: '#E11D48' }} />
              <span>Action Needed Today</span>
              <Tag color="error" style={{ borderRadius: 999, margin: 0 }}>{data.actionFeed.length}</Tag>
            </Space>
          }
          className="stat-card"
          bodyStyle={{ padding: '12px 18px' }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
            {data.actionFeed.map((item: any, idx: number) => (
              <div
                key={idx}
                onClick={() => navigate(item.route || '/production')}
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  cursor: 'pointer',
                  border: item.severity === 'error' ? '1px solid #FECDD3' : '1px solid #FDE68A',
                  background: item.severity === 'error' ? '#FFF1F2' : '#FFFBEB',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <Tag color={item.severity === 'error' ? 'error' : 'warning'} style={{ margin: 0, fontSize: 10.5 }}>
                    {item.type}
                  </Tag>
                  <span style={{ fontSize: 11, color: '#64748B' }}>Open →</span>
                </div>
                <div style={{ fontWeight: 600, fontSize: 13, color: '#0F172A' }}>{item.title}</div>
                <div style={{ fontSize: 12, color: '#475569' }}>{item.detail}</div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Full Sewing Line Summary & Utilisation */}
      <Card
        title={`Sewing Line Summary & Utilisation (${lineRows.length} lines)`}
        className="stat-card"
        extra={
          <Button size="small" type="link" onClick={() => navigate('/production')}>
            Open Production Gantt <RightOutlined />
          </Button>
        }
      >
        <Table
          size="small"
          pagination={false}
          rowKey="lineCode"
          dataSource={lineRows}
          columns={[
            { title: 'Line Code', dataIndex: 'lineCode', width: 120, render: (v: string) => <strong>{v}</strong> },
            { title: 'Line Name', dataIndex: 'name' },
            { title: 'Status', dataIndex: 'status', width: 100, render: (s) => <StatusBadge status={s} /> },
            { title: 'Window', dataIndex: 'window', width: 130 },
            { title: 'Orders', dataIndex: 'assignedOrders', width: 80, align: 'center' as const },
            {
              title: 'Planned Qty',
              dataIndex: 'totalQty',
              width: 110,
              align: 'right' as const,
              render: (v: number) => (v > 0 ? <strong>{v.toLocaleString()}</strong> : '—'),
            },
            { title: 'Std. Eff', dataIndex: 'standardEfficiency', width: 85, align: 'center' as const, render: (v) => `${v}%` },
            {
              title: 'Utilisation %',
              dataIndex: 'utilisationPct',
              width: 200,
              render: (v: number) => (
                <Progress
                  percent={Math.min(100, v)}
                  format={() => `${v}%`}
                  status={v > 100 ? 'exception' : v > 85 ? 'active' : 'normal'}
                  strokeColor={v > 100 ? '#DC2626' : v > 85 ? '#D97706' : '#0F4C5C'}
                />
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
};
