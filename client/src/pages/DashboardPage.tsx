import React, { useState } from 'react';
import { Row, Col, Card, Statistic, Table, Typography, Button, Empty, Spin, Space, Progress, Tag, message, Popconfirm } from 'antd';
import {
  ShoppingOutlined,
  CheckCircleOutlined,
  WarningOutlined,
  CloseCircleOutlined,
  TeamOutlined,
  PlusOutlined,
  DatabaseOutlined,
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

  const { data: iotInsights } = useQuery({
    queryKey: ['iot-insights-dashboard'],
    refetchInterval: 5 * 60 * 1000,
    queryFn: async () => (await api.get('/iot/insights')).data,
  });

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

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Dashboard</h2>
          <Typography.Text type="secondary">
            Live overview of orders, delivery risk, sewing line utilisation, cutting and manpower.
          </Typography.Text>
        </div>
        <Space>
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
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/orders')}>
            New Order / Upload PO
          </Button>
        </Space>
      </div>

      {(iotInsights?.stoppageAlerts?.length > 0 ||
        iotInsights?.speedDropAlerts?.length > 0 ||
        iotInsights?.lateStartAlerts?.length > 0) && (
        <Card
          className="stat-card"
          size="small"
          style={{ marginBottom: 16, borderColor: '#FECDD3', background: '#FFF1F2' }}
          title={
            <Space>
              <WarningOutlined style={{ color: '#E11D48' }} />
              <span style={{ color: '#9F1239' }}>
                Live Floor IoT Alerts ({(iotInsights.stoppageAlerts?.length || 0) + (iotInsights.speedDropAlerts?.length || 0) + (iotInsights.lateStartAlerts?.length || 0)})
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

      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} lg={6}>
          <Card className="stat-card">
            <Statistic
              title="Active Orders"
              value={data?.orders?.active ?? 0}
              suffix={`/ ${data?.orders?.total ?? 0}`}
              prefix={<ShoppingOutlined style={{ color: '#1677ff' }} />}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              Total qty: {(data?.orders?.totalQuantity ?? 0).toLocaleString()} pcs ({data?.orders?.draftReview ?? 0} pending review)
            </Typography.Text>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card className="stat-card">
            <Statistic
              title="On Time Plans"
              value={data?.delivery?.onTime ?? 0}
              prefix={<CheckCircleOutlined style={{ color: '#52c41a' }} />}
              valueStyle={{ color: '#389e0d' }}
            />
            <Space size={12} style={{ marginTop: 4 }}>
              <Typography.Text style={{ fontSize: 12, color: '#d48806' }}>
                <WarningOutlined /> {data?.delivery?.atRisk ?? 0} At risk
              </Typography.Text>
              <Typography.Text style={{ fontSize: 12, color: '#cf1322' }}>
                <CloseCircleOutlined /> {data?.delivery?.notFeasible ?? 0} Not feasible
              </Typography.Text>
            </Space>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card className="stat-card">
            <Statistic
              title="Sewing Output (Actual / Planned)"
              value={data?.production?.sewingActual ?? 0}
              suffix={`/ ${data?.production?.sewingPlanned ?? 0}`}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              Cutting: {data?.production?.cuttingActual ?? 0} / {data?.production?.cuttingPlanned ?? 0} pcs
            </Typography.Text>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card className="stat-card">
            <Statistic
              title="Available Operators"
              value={data?.manpower?.availableOperators ?? 0}
              suffix={`/ ${data?.manpower?.totalOperators ?? 0}`}
              prefix={<TeamOutlined style={{ color: '#1677ff' }} />}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              Helpers excluded from sewing capacity
            </Typography.Text>
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} lg={14}>
          <Card title="Planned vs Actual Sewing Output" className="stat-card">
            {(data?.productionTrend || []).length === 0 ? (
              <Empty description="No actual production entries yet. Go to Actual Production to log daily output." />
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={data.productionTrend}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="planned" name="Planned Qty" fill="#91caff" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="actual" name="Actual Qty" fill="#1677ff" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </Card>
        </Col>

        <Col xs={24} lg={10}>
          <Card title="Delayed / Overdue T&A Milestones" className="stat-card">
            {(data?.delayedMilestones || []).length === 0 ? (
              <Empty description="All milestones are on track." />
            ) : (
              <Table
                size="small"
                pagination={false}
                rowKey={(r: any, i) => `${r.planId}-${i}`}
                dataSource={data.delayedMilestones}
                columns={[
                  { title: 'Order Plan', dataIndex: 'planId', render: (v) => <Typography.Text strong>{v}</Typography.Text> },
                  { title: 'Milestone', dataIndex: 'milestone' },
                  { title: 'Due', dataIndex: 'plannedDate', width: 100 },
                  { title: 'Status', dataIndex: 'status', render: (s) => <StatusBadge status={s} /> },
                ]}
              />
            )}
          </Card>
        </Col>
      </Row>

      {/* Connection #6: Live Action Needed Today Risk Feed */}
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
          style={{ marginTop: 16 }}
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

      <Card title="Sewing Line Summary & Utilisation" className="stat-card" style={{ marginTop: 16 }}>
        <Table
          size="middle"
          pagination={false}
          rowKey="lineCode"
          dataSource={data?.lines?.summary || []}
          columns={[
            { title: 'Line Code', dataIndex: 'lineCode', width: 110 },
            { title: 'Line Name', dataIndex: 'name' },
            { title: 'Status', dataIndex: 'status', render: (s) => <StatusBadge status={s} /> },
            { title: 'Std. Efficiency', dataIndex: 'standardEfficiency', render: (v) => `${v}%` },
            { title: 'Assigned Orders', dataIndex: 'assignedOrders', width: 130 },
            {
              title: 'Utilisation %',
              dataIndex: 'utilisationPct',
              width: 220,
              render: (v: number) => (
                <Progress
                  percent={Math.min(100, v)}
                  format={() => `${v}%`}
                  status={v > 100 ? 'exception' : v > 85 ? 'active' : 'normal'}
                  strokeColor={v > 100 ? '#ff4d4f' : v > 85 ? '#faad14' : '#52c41a'}
                />
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
};
