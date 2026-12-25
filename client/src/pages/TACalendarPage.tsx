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

      {/* Live Order Custom T&A / WAP / Embroidery Tracker */}
      {tnaOrders.length > 0 && (
        <Card
          className="stat-card"
          style={{ marginBottom: 20 }}
          title={`Order Custom T&A Tracker — WAP / Embroidery / Wash (${tnaOrders.length})`}
        >
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            {tnaOrders.map((ord: any) => (
              <div
                key={String(ord._id)}
                style={{
                  border: '1px solid #E2E8F0',
                  borderRadius: 10,
                  padding: '12px 14px',
                  background: '#F8FAFC',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                  <Space wrap>
                    <strong style={{ color: '#2563EB' }}>{ord.internalOrderNo}</strong>
                    <span>{ord.styleNo}</span>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {ord.buyerName} · {ord.totalQuantity?.toLocaleString()} pcs · Ship {ord.shipmentDate}
                    </Typography.Text>
                  </Space>
                </div>
                <Space wrap size={8}>
                  {(ord.stages || []).map((st: any, idx: number) => {
                    const color =
                      st.status === 'Received'
                        ? st.delayDays > 0
                          ? 'warning'
                          : st.delayDays < 0
                          ? 'blue'
                          : 'success'
                        : st.status === 'Not Received' || st.isOverdue
                        ? 'error'
                        : 'default';
                    return (
                      <Tag
                        key={st.stageId || idx}
                        color={color}
                        style={{ cursor: 'pointer', padding: '5px 10px', fontSize: 12 }}
                        onClick={() => setActiveCustom({ order: ord, stageIdx: idx, draft: { ...st } })}
                      >
                        <strong>{idx + 1}. {st.stageName}</strong> · {st.computedLabel || st.status}
                        {st.plannedReceiveDate && ` (Plan: ${st.plannedReceiveDate})`}
                      </Tag>
                    );
                  })}
                </Space>
              </div>
            ))}
          </Space>
        </Card>
      )}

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

