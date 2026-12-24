import React, { useState } from 'react';
import {
  Card,
  Table,
  Button,
  Input,
  Space,
  Modal,
  Form,
  InputNumber,
  Select,
  Upload,
  Typography,
  Alert,
  Popconfirm,
  message,
  Tag,
} from 'antd';
import {
  PlusOutlined,
  UploadOutlined,
  DownloadOutlined,
  CheckOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile } from '../api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';

export const OrdersPage: React.FC = () => {
  const { selectedFactoryId, user } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [createOpen, setCreateOpen] = useState(false);
  const [extractedPreview, setExtractedPreview] = useState<any[] | null>(null);
  const [form] = Form.useForm();

  const { data: orders = [], isLoading } = useQuery({
    queryKey: ['orders', selectedFactoryId, search, statusFilter],
    queryFn: async () =>
      (
        await api.get('/orders', {
          params: {
            factoryId: selectedFactoryId || undefined,
            search: search || undefined,
            status: statusFilter || undefined,
          },
        })
      ).data,
  });

  const { data: factories = [] } = useQuery({
    queryKey: ['factories-selector'],
    queryFn: async () => (await api.get('/masters/factories')).data,
  });

  const createMutation = useMutation({
    mutationFn: (payload: any) => api.post('/orders', payload),
    onSuccess: () => {
      message.success('Order created');
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      setCreateOpen(false);
      form.resetFields();
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not create order'),
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => api.post(`/orders/${id}/approve`),
    onSuccess: () => {
      message.success('Order approved and ready for production planning');
      queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not approve order'),
  });

  const handleExcelUpload = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await api.post('/orders/upload-excel', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setExtractedPreview(res.data.extractedOrders || []);
      message.success(`Extracted ${res.data.extractedOrders?.length || 0} order(s) — please review before saving.`);
    } catch (err: any) {
      message.error(err.response?.data?.error || 'Excel PO upload failed');
    }
    return false;
  };

  const confirmExtractedOrders = async () => {
    if (!extractedPreview) return;
    for (const o of extractedPreview) {
      await api.post('/orders', { ...o, factoryId: selectedFactoryId || factories[0]?._id, status: 'Draft Review' });
    }
    message.success('Uploaded PO order(s) saved for review');
    setExtractedPreview(null);
    queryClient.invalidateQueries({ queryKey: ['orders'] });
  };

  const canApprove = user?.role === 'Admin' || user?.role === 'PPC Manager';

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Orders & PO Upload</h2>
          <Typography.Text type="secondary">
            Enter orders manually or upload buyer Excel POs. Only approved orders move to planning.
          </Typography.Text>
        </div>
        <Space wrap>
          <Button
            icon={<DownloadOutlined />}
            onClick={() => downloadFile('/orders/template/excel', 'po-upload-template.xlsx')}
          >
            PO Template
          </Button>
          <Upload accept=".xlsx,.xls" showUploadList={false} beforeUpload={handleExcelUpload}>
            <Button icon={<UploadOutlined />}>Upload Excel PO</Button>
          </Upload>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            New Order
          </Button>
        </Space>
      </div>

      <Card className="stat-card">
        <Space style={{ marginBottom: 16 }} wrap>
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Search order, buyer, PO, style..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 280 }}
          />
          <Select
            allowClear
            placeholder="All Statuses"
            value={statusFilter || undefined}
            onChange={(v) => setStatusFilter(v || '')}
            style={{ width: 180 }}
            options={[
              { value: 'Draft Review', label: 'Draft Review' },
              { value: 'Approved', label: 'Approved' },
              { value: 'In Planning', label: 'In Planning' },
              { value: 'In Production', label: 'In Production' },
              { value: 'Completed', label: 'Completed' },
            ]}
          />
        </Space>

        <Table
          loading={isLoading}
          rowKey="_id"
          dataSource={orders}
          pagination={{ pageSize: 10 }}
          scroll={{ x: 960 }}
          columns={[
            { title: 'Order No', dataIndex: 'internalOrderNo', sorter: (a: any, b: any) => a.internalOrderNo.localeCompare(b.internalOrderNo), render: (v: any) => <Typography.Text strong>{v}</Typography.Text> },
            { title: 'Buyer / PO', render: (_: any, r: any) => <div><div>{r.buyerName}</div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.buyerPoNo}</Typography.Text></div> },
            { title: 'Style', render: (_: any, r: any) => <div><div>{r.styleNo}</div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.styleDescription}</Typography.Text></div> },
            { title: 'Qty', dataIndex: 'totalQuantity', sorter: (a: any, b: any) => a.totalQuantity - b.totalQuantity, render: (v: any) => v.toLocaleString() },
            { title: 'Shipment Date', dataIndex: 'shipmentDate', sorter: (a: any, b: any) => a.shipmentDate.localeCompare(b.shipmentDate) },
            {
              title: 'Review Notes',
              dataIndex: 'reviewWarnings',
              render: (w: string[]) =>
                w && w.length > 0 ? (
                  <Tag color="warning">{w.length} check(s)</Tag>
                ) : (
                  <Tag color="success">OK</Tag>
                ),
            },
            { title: 'Status', dataIndex: 'status', render: (s) => <StatusBadge status={s} /> },
            {
              title: 'Action',
              render: (_: any, r: any) =>
                r.status === 'Draft Review' && canApprove ? (
                  <Popconfirm
                    title="Approve this order for production planning?"
                    onConfirm={() => approveMutation.mutate(r._id)}
                    okText="Approve"
                  >
                    <Button type="primary" size="small" icon={<CheckOutlined />}>
                      Approve
                    </Button>
                  </Popconfirm>
                ) : (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {r.approvedBy ? `Approved by ${r.approvedBy}` : '—'}
                  </Typography.Text>
                ),
            },
          ]}
        />
      </Card>

      <Modal
        title="Create New Buyer Order"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => form.submit()}
        okText="Save as Draft Review"
        width={680}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(vals) => {
            createMutation.mutate({
              ...vals,
              colourSizeMatrix: [
                {
                  colour: vals.colour || 'Standard',
                  sizes: { S: Math.round(vals.totalQuantity * 0.2), M: Math.round(vals.totalQuantity * 0.3), L: Math.round(vals.totalQuantity * 0.3), XL: vals.totalQuantity - Math.round(vals.totalQuantity * 0.8) },
                  colourTotal: vals.totalQuantity,
                },
              ],
            });
          }}
        >
          <Space style={{ width: '100%' }} size={16}>
            <Form.Item label="Buyer Name" name="buyerName" rules={[{ required: true }]} style={{ width: 280 }}>
              <Input placeholder="e.g. Nordic Wear" />
            </Form.Item>
            <Form.Item label="Buyer PO No" name="buyerPoNo" rules={[{ required: true }]} style={{ width: 280 }}>
              <Input placeholder="e.g. PO-NW-9012" />
            </Form.Item>
          </Space>
          <Space style={{ width: '100%' }} size={16}>
            <Form.Item label="Style No" name="styleNo" rules={[{ required: true }]} style={{ width: 180 }}>
              <Select
                showSearch
                placeholder="Select style"
                options={[
                  { value: 'ST-POLO-101', label: 'ST-POLO-101 (Polo)' },
                  { value: 'ST-HOOD-204', label: 'ST-HOOD-204 (Hoodie)' },
                  { value: 'ST-SHRT-301', label: 'ST-SHRT-301 (Shirt)' },
                ]}
              />
            </Form.Item>
            <Form.Item label="Style Description" name="styleDescription" rules={[{ required: true }]} style={{ width: 240 }}>
              <Input placeholder="Men Cotton Pique Polo" />
            </Form.Item>
            <Form.Item label="Category" name="productCategory" initialValue="Men" style={{ width: 140 }}>
              <Select options={[{ value: 'Kids' }, { value: 'Women' }, { value: 'Men' }, { value: 'Babies' }, { value: 'Knits' }, { value: 'Woven' }]} />
            </Form.Item>
            <Form.Item label="Complexity" name="complexity" initialValue="Basic" style={{ width: 120 }}>
              <Select options={[{ value: 'Basic' }, { value: 'Medium' }, { value: 'Hard' }]} />
            </Form.Item>
          </Space>
          <Space style={{ width: '100%' }} size={16}>
            <Form.Item label="Factory" name="factoryId" initialValue={factories[0]?._id} style={{ width: 240 }}>
              <Select options={factories.map((f: any) => ({ value: f._id, label: f.name }))} />
            </Form.Item>
            <Form.Item label="Total Quantity (pcs)" name="totalQuantity" rules={[{ required: true }]} style={{ width: 160 }}>
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="Primary Colour" name="colour" initialValue="Navy Blue" style={{ width: 160 }}>
              <Input />
            </Form.Item>
          </Space>
          <Space style={{ width: '100%' }} size={16}>
            <Form.Item label="Order Date" name="orderDate" initialValue={new Date().toISOString().slice(0, 10)} rules={[{ required: true }]}>
              <Input type="date" />
            </Form.Item>
            <Form.Item label="Delivery Date" name="requiredDeliveryDate" rules={[{ required: true }]}>
              <Input type="date" />
            </Form.Item>
            <Form.Item label="Shipment Date" name="shipmentDate" rules={[{ required: true }]}>
              <Input type="date" />
            </Form.Item>
          </Space>
          <Form.Item label="Fabric Details" name="fabricDetails">
            <Input placeholder="100% Cotton Pique 220 GSM" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="Review Extracted Excel PO Orders"
        open={extractedPreview !== null}
        onCancel={() => setExtractedPreview(null)}
        onOk={confirmExtractedOrders}
        okText="Confirm & Save Orders"
        width={820}
      >
        <Alert
          type="info"
          showIcon
          message="Please verify quantities, colours and dates before saving. Saved orders remain in 'Draft Review' until approved."
          style={{ marginBottom: 14 }}
        />
        <Table
          size="small"
          rowKey={(r, i) => `${r.buyerPoNo}-${i}`}
          dataSource={extractedPreview || []}
          pagination={false}
          columns={[
            { title: 'Buyer', dataIndex: 'buyerName' },
            { title: 'PO No', dataIndex: 'buyerPoNo' },
            { title: 'Style', dataIndex: 'styleNo' },
            { title: 'Total Qty', dataIndex: 'totalQuantity' },
            { title: 'Shipment Date', dataIndex: 'shipmentDate' },
            {
              title: 'Warnings',
              dataIndex: 'reviewWarnings',
              render: (w: string[]) => (w?.length ? <Tag color="warning">{w.join('; ')}</Tag> : <Tag color="success">Ready</Tag>),
            },
          ]}
        />
      </Modal>
    </div>
  );
};
