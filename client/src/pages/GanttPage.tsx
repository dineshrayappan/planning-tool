import React, { useEffect, useMemo, useState } from 'react';
import {
  Typography,
  Space,
  Modal,
  Drawer,
  Input,
  message,
  Empty,
  Segmented,
  Button,
  Popconfirm,
  Divider,
  Tag,
  Tooltip,
  Spin,
} from 'antd';
import {
  CheckOutlined,
  LockOutlined,
  SearchOutlined,
  ClockCircleOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  UnorderedListOutlined,
  EyeOutlined,
  AppstoreOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';

// Compact Industrial Teal ERP palette
const TEAL = '#0F4C5C';
const TEAL_LIGHT = '#E6F2F5';
const TEAL_BORDER = '#B5D2D9';

const PROCESS_STYLES: Record<string, { bg: string; border: string; text: string; label: string }> = {
  CUT: { bg: '#E0F2F1', border: '#0F766E', text: '#0F4C5C', label: 'Cutting' },
  PRT: { bg: '#EDE9FE', border: '#6D28D9', text: '#4C1D95', label: 'Print / VAP' },
  EMB: { bg: '#FCE7F3', border: '#BE185D', text: '#831843', label: 'Embroidery' },
  SEW: { bg: '#0F4C5C', border: '#0B3A46', text: '#FFFFFF', label: 'Sewing' },
  WSH: { bg: '#E0F2FE', border: '#0369A1', text: '#0C4A6E', label: 'Washing' },
  FIN: { bg: '#DCFCE7', border: '#15803D', text: '#14532D', label: 'Finishing' },
  PCK: { bg: '#D1FAE5', border: '#047857', text: '#064E3B', label: 'Packing' },
};

const DOW_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MON_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const GanttPage: React.FC = () => {
  const { selectedFactoryId, user } = useAuth();
  const queryClient = useQueryClient();
  const canControl = user?.role === 'Admin' || user?.role === 'PPC Manager';

  const [viewMode, setViewMode] = useState<'line' | 'order'>('line');
  const [queueSearch, setQueueSearch] = useState('');
  const [queueStatus, setQueueStatus] = useState<'All' | 'Draft' | 'Approved' | 'Locked'>('All');
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [queueDrawerOpen, setQueueDrawerOpen] = useState(false);
  const [inspectorDrawerOpen, setInspectorDrawerOpen] = useState(false);
  const [dragPlanId, setDragPlanId] = useState<string | null>(null);
  const [confirmMove, setConfirmMove] = useState<{ plan: any; newStartDate: string } | null>(null);
  const [reason, setReason] = useState('Adjusted schedule in Planner Studio');

  const { data: plans = [], isLoading } = useQuery({
    queryKey: ['plans', selectedFactoryId],
    queryFn: async () =>
      (await api.get('/plans', { params: { factoryId: selectedFactoryId || undefined } })).data,
  });

  useEffect(() => {
    if (plans.length > 0 && (!selectedPlanId || !plans.some((p: any) => p._id === selectedPlanId))) {
      setSelectedPlanId(plans[0]._id);
    }
  }, [plans, selectedPlanId]);

  const filteredPlans = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return plans.filter((p: any) => {
      if (queueStatus !== 'All' && p.status !== queueStatus) return false;
      if (!q) return true;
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
  }, [plans, queueSearch, queueStatus]);

  const selectedPlan = useMemo(
    () => plans.find((p: any) => p._id === selectedPlanId) || filteredPlans[0] || null,
    [plans, filteredPlans, selectedPlanId]
  );

  // Compact Industrial ERP KPI Ribbon Metrics
  const kpis = useMemo(() => {
    const activeLines = new Set(plans.map((p: any) => p.sewingPlan?.lineName).filter(Boolean)).size;
    const totalQty = plans.reduce((s: number, p: any) => s + (Number(p.orderId?.totalQuantity) || 0), 0);
    const delayed = plans.filter((p: any) =>
      /delay|late|risk|critical/i.test(String(p.deliveryForecast?.deliveryStatus || ''))
    ).length;
    const onTime = plans.length - delayed;
    const drafts = plans.filter((p: any) => p.status === 'Draft').length;
    const approved = plans.filter((p: any) => p.status === 'Approved').length;
    const locked = plans.filter((p: any) => p.status === 'Locked').length;
    return { activeLines, totalQty, delayed, onTime, drafts, approved, locked };
  }, [plans]);

  const rescheduleMutation = useMutation({
    mutationFn: (payload: { id: string; newStartDate: string; reason: string }) =>
      api.post(`/plans/${payload.id}/reschedule`, {
        newStartDate: payload.newStartDate,
        reason: payload.reason,
      }),
    onSuccess: (res) => {
      message.success(`Created revised version: ${res.data.planId} v${res.data.versionNumber}`);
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

  // Dynamic date window covering all process blocks & shipment dates (32–60 days)
  const dates = useMemo(() => {
    const allDates: string[] = [];
    for (const p of plans) {
      for (const b of p.processBlocks || []) {
        if (b.startDate) allDates.push(String(b.startDate).slice(0, 10));
        if (b.endDate) allDates.push(String(b.endDate).slice(0, 10));
      }
      if (p.deliveryForecast?.requiredShipmentDate) {
        allDates.push(String(p.deliveryForecast.requiredShipmentDate).slice(0, 10));
      }
    }
    allDates.sort();
    const todayIso = new Date().toISOString().slice(0, 10);
    const startStr = allDates[0] || todayIso;
    const endStr = allDates[allDates.length - 1] || startStr;
    const startDt = new Date(`${startStr}T00:00:00Z`);
    startDt.setUTCDate(startDt.getUTCDate() - 2);
    const endDt = new Date(`${endStr}T00:00:00Z`);
    const span = Math.ceil((endDt.getTime() - startDt.getTime()) / 86400000) + 5;
    const totalDays = Math.min(60, Math.max(32, span));
    const arr: Array<{ iso: string; dow: string; day: string; mon: string; isSun: boolean }> = [];
    const cur = new Date(startDt.getTime());
    for (let i = 0; i < totalDays; i++) {
      const iso = cur.toISOString().slice(0, 10);
      arr.push({
        iso,
        dow: DOW_SHORT[cur.getUTCDay()],
        day: String(cur.getUTCDate()),
        mon: MON_SHORT[cur.getUTCMonth()],
        isSun: cur.getUTCDay() === 0,
      });
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return arr;
  }, [plans]);

  const COL_W = 42;
  const effPct = selectedPlan
    ? Math.round((selectedPlan.snapshot?.plannedEfficiency || 0) * 100)
    : 0;
  const tabular: React.CSSProperties = { fontVariantNumeric: 'tabular-nums' };

  return (
    <div
      style={{
        background: '#F4F6F8',
        border: '1px solid #CBD5E1',
        borderRadius: 8,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* 1. Deep Slate-Teal ERP Header Bar (#0F4C5C) */}
      <div
        style={{
          background: TEAL,
          color: '#FFFFFF',
          padding: '10px 16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <Space size={10} align="center">
          <div
            style={{
              width: 30,
              height: 30,
              borderRadius: 6,
              background: 'rgba(255,255,255,0.14)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <AppstoreOutlined style={{ fontSize: 15, color: '#FFFFFF' }} />
          </div>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: '0.03em', lineHeight: 1.2 }}>
              PLANNER STUDIO
            </div>
            <div style={{ fontSize: 11, color: '#CBE1E7', lineHeight: 1.2 }}>
              High-Density Multi-Stage Process Schedule · Click bar to inspect · Drag to revise
            </div>
          </div>
        </Space>

        <Space wrap size={8}>
          <Button
            size="small"
            icon={<UnorderedListOutlined />}
            onClick={() => setQueueDrawerOpen(true)}
            style={{
              background: 'rgba(255,255,255,0.12)',
              borderColor: 'rgba(255,255,255,0.28)',
              color: '#FFFFFF',
              fontWeight: 600,
            }}
          >
            Order Queue ({filteredPlans.length})
          </Button>
          <Button
            size="small"
            icon={<EyeOutlined />}
            disabled={!selectedPlan}
            onClick={() => setInspectorDrawerOpen(true)}
            style={{
              background: selectedPlan ? '#FFFFFF' : 'rgba(255,255,255,0.12)',
              borderColor: '#FFFFFF',
              color: selectedPlan ? TEAL : '#CBE1E7',
              fontWeight: 700,
            }}
          >
            {selectedPlan
              ? `Inspector · ${selectedPlan.orderId?.internalOrderNo || ''}`
              : 'Plan Inspector'}
          </Button>
          <Segmented
            size="small"
            value={viewMode}
            onChange={(v) => setViewMode(v as 'line' | 'order')}
            options={[
              { value: 'line', label: 'Line View' },
              { value: 'order', label: 'Order View' },
            ]}
          />
        </Space>
      </div>

      {/* 2. Sticky Compact ERP KPI Summary Ribbon */}
      <div
        style={{
          background: '#FFFFFF',
          borderBottom: '1px solid #CBD5E1',
          padding: '8px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'center', ...tabular }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: '#64748B', letterSpacing: '0.05em' }}>ACTIVE LINES</span>
            <strong style={{ fontSize: 14, color: TEAL }}>{kpis.activeLines}</strong>
          </div>
          <div style={{ width: 1, height: 18, background: '#E2E8F0' }} />
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: '#64748B', letterSpacing: '0.05em' }}>TOTAL PLANS</span>
            <strong style={{ fontSize: 14, color: '#0F172A' }}>{plans.length}</strong>
          </div>
          <div style={{ width: 1, height: 18, background: '#E2E8F0' }} />
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: '#64748B', letterSpacing: '0.05em' }}>PLANNED QTY</span>
            <strong style={{ fontSize: 14, color: '#0F172A' }}>{kpis.totalQty.toLocaleString()} pcs</strong>
          </div>
          <div style={{ width: 1, height: 18, background: '#E2E8F0' }} />
          <Space size={6}>
            <Tag color="success" style={{ margin: 0, fontSize: 10.5, fontWeight: 600 }}>On-Time: {kpis.onTime}</Tag>
            <Tag color={kpis.delayed > 0 ? 'error' : 'default'} style={{ margin: 0, fontSize: 10.5, fontWeight: 600 }}>
              At Risk: {kpis.delayed}
            </Tag>
            <Tag style={{ margin: 0, fontSize: 10.5 }}>Draft: {kpis.drafts}</Tag>
            <Tag color="blue" style={{ margin: 0, fontSize: 10.5 }}>Appr: {kpis.approved}</Tag>
            <Tag color="cyan" style={{ margin: 0, fontSize: 10.5 }}>Locked: {kpis.locked}</Tag>
          </Space>
        </div>

        {/* Compact Stage Legend */}
        <Space size={10} wrap style={{ fontSize: 10.5, color: '#475569' }}>
          {['CUT', 'PRT', 'EMB', 'SEW', 'WSH', 'FIN'].map((code) => {
            const st = PROCESS_STYLES[code];
            return (
              <span key={code} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <span
                  style={{
                    width: 10,
                    height: 10,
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
            <span style={{ width: 7, height: 7, transform: 'rotate(45deg)', background: '#BE123C', display: 'inline-block' }} />
            Ship
          </span>
        </Space>
      </div>

      {/* 3. High-Density Full-Width Industrial ERP Gantt Grid */}
      <div style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: '72vh', background: '#FFFFFF' }}>
        {isLoading ? (
          <div style={{ textAlign: 'center', padding: 64 }}>
            <Spin size="large" tip="Loading ERP schedule grid..." />
          </div>
        ) : filteredPlans.length === 0 ? (
          <div style={{ padding: 56 }}>
            <Empty description="No plans to display. Save a Sewing Plan in Planning Management to populate Planner Studio." />
          </div>
        ) : (
          <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: 'max-content', minWidth: '100%' }}>
            <thead>
              <tr>
                <th
                  style={{
                    position: 'sticky',
                    left: 0,
                    top: 0,
                    zIndex: 10,
                    background: '#EEF2F4',
                    borderBottom: '2px solid #0F4C5C',
                    borderRight: '2px solid #CBD5E1',
                    padding: '6px 12px',
                    textAlign: 'left',
                    minWidth: 230,
                    width: 230,
                    fontSize: 10.5,
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                    color: '#1E293B',
                    boxSizing: 'border-box',
                  }}
                >
                  {viewMode === 'line' ? 'LINE / ORDER / STYLE' : 'ORDER / STYLE / BUYER'}
                </th>
                <th
                  style={{
                    position: 'sticky',
                    left: 230,
                    top: 0,
                    zIndex: 10,
                    background: '#EEF2F4',
                    borderBottom: '2px solid #0F4C5C',
                    borderRight: '2px solid #CBD5E1',
                    padding: '6px 6px',
                    textAlign: 'center',
                    minWidth: 68,
                    width: 68,
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                    color: '#1E293B',
                    boxSizing: 'border-box',
                  }}
                >
                  QTY
                </th>
                <th
                  style={{
                    position: 'sticky',
                    left: 298,
                    top: 0,
                    zIndex: 10,
                    background: '#EEF2F4',
                    borderBottom: '2px solid #0F4C5C',
                    borderRight: '2px solid #94A3B8',
                    padding: '6px 5px',
                    textAlign: 'center',
                    minWidth: 52,
                    width: 52,
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                    color: '#1E293B',
                    boxSizing: 'border-box',
                  }}
                >
                  SMV
                </th>
                {dates.map((d) => (
                  <th
                    key={d.iso}
                    style={{
                      position: 'sticky',
                      top: 0,
                      zIndex: 6,
                      padding: '4px 1px',
                      width: COL_W,
                      minWidth: COL_W,
                      fontSize: 9.5,
                      textAlign: 'center',
                      background: d.isSun ? '#F1F5F9' : '#EEF2F4',
                      color: d.isSun ? '#BE123C' : '#334155',
                      borderBottom: '2px solid #0F4C5C',
                      borderRight: '1px solid #CBD5E1',
                      lineHeight: 1.2,
                      boxSizing: 'border-box',
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: 8.5, opacity: 0.78 }}>{d.dow}</div>
                    <div style={{ fontWeight: 700, fontSize: 11 }}>{d.day}</div>
                    <div style={{ fontSize: 8.5, opacity: 0.75 }}>{d.mon}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredPlans.map((plan: any, rowIdx: number) => {
                const isSelected = selectedPlan?._id === plan._id;
                const blocks: any[] = plan.processBlocks || [];
                const zebraBg = isSelected ? TEAL_LIGHT : rowIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
                const rowHeight = Math.max(46, blocks.length * 19 + 14);
                const qty = Number(plan.orderId?.totalQuantity) || 0;
                const smv = Number(plan.snapshot?.garmentSmv) || 0;

                return (
                  <tr
                    key={plan._id}
                    onClick={() => {
                      setSelectedPlanId(plan._id);
                      setInspectorDrawerOpen(true);
                    }}
                    style={{
                      background: zebraBg,
                      cursor: 'pointer',
                      height: rowHeight,
                    }}
                  >
                    {/* Sticky Line / Order Cell */}
                    <td
                      style={{
                        position: 'sticky',
                        left: 0,
                        zIndex: 5,
                        background: zebraBg,
                        padding: '5px 10px',
                        borderBottom: '1px solid #CBD5E1',
                        borderRight: '2px solid #CBD5E1',
                        borderLeft: isSelected ? `3px solid ${TEAL}` : '3px solid transparent',
                        verticalAlign: 'middle',
                        boxSizing: 'border-box',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontWeight: 700, fontSize: 11.5, color: '#0F172A', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {viewMode === 'line'
                            ? plan.sewingPlan?.lineName || 'Unassigned'
                            : plan.orderId?.internalOrderNo}
                        </span>
                        <span style={{ fontSize: 9.5, fontWeight: 700, color: TEAL, background: '#E6F2F5', padding: '1px 5px', borderRadius: 3 }}>
                          v{plan.versionNumber}
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 2 }}>
                        <span style={{ fontSize: 10.5, color: '#475569', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {viewMode === 'line'
                            ? `${plan.orderId?.internalOrderNo} · ${plan.orderId?.styleNo}`
                            : `${plan.orderId?.styleNo} · ${plan.orderId?.buyerName || ''}`}
                        </span>
                        <StatusBadge status={plan.status} />
                      </div>
                    </td>

                    {/* Sticky Qty Cell */}
                    <td
                      style={{
                        position: 'sticky',
                        left: 230,
                        zIndex: 5,
                        background: zebraBg,
                        borderBottom: '1px solid #CBD5E1',
                        borderRight: '2px solid #CBD5E1',
                        padding: '4px 5px',
                        textAlign: 'right',
                        fontSize: 11,
                        fontWeight: 700,
                        color: '#0F172A',
                        ...tabular,
                        boxSizing: 'border-box',
                      }}
                    >
                      {qty > 0 ? qty.toLocaleString() : '—'}
                    </td>

                    {/* Sticky SMV Cell */}
                    <td
                      style={{
                        position: 'sticky',
                        left: 298,
                        zIndex: 5,
                        background: zebraBg,
                        borderBottom: '1px solid #CBD5E1',
                        borderRight: '2px solid #94A3B8',
                        padding: '4px 4px',
                        textAlign: 'center',
                        fontSize: 10.5,
                        fontWeight: 600,
                        color: '#334155',
                        ...tabular,
                        boxSizing: 'border-box',
                      }}
                    >
                      {smv > 0 ? smv.toFixed(2) : '—'}
                    </td>

                    {/* Timeline Day Cells */}
                    {dates.map((d) => {
                      const isShipDay = d.iso === plan.deliveryForecast?.requiredShipmentDate;
                      const blocksStartingHere = blocks.filter((b: any) => b.startDate === d.iso);

                      return (
                        <td
                          key={d.iso}
                          onDragOver={(e) => {
                            if (!d.isSun) e.preventDefault();
                          }}
                          onDrop={(e) => {
                            e.stopPropagation();
                            if (!d.isSun && dragPlanId === plan._id) {
                              setConfirmMove({ plan, newStartDate: d.iso });
                              setDragPlanId(null);
                            }
                          }}
                          style={{
                            position: 'relative',
                            padding: 0,
                            borderBottom: '1px solid #CBD5E1',
                            borderRight: '1px solid #E2E8F0',
                            background: d.isSun
                              ? 'repeating-linear-gradient(-45deg, #F1F5F9, #F1F5F9 3px, #E2E8F0 3px, #E2E8F0 5px)'
                              : isShipDay
                              ? '#FFF1F2'
                              : zebraBg,
                            verticalAlign: 'middle',
                          }}
                        >
                          {blocksStartingHere.map((b: any) => {
                            const bIdx = blocks.indexOf(b);
                            const startIdx = dates.findIndex((x) => x.iso === b.startDate);
                            const endIdx = dates.findIndex((x) => x.iso === b.endDate);
                            const spanCols = Math.max(
                              1,
                              endIdx >= startIdx ? endIdx - startIdx + 1 : dates.length - startIdx
                            );
                            const st = PROCESS_STYLES[b.processCode] || {
                              bg: '#E6F2F5',
                              border: TEAL,
                              text: TEAL,
                              label: b.processName,
                            };

                            return (
                              <Tooltip
                                key={b.processCode}
                                title={`${b.processName}: ${b.startDate} → ${b.endDate} (Drag to reschedule · Click to inspect)`}
                              >
                                <div
                                  draggable
                                  onDragStart={(e) => {
                                    e.stopPropagation();
                                    setDragPlanId(plan._id);
                                  }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedPlanId(plan._id);
                                    setInspectorDrawerOpen(true);
                                  }}
                                  style={{
                                    position: 'absolute',
                                    top: 7 + bIdx * 19,
                                    left: 1,
                                    width: spanCols * COL_W - 2,
                                    height: 16,
                                    borderRadius: 3,
                                    background: st.bg,
                                    border: `1px solid ${st.border}`,
                                    color: st.text,
                                    fontSize: 9.5,
                                    fontWeight: 700,
                                    padding: '0 5px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    zIndex: 4,
                                    cursor: 'grab',
                                  }}
                                >
                                  {b.processCode} · {b.startDate.slice(8)}/{b.startDate.slice(5, 7)}→{b.endDate.slice(8)}/{b.endDate.slice(5, 7)}
                                </div>
                              </Tooltip>
                            );
                          })}

                          {isShipDay && (
                            <Tooltip title={`Shipment Date: ${d.iso}`}>
                              <div
                                style={{
                                  position: 'absolute',
                                  top: 3,
                                  right: 3,
                                  width: 7,
                                  height: 7,
                                  transform: 'rotate(45deg)',
                                  background: '#BE123C',
                                  zIndex: 5,
                                }}
                              />
                            </Tooltip>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* 4. Compact Bottom ERP Status Bar */}
      <div
        style={{
          background: '#EEF2F4',
          borderTop: '1px solid #CBD5E1',
          padding: '5px 16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: 10.5,
          color: '#475569',
          ...tabular,
        }}
      >
        <span>
          ERP Schedule Grid · Showing <strong>{filteredPlans.length}</strong> of <strong>{plans.length}</strong> plan(s)
          {selectedPlan ? ` · Selected: ${selectedPlan.orderId?.internalOrderNo} (${selectedPlan.orderId?.styleNo})` : ''}
        </span>
        <span>Window: {dates[0]?.iso || '—'} → {dates[dates.length - 1]?.iso || '—'} ({dates.length} days)</span>
      </div>

      {/* Slide-Over ORDER QUEUE Drawer */}
      <Drawer
        title={
          <Space>
            <UnorderedListOutlined style={{ color: '#FFFFFF' }} />
            <span style={{ color: '#FFFFFF' }}>Order Queue ({filteredPlans.length})</span>
          </Space>
        }
        styles={{ header: { background: TEAL, borderBottom: 'none' } }}
        closeIcon={<span style={{ color: '#FFFFFF', fontSize: 16 }}>×</span>}
        placement="left"
        width={420}
        open={queueDrawerOpen}
        onClose={() => setQueueDrawerOpen(false)}
      >
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Input
            allowClear
            size="small"
            prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
            placeholder="Filter order no, style, buyer, line..."
            value={queueSearch}
            onChange={(e) => setQueueSearch(e.target.value)}
          />
          <Segmented
            block
            size="small"
            value={queueStatus}
            onChange={(v) => setQueueStatus(v as any)}
            options={['All', 'Draft', 'Approved', 'Locked']}
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filteredPlans.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No matching orders" />
            ) : (
              filteredPlans.map((p: any) => {
                const isSelected = selectedPlan?._id === p._id;
                return (
                  <div
                    key={p._id}
                    onClick={() => {
                      setSelectedPlanId(p._id);
                      setQueueDrawerOpen(false);
                      setInspectorDrawerOpen(true);
                    }}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 6,
                      cursor: 'pointer',
                      border: isSelected ? `1.5px solid ${TEAL}` : '1px solid #CBD5E1',
                      background: isSelected ? TEAL_LIGHT : '#FFFFFF',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 12.5, color: '#0F172A' }}>{p.orderId?.internalOrderNo}</strong>
                      <Tag style={{ margin: 0, fontSize: 10 }}>v{p.versionNumber}</Tag>
                    </div>
                    <div style={{ fontSize: 11.5, color: '#334155', marginTop: 2, ...tabular }}>
                      <strong>{p.orderId?.styleNo}</strong> · {p.orderId?.buyerName} · {Number(p.orderId?.totalQuantity || 0).toLocaleString()} pcs
                    </div>
                    <div style={{ fontSize: 10.5, color: '#64748B', marginTop: 2 }}>
                      Line: {p.sewingPlan?.lineName || 'Unassigned'} · Ship: {p.deliveryForecast?.requiredShipmentDate || '—'}
                    </div>
                    <div style={{ display: 'flex', gap: 5, marginTop: 6, flexWrap: 'wrap' }}>
                      <StatusBadge status={p.deliveryForecast?.deliveryStatus} />
                      <StatusBadge status={p.status} />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </Space>
      </Drawer>

      {/* Slide-Over PLAN INSPECTOR Drawer */}
      <Drawer
        title={
          <Space>
            <EyeOutlined style={{ color: '#FFFFFF' }} />
            <span style={{ color: '#FFFFFF' }}>
              {selectedPlan ? `Plan Inspector · ${selectedPlan.orderId?.internalOrderNo}` : 'Plan Inspector'}
            </span>
          </Space>
        }
        styles={{ header: { background: TEAL, borderBottom: 'none' } }}
        closeIcon={<span style={{ color: '#FFFFFF', fontSize: 16 }}>×</span>}
        placement="right"
        width={430}
        open={inspectorDrawerOpen}
        onClose={() => setInspectorDrawerOpen(false)}
      >
        {!selectedPlan ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Select an order to inspect" />
        ) : (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div style={{ paddingBottom: 8, borderBottom: '1px solid #E2E8F0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography.Text strong style={{ fontSize: 15, color: '#0F172A' }}>
                  {selectedPlan.orderId?.internalOrderNo}
                </Typography.Text>
                <StatusBadge status={selectedPlan.status} />
              </div>
              <Typography.Text style={{ fontSize: 12, color: '#475569' }}>
                {selectedPlan.orderId?.buyerName} · {selectedPlan.orderId?.styleNo} · v{selectedPlan.versionNumber}
              </Typography.Text>
            </div>

            {/* Compact ERP Metric Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, ...tabular }}>
              <div style={{ padding: 10, borderRadius: 6, background: '#F4F6F8', border: '1px solid #CBD5E1' }}>
                <div style={{ fontSize: 10.5, color: '#64748B' }}><ClockCircleOutlined /> Garment SMV</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#0F172A', marginTop: 1 }}>
                  {selectedPlan.snapshot?.garmentSmv || '—'} min
                </div>
              </div>
              <div style={{ padding: 10, borderRadius: 6, background: '#F4F6F8', border: '1px solid #CBD5E1' }}>
                <div style={{ fontSize: 10.5, color: '#64748B' }}><ThunderboltOutlined /> Efficiency</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#0F172A', marginTop: 1 }}>
                  {effPct}%
                </div>
              </div>
              <div style={{ padding: 10, borderRadius: 6, background: '#F4F6F8', border: '1px solid #CBD5E1' }}>
                <div style={{ fontSize: 10.5, color: '#64748B' }}><TeamOutlined /> Operators</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#0F172A', marginTop: 1 }}>
                  {selectedPlan.snapshot?.assignedOperators || 0}
                </div>
              </div>
              <div style={{ padding: 10, borderRadius: 6, background: TEAL_LIGHT, border: `1px solid ${TEAL_BORDER}` }}>
                <div style={{ fontSize: 10.5, color: TEAL, fontWeight: 600 }}>Daily Capacity</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: TEAL, marginTop: 1 }}>
                  {selectedPlan.sewingPlan?.dailyCapacityPcs || 0} pcs
                </div>
              </div>
            </div>

            {/* Delivery Forecast */}
            <div style={{ padding: 10, borderRadius: 6, border: '1px solid #CBD5E1', background: '#FFFFFF', ...tabular }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#1E293B' }}>Delivery Forecast</span>
                <StatusBadge status={selectedPlan.deliveryForecast?.deliveryStatus} />
              </div>
              <div style={{ fontSize: 12, color: '#475569', display: 'flex', justifyContent: 'space-between' }}>
                <span>Forecast End</span>
                <strong>{selectedPlan.deliveryForecast?.forecastCompletionDate || '—'}</strong>
              </div>
              <div style={{ fontSize: 12, color: '#475569', display: 'flex', justifyContent: 'space-between', marginTop: 3 }}>
                <span>Shipment Date</span>
                <strong>{selectedPlan.deliveryForecast?.requiredShipmentDate || '—'}</strong>
              </div>
              <div style={{ fontSize: 12, color: '#475569', display: 'flex', justifyContent: 'space-between', marginTop: 3 }}>
                <span>Buffer</span>
                <strong>{selectedPlan.deliveryForecast?.bufferWorkingDays ?? 0} working days</strong>
              </div>
            </div>

            {/* Process Stages */}
            <div>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: '#334155', display: 'block', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Process Stages
              </span>
              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                {(selectedPlan.processBlocks || []).map((b: any) => {
                  const st = PROCESS_STYLES[b.processCode] || { bg: '#F4F6F8', border: '#CBD5E1', text: '#0F172A' };
                  return (
                    <div
                      key={b.processCode}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '5px 9px',
                        borderRadius: 4,
                        background: st.bg,
                        border: `1px solid ${st.border}`,
                        color: st.text,
                        fontSize: 11.5,
                        ...tabular,
                      }}
                    >
                      <strong>{b.processName || b.processCode}</strong>
                      <span>{b.startDate} → {b.endDate}</span>
                    </div>
                  );
                })}
              </Space>
            </div>

            <Divider style={{ margin: '2px 0' }} />

            {/* 4M Readiness Checklist */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  4M Readiness Check
                </span>
                <StatusBadge status={selectedPlan.readiness?.overallStatus} />
              </div>
              <Space direction="vertical" size={5} style={{ width: '100%' }}>
                {[
                  ['Manpower', selectedPlan.readiness?.manpower],
                  ['Machine', selectedPlan.readiness?.machine],
                  ['Material', selectedPlan.readiness?.material],
                  ['Method', selectedPlan.readiness?.method],
                ].map(([label, obj]: any) => (
                  <div
                    key={label}
                    style={{
                      padding: '6px 10px',
                      borderRadius: 5,
                      border: '1px solid #CBD5E1',
                      background: '#F4F6F8',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: '#1E293B' }}>{label}</span>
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
              <Space style={{ width: '100%', paddingTop: 4 }} direction="vertical" size={6}>
                {selectedPlan.status === 'Draft' && (
                  <Popconfirm
                    title="Approve this plan version?"
                    onConfirm={() => approveMutation.mutate(selectedPlan._id)}
                    okText="Approve"
                  >
                    <Button type="primary" block style={{ background: TEAL, borderColor: TEAL }} icon={<CheckOutlined />}>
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
                    <Button type="primary" block style={{ background: TEAL, borderColor: TEAL }} icon={<LockOutlined />}>
                      Lock Plan v{selectedPlan.versionNumber}
                    </Button>
                  </Popconfirm>
                )}
              </Space>
            )}
          </Space>
        )}
      </Drawer>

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
        okButtonProps={{ style: { background: TEAL, borderColor: TEAL } }}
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
