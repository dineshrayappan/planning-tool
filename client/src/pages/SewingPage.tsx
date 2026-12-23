import React, { useState } from 'react';
import {
  Card,
  Table,
  Typography,
  Button,
  Modal,
  Form,
  Select,
  InputNumber,
  Input,
  Space,
  Tooltip,
  Progress,
  Alert,
  message,
  Tag,
} from 'antd';
import { PlusOutlined, QuestionCircleOutlined, BgColorsOutlined } from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';

export const SewingPage: React.FC = () => {
  const { selectedFactoryId } = useAuth();
  const queryClient = useQueryClient();
  const [genOpen, setGenOpen] = useState(false);
  const [threadModal, setThreadModal] = useState<any | null>(null);
  const [form] = Form.useForm();

  const { data: plans = [], isLoading } = useQuery({
    queryKey: ['plans', selectedFactoryId],
    queryFn: async () =>
      (await api.get('/plans', { params: { factoryId: selectedFactoryId || undefined } })).data,
  });

  const { data: orders = [] } = useQuery({
    queryKey: ['orders-approved'],
    queryFn: async () => (await api.get('/orders')).data,
  });

  const { data: lines = [] } = useQuery({
    queryKey: ['master', 'lines', selectedFactoryId],
    queryFn: async () =>
      (await api.get('/masters/lines', { params: { factoryId: selectedFactoryId || undefined } })).data,
  });

  const generateMutation = useMutation({
    mutationFn: (vals: any) => api.post('/plans/generate', vals),
    onSuccess: (res) => {
      message.success(`Created ${res.data.planId} v${res.data.versionNumber} (${res.data.deliveryForecast.deliveryStatus})`);
      queryClient.invalidateQueries({ queryKey: ['plans'] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      setGenOpen(false);
      form.resetFields();
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not generate plan'),
  });

  const openThreadReq = async (orderId: string) => {
    try {
      const res = await api.get(`/plans/thread-requirement/${orderId}`);
      setThreadModal(res.data);
    } catch (err: any) {
      message.error('Could not load thread requirements');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>
            Sewing Plan & Capacity{' '}
            <Tooltip title="Daily Capacity = (Operators × Net Working Min × Efficiency) ÷ Garment SMV. Helpers are excluded by default.">
              <QuestionCircleOutlined style={{ fontSize: 16, color: '#1677ff' }} />
            </Tooltip>
          </h2>
          <Typography.Text type="secondary">
            Allocate lines, apply day-wise learning curve efficiency and verify thread requirements.
          </Typography.Text>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setGenOpen(true)}>
          Generate New Plan Version
        </Button>
      </div>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="Indicative Formula: Daily Capacity = (Sewing Operators × Net Working Minutes × Planned Efficiency) ÷ Garment SMV. Example: (30 × 480 × 60%) ÷ 12 = 720 pcs/day."
      />

      <Card className="stat-card">
        <Table
          loading={isLoading}
          rowKey="_id"
          dataSource={plans}
          scroll={{ x: 1080 }}
          expandable={{
            expandedRowRender: (r: any) => (
              <div>
                <Typography.Text strong>
                  Day-wise Sewing Targets (Learning Curve Applied) — SMV: {r.snapshot?.garmentSmv} min, Base Eff: {Math.round((r.snapshot?.plannedEfficiency || 0) * 100)}%
                </Typography.Text>
                <Table
                  size="small"
                  style={{ marginTop: 8 }}
                  pagination={false}
                  rowKey="dayIndex"
                  dataSource={r.sewingPlan?.dailyTargets || []}
                  columns={[
                    { title: 'Day #', dataIndex: 'dayIndex', width: 70 },
                    { title: 'Working Date', dataIndex: 'date' },
                    { title: 'Ramp-up Eff %', dataIndex: 'efficiency', render: (v: number) => `${v}%` },
                    { title: 'Daily Target (pcs)', dataIndex: 'targetQty', render: (v: number) => <strong>{v}</strong> },
                  ]}
                />
              </div>
            ),
          }}
          columns={[
            { title: 'Order / Plan', render: (_, r: any) => <div><strong>{r.orderId?.internalOrderNo}</strong><div style={{ fontSize: 12, color: '#6b7280' }}>{r.planId} (v{r.versionNumber})</div></div> },
            { title: 'Sewing Line', render: (_, r: any) => r.sewingPlan?.lineName || 'Unassigned' },
            { title: 'SMV', render: (_, r: any) => `${r.snapshot?.garmentSmv || '—'} min` },
            { title: 'Operators', render: (_, r: any) => r.snapshot?.assignedOperators || 0 },
            { title: 'Cap / Day', render: (_, r: any) => <strong>{r.sewingPlan?.dailyCapacityPcs || 0} pcs</strong> },
            { title: 'Sew Window', render: (_, r: any) => `${r.sewingPlan?.startDate || '—'} → ${r.sewingPlan?.endDate || '—'}` },
            {
              title: 'Line Util %',
              render: (_, r: any) => {
                const v = r.sewingPlan?.utilisationPct || 0;
                return (
                  <Progress
                    percent={Math.min(100, v)}
                    format={() => `${v}%`}
                    size="small"
                    strokeColor={v > 100 ? '#ff4d4f' : v > 85 ? '#faad14' : '#52c41a'}
                  />
                );
              },
            },
            { title: 'Plan Status', dataIndex: 'status', render: (s) => <StatusBadge status={s} /> },
            { title: 'Delivery', render: (_, r: any) => <StatusBadge status={r.deliveryForecast?.deliveryStatus} /> },
            {
              title: 'Thread',
              render: (_, r: any) => (
                <Button size="small" icon={<BgColorsOutlined />} onClick={() => openThreadReq(r.orderId?._id)}>
                  Check
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="Generate / Revise Production Plan"
        open={genOpen}
        onCancel={() => setGenOpen(false)}
        onOk={() => form.submit()}
        okText="Calculate & Save New Draft Version"
        width={620}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(vals) => generateMutation.mutate(vals)}
        >
          <Form.Item label="Approved Order" name="orderId" rules={[{ required: true, message: 'Select an order' }]}>
            <Select
              placeholder="Select order"
              options={orders
                .filter((o: any) => o.status !== 'Draft Review')
                .map((o: any) => ({
                  value: o._id,
                  label: `${o.internalOrderNo} — ${o.styleNo} (${o.totalQuantity} pcs, ship ${o.shipmentDate})`,
                }))}
            />
          </Form.Item>
          <Form.Item label="Sewing Line" name="sewingLineId" rules={[{ required: true, message: 'Select a line' }]}>
            <Select
              placeholder="Select line"
              options={lines
                .filter((l: any) => l.status === 'Active')
                .map((l: any) => ({
                  value: l._id,
                  label: `${l.lineCode} — ${l.name} (${l.standardManpower} ops, ${l.standardEfficiency}% eff)`,
                }))}
            />
          </Form.Item>
          <Space size={16}>
            <Form.Item label="Earliest Start Date" name="earliestStartDate" initialValue={new Date().toISOString().slice(0, 10)}>
              <Input type="date" />
            </Form.Item>
            <Form.Item label="Assigned Operators" name="assignedOperators">
              <InputNumber min={1} placeholder="Line std" />
            </Form.Item>
            <Form.Item label="Planned Eff (%)" name="plannedEfficiencyPct">
              <InputNumber min={10} max={100} placeholder="Line std" />
            </Form.Item>
          </Space>
          <Form.Item label="Reason for New Plan / Change" name="reasonForChange" initialValue="Capacity and delivery scheduling">
            <Input />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`Thread Requirement — ${threadModal?.orderNo || ''} (${threadModal?.styleNo || ''})`}
        open={threadModal !== null}
        onCancel={() => setThreadModal(null)}
        footer={null}
        width={820}
      >
        {threadModal?.message ? (
          <Alert type="warning" message={threadModal.message} />
        ) : (
          <Table
            size="small"
            rowKey={(_, i) => String(i)}
            pagination={false}
            dataSource={threadModal?.items || []}
            columns={[
              { title: 'Operation', dataIndex: 'operationName' },
              { title: 'Thread / Colour', render: (_, r: any) => `${r.threadSpec} (${r.threadColour})` },
              { title: 'm / pc', dataIndex: 'consumptionPerGarmentMetres' },
              { title: 'Wastage %', dataIndex: 'wastagePct', render: (v: number) => `${v}%` },
              { title: 'Net Req (m)', dataIndex: 'netRequirementMetres', render: (v: number) => <strong>{v?.toLocaleString()} m</strong> },
              { title: 'Cones', dataIndex: 'conesRequired', render: (v: number) => <Tag color="blue">{v} cones</Tag> },
              { title: 'Available (m)', dataIndex: 'availableMetres', render: (v: number) => v?.toLocaleString() },
              { title: 'Shortage', dataIndex: 'shortageMetres', render: (v: number) => (v > 0 ? <Tag color="error">{v.toLocaleString()} m</Tag> : <Tag color="success">OK</Tag>) },
            ]}
          />
        )}
      </Modal>
    </div>
  );
};
