import React, { useState } from 'react';
import {
  Card,
  Table,
  Typography,
  Button,
  Modal,
  Form,
  Select,
  Input,
  InputNumber,
  Space,
  Upload,
  Tag,
  message,
} from 'antd';
import { PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';

export const ActualsPage: React.FC = () => {
  const { selectedFactoryId } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();

  const { data: actuals = [], isLoading } = useQuery({
    queryKey: ['actuals', selectedFactoryId],
    queryFn: async () =>
      (await api.get('/actuals', { params: { factoryId: selectedFactoryId || undefined } })).data,
  });

  const { data: orders = [] } = useQuery({
    queryKey: ['orders'],
    queryFn: async () => (await api.get('/orders')).data,
  });

  const createMutation = useMutation({
    mutationFn: (vals: any) => api.post('/actuals', vals),
    onSuccess: () => {
      message.success('Actual production saved');
      queryClient.invalidateQueries({ queryKey: ['actuals'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setOpen(false);
      form.resetFields();
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save actual'),
  });

  const handleExcelUpload = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await api.post('/actuals/upload-excel', fd);
      message.success(`Imported ${res.data.imported} row(s)`);
      queryClient.invalidateQueries({ queryKey: ['actuals'] });
    } catch (err: any) {
      message.error(err.response?.data?.error || 'Excel upload failed');
    }
    return false;
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Production Monitoring — Planned vs Actual</h2>
          <Typography.Text type="secondary">
            Record daily cutting and sewing output manually or via Excel upload.
          </Typography.Text>
        </div>
        <Space>
          <Upload accept=".xlsx,.xls" showUploadList={false} beforeUpload={handleExcelUpload}>
            <Button icon={<UploadOutlined />}>Upload Actuals Excel</Button>
          </Upload>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
            Log Daily Output
          </Button>
        </Space>
      </div>

      <Card className="stat-card">
        <Table
          loading={isLoading}
          rowKey="_id"
          dataSource={actuals}
          pagination={{ pageSize: 12 }}
          columns={[
            { title: 'Date', dataIndex: 'date', sorter: (a: any, b: any) => a.date.localeCompare(b.date) },
            { title: 'Order', render: (_, r: any) => <strong>{r.orderId?.internalOrderNo}</strong> },
            { title: 'Process', dataIndex: 'processType', render: (v) => <Tag color={v === 'Cutting' ? 'purple' : 'blue'}>{v}</Tag> },
            { title: 'Line', dataIndex: 'lineName', render: (v) => v || '—' },
            { title: 'Planned Qty', dataIndex: 'plannedQty' },
            { title: 'Actual Qty', dataIndex: 'actualQty', render: (v) => <strong>{v}</strong> },
            { title: 'Rejected', dataIndex: 'rejectedQty' },
            {
              title: 'Variance',
              dataIndex: 'dailyVariance',
              render: (v: number) => (
                <Tag color={v >= 0 ? 'success' : 'error'}>
                  {v >= 0 ? `+${v}` : v}
                </Tag>
              ),
            },
            {
              title: 'Achievement %',
              dataIndex: 'achievementPct',
              render: (v: number | null) => (v == null ? 'N/A' : `${v}%`),
            },
            { title: 'Entered By', dataIndex: 'enteredBy' },
          ]}
        />
      </Card>

      <Modal
        title="Log Daily Production Output"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        okText="Save Entry"
      >
        <Form form={form} layout="vertical" onFinish={(vals) => createMutation.mutate(vals)}>
          <Space size={16}>
            <Form.Item label="Date" name="date" initialValue={new Date().toISOString().slice(0, 10)} rules={[{ required: true }]}>
              <Input type="date" />
            </Form.Item>
            <Form.Item label="Process" name="processType" initialValue="Sewing" rules={[{ required: true }]} style={{ width: 150 }}>
              <Select options={[{ value: 'Cutting' }, { value: 'Sewing' }]} />
            </Form.Item>
          </Space>
          <Form.Item label="Order" name="orderId" rules={[{ required: true }]}>
            <Select
              options={orders.map((o: any) => ({
                value: o._id,
                label: `${o.internalOrderNo} — ${o.styleNo} (${o.buyerName})`,
              }))}
            />
          </Form.Item>
          <Space size={16}>
            <Form.Item label="Planned Qty" name="plannedQty" rules={[{ required: true }]}>
              <InputNumber min={0} />
            </Form.Item>
            <Form.Item label="Actual Qty" name="actualQty" rules={[{ required: true }]}>
              <InputNumber min={0} />
            </Form.Item>
            <Form.Item label="Rejected Qty" name="rejectedQty" initialValue={0}>
              <InputNumber min={0} />
            </Form.Item>
          </Space>
          <Space size={16}>
            <Form.Item label="Manpower Present" name="manpowerPresent">
              <InputNumber min={0} />
            </Form.Item>
            <Form.Item label="Working Hours" name="workingHours" initialValue={8}>
              <InputNumber min={1} max={16} />
            </Form.Item>
          </Space>
          <Form.Item label="Remarks" name="remarks">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};
