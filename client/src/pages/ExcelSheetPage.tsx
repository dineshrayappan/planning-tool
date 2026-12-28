import React, { useMemo, useState } from 'react';
import { Card, Space, Input, Select, Button, Typography, Spin, Empty, Segmented, message } from 'antd';
import { DownloadOutlined, PrinterOutlined, SearchOutlined, FileExcelOutlined, EditOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile } from '../api';
import { LinePlanSheetView } from '../components/LinePlanSheetView';

export interface ExcelSheetPageProps {
  embedded?: boolean;
  defaultMonth?: string;
  onOrderClick?: (orderId: string) => void;
}

export const ExcelSheetPage: React.FC<ExcelSheetPageProps> = ({
  embedded = false,
  defaultMonth = '2027-01',
  onOrderClick,
}) => {
  const queryClient = useQueryClient();
  const [viewMode, setViewMode] = useState<'lineplan' | 'monthly'>('lineplan');
  const [month, setMonth] = useState<string>(defaultMonth);
  const [lineFilter, setLineFilter] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [editingCell, setEditingCell] = useState<{ orderId: string; date: string; value: string } | null>(null);
  const [savingCell, setSavingCell] = useState(false);

  const commitDailyCell = async (orderId: string, dayNum: number, rawValue: string) => {
    const qty = Math.max(0, Math.round(Number(rawValue) || 0));
    const dateIso = `${month}-${String(dayNum).padStart(2, '0')}`;
    setEditingCell(null);
    setSavingCell(true);
    try {
      await api.patch('/planning-management/production-board/daily-cell', { orderId, date: dateIso, qty });
      message.success(qty > 0 ? `Updated ${dateIso} plan to ${qty} pcs — Gantt synced!` : `Cleared ${dateIso} — Gantt synced!`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['excel-ledger'] }),
        queryClient.invalidateQueries({ queryKey: ['production-board'] }),
        queryClient.invalidateQueries({ queryKey: ['pm-orders'] }),
        queryClient.invalidateQueries({ queryKey: ['orders'] }),
        queryClient.invalidateQueries({ queryKey: ['plans'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);
    } catch (err: any) {
      message.error(err?.response?.data?.error || 'Could not update daily plan qty');
    } finally {
      setSavingCell(false);
    }
  };

  const { data, isLoading } = useQuery({
    queryKey: ['excel-ledger', month],
    queryFn: async () => (await api.get('/planning-management/excel-ledger', { params: { month } })).data,
  });

  const rows: any[] = data?.rows || [];
  const daysInMonth: number = data?.daysInMonth || 31;
  const sundaySet = useMemo(() => new Set<number>(data?.sundayDays || []), [data]);

  const uniqueLines = useMemo(
    () => Array.from(new Set(rows.map((r) => r.lineNo))).filter(Boolean),
    [rows]
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (lineFilter !== 'ALL' && r.lineNo !== lineFilter) return false;
      if (!q) return true;
      return `${r.lineNo} ${r.styleNo} ${r.orderNo}`.toLowerCase().includes(q);
    });
  }, [rows, lineFilter, search]);

  const dayColumns = useMemo(
    () => Array.from({ length: daysInMonth }, (_, i) => i + 1),
    [daysInMonth]
  );

  const dayMeta = useMemo(() => {
    const dowNames = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
    const [yrStr, moStr] = String(month || '2027-01').split('-');
    const yr = Number(yrStr) || 2027;
    const mo = (Number(moStr) || 1) - 1;
    const mm = String(mo + 1).padStart(2, '0');
    const yy = String(yr).slice(-2);
    const map: Record<number, { dow: string; dateLabel: string }> = {};
    for (const d of dayColumns) {
      const dt = new Date(Date.UTC(yr, mo, d));
      const dd = String(d).padStart(2, '0');
      map[d] = { dow: dowNames[dt.getUTCDay()], dateLabel: `${dd}.${mm}.${yy}` };
    }
    return map;
  }, [month, dayColumns]);

  const filteredTotals = useMemo(() => {
    const cols: Record<number, number> = {};
    for (const d of dayColumns) {
      cols[d] = filteredRows.reduce((s, r) => s + (Number(r.days?.[d]) || 0), 0);
    }
    const orderSum = filteredRows.reduce((s, r) => s + (Number(r.orderQty) || 0), 0);
    const grandTotal = filteredRows.reduce((s, r) => s + (Number(r.totalMonthQty) || 0), 0);
    const nonZero = Object.values(cols).filter((v) => v > 0);
    const grandAvg = nonZero.length > 0 ? Math.round(nonZero.reduce((s, v) => s + v, 0) / nonZero.length) : 0;
    return { cols, orderSum, grandTotal, grandAvg };
  }, [filteredRows, dayColumns]);

  const cellBorder = '1px solid #2F6F4E';

  const toolbarControls = (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 10,
        marginBottom: 14,
      }}
    >
      <Space wrap>
        <Input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          style={{ width: 165 }}
        />
        <Select
          value={lineFilter}
          onChange={setLineFilter}
          style={{ width: 150 }}
          options={[
            { value: 'ALL', label: 'All Lines' },
            ...uniqueLines.map((l) => ({ value: l, label: l })),
          ]}
        />
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
          placeholder="Search line or style..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: 220 }}
        />
      </Space>

      {embedded && (
        <Space wrap>
          <Button
            icon={<PrinterOutlined />}
            onClick={() => window.print()}
          >
            Print
          </Button>
          <Button
            type="primary"
            style={{ background: '#2F6F4E', borderColor: '#2F6F4E' }}
            icon={<DownloadOutlined />}
            onClick={() =>
              downloadFile(
                `/planning-management/excel-ledger/export?month=${encodeURIComponent(month)}`,
                `line-plan-sheet-${month}.xlsx`
              )
            }
          >
            Export Excel (.xlsx)
          </Button>
        </Space>
      )}
    </div>
  );

  const sheetContent = (
    <>
      {toolbarControls}

      {isLoading ? (
        <div style={{ textAlign: 'center', padding: 60 }}>
          <Spin size="large" tip="Building Excel ledger sheet..." />
        </div>
      ) : filteredRows.length === 0 ? (
        <Empty description={`No sewing plans found for ${month}. Try another month (e.g. 2026-12 or 2027-01).`} />
      ) : (
        <div style={{ overflowX: 'auto', width: '100%' }}>
          <table
            style={{
              borderCollapse: 'collapse',
              width: 'max-content',
              minWidth: '100%',
              background: '#FFFFFF',
              fontSize: 11.5,
              fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
            }}
          >
            <thead>
              <tr style={{ background: '#FFFFFF' }}>
                <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'left', position: 'sticky', left: 0, zIndex: 4, background: '#FFFFFF', minWidth: 74, boxSizing: 'border-box' }}>Line No</th>
                <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'left', position: 'sticky', left: 74, zIndex: 4, background: '#FFFFFF', minWidth: 112, boxSizing: 'border-box' }}>Style No</th>
                <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'center', minWidth: 78 }}>Order Qty</th>
                <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'center', minWidth: 70 }}>Daily Qty</th>
                <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'center', minWidth: 68 }}>Days</th>
                {dayColumns.map((d) => {
                  const isOff = sundaySet.has(d);
                  return (
                    <th
                      key={d}
                      style={{
                        border: cellBorder,
                        padding: '4px 5px',
                        textAlign: 'center',
                        minWidth: 58,
                        lineHeight: 1.25,
                        background: isOff ? '#FEF2F2' : '#FFFFFF',
                        color: isOff ? '#DC2626' : '#0F172A',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <div style={{ fontSize: 9, fontWeight: 700, opacity: isOff ? 1 : 0.72 }}>
                        {dayMeta[d]?.dow}
                      </div>
                      <div style={{ fontSize: 10.5, fontWeight: 700 }}>
                        {dayMeta[d]?.dateLabel}
                      </div>
                    </th>
                  );
                })}
                <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'center', minWidth: 72, color: '#2563EB' }}>Avg / Day</th>
                <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'center', minWidth: 74, color: '#BE123C' }}>Total</th>
                {onOrderClick && (
                  <th style={{ border: cellBorder, padding: '6px 8px', textAlign: 'center', minWidth: 64 }}>Edit</th>
                )}
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((r) => (
                <tr key={r.key}>
                  <td style={{ border: cellBorder, padding: '5px 8px', fontWeight: 700, position: 'sticky', left: 0, zIndex: 2, background: '#FFFFFF', boxSizing: 'border-box' }}>{r.lineNo}</td>
                  <td
                    onClick={onOrderClick ? () => onOrderClick(r.orderId) : undefined}
                    title={onOrderClick ? `Click to edit ${r.styleNo} dates & quantity` : undefined}
                    style={{
                      border: cellBorder,
                      padding: '5px 8px',
                      fontWeight: 600,
                      position: 'sticky',
                      left: 74,
                      zIndex: 2,
                      background: '#FFFFFF',
                      boxSizing: 'border-box',
                      cursor: onOrderClick ? 'pointer' : 'default',
                      color: onOrderClick ? '#1D4ED8' : '#0F172A',
                      textDecoration: onOrderClick ? 'underline' : 'none',
                    }}
                  >
                    {r.styleNo}
                  </td>
                  <td style={{ border: cellBorder, padding: '5px 6px', textAlign: 'center' }}>{Number(r.orderQty).toLocaleString()}</td>
                  <td style={{ border: cellBorder, padding: '5px 6px', textAlign: 'center' }}>{Number(r.dailyQty).toLocaleString()}</td>
                  <td style={{ border: cellBorder, padding: '5px 6px', textAlign: 'center' }}>{r.plannedDays}</td>
                  {dayColumns.map((d) => {
                    const val = Number(r.days?.[d]) || 0;
                    const act = Number(r.actualDays?.[d]) || 0;
                    const dateIso = `${month}-${String(d).padStart(2, '0')}`;
                    const isEditing = editingCell?.orderId === r.orderId && editingCell?.date === dateIso;
                    return (
                      <td
                        key={d}
                        onClick={() => {
                          if (!sundaySet.has(d) && !isEditing) {
                            setEditingCell({ orderId: r.orderId, date: dateIso, value: val > 0 ? String(val) : '' });
                          }
                        }}
                        style={{
                          border: cellBorder,
                          padding: isEditing ? 1 : '5px 3px',
                          textAlign: 'center',
                          cursor: sundaySet.has(d) ? 'default' : 'cell',
                          background: isEditing ? '#EFF6FF' : sundaySet.has(d) ? '#FEF2F2' : '#FFFFFF',
                          color: act > 0 ? (act >= val ? '#15803D' : '#BE123C') : '#0F172A',
                          fontWeight: val > 0 ? 500 : 400,
                        }}
                        title={
                          sundaySet.has(d)
                            ? 'Sunday / Holiday'
                            : `Click to edit ${r.styleNo} · ${dateIso}${val > 0 ? ` (Plan ${val})` : ''}${act > 0 ? ` / Actual ${act}` : ''}`
                        }
                      >
                        {isEditing ? (
                          <input
                            type="number"
                            min={0}
                            autoFocus
                            disabled={savingCell}
                            value={editingCell.value}
                            onChange={(e) => setEditingCell({ ...editingCell, value: e.target.value })}
                            onBlur={() => commitDailyCell(r.orderId, d, editingCell.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitDailyCell(r.orderId, d, editingCell.value);
                              if (e.key === 'Escape') setEditingCell(null);
                            }}
                            style={{
                              width: 52,
                              height: 22,
                              border: '1px solid #2563EB',
                              outline: 'none',
                              textAlign: 'center',
                              fontSize: 11,
                              fontWeight: 600,
                            }}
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
                    {r.totalMonthQty > 0 ? r.totalMonthQty.toLocaleString() : '0'}
                  </td>
                  {onOrderClick && (
                    <td style={{ border: cellBorder, padding: '3px 5px', textAlign: 'center' }}>
                      <Button
                        size="small"
                        type="link"
                        icon={<EditOutlined />}
                        style={{ padding: 0, height: 20, fontSize: 11 }}
                        onClick={() => onOrderClick(r.orderId)}
                      >
                        Edit
                      </Button>
                    </td>
                  )}
                </tr>
              ))}

              {/* Clean TOTAL Row */}
              <tr style={{ background: '#F8FAFC', fontWeight: 700 }}>
                <td style={{ border: cellBorder, padding: '6px 8px', position: 'sticky', left: 0, zIndex: 2, background: '#F8FAFC', boxSizing: 'border-box' }}></td>
                <td style={{ border: cellBorder, padding: '6px 8px', color: '#BE123C', position: 'sticky', left: 74, zIndex: 2, background: '#F8FAFC', boxSizing: 'border-box' }}>TOTAL</td>
                <td style={{ border: cellBorder, padding: '6px 6px', textAlign: 'center', color: '#BE123C' }}>{filteredTotals.orderSum.toLocaleString()}</td>
                <td style={{ border: cellBorder, padding: '6px 6px' }}></td>
                <td style={{ border: cellBorder, padding: '6px 6px' }}></td>
                {dayColumns.map((d) => (
                  <td
                    key={d}
                    style={{
                      border: cellBorder,
                      padding: '6px 3px',
                      textAlign: 'center',
                      color: '#BE123C',
                      background: sundaySet.has(d) ? '#FEF2F2' : '#F8FAFC',
                    }}
                  >
                    {filteredTotals.cols[d] > 0 ? filteredTotals.cols[d] : ''}
                  </td>
                ))}
                <td style={{ border: cellBorder, padding: '6px 6px', textAlign: 'center', color: '#2563EB' }}>
                  {filteredTotals.grandAvg > 0 ? filteredTotals.grandAvg : ''}
                </td>
                <td style={{ border: cellBorder, padding: '6px 6px', textAlign: 'center', color: '#BE123C' }}>
                  {filteredTotals.grandTotal.toLocaleString()}
                </td>
                {onOrderClick && <td style={{ border: cellBorder, background: '#F8FAFC' }} />}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </>
  );

  if (embedded) {
    return <div>{sheetContent}</div>;
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>
            <FileExcelOutlined style={{ color: '#217346', marginRight: 8 }} />
            {viewMode === 'lineplan' ? 'UNIT - 1 (LINE PLAN) — Live Excel Sheet' : 'Line Plan Excel Sheet'}
          </h2>
          <Typography.Text type="secondary">
            {viewMode === 'lineplan'
              ? 'Exact live Excel matrix auto-synced with every Sewing Plan update, drag-and-drop move, split, and shortfall shift.'
              : `Clean monthly spreadsheet view: Line No, Style No, Order Qty, Daily Qty, Planned Days, and daily output columns 1–${daysInMonth}.`}
          </Typography.Text>
        </div>
        <Space wrap>
          <Segmented
            value={viewMode}
            onChange={(v) => setViewMode(v as 'lineplan' | 'monthly')}
            options={[
              { value: 'lineplan', label: 'Line Plan Matrix' },
              { value: 'monthly', label: 'Monthly 1–31' },
            ]}
          />
          {viewMode === 'monthly' && (
            <>
              <Button
                icon={<PrinterOutlined />}
                onClick={() => window.print()}
              >
                Print
              </Button>
              <Button
                type="primary"
                style={{ background: '#2F6F4E', borderColor: '#2F6F4E' }}
                icon={<DownloadOutlined />}
                onClick={() =>
                  downloadFile(
                    `/planning-management/excel-ledger/export?month=${encodeURIComponent(month)}`,
                    `line-plan-sheet-${month}.xlsx`
                  )
                }
              >
                Export Excel (.xlsx)
              </Button>
            </>
          )}
        </Space>
      </div>

      <Card className="stat-card" bodyStyle={{ padding: '14px 16px' }}>
        {viewMode === 'lineplan' ? <LinePlanSheetView /> : sheetContent}
      </Card>
    </div>
  );
};
