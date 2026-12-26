import React, { useMemo, useState } from 'react';
import {
  Card,
  Input,
  InputNumber,
  Button,
  Space,
  Tag,
  Modal,
  Select,
  Typography,
  Spin,
  message,
  Popconfirm,
} from 'antd';
import {
  SearchOutlined,
  ThunderboltOutlined,
  DeleteOutlined,
  SaveOutlined,
  ScissorOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';

const DARK_STYLE_PALETTE = [
  '#1E3A8A', '#065F46', '#581C87', '#7C2D12',
  '#155E75', '#831843', '#312E81', '#14532D',
  '#713F12', '#1F2937', '#4C1D95', '#0C4A6E',
  '#881337', '#365314', '#3F3F46', '#6B21A8',
];

function getStyleDarkColor(styleKey: string): string {
  const s = String(styleKey || 'default').toUpperCase();
  let hash = 0;
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  return DARK_STYLE_PALETTE[hash % DARK_STYLE_PALETTE.length];
}

export const CuttingBoardPage: React.FC = () => {
  const { selectedFactoryId } = useAuth();
  const queryClient = useQueryClient();

  const [dockSearch, setDockSearch] = useState('');
  const [dragOrder, setDragOrder] = useState<any | null>(null);
  const [editingBar, setEditingBar] = useState<any | null>(null);
  const [tableRates, setTableRates] = useState<Record<string, number>>({});

  const { data, isLoading } = useQuery({
    queryKey: ['cutting-board', selectedFactoryId],
    queryFn: async () =>
      (
        await api.get('/planning-management/cutting-board', {
          params: { factoryId: selectedFactoryId || undefined },
        })
      ).data,
  });

  const tables: any[] = data?.tables || [];
  const dockOrders: any[] = data?.dockOrders || [];
  const scheduledBars: any[] = data?.scheduledBars || [];

  const filteredDock = useMemo(() => {
    const q = dockSearch.trim().toLowerCase();
    if (!q) return dockOrders;
    return dockOrders.filter((o) =>
      [o.styleNo, o.internalOrderNo, o.buyerName].filter(Boolean).join(' ').toLowerCase().includes(q)
    );
  }, [dockOrders, dockSearch]);

  // Build 32-day rolling calendar window anchored near earliest bar or today
  const dates = useMemo(() => {
    const startBase = scheduledBars
      .map((b) => b.startDate)
      .filter(Boolean)
      .sort()[0];
    const todayIso = new Date().toISOString().slice(0, 10);
    const anchor = startBase && startBase < todayIso ? startBase : todayIso;
    const base = new Date(`${anchor}T00:00:00Z`);
    const list: Array<{ iso: string; day: string; num: string; mon: string; isOff: boolean }> = [];
    const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
    const mons = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    for (let i = 0; i < 32; i++) {
      const dt = new Date(base);
      dt.setUTCDate(base.getUTCDate() + i);
      list.push({
        iso: dt.toISOString().slice(0, 10),
        day: days[dt.getUTCDay()],
        num: String(dt.getUTCDate()),
        mon: mons[dt.getUTCMonth()],
        isOff: dt.getUTCDay() === 0,
      });
    }
    return list;
  }, [scheduledBars]);

  const scheduleMutation = useMutation({
    mutationFn: (payload: any) => api.post('/planning-management/cutting-board/schedule', payload),
    onSuccess: (res, vars) => {
      if (vars.unschedule) {
        message.success('Moved cutting order back to Dock');
      } else {
        message.success(`Scheduled cutting (${res.data.cuttingStartDate} → ${res.data.cuttingEndDate})`);
      }
      queryClient.invalidateQueries({ queryKey: ['cutting-board'] });
      queryClient.invalidateQueries({ queryKey: ['pm-orders'] });
      setEditingBar(null);
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not update cutting schedule'),
  });

  const handleDrop = (table: any, targetIso: string) => {
    if (!dragOrder) return;
    const rate = tableRates[table._id] || table.capacityPcsPerDay || dragOrder.dailyRate || 1000;
    scheduleMutation.mutate({
      orderId: dragOrder.orderId,
      cuttingTableId: table._id,
      startDate: targetIso,
      dailyRate: rate,
    });
    setDragOrder(null);
  };

  const handleAutoSchedule = (order: any) => {
    const firstTable = tables[0];
    if (!firstTable) {
      message.warning('No cutting tables configured in Masters → Factory Setup → Cutting Tables.');
      return;
    }
    scheduleMutation.mutate({
      orderId: order.orderId,
      cuttingTableId: firstTable._id,
      startDate: order.defaultStartDate || dates[0]?.iso,
      dailyRate: tableRates[firstTable._id] || firstTable.capacityPcsPerDay || 1000,
    });
  };

  if (isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" tip="Loading Cutting Table Gantt Board..." />
      </div>
    );
  }

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* Top Upcoming Cutting Orders Dock */}
      <Card className="stat-card" bodyStyle={{ padding: '14px 18px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 12,
          }}
        >
          <Space>
            <ScissorOutlined style={{ color: '#2563EB', fontSize: 18 }} />
            <div>
              <Typography.Text strong style={{ fontSize: 14 }}>
                Upcoming Cutting Orders Dock (Drag &amp; Drop)
              </Typography.Text>
              <Tag color="blue" style={{ marginLeft: 8 }}>{filteredDock.length}</Tag>
              <div style={{ fontSize: 11, color: '#64748B' }}>
                Drag any order onto a Cutting Table below. Dragging a Sewing bar in Production automatically shifts its Cutting Plan!
              </div>
            </div>
          </Space>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
            placeholder="Filter style, order, buyer..."
            value={dockSearch}
            onChange={(e) => setDockSearch(e.target.value)}
            style={{ width: 220 }}
          />
        </div>

        {filteredDock.length === 0 ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            All cutting orders are scheduled on the tables below.
          </Typography.Text>
        ) : (
          <div style={{ display: 'flex', gap: 12, overflowX: 'auto', paddingBottom: 4 }}>
            {filteredDock.map((o) => (
              <div
                key={o.orderId}
                draggable
                onDragStart={() => setDragOrder(o)}
                style={{
                  minWidth: 205,
                  border: '1px solid #E2E8F0',
                  borderRadius: 10,
                  padding: '10px 12px',
                  background: '#FFFFFF',
                  cursor: 'grab',
                  flexShrink: 0,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <strong style={{ fontSize: 12.5 }}>{o.styleNo}</strong>
                  <Tag color="geekblue" style={{ margin: 0, fontSize: 10 }}>{o.internalOrderNo}</Tag>
                </div>
                <div style={{ fontSize: 11, color: '#64748B', marginBottom: 6 }}>{o.buyerName}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, marginBottom: 8 }}>
                  <strong>{o.totalQuantity.toLocaleString()} pcs</strong>
                  {o.sewingStartDate && (
                    <Tag color="purple" style={{ margin: 0, fontSize: 10 }}>
                      Sew: {o.sewingStartDate.slice(5)}
                    </Tag>
                  )}
                </div>
                <Button
                  size="small"
                  block
                  icon={<ThunderboltOutlined />}
                  style={{ background: '#F8FAFF', borderColor: '#BFDBFE', color: '#2563EB', fontWeight: 600, fontSize: 11.5 }}
                  onClick={() => handleAutoSchedule(o)}
                >
                  Auto-Assign Table
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Main Cutting Table Gantt Schedule */}
      <Card className="stat-card" bodyStyle={{ padding: 0, overflowX: 'auto' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            padding: '14px 20px',
            borderBottom: '1px solid #E2E8F0',
          }}
        >
          <div>
            <Typography.Text strong style={{ fontSize: 15 }}>
              {tables.length}-Table Cutting Gantt Schedule —{' '}
              <span style={{ color: '#2563EB' }}>Synced with Sewing</span>
            </Typography.Text>
            <div style={{ fontSize: 12, color: '#64748B' }}>
              Drag &amp; drop across Cutting Tables. Red border = Cutting finishes after Sewing Start (starvation risk).
            </div>
          </div>

          <Space size={14} wrap style={{ fontSize: 12 }}>
            <span style={{ color: '#0F172A' }}>● Unique Dark Color / Style</span>
            <span style={{ color: '#16A34A' }}>■ JIT Safe</span>
            <span style={{ color: '#D97706' }}>■ Tight / Past</span>
            <span style={{ color: '#DC2626' }}>■ Starvation Risk</span>
          </Space>
        </div>

        <table style={{ borderCollapse: 'collapse', width: 'max-content', minWidth: '100%' }}>
          <thead>
            <tr>
              <th
                style={{
                  position: 'sticky',
                  left: 0,
                  zIndex: 5,
                  background: '#F8FAFC',
                  borderBottom: '1px solid #E2E8F0',
                  borderRight: '1px solid #E2E8F0',
                  padding: '10px 14px',
                  width: 190,
                  textAlign: 'left',
                  fontSize: 12,
                  color: '#475569',
                }}
              >
                Cutting Table
              </th>
              {dates.map((d) => (
                <th
                  key={d.iso}
                  style={{
                    width: 46,
                    minWidth: 46,
                    borderBottom: '1px solid #E2E8F0',
                    borderRight: '1px solid #EDF2F7',
                    background: d.isOff ? '#F1F5F9' : '#FFFFFF',
                    padding: '6px 2px',
                    textAlign: 'center',
                    fontSize: 10,
                    color: d.isOff ? '#94A3B8' : '#475569',
                  }}
                >
                  <div>{d.day}</div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: d.isOff ? '#94A3B8' : '#0F172A' }}>{d.num}</div>
                  <div>{d.mon}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tables.map((t) => {
              const tableBars = scheduledBars.filter((b) => String(b.cuttingTableId) === String(t._id));
              return (
                <tr key={t._id} style={{ height: 66 }}>
                  <td
                    style={{
                      position: 'sticky',
                      left: 0,
                      zIndex: 4,
                      background: '#FFFFFF',
                      borderBottom: '1px solid #EDF2F7',
                      borderRight: '1px solid #E2E8F0',
                      padding: '8px 12px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <span
                        style={{
                          background: '#0F172A',
                          color: '#FFFFFF',
                          fontSize: 10,
                          fontWeight: 700,
                          padding: '2px 6px',
                          borderRadius: 6,
                        }}
                      >
                        {t.resourceId}
                      </span>
                      <Typography.Text strong style={{ fontSize: 12 }}>{t.name}</Typography.Text>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#64748B' }}>
                      <span>Rate:</span>
                      <InputNumber
                        size="small"
                        min={100}
                        step={100}
                        style={{ width: 72 }}
                        value={tableRates[t._id] ?? t.capacityPcsPerDay}
                        onChange={(v) => setTableRates({ ...tableRates, [t._id]: Number(v) || 1000 })}
                      />
                      <span>/day</span>
                    </div>
                  </td>

                  {dates.map((d) => {
                    const startingBars = tableBars.filter((b) => b.startDate === d.iso);
                    return (
                      <td
                        key={d.iso}
                        onDragOver={(e) => {
                          if (!d.isOff) e.preventDefault();
                        }}
                        onDrop={() => {
                          if (!d.isOff) handleDrop(t, d.iso);
                        }}
                        style={{
                          position: 'relative',
                          width: 46,
                          borderBottom: '1px solid #EDF2F7',
                          borderRight: '1px solid #EDF2F7',
                          background: d.isOff
                            ? 'repeating-linear-gradient(-45deg, #F8FAFC, #F8FAFC 4px, #E2E8F0 4px, #E2E8F0 6px)'
                            : '#FFFFFF',
                        }}
                      >
                        {startingBars.map((bar) => {
                          const sIdx = dates.findIndex((x) => x.iso === bar.startDate);
                          const eIdx = dates.findIndex((x) => x.iso === bar.endDate);
                          const span = Math.max(1, eIdx >= sIdx ? eIdx - sIdx + 1 : bar.durationDays);
                          const bg = getStyleDarkColor(bar.styleNo || bar.internalOrderNo);
                          const border =
                            bar.status === 'starvation'
                              ? '2px solid #EF4444'
                              : bar.status === 'tight'
                              ? '2px solid #F59E0B'
                              : '2px solid #22C55E';

                          return (
                            <div
                              key={bar.orderId}
                              draggable
                              onDragStart={() => setDragOrder(bar)}
                              onClick={() => setEditingBar({ ...bar })}
                              title={`${bar.styleNo} (${bar.internalOrderNo}) — Cut ${bar.startDate} → ${bar.endDate}${bar.sewingStartDate ? ` | Sew starts ${bar.sewingStartDate}` : ''}`}
                              style={{
                                position: 'absolute',
                                top: 10,
                                left: 2,
                                width: span * 46 - 4,
                                height: 46,
                                borderRadius: 8,
                                background: bg,
                                border,
                                color: '#FFFFFF',
                                padding: '4px 8px',
                                zIndex: 3,
                                cursor: 'pointer',
                                overflow: 'hidden',
                                boxShadow: '0 2px 8px rgba(15,23,42,0.22)',
                                display: 'flex',
                                flexDirection: 'column',
                                justifyContent: 'center',
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                                <span style={{ fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {bar.styleNo}
                                </span>
                                {bar.bufferVsSewing !== null && (
                                  <span style={{ fontSize: 9.5, fontWeight: 700, background: 'rgba(255,255,255,0.24)', padding: '0 5px', borderRadius: 4 }}>
                                    {bar.bufferVsSewing >= 0 ? `+${bar.bufferVsSewing}d` : `${bar.bufferVsSewing}d`}
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: 9.5, opacity: 0.94, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {bar.totalQuantity.toLocaleString()} pcs · {bar.durationDays}d
                              </div>
                            </div>
                          );
                        })}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      {/* Edit Cutting Bar Modal */}
      <Modal
        title={`Edit Cutting Plan — ${editingBar?.styleNo || ''} (${editingBar?.internalOrderNo || ''})`}
        open={Boolean(editingBar)}
        onCancel={() => setEditingBar(null)}
        footer={[
          <Popconfirm
            key="unsched"
            title="Move this cutting order back to the dock?"
            onConfirm={() => scheduleMutation.mutate({ orderId: editingBar.orderId, unschedule: true })}
          >
            <Button danger icon={<DeleteOutlined />}>Unschedule</Button>
          </Popconfirm>,
          <Button key="cancel" onClick={() => setEditingBar(null)}>Close</Button>,
          <Button
            key="save"
            type="primary"
            icon={<SaveOutlined />}
            loading={scheduleMutation.isPending}
            onClick={() =>
              scheduleMutation.mutate({
                orderId: editingBar.orderId,
                cuttingTableId: editingBar.cuttingTableId,
                startDate: editingBar.startDate,
                dailyRate: editingBar.dailyRate,
              })
            }
          >
            Save Cutting Slot
          </Button>,
        ]}
      >
        {editingBar && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div>
              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Cutting Table</div>
              <Select
                style={{ width: '100%' }}
                value={editingBar.cuttingTableId}
                options={tables.map((t) => ({ value: t._id, label: `${t.resourceId} — ${t.name}` }))}
                onChange={(v) => setEditingBar({ ...editingBar, cuttingTableId: v })}
              />
            </div>
            <div>
              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Cutting Start Date</div>
              <Input
                type="date"
                value={editingBar.startDate}
                onChange={(e) => setEditingBar({ ...editingBar, startDate: e.target.value })}
              />
            </div>
            <div>
              <div style={{ fontSize: 12, color: '#475569', marginBottom: 4 }}>Cutting Rate (pcs/day)</div>
              <InputNumber
                min={100}
                step={100}
                style={{ width: '100%' }}
                value={editingBar.dailyRate}
                onChange={(v) => setEditingBar({ ...editingBar, dailyRate: Number(v) || 1000 })}
              />
            </div>
            {editingBar.sewingStartDate && (
              <Tag color={editingBar.status === 'starvation' ? 'error' : 'success'}>
                Sewing Starts: {editingBar.sewingStartDate} ({editingBar.bufferVsSewing >= 0 ? `+${editingBar.bufferVsSewing}d buffer` : `${editingBar.bufferVsSewing}d late!`})
              </Tag>
            )}
          </Space>
        )}
      </Modal>
    </Space>
  );
};
