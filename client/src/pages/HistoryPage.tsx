import React, { useState } from 'react';
import { Card, Table, Typography, Button, Space, Popconfirm, Modal, Tabs, message } from 'antd';
import { CheckOutlined, LockOutlined, HistoryOutlined } from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';

export const HistoryPage: React.FC = () => {
  const { selectedFactoryId, user } = useAuth();
  const queryClient = useQueryClient();
  const [historyPlanId, setHistoryPlanId] = useState<string | null>(null);
  const canControl = user?.role === 'Admin' || user?.role === 'PPC Manager';

  const { data: plans = [], isLoading } = useQuery({
    queryKey: ['plans', selectedFactoryId],
    queryFn: async () =>
      (await api.get('/plans', { params: { factoryId: selectedFactoryId || undefined } })).data,
  });

  const { data: versionHistory = [] } = useQuery({
    queryKey: ['plan-history', historyPlanId],
    enabled: !!historyPlanId,
    queryFn: async () => (await api.get(`/plans/${historyPlanId}/history`)).data,
  });

  const { data: auditLogs = [] } = useQuery({
    queryKey: ['audit-logs'],
    enabled: canControl,
    queryFn: async () => (await api.get('/auth/audit-logs')).data,
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => api.post(`/plans/${id}/approve`),
    onSuccess: () => {
      message.success('Plan approved. Previous approved version marked Superseded.');
      queryClient.invalidateQueries({ queryKey: ['plans'] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not approve'),
  });

  const lockMutation = useMutation({
    mutationFn: (id: string) => api.post(`/plans/${id}/lock`),
    onSuccess: () => {
      message.success('Plan locked.');
      queryClient.invalidateQueries({ queryKey: ['plans'] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not lock'),
  });

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Plan Control & History</h2>
          <Typography.Text type="secondary">
            Approved plans are never overwritten. Approve, lock and review full version & audit trails.
          </Typography.Text>
        </div>
      </div>

      <Card className="stat-card">
        <Tabs
          items={[
            {
              key: 'plans',
              label: 'Active Plan Versions',
              children: (
                <Table
                  loading={isLoading}
                  rowKey="_id"
                  dataSource={plans}
                  columns={[
                    { title: 'Plan ID', dataIndex: 'planId', render: (v) => <strong>{v}</strong> },
                    { title: 'Version', dataIndex: 'versionNumber', render: (v) => `v${v}` },
                    { title: 'Order', render: (_, r: any) => `${r.orderId?.internalOrderNo} (${r.orderId?.styleNo})` },
                    { title: 'Delivery', render: (_, r: any) => <StatusBadge status={r.deliveryForecast?.deliveryStatus} /> },
                    { title: 'Status', dataIndex: 'status', render: (s) => <StatusBadge status={s} /> },
                    { title: 'Created By', dataIndex: 'createdBy' },
                    { title: 'Reason', dataIndex: 'reasonForChange' },
                    {
                      title: 'Actions',
                      render: (_, r: any) => (
                        <Space>
                          <Button size="small" icon={<HistoryOutlined />} onClick={() => setHistoryPlanId(r.planId)}>
                            Versions
                          </Button>
                          {canControl && r.status === 'Draft' && (
                            <Popconfirm title="Approve this plan version?" onConfirm={() => approveMutation.mutate(r._id)}>
                              <Button size="small" type="primary" icon={<CheckOutlined />}>
                                Approve
                              </Button>
                            </Popconfirm>
                          )}
                          {canControl && r.status === 'Approved' && (
                            <Popconfirm title="Lock this plan version to prevent accidental edits?" onConfirm={() => lockMutation.mutate(r._id)}>
                              <Button size="small" icon={<LockOutlined />}>
                                Lock
                              </Button>
                            </Popconfirm>
                          )}
                        </Space>
                      ),
                    },
                  ]}
                />
              ),
            },
            ...(canControl
              ? [
                  {
                    key: 'audit',
                    label: 'System Audit Log',
                    children: (
                      <Table
                        size="small"
                        rowKey="_id"
                        dataSource={auditLogs}
                        pagination={{ pageSize: 15 }}
                        columns={[
                          { title: 'Time', dataIndex: 'createdAt', render: (v) => new Date(v).toLocaleString(), width: 170 },
                          { title: 'User', render: (_, r: any) => `${r.userName} (${r.userRole})` },
                          { title: 'Action', dataIndex: 'action', width: 160 },
                          { title: 'Entity', dataIndex: 'entityType', width: 130 },
                          { title: 'Summary', dataIndex: 'summary' },
                        ]}
                      />
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Card>

      <Modal
        title={`Version History — ${historyPlanId}`}
        open={historyPlanId !== null}
        onCancel={() => setHistoryPlanId(null)}
        footer={null}
        width={780}
      >
        <Table
          size="small"
          rowKey="_id"
          pagination={false}
          dataSource={versionHistory}
          columns={[
            { title: 'Version', dataIndex: 'versionNumber', render: (v) => <strong>v{v}</strong> },
            { title: 'Status', dataIndex: 'status', render: (s) => <StatusBadge status={s} /> },
            { title: 'SMV / Eff', render: (_, r: any) => `${r.snapshot?.garmentSmv}m / ${Math.round((r.snapshot?.plannedEfficiency || 0) * 100)}%` },
            { title: 'Forecast End', render: (_, r: any) => r.deliveryForecast?.forecastCompletionDate },
            { title: 'Created By', dataIndex: 'createdBy' },
            { title: 'Reason', dataIndex: 'reasonForChange' },
          ]}
        />
      </Modal>
    </div>
  );
};
