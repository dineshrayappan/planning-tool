import React, { useEffect, useMemo, useState } from 'react';
import {
  Card,
  Typography,
  Space,
  Modal,
  Input,
  message,
  Empty,
  Segmented,
  Button,
  Popconfirm,
  Divider,
  Tag,
} from 'antd';
import {
  CheckOutlined,
  LockOutlined,
  SearchOutlined,
  ClockCircleOutlined,
  TeamOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';

// Calm Scandinavian pastel palette for Gantt process bars
const PROCESS_STYLES: Record<string, { bg: string; border: string; text: string; label: string }> = {
  CUT: { bg: '#EEF2FF', border: '#C7D2FE', text: '#3730A3', label: 'Cutting' },
  PRT: { bg: '#F5F3FF', border: '#DDD6FE', text: '#5B21B6', label: 'Printing / VAP' },
  EMB: { bg: '#FDF2F8', border: '#FBCFE8', text: '#9D174D', label: 'Embroidery' },
  SEW: { bg: '#EFF6FF', border: '#BFDBFE', text: '#1D4ED8', label: 'Sewing' },
  WSH: { bg: '#F0FDFA', border: '#99F6E4', text: '#115E59', label: 'Washing' },
  FIN: { bg: '#F0FDF4', border: '#BBF7D0', text: '#166534', label: 'Finishing' },
  PCK: { bg: '#F0FDF4', border: '#BBF7D0', text: '#166534', label: 'Packing' },
};

export const GanttPage: React.FC = () => {
  const { selectedFactoryId, user } = useAuth();
  const queryClient = useQueryClient();
  const canControl = user?.role === 'Admin' || user?.role === 'PPC Manager';

  const [viewMode, setViewMode] = useState<'line' | 'order'>('line');
  const [queueSearch, setQueueSearch] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [dragPlanId, setDragPlanId] = useState<string | null>(null);
  const [confirmMove, setConfirmMove] = useState<{ plan: any; newStartDate: string } | null>(null);
  const [reason, setReason] = useState('Adjusted schedule in Split-Pane Planner Studio');

  const { data: plans = [], isLoading } = useQuery({
    queryKey: ['plans', selectedFactoryId],
    queryFn: async () =>
      (await api.get('/plans', { params: { factoryId: selectedFactoryId || undefined } })).data,
  });

  // Auto-select first plan when data loads
  useEffect(() => {
    if (plans.length > 0 && (!selectedPlanId || !plans.some((p: any) => p._id === selectedPlanId))) {
      setSelectedPlanId(plans[0]._id);
    }
  }, [plans, selectedPlanId]);

  const filteredPlans = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    if (!q) return plans;
    return plans.filter((p: any) => {
      const hay = [
        p.orderId?.internalOrderNo,
        p.orderId?.styleNo,
        p.orderId?.buyerName,
        p.sewingPlan?.lineName,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [plans, queueSearch]);

  const selectedPlan = useMemo(
    () => plans.find((p: any) => p._id === selectedPlanId) || filteredPlans[0] || null,
    [plans, filteredPlans, selectedPlanId]
  );

  const rescheduleMutation = useMutation({
    mutationFn: (payload: { id: string; newStartDate: string; reason: string }) =>
      api.post(`/plans/${payload.id}/reschedule`, {
        newStartDate: payload.newStartDate,
        reason: payload.reason,
      }),
    onSuccess: (res) => {
      message.success(`Created new revised version: ${res.data.planId} v${res.data.versionNumber}`);
      setSelectedPlanId(res.data._id);
      queryClient.invalidateQueries({ queryKey: ['plans'] });
      setConfirmMove(null);
    },
    onError: (err: any) => {
      message.error(err.response?.data?.error || 'Could not reschedule plan');
      setConfirmMove(null);
    },
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => api.post(`/plans/${id}/approve`),
    onSuccess: () => {
      message.success('Plan approved');
      queryClient.invalidateQueries({ queryKey: ['plans'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not approve plan'),
  });

  const lockMutation = useMutation({
    mutationFn: (id: string) => api.post(`/plans/${id}/lock`),
    onSuccess: () => {
      message.success('Plan locked');
      queryClient.invalidateQueries({ queryKey: ['plans'] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not lock plan'),
  });

  const dates = useMemo(() => {
    const startStr = '2026-12-20';
    const arr: string[] = [];
    const cur = new Date(`${startStr}T00:00:00Z`);
    for (let i = 0; i < 30; i++) {
      arr.push(cur.toISOString().slice(0, 10));
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return arr;
  }, []);

  const effPct = selectedPlan
    ? Math.round((selectedPlan.snapshot?.plannedEfficiency || 0) * 100)
    : 0;

  return (
    <div>
      {/* Header */}
      <div className="page-header" style={{ marginBottom: 16 }}>
        <div>
          <h2>Split-Pane Planner Studio</h2>
          <Typography.Text style={{ color: '#64748B' }}>
            Select an order in the queue, drag process blocks on the Gantt to reschedule, and inspect SMV / 4M readiness on the right.
          </Typography.Text>
        </div>
        <Segmented
          value={viewMode}
          onChange={(v) => setViewMode(v as 'line' | 'order')}
          options={[
            { value: 'line', label: 'Sewing Line' },
            { value: 'order', label: 'Order-wise' },
          ]}
        />
      </div>

      {/* 3-Column Studio Workspace */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(230px, 260px) minmax(0, 1fr) minmax(260px, 300px)',
          gap: 14,
          alignItems: 'start',
        }}
      >
        {/* LEFT PANE — Order Queue */}
        <Card
          className="stat-card"
          title={
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 13 }}>Order Queue</span>
              <Tag style={{ margin: 0, borderRadius: 999, fontSize: 11 }}>{filteredPlans.length}</Tag>
            </div>
          }
          bodyStyle={{ padding: 10 }}
        >
          <Input
            allowClear
            size="small"
            prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
            placeholder="Filter order / style..."
            value={queueSearch}
            onChange={(e) => setQueueSearch(e.target.value)}
            style={{ marginBottom: 10 }}
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 560, overflowY: 'auto' }}>
            {filteredPlans.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No matching orders" />
            ) : (
              filteredPlans.map((p: any) => {
                const isSelected = selectedPlan?._id === p._id;
                return (
                  <div
                    key={p._id}
                    onClick={() => setSelectedPlanId(p._id)}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      cursor: 'pointer',
                      border: isSelected ? '1.5px solid #3B82F6' : '1px solid #E2E8F0',
                      background: isSelected ? '#EFF6FF' : '#FFFFFF',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <Typography.Text strong style={{ fontSize: 13, color: '#0F172A' }}>
                        {p.orderId?.internalOrderNo}
                      </Typography.Text>
                      <Typography.Text style={{ fontSize: 11, color: '#64748B' }}>
                        v{p.versionNumber}
                      </Typography.Text>
                    </div>
                    <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
                      {p.orderId?.styleNo} · {p.orderId?.totalQuantity?.toLocaleString() || 0} pcs
                    </div>
                    <div style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>
                      {p.sewingPlan?.lineName || 'Unassigned'}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                      <StatusBadge status={p.deliveryForecast?.deliveryStatus} />
                      <StatusBadge status={p.status} />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </Card>

        {/* CENTER PANE — Draggable Gantt Timeline */}
        <Card
          className="stat-card"
          loading={isLoading}
          title={
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span style={{ fontSize: 13 }}>Sewing Line Gantt Timeline</span>
              <Space size={12} wrap style={{ fontSize: 11, fontWeight: 400, color: '#64748B' }}>
                {['CUT', 'PRT', 'SEW', 'WSH', 'FIN'].map((code) => {
                  const st = PROCESS_STYLES[code];
                  return (
                    <span key={code} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 2,
                          background: st.bg,
                          border: `1px solid ${st.border}`,
                          display: 'inline-block',
                        }}
                      />
                      {st.label}
                    </span>
                  );
                })}
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ width: 7, height: 7, transform: 'rotate(45deg)', background: '#F43F5E', display: 'inline-block' }} />
                  Ship
                </span>
              </Space>
            </div>
          }
          bodyStyle={{ padding: 0, overflowX: 'auto' }}
        >
          {filteredPlans.length === 0 ? (
            <div style={{ padding: 48 }}>
              <Empty description="No plans to display on the Gantt timeline." />
            </div>
          ) : (
            <table style={{ borderCollapse: 'collapse', width: 'max-content', minWidth: '100%' }}>
              <thead>
                <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
                  <th
                    style={{
                      position: 'sticky',
                      left: 0,
                      zIndex: 5,
                      background: '#F8FAFC',
                      padding: '10px 12px',
                      textAlign: 'left',
                      minWidth: 165,
                      fontSize: 11,
                      fontWeight: 600,
                      color: '#64748B',
                      borderRight: '1px solid #E2E8F0',
                    }}
                  >
                    {viewMode === 'line' ? 'Line / Order' : 'Order'}
                  </th>
                  {dates.map((d) => {
                    const dt = new Date(`${d}T00:00:00Z`);
                    const isSun = dt.getUTCDay() === 0;
                    return (
                      <th
                        key={d}
                        style={{
                          padding: '6px 3px',
                          minWidth: 40,
                          fontSize: 10,
                          fontWeight: 500,
                          textAlign: 'center',
                          background: isSun ? '#F1F5F9' : '#F8FAFC',
                          color: isSun ? '#94A3B8' : '#475569',
                          borderRight: '1px solid #EDF2F7',
                        }}
                      >
                        <div style={{ fontWeight: 600 }}>{d.slice(8)}</div>
                        <div style={{ fontSize: 9, opacity: 0.7 }}>{d.slice(5, 7)}</div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {filteredPlans.map((plan: any) => {
                  const isSelected = selectedPlan?._id === plan._id;
                  return (
                    <tr
                      key={plan._id}
                      onClick={() => setSelectedPlanId(plan._id)}
                      style={{
                        borderBottom: '1px solid #EDF2F7',
                        background: isSelected ? '#F8FAFF' : '#FFFFFF',
                        cursor: 'pointer',
                      }}
                    >
                      <td
                        style={{
                          position: 'sticky',
                          left: 0,
                          zIndex: 4,
                          background: isSelected ? '#EFF6FF' : '#FFFFFF',
                          padding: '10px 12px',
                          borderRight: '1px solid #E2E8F0',
                          borderLeft: isSelected ? '3px solid #3B82F6' : '3px solid transparent',
                        }}
                      >
                        <div style={{ fontWeight: 600, fontSize: 12, color: '#0F172A' }}>
                          {viewMode === 'line'
                            ? plan.sewingPlan?.lineName || 'Unassigned'
                            : plan.orderId?.internalOrderNo}
                        </div>
                        <div style={{ fontSize: 11, color: '#64748B' }}>
                          {viewMode === 'line'
                            ? `${plan.orderId?.internalOrderNo} · ${plan.orderId?.styleNo}`
                            : `${plan.orderId?.styleNo} · v${plan.versionNumber}`}
                        </div>
                      </td>

                      {dates.map((d) => {
                        const dt = new Date(`${d}T00:00:00Z`);
                        const isSun = dt.getUTCDay() === 0;
                        const blocksOnDay = (plan.processBlocks || []).filter(
                          (b: any) => d >= b.startDate && d <= b.endDate
                        );
                        const isShipDay = d === plan.deliveryForecast?.requiredShipmentDate;

                        return (
                          <td
                            key={d}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => {
                              e.stopPropagation();
                              if (dragPlanId === plan._id) {
                                setConfirmMove({ plan, newStartDate: d });
                                setDragPlanId(null);
                              }
                            }}
                            style={{
                              padding: 2,
                              verticalAlign: 'middle',
                              background: isSun ? '#F1F5F9' : isShipDay ? '#FFF1F2' : isSelected ? '#F8FAFF' : '#FFFFFF',
                              borderRight: '1px solid #F1F5F9',
                              height: 62,
                            }}
                          >
                            <Space direction="vertical" size={2} style={{ width: '100%' }}>
                              {blocksOnDay.map((b: any) => {
                                const st = PROCESS_STYLES[b.processCode] || {
                                  bg: '#EFF6FF',
                                  border: '#BFDBFE',
                                  text: '#1D4ED8',
                                };
                                const isStart = d === b.startDate;
                                return (
                                  <div
                                    key={b.processCode}
                                    draggable
                                    onDragStart={(e) => {
                                      e.stopPropagation();
                                      setDragPlanId(plan._id);
                                    }}
                                    title={`${b.processName}: ${b.startDate} → ${b.endDate} (Drag to shift)`}
                                    className="gantt-bar"
                                    style={{
                                      backgroundColor: st.bg,
                                      border: `1px solid ${st.border}`,
                                      color: st.text,
                                      padding: '2px 3px',
                                      fontSize: 9.5,
                                      textAlign: 'center',
                                    }}
                                  >
                                    {isStart ? b.processCode : '·'}
                                  </div>
                                );
                              })}
                              {isShipDay && (
                                <div style={{ display: 'flex', justifyContent: 'center' }} title={`Shipment: ${d}`}>
                                  <span style={{ width: 7, height: 7, transform: 'rotate(45deg)', background: '#F43F5E', display: 'inline-block' }} />
                                </div>
                              )}
                            </Space>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>

        {/* RIGHT PANE — SMV / 4M Inspector */}
        <Card
          className="stat-card"
          title={<span style={{ fontSize: 13 }}>Plan Inspector (SMV / 4M)</span>}
          bodyStyle={{ padding: 14 }}
        >
          {!selectedPlan ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Select an order to inspect" />
          ) : (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography.Text strong style={{ fontSize: 15, color: '#0F172A' }}>
                    {selectedPlan.orderId?.internalOrderNo}
                  </Typography.Text>
                  <StatusBadge status={selectedPlan.status} />
                </div>
                <Typography.Text style={{ fontSize: 12, color: '#64748B' }}>
                  {selectedPlan.orderId?.buyerName} · {selectedPlan.orderId?.styleNo} · v{selectedPlan.versionNumber}
                </Typography.Text>
              </div>

              {/* Capacity & SMV Snapshot Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div style={{ padding: 10, borderRadius: 8, background: '#F8FAFC', border: '1px solid #EDF2F7' }}>
                  <div style={{ fontSize: 11, color: '#64748B' }}><ClockCircleOutlined /> Garment SMV</div>
                  <div style={{ fontSize: 15, fontWeight: 600, color: '#0F172A', marginTop: 2 }}>
                    {selectedPlan.snapshot?.garmentSmv || '—'} min
                  </div>
                </div>
                <div style={{ padding: 10, borderRadius: 8, background: '#F8FAFC', border: '1px solid #EDF2F7' }}>
                  <div style={{ fontSize: 11, color: '#64748B' }}><ThunderboltOutlined /> Efficiency</div>
                  <div style={{ fontSize: 15, fontWeight: 600, color: '#0F172A', marginTop: 2 }}>
                    {effPct}%
                  </div>
                </div>
                <div style={{ padding: 10, borderRadius: 8, background: '#F8FAFC', border: '1px solid #EDF2F7' }}>
                  <div style={{ fontSize: 11, color: '#64748B' }}><TeamOutlined /> Operators</div>
                  <div style={{ fontSize: 15, fontWeight: 600, color: '#0F172A', marginTop: 2 }}>
                    {selectedPlan.snapshot?.assignedOperators || 0}
                  </div>
                </div>
                <div style={{ padding: 10, borderRadius: 8, background: '#EFF6FF', border: '1px solid #BFDBFE' }}>
                  <div style={{ fontSize: 11, color: '#1D4ED8' }}>Daily Capacity</div>
                  <div style={{ fontSize: 15, fontWeight: 600, color: '#1D4ED8', marginTop: 2 }}>
                    {selectedPlan.sewingPlan?.dailyCapacityPcs || 0} pcs
                  </div>
                </div>
              </div>

              {/* Delivery Forecast */}
              <div style={{ padding: 10, borderRadius: 8, border: '1px solid #E2E8F0', background: '#FFFFFF' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: '#334155' }}>Delivery Forecast</span>
                  <StatusBadge status={selectedPlan.deliveryForecast?.deliveryStatus} />
                </div>
                <div style={{ fontSize: 12, color: '#475569', display: 'flex', justifyContent: 'space-between' }}>
                  <span>Forecast End</span>
                  <strong>{selectedPlan.deliveryForecast?.forecastCompletionDate}</strong>
                </div>
                <div style={{ fontSize: 12, color: '#475569', display: 'flex', justifyContent: 'space-between', marginTop: 3 }}>
                  <span>Shipment Date</span>
                  <strong>{selectedPlan.deliveryForecast?.requiredShipmentDate}</strong>
                </div>
                <div style={{ fontSize: 12, color: '#475569', display: 'flex', justifyContent: 'space-between', marginTop: 3 }}>
                  <span>Buffer</span>
                  <strong>{selectedPlan.deliveryForecast?.bufferWorkingDays ?? 0} working days</strong>
                </div>
              </div>

              <Divider style={{ margin: '2px 0' }} />

              {/* 4M Readiness Checklist */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: '#334155' }}>4M Readiness Check</span>
                  <StatusBadge status={selectedPlan.readiness?.overallStatus} />
                </div>
                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                  {[
                    ['Manpower', selectedPlan.readiness?.manpower],
                    ['Machine', selectedPlan.readiness?.machine],
                    ['Material', selectedPlan.readiness?.material],
                    ['Method', selectedPlan.readiness?.method],
                  ].map(([label, obj]: any) => (
                    <div
                      key={label}
                      style={{
                        padding: '7px 10px',
                        borderRadius: 8,
                        border: '1px solid #EDF2F7',
                        background: '#F8FAFC',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: '#1E293B' }}>{label}</span>
                        <StatusBadge status={obj?.status || 'Pending Approval'} />
                      </div>
                      <div style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>
                        {obj?.details || '—'}
                      </div>
                    </div>
                  ))}
                </Space>
              </div>

              {/* Action Buttons */}
              {canControl && (
                <Space style={{ width: '100%', paddingTop: 4 }} direction="vertical" size={8}>
                  {selectedPlan.status === 'Draft' && (
                    <Popconfirm
                      title="Approve this plan version?"
                      onConfirm={() => approveMutation.mutate(selectedPlan._id)}
                      okText="Approve"
                    >
                      <Button type="primary" block icon={<CheckOutlined />}>
                        Approve Plan v{selectedPlan.versionNumber}
                      </Button>
                    </Popconfirm>
                  )}
                  {selectedPlan.status === 'Approved' && (
                    <Popconfirm
                      title="Lock this approved plan?"
                      onConfirm={() => lockMutation.mutate(selectedPlan._id)}
                      okText="Lock"
                    >
                      <Button type="primary" block icon={<LockOutlined />}>
                        Lock Plan v{selectedPlan.versionNumber}
                      </Button>
                    </Popconfirm>
                  )}
                </Space>
              )}
            </Space>
          )}
        </Card>
      </div>

      {/* Reschedule Confirmation Modal */}
      <Modal
        title="Confirm Schedule Revision"
        open={confirmMove !== null}
        onCancel={() => setConfirmMove(null)}
        onOk={() =>
          confirmMove &&
          rescheduleMutation.mutate({
            id: confirmMove.plan._id,
            newStartDate: confirmMove.newStartDate,
            reason,
          })
        }
        okText="Create New Draft Version"
      >
        <p style={{ color: '#334155' }}>
          Reschedule <strong>{confirmMove?.plan?.planId}</strong> to start on{' '}
          <strong>{confirmMove?.newStartDate}</strong>? The previous version remains preserved in history.
        </p>
        <Input.TextArea
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Reason for schedule change"
        />
      </Modal>
    </div>
  );
};
