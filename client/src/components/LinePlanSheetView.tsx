import React, { useMemo, useState, useEffect } from 'react';
import { Input, Button, Space, Segmented, Switch, Spin, Empty, Tooltip, Upload, Tag, message } from 'antd';
import {
  DownloadOutlined,
  UploadOutlined,
  PrinterOutlined,
  SearchOutlined,
  SyncOutlined,
  EditOutlined,
} from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';

export interface LinePlanSheetViewProps {
  linesOverride?: any[];
  scheduledBarsOverride?: any[];
  holidaysOverride?: string[];
  onCellClick?: (bar: any) => void;
  embedded?: boolean;
  entityPrefix?: string;
  sheetTabName?: string;
  syncNote?: string;
}

// Strictly two alternating box colors: White and Light Gray
const ALTERNATING_BOX_COLORS = ['#FFFFFF', '#E5E7EB'];

function getStatusBg(bar: any): string {
  if (bar.status === 'delayed') return '#F06E6E'; // Coral Red
  if (bar.status === 'tight' || (bar.extendedDays || 0) > 0 || (bar.lateStartDays || 0) > 0) {
    return '#FAEB3B'; // Bright Yellow
  }
  return '#3CC466'; // Bright Green
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toExcelColLetter(index: number): string {
  let n = index + 1;
  let label = '';
  while (n > 0) {
    const mod = (n - 1) % 26;
    label = String.fromCharCode(65 + mod) + label;
    n = Math.floor((n - mod) / 26);
  }
  return label;
}

function formatShortDate(iso: string): string {
  if (!iso || iso.length < 10) return iso;
  const day = iso.slice(8, 10);
  const monIdx = Math.max(0, Math.min(11, Number(iso.slice(5, 7)) - 1));
  return `${day}-${MONTHS_SHORT[monIdx]}`;
}

export const LinePlanSheetView: React.FC<LinePlanSheetViewProps> = ({
  linesOverride,
  scheduledBarsOverride,
  holidaysOverride,
  onCellClick,
  entityPrefix = 'LINE',
  sheetTabName = 'UNIT - 1 (LINE PLAN)',
  syncNote = 'Auto-synced with Sewing Plans',
}) => {
  const { selectedFactoryId, user } = useAuth();
  const canEditIe = user?.role === 'IE' || user?.role === 'Admin';
  const [colorMode, setColorMode] = useState<'style' | 'status'>('style');
  const [activeLinesOnly, setActiveLinesOnly] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [exporting, setExporting] = useState<boolean>(false);
  const [activeCell, setActiveCell] = useState<{ ref: string; value: string; bar?: any }>({ ref: 'A1', value: 'DATE' });

  const shouldFetch = !linesOverride || !scheduledBarsOverride;
  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['production-board', selectedFactoryId],
    enabled: shouldFetch,
    queryFn: async () =>
      (
        await api.get('/planning-management/production-board', {
          params: { factoryId: selectedFactoryId || undefined },
        })
      ).data,
  });

  const lines: any[] = linesOverride ?? data?.lines ?? [];
  const scheduledBars: any[] = scheduledBarsOverride ?? data?.scheduledBars ?? [];
  const holidays: string[] = holidaysOverride ?? data?.holidays ?? [];
  const holidaySet = useMemo(() => new Set(holidays), [holidays]);

  const isOffDay = (iso: string) => {
    const dt = new Date(`${iso}T00:00:00Z`);
    return dt.getUTCDay() === 0 || holidaySet.has(iso);
  };

  // Compute smart default date window covering scheduled bars (max 65 days initially)
  const autoRange = useMemo(() => {
    const starts = scheduledBars.map((b) => String(b.startDate || '').slice(0, 10)).filter(Boolean).sort();
    const ends = scheduledBars.map((b) => String(b.endDate || '').slice(0, 10)).filter(Boolean).sort();
    const todayIso = new Date().toISOString().slice(0, 10);
    const minStart = starts[0] || todayIso;
    const maxEnd = ends[ends.length - 1] || minStart;
    const sDt = new Date(`${minStart}T00:00:00Z`);
    const eDt = new Date(`${maxEnd}T00:00:00Z`);
    const capEnd = new Date(sDt.getTime());
    capEnd.setUTCDate(capEnd.getUTCDate() + 62);
    const clampedEnd = eDt > capEnd ? capEnd : eDt;
    // Always show at least 21 days for clean spreadsheet feel
    const minEnd = new Date(sDt.getTime());
    minEnd.setUTCDate(minEnd.getUTCDate() + 20);
    const finalEnd = clampedEnd < minEnd ? minEnd : clampedEnd;
    return { from: minStart, to: finalEnd.toISOString().slice(0, 10) };
  }, [scheduledBars]);

  useEffect(() => {
    if (!fromDate && autoRange.from) setFromDate(autoRange.from);
    if (!toDate && autoRange.to) setToDate(autoRange.to);
  }, [autoRange.from, autoRange.to, fromDate, toDate]);

  const effectiveFrom = fromDate || autoRange.from;
  const effectiveTo = toDate || autoRange.to;

  // Build exact per-bar daily plan quantities map (honoring custom schedule targets when unshifted)
  const barDailyQtyMap = useMemo(() => {
    const map = new Map<string, Record<string, number>>();
    for (const bar of scheduledBars) {
      const key = bar.barKey || `${bar.orderId}::${bar.sewingLineId}`;
      const qtyMap: Record<string, number> = {};
      const startIso = String(bar.startDate || '').slice(0, 10);
      const endIso = String(bar.endDate || '').slice(0, 10);
      if (!startIso || !endIso || startIso > endIso) {
        map.set(key, qtyMap);
        continue;
      }

      const hasShiftOrExt =
        (bar.extendedDays || 0) > 0 ||
        (bar.lateStartDays || 0) > 0 ||
        (bar.pushedDays || 0) > 0 ||
        Boolean(bar.isSimulated);
      const rawDayTargets: Record<string, number> = bar.dayTargets || {};
      const hasRawTargets = !hasShiftOrExt && Object.keys(rawDayTargets).length > 0;

      if (hasRawTargets) {
        let matched = 0;
        const cur = new Date(`${startIso}T00:00:00Z`);
        let guard = 0;
        while (cur.toISOString().slice(0, 10) <= endIso && guard < 180) {
          const iso = cur.toISOString().slice(0, 10);
          if (!isOffDay(iso) && rawDayTargets[iso] > 0) {
            qtyMap[iso] = rawDayTargets[iso];
            matched++;
          }
          cur.setUTCDate(cur.getUTCDate() + 1);
          guard++;
        }
        if (matched > 0) {
          map.set(key, qtyMap);
          continue;
        }
      }

      // Auto-distribute totalQuantity across working days [startIso .. endIso] using dailyCapacity
      const cap = Math.max(1, Number(bar.dailyCapacity) || 600);
      let rem = Math.max(0, Number(bar.totalQuantity) || 0);
      const cur = new Date(`${startIso}T00:00:00Z`);
      let guard = 0;
      while (cur.toISOString().slice(0, 10) <= endIso && guard < 180) {
        const iso = cur.toISOString().slice(0, 10);
        if (!isOffDay(iso)) {
          const take = rem > 0 ? Math.min(rem, cap) : 0;
          if (take > 0) {
            qtyMap[iso] = take;
            rem -= take;
          }
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
        guard++;
      }
      // If leftover remains due to rounding/cap clamp, attach to endIso
      if (rem > 0 && !isOffDay(endIso)) {
        qtyMap[endIso] = (qtyMap[endIso] || 0) + rem;
      }
      map.set(key, qtyMap);
    }
    return map;
  }, [scheduledBars, holidaySet]);

  // Filter bars by search term
  const matchedBars = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return scheduledBars;
    return scheduledBars.filter((b) =>
      `${b.internalOrderNo} ${b.styleNo} ${b.buyerName || ''} ${b.sewingLineName || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [scheduledBars, search]);

  // Build ordered date list
  const dateList = useMemo(() => {
    if (!effectiveFrom || !effectiveTo || effectiveFrom > effectiveTo) return [];
    const list: string[] = [];
    const cur = new Date(`${effectiveFrom}T00:00:00Z`);
    let guard = 0;
    while (cur.toISOString().slice(0, 10) <= effectiveTo && guard < 150) {
      list.push(cur.toISOString().slice(0, 10));
      cur.setUTCDate(cur.getUTCDate() + 1);
      guard++;
    }
    return list;
  }, [effectiveFrom, effectiveTo]);

  // Visible lines (optionally hide empty lines)
  const visibleLines = useMemo(() => {
    if (!activeLinesOnly) return lines;
    const activeIds = new Set(matchedBars.map((b) => String(b.sewingLineId)));
    return lines.filter((l) => activeIds.has(String(l._id)));
  }, [lines, activeLinesOnly, matchedBars]);

  // Assign strictly alternating White / Light Gray per line in chronological order
  // so consecutive styles on the same line never share the same box color
  const barAltColorMap = useMemo(() => {
    const colorMap = new Map<string, string>();
    const byLine = new Map<string, any[]>();
    for (const bar of matchedBars) {
      const lid = String(bar.sewingLineId || '');
      if (!byLine.has(lid)) byLine.set(lid, []);
      byLine.get(lid)!.push(bar);
    }
    for (const lineBars of byLine.values()) {
      lineBars.sort(
        (a, b) =>
          String(a.startDate || '').localeCompare(String(b.startDate || '')) ||
          String(a.internalOrderNo || '').localeCompare(String(b.internalOrderNo || '')) ||
          String(a.styleNo || '').localeCompare(String(b.styleNo || ''))
      );
      lineBars.forEach((bar, idx) => {
        const key = bar.barKey || `${bar.orderId}::${bar.sewingLineId}`;
        colorMap.set(key, ALTERNATING_BOX_COLORS[idx % 2]);
      });
    }
    return colorMap;
  }, [matchedBars]);

  // Pre-index active bars per (lineId, dateIso) so overlapping styles stack as Excel sub-rows!
  const cellIndex = useMemo(() => {
    const idx = new Map<string, Array<{ bar: any; planQty: number; bgHex: string }>>();
    for (const bar of matchedBars) {
      const key = bar.barKey || `${bar.orderId}::${bar.sewingLineId}`;
      const qtyMap = barDailyQtyMap.get(key) || {};
      const bgHex =
        colorMode === 'status'
          ? getStatusBg(bar)
          : barAltColorMap.get(key) || '#FFFFFF';

      for (const [iso, planQty] of Object.entries(qtyMap)) {
        if (!planQty || planQty <= 0) continue;
        const mapKey = `${bar.sewingLineId}::${iso}`;
        if (!idx.has(mapKey)) idx.set(mapKey, []);
        idx.get(mapKey)!.push({ bar, planQty, bgHex });
      }
    }
    return idx;
  }, [matchedBars, barDailyQtyMap, colorMode, barAltColorMap]);

  // Flatten date rows (emitting sub-rows only when 2+ styles overlap on the same line & date)
  const sheetRows = useMemo(() => {
    const rows: Array<{
      rowKey: string;
      dateIso: string;
      dateLabel: string;
      isOff: boolean;
      isFirstOfDate: boolean;
      dateRowSpan: number;
      cells: Array<{ bar: any; planQty: number; bgHex: string } | null>;
      rowTotal: number;
    }> = [];

    for (const iso of dateList) {
      const off = isOffDay(iso);
      const dateLabel = formatShortDate(iso);
      if (off) {
        rows.push({
          rowKey: iso,
          dateIso: iso,
          dateLabel,
          isOff: true,
          isFirstOfDate: true,
          dateRowSpan: 1,
          cells: visibleLines.map(() => null),
          rowTotal: 0,
        });
        continue;
      }

      let maxSub = 1;
      for (const ln of visibleLines) {
        const list = cellIndex.get(`${ln._id}::${iso}`);
        if (list && list.length > maxSub) maxSub = list.length;
      }

      for (let subIdx = 0; subIdx < maxSub; subIdx++) {
        let rowTotal = 0;
        const cells = visibleLines.map((ln) => {
          const entry = cellIndex.get(`${ln._id}::${iso}`)?.[subIdx] || null;
          if (entry) rowTotal += entry.planQty;
          return entry;
        });
        rows.push({
          rowKey: `${iso}__${subIdx}`,
          dateIso: iso,
          dateLabel,
          isOff: false,
          isFirstOfDate: subIdx === 0,
          dateRowSpan: maxSub,
          cells,
          rowTotal,
        });
      }
    }
    return rows;
  }, [dateList, visibleLines, cellIndex, holidaySet]);

  // Column totals per line + grand total
  const lineTotals = useMemo(() => {
    const totals = visibleLines.map(() => 0);
    let grand = 0;
    for (const r of sheetRows) {
      if (r.isOff) continue;
      r.cells.forEach((c, idx) => {
        if (c) {
          totals[idx] += c.planQty;
          grand += c.planQty;
        }
      });
    }
    return { totals, grand };
  }, [sheetRows, visibleLines]);

  const handleExportExcel = async () => {
    if (visibleLines.length === 0 || sheetRows.length === 0) {
      message.warning('No rows to export for the selected date range.');
      return;
    }
    setExporting(true);
    try {
      const payload = {
        sheetTitle: sheetTabName,
        lines: visibleLines.map((ln, idx) => ({
          _id: String(ln._id),
          label: `${entityPrefix} - ${idx + 1}${ln.lineCode ? ` (${ln.lineCode})` : ''}`,
        })),
        rows: sheetRows.map((r) => ({
          dateIso: r.dateIso,
          dateLabel: r.dateLabel,
          isOff: r.isOff,
          cells: r.cells.map((c) =>
            c
              ? {
                ioNo: String(c.bar.internalOrderNo || ''),
                styleNo: String(c.bar.styleNo || ''),
                orderQty: Number(c.bar.totalQuantity) || 0,
                planQty: Number(c.planQty) || 0,
                bgHex: c.bgHex,
              }
              : null
          ),
          rowTotal: r.rowTotal,
        })),
      };
      const res = await api.post('/planning-management/line-plan/export-live', payload, {
        responseType: 'blob',
      });
      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `UNIT-1-LINE-PLAN-${effectiveFrom}_to_${effectiveTo}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      message.success('Downloaded live UNIT - 1 (LINE PLAN) Excel sheet!');
    } catch (err: any) {
      message.error(err?.response?.data?.error || 'Could not export Excel sheet');
    } finally {
      setExporting(false);
    }
  };

  const queryClient = useQueryClient();
  const [importing, setImporting] = useState(false);

  const handleUploadExcel = async (file: File) => {
    setImporting(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('baseYear', String(effectiveFrom || '').slice(0, 4) || String(new Date().getFullYear()));
      const res = await api.post('/planning-management/line-plan/import-live', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const { updatedOrders = 0, updatedCells = 0, skippedOrders = [] } = res.data || {};
      message.success(
        `Updated ${updatedOrders} order(s) (${updatedCells} cell(s)) from Excel!${
          skippedOrders.length > 0 ? ` Skipped: ${skippedOrders.slice(0, 3).join(', ')}` : ''
        }`
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['production-board'] }),
        queryClient.invalidateQueries({ queryKey: ['excel-ledger'] }),
        queryClient.invalidateQueries({ queryKey: ['pm-orders'] }),
        queryClient.invalidateQueries({ queryKey: ['orders'] }),
        queryClient.invalidateQueries({ queryKey: ['plans'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);
      if (shouldFetch) refetch();
    } catch (err: any) {
      message.error(err?.response?.data?.error || 'Could not import Excel sheet');
    } finally {
      setImporting(false);
    }
    return false;
  };

  const gridBorder = '1px solid #D1D5DB';
  const hdrTopBg = '#E5E7EB';
  const hdrSubBg = '#F3F4F6';
  const excelChromeBg = '#F3F4F6';
  const offRowBg = '#F3F4F6';
  const emptyCellBg = '#FFFFFF';
  const dateColBg = '#F9FAFB';
  const rowNumWidth = 38;
  const dateColWidth = 82;
  const totalExcelCols = 1 + visibleLines.length * 4 + 1; // A=DATE, lines*4, TOTAL
  const fontMonoNums: React.CSSProperties = { fontVariantNumeric: 'tabular-nums' };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Clean Toolbar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <Space wrap size={6}>
          <Space size={4}>
            <span style={{ fontSize: 11.5, color: '#475569', fontWeight: 600 }}>From:</span>
            <Input
              type="date"
              size="small"
              value={effectiveFrom}
              onChange={(e) => setFromDate(e.target.value)}
              style={{ width: 124 }}
            />
          </Space>
          <Space size={4}>
            <span style={{ fontSize: 11.5, color: '#475569', fontWeight: 600 }}>To:</span>
            <Input
              type="date"
              size="small"
              value={effectiveTo}
              onChange={(e) => setToDate(e.target.value)}
              style={{ width: 124 }}
            />
          </Space>
          <Button
            size="small"
            onClick={() => {
              setFromDate(autoRange.from);
              setToDate(autoRange.to);
            }}
          >
            Auto Fit
          </Button>
          <Input
            size="small"
            allowClear
            prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
            placeholder="Filter IO / Style..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 145 }}
          />
          <Segmented
            size="small"
            value={colorMode}
            onChange={(v) => setColorMode(v as 'style' | 'status')}
            options={[
              { value: 'style', label: 'White / Gray' },
              { value: 'status', label: 'Status' },
            ]}
          />
          <Space size={4}>
            <Switch size="small" checked={activeLinesOnly} onChange={setActiveLinesOnly} />
            <span style={{ fontSize: 11, color: '#475569' }}>Active</span>
          </Space>
        </Space>

        <Space wrap size={8}>
          {shouldFetch && (
            <Button
              size="small"
              icon={<SyncOutlined spin={isFetching} />}
              onClick={() => refetch()}
            >
              Sync Live
            </Button>
          )}
          <Button size="small" icon={<PrinterOutlined />} onClick={() => window.print()}>
            Print
          </Button>
          {canEditIe ? (
            <Upload accept=".xlsx,.xls" showUploadList={false} beforeUpload={handleUploadExcel}>
              <Button
                size="small"
                icon={<UploadOutlined />}
                loading={importing}
                style={{ borderColor: '#2F6F4E', color: '#1E563A', fontWeight: 600 }}
              >
                Upload Excel
              </Button>
            </Upload>
          ) : (
            <Tag color="warning" style={{ margin: 0 }}>
              View Only (IE)
            </Tag>
          )}
          <Button
            size="small"
            type="primary"
            icon={<DownloadOutlined />}
            loading={exporting}
            style={{ background: '#111827', borderColor: '#111827' }}
            onClick={handleExportExcel}
          >
            Export Excel (.xlsx)
          </Button>
        </Space>
      </div>

      {/* Authentic Microsoft Excel Sheet View (White & Light Gray) */}
      {shouldFetch && isLoading ? (
        <div style={{ textAlign: 'center', padding: 60 }}>
          <Spin size="large" tip="Syncing live sewing plans into Excel sheet..." />
        </div>
      ) : visibleLines.length === 0 ? (
        <Empty description="No matching production lines found. Adjust 'Active lines only' or your filter." />
      ) : (
        <div
          style={{
            border: '1px solid #BFBFBF',
            background: '#FFFFFF',
            overflow: 'hidden',
            fontFamily: 'Calibri, "Segoe UI", Arial, sans-serif',
          }}
        >
          {/* Classic Excel Formula Bar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              borderBottom: '1px solid #D1D5DB',
              background: '#FFFFFF',
              height: 28,
              fontSize: 12,
            }}
          >
            <div
              style={{
                width: 68,
                padding: '0 8px',
                borderRight: '1px solid #D1D5DB',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 600,
                color: '#1F2937',
                background: '#FAFAFA',
              }}
            >
              {activeCell.ref}
            </div>
            <div
              style={{
                width: 34,
                borderRight: '1px solid #D1D5DB',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontStyle: 'italic',
                fontWeight: 700,
                color: '#6B7280',
                background: '#FAFAFA',
              }}
            >
              fx
            </div>
            <div
              style={{
                flex: 1,
                padding: '0 10px',
                color: '#111827',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {activeCell.value}
            </div>
            {onCellClick && activeCell.bar && (
              <Button
                size="small"
                type="primary"
                icon={<EditOutlined />}
                style={{
                  marginRight: 4,
                  height: 22,
                  fontSize: 11,
                  background: '#0F4C5C',
                  borderColor: '#0F4C5C',
                }}
                onClick={() => onCellClick(activeCell.bar)}
              >
                Edit {activeCell.bar.styleNo} (Syncs to Gantt)
              </Button>
            )}
          </div>

          <div style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: '70vh', width: '100%' }}>
            <table
              style={{
                borderCollapse: 'separate',
                borderSpacing: 0,
                width: 'max-content',
                minWidth: '100%',
                fontFamily: 'Calibri, "Segoe UI", Arial, sans-serif',
                fontSize: 11.5,
                color: '#111827',
                background: '#FFFFFF',
              }}
            >
              <thead>
                {/* Row 0: Excel Column Letters (A, B, C, D, ...) */}
                <tr style={{ height: 22 }}>
                  <th
                    style={{
                      background: excelChromeBg,
                      borderBottom: gridBorder,
                      borderRight: gridBorder,
                      width: rowNumWidth,
                      minWidth: rowNumWidth,
                      position: 'sticky',
                      left: 0,
                      top: 0,
                      zIndex: 10,
                      boxSizing: 'border-box',
                    }}
                  />
                  {Array.from({ length: totalExcelCols }, (_, cIdx) => (
                    <th
                      key={`col-letter-${cIdx}`}
                      style={{
                        background: excelChromeBg,
                        borderBottom: gridBorder,
                        borderRight: gridBorder,
                        textAlign: 'center',
                        fontWeight: 600,
                        fontSize: 11,
                        color: '#4B5563',
                        padding: '2px 4px',
                        position: 'sticky',
                        left: cIdx === 0 ? rowNumWidth : undefined,
                        top: 0,
                        zIndex: cIdx === 0 ? 9 : 6,
                        boxSizing: 'border-box',
                      }}
                    >
                      {toExcelColLetter(cIdx)}
                    </th>
                  ))}
                </tr>

                {/* Excel Row 1: DATE | LINE - 1 | LINE - 2 | ... | TOTAL */}
                <tr style={{ height: 26 }}>
                  <th
                    style={{
                      background: excelChromeBg,
                      borderBottom: gridBorder,
                      borderRight: gridBorder,
                      textAlign: 'center',
                      fontWeight: 600,
                      fontSize: 10.5,
                      color: '#4B5563',
                      width: rowNumWidth,
                      minWidth: rowNumWidth,
                      position: 'sticky',
                      left: 0,
                      top: 22,
                      zIndex: 9,
                      boxSizing: 'border-box',
                    }}
                  >
                    1
                  </th>
                  <th
                    rowSpan={2}
                    onClick={() => setActiveCell({ ref: 'A1', value: 'DATE' })}
                    style={{
                      background: hdrTopBg,
                      borderBottom: gridBorder,
                      borderRight: '1px solid #9CA3AF',
                      padding: '4px 8px',
                      textAlign: 'center',
                      fontWeight: 700,
                      fontSize: 11,
                      color: '#111827',
                      minWidth: dateColWidth,
                      width: dateColWidth,
                      position: 'sticky',
                      left: rowNumWidth,
                      top: 22,
                      zIndex: 8,
                      cursor: 'cell',
                      boxSizing: 'border-box',
                    }}
                  >
                    DATE
                  </th>
                  {visibleLines.map((ln, idx) => (
                    <th
                      key={ln._id}
                      colSpan={4}
                      onClick={() =>
                        setActiveCell({
                          ref: `${toExcelColLetter(1 + idx * 4)}1`,
                          value: `${entityPrefix} - ${idx + 1}${ln.lineCode ? ` (${ln.lineCode})` : ''}`,
                        })
                      }
                      style={{
                        background: hdrTopBg,
                        borderBottom: gridBorder,
                        borderRight: '1px solid #9CA3AF',
                        padding: '4px 8px',
                        textAlign: 'center',
                        fontWeight: 700,
                        fontSize: 11.5,
                        color: '#111827',
                        position: 'sticky',
                        top: 22,
                        zIndex: 5,
                        whiteSpace: 'nowrap',
                        cursor: 'cell',
                      }}
                    >
                      {entityPrefix} - {idx + 1}
                      {ln.lineCode ? (
                        <span style={{ fontWeight: 500, fontSize: 10, marginLeft: 5, color: '#4B5563' }}>
                          {ln.lineCode}
                        </span>
                      ) : null}
                    </th>
                  ))}
                  <th
                    rowSpan={2}
                    onClick={() =>
                      setActiveCell({ ref: `${toExcelColLetter(totalExcelCols - 1)}1`, value: 'TOTAL' })
                    }
                    style={{
                      background: hdrTopBg,
                      borderBottom: gridBorder,
                      padding: '4px 10px',
                      textAlign: 'center',
                      fontWeight: 700,
                      fontSize: 11,
                      color: '#111827',
                      minWidth: 78,
                      position: 'sticky',
                      top: 22,
                      zIndex: 5,
                      cursor: 'cell',
                    }}
                  >
                    TOTAL
                  </th>
                </tr>

                {/* Excel Row 2: IO.NO | STYLE NO | ORDER QTY | PLAN QTY */}
                <tr style={{ height: 28 }}>
                  <th
                    style={{
                      background: excelChromeBg,
                      borderBottom: gridBorder,
                      borderRight: gridBorder,
                      textAlign: 'center',
                      fontWeight: 600,
                      fontSize: 10.5,
                      color: '#4B5563',
                      width: rowNumWidth,
                      minWidth: rowNumWidth,
                      position: 'sticky',
                      left: 0,
                      top: 48,
                      zIndex: 9,
                      boxSizing: 'border-box',
                    }}
                  >
                    2
                  </th>
                  {visibleLines.map((ln) => (
                    <React.Fragment key={`sub-${ln._id}`}>
                      <th
                        style={{
                          background: hdrSubBg,
                          borderBottom: '1px solid #9CA3AF',
                          borderRight: gridBorder,
                          padding: '3px 6px',
                          textAlign: 'center',
                          fontWeight: 700,
                          fontSize: 10,
                          color: '#374151',
                          minWidth: 96,
                          position: 'sticky',
                          top: 48,
                          zIndex: 5,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        IO.NO
                      </th>
                      <th
                        style={{
                          background: hdrSubBg,
                          borderBottom: '1px solid #9CA3AF',
                          borderRight: gridBorder,
                          padding: '3px 6px',
                          textAlign: 'center',
                          fontWeight: 700,
                          fontSize: 10,
                          color: '#374151',
                          minWidth: 108,
                          position: 'sticky',
                          top: 48,
                          zIndex: 5,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        STYLE NO
                      </th>
                      <th
                        style={{
                          background: hdrSubBg,
                          borderBottom: '1px solid #9CA3AF',
                          borderRight: gridBorder,
                          padding: '3px 5px',
                          textAlign: 'center',
                          fontWeight: 700,
                          fontSize: 9.5,
                          color: '#374151',
                          minWidth: 70,
                          position: 'sticky',
                          top: 48,
                          zIndex: 5,
                          lineHeight: 1.1,
                        }}
                      >
                        ORDER
                        <br />
                        QTY
                      </th>
                      <th
                        style={{
                          background: hdrSubBg,
                          borderBottom: '1px solid #9CA3AF',
                          borderRight: '1px solid #9CA3AF',
                          padding: '3px 5px',
                          textAlign: 'center',
                          fontWeight: 700,
                          fontSize: 9.5,
                          color: '#374151',
                          minWidth: 66,
                          position: 'sticky',
                          top: 48,
                          zIndex: 5,
                          lineHeight: 1.1,
                        }}
                      >
                        PLAN
                        <br />
                        QTY
                      </th>
                    </React.Fragment>
                  ))}
                </tr>
              </thead>

              <tbody>
                {sheetRows.map((r, rowIdx) => {
                  const excelRowNum = rowIdx + 3;

                  if (r.isOff) {
                    const isSunday = new Date(`${r.dateIso}T00:00:00Z`).getUTCDay() === 0;
                    return (
                      <tr key={r.rowKey} style={{ background: offRowBg, height: 22 }}>
                        <td
                          style={{
                            background: excelChromeBg,
                            borderBottom: gridBorder,
                            borderRight: gridBorder,
                            textAlign: 'center',
                            fontSize: 10.5,
                            color: '#6B7280',
                            position: 'sticky',
                            left: 0,
                            zIndex: 4,
                            boxSizing: 'border-box',
                          }}
                        >
                          {excelRowNum}
                        </td>
                        <td
                          style={{
                            background: offRowBg,
                            borderBottom: gridBorder,
                            borderRight: '1px solid #9CA3AF',
                            padding: '2px 6px',
                            textAlign: 'center',
                            fontWeight: 600,
                            fontSize: 11,
                            color: '#4B5563',
                            position: 'sticky',
                            left: rowNumWidth,
                            zIndex: 3,
                            boxSizing: 'border-box',
                          }}
                        >
                          {r.dateLabel}
                        </td>
                        <td
                          colSpan={visibleLines.length * 4 + 1}
                          style={{
                            background: offRowBg,
                            borderBottom: gridBorder,
                            padding: '2px 10px',
                            textAlign: 'left',
                            fontWeight: 600,
                            fontSize: 10,
                            letterSpacing: '0.1em',
                            color: '#6B7280',
                          }}
                        >
                          {isSunday ? 'SUNDAY' : 'HOLIDAY'}
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <tr key={r.rowKey} style={{ height: 23 }}>
                      {/* Excel Row Number */}
                      <td
                        style={{
                          background: excelChromeBg,
                          borderBottom: gridBorder,
                          borderRight: gridBorder,
                          textAlign: 'center',
                          fontSize: 10.5,
                          color: '#6B7280',
                          position: 'sticky',
                          left: 0,
                          zIndex: 4,
                          boxSizing: 'border-box',
                        }}
                      >
                        {excelRowNum}
                      </td>

                      {r.isFirstOfDate && (
                        <td
                          rowSpan={r.dateRowSpan}
                          onClick={() => setActiveCell({ ref: `A${excelRowNum}`, value: r.dateLabel })}
                          style={{
                            background: dateColBg,
                            borderBottom: gridBorder,
                            borderRight: '1px solid #9CA3AF',
                            padding: '2px 6px',
                            textAlign: 'center',
                            fontWeight: 600,
                            fontSize: 11,
                            color: '#1F2937',
                            whiteSpace: 'nowrap',
                            position: 'sticky',
                            left: rowNumWidth,
                            zIndex: 3,
                            cursor: 'cell',
                            boxSizing: 'border-box',
                          }}
                        >
                          {r.dateLabel}
                        </td>
                      )}

                      {r.cells.map((cell, lIdx) => {
                        const ln = visibleLines[lIdx];
                        const baseColIdx = 1 + lIdx * 4;
                        if (!cell) {
                          return (
                            <React.Fragment key={`${r.rowKey}-${ln._id}`}>
                              <td style={{ background: emptyCellBg, borderBottom: gridBorder, borderRight: gridBorder, padding: '2px 5px' }} />
                              <td style={{ background: emptyCellBg, borderBottom: gridBorder, borderRight: gridBorder, padding: '2px 5px' }} />
                              <td style={{ background: emptyCellBg, borderBottom: gridBorder, borderRight: gridBorder, padding: '2px 5px' }} />
                              <td style={{ background: emptyCellBg, borderBottom: gridBorder, borderRight: '1px solid #9CA3AF', padding: '2px 5px' }} />
                            </React.Fragment>
                          );
                        }

                        const { bar, planQty, bgHex } = cell;
                        const refIo = `${toExcelColLetter(baseColIdx)}${excelRowNum}`;
                        const refStyle = `${toExcelColLetter(baseColIdx + 1)}${excelRowNum}`;
                        const refOrder = `${toExcelColLetter(baseColIdx + 2)}${excelRowNum}`;
                        const refPlan = `${toExcelColLetter(baseColIdx + 3)}${excelRowNum}`;
                        const styleText = `${bar.splitLabel ? `[${bar.splitLabel}] ` : ''}${bar.styleNo}`;

                        const tipTitle = (
                          <div style={{ fontSize: 11.5, lineHeight: 1.45 }}>
                            <div>
                              <strong>{ln.name || ln.lineCode}</strong> · {bar.internalOrderNo}
                            </div>
                            <div>
                              Style: <strong>{styleText}</strong>
                            </div>
                            <div>
                              Order Qty: <strong>{Number(bar.totalQuantity).toLocaleString()}</strong> · Day Plan:{' '}
                              <strong>{planQty.toLocaleString()}</strong>
                            </div>
                            <div>
                              Window: {bar.startDate} → {bar.endDate}
                              {bar.deliveryDate ? ` · Del: ${bar.deliveryDate}` : ''}
                            </div>
                            {onCellClick && (
                              <div style={{ opacity: 0.9, marginTop: 2, color: '#93C5FD' }}>
                                Click → &quot;Edit&quot; button (or Double-click) to update Gantt
                              </div>
                            )}
                          </div>
                        );

                        const cellBase = (ref: string, rightBorder: string): React.CSSProperties => ({
                          background: bgHex,
                          borderBottom: gridBorder,
                          borderRight: rightBorder,
                          color: '#111827',
                          padding: '2px 6px',
                          textAlign: 'center',
                          whiteSpace: 'nowrap',
                          cursor: 'cell',
                          outline: activeCell.ref === ref ? '2px solid #217346' : 'none',
                          outlineOffset: '-2px',
                          ...fontMonoNums,
                        });

                        return (
                          <React.Fragment key={`${r.rowKey}-${ln._id}`}>
                            <Tooltip title={tipTitle} mouseEnterDelay={0.35}>
                              <td
                                style={{ ...cellBase(refIo, gridBorder), fontSize: 10.5, color: '#374151' }}
                                onClick={() => setActiveCell({ ref: refIo, value: String(bar.internalOrderNo), bar })}
                                onDoubleClick={onCellClick ? () => onCellClick(bar) : undefined}
                              >
                                {bar.internalOrderNo}
                              </td>
                            </Tooltip>
                            <Tooltip title={tipTitle} mouseEnterDelay={0.35}>
                              <td
                                style={{ ...cellBase(refStyle, gridBorder), fontSize: 11, fontWeight: 600 }}
                                onClick={() => setActiveCell({ ref: refStyle, value: styleText, bar })}
                                onDoubleClick={onCellClick ? () => onCellClick(bar) : undefined}
                              >
                                {styleText}
                              </td>
                            </Tooltip>
                            <Tooltip title={tipTitle} mouseEnterDelay={0.35}>
                              <td
                                style={{ ...cellBase(refOrder, gridBorder), fontSize: 11 }}
                                onClick={() => setActiveCell({ ref: refOrder, value: String(bar.totalQuantity), bar })}
                                onDoubleClick={onCellClick ? () => onCellClick(bar) : undefined}
                              >
                                {Number(bar.totalQuantity).toLocaleString()}
                              </td>
                            </Tooltip>
                            <Tooltip title={tipTitle} mouseEnterDelay={0.35}>
                              <td
                                style={{ ...cellBase(refPlan, '1px solid #9CA3AF'), fontSize: 11, fontWeight: 700 }}
                                onClick={() => setActiveCell({ ref: refPlan, value: String(planQty), bar })}
                                onDoubleClick={onCellClick ? () => onCellClick(bar) : undefined}
                              >
                                {planQty.toLocaleString()}
                              </td>
                            </Tooltip>
                          </React.Fragment>
                        );
                      })}

                      <td
                        onClick={() =>
                          setActiveCell({
                            ref: `${toExcelColLetter(totalExcelCols - 1)}${excelRowNum}`,
                            value: r.rowTotal > 0 ? `=SUM(line plan qtys) = ${r.rowTotal}` : '',
                          })
                        }
                        style={{
                          background: '#F9FAFB',
                          borderBottom: gridBorder,
                          padding: '2px 8px',
                          textAlign: 'center',
                          fontWeight: 700,
                          color: r.rowTotal > 0 ? '#111827' : '#9CA3AF',
                          cursor: 'cell',
                          ...fontMonoNums,
                        }}
                      >
                        {r.rowTotal > 0 ? r.rowTotal.toLocaleString() : ''}
                      </td>
                    </tr>
                  );
                })}

                {/* Bottom TOTAL Row */}
                <tr style={{ background: hdrTopBg, fontWeight: 700, height: 26 }}>
                  <td
                    style={{
                      background: excelChromeBg,
                      borderBottom: gridBorder,
                      borderRight: gridBorder,
                      textAlign: 'center',
                      fontSize: 10.5,
                      color: '#6B7280',
                      position: 'sticky',
                      left: 0,
                      zIndex: 4,
                      boxSizing: 'border-box',
                    }}
                  >
                    {sheetRows.length + 3}
                  </td>
                  <td
                    style={{
                      background: hdrTopBg,
                      borderTop: '1px solid #9CA3AF',
                      borderRight: '1px solid #9CA3AF',
                      padding: '3px 6px',
                      textAlign: 'center',
                      fontSize: 11,
                      color: '#111827',
                      position: 'sticky',
                      left: rowNumWidth,
                      zIndex: 3,
                      boxSizing: 'border-box',
                    }}
                  >
                    TOTAL
                  </td>
                  {visibleLines.map((ln, idx) => (
                    <React.Fragment key={`tot-${ln._id}`}>
                      <td colSpan={3} style={{ background: hdrTopBg, borderTop: '1px solid #9CA3AF', borderRight: gridBorder, padding: '3px 6px' }} />
                      <td
                        style={{
                          background: hdrTopBg,
                          borderTop: '1px solid #9CA3AF',
                          borderRight: '1px solid #9CA3AF',
                          padding: '3px 6px',
                          textAlign: 'center',
                          fontWeight: 700,
                          color: '#111827',
                          ...fontMonoNums,
                        }}
                      >
                        {lineTotals.totals[idx] > 0 ? lineTotals.totals[idx].toLocaleString() : ''}
                      </td>
                    </React.Fragment>
                  ))}
                  <td
                    style={{
                      background: hdrTopBg,
                      borderTop: '1px solid #9CA3AF',
                      padding: '3px 8px',
                      textAlign: 'center',
                      fontWeight: 800,
                      color: '#111827',
                      ...fontMonoNums,
                    }}
                  >
                    {lineTotals.grand.toLocaleString()}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Classic Excel Bottom Sheet Tab Strip */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              background: '#E5E7EB',
              borderTop: '1px solid #BFBFBF',
              padding: '0 12px',
              height: 28,
              fontSize: 11.5,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div
                style={{
                  background: '#FFFFFF',
                  color: '#217346',
                  fontWeight: 700,
                  padding: '2px 14px',
                  borderLeft: '1px solid #BFBFBF',
                  borderRight: '1px solid #BFBFBF',
                  borderBottom: '2px solid #217346',
                  height: 28,
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                {sheetTabName}
              </div>
              <span style={{ color: '#4B5563', fontSize: 11 }}>
                {syncNote}
              </span>
            </div>
            <span style={{ color: '#4B5563', fontSize: 11, ...fontMonoNums }}>
              {visibleLines.length} lines · {dateList.length} dates · Total:{' '}
              <strong style={{ color: '#111827' }}>{lineTotals.grand.toLocaleString()} pcs</strong>
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
