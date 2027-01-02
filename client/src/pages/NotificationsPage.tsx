import React, { useMemo, useState } from 'react';
import {
  Modal,
  Table,
  Tag,
  Button,
  Space,
  Typography,
  Segmented,
  Card,
  Spin,
  Empty,
} from 'antd';
import {
  ReloadOutlined,
  RightOutlined,
  WarningOutlined,
  StopOutlined,
  ClockCircleOutlined,
  ScissorOutlined,
  InboxOutlined,
  FallOutlined,
  CalendarOutlined,
  FileUnknownOutlined,
  TeamOutlined,
  HistoryOutlined,
  SendOutlined,
  BellOutlined,
} from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';

interface AlertCategoryDef {
  ruleKey: string;
  label: string;
  severity: 'critical' | 'warning' | 'info';
  subtitle: string;
  icon: React.ReactNode;
}

const ALERT_CATEGORIES: AlertCategoryDef[] = [
  { ruleKey: 'SHIPMENT_MISS', label: 'Shipment Miss', severity: 'critical', subtitle: 'End date past ship date', icon: <WarningOutlined /> },
  { ruleKey: 'LINE_STOPPAGE', label: 'Line Stoppage', severity: 'critical', subtitle: 'Zero output on IoT line', icon: <StopOutlined /> },
  { ruleKey: 'TNA_DELAY', label: 'T&A Vendor Delay', severity: 'critical', subtitle: 'Fabric / VAP / Emb overdue', icon: <ClockCircleOutlined /> },
  { ruleKey: 'CUTTING_STARVATION', label: 'Cutting Risk', severity: 'critical', subtitle: 'Cutting ends after sewing', icon: <ScissorOutlined /> },
  { ruleKey: 'MATERIAL_HOLD', label: 'Material Hold', severity: 'critical', subtitle: '3M fabric / trim shortage', icon: <InboxOutlined /> },
  { ruleKey: 'OUTPUT_DROP', label: 'Output Drop', severity: 'warning', subtitle: 'Mid-shift speed drop', icon: <FallOutlined /> },
  { ruleKey: 'SEWING_LATE_START', label: 'Late Start', severity: 'warning', subtitle: 'Not started on planned date', icon: <CalendarOutlined /> },
  { ruleKey: 'MISSING_OB_SMV', label: 'Missing OB / SMV', severity: 'warning', subtitle: 'Orders needing OB chart', icon: <FileUnknownOutlined /> },
  { ruleKey: 'MANPOWER_GAP', label: 'Manpower Gap', severity: 'warning', subtitle: 'Line operator shortage', icon: <TeamOutlined /> },
  { ruleKey: 'GOVERNANCE_CHANGE', label: 'Plan Changes', severity: 'warning', subtitle: 'Deletes / unschedules', icon: <HistoryOutlined /> },
  { ruleKey: 'UPCOMING_DISPATCH', label: 'Upcoming Shipments', severity: 'info', subtitle: 'Due in next 7 days', icon: <SendOutlined /> },
  { ruleKey: 'STYLE_COMPLETED', label: 'Style Completed', severity: 'info', subtitle: 'Finished on sewing line', icon: <BellOutlined /> },
  { ruleKey: 'STYLE_CHANGEOVER', label: 'Style Changeover', severity: 'warning', subtitle: 'Line switched A → B', icon: <HistoryOutlined /> },
  { ruleKey: 'LEAD_TIME_RISK', label: 'Lead-Time Risk', severity: 'critical', subtitle: 'Confirmed LT exceeds ship', icon: <WarningOutlined /> },
  { ruleKey: 'ALL', label: 'All Alerts', severity: 'info', subtitle: 'Every active alert', icon: <BellOutlined /> },
];

