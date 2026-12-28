import React, { useMemo, useState } from 'react';
import {
  Card,
  Typography,
  Empty,
  Row,
  Col,
  Statistic,
  Input,
  Segmented,
  Drawer,
  Space,
  Table,
  Tag,
  Divider,
  Button,
  Select,
  Alert,
  message,
} from 'antd';
import {
  SearchOutlined,
  CheckOutlined,
  ExclamationOutlined,
  ClockCircleOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';

export const TACalendarPage: React.FC = () => {
  const { selectedFactoryId } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'delayed' | 'ontrack'>('all');
  const [selectedDetail, setSelectedDetail] = useState<{ plan: any; stageIndex: number } | null>(null);
  const [activeCustom, setActiveCustom] = useState<{ order: any; stageIdx: number; draft: any } | null>(null);

  const { data: tnaOrders = [] } = useQuery({
    queryKey: ['tna-tracker'],
    queryFn: async () => (await api.get('/planning-management/tna-tracker')).data,
  });

  const updateCustomStageMutation = useMutation({
    mutationFn: async () => {
      if (!activeCustom) return null;
      const updatedStages = [...(activeCustom.order.stages || [])];
      updatedStages[activeCustom.stageIdx] = { ...activeCustom.draft };
      return (
        await api.post(`/planning-management/orders/${activeCustom.order.orderId}/tna-stages`, {
          hasCustomTna: true,
          stages: updatedStages,
        })
      ).data;
    },
    onSuccess: () => {
      message.success('T&A stage updated dynamically!');
      queryClient.invalidateQueries({ queryKey: ['tna-tracker'] });
      setActiveCustom(null);
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not update T&A stage'),
  });

  const { data: plans = [], isLoading } = useQuery({
    queryKey: ['plans', selectedFactoryId],
    queryFn: async () =>
      (await api.get('/plans', { params: { factoryId: selectedFactoryId || undefined } })).data,
  });

  const stats = useMemo(() => {
    let totalMilestones = 0;
    let completed = 0;
    let delayed = 0;
    let pending = 0;
    const today = new Date().toISOString().slice(0, 10);

    for (const p of plans) {
      for (const m of p.taMilestones || []) {
        totalMilestones++;
        if (m.status === 'Completed') completed++;
        else if (m.status === 'Delayed' || (m.status === 'Pending' && m.plannedDate < today)) delayed++;
        else pending++;
      }
    }
    return { activeOrders: plans.length, totalMilestones, completed, delayed, pending };
  }, [plans]);

  const filteredPlans = useMemo(() => {
    const q = search.trim().toLowerCase();
    const today = new Date().toISOString().slice(0, 10);
    return plans.filter((p: any) => {
      const hasDelayed = (p.taMilestones || []).some(
        (m: any) => m.status === 'Delayed' || (m.status === 'Pending' && m.plannedDate < today)
      );
      if (filterStatus === 'delayed' && !hasDelayed) return false;
      if (filterStatus === 'ontrack' && hasDelayed) return false;
      if (!q) return true;
      const hay = [
        p.orderId?.internalOrderNo,
        p.orderId?.buyerName,
        p.orderId?.styleNo,
        p.planId,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [plans, search, filterStatus]);

  const todayIso = new Date().toISOString().slice(0, 10);

  const getStageVisual = (m: any) => {
    const isOverdue = m.status === 'Delayed' || (m.status === 'Pending' && m.plannedDate < todayIso);
    if (m.status === 'Completed') {
      return {
        displayStatus: 'Completed',
        bg: '#22C55E',
        border: '#22C55E',
        color: '#FFFFFF',
        ring: 'none',
        line: '#86EFAC',
        icon: <CheckOutlined style={{ fontSize: 12 }} />,
      };
    }
    if (isOverdue) {
      return {
        displayStatus: 'Delayed',
        bg: '#F43F5E',
        border: '#F43F5E',
        color: '#FFFFFF',
        ring: '0 0 0 4px #FFF1F2',
        line: '#E2E8F0',
        icon: <ExclamationOutlined style={{ fontSize: 12 }} />,
      };
    }
    if (m.status === 'In Progress') {
      return {
        displayStatus: 'In Progress',
        bg: '#3B82F6',
        border: '#3B82F6',
        color: '#FFFFFF',
        ring: '0 0 0 4px #EFF6FF',
        line: '#E2E8F0',
        icon: <ClockCircleOutlined style={{ fontSize: 12 }} />,
      };
    }
    return {
      displayStatus: 'Pending',
      bg: '#FFFFFF',
      border: '#CBD5E1',
      color: '#94A3B8',
      ring: 'none',
      line: '#E2E8F0',
      icon: null,
    };
  };

  const activeStage = selectedDetail
    ? selectedDetail.plan.taMilestones?.[selectedDetail.stageIndex]
    : null;

  return (
    <div>
      {/* Header */}
      <div className="page-header">
        <div>
          <h2>T&A Calendar (Time & Action)</h2>
          <Typography.Text style={{ color: '#64748B' }}>
            Click any stage circle on an order timeline to view full T&A milestone details, owner, planned vs actual dates, and delivery status.
          </Typography.Text>
        </div>
      </div>

      {/* KPI Strip */}
      <Row gutter={[16, 16]} style={{ marginBottom: 20 }}>
        <Col xs={12} md={6}>
          <Card className="stat-card" bodyStyle={{ padding: '16px 20px' }}>
            <Statistic title="Active Orders" value={stats.activeOrders} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card className="stat-card" bodyStyle={{ padding: '16px 20px' }}>
            <Statistic
              title="Delayed / Overdue"
              value={stats.delayed}
              valueStyle={{ color: stats.delayed > 0 ? '#E11D48' : '#0F172A' }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card className="stat-card" bodyStyle={{ padding: '16px 20px' }}>
            <Statistic
              title="Pending Stages"
              value={stats.pending}
              valueStyle={{ color: '#475569' }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card className="stat-card" bodyStyle={{ padding: '16px 20px' }}>
            <Statistic
              title="Completed Stages"
              value={stats.completed}
              suffix={`/ ${stats.totalMilestones}`}
              valueStyle={{ color: '#16A34A' }}
            />
          </Card>
        </Col>
      </Row>

      {/* Live Order Custom T&A Matrix Table (Clean Industrial Teal ERP Look) */}
      {tnaOrders.length > 0 && (() => {
        const q = search.trim().toLowerCase();
        const filteredCustom = tnaOrders.filter((ord: any) => {
          const hasDelay = (ord.stages || []).some((s: any) => s.status === 'Not Received' || s.isOverdue);
          if (filterStatus === 'delayed' && !hasDelay) return false;
          if (filterStatus === 'ontrack' && hasDelay) return false;
          if (!q) return true;
          return `${ord.internalOrderNo} ${ord.styleNo} ${ord.buyerName}`.toLowerCase().includes(q);
        });

        const maxStages = Math.max(
          0,
          ...filteredCustom.map((o: any) => (o.stages || []).length)
        );
        const stageHeaders = Array.from({ length: maxStages }, (_, idx) => {
          const sample = filteredCustom.find((o: any) => o.stages?.[idx])?.stages?.[idx]?.stageName || `Stage ${idx + 1}`;
          return idx === 2 ? 'WAP / Embroidery' : sample;
        });

        const renderStageCell = (ord: any, idx: number) => {
          const st = ord.stages?.[idx];
          if (!st) return <span style={{ color: '#CBD5E1' }}>—</span>;

          const isDelayed = st.status === 'Not Received' || st.isOverdue;
          const isEarly = st.status === 'Received' && st.delayDays < 0;
          const isDone = st.status === 'Received' && !isEarly;
          const isSent = st.status === 'Sent';

          const bg = isDelayed ? '#FFF1F2' : isEarly ? '#EFF6FF' : isDone ? '#ECFDF5' : isSent ? '#F0F9FF' : '#F8FAFC';
          const border = isDelayed ? '#FDA4AF' : isEarly ? '#93C5FD' : isDone ? '#86EFAC' : isSent ? '#7DD3FC' : '#E2E8F0';
          const accent = isDelayed ? '#BE123C' : isEarly ? '#1D4ED8' : isDone ? '#15803D' : isSent ? '#0369A1' : '#64748B';
          const shortLbl = isDelayed
            ? 'Delayed'
            : isEarly
            ? `Early ${Math.abs(st.delayDays)}d`
            : isDone
            ? 'On Time'
            : isSent
            ? 'In Prog'
            : 'Pending';

          return (
            <div
              onClick={() => setActiveCustom({ order: ord, stageIdx: idx, draft: { ...st } })}
              title={`${st.stageName} · ${st.vendorName || 'Internal'} · Plan: ${st.plannedReceiveDate || '—'}${st.remarks ? ` · ${st.remarks}` : ''}`}
              style={{
                background: bg,
                border: `1px solid ${border}`,
                borderRadius: 6,
                padding: '5px 8px',
                cursor: 'pointer',
                textAlign: 'center',
                lineHeight: 1.25,
                minWidth: 108,
              }}
            >
              <div style={{ fontSize: 10.5, fontWeight: 700, color: accent, whiteSpace: 'nowrap' }}>
                {shortLbl}
              </div>
              <div style={{ fontSize: 10, color: '#475569', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                {st.plannedReceiveDate ? st.plannedReceiveDate.slice(5) : '—'}
              </div>
            </div>
          );
        };

        return (
          <Card
            className="stat-card"
            style={{ marginBottom: 20 }}
            bodyStyle={{ padding: 0, overflowX: 'auto' }}
            title={
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <Space size={8}>
                  <span style={{ color: '#0F4C5C', fontWeight: 700 }}>
                    Order T&amp;A Stage Matrix
                  </span>
                  <Tag style={{ margin: 0, background: '#E6F2F5', borderColor: '#B5D2D9', color: '#0F4C5C' }}>
                    {filteredCustom.length} orders
                  </Tag>
                </Space>
                <Space wrap size={8}>
                  <Input
                    allowClear
                    size="small"
                    prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
                    placeholder="Search order, style, buyer..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    style={{ width: 210 }}
                  />
                  <Segmented
                    size="small"
                    value={filterStatus}
                    onChange={(v) => setFilterStatus(v as any)}
                    options={[
                      { value: 'all', label: 'All' },
                      { value: 'delayed', label: 'Delayed' },
                      { value: 'ontrack', label: 'On Track' },
                    ]}
                  />
                </Space>
              </div>
            }
          >
            <Table
              size="small"
              pagination={false}
              rowKey={(r: any) => String(r._id)}
              dataSource={filteredCustom}
              scroll={{ x: 1080 }}
              locale={{ emptyText: 'No orders match this filter.' }}
              columns={[
                {
                  title: 'Order / Style',
                  fixed: 'left' as const,
                  width: 170,
                  render: (_: any, ord: any) => (
                    <div style={{ lineHeight: 1.3 }}>
                      <div style={{ fontWeight: 700, color: '#0F4C5C', fontSize: 12 }}>{ord.internalOrderNo}</div>
                      <div style={{ fontSize: 11, color: '#334155', fontWeight: 600 }}>
                        {ord.styleNo} <span style={{ color: '#64748B', fontWeight: 400 }}>· {ord.buyerName}</span>
                      </div>
                    </div>
                  ),
                },
                {
                  title: 'Qty',
                  dataIndex: 'totalQuantity',
                  width: 76,
                  align: 'right' as const,
                  render: (v: number) => <strong style={{ fontSize: 11.5 }}>{Number(v || 0).toLocaleString()}</strong>,
                },
                {
                  title: 'Ship',
                  dataIndex: 'shipmentDate',
                  width: 82,
                  align: 'center' as const,
                  render: (v: string) => <span style={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>{v ? v.slice(5) : '—'}</span>,
                },
                ...stageHeaders.map((hdr, idx) => ({
                  title: <span style={{ fontSize: 11 }}>{idx + 1}. {hdr}</span>,
                  key: `st-${idx}`,
                  width: 122,
                  align: 'center' as const,
                  render: (_: any, ord: any) => renderStageCell(ord, idx),
                })),
                {
                  title: 'Done',
                  width: 72,
                  align: 'center' as const,
                  render: (_: any, ord: any) => {
                    const stg = ord.stages || [];
                    const done = stg.filter((s: any) => s.status === 'Received').length;
                    const bad = stg.some((s: any) => s.status === 'Not Received' || s.isOverdue);
                    return (
                      <Tag color={bad ? 'error' : done === stg.length ? 'success' : 'blue'} style={{ margin: 0, fontWeight: 700 }}>
                        {done}/{stg.length}
                      </Tag>
                    );
                  },
                },
              ]}
            />
          </Card>
        );
      })()}

      {/* Custom T&A Stage Update & Variance Drawer */}
      <Drawer
        title={
          activeCustom
            ? `${activeCustom.order.internalOrderNo} — ${activeCustom.draft.stageName}`
            : 'T&A Stage Details'
        }
        open={Boolean(activeCustom)}
        onClose={() => setActiveCustom(null)}
        width={460}
        extra={
          <Button
            type="primary"
            loading={updateCustomStageMutation.isPending}
            onClick={() => updateCustomStageMutation.mutate()}
          >
            Update Stage
          </Button>
        }
      >
        {activeCustom && (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Card size="small" style={{ background: '#F8FAFC' }}>
              <Row gutter={[8, 8]} style={{ fontSize: 13 }}>
                <Col span={12}><div style={{ color: '#64748B', fontSize: 11 }}>Style</div><strong>{activeCustom.order.styleNo}</strong></Col>
                <Col span={12}><div style={{ color: '#64748B', fontSize: 11 }}>Buyer</div><strong>{activeCustom.order.buyerName}</strong></Col>
                <Col span={24}>
                  <div style={{ color: '#64748B', fontSize: 11 }}>Variance vs Planned Date</div>
                  <strong style={{ color: activeCustom.draft.delayDays > 0 ? '#E11D48' : activeCustom.draft.delayDays < 0 ? '#2563EB' : '#16A34A' }}>
                    {activeCustom.draft.computedLabel || activeCustom.draft.status}
                  </strong>
                </Col>
              </Row>
            </Card>
            <div>
              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Status</div>
              <Select
                style={{ width: '100%' }}
                value={activeCustom.draft.status}
                options={[
                  { value: 'Pending', label: 'Pending' },
                  { value: 'Sent', label: 'Sent' },
                  { value: 'Received', label: 'Received' },
                  { value: 'Not Received', label: 'Not Received (Reschedule Next Day)' },
                ]}
                onChange={(v) =>
                  setActiveCustom({ ...activeCustom, draft: { ...activeCustom.draft, status: v } })
                }
              />
            </div>
            <div>
              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Sent Date</div>
              <Input
                type="date"
                value={activeCustom.draft.sentDate || ''}
                onChange={(e) =>
                  setActiveCustom({ ...activeCustom, draft: { ...activeCustom.draft, sentDate: e.target.value } })
                }
              />
            </div>
            <div>
              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Planned Receive Date</div>
              <Input
                type="date"
                value={activeCustom.draft.plannedReceiveDate || ''}
                onChange={(e) =>
                  setActiveCustom({
                    ...activeCustom,
                    draft: { ...activeCustom.draft, plannedReceiveDate: e.target.value },
                  })
                }
              />
            </div>
            <div>
              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Actual Receive Date</div>
              <Input
                type="date"
                value={activeCustom.draft.actualReceiveDate || ''}
                onChange={(e) =>
                  setActiveCustom({
                    ...activeCustom,
                    draft: {
                      ...activeCustom.draft,
                      actualReceiveDate: e.target.value,
                      status: e.target.value ? 'Received' : activeCustom.draft.status,
                    },
                  })
                }
              />
            </div>
            <div>
              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Remarks / Delay Reason</div>
              <Input.TextArea
                rows={3}
                placeholder="Why delayed / not received?"
                value={activeCustom.draft.remarks || ''}
                onChange={(e) =>
                  setActiveCustom({ ...activeCustom, draft: { ...activeCustom.draft, remarks: e.target.value } })
                }
              />
            </div>
            {activeCustom.draft.rescheduledDate && (
              <Alert
                type="warning"
                showIcon
                message={`Rescheduled Next Working Day: ${activeCustom.draft.rescheduledDate}`}
              />
            )}
          </Space>
        )}
      </Drawer>

      {/* Search & Filter Toolbar */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
          placeholder="Search order no, buyer, style..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: 280 }}
        />
        <Segmented
          value={filterStatus}
          onChange={(v) => setFilterStatus(v as 'all' | 'delayed' | 'ontrack')}
          options={[
            { value: 'all', label: `All (${plans.length})` },
            { value: 'delayed', label: 'Has Delayed' },
            { value: 'ontrack', label: 'On Track' },
          ]}
        />
      </div>

      {/* Horizontal Stepper Cards */}
      {isLoading ? (
        <Card className="stat-card" loading />
      ) : filteredPlans.length === 0 ? (
        <Card className="stat-card">
          <Empty description="No T&A orders match your filter." />
        </Card>
      ) : (
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {filteredPlans.map((plan: any) => {
            const milestones = plan.taMilestones || [];
            const hasDelayed = milestones.some(
              (m: any) => m.status === 'Delayed' || (m.status === 'Pending' && m.plannedDate < todayIso)
            );
            return (
              <Card
                key={plan._id}
                className="stat-card"
                bodyStyle={{ padding: '18px 22px' }}
              >
                {/* Order Summary Row */}
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    marginBottom: 18,
                  }}
                >
                  <div>
                    <Space size={10} wrap>
                      <Typography.Text strong style={{ fontSize: 15, color: '#0F172A' }}>
                        {plan.orderId?.internalOrderNo || plan.planId}
                      </Typography.Text>
                      <Typography.Text style={{ fontSize: 13, color: '#64748B' }}>
                        {plan.orderId?.buyerName} · {plan.orderId?.styleNo} ·{' '}
                        {plan.orderId?.totalQuantity?.toLocaleString() || 0} pcs
                      </Typography.Text>
                    </Space>
                  </div>
                  <Space size={10} wrap>
                    <Typography.Text style={{ fontSize: 12, color: '#64748B' }}>
                      Ship: <strong style={{ color: '#0F172A' }}>{plan.orderId?.shipmentDate || '—'}</strong>
                    </Typography.Text>
                    <StatusBadge status={hasDelayed ? 'Delayed' : 'On time'} />
                    <StatusBadge status={plan.status} />
                  </Space>
                </div>

                {/* Horizontal Stepper Track */}
                <div style={{ overflowX: 'auto', paddingBottom: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', minWidth: Math.max(620, milestones.length * 130) }}>
                    {milestones.map((m: any, idx: number) => {
                      const vis = getStageVisual(m);
                      const isActive =
                        selectedDetail?.plan?._id === plan._id &&
                        selectedDetail?.stageIndex === idx;

                      return (
                        <div
                          key={`${plan._id}-${idx}`}
                          onClick={() => setSelectedDetail({ plan, stageIndex: idx })}
                          style={{
                            flex: 1,
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            position: 'relative',
                            textAlign: 'center',
                            cursor: 'pointer',
                            paddingInline: 6,
                          }}
                        >
                          {/* Connector line to next stage */}
                          {idx < milestones.length - 1 && (
                            <div
                              style={{
                                position: 'absolute',
                                top: 14,
                                left: '50%',
                                width: '100%',
                                height: 2,
                                backgroundColor: vis.line,
                                zIndex: 0,
                              }}
                            />
                          )}

                          {/* Stage Circle */}
                          <div
                            title={`Click to view full details for ${m.milestone}`}
                            style={{
                              width: 30,
                              height: 30,
                              borderRadius: '50%',
                              backgroundColor: vis.bg,
                              border: `2px solid ${isActive ? '#2563EB' : vis.border}`,
                              color: vis.color,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              boxShadow: isActive ? '0 0 0 4px #DBEAFE' : vis.ring,
                              zIndex: 1,
                              transition: 'transform 0.15s ease, box-shadow 0.15s ease',
                              fontWeight: 600,
                              fontSize: 12,
                            }}
                          >
                            {vis.icon || idx + 1}
                          </div>

                          {/* Stage Name & Dates */}
                          <div
                            style={{
                              marginTop: 8,
                              fontSize: 12,
                              fontWeight: 600,
                              color: isActive ? '#2563EB' : '#0F172A',
                              maxWidth: 125,
                              lineHeight: 1.3,
                            }}
                          >
                            {m.milestone}
                          </div>
                          <div style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>
                            {m.plannedDate}
                          </div>
                          <div
                            style={{
                              fontSize: 11,
                              marginTop: 1,
                              color:
                                vis.displayStatus === 'Delayed'
                                  ? '#E11D48'
                                  : vis.displayStatus === 'Completed'
                                    ? '#16A34A'
                                    : '#94A3B8',
                              fontWeight: vis.displayStatus === 'Delayed' ? 600 : 400,
                            }}
                          >
                            {m.actualDate ? `Act: ${m.actualDate}` : vis.displayStatus}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </Card>
            );
          })}
        </Space>
      )}

      {/* Full T&A Stage Details Drawer */}
      <Drawer
        title={
          selectedDetail
            ? `T&A Details — ${selectedDetail.plan.orderId?.internalOrderNo || selectedDetail.plan.planId}`
            : 'T&A Details'
        }
        open={selectedDetail !== null}
        onClose={() => setSelectedDetail(null)}
        width={520}
      >
        {selectedDetail && activeStage && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            {/* Order Header Summary */}
            <div
              style={{
                padding: 14,
                borderRadius: 10,
                background: '#F8FAFC',
                border: '1px solid #E2E8F0',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <Typography.Text strong style={{ fontSize: 15, color: '#0F172A' }}>
                  {selectedDetail.plan.orderId?.styleNo} — {selectedDetail.plan.orderId?.buyerName}
                </Typography.Text>
                <StatusBadge status={selectedDetail.plan.deliveryForecast?.deliveryStatus} />
              </div>
              <Space wrap size={8}>
                <Tag>Qty: {selectedDetail.plan.orderId?.totalQuantity?.toLocaleString() || 0} pcs</Tag>
                <Tag color="blue">Line: {selectedDetail.plan.sewingPlan?.lineName || 'Unassigned'}</Tag>
                <Tag>Ship: {selectedDetail.plan.orderId?.shipmentDate || '—'}</Tag>
                <Tag>Buffer: {selectedDetail.plan.deliveryForecast?.bufferWorkingDays ?? 0}d</Tag>
              </Space>
            </div>

            {/* Selected Stage Highlight Card */}
            <div
              style={{
                padding: 16,
                borderRadius: 12,
                background: '#EFF6FF',
                border: '1px solid #BFDBFE',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <Typography.Text strong style={{ fontSize: 15, color: '#1E3A8A' }}>
                  Stage {selectedDetail.stageIndex + 1}: {activeStage.milestone}
                </Typography.Text>
                <StatusBadge status={getStageVisual(activeStage).displayStatus} />
              </div>
              <Row gutter={[12, 10]} style={{ fontSize: 13 }}>
                <Col span={12}>
                  <div style={{ color: '#64748B', fontSize: 11 }}>Responsible Owner</div>
                  <div style={{ fontWeight: 600, color: '#0F172A' }}>{activeStage.owner || '—'}</div>
                </Col>
                <Col span={12}>
                  <div style={{ color: '#64748B', fontSize: 11 }}>Planned Date</div>
                  <div style={{ fontWeight: 600, color: '#0F172A' }}>{activeStage.plannedDate || '—'}</div>
                </Col>
                <Col span={12}>
                  <div style={{ color: '#64748B', fontSize: 11 }}>Actual Completion Date</div>
                  <div style={{ fontWeight: 600, color: '#0F172A' }}>{activeStage.actualDate || 'Not completed yet'}</div>
                </Col>
                <Col span={12}>
                  <div style={{ color: '#64748B', fontSize: 11 }}>Schedule Note</div>
                  <div style={{ fontWeight: 500, color: '#334155' }}>
                    {activeStage.notes ||
                      (getStageVisual(activeStage).displayStatus === 'Delayed'
                        ? 'Past planned date — follow up with owner'
                        : 'On planned schedule')}
                  </div>
                </Col>
              </Row>
            </div>

            <Divider style={{ margin: '4px 0' }} />

            {/* Full T&A Milestone Breakdown Table */}
            <div>
              <Typography.Text strong style={{ display: 'block', marginBottom: 10 }}>
                All T&A Milestones (click any row to inspect)
              </Typography.Text>
              <Table
                size="small"
                pagination={false}
                rowKey={(_, i) => String(i)}
                dataSource={selectedDetail.plan.taMilestones || []}
                onRow={(_, index) => ({
                  onClick: () =>
                    index !== undefined &&
                    setSelectedDetail({ plan: selectedDetail.plan, stageIndex: index }),
                  style: {
                    cursor: 'pointer',
                    background: index === selectedDetail.stageIndex ? '#EFF6FF' : undefined,
                  },
                })}
                columns={[
                  { title: '#', render: (_, __, i) => i + 1, width: 40 },
                  { title: 'Stage / Milestone', dataIndex: 'milestone' },
                  { title: 'Owner', dataIndex: 'owner', width: 110 },
                  { title: 'Planned', dataIndex: 'plannedDate', width: 96 },
                  { title: 'Actual', dataIndex: 'actualDate', width: 96, render: (v: any) => v || '—' },
                  {
                    title: 'Status',
                    width: 100,
                    render: (_: any, r: any) => <StatusBadge status={getStageVisual(r).displayStatus} />,
                  },
                ]}
              />
            </div>
          </Space>
        )}
      </Drawer>
    </div>
  );
};

