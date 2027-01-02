import React, { useMemo, useState } from 'react';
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
  Row,
  Col,
  Switch,
  Checkbox,
  Drawer,
  Descriptions,
} from 'antd';
import {
  PlusOutlined,
  UploadOutlined,
  DownloadOutlined,
  CheckOutlined,
  SearchOutlined,
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile, TableExportPayload } from '../api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';
import { PageExportButtons } from '../components/PageExportButtons';
import { OvertimeRequestModal } from '../components/OvertimeRequestModal';
import { StyleConfirmModal } from '../components/StyleConfirmModal';

export const OrdersPage: React.FC = () => {
  const { selectedFactoryId, user } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [buyerFilter, setBuyerFilter] = useState<string>('');
  const [seasonFilter, setSeasonFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [complexityFilter, setComplexityFilter] = useState<string>('');
  const [shipFrom, setShipFrom] = useState<string>('');
  const [shipTo, setShipTo] = useState<string>('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<any | null>(null);
  const [viewingOrder, setViewingOrder] = useState<any | null>(null);
  const [extractedPreview, setExtractedPreview] = useState<any[] | null>(null);
  const [colourRows, setColourRows] = useState<Array<{ colour: string; qty: number }>>([
    { colour: 'Navy Blue', qty: 1000 },
  ]);
  const [manualOrderQty, setManualOrderQty] = useState<number>(1000);
  const [hasCustomTna, setHasCustomTna] = useState(false);
  const [customTnaStages, setCustomTnaStages] = useState<
    Array<{ stageName: string; sentDate: string; plannedReceiveDate: string }>
  >([]);
  const [saveTnaAsTemplate, setSaveTnaAsTemplate] = useState(false);
  const [tnaTemplateName, setTnaTemplateName] = useState('');
  const [extModal, setExtModal] = useState<{
    order: any;
    oldDate: string;
    newDate: string;
    delayDays: number;
    pendingOtherPayload: any;
  } | null>(null);
  const [extReason, setExtReason] = useState('Fabric / Mill Delay');
  const [extNotes, setExtNotes] = useState('');
  const [extSuggestedSewStart, setExtSuggestedSewStart] = useState('');
  const [otOrderId, setOtOrderId] = useState<string | null>(null);
  const [confirmOrder, setConfirmOrder] = useState<any | null>(null);
  const [form] = Form.useForm();

  const { data: extData } = useQuery({
    queryKey: ['shipment-extensions-pending-map'],
    queryFn: async () => (await api.get('/extensions', { params: { status: 'Pending' } })).data,
  });
  const pendingExtByOrder = useMemo(() => {
    const map = new Map<string, any>();
    for (const r of extData?.requests || []) {
      map.set(String(r.orderId), r);
    }
    return map;
  }, [extData]);

  const submitExtensionMutation = useMutation({
    mutationFn: async () => {
      if (!extModal) return null;
      // Save any non-date field edits first (keeping original shipmentDate untouched until Admin approves!)
      if (extModal.pendingOtherPayload) {
        await api.put(`/orders/${extModal.order._id}`, {
          ...extModal.pendingOtherPayload,
          shipmentDate: extModal.oldDate,
          requiredDeliveryDate: extModal.order.requiredDeliveryDate || extModal.oldDate,
        }).catch(() => {});
      }
      return (
        await api.post('/extensions', {
          orderId: extModal.order._id,
          requestedShipmentDate: extModal.newDate,
          suggestedSewingStartDate: extSuggestedSewStart || '',
          reason: extReason,
          notes: extNotes,
        })
      ).data;
    },
    onSuccess: () => {
      message.success('Shipment date extension sent to Admin for approval! Original date stays safe.');
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['shipment-extensions'] });
      queryClient.invalidateQueries({ queryKey: ['shipment-extensions-pending-map'] });
      queryClient.invalidateQueries({ queryKey: ['extensions-pending-count'] });
      setExtModal(null);
      setExtNotes('');
      setExtSuggestedSewStart('');
      setCreateOpen(false);
      setEditingOrder(null);
      form.resetFields();
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not submit extension request'),
  });

  const totalColourQty = colourRows.reduce((s, r) => s + (Number(r.qty) || 0), 0);

  const { data: tnaTemplates = [] } = useQuery({
    queryKey: ['tna-templates'],
    queryFn: async () => (await api.get('/uploaded-masters/tna-templates')).data,
  });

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

  const buyerOptions = useMemo(
    () => Array.from(new Set(orders.map((o: any) => o.buyerName).filter(Boolean))).sort().map((v) => ({ value: v, label: v })),
    [orders]
  );
  const seasonOptions = useMemo(
    () => Array.from(new Set(['Spring', 'Summer', 'Fall', 'Winter', ...orders.map((o: any) => o.season).filter(Boolean)])).map((v) => ({ value: v, label: v })),
    [orders]
  );
  const categoryOptions = useMemo(
    () => Array.from(new Set(['Men', 'Women', 'Kids', 'Babies', ...orders.map((o: any) => o.productCategory).filter(Boolean)])).map((v) => ({ value: v, label: v })),
    [orders]
  );

  const filteredOrders = useMemo(() => {
    return orders.filter((o: any) => {
      if (buyerFilter && o.buyerName !== buyerFilter) return false;
      if (seasonFilter && o.season !== seasonFilter) return false;
      if (categoryFilter && o.productCategory !== categoryFilter) return false;
      if (complexityFilter && o.complexity !== complexityFilter) return false;
      if (shipFrom && (!o.shipmentDate || o.shipmentDate < shipFrom)) return false;
      if (shipTo && (!o.shipmentDate || o.shipmentDate > shipTo)) return false;
      return true;
    });
  }, [orders, buyerFilter, seasonFilter, categoryFilter, complexityFilter, shipFrom, shipTo]);

  const hasExtraOrderFilters = Boolean(search || statusFilter || buyerFilter || seasonFilter || categoryFilter || complexityFilter || shipFrom || shipTo);

  const buildOrdersExport = (): TableExportPayload => {
    const parts: string[] = [];
    if (search) parts.push(`Search: ${search}`);
    if (statusFilter) parts.push(`Status: ${statusFilter}`);
    if (buyerFilter) parts.push(`Buyer: ${buyerFilter}`);
    if (seasonFilter) parts.push(`Season: ${seasonFilter}`);
    if (categoryFilter) parts.push(`Category: ${categoryFilter}`);
    if (complexityFilter) parts.push(`Complexity: ${complexityFilter}`);
    if (shipFrom || shipTo) parts.push(`Ship: ${shipFrom || 'Any'} to ${shipTo || 'Any'}`);
    const totalQty = filteredOrders.reduce((s: number, o: any) => s + (Number(o.totalQuantity) || 0), 0);
    return {
      title: 'Orders Report',
      subtitle: 'Smart Production Planning Tool',
      filtersSummary: parts.length > 0 ? parts.join(' · ') : 'All Orders',
      fileName: `orders-report-${new Date().toISOString().slice(0, 10)}`,
      columns: [
        { header: 'Order No', width: 15 },
        { header: 'Buyer', width: 13 },
        { header: 'PO No', width: 15 },
        { header: 'Style No', width: 13 },
        { header: 'Description', width: 22 },
        { header: 'Category', width: 10, align: 'center' },
        { header: 'Complexity', width: 10, align: 'center' },
        { header: 'Season', width: 9, align: 'center' },
        { header: 'Colours', width: 18 },
        { header: 'Qty (pcs)', width: 11, align: 'right' },
        { header: 'Order Date', width: 12, align: 'center' },
        { header: 'Ship Date', width: 12, align: 'center' },
        { header: 'Status', width: 13, align: 'center' },
      ],
      rows: filteredOrders.map((o: any) => [
        o.internalOrderNo,
        o.buyerName,
        o.buyerPoNo,
        o.styleNo,
        o.styleDescription || '',
        o.productCategory || '',
        o.complexity || '',
        o.season || '',
        (o.colourSizeMatrix || []).map((c: any) => `${c.colour}: ${c.colourTotal}`).join(', '),
        Number(o.totalQuantity) || 0,
        o.orderDate || '',
        o.shipmentDate || '',
        o.status || '',
      ]),
      totalsRow: ['TOTAL', `${filteredOrders.length} orders`, '', '', '', '', '', '', '', totalQty, '', '', ''],
    };
  };

  const createMutation = useMutation({
    mutationFn: (payload: any) =>
      editingOrder?._id
        ? api.put(`/orders/${editingOrder._id}`, payload)
        : api.post('/orders', payload),
    onSuccess: () => {
      message.success(editingOrder ? 'Order details updated' : 'Order created');
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
      queryClient.invalidateQueries({ queryKey: ['production-board'] });
      queryClient.invalidateQueries({ queryKey: ['excel-ledger'] });
      setCreateOpen(false);
      setEditingOrder(null);
      form.resetFields();
      setColourRows([{ colour: 'Navy Blue', qty: 1000 }]);
      setManualOrderQty(1000);
      setHasCustomTna(false);
      setCustomTnaStages([]);
      setSaveTnaAsTemplate(false);
      setTnaTemplateName('');
      queryClient.invalidateQueries({ queryKey: ['tna-templates'] });
      queryClient.invalidateQueries({ queryKey: ['tna-tracker'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save order'),
  });

  const openEditOrder = (order: any) => {
    setEditingOrder(order);
    form.setFieldsValue({
      buyerName: order.buyerName,
      buyerPoNo: order.buyerPoNo,
      styleNo: order.styleNo,
      styleDescription: order.styleDescription,
      productCategory: order.productCategory || 'Men',
      complexity: order.complexity || 'Basic',
      season: order.season || 'Spring',
      factoryId: order.factoryId?._id || order.factoryId || factories[0]?._id,
      fabricDetails: order.fabricDetails || '',
      orderDate: order.orderDate,
      requiredDeliveryDate: order.requiredDeliveryDate,
      shipmentDate: order.shipmentDate,
    });
    const matrix = Array.isArray(order.colourSizeMatrix) && order.colourSizeMatrix.length > 0
      ? order.colourSizeMatrix.map((c: any) => ({
          colour: c.colour || 'Standard',
          qty: Number(c.colourTotal) || 0,
        }))
      : [{ colour: 'Standard', qty: Number(order.totalQuantity) || 0 }];
    setColourRows(matrix);
    setManualOrderQty(Number(order.totalQuantity) || 0);
    setHasCustomTna(false);
    setCreateOpen(true);
  };

  const approveMutation = useMutation({
    mutationFn: (id: string) => api.post(`/orders/${id}/approve`),
    onSuccess: () => {
      message.success('Order approved and ready for production planning');
      queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not approve order'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/orders/${id}`),
    onSuccess: (res: any) => {
      message.success(`Deleted order ${res?.data?.internalOrderNo || ''} and its linked planning data.`);
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
      queryClient.invalidateQueries({ queryKey: ['production-board'] });
      queryClient.invalidateQueries({ queryKey: ['cutting-board'] });
      queryClient.invalidateQueries({ queryKey: ['excel-ledger'] });
      queryClient.invalidateQueries({ queryKey: ['tna-tracker'] });
      queryClient.invalidateQueries({ queryKey: ['plans'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setViewingOrder(null);
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not delete order'),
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
      await api.post('/orders', { ...o, factoryId: selectedFactoryId || factories[0]?._id, status: 'In Planning' });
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
            Enter orders manually or upload buyer Excel POs. All orders move directly to planning.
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
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setEditingOrder(null);
              form.resetFields();
              setColourRows([{ colour: 'Navy Blue', qty: 1000 }]);
              setManualOrderQty(1000);
              setHasCustomTna(false);
              setCustomTnaStages([]);
              setCreateOpen(true);
            }}
          >
            New Order
          </Button>
        </Space>
      </div>

      <Card className="stat-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <Space wrap size={8}>
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="Search order, buyer, PO, style..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ width: 220 }}
            />
            <Select
              allowClear
              placeholder="All Statuses"
              value={statusFilter || undefined}
              onChange={(v) => setStatusFilter(v || '')}
              style={{ width: 145 }}
              options={[
                { value: 'Draft Review', label: 'Draft Review' },
                { value: 'Approved', label: 'Approved' },
                { value: 'In Planning', label: 'In Planning' },
                { value: 'In Production', label: 'In Production' },
                { value: 'Completed', label: 'Completed' },
              ]}
            />
            <Select
              allowClear
              placeholder="Buyer"
              value={buyerFilter || undefined}
              onChange={(v) => setBuyerFilter(v || '')}
              style={{ width: 130 }}
              options={buyerOptions}
            />
            <Select
              allowClear
              placeholder="Season"
              value={seasonFilter || undefined}
              onChange={(v) => setSeasonFilter(v || '')}
              style={{ width: 115 }}
              options={seasonOptions}
            />
            <Select
              allowClear
              placeholder="Category"
              value={categoryFilter || undefined}
              onChange={(v) => setCategoryFilter(v || '')}
              style={{ width: 115 }}
              options={categoryOptions}
            />
            <Select
              allowClear
              placeholder="Complexity"
              value={complexityFilter || undefined}
              onChange={(v) => setComplexityFilter(v || '')}
              style={{ width: 120 }}
              options={[
                { value: 'Basic', label: 'Basic' },
                { value: 'Medium', label: 'Medium' },
                { value: 'Hard', label: 'Hard' },
              ]}
            />
            <Input
              type="date"
              value={shipFrom}
              onChange={(e) => setShipFrom(e.target.value)}
              title="Shipment Date From"
              style={{ width: 138 }}
            />
            <Input
              type="date"
              value={shipTo}
              onChange={(e) => setShipTo(e.target.value)}
              title="Shipment Date To"
              style={{ width: 138 }}
            />
            {hasExtraOrderFilters && (
              <Button
                size="small"
                type="link"
                onClick={() => {
                  setSearch('');
                  setStatusFilter('');
                  setBuyerFilter('');
                  setSeasonFilter('');
                  setCategoryFilter('');
                  setComplexityFilter('');
                  setShipFrom('');
                  setShipTo('');
                }}
              >
                Clear
              </Button>
            )}
          </Space>

          <Space size={8} wrap>
            <Tag style={{ margin: 0, background: '#E6F2F5', borderColor: '#B5D2D9', color: '#0F4C5C' }}>
              {filteredOrders.length} orders
            </Tag>
            <PageExportButtons buildPayload={buildOrdersExport} disabled={isLoading} />
          </Space>
        </div>

        <Table
          loading={isLoading}
          rowKey="_id"
          dataSource={filteredOrders}
          pagination={{ pageSize: 10 }}
          scroll={{ x: 1020 }}
          onRow={(record: any) => ({
            onClick: () => setViewingOrder(record),
            style: { cursor: 'pointer' },
          })}
          columns={[
            { title: 'Order No', dataIndex: 'internalOrderNo', sorter: (a: any, b: any) => a.internalOrderNo.localeCompare(b.internalOrderNo), render: (v: any) => <Typography.Text strong>{v}</Typography.Text> },
            { title: 'Buyer / PO', render: (_: any, r: any) => <div><div>{r.buyerName}</div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.buyerPoNo}</Typography.Text></div> },
            { title: 'Style', render: (_: any, r: any) => <div><div>{r.styleNo}</div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.styleDescription}</Typography.Text></div> },
            { title: 'Season', dataIndex: 'season', width: 105, render: (v: string) => (v ? <Tag color="purple">{v}</Tag> : '—') },
            {
              title: 'Colours',
              width: 140,
              render: (_: any, r: any) => {
                const list = r.colourSizeMatrix || [];
                if (list.length <= 1) return list[0]?.colour || '—';
                return <Tag color="cyan">{list.length} colours</Tag>;
              },
            },
            { title: 'Qty', dataIndex: 'totalQuantity', sorter: (a: any, b: any) => a.totalQuantity - b.totalQuantity, render: (v: any) => v.toLocaleString() },
            {
              title: 'Shipment Date',
              dataIndex: 'shipmentDate',
              sorter: (a: any, b: any) => a.shipmentDate.localeCompare(b.shipmentDate),
              render: (v: string, r: any) => {
                const pend = pendingExtByOrder.get(String(r._id));
                return (
                  <Space size={6} wrap>
                    <span>{v}</span>
                    {pend && (
                      <Tag color="warning" style={{ margin: 0 }} title={`Requested: ${pend.requestedShipmentDate} (${pend.reason})`}>
                        Ext +{pend.delayDays}d
                      </Tag>
                    )}
                  </Space>
                );
              },
            },
            {
              title: 'Review Notes',
              dataIndex: 'reviewWarnings',
              render: (w: string[], r: any) => {
                const sc = r.styleConfirmation;
                if (sc?.confirmed) {
                  return sc.canMeetLeadTime ? (
                    <Tag color="success" style={{ margin: 0 }} title={`Lead time ${sc.totalRequiredDays}d OK`}>
                      LT {sc.totalRequiredDays}d OK
                    </Tag>
                  ) : (
                    <Tag color="error" style={{ margin: 0 }} title={`Escalated to ${sc.escalationLevel}`}>
                      LT -{sc.shortfallDays}d ({sc.escalationLevel})
                    </Tag>
                  );
                }
                return w && w.length > 0 ? (
                  <Tag color="warning">{w.length} check(s)</Tag>
                ) : (
                  <Tag color="default">Unconfirmed</Tag>
                );
              },
            },
            { title: 'Status', dataIndex: 'status', render: (s) => <StatusBadge status={s} /> },
            {
              title: 'Action',
              width: 370,
              render: (_: any, r: any) => (
                <Space size={6} wrap onClick={(e) => e.stopPropagation()}>
                  <Button size="small" icon={<EyeOutlined />} onClick={() => setViewingOrder(r)}>
                    Details
                  </Button>
                  <Button size="small" icon={<EditOutlined />} onClick={() => openEditOrder(r)}>
                    Edit
                  </Button>
                  <Button size="small" onClick={() => setOtOrderId(String(r._id))}>
                    OT / Ops
                  </Button>
                  <Button
                    size="small"
                    type={r.styleConfirmation?.confirmed ? 'default' : 'primary'}
                    ghost={!r.styleConfirmation?.confirmed}
                    onClick={() => setConfirmOrder(r)}
                  >
                    {r.styleConfirmation?.confirmed ? 'LT Info' : 'Confirm LT'}
                  </Button>
                  <Popconfirm
                    title={`Delete order ${r.internalOrderNo}?`}
                    description="This also deletes its linked planning profile & draft plan."
                    onConfirm={() => deleteMutation.mutate(r._id)}
                    okText="Delete"
                    okButtonProps={{ danger: true }}
                  >
                    <Button size="small" danger icon={<DeleteOutlined />} loading={deleteMutation.isPending}>
                      Delete
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      {/* Full Order Details Drawer */}
      <Drawer
        title={viewingOrder ? `Order Details — ${viewingOrder.internalOrderNo}` : 'Order Details'}
        open={Boolean(viewingOrder)}
        onClose={() => setViewingOrder(null)}
        width={640}
        extra={
          viewingOrder && (
            <Space>
              <Button
                type="primary"
                icon={<EditOutlined />}
                onClick={() => {
                  const o = viewingOrder;
                  setViewingOrder(null);
                  openEditOrder(o);
                }}
              >
                Edit Order
              </Button>
              <Popconfirm
                title={`Delete order ${viewingOrder.internalOrderNo}?`}
                description="This also deletes its linked planning profile & draft plan."
                onConfirm={() => deleteMutation.mutate(viewingOrder._id)}
                okText="Delete"
                okButtonProps={{ danger: true }}
              >
                <Button danger icon={<DeleteOutlined />} loading={deleteMutation.isPending}>
                  Delete
                </Button>
              </Popconfirm>
            </Space>
          )
        }
      >
        {viewingOrder && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="Order No"><strong>{viewingOrder.internalOrderNo}</strong></Descriptions.Item>
              <Descriptions.Item label="Status"><StatusBadge status={viewingOrder.status} /></Descriptions.Item>
              <Descriptions.Item label="Buyer Name">{viewingOrder.buyerName}</Descriptions.Item>
              <Descriptions.Item label="Buyer PO No">{viewingOrder.buyerPoNo}</Descriptions.Item>
              <Descriptions.Item label="Style No"><strong>{viewingOrder.styleNo}</strong></Descriptions.Item>
              <Descriptions.Item label="Style Description">{viewingOrder.styleDescription}</Descriptions.Item>
              <Descriptions.Item label="Category"><Tag color="blue">{viewingOrder.productCategory || '—'}</Tag></Descriptions.Item>
              <Descriptions.Item label="Complexity">
                {viewingOrder.complexity ? (
                  <Tag color={viewingOrder.complexity === 'Hard' ? 'red' : viewingOrder.complexity === 'Medium' ? 'orange' : 'green'}>
                    {viewingOrder.complexity}
                  </Tag>
                ) : '—'}
              </Descriptions.Item>
              <Descriptions.Item label="Season">
                {viewingOrder.season ? <Tag color="purple">{viewingOrder.season}</Tag> : '—'}
              </Descriptions.Item>
              <Descriptions.Item label="Factory">{viewingOrder.factoryId?.name || '—'}</Descriptions.Item>
              <Descriptions.Item label="Order Quantity">
                <strong style={{ color: '#1D4ED8', fontSize: 14 }}>
                  {Number(viewingOrder.totalQuantity || 0).toLocaleString()} pcs
                </strong>
              </Descriptions.Item>
              <Descriptions.Item label="Fabric Details">{viewingOrder.fabricDetails || '—'}</Descriptions.Item>
              <Descriptions.Item label="Order Date">{viewingOrder.orderDate || '—'}</Descriptions.Item>
              <Descriptions.Item label="Delivery Date">{viewingOrder.requiredDeliveryDate || '—'}</Descriptions.Item>
              <Descriptions.Item label="Shipment Date" span={2}>
                <strong>{viewingOrder.shipmentDate || '—'}</strong>
              </Descriptions.Item>
            </Descriptions>

            <Card
              size="small"
              title={
                <Space>
                  <span>Colour-wise Order Quantity</span>
                  <Tag color="blue">Total: {Number(viewingOrder.totalQuantity || 0).toLocaleString()} pcs</Tag>
                </Space>
              }
            >
              <Table
                size="small"
                pagination={false}
                rowKey={(_, i) => String(i)}
                dataSource={viewingOrder.colourSizeMatrix || []}
                columns={[
                  { title: '#', width: 42, render: (_: any, __: any, i: number) => i + 1 },
                  { title: 'Colour', dataIndex: 'colour', render: (v: string) => <strong>{v}</strong> },
                  {
                    title: 'Order Qty (pcs)',
                    dataIndex: 'colourTotal',
                    render: (v: number) => Number(v || 0).toLocaleString(),
                  },
                  {
                    title: 'Share',
                    width: 85,
                    render: (_: any, r: any) =>
                      viewingOrder.totalQuantity > 0
                        ? `${Math.round(((Number(r.colourTotal) || 0) / viewingOrder.totalQuantity) * 100)}%`
                        : '0%',
                  },
                ]}
              />
            </Card>
          </Space>
        )}
      </Drawer>

      <Modal
        title={editingOrder ? `Edit Order Details — ${editingOrder.internalOrderNo}` : 'Create New Buyer Order'}
        open={createOpen}
        onCancel={() => {
          setCreateOpen(false);
          setEditingOrder(null);
        }}
        onOk={() => form.submit()}
        okText={editingOrder ? 'Save Changes' : 'Save Order'}
        confirmLoading={createMutation.isPending}
        width={780}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(vals) => {
            const validColours = colourRows.filter((c) => c.colour.trim() && Number(c.qty) > 0);
            if (validColours.length === 0) {
              message.error('Please add at least one colour with quantity > 0.');
              return;
            }
            const computedTotal = validColours.reduce((s, c) => s + Number(c.qty), 0);
            const targetQty = Number(manualOrderQty) || 0;
            if (targetQty <= 0) {
              message.error('Please enter Order Quantity (> 0).');
              return;
            }
            if (computedTotal !== targetQty) {
              const diff = targetQty - computedTotal;
              message.error(
                diff > 0
                  ? `Colour-wise total (${computedTotal.toLocaleString()}) is less than Order Quantity (${targetQty.toLocaleString()}). Add ${diff.toLocaleString()} pcs more.`
                  : `Colour-wise total (${computedTotal.toLocaleString()}) exceeds Order Quantity (${targetQty.toLocaleString()}) by ${Math.abs(diff).toLocaleString()} pcs.`
              );
              return;
            }
            const payload = {
              ...vals,
              totalQuantity: targetQty,
              hasCustomTna,
              customTnaStages: hasCustomTna ? customTnaStages : [],
              saveTnaAsTemplate: hasCustomTna && saveTnaAsTemplate,
              tnaTemplateName: hasCustomTna && saveTnaAsTemplate ? tnaTemplateName : '',
              colourSizeMatrix: validColours.map((c) => {
                const q = Number(c.qty);
                return {
                  colour: c.colour.trim(),
                  sizes: {
                    S: Math.round(q * 0.2),
                    M: Math.round(q * 0.3),
                    L: Math.round(q * 0.3),
                    XL: Math.max(0, q - Math.round(q * 0.8)),
                  },
                  colourTotal: q,
                };
              }),
            };

            // Intercept ANY delayed Shipment Date change and route through Admin Approval!
            if (
              editingOrder?._id &&
              vals.shipmentDate &&
              editingOrder.shipmentDate &&
              String(vals.shipmentDate) > String(editingOrder.shipmentDate)
            ) {
              const oldMs = new Date(`${editingOrder.shipmentDate}T00:00:00Z`).getTime();
              const newMs = new Date(`${vals.shipmentDate}T00:00:00Z`).getTime();
              const delayDays = Math.max(1, Math.round((newMs - oldMs) / 86400000));
              setExtReason('Fabric / Mill Delay');
              setExtNotes('');
              setExtSuggestedSewStart('');
              setExtModal({
                order: editingOrder,
                oldDate: editingOrder.shipmentDate,
                newDate: vals.shipmentDate,
                delayDays,
                pendingOtherPayload: payload,
              });
              return;
            }

            createMutation.mutate(payload);
          }}
        >
          <Row gutter={[14, 0]}>
            <Col xs={24} sm={12}>
              <Form.Item label="Buyer Name" name="buyerName" rules={[{ required: true, message: 'Enter buyer name' }]}>
                <Input placeholder="e.g. Nordic Wear" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item label="Buyer PO No" name="buyerPoNo" rules={[{ required: true, message: 'Enter PO number' }]}>
                <Input placeholder="e.g. PO-NW-9012" />
              </Form.Item>
            </Col>

            <Col xs={24} sm={8}>
              <Form.Item label="Style No" name="styleNo" rules={[{ required: true, message: 'Enter style number' }]}>
                <Input placeholder="e.g. 11105291 or ST-POLO-101" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={16}>
              <Form.Item label="Style Description" name="styleDescription" rules={[{ required: true, message: 'Enter description' }]}>
                <Input placeholder="Men Cotton Pique Polo" />
              </Form.Item>
            </Col>

            <Col xs={12} sm={8}>
              <Form.Item label="Category" name="productCategory" initialValue="Men" rules={[{ required: true }]}>
                <Select options={[{ value: 'Kids' }, { value: 'Women' }, { value: 'Men' }, { value: 'Babies' }]} />
              </Form.Item>
            </Col>
            <Col xs={12} sm={8}>
              <Form.Item label="Complexity" name="complexity" initialValue="Basic" rules={[{ required: true }]}>
                <Select options={[{ value: 'Basic' }, { value: 'Medium' }, { value: 'Hard' }]} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={8}>
              <Form.Item label="Season" name="season" initialValue="Spring" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'Spring', label: 'Spring' },
                    { value: 'Summer', label: 'Summer' },
                    { value: 'Fall', label: 'Fall' },
                    { value: 'Winter', label: 'Winter' },
                    { value: 'Holiday', label: 'Holiday' },
                    { value: 'Back to School', label: 'Back to School' },
                    { value: 'Year-Round', label: 'Year-Round' },
                  ]}
                />
              </Form.Item>
            </Col>

            <Col xs={24} sm={8}>
              <Form.Item label="Factory" name="factoryId" initialValue={factories[0]?._id}>
                <Select options={factories.map((f: any) => ({ value: f._id, label: f.name }))} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={6}>
              <Form.Item label="Order Quantity" required tooltip="Enter total order quantity manually; colour-wise quantities must equal this total">
                <InputNumber
                  min={1}
                  value={manualOrderQty}
                  onChange={(v) => setManualOrderQty(Number(v) || 0)}
                  style={{ width: '100%', fontWeight: 700 }}
                  addonAfter="pcs"
                  placeholder="e.g. 5000"
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={10}>
              <Form.Item label="Fabric Details" name="fabricDetails">
                <Input placeholder="100% Cotton Pique 220 GSM" />
              </Form.Item>
            </Col>

            {/* Multi-Colour Quantity Breakdown */}
            <Col span={24}>
              <Card
                size="small"
                title={
                  <Space wrap>
                    <span>Colour-wise Order Quantity</span>
                    <Tag
                      color={
                        totalColourQty === manualOrderQty && manualOrderQty > 0
                          ? 'success'
                          : totalColourQty > manualOrderQty
                          ? 'error'
                          : 'warning'
                      }
                    >
                      {totalColourQty.toLocaleString()} / {manualOrderQty.toLocaleString()} pcs
                      {totalColourQty === manualOrderQty && manualOrderQty > 0
                        ? ' ✓ Matched'
                        : totalColourQty > manualOrderQty
                        ? ` (Exceeds by ${(totalColourQty - manualOrderQty).toLocaleString()})`
                        : ` (Remaining: ${(manualOrderQty - totalColourQty).toLocaleString()})`}
                    </Tag>
                  </Space>
                }
                extra={
                  <Button
                    size="small"
                    icon={<PlusOutlined />}
                    onClick={() => setColourRows([...colourRows, { colour: '', qty: 0 }])}
                  >
                    Add Colour
                  </Button>
                }
                style={{ marginBottom: 16, background: '#F8FAFC', borderColor: '#E2E8F0' }}
              >
                <Table
                  size="small"
                  pagination={false}
                  rowKey={(_, i) => String(i)}
                  dataSource={colourRows}
                  columns={[
                    { title: '#', width: 42, render: (_: any, __: any, i: number) => i + 1 },
                    {
                      title: 'Colour Name',
                      render: (_: any, r: any, idx: number) => (
                        <Input
                          size="small"
                          placeholder="e.g. Navy Blue, White, Olive"
                          value={r.colour}
                          onChange={(e) => {
                            const next = [...colourRows];
                            next[idx] = { ...next[idx], colour: e.target.value };
                            setColourRows(next);
                          }}
                        />
                      ),
                    },
                    {
                      title: 'Order Qty (pcs)',
                      width: 150,
                      render: (_: any, r: any, idx: number) => (
                        <InputNumber
                          size="small"
                          min={0}
                          style={{ width: '100%' }}
                          value={r.qty}
                          onChange={(v) => {
                            const next = [...colourRows];
                            next[idx] = { ...next[idx], qty: Number(v) || 0 };
                            setColourRows(next);
                          }}
                        />
                      ),
                    },
                    {
                      title: 'Share',
                      width: 80,
                      render: (_: any, r: any) =>
                        totalColourQty > 0 ? `${Math.round(((Number(r.qty) || 0) / totalColourQty) * 100)}%` : '0%',
                    },
                    {
                      title: '',
                      width: 44,
                      render: (_: any, __: any, idx: number) => (
                        <Button
                          size="small"
                          danger
                          type="text"
                          icon={<DeleteOutlined />}
                          disabled={colourRows.length <= 1}
                          onClick={() => setColourRows(colourRows.filter((_, i) => i !== idx))}
                        />
                      ),
                    },
                  ]}
                />
              </Card>
            </Col>

            <Col xs={24} sm={8}>
              <Form.Item label="Order Date" name="orderDate" initialValue={new Date().toISOString().slice(0, 10)} rules={[{ required: true }]}>
                <Input type="date" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={8}>
              <Form.Item label="Delivery Date" name="requiredDeliveryDate" rules={[{ required: true, message: 'Select delivery date' }]}>
                <Input type="date" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={8}>
              <Form.Item label="Shipment Date" name="shipmentDate" rules={[{ required: true, message: 'Select shipment date' }]}>
                <Input type="date" />
              </Form.Item>
            </Col>

            {/* Optional Custom T&A / VAP / Embroidery Stages */}
            <Col span={24}>
              <Card
                size="small"
                style={{ background: '#F8FAFC', borderColor: '#E2E8F0', marginTop: 4 }}
                title={
                  <Space>
                    <Switch size="small" checked={hasCustomTna} onChange={setHasCustomTna} />
                    <span>
                      {hasCustomTna
                        ? 'Custom T&A Stages (VAP / Embroidery / Wash)'
                        : 'Direct to Cutting (Toggle ON for VAP / Embroidery)'}
                    </span>
                  </Space>
                }
              >
                {hasCustomTna && (
                  <Space direction="vertical" size={10} style={{ width: '100%' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                      <Select
                        allowClear
                        size="small"
                        placeholder="Load saved T&A template..."
                        style={{ width: 240 }}
                        options={tnaTemplates.map((t: any) => ({
                          value: t._id,
                          label: `${t.templateName} (${(t.stages || []).length} stages)`,
                        }))}
                        onChange={(tplId) => {
                          const tpl = tnaTemplates.find((t: any) => t._id === tplId);
                          if (!tpl) return;
                          const base = new Date().toISOString().slice(0, 10);
                          setCustomTnaStages(
                            (tpl.stages || []).map((st: any) => ({
                              stageName: st.stageName,
                              sentDate: base,
                              plannedReceiveDate: base,
                            }))
                          );
                        }}
                      />
                      <Button
                        size="small"
                        icon={<PlusOutlined />}
                        onClick={() => {
                          const today = new Date().toISOString().slice(0, 10);
                          setCustomTnaStages([
                            ...customTnaStages,
                            { stageName: 'VAP / Print', sentDate: today, plannedReceiveDate: today },
                          ]);
                        }}
                      >
                        Add Stage
                      </Button>
                    </div>

                    {customTnaStages.length > 0 && (
                      <Table
                        size="small"
                        pagination={false}
                        rowKey={(_, i) => String(i)}
                        dataSource={customTnaStages}
                        columns={[
                          { title: '#', width: 38, render: (_: any, __: any, i: number) => i + 1 },
                          {
                            title: 'Stage Name',
                            render: (_: any, r: any, idx: number) => (
                              <Input
                                size="small"
                                placeholder="e.g. VAP, Embroidery, Wash"
                                value={r.stageName}
                                onChange={(e) => {
                                  const n = [...customTnaStages];
                                  n[idx] = { ...n[idx], stageName: e.target.value };
                                  setCustomTnaStages(n);
                                }}
                              />
                            ),
                          },
                          {
                            title: 'Sent Date',
                            width: 145,
                            render: (_: any, r: any, idx: number) => (
                              <Input
                                size="small"
                                type="date"
                                value={r.sentDate}
                                onChange={(e) => {
                                  const n = [...customTnaStages];
                                  n[idx] = { ...n[idx], sentDate: e.target.value };
                                  setCustomTnaStages(n);
                                }}
                              />
                            ),
                          },
                          {
                            title: 'Planned Receive',
                            width: 145,
                            render: (_: any, r: any, idx: number) => (
                              <Input
                                size="small"
                                type="date"
                                value={r.plannedReceiveDate}
                                onChange={(e) => {
                                  const n = [...customTnaStages];
                                  n[idx] = { ...n[idx], plannedReceiveDate: e.target.value };
                                  setCustomTnaStages(n);
                                }}
                              />
                            ),
                          },
                          {
                            title: '',
                            width: 40,
                            render: (_: any, __: any, idx: number) => (
                              <Button
                                size="small"
                                danger
                                type="text"
                                icon={<DeleteOutlined />}
                                onClick={() => setCustomTnaStages(customTnaStages.filter((_, i) => i !== idx))}
                              />
                            ),
                          },
                        ]}
                      />
                    )}

                    <Space wrap>
                      <Checkbox checked={saveTnaAsTemplate} onChange={(e) => setSaveTnaAsTemplate(e.target.checked)}>
                        Save as reusable template in T&amp;A Stages Master
                      </Checkbox>
                      {saveTnaAsTemplate && (
                        <Input
                          size="small"
                          style={{ width: 220 }}
                          placeholder="Template name (e.g. VAP + Emb)"
                          value={tnaTemplateName}
                          onChange={(e) => setTnaTemplateName(e.target.value)}
                        />
                      )}
                    </Space>
                  </Space>
                )}
              </Card>
            </Col>
          </Row>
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
          message="Please verify quantities, colours and dates before saving."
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
      {/* Request Shipment Date Extension Modal (Admin Approval Required) */}
      <Modal
        centered
        open={Boolean(extModal)}
        onCancel={() => setExtModal(null)}
        width={540}
        title={extModal ? `Request Shipment Date Extension — ${extModal.order.internalOrderNo}` : ''}
        okText="Send to Admin for Approval"
        confirmLoading={submitExtensionMutation.isPending}
        onOk={() => submitExtensionMutation.mutate()}
      >
        {extModal && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
              {[
                { label: 'Order / Style', value: `${extModal.order.internalOrderNo} · ${extModal.order.styleNo}` },
                { label: 'Current Ship Date', value: extModal.oldDate },
                { label: 'Requested Date', value: `${extModal.newDate} (+${extModal.delayDays}d)` },
              ].map((t) => (
                <div
                  key={t.label}
                  style={{
                    background: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: 10,
                    padding: '8px 10px',
                  }}
                >
                  <div style={{ fontSize: 10.5, fontWeight: 600, color: '#64748B', textTransform: 'uppercase' }}>
                    {t.label}
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#0F172A', marginTop: 2 }}>{t.value}</div>
                </div>
              ))}
            </div>
            <Alert
              type="warning"
              showIcon
              message="Management Approval Required"
              description="The original Shipment Date stays safe until Admin approves. Once approved, Sewing Plan, Cutting Plan (20d VAP / 5d Direct), Gantt, Quick View & Planner Studio replan automatically."
            />
            <Row gutter={[12, 12]}>
              <Col xs={24} sm={12}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>Reason for Delay</div>
                <Select
                  style={{ width: '100%' }}
                  value={extReason}
                  onChange={setExtReason}
                  options={[
                    'Fabric / Mill Delay',
                    'VAP / Embroidery Delay',
                    'Buyer Request / Revision',
                    'Line Capacity / Breakdown',
                    'Trim / Accessory Shortage',
                    'Other',
                  ].map((v) => ({ value: v, label: v }))}
                />
              </Col>
              <Col xs={24} sm={12}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                  Suggested New Sewing Start (Optional)
                </div>
                <Input
                  type="date"
                  value={extSuggestedSewStart}
                  onChange={(e) => setExtSuggestedSewStart(e.target.value)}
                />
              </Col>
            </Row>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>Additional Notes</div>
              <Input.TextArea
                rows={2}
                placeholder="Explain briefly why the shipment date needs extension..."
                value={extNotes}
                onChange={(e) => setExtNotes(e.target.value)}
              />
            </div>
          </Space>
        )}
      </Modal>
      <OvertimeRequestModal
        open={Boolean(otOrderId)}
        onClose={() => setOtOrderId(null)}
        defaultOrderId={otOrderId || undefined}
        orders={orders}
      />
      <StyleConfirmModal
        open={Boolean(confirmOrder)}
        order={confirmOrder}
        onClose={() => setConfirmOrder(null)}
      />
    </div>
  );
};
