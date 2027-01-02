import React, { useEffect, useState } from 'react';
import {
  Modal,
  Form,
  Select,
  InputNumber,
  Input,
  Alert,
  Row,
  Col,
  Spin,
  Button,
  Tag,
  Space,
  message,
} from 'antd';
import { ThunderboltOutlined } from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';

interface OvertimeRequestModalProps {
  open: boolean;
  onClose: () => void;
  defaultOrderId?: string;
  orders: any[];
}

export const OvertimeRequestModal: React.FC<OvertimeRequestModalProps> = ({
  open,
  onClose,
  defaultOrderId,
  orders,
}) => {
  const queryClient = useQueryClient();
  const [form] = Form.useForm();
  const [selectedOrderId, setSelectedOrderId] = useState<string>(defaultOrderId || '');

  useEffect(() => {
    if (open) {
      const initialId = defaultOrderId || orders[0]?._id || '';
      setSelectedOrderId(initialId);
      form.setFieldsValue({
        orderId: initialId,
        requestType: 'overtime',
        requestedOtHours: 1,
        requestedExtraOps: 0,
        durationDays: 2,
        startDate: new Date().toISOString().slice(0, 10),
        reason: 'Shipment deadline catch-up',
        notes: '',
      });
    }
  }, [open, defaultOrderId, orders, form]);

  const { data: rec, isFetching: loadingRec } = useQuery({
    queryKey: ['ot-recommend', selectedOrderId],
    enabled: Boolean(open && selectedOrderId),
    queryFn: async () => (await api.get(`/overtime/recommend/${selectedOrderId}`)).data,
  });

  const submitMutation = useMutation({
    mutationFn: async (vals: any) =>
      (
        await api.post('/overtime', {
          orderId: vals.orderId,
          requestType: vals.requestType,
          requestedOtHours: Number(vals.requestedOtHours) || 0,
          requestedExtraOps: Number(vals.requestedExtraOps) || 0,
          durationDays: Number(vals.durationDays) || 1,
          startDate: vals.startDate,
          reason: vals.reason,
          notes: vals.notes || '',
        })
      ).data,
    onSuccess: () => {
      message.success('Overtime / Extra Operators request sent to Admin for approval!');
      queryClient.invalidateQueries({ queryKey: ['overtime-requests'] });
      queryClient.invalidateQueries({ queryKey: ['overtime-pending-count'] });
      queryClient.invalidateQueries({ queryKey: ['extensions-pending-count'] });
      onClose();
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not submit request'),
  });

  const applyRecommendation = () => {
    if (!rec) return;
    const type =
      rec.recommendedOtHours > 0 && rec.recommendedExtraOps > 0
        ? 'both'
        : rec.recommendedExtraOps > 0
        ? 'extra_operators'
        : 'overtime';
    form.setFieldsValue({
      requestType: type,
      requestedOtHours: rec.recommendedOtHours > 0 ? rec.recommendedOtHours : 1,
      requestedExtraOps: rec.recommendedExtraOps || 0,
    });
    message.info('Applied recommended OT / operators based on SMV & performance.');
  };

  return (
    <Modal
      centered
      open={open}
      onCancel={onClose}
      width={620}
      title="Request Overtime & Additional Operators"
      okText="Send for Admin Approval"
      confirmLoading={submitMutation.isPending}
      onOk={() => form.submit()}
    >
      <Form form={form} layout="vertical" onFinish={(vals) => submitMutation.mutate(vals)}>
        <Form.Item label="Order / Style" name="orderId" rules={[{ required: true, message: 'Select an order' }]}>
          <Select
            showSearch
            optionFilterProp="label"
            onChange={(val) => setSelectedOrderId(val)}
            options={orders.map((o: any) => ({
              value: o._id,
              label: `${o.internalOrderNo} — ${o.styleNo} (${o.buyerName}, ${Number(o.totalQuantity || 0).toLocaleString()} pcs)`,
            }))}
          />
        </Form.Item>

        {loadingRec ? (
          <div style={{ textAlign: 'center', padding: 14 }}>
            <Spin size="small" tip="Calculating SMV & daily performance recommendation..." />
          </div>
        ) : rec ? (
          <div style={{ marginBottom: 14 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8, marginBottom: 8 }}>
              {[
                { label: 'Style SMV', value: `${rec.smv} min` },
                { label: 'Eff / Ops', value: `${rec.actualEffPct}% · ${rec.currentOps} ops` },
                { label: 'Daily Perf', value: `${rec.actualDailyOutput.toLocaleString()} pcs` },
                {
                  label: 'Need / Day',
                  value: `${rec.requiredDailyRate.toLocaleString()} pcs`,
                  danger: rec.shortfallPerDay > 0,
                },
              ].map((t) => (
                <div
                  key={t.label}
                  style={{
                    background: t.danger ? '#FEF2F2' : '#F8FAFC',
                    border: `1px solid ${t.danger ? '#FECACA' : '#E2E8F0'}`,
                    borderRadius: 10,
                    padding: '7px 10px',
                  }}
                >
                  <div style={{ fontSize: 10, fontWeight: 600, color: t.danger ? '#B91C1C' : '#64748B', textTransform: 'uppercase' }}>
                    {t.label}
                  </div>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: t.danger ? '#991B1B' : '#0F172A', marginTop: 1 }}>
                    {t.value}
                  </div>
                </div>
              ))}
            </div>
            <Alert
              type={rec.shortfallPerDay > 0 ? 'warning' : 'success'}
              showIcon
              icon={<ThunderboltOutlined />}
              message={
                <Space wrap size={6}>
                  <strong>Smart Recommendation</strong>
                  {rec.hasIotData && <Tag color="blue" style={{ margin: 0 }}>Live IoT</Tag>}
                  {rec.shortfallPerDay > 0 && (
                    <Button size="small" type="link" style={{ padding: 0 }} onClick={applyRecommendation}>
                      Apply Recommended
                    </Button>
                  )}
                </Space>
              }
              description={rec.recommendationSummary}
            />
          </div>
        ) : null}

        <Row gutter={12}>
          <Col xs={24} sm={8}>
            <Form.Item label="Request Type" name="requestType" rules={[{ required: true }]}>
              <Select
                options={[
                  { value: 'overtime', label: 'Overtime Only' },
                  { value: 'extra_operators', label: 'Extra Operators' },
                  { value: 'both', label: 'OT + Extra Ops' },
                ]}
              />
            </Form.Item>
          </Col>
          <Col xs={12} sm={8}>
            <Form.Item label="OT Hours / Day" name="requestedOtHours">
              <InputNumber min={0} max={6} step={0.5} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} sm={8}>
            <Form.Item label="Additional Operators" name="requestedExtraOps">
              <InputNumber min={0} max={50} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>

        <Row gutter={12}>
          <Col xs={12} sm={8}>
            <Form.Item label="Duration (Days)" name="durationDays">
              <InputNumber min={1} max={60} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} sm={8}>
            <Form.Item label="Start Date" name="startDate">
              <Input type="date" />
            </Form.Item>
          </Col>
          <Col xs={24} sm={8}>
            <Form.Item label="Reason" name="reason" rules={[{ required: true }]}>
              <Select
                options={[
                  'Shipment deadline catch-up',
                  'Low daily efficiency / ramp-up',
                  'High SMV style bottleneck',
                  'Absenteeism / operator shortage',
                  'Fabric / VAP delay recovery',
                ].map((v) => ({ value: v, label: v }))}
              />
            </Form.Item>
          </Col>
        </Row>
        <Form.Item label="Notes (Optional)" name="notes" style={{ marginBottom: 0 }}>
          <Input.TextArea rows={2} placeholder="Any note for management approval..." />
        </Form.Item>
      </Form>
    </Modal>
  );
};
