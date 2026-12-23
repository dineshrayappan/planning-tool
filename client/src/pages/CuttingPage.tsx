import React from 'react';
import { Card, Table, Typography, Tag, Empty, Space } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';

export const CuttingPage: React.FC = () => {
  const { selectedFactoryId } = useAuth();
  const { data: plans = [], isLoading } = useQuery({
    queryKey: ['plans', selectedFactoryId],
    queryFn: async () =>
      (await api.get('/plans', { params: { factoryId: selectedFactoryId || undefined } })).data,
  });

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Cutting Plan</h2>
          <Typography.Text type="secondary">
            Marker efficiency, garments per lay, total lays required, fabric consumption and colour-wise breakdown.
          </Typography.Text>
        </div>
      </div>

      <Card className="stat-card">
        {plans.length === 0 && !isLoading ? (
          <Empty description="No cutting plans yet. Generate a plan from an approved order in Sewing Plan." />
        ) : (
          <Table
            loading={isLoading}
            rowKey="_id"
            dataSource={plans}
            scroll={{ x: 1000 }}
            expandable={{
              expandedRowRender: (r: any) => (
                <Space direction="vertical" style={{ width: '100%' }}>
                  <Typography.Text strong>Colour-wise Cut Order Breakdown</Typography.Text>
                  <Table
                    size="small"
                    pagination={false}
                    rowKey="colour"
                    dataSource={r.cuttingPlan?.colourBreakdown || []}
                    columns={[
                      { title: 'Colourway', dataIndex: 'colour' },
                      { title: 'Planned Qty (pcs)', dataIndex: 'qty' },
                      { title: 'Estimated Lays', dataIndex: 'lays' },
                    ]}
                  />
                </Space>
              ),
            }}
            columns={[
              { title: 'Order / Style', render: (_, r: any) => <div><strong>{r.orderId?.internalOrderNo}</strong><div style={{ fontSize: 12, color: '#6b7280' }}>{r.orderId?.styleNo}</div></div> },
              { title: 'Marker Ref', render: (_, r: any) => r.cuttingPlan?.markerRef || '—' },
              { title: 'Marker Eff %', render: (_, r: any) => r.cuttingPlan?.markerEfficiencyPct ? <Tag color="blue">{r.cuttingPlan.markerEfficiencyPct}%</Tag> : 'Not calculated' },
              { title: 'Garm. / Lay', render: (_, r: any) => r.cuttingPlan?.garmentsPerLay || '—' },
              { title: 'Lays Req.', render: (_, r: any) => <strong>{r.cuttingPlan?.numberOfLays ?? '—'}</strong> },
              { title: 'Fabric Req. (m)', render: (_, r: any) => r.cuttingPlan?.fabricRequiredM?.toLocaleString() || '—' },
              { title: 'Daily Cap (pcs)', render: (_, r: any) => r.cuttingPlan?.dailyCapacityPcs?.toLocaleString() || '—' },
              { title: 'Cut Window', render: (_, r: any) => `${r.cuttingPlan?.startDate || '—'} → ${r.cuttingPlan?.endDate || '—'}` },
              { title: 'Material', render: (_, r: any) => <StatusBadge status={r.readiness?.material?.status} /> },
            ]}
          />
        )}
      </Card>
    </div>
  );
};
