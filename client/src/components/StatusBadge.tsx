import React from 'react';
import { Tag } from 'antd';

const STATUS_STYLES: Record<string, { bg: string; border: string; color: string; dot: string }> = {
  // Calm sage green — Ready / On time / Approved
  Ready: { bg: '#F0FDF4', border: '#BBF7D0', color: '#166534', dot: '#22C55E' },
  'On time': { bg: '#F0FDF4', border: '#BBF7D0', color: '#166534', dot: '#22C55E' },
  Approved: { bg: '#F0FDF4', border: '#BBF7D0', color: '#166534', dot: '#22C55E' },
  Completed: { bg: '#F0FDF4', border: '#BBF7D0', color: '#166534', dot: '#22C55E' },
  Active: { bg: '#F0FDF4', border: '#BBF7D0', color: '#166534', dot: '#22C55E' },
  Available: { bg: '#F0FDF4', border: '#BBF7D0', color: '#166534', dot: '#22C55E' },

  // Calm slate-blue — Active / In progress
  'In Use': { bg: '#EFF6FF', border: '#BFDBFE', color: '#1D4ED8', dot: '#3B82F6' },
  'In Production': { bg: '#EFF6FF', border: '#BFDBFE', color: '#1D4ED8', dot: '#3B82F6' },
  'In Planning': { bg: '#EFF6FF', border: '#BFDBFE', color: '#1D4ED8', dot: '#3B82F6' },
  'In Progress': { bg: '#EFF6FF', border: '#BFDBFE', color: '#1D4ED8', dot: '#3B82F6' },
  Submitted: { bg: '#EFF6FF', border: '#BFDBFE', color: '#1D4ED8', dot: '#3B82F6' },
  Locked: { bg: '#F1F5F9', border: '#CBD5E1', color: '#334155', dot: '#475569' },

  // Soft warm amber — Partial / At risk / Draft
  'Partially Ready': { bg: '#FFFBEB', border: '#FDE68A', color: '#92400E', dot: '#F59E0B' },
  'At risk': { bg: '#FFFBEB', border: '#FDE68A', color: '#92400E', dot: '#F59E0B' },
  High: { bg: '#FFFBEB', border: '#FDE68A', color: '#92400E', dot: '#F59E0B' },
  'Pending Approval': { bg: '#FFFBEB', border: '#FDE68A', color: '#92400E', dot: '#F59E0B' },
  'Draft Review': { bg: '#FFFBEB', border: '#FDE68A', color: '#92400E', dot: '#F59E0B' },
  Draft: { bg: '#FFFBEB', border: '#FDE68A', color: '#92400E', dot: '#F59E0B' },
  'On Leave': { bg: '#FFFBEB', border: '#FDE68A', color: '#92400E', dot: '#F59E0B' },

  // Soft rose red — Not ready / Overloaded / Shortage
  'Not Ready': { bg: '#FFF1F2', border: '#FECDD3', color: '#9F1239', dot: '#F43F5E' },
  'Not feasible': { bg: '#FFF1F2', border: '#FECDD3', color: '#9F1239', dot: '#F43F5E' },
  Overloaded: { bg: '#FFF1F2', border: '#FECDD3', color: '#9F1239', dot: '#F43F5E' },
  Shortage: { bg: '#FFF1F2', border: '#FECDD3', color: '#9F1239', dot: '#F43F5E' },
  Delayed: { bg: '#FFF1F2', border: '#FECDD3', color: '#9F1239', dot: '#F43F5E' },

  // Neutral slate — Unavailable / Inactive / Pending
  Pending: { bg: '#F8FAFC', border: '#E2E8F0', color: '#475569', dot: '#94A3B8' },
  Unavailable: { bg: '#F8FAFC', border: '#E2E8F0', color: '#64748B', dot: '#94A3B8' },
  Maintenance: { bg: '#F8FAFC', border: '#E2E8F0', color: '#64748B', dot: '#94A3B8' },
  'Under Maintenance': { bg: '#F8FAFC', border: '#E2E8F0', color: '#64748B', dot: '#94A3B8' },
  Inactive: { bg: '#F8FAFC', border: '#E2E8F0', color: '#64748B', dot: '#94A3B8' },
  Superseded: { bg: '#F8FAFC', border: '#E2E8F0', color: '#64748B', dot: '#94A3B8' },
};

const DEFAULT_STYLE = { bg: '#F8FAFC', border: '#E2E8F0', color: '#475569', dot: '#94A3B8' };

export const StatusBadge: React.FC<{ status?: string | null }> = ({ status }) => {
  const s = (status && STATUS_STYLES[status]) || DEFAULT_STYLE;
  return (
    <Tag
      style={{
        background: s.bg,
        borderColor: s.border,
        color: s.color,
        borderRadius: 999,
        paddingInline: 9,
        paddingBlock: 1,
        fontSize: 12,
        fontWeight: 500,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        marginRight: 0,
      }}
    >
      <span
        style={{
          width: 6,
          height: 6,
          borderRadius: '50%',
          backgroundColor: s.dot,
          display: 'inline-block',
        }}
      />
      {status || 'Unknown'}
    </Tag>
  );
};
