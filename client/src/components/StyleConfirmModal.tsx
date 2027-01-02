import React, { useEffect, useMemo } from 'react';
import {
  Modal,
  Form,
  InputNumber,
  Switch,
  Input,
  Alert,
  Row,
  Col,
  Space,
  Tag,
  message,
} from 'antd';
import { CheckCircleOutlined, WarningOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';

interface StyleConfirmModalProps {
  open: boolean;
  order: any | null;
  onClose: () => void;
}

function calcWorkingDaysUntil(shipIso: string): number {
  const todayIso = new Date().toISOString().slice(0, 10);
  if (!shipIso || shipIso <= todayIso) return 0;
  let count = 0;
  const cur = new Date(`${todayIso}T00:00:00Z`);
  let guard = 0;
  while (cur.toISOString().slice(0, 10) < shipIso && guard < 450) {
    cur.setUTCDate(cur.getUTCDate() + 1);
    if (cur.getUTCDay() !== 0) count++;
    guard++;
  }
  return count;
}

export const StyleConfirmModal: React.FC<StyleConfirmModalProps> = ({ open, order, onClose }) => {
  const queryClient = useQueryClient();
  const [form] = Form.useForm();

  const requiredLeadDays = Form.useWatch('requiredLeadDays', form) || 0;
  const prepApplicable = Form.useWatch('prepApplicable', form);
  const prepLeadDays = Form.useWatch('prepLeadDays', form) || 0;
  const autoMachineApplicable = Form.useWatch('autoMachineApplicable', form);
  const autoMachineLeadDays = Form.useWatch('autoMachineLeadDays', form) || 0;

  useEffect(() => {
    if (open && order) {
      const sc = order.styleConfirmation;
      form.setFieldsValue({
        requiredLeadDays: sc?.requiredLeadDays || 10,
        prepApplicable: Boolean(sc?.prepApplicable),
        prepLeadDays: sc?.prepLeadDays || 2,
        autoMachineApplicable: Boolean(sc?.autoMachineApplicable),
        autoMachineLeadDays: sc?.autoMachineLeadDays || 3,
        notes: sc?.notes || '',
      });
    }
  }, [open, order, form]);

  const preview = useMemo(() => {
    const avail = calcWorkingDaysUntil(order?.shipmentDate || '');
    const totalReq =
      (Number(requiredLeadDays) || 0) +
      (prepApplicable ? Number(prepLeadDays) || 0 : 0) +
      (autoMachineApplicable ? Number(autoMachineLeadDays) || 0 : 0);
    const shortfall = Math.max(0, totalReq - avail);
    const escalation = shortfall === 0 ? 'None' : shortfall <= 3 ? 'PPC Manager' : 'MD / CEO / ED';
    return { avail, totalReq, shortfall, escalation };
  }, [order, requiredLeadDays, prepApplicable, prepLeadDays, autoMachineApplicable, autoMachineLeadDays]);

  const confirmMutation = useMutation({
    mutationFn: async (vals: any) =>
      (await api.post(`/orders/${order._id}/confirm-style`, vals)).data,
    onSuccess: (res: any) => {
      const c = res?.confirmation;
      if (c?.canMeetLeadTime) {
        message.success(
          `Style confirmed! Required ${c.totalRequiredDays}d fits within ${c.availableWorkDays} available working days.`
        );
      } else {
        message.warning(
          `Style confirmed with lead-time risk (-${c?.shortfallDays}d). Alert escalated to ${c?.escalationLevel}!`
        );
      }
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['tna-tracker'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-digest'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onClose();
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not confirm style'),
  });

  return (
    <Modal
      centered
      open={open && Boolean(order)}
      onCancel={onClose}
      width={580}
      title={
        order ? (
          <Space size={8}>
            <span style={{ color: '#0F4C5C', fontWeight: 700 }}>
              Confirm Style &amp; Lead Time — {order.internalOrderNo}
            </span>
            <Tag style={{ margin: 0 }}>{order.styleNo}</Tag>
          </Space>
        ) : (
          'Confirm Style'
        )
      }
      okText="Confirm Style & Lead Time"
      confirmLoading={confirmMutation.isPending}
      onOk={() => form.submit()}
    >
      {order && (
        <Form form={form} layout="vertical" onFinish={(vals) => confirmMutation.mutate(vals)}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginBottom: 14 }}>
            {[
              { label: 'Buyer / Ship', value: `${order.buyerName} · ${order.shipmentDate || '—'}` },
              { label: 'Available Days', value: `${preview.avail} working days` },
              {
                label: 'Total Required',
                value: `${preview.totalReq} working days`,
                danger: preview.shortfall > 0,
              },
            ].map((t) => (
              <div
                key={t.label}
                style={{
                  background: t.danger ? '#FEF2F2' : '#F8FAFC',
                  border: `1px solid ${t.danger ? '#FECACA' : '#E2E8F0'}`,
                  borderRadius: 10,
                  padding: '8px 10px',
                }}
              >
                <div style={{ fontSize: 10, fontWeight: 600, color: t.danger ? '#B91C1C' : '#64748B', textTransform: 'uppercase' }}>
                  {t.label}
                </div>
                <div style={{ fontSize: 13, fontWeight: 700, color: t.danger ? '#991B1B' : '#0F172A', marginTop: 2 }}>
                  {t.value}
                </div>
              </div>
            ))}
          </div>

          <Alert
            type={preview.shortfall === 0 ? 'success' : preview.shortfall <= 3 ? 'warning' : 'error'}
            showIcon
            icon={preview.shortfall === 0 ? <CheckCircleOutlined /> : <WarningOutlined />}
            style={{ marginBottom: 14 }}
            message={
              preview.shortfall === 0
                ? 'Lead time can be met before shipment date.'
                : `Lead time shortfall: ${preview.shortfall} working day(s) — auto-alert escalates to ${preview.escalation}.`
            }
          />

          <Form.Item
            label="Required Style Lead Time (Working Days)"
            name="requiredLeadDays"
            rules={[{ required: true, message: 'Enter required lead time (days)' }]}
          >
            <InputNumber min={1} max={180} addonAfter="days" style={{ width: '100%' }} />
          </Form.Item>

          <Row gutter={12}>
            <Col xs={24} sm={12}>
              <div
                style={{
                  border: '1px solid #E2E8F0',
                  borderRadius: 10,
                  padding: '10px 12px',
                  background: '#F8FAFC',
                  marginBottom: 12,
                }}
              >
                <Form.Item
                  label="Preparation"
                  name="prepApplicable"
                  valuePropName="checked"
                  style={{ marginBottom: prepApplicable ? 8 : 0 }}
                >
                  <Switch checkedChildren="Applicable" unCheckedChildren="Not Applicable" />
                </Form.Item>
                {prepApplicable && (
                  <Form.Item
                    label="Prep Lead Time (Days)"
                    name="prepLeadDays"
                    style={{ marginBottom: 0 }}
                  >
                    <InputNumber min={0} max={60} addonAfter="days" style={{ width: '100%' }} />
                  </Form.Item>
                )}
              </div>
            </Col>

            <Col xs={24} sm={12}>
              <div
                style={{
                  border: '1px solid #E2E8F0',
                  borderRadius: 10,
                  padding: '10px 12px',
                  background: '#F8FAFC',
                  marginBottom: 12,
                }}
              >
                <Form.Item
                  label="Automatic Machine Setup"
                  name="autoMachineApplicable"
                  valuePropName="checked"
                  style={{ marginBottom: autoMachineApplicable ? 8 : 0 }}
                >
                  <Switch checkedChildren="Applicable" unCheckedChildren="Not Applicable" />
                </Form.Item>
                {autoMachineApplicable && (
                  <Form.Item
                    label="Setup Lead Time (Required)"
                    name="autoMachineLeadDays"
                    rules={[{ required: true, message: 'Enter setup lead time' }]}
                    style={{ marginBottom: 0 }}
                  >
                    <InputNumber min={1} max={60} addonAfter="days" style={{ width: '100%' }} />
                  </Form.Item>
                )}
              </div>
            </Col>
          </Row>

          <Form.Item label="Confirmation Notes (Optional)" name="notes" style={{ marginBottom: 0 }}>
            <Input.TextArea rows={2} placeholder="Any special setup or preparation note..." />
          </Form.Item>
        </Form>
      )}
    </Modal>
  );
};
