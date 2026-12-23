import React from 'react';
import { Card, Table, Typography, Space, Alert, Tooltip, Button, Empty } from 'antd';
import { QuestionCircleOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';

export const ReadinessPage: React.FC = () => {
  const { selectedFactoryId } = useAuth();
  const navigate = useNavigate();

  const { data: plans = [], isLoading } = useQuery({
    queryKey: ['plans', selectedFactoryId],
    queryFn: async () =>
      (await api.get('/plans', { params: { factoryId: selectedFactoryId || undefined } })).data,
  });

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>
            Production Readiness (4M Check){' '}
            <Tooltip title="Checks Manpower, Machine, Material and Method before starting production.">
              <QuestionCircleOutlined style={{ fontSize: 16, color: '#1677ff' }} />
            </Tooltip>
          </h2>
          <Typography.Text type="secondary">
            Verify operators, machines, fabric/thread availability and approved SMV before approving a plan.
          </Typography.Text>
        </div>
        <Button type="primary" icon={<ThunderboltOutlined />} onClick={() => navigate('/sewing')}>
          Generate / Revise Plan
        </Button>
      </div>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="A schedule is only feasible when both calendar dates AND critical 4M readiness checks pass."
      />

      <Card className="stat-card">
        {plans.length === 0 && !isLoading ? (
          <Empty description="No plans generated yet. Go to Sewing Plan to generate your first plan." />
        ) : (
          <Table
            loading={isLoading}
            rowKey="_id"
            dataSource={plans}
            scroll={{ x: 1000 }}
            expandable={{
              expandedRowRender: (r: any) => (
                <Space direction="vertical" style={{ width: '100%' }}>
                  <div><strong>Manpower:</strong> {r.readiness?.manpower?.details}</div>
                  <div><strong>Machine:</strong> {r.readiness?.machine?.details}</div>
                  <div><strong>Material:</strong> {r.readiness?.material?.details}</div>
                  <div><strong>Method (SMV/Route):</strong> {r.readiness?.method?.details}</div>
                  {r.readiness?.reasons?.length > 0 && (
                    <Alert type="warning" message="Blocking / Warning Reasons" description={r.readiness.reasons.join(' • ')} />
                  )}
                </Space>
              ),
            }}
            columns={[
              { title: 'Order / Style', render: (_, r: any) => <div><strong>{r.orderId?.internalOrderNo}</strong><div style={{ fontSize: 12, color: '#6b7280' }}>{r.orderId?.styleNo} — {r.orderId?.buyerName}</div></div> },
              { title: 'Qty', render: (_, r: any) => r.orderId?.totalQuantity?.toLocaleString() },
              { title: 'Manpower', render: (_, r: any) => <StatusBadge status={r.readiness?.manpower?.status} /> },
              { title: 'Machine', render: (_, r: any) => <StatusBadge status={r.readiness?.machine?.status} /> },
              { title: 'Material', render: (_, r: any) => <StatusBadge status={r.readiness?.material?.status} /> },
              { title: 'Method', render: (_, r: any) => <StatusBadge status={r.readiness?.method?.status} /> },
              { title: 'Overall 4M', render: (_, r: any) => <StatusBadge status={r.readiness?.overallStatus} /> },
              { title: 'Delivery Forecast', render: (_, r: any) => <StatusBadge status={r.deliveryForecast?.deliveryStatus} /> },
            ]}
          />
        )}
      </Card>
    </div>
  );
};
