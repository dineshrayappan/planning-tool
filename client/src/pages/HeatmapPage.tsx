import React, { useState } from 'react';
import { Card, Typography, Space, Input, Tag, Tooltip, Spin } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';

const CELL_STYLE: Record<string, { bg: string; color: string }> = {
  Available: { bg: '#F0FDF4', color: '#166534' },
  High: { bg: '#FFFBEB', color: '#92400E' },
  Overloaded: { bg: '#FFF1F2', color: '#9F1239' },
  Unavailable: { bg: '#F1F5F9', color: '#64748B' },
};

export const HeatmapPage: React.FC = () => {
  const { selectedFactoryId } = useAuth();
  const [startDate, setStartDate] = useState('2026-12-20');

  const { data, isLoading } = useQuery({
    queryKey: ['heatmap', selectedFactoryId, startDate],
    queryFn: async () =>
      (
        await api.get('/plans/capacity-heatmap', {
          params: { factoryId: selectedFactoryId || undefined, startDate, days: 16 },
        })
      ).data,
  });

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Capacity Heatmap</h2>
          <Typography.Text type="secondary">
            Sewing line utilisation by date. Holidays, Sundays and lines under maintenance show as Unavailable.
          </Typography.Text>
        </div>
        <Space>
          <Typography.Text type="secondary">Start Date:</Typography.Text>
          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </Space>
      </div>

      <Space wrap style={{ marginBottom: 14 }}>
        <Tag color="success">Available (≤ 85%)</Tag>
        <Tag color="warning">High Utilisation (86–100%)</Tag>
        <Tag color="error">Overloaded (&gt; 100%)</Tag>
        <Tag color="default">Unavailable (Off / Maintenance)</Tag>
      </Space>

      <Card className="stat-card" bodyStyle={{ padding: 0, overflowX: 'auto' }}>
        {isLoading ? (
          <div style={{ padding: 48, textAlign: 'center' }}><Spin /></div>
        ) : (
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead>
              <tr style={{ background: '#fafafa', borderBottom: '1px solid #e8edf3' }}>
                <th style={{ padding: '10px 14px', textAlign: 'left', minWidth: 200, position: 'sticky', left: 0, background: '#fafafa', zIndex: 2 }}>
                  Sewing Line
                </th>
                {(data?.dateColumns || []).map((d: string) => (
                  <th key={d} style={{ padding: '8px 4px', fontSize: 11, textAlign: 'center', minWidth: 68 }}>
                    {d.slice(5)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(data?.rows || []).map((row: any) => (
                <tr key={row.lineId} style={{ borderBottom: '1px solid #f0f2f5' }}>
                  <td style={{ padding: '10px 14px', position: 'sticky', left: 0, background: '#fff', zIndex: 1, borderRight: '1px solid #f0f2f5' }}>
                    <strong>{row.lineCode}</strong>
                    <div style={{ fontSize: 12, color: '#6b7280' }}>{row.lineName}</div>
                  </td>
                  {row.cells.map((cell: any) => {
                    const st = CELL_STYLE[cell.status] || CELL_STYLE.Available;
                    return (
                      <td key={cell.date} style={{ padding: 4 }}>
                        <Tooltip
                          title={
                            cell.status === 'Unavailable'
                              ? `Unavailable (${cell.reason})`
                              : `${cell.plannedQty} / ${cell.capacityQty} pcs (${cell.utilisationPct}%) ${cell.orders?.join(', ') || ''}`
                          }
                        >
                          <div className="heatmap-cell" style={{ background: st.bg, color: st.color }}>
                            {cell.status === 'Unavailable' ? '—' : `${cell.utilisationPct}%`}
                          </div>
                        </Tooltip>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
};
