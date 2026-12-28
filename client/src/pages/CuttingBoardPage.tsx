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
  Drawer,
  Table,
  Row,
  Col,
  Statistic,
  Segmented,
} from 'antd';
import {
  SearchOutlined,
  ThunderboltOutlined,
  DeleteOutlined,
  SaveOutlined,
  ScissorOutlined,
  TableOutlined,
  PrinterOutlined,
  FileExcelOutlined,
  EditOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { LinePlanSheetView } from '../components/LinePlanSheetView';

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
  const [quickViewOpen, setQuickViewOpen] = useState(false);
  const [quickViewMode, setQuickViewMode] = useState<'sheet' | 'monthly' | 'summary'>('sheet');
  const [monthlyMonth, setMonthlyMonth] = useState<string>('2026-12');
  const [editingCutCell, setEditingCutCell] = useState<{ orderId: string; date: string; value: string } | null>(null);
  const [quickViewFilter, setQuickViewFilter] = useState<'all' | 'active' | 'risk' | 'idle'>('all');
  const [quickViewSearch, setQuickViewSearch] = useState('');

  const commitCuttingDailyCell = async (orderId: string, dateIso: string, rawValue: string) => {
    const qty = Math.max(0, Math.round(Number(rawValue) || 0));
    setEditingCutCell(null);
    try {
      await api.patch('/planning-management/cutting-board/daily-cell', { orderId, date: dateIso, qty });
      message.success(qty > 0 ? `Updated ${dateIso} cutting to ${qty} pcs — Board synced!` : `Cleared ${dateIso} cutting!`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['cutting-board'] }),
        queryClient.invalidateQueries({ queryKey: ['pm-orders'] }),
        queryClient.invalidateQueries({ queryKey: ['production-board'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);
    } catch (err: any) {
      message.error(err?.response?.data?.error || 'Could not update cutting daily qty');
    }
  };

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
      queryClient.invalidateQueries({ queryKey: ['production-board'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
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
          <Space wrap>
            <Input
              allowClear
              prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
              placeholder="Filter style, order, buyer..."
              value={dockSearch}
              onChange={(e) => setDockSearch(e.target.value)}
              style={{ width: 220 }}
            />
            <Button type="primary" ghost icon={<TableOutlined />} onClick={() => setQuickViewOpen(true)}>
              Quick View
            </Button>
          </Space>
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

      {/* Edit Cutting Bar Modal (always above Quick View Drawer) */}
      <Modal
        zIndex={1300}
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

      {/* Full-Width Cutting Board Quick View (Exact Production Excel Sheet Format + Monthly 1–31 + Table Summary) */}
      <Drawer
        title={
          <Space wrap>
            {quickViewMode === 'summary' ? (
              <TableOutlined style={{ color: '#2563EB' }} />
            ) : (
              <FileExcelOutlined style={{ color: '#217346' }} />
            )}
            <span>
              {quickViewMode === 'sheet'
                ? 'Cutting Quick View — UNIT - 1 (CUTTING PLAN)'
                : quickViewMode === 'monthly'
                ? 'Cutting Quick View — Monthly Excel Ledger'
                : 'Cutting Board Quick View — Live Table Mirror'}
            </span>
          </Space>
        }
        open={quickViewOpen}
        onClose={() => setQuickViewOpen(false)}
        width="96%"
        destroyOnClose
        extra={
          <Space wrap>
            <Segmented
              value={quickViewMode}
              onChange={(v) => setQuickViewMode(v as 'sheet' | 'monthly' | 'summary')}
              options={[
                { value: 'sheet', label: 'Cutting Plan Sheet', icon: <FileExcelOutlined /> },
                { value: 'monthly', label: 'Monthly 1–31', icon: <FileExcelOutlined /> },
                { value: 'summary', label: 'Table Summary', icon: <TableOutlined /> },
              ]}
            />
            {quickViewMode !== 'sheet' && (
              <Button icon={<PrinterOutlined />} onClick={() => window.print()}>
                Print
              </Button>
            )}
          </Space>
        }
      >
        {quickViewMode === 'sheet' ? (
          <LinePlanSheetView
            embedded
            entityPrefix="TABLE"
            sheetTabName="UNIT - 1 (CUTTING PLAN)"
            syncNote="Auto-synced with Cutting Board"
            linesOverride={tables.map((t) => ({
              _id: String(t._id),
              lineCode: t.resourceId,
              name: t.name,
            }))}
            scheduledBarsOverride={scheduledBars.map((b) => ({
              ...b,
              barKey: `cut-${b.orderId}`,
              sewingLineId: String(b.cuttingTableId),
              sewingLineName: b.cuttingTableName || '',
              dailyCapacity: Number(b.dailyRate) || 1000,
              status: b.status === 'starvation' ? 'delayed' : b.status === 'tight' ? 'tight' : 'on-time',
              deliveryDate: b.sewingStartDate || undefined,
            }))}
            holidaysOverride={data?.holidays || []}
            onCellClick={(bar) => {
              const orig = scheduledBars.find((sb) => String(sb.orderId) === String(bar.orderId));
              if (orig) setEditingBar({ ...orig });
            }}
          />
        ) : quickViewMode === 'monthly' ? (
          (() => {
            const [yrStr, moStr] = String(monthlyMonth || '2026-12').split('-');
            const yr = Number(yrStr) || 2026;
            const mo = Number(moStr) || 12;
            const daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
            const dayCols = Array.from({ length: daysInMonth }, (_, i) => i + 1);
            const dowNames = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
            const mm = String(mo).padStart(2, '0');
            const yy = String(yr).slice(-2);
            const cellBorder = '1px solid #2F6F4E';
            const monthPrefix = `${yr}-${mm}`;

            const dayMeta = dayCols.map((d) => {
              const dt = new Date(Date.UTC(yr, mo - 1, d));
              return {
                d,
                dow: dowNames[dt.getUTCDay()],
                dateLabel: `${String(d).padStart(2, '0')}.${mm}.${yy}`,
                isOff: dt.getUTCDay() === 0,
              };
            });

            const ledgerRows = scheduledBars
              .map((b) => {
                const tbl = tables.find((t) => String(t._id) === String(b.cuttingTableId));
                const rate = Math.max(1, Number(b.dailyRate) || 1000);
                const days: Record<number, number> = {};
                let rem = Number(b.totalQuantity) || 0;
                const cur = new Date(`${b.startDate}T00:00:00Z`);
                let guard = 0;
                while (cur.toISOString().slice(0, 10) <= b.endDate && rem > 0 && guard < 120) {
                  if (cur.getUTCDay() !== 0) {
                    const iso = cur.toISOString().slice(0, 10);
                    const q = Math.min(rem, rate);
                    if (iso.startsWith(monthPrefix)) {
                      const dn = Number(iso.slice(8, 10));
                      days[dn] = (days[dn] || 0) + q;
                    }
                    rem -= q;
                  }
                  cur.setUTCDate(cur.getUTCDate() + 1);
                  guard++;
                }
                const vals = Object.values(days).filter((v) => v > 0);
                const totalMonth = vals.reduce((s, v) => s + v, 0);
                const avgDaily = vals.length > 0 ? Math.round(totalMonth / vals.length) : 0;
                return {
                  key: String(b.orderId),
                  orig: b,
                  tableNo: tbl?.resourceId || b.cuttingTableName || '—',
                  styleNo: b.styleNo,
                  orderQty: Number(b.totalQuantity) || 0,
                  dailyQty: rate,
                  plannedDays: Number(b.durationDays) || 1,
                  days,
                  avgDaily,
                  totalMonth,
                };
              })
              .sort((a, b) => a.tableNo.localeCompare(b.tableNo) || a.styleNo.localeCompare(b.styleNo));

            const colTotals: Record<number, number> = {};
            dayCols.forEach((d) => {
              colTotals[d] = ledgerRows.reduce((s, r) => s + (r.days[d] || 0), 0);
            });
            const orderSum = ledgerRows.reduce((s, r) => s + r.orderQty, 0);
            const grandTotal = ledgerRows.reduce((s, r) => s + r.totalMonth, 0);
            const activeDayTotals = Object.values(colTotals).filter((v) => v > 0);
            const grandAvg =
              activeDayTotals.length > 0
                ? Math.round(activeDayTotals.reduce((s, v) => s + v, 0) / activeDayTotals.length)
                : 0;

            return (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                <Space wrap>
                  <Input
                    type="month"
                    value={monthlyMonth}
                    onChange={(e) => setMonthlyMonth(e.target.value)}
                    style={{ width: 165 }}
                  />
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    Click any Style No to edit its cutting table, start date, or daily rate.
                  </Typography.Text>
                </Space>
                <div style={{ overflowX: 'auto', width: '100%' }}>
                  <table style={{ borderCollapse: 'collapse', width: 'max-content', minWidth: '100%', background: '#FFFFFF', fontSize: 11.5 }}>
                    <thead>
                      <tr>
                        <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'left', position: 'sticky', left: 0, zIndex: 4, background: '#FFFFFF', minWidth: 74, boxSizing: 'border-box' }}>Table No</th>
                        <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'left', position: 'sticky', left: 74, zIndex: 4, background: '#FFFFFF', minWidth: 112, boxSizing: 'border-box' }}>Style No</th>
                        <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'center', minWidth: 78 }}>Order Qty</th>
                        <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'center', minWidth: 72 }}>Daily Qty</th>
                        <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'center', minWidth: 64 }}>Days</th>
                        {dayMeta.map((dm) => (
                          <th
                            key={dm.d}
                            style={{
                              border: cellBorder,
                              padding: '4px 5px',
                              textAlign: 'center',
                              minWidth: 58,
                              lineHeight: 1.25,
                              background: dm.isOff ? '#FEF2F2' : '#FFFFFF',
                              color: dm.isOff ? '#DC2626' : '#0F172A',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <div style={{ fontSize: 9, fontWeight: 700, opacity: dm.isOff ? 1 : 0.72 }}>{dm.dow}</div>
                            <div style={{ fontSize: 10.5, fontWeight: 700 }}>{dm.dateLabel}</div>
                          </th>
                        ))}
                        <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'center', minWidth: 72, color: '#2563EB' }}>Avg / Day</th>
                        <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'center', minWidth: 74, color: '#BE123C' }}>Total</th>
                        <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'center', minWidth: 64 }}>Edit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledgerRows.map((r) => (
                        <tr key={r.key}>
                          <td style={{ border: cellBorder, padding: '5px 8px', fontWeight: 700, position: 'sticky', left: 0, zIndex: 2, background: '#FFFFFF', boxSizing: 'border-box' }}>{r.tableNo}</td>
                          <td
                            onClick={() => setEditingBar({ ...r.orig })}
                            title="Click to edit cutting slot"
                            style={{ border: cellBorder, padding: '5px 8px', fontWeight: 600, position: 'sticky', left: 74, zIndex: 2, background: '#FFFFFF', boxSizing: 'border-box', cursor: 'pointer', color: '#1D4ED8', textDecoration: 'underline' }}
                          >
                            {r.styleNo}
                          </td>
                          <td style={{ border: cellBorder, padding: '5px 6px', textAlign: 'center' }}>{r.orderQty.toLocaleString()}</td>
                          <td style={{ border: cellBorder, padding: '5px 6px', textAlign: 'center' }}>{r.dailyQty.toLocaleString()}</td>
                          <td style={{ border: cellBorder, padding: '5px 6px', textAlign: 'center' }}>{r.plannedDays}</td>
                          {dayMeta.map((dm) => {
                            const dateIso = `${yr}-${mm}-${String(dm.d).padStart(2, '0')}`;
                            const val = r.days[dm.d] || 0;
                            const isEd = editingCutCell?.orderId === String(r.orig.orderId) && editingCutCell?.date === dateIso;
                            return (
                              <td
                                key={dm.d}
                                onClick={() => {
                                  if (!dm.isOff && !isEd) {
                                    setEditingCutCell({ orderId: String(r.orig.orderId), date: dateIso, value: val > 0 ? String(val) : '' });
                                  }
                                }}
                                title={dm.isOff ? 'Sunday' : `Click to edit cutting qty on ${dateIso}`}
                                style={{
                                  border: cellBorder,
                                  padding: isEd ? 1 : '5px 3px',
                                  textAlign: 'center',
                                  cursor: dm.isOff ? 'default' : 'cell',
                                  background: isEd ? '#EFF6FF' : dm.isOff ? '#FEF2F2' : '#FFFFFF',
                                }}
                              >
                                {isEd ? (
                                  <input
                                    type="number"
                                    min={0}
                                    autoFocus
                                    value={editingCutCell.value}
                                    onChange={(e) => setEditingCutCell({ ...editingCutCell, value: e.target.value })}
                                    onBlur={() => commitCuttingDailyCell(String(r.orig.orderId), dateIso, editingCutCell.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') commitCuttingDailyCell(String(r.orig.orderId), dateIso, editingCutCell.value);
                                      if (e.key === 'Escape') setEditingCutCell(null);
                                    }}
                                    style={{ width: 52, height: 22, border: '1px solid #2563EB', outline: 'none', textAlign: 'center', fontSize: 11, fontWeight: 600 }}
                                  />
                                ) : val > 0 ? (
                                  val
                                ) : (
                                  ''
                                )}
                              </td>
                            );
                          })}
                          <td style={{ border: cellBorder, padding: '5px 6px', textAlign: 'center', color: '#2563EB', fontWeight: 700 }}>
                            {r.avgDaily > 0 ? r.avgDaily : ''}
                          </td>
                          <td style={{ border: cellBorder, padding: '5px 6px', textAlign: 'center', color: '#BE123C', fontWeight: 700 }}>
                            {r.totalMonth > 0 ? r.totalMonth.toLocaleString() : '0'}
                          </td>
                          <td style={{ border: cellBorder, padding: '3px 5px', textAlign: 'center' }}>
                            <Button
                              size="small"
                              type="link"
                              icon={<EditOutlined />}
                              style={{ padding: 0, height: 20, fontSize: 11 }}
                              onClick={() => setEditingBar({ ...r.orig })}
                            >
                              Edit
                            </Button>
                          </td>
                        </tr>
                      ))}
                      <tr style={{ background: '#F8FAFC', fontWeight: 700 }}>
                        <td style={{ border: cellBorder, padding: '6px 8px', position: 'sticky', left: 0, zIndex: 2, background: '#F8FAFC', boxSizing: 'border-box' }} />
                        <td style={{ border: cellBorder, padding: '6px 8px', color: '#BE123C', position: 'sticky', left: 74, zIndex: 2, background: '#F8FAFC', boxSizing: 'border-box' }}>TOTAL</td>
                        <td style={{ border: cellBorder, padding: '6px 6px', textAlign: 'center', color: '#BE123C' }}>{orderSum.toLocaleString()}</td>
                        <td style={{ border: cellBorder, padding: '6px 6px' }} />
                        <td style={{ border: cellBorder, padding: '6px 6px' }} />
                        {dayMeta.map((dm) => (
                          <td key={dm.d} style={{ border: cellBorder, padding: '6px 3px', textAlign: 'center', color: '#BE123C', background: dm.isOff ? '#FEF2F2' : '#F8FAFC' }}>
                            {colTotals[dm.d] > 0 ? colTotals[dm.d] : ''}
                          </td>
                        ))}
                        <td style={{ border: cellBorder, padding: '6px 6px', textAlign: 'center', color: '#2563EB' }}>{grandAvg > 0 ? grandAvg : ''}</td>
                        <td style={{ border: cellBorder, padding: '6px 6px', textAlign: 'center', color: '#BE123C' }}>{grandTotal.toLocaleString()}</td>
                        <td style={{ border: cellBorder, background: '#F8FAFC' }} />
                      </tr>
                    </tbody>
                  </table>
                </div>
              </Space>
            );
          })()
        ) : (() => {
          const tableSummaries = tables.map((t: any) => {
            const bars = scheduledBars
              .filter((b) => String(b.cuttingTableId) === String(t._id))
              .sort((a, b) => a.startDate.localeCompare(b.startDate));
            const totalQty = bars.reduce((s, b) => s + (Number(b.totalQuantity) || 0), 0);
            const totalDays = bars.reduce((s, b) => s + (Number(b.durationDays) || 0), 0);
            const startDate = bars[0]?.startDate || null;
            const endDate =
              bars.length > 0 ? [...bars].sort((a, b) => b.endDate.localeCompare(a.endDate))[0].endDate : null;
            const rate = tableRates[t._id] ?? t.capacityPcsPerDay ?? 1000;
            const hasStarvation = bars.some((b) => b.status === 'starvation');
            const hasTight = bars.some((b) => b.status === 'tight');
            const status =
              bars.length === 0 ? 'idle' : hasStarvation ? 'starvation' : hasTight ? 'tight' : 'safe';

            return {
              key: t._id,
              resourceId: t.resourceId,
              name: t.name,
              stylesCount: bars.length,
              startDate,
              endDate,
              totalDays,
              totalQty,
              rate,
              status,
              styles: bars,
            };
          });

          const q = quickViewSearch.trim().toLowerCase();
          const filteredRows = tableSummaries.filter((ts) => {
            if (quickViewFilter === 'active' && ts.stylesCount === 0) return false;
            if (quickViewFilter === 'risk' && ts.status !== 'starvation' && ts.status !== 'tight') return false;
            if (quickViewFilter === 'idle' && ts.stylesCount > 0) return false;
            if (!q) return true;
            const hay = [
              ts.name,
              ts.resourceId,
              ...ts.styles.map((s: any) => `${s.styleNo} ${s.internalOrderNo}`),
            ]
              .join(' ')
              .toLowerCase();
            return hay.includes(q);
          });

          const activeTables = tableSummaries.filter((t) => t.stylesCount > 0).length;
          const totalStyles = tableSummaries.reduce((s, t) => s + t.stylesCount, 0);
          const totalQtyAll = tableSummaries.reduce((s, t) => s + t.totalQty, 0);
          const safeCount = scheduledBars.filter((b) => b.status === 'safe').length;
          const tightCount = scheduledBars.filter((b) => b.status === 'tight').length;
          const starvationCount = scheduledBars.filter((b) => b.status === 'starvation').length;

          return (
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              <Row gutter={[12, 12]}>
                <Col xs={12} md={4}>
                  <Card size="small" style={{ background: '#F8FAFC' }}>
                    <Statistic title="Active Tables" value={activeTables} suffix={`/ ${tables.length}`} valueStyle={{ fontSize: 18 }} />
                  </Card>
                </Col>
                <Col xs={12} md={4}>
                  <Card size="small" style={{ background: '#F8FAFC' }}>
                    <Statistic title="Styles Planned" value={totalStyles} valueStyle={{ fontSize: 18, color: '#1E3A8A' }} />
                  </Card>
                </Col>
                <Col xs={12} md={4}>
                  <Card size="small" style={{ background: '#F8FAFC' }}>
                    <Statistic title="Total Cut Qty" value={totalQtyAll} valueStyle={{ fontSize: 18 }} />
                  </Card>
                </Col>
                <Col xs={12} md={4}>
                  <Card size="small" style={{ background: '#F0FDF4', borderColor: '#BBF7D0' }}>
                    <Statistic title="JIT Safe" value={safeCount} valueStyle={{ fontSize: 18, color: '#15803D' }} />
                  </Card>
                </Col>
                <Col xs={12} md={4}>
                  <Card size="small" style={{ background: '#FFFBEB', borderColor: '#FDE68A' }}>
                    <Statistic title="Tight / Past" value={tightCount} valueStyle={{ fontSize: 18, color: '#D97706' }} />
                  </Card>
                </Col>
                <Col xs={12} md={4}>
                  <Card size="small" style={{ background: starvationCount > 0 ? '#FFF1F2' : '#F8FAFC' }}>
                    <Statistic title="Starvation Risk" value={starvationCount} valueStyle={{ fontSize: 18, color: starvationCount > 0 ? '#E11D48' : '#0F172A' }} />
                  </Card>
                </Col>
              </Row>

              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                <Input
                  allowClear
                  prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
                  placeholder="Search table, style no, or order no..."
                  value={quickViewSearch}
                  onChange={(e) => setQuickViewSearch(e.target.value)}
                  style={{ width: 280 }}
                />
                <Segmented
                  value={quickViewFilter}
                  onChange={(v) => setQuickViewFilter(v as any)}
                  options={[
                    { value: 'all', label: `All (${tableSummaries.length})` },
                    { value: 'active', label: `Running (${activeTables})` },
                    { value: 'risk', label: `At Risk (${tableSummaries.filter((t) => t.status === 'starvation' || t.status === 'tight').length})` },
                    { value: 'idle', label: `Free (${tableSummaries.length - activeTables})` },
                  ]}
                />
              </div>

              <Table
                size="small"
                bordered
                pagination={{ pageSize: 20 }}
                dataSource={filteredRows}
                scroll={{ x: 960 }}
                expandable={{
                  rowExpandable: (record) => record.styles.length > 0,
                  expandedRowRender: (record) => (
                    <Table
                      size="small"
                      pagination={false}
                      rowKey={(s: any) => s.orderId}
                      dataSource={record.styles}
                      columns={[
                        {
                          title: 'Style No',
                          render: (_: any, s: any) => (
                            <Space size={6}>
                              <span
                                style={{
                                  width: 10,
                                  height: 10,
                                  borderRadius: 3,
                                  background: getStyleDarkColor(s.styleNo || s.internalOrderNo),
                                  display: 'inline-block',
                                }}
                              />
                              <strong>{s.styleNo}</strong>
                            </Space>
                          ),
                        },
                        { title: 'Order No', dataIndex: 'internalOrderNo' },
                        { title: 'Cut Start → End', render: (_: any, s: any) => `${s.startDate} → ${s.endDate}` },
                        { title: 'Days', dataIndex: 'durationDays', render: (v: number) => `${v}d` },
                        { title: 'Order Qty', dataIndex: 'totalQuantity', render: (v: number) => v.toLocaleString() },
                        { title: 'Rate / Day', dataIndex: 'dailyRate', render: (v: number) => `${v}/day` },
                        { title: 'Sewing Starts', dataIndex: 'sewingStartDate', render: (v: string | null) => v || '—' },
                        {
                          title: 'Buffer vs Sewing',
                          dataIndex: 'bufferVsSewing',
                          render: (v: number | null) =>
                            v !== null ? (
                              <Tag color={v < 0 ? 'error' : v <= 1 ? 'warning' : 'success'}>
                                {v >= 0 ? `+${v}d` : `${v}d`}
                              </Tag>
                            ) : '—',
                        },
                      ]}
                    />
                  ),
                }}
                columns={[
                  {
                    title: 'Cutting Table',
                    width: 210,
                    render: (_: any, r: any) => (
                      <Space size={8}>
                        <span style={{ background: '#0F172A', color: '#FFFFFF', fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 6 }}>
                          {r.resourceId}
                        </span>
                        <strong>{r.name}</strong>
                      </Space>
                    ),
                  },
                  {
                    title: 'Styles Planned',
                    dataIndex: 'stylesCount',
                    width: 120,
                    align: 'center' as const,
                    render: (v: number) => (v > 0 ? <Tag color="blue">{v} style{v > 1 ? 's' : ''}</Tag> : <Tag>Free</Tag>),
                  },
                  {
                    title: 'Date Range (Start → End)',
                    width: 210,
                    render: (_: any, r: any) => (r.startDate ? `${r.startDate} → ${r.endDate}` : '—'),
                  },
                  {
                    title: 'Total Days',
                    dataIndex: 'totalDays',
                    width: 95,
                    align: 'center' as const,
                    render: (v: number) => (v > 0 ? <strong>{v}d</strong> : '—'),
                  },
                  {
                    title: 'Total Cut Qty',
                    dataIndex: 'totalQty',
                    width: 130,
                    align: 'right' as const,
                    render: (v: number) => (v > 0 ? <strong>{v.toLocaleString()}</strong> : '0'),
                  },
                  {
                    title: 'Rate / Day',
                    dataIndex: 'rate',
                    width: 105,
                    align: 'right' as const,
                    render: (v: number) => `${v}/day`,
                  },
                  {
                    title: 'Status',
                    dataIndex: 'status',
                    width: 130,
                    align: 'center' as const,
                    render: (s: string) =>
                      s === 'starvation' ? (
                        <Tag color="error">Starvation Risk</Tag>
                      ) : s === 'tight' ? (
                        <Tag color="warning">Tight / Past</Tag>
                      ) : s === 'safe' ? (
                        <Tag color="success">JIT Safe</Tag>
                      ) : (
                        <Tag>Idle</Tag>
                      ),
                  },
                ]}
              />
            </Space>
          );
        })()}
      </Drawer>
    </Space>
  );
};