export const NotificationsPage: React.FC = () => {
  const navigate = useNavigate();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [sevFilter, setSevFilter] = useState<'all' | 'critical' | 'warning' | 'info'>('all');

  const { data: digest, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['notifications-digest'],
    queryFn: async () => (await api.get('/notifications/digest')).data,
    staleTime: 30 * 1000,
  });

  const alerts: any[] = digest?.alerts || [];

  const countsByRule = useMemo(() => {
    const map: Record<string, number> = { ALL: alerts.length };
    for (const a of alerts) {
      map[a.ruleKey] = (map[a.ruleKey] || 0) + 1;
    }
    return map;
  }, [alerts]);

  const visibleCategories = useMemo(
    () => (sevFilter === 'all' ? ALERT_CATEGORIES : ALERT_CATEGORIES.filter((c) => c.severity === sevFilter || c.ruleKey === 'ALL')),
    [sevFilter]
  );

  const activeCategory = ALERT_CATEGORIES.find((c) => c.ruleKey === selectedKey) || null;
  const activeRows = useMemo(() => {
    if (!selectedKey) return [];
    if (selectedKey === 'ALL') return alerts;
    return alerts.filter((a) => a.ruleKey === selectedKey);
  }, [alerts, selectedKey]);

  const priorityRows = useMemo(
    () => alerts.filter((a) => a.severity === 'critical').slice(0, 6),
    [alerts]
  );

  if (isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" tip="Loading alerts..." />
      </div>
    );
  }

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* Clean Header Bar */}
      <div
        className="page-header"
        style={{ marginBottom: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}
      >
        <div>
          <h2 style={{ margin: 0 }}>Alerts</h2>
          <Typography.Text style={{ color: '#64748B', fontSize: 13 }}>
            {alerts.length} active alert(s) · Tap any card to view details.
          </Typography.Text>
        </div>
        <Space wrap size={8}>
          <Segmented
            value={sevFilter}
            onChange={(v) => setSevFilter(v as any)}
            options={[
              { value: 'all', label: 'All' },
              { value: 'critical', label: 'Critical' },
              { value: 'warning', label: 'Warning' },
              { value: 'info', label: 'Info' },
            ]}
          />
          <Button icon={<ReloadOutlined spin={isFetching} />} onClick={() => refetch()}>
            Refresh
          </Button>
        </Space>
      </div>

      {/* Balanced 4-Column Minimal Icon Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
          gap: 12,
        }}
      >
        {visibleCategories.map((cat) => {
          const count = countsByRule[cat.ruleKey] || 0;
          const isActive = count > 0;
          const color = !isActive
            ? '#94A3B8'
            : cat.severity === 'critical'
            ? '#DC2626'
            : cat.severity === 'warning'
            ? '#D97706'
            : '#0F4C5C';
          const iconBg = !isActive
            ? '#F1F5F9'
            : cat.severity === 'critical'
            ? '#FEE2E2'
            : cat.severity === 'warning'
            ? '#FEF3C7'
            : '#E6F2F5';

          return (
            <div
              key={cat.ruleKey}
              onClick={() => setSelectedKey(cat.ruleKey)}
              style={{
                background: '#FFFFFF',
                border: '1px solid #E2E8F0',
                borderRadius: 12,
                padding: '14px 16px',
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                cursor: 'pointer',
                transition: 'border-color 0.15s ease, background 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = color;
                e.currentTarget.style.background = '#F8FAFC';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = '#E2E8F0';
                e.currentTarget.style.background = '#FFFFFF';
              }}
            >
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 10,
                  background: iconBg,
                  color,
                  fontSize: 18,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {cat.icon}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: '#0F172A', lineHeight: 1.25 }}>
                  {cat.label}
                </div>
                <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {cat.subtitle}
                </div>
              </div>
              <div style={{ fontSize: 22, fontWeight: 700, color: isActive ? color : '#CBD5E1', fontVariantNumeric: 'tabular-nums' }}>
                {count}
              </div>
            </div>
          );
        })}
      </div>

      {/* Priority Critical Alerts List Below (cleanly uses lower space) */}
      <Card
        size="small"
        style={{ borderRadius: 12, borderColor: '#E2E8F0' }}
        bodyStyle={{ padding: '0' }}
        title={<span style={{ fontSize: 13.5, fontWeight: 700, color: '#0F172A' }}>Priority Critical Alerts</span>}
        extra={
          <Button size="small" type="link" onClick={() => setSelectedKey('ALL')}>
            View All ({alerts.length}) <RightOutlined />
          </Button>
        }
      >
        {priorityRows.length === 0 ? (
          <div style={{ padding: 24 }}>
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No critical alerts right now." />
          </div>
        ) : (
          <Table
            size="small"
            pagination={false}
            rowKey="alertKey"
            dataSource={priorityRows}
            scroll={{ x: 720 }}
            columns={[
              {
                title: 'Type',
                dataIndex: 'title',
                width: 210,
                render: (v: string) => <strong style={{ color: '#991B1B', fontSize: 12.5 }}>{v}</strong>,
              },
              {
                title: 'Order / Style',
                width: 145,
                render: (_: any, r: any) =>
                  r.orderNo || r.styleNo ? (
                    <span style={{ fontSize: 12.5 }}>
                      <strong>{r.orderNo || '—'}</strong> {r.styleNo ? `· ${r.styleNo}` : ''}
                    </span>
                  ) : (
                    '—'
                  ),
              },
              {
                title: 'Details',
                dataIndex: 'message',
                render: (v: string) => <span style={{ fontSize: 12.5, color: '#334155' }}>{v}</span>,
              },
              {
                title: 'Open',
                width: 110,
                align: 'center' as const,
                render: (_: any, r: any) => (
                  <Button size="small" type="link" onClick={() => navigate(r.modulePath || '/')}>
                    {r.moduleLabel} <RightOutlined />
                  </Button>
                ),
              },
            ]}
          />
        )}
      </Card>

      {/* Centered Details Modal (Frozen Header, Scrollable Rows) */}
      <Modal
        centered
        open={Boolean(activeCategory)}
        onCancel={() => setSelectedKey(null)}
        footer={null}
        width="92vw"
        style={{ maxWidth: 980 }}
        title={
          activeCategory ? (
            <Space size={8}>
              {activeCategory.icon}
              <span style={{ fontWeight: 700, color: '#0F172A' }}>{activeCategory.label}</span>
              <Tag style={{ margin: 0, borderRadius: 999 }}>{activeRows.length}</Tag>
            </Space>
          ) : null
        }
      >
        {activeRows.length === 0 ? (
          <Empty description={`No ${activeCategory?.label.toLowerCase() || ''} alerts right now.`} />
        ) : (
          <Table
            size="small"
            bordered
            sticky
            pagination={false}
            rowKey="alertKey"
            dataSource={activeRows}
            scroll={{ x: 760, y: '55vh' }}
            columns={[
              {
                title: 'Severity',
                dataIndex: 'severity',
                width: 90,
                align: 'center' as const,
                render: (v: string) => (
                  <Tag color={v === 'critical' ? 'error' : v === 'warning' ? 'warning' : 'default'} style={{ margin: 0 }}>
                    {v === 'critical' ? 'Critical' : v === 'warning' ? 'Warning' : 'Info'}
                  </Tag>
                ),
              },
              {
                title: 'Order / Style',
                width: 150,
                render: (_: any, r: any) =>
                  r.orderNo || r.styleNo ? (
                    <div>
                      <strong>{r.orderNo || '—'}</strong>
                      <div style={{ fontSize: 11, color: '#64748B' }}>{r.styleNo || ''}</div>
                    </div>
                  ) : (
                    '—'
                  ),
              },
              {
                title: 'Alert Details',
                render: (_: any, r: any) => <span style={{ fontSize: 12.5 }}>{r.message}</span>,
              },
              {
                title: 'Module',
                width: 115,
                align: 'center' as const,
                render: (_: any, r: any) => (
                  <Button
                    size="small"
                    type="link"
                    onClick={() => {
                      setSelectedKey(null);
                      navigate(r.modulePath || '/');
                    }}
                  >
                    {r.moduleLabel} <RightOutlined />
                  </Button>
                ),
              },
            ]}
          />
        )}
      </Modal>
    </Space>
  );
};
