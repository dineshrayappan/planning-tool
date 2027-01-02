import React, { useMemo, useState } from 'react';
import {
  Card,
  Row,
  Col,
  Table,
  Tag,
  Button,
  Segmented,
  Modal,
  Input,
  Empty,
  Spin,
  Space,
  Alert,
  Tabs,
  message,
} from 'antd';
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  ClockCircleOutlined,
  FileDoneOutlined,
  SearchOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { OvertimeRequestModal } from '../components/OvertimeRequestModal';

export const ApprovalsPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'Admin';
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<'extensions' | 'overtime'>('extensions');
  const [statusFilter, setStatusFilter] = useState<'Pending' | 'Approved' | 'Rejected' | 'All'>('Pending');
  const [otStatusFilter, setOtStatusFilter] = useState<'Pending' | 'Approved' | 'Rejected' | 'All'>('Pending');
  const [search, setSearch] = useState('');
  const [reviewModal, setReviewModal] = useState<{ item: any; action: 'approve' | 'reject' } | null>(null);
  const [otReviewModal, setOtReviewModal] = useState<{ item: any; action: 'approve' | 'reject' } | null>(null);
  const [otModalOpen, setOtModalOpen] = useState(false);
  const [reviewNote, setReviewNote] = useState('');

  const { data: ordersList = [] } = useQuery({
    queryKey: ['orders'],
    queryFn: async () => (await api.get('/orders')).data,
  });

  const { data: otData } = useQuery({
    queryKey: ['overtime-requests', otStatusFilter],
    queryFn: async () =>
      (
        await api.get('/overtime', {
          params: otStatusFilter === 'All' ? {} : { status: otStatusFilter },
        })
      ).data,
  });
  const otRequests: any[] = otData?.requests || [];
  const otCounts = otData?.counts || { pending: 0, approved: 0, rejected: 0, total: 0 };

  const otReviewMutation = useMutation({
    mutationFn: async () => {
      if (!otReviewModal) return null;
      const ep =
        otReviewModal.action === 'approve'
          ? `/overtime/${otReviewModal.item._id}/approve`
          : `/overtime/${otReviewModal.item._id}/reject`;
      return (await api.post(ep, { reviewNote })).data;
    },
    onSuccess: (res: any) => {
      message.success(
        otReviewModal?.action === 'approve'
          ? `Approved & applied! ${res?.appliedSummary || ''}`
          : 'OT / Operator request rejected.'
      );
      setOtReviewModal(null);
      setReviewNote('');
      queryClient.invalidateQueries({ queryKey: ['overtime-requests'] });
      queryClient.invalidateQueries({ queryKey: ['overtime-pending-count'] });
      queryClient.invalidateQueries({ queryKey: ['extensions-pending-count'] });
      queryClient.invalidateQueries({ queryKey: ['production-board'] });
      queryClient.invalidateQueries({ queryKey: ['plans'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not process OT request'),
  });

  const { data, isLoading } = useQuery({
    queryKey: ['shipment-extensions', statusFilter],
    queryFn: async () =>
      (
        await api.get('/extensions', {
          params: statusFilter === 'All' ? {} : { status: statusFilter },
        })
      ).data,
  });

  const requests: any[] = data?.requests || [];
  const counts = data?.counts || { pending: 0, approved: 0, rejected: 0, total: 0 };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return requests;
    return requests.filter((r) =>
      `${r.internalOrderNo} ${r.styleNo} ${r.buyerName} ${r.reason} ${r.requestedBy}`.toLowerCase().includes(q)
    );
  }, [requests, search]);

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['shipment-extensions'] });
    queryClient.invalidateQueries({ queryKey: ['extensions-pending-count'] });
    queryClient.invalidateQueries({ queryKey: ['orders'] });
    queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
    queryClient.invalidateQueries({ queryKey: ['production-board'] });
    queryClient.invalidateQueries({ queryKey: ['cutting-board'] });
    queryClient.invalidateQueries({ queryKey: ['plans'] });
    queryClient.invalidateQueries({ queryKey: ['tna-tracker'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const reviewMutation = useMutation({
    mutationFn: async () => {
      if (!reviewModal) return null;
      const endpoint =
        reviewModal.action === 'approve'
          ? `/extensions/${reviewModal.item._id}/approve`
          : `/extensions/${reviewModal.item._id}/reject`;
      return (await api.post(endpoint, { reviewNote })).data;
    },
    onSuccess: (res: any) => {
      if (reviewModal?.action === 'approve') {
        message.success(
          res?.replanSummary
            ? `Approved & auto-replanned! ${res.replanSummary}`
            : 'Shipment extension approved and order replanned!'
        );
      } else {
        message.info('Extension request rejected. Original shipment date kept unchanged.');
      }
      setReviewModal(null);
      setReviewNote('');
      invalidateAll();
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not process request'),
  });

  if (isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" tip="Loading shipment extension approvals..." />
      </div>
    );
  }

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      {/* Header */}
      <div
        className="page-header"
        style={{ marginBottom: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}
      >
        <div>
          <h2 style={{ margin: 0, color: '#0F4C5C' }}>Shipment Extension Approvals</h2>
          <div style={{ fontSize: 13, color: '#64748B' }}>
            {isAdmin
              ? 'Approve delayed shipment requests to automatically update the order, Sewing Plan, Cutting Plan (20d VAP / 5d Direct), Gantt, Quick View & Planner Studio.'
              : 'View-only status for your submitted shipment extension requests. Only Admin can approve or reject.'}
          </div>
        </div>
        <Space wrap>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
            placeholder="Search order, style, buyer..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 230 }}
          />
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setOtModalOpen(true)}>
            Request OT / Ops
          </Button>
        </Space>
      </div>

      <Tabs
        activeKey={activeTab}
        onChange={(k) => setActiveTab(k as 'extensions' | 'overtime')}
        items={[
          {
            key: 'extensions',
            label: `Shipment Extensions (${counts.pending} pending)`,
            children: (
              <Space direction="vertical" size={14} style={{ width: '100%' }}>

      {/* 4 Colorful Summary KPI Cards */}
      <Row gutter={[12, 12]}>
        {[
          { label: 'Pending Approval', value: counts.pending, color: '#D97706', bg: '#FFFBEB', icon: <ClockCircleOutlined />, key: 'Pending' as const },
          { label: 'Approved & Replanned', value: counts.approved, color: '#059669', bg: '#ECFDF5', icon: <CheckCircleOutlined />, key: 'Approved' as const },
          { label: 'Rejected', value: counts.rejected, color: '#E11D48', bg: '#FFF1F2', icon: <CloseCircleOutlined />, key: 'Rejected' as const },
          { label: 'Total Requests', value: counts.total, color: '#0F4C5C', bg: '#E6F2F5', icon: <FileDoneOutlined />, key: 'All' as const },
        ].map((k) => (
          <Col xs={12} md={6} key={k.label}>
            <div
              onClick={() => setStatusFilter(k.key)}
              style={{
                background: '#FFFFFF',
                borderRadius: 14,
                border: statusFilter === k.key ? `1.5px solid ${k.color}` : '1px solid #E2E8F0',
                borderTop: `4px solid ${k.color}`,
                padding: '14px 16px',
                cursor: 'pointer',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)',
              }}
            >
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#64748B' }}>{k.label}</div>
                <div style={{ fontSize: 26, fontWeight: 800, color: k.color, lineHeight: 1.2, marginTop: 2 }}>
                  {k.value}
                </div>
              </div>
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 10,
                  background: k.bg,
                  color: k.color,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 18,
                }}
              >
                {k.icon}
              </div>
            </div>
          </Col>
        ))}
      </Row>

      {/* Main Requests Table */}
      <Card
        size="small"
        style={{ borderRadius: 14, borderColor: '#E2E8F0' }}
        title={
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <strong style={{ color: '#0F4C5C' }}>Extension Requests ({filtered.length})</strong>
            <Segmented
              size="small"
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as any)}
              options={[
                { value: 'Pending', label: `Pending (${counts.pending})` },
                { value: 'Approved', label: `Approved (${counts.approved})` },
                { value: 'Rejected', label: `Rejected (${counts.rejected})` },
                { value: 'All', label: 'All' },
              ]}
            />
          </div>
        }
      >
        <Table
          size="small"
          bordered
          rowKey="_id"
          dataSource={filtered}
          pagination={{ pageSize: 12, hideOnSinglePage: true }}
          scroll={{ x: 1040 }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  statusFilter === 'Pending'
                    ? 'No pending shipment extension requests right now.'
                    : 'No extension requests found in this filter.'
                }
              />
            ),
          }}
          columns={[
            {
              title: 'Order / Style',
              width: 175,
              render: (_: any, r: any) => (
                <div>
                  <strong style={{ color: '#0F4C5C' }}>{r.internalOrderNo}</strong>
                  <div style={{ fontSize: 11.5, color: '#64748B' }}>
                    {r.styleNo} · {r.buyerName}
                  </div>
                </div>
              ),
            },
            {
              title: 'Qty',
              dataIndex: 'totalQuantity',
              width: 82,
              align: 'right' as const,
              render: (v: number) => (Number(v) || 0).toLocaleString(),
            },
            {
              title: 'Old → Requested Ship',
              width: 225,
              render: (_: any, r: any) => (
                <Space size={6} wrap>
                  <span style={{ whiteSpace: 'nowrap', color: '#475569' }}>{r.oldShipmentDate}</span>
                  <span>→</span>
                  <strong style={{ whiteSpace: 'nowrap', color: '#B45309' }}>{r.requestedShipmentDate}</strong>
                  <Tag color="warning" style={{ margin: 0 }}>+{r.delayDays}d</Tag>
                </Space>
              ),
            },
            {
              title: 'Reason',
              width: 185,
              render: (_: any, r: any) => (
                <div>
                  <div style={{ fontWeight: 600, color: '#1E293B' }}>{r.reason}</div>
                  {r.notes && <div style={{ fontSize: 11, color: '#64748B' }}>{r.notes}</div>}
                </div>
              ),
            },
            {
              title: 'Requested By',
              width: 135,
              render: (_: any, r: any) => (
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>{r.requestedBy}</div>
                  <div style={{ fontSize: 11, color: '#64748B' }}>
                    {r.requestedAt ? String(r.requestedAt).slice(0, 10) : '—'}
                  </div>
                </div>
              ),
            },
            {
              title: 'Status',
              dataIndex: 'status',
              width: 100,
              align: 'center' as const,
              render: (v: string) => (
                <Tag color={v === 'Approved' ? 'success' : v === 'Rejected' ? 'error' : 'warning'} style={{ margin: 0 }}>
                  {v}
                </Tag>
              ),
            },
            {
              title: 'Replan / Review',
              width: 215,
              render: (_: any, r: any) =>
                r.status === 'Pending' ? (
                  <span style={{ fontSize: 11.5, color: '#64748B' }}>
                    Line: {r.sewingLineName} · {r.cutBufferRuleDays}d cut rule
                  </span>
                ) : (
                  <div style={{ fontSize: 11.5, color: '#334155' }}>
                    <div>{r.replanSummary || r.reviewNote || '—'}</div>
                    {r.reviewedBy && <div style={{ color: '#64748B' }}>By {r.reviewedBy}</div>}
                  </div>
                ),
            },
            {
              title: 'Action',
              width: 175,
              align: 'center' as const,
              fixed: 'right',
              render: (_: any, r: any) => {
                if (r.status !== 'Pending') return <span style={{ color: '#94A3B8', fontSize: 12 }}>Closed</span>;
                if (!isAdmin) return <Tag style={{ margin: 0 }}>Admin Only</Tag>;
                return (
                  <Space size={6}>
                    <Button
                      size="small"
                      type="primary"
                      onClick={() => {
                        setReviewNote('');
                        setReviewModal({ item: r, action: 'approve' });
                      }}
                    >
                      Approve
                    </Button>
                    <Button
                      size="small"
                      danger
                      onClick={() => {
                        setReviewNote('');
                        setReviewModal({ item: r, action: 'reject' });
                      }}
                    >
                      Reject
                    </Button>
                  </Space>
                );
              },
            },
          ]}
        />
      </Card>
              </Space>
            ),
          },
          {
            key: 'overtime',
            label: `Overtime & Extra Operators (${otCounts.pending} pending)`,
            children: (
              <Card
                size="small"
                style={{ borderRadius: 14, borderColor: '#E2E8F0' }}
                title={
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                    <strong style={{ color: '#0F4C5C' }}>Overtime &amp; Additional Operator Requests ({otRequests.length})</strong>
                    <Segmented
                      size="small"
                      value={otStatusFilter}
                      onChange={(v) => setOtStatusFilter(v as any)}
                      options={[
                        { value: 'Pending', label: `Pending (${otCounts.pending})` },
                        { value: 'Approved', label: `Approved (${otCounts.approved})` },
                        { value: 'Rejected', label: `Rejected (${otCounts.rejected})` },
                        { value: 'All', label: 'All' },
                      ]}
                    />
                  </div>
                }
              >
                <Table
                  size="small"
                  bordered
                  rowKey="_id"
                  dataSource={otRequests}
                  scroll={{ x: 1020 }}
                  pagination={{ pageSize: 10, hideOnSinglePage: true }}
                  locale={{ emptyText: <Empty description="No overtime or extra operator requests yet." /> }}
                  columns={[
                    {
                      title: 'Order / Style',
                      width: 170,
                      render: (_: any, r: any) => (
                        <div>
                          <strong style={{ color: '#0F4C5C' }}>{r.internalOrderNo}</strong>
                          <div style={{ fontSize: 11, color: '#64748B' }}>{r.styleNo} · {r.buyerName}</div>
                        </div>
                      ),
                    },
                    { title: 'Line', dataIndex: 'lineName', width: 130 },
                    {
                      title: 'Requested',
                      width: 160,
                      render: (_: any, r: any) => (
                        <Space size={4} wrap>
                          {r.requestedOtHours > 0 && <Tag color="blue" style={{ margin: 0 }}>+{r.requestedOtHours}h OT</Tag>}
                          {r.requestedExtraOps > 0 && <Tag color="purple" style={{ margin: 0 }}>+{r.requestedExtraOps} Ops</Tag>}
                          <span style={{ fontSize: 11, color: '#64748B' }}>{r.durationDays}d</span>
                        </Space>
                      ),
                    },
                    {
                      title: 'SMV & Performance Basis',
                      width: 240,
                      render: (_: any, r: any) => (
                        <div style={{ fontSize: 11.5, color: '#334155' }}>
                          <div>
                            <strong>SMV {r.smv} min</strong> · {r.plannedEffPct}% · Run: {Number(r.actualDailyOutput || 0).toLocaleString()} / Need: {Number(r.requiredDailyRate || 0).toLocaleString()}
                          </div>
                          <div style={{ color: '#64748B' }}>
                            Rec: {r.recommendedOtHours > 0 ? `+${r.recommendedOtHours}h OT` : ''} {r.recommendedExtraOps > 0 ? `+${r.recommendedExtraOps} ops` : ''}
                            {r.recommendedOtHours === 0 && r.recommendedExtraOps === 0 ? 'On Track' : ''}
                          </div>
                        </div>
                      ),
                    },
                    { title: 'Requested By', dataIndex: 'requestedBy', width: 125 },
                    {
                      title: 'Status',
                      dataIndex: 'status',
                      width: 96,
                      align: 'center' as const,
                      render: (v: string) => (
                        <Tag color={v === 'Approved' ? 'success' : v === 'Rejected' ? 'error' : 'warning'} style={{ margin: 0 }}>
                          {v}
                        </Tag>
                      ),
                    },
                    {
                      title: 'Action',
                      width: 165,
                      align: 'center' as const,
                      fixed: 'right',
                      render: (_: any, r: any) => {
                        if (r.status !== 'Pending') {
                          return <span style={{ fontSize: 11, color: '#64748B' }}>{r.appliedSummary || r.reviewNote || 'Closed'}</span>;
                        }
                        if (!isAdmin) return <Tag style={{ margin: 0 }}>Admin Only</Tag>;
                        return (
                          <Space size={6}>
                            <Button
                              size="small"
                              type="primary"
                              onClick={() => {
                                setReviewNote('');
                                setOtReviewModal({ item: r, action: 'approve' });
                              }}
                            >
                              Approve
                            </Button>
                            <Button
                              size="small"
                              danger
                              onClick={() => {
                                setReviewNote('');
                                setOtReviewModal({ item: r, action: 'reject' });
                              }}
                            >
                              Reject
                            </Button>
                          </Space>
                        );
                      },
                    },
                  ]}
                />
              </Card>
            ),
          },
        ]}
      />

      {/* OT / Extra Operators Review Modal */}
      <Modal
        centered
        open={Boolean(otReviewModal)}
        onCancel={() => setOtReviewModal(null)}
        title={
          otReviewModal
            ? `${otReviewModal.action === 'approve' ? 'Approve & Apply' : 'Reject'} OT / Ops — ${otReviewModal.item.internalOrderNo}`
            : ''
        }
        okText={otReviewModal?.action === 'approve' ? 'Approve & Recalculate Plan' : 'Reject'}
        okButtonProps={{
          danger: otReviewModal?.action === 'reject',
          loading: otReviewMutation.isPending,
        }}
        onOk={() => otReviewMutation.mutate()}
      >
        {otReviewModal && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type={otReviewModal.action === 'approve' ? 'info' : 'warning'}
              showIcon
              message={otReviewModal.item.recommendationSummary || 'Review request details below.'}
            />
            <Input.TextArea
              rows={2}
              placeholder={otReviewModal.action === 'approve' ? 'Approval note (optional)...' : 'Rejection reason...'}
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
            />
          </Space>
        )}
      </Modal>

      <OvertimeRequestModal
        open={otModalOpen}
        onClose={() => setOtModalOpen(false)}
        orders={ordersList}
      />

      {/* Approve & Auto-Replan / Reject Confirmation Modal */}
      <Modal
        centered
        open={Boolean(reviewModal)}
        onCancel={() => setReviewModal(null)}
        width={540}
        title={
          reviewModal
            ? reviewModal.action === 'approve'
              ? `Approve & Auto-Replan — ${reviewModal.item.internalOrderNo}`
              : `Reject Extension — ${reviewModal.item.internalOrderNo}`
            : ''
        }
        okText={reviewModal?.action === 'approve' ? 'Approve & Auto-Replan' : 'Reject Request'}
        okButtonProps={{
          danger: reviewModal?.action === 'reject',
          loading: reviewMutation.isPending,
        }}
        onOk={() => reviewMutation.mutate()}
      >
        {reviewModal && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
              {[
                { label: 'Order / Style', value: `${reviewModal.item.internalOrderNo} · ${reviewModal.item.styleNo}` },
                { label: 'Old Ship Date', value: reviewModal.item.oldShipmentDate },
                { label: 'New Ship Date', value: `${reviewModal.item.requestedShipmentDate} (+${reviewModal.item.delayDays}d)` },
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

            {reviewModal.action === 'approve' ? (
              <Alert
                type="info"
                showIcon
                message="Automatic Replan Will Run Immediately"
                description={`Updates Shipment Date to ${reviewModal.item.requestedShipmentDate}, recalculates Sewing Plan, shifts Cutting Plan (${reviewModal.item.cutBufferRuleDays} working days before Sewing), and syncs Production Gantt, Quick View, Cutting Board & Planner Studio.`}
              />
            ) : (
              <Alert
                type="warning"
                showIcon
                message="Original Shipment Date Will Stay Unchanged"
                description={`Order remains due on ${reviewModal.item.oldShipmentDate}.`}
              />
            )}

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 4 }}>
                {reviewModal.action === 'approve' ? 'Approval Note (Optional)' : 'Rejection Reason'}
              </div>
              <Input.TextArea
                rows={2}
                placeholder={
                  reviewModal.action === 'approve'
                    ? 'e.g. Approved due to buyer fabric confirmation.'
                    : 'e.g. Buyer cannot extend ship window; recover via OT.'
                }
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
              />
            </div>
          </Space>
        )}
      </Modal>
    </Space>
  );
};
