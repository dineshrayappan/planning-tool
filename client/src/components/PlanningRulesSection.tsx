import React, { useEffect, useState } from 'react';
import {
  Card,
  Table,
  Input,
  InputNumber,
  Select,
  Button,
  Space,
  Tag,
  Typography,
  Popconfirm,
  message,
} from 'antd';
import { PlusOutlined, SaveOutlined, DeleteOutlined, UndoOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';

const STORAGE_KEY = 'spt_client_planning_rules_v1';

export interface CustomRuleRow {
  id: string;
  area: string;
  rule: string;
  notes: string;
}

interface PlanningRulesData {
  cuttingNoWapDays: number;
  cuttingWithWapDays: number;
  cuttingDoubleWapDays: number;
  workingMinutesPerDay: number;
  defaultEfficiencyPct: number;
  tightBufferDays: number;
  easyLines: string[];
  mediumLines: string[];
  hardLines: string[];
  customRules: CustomRuleRow[];
}

const DEFAULT_RULES: PlanningRulesData = {
  cuttingNoWapDays: 5,
  cuttingWithWapDays: 20,
  cuttingDoubleWapDays: 20,
  workingMinutesPerDay: 480,
  defaultEfficiencyPct: 60,
  tightBufferDays: 2,
  easyLines: ['UNIT-1-L01', 'UNIT-1-L02'],
  mediumLines: ['UNIT-1-L03', 'UNIT-1-L04'],
  hardLines: ['UNIT-1-L05', 'UNIT-1-L06'],
  customRules: [
    {
      id: 'r1',
      area: 'Cutting Plan',
      rule: 'With WAP / Embroidery / Print: Cutting starts 20 working days before Sewing Start.',
      notes: 'Skips Sundays and factory holidays.',
    },
    {
      id: 'r2',
      area: 'Cutting Plan',
      rule: 'Direct Order (No WAP): Cutting starts 5 working days before Sewing Start.',
      notes: 'Direct Order → Cutting → Sewing.',
    },
    {
      id: 'r3',
      area: '3M Check',
      rule: 'Verify Manpower, Machine, and Material before starting any sewing line.',
      notes: 'Method check removed per factory workflow.',
    },
  ],
};

function loadSavedRules(): PlanningRulesData {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_RULES;
    return { ...DEFAULT_RULES, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_RULES;
  }
}

export const PlanningRulesSection: React.FC = () => {
  const [rules, setRules] = useState<PlanningRulesData>(loadSavedRules);
  const [dirty, setDirty] = useState(false);

  const { data: lines = [] } = useQuery({
    queryKey: ['rules-sewing-lines'],
    queryFn: async () => (await api.get('/masters/lines')).data,
  });

  const lineOptions = (lines as any[]).map((l) => ({
    value: l.lineCode || l.name,
    label: `${l.lineCode || l.name} (${l.name})`,
  }));

  useEffect(() => {
    setRules(loadSavedRules());
  }, []);

  const updateField = <K extends keyof PlanningRulesData>(key: K, val: PlanningRulesData[K]) => {
    setRules((prev) => ({ ...prev, [key]: val }));
    setDirty(true);
  };

  const saveRules = () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rules));
    setDirty(false);
    message.success('Planning Rules saved!');
  };

  const resetDefaults = () => {
    setRules(DEFAULT_RULES);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_RULES));
    setDirty(false);
    message.info('Reset to ESSTEE default rules.');
  };

  const addCustomRule = () => {
    updateField('customRules', [
      ...rules.customRules,
      { id: `r-${Date.now()}`, area: 'General', rule: '', notes: '' },
    ]);
  };

  const updateCustomRule = (id: string, field: keyof CustomRuleRow, val: string) => {
    updateField(
      'customRules',
      rules.customRules.map((r) => (r.id === id ? { ...r, [field]: val } : r))
    );
  };

  const removeCustomRule = (id: string) => {
    updateField(
      'customRules',
      rules.customRules.filter((r) => r.id !== id)
    );
  };

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      {/* Top Action Strip */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <Typography.Text strong style={{ fontSize: 15, color: '#0F172A' }}>
            Client Planning Rule Box (ESSTEE Standard Procedures)
          </Typography.Text>
          <div style={{ fontSize: 12, color: '#64748B' }}>
            Stores cutting lead times, WAP rules, line complexity allocation (Easy / Medium / Hard), and custom factory SOPs.
          </div>
        </div>
        <Space>
          <Popconfirm title="Reset all rules to ESSTEE defaults?" onConfirm={resetDefaults}>
            <Button icon={<UndoOutlined />}>Reset Defaults</Button>
          </Popconfirm>
          <Button type="primary" icon={<SaveOutlined />} disabled={!dirty} onClick={saveRules}>
            Save Rules
          </Button>
        </Space>
      </div>

      {/* 1. Cutting & WAP Lead-Time Rules */}
      <Card
        size="small"
        title={<span style={{ fontWeight: 700, color: '#0F4C5C' }}>1. Cutting &amp; WAP Lead-Time Rules (Working Days Before Sewing Start)</span>}
        style={{ borderColor: '#CBD5E1', borderRadius: 10 }}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Direct Order (No WAP)</div>
            <InputNumber
              min={0}
              max={60}
              value={rules.cuttingNoWapDays}
              onChange={(v) => updateField('cuttingNoWapDays', Number(v) || 0)}
              addonAfter="days"
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>With Single WAP / Print / Emb</div>
            <InputNumber
              min={0}
              max={90}
              value={rules.cuttingWithWapDays}
              onChange={(v) => updateField('cuttingWithWapDays', Number(v) || 0)}
              addonAfter="days"
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>With Double WAP</div>
            <InputNumber
              min={0}
              max={90}
              value={rules.cuttingDoubleWapDays}
              onChange={(v) => updateField('cuttingDoubleWapDays', Number(v) || 0)}
              addonAfter="days"
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Working Min / Day</div>
            <InputNumber
              min={60}
              max={1440}
              value={rules.workingMinutesPerDay}
              onChange={(v) => updateField('workingMinutesPerDay', Number(v) || 480)}
              addonAfter="min"
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Default Efficiency</div>
            <InputNumber
              min={10}
              max={120}
              value={rules.defaultEfficiencyPct}
              onChange={(v) => updateField('defaultEfficiencyPct', Number(v) || 60)}
              addonAfter="%"
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Tight Buffer Warning</div>
            <InputNumber
              min={0}
              max={15}
              value={rules.tightBufferDays}
              onChange={(v) => updateField('tightBufferDays', Number(v) || 2)}
              addonAfter="days"
              style={{ width: '100%' }}
            />
          </div>
        </div>
      </Card>

      {/* 2. Line Complexity Mapping (Easy / Medium / Hard) */}
      <Card
        size="small"
        title={<span style={{ fontWeight: 700, color: '#0F4C5C' }}>2. Sewing Line Style Complexity Rules (Which Line Runs Which Style)</span>}
        style={{ borderColor: '#CBD5E1', borderRadius: 10 }}
      >
        <Table
          size="small"
          bordered
          pagination={false}
          rowKey="level"
          dataSource={[
            { level: 'Easy / Basic', tagColor: 'green', field: 'easyLines' as const, hint: 'Basic tees, simple round neck, high output styles' },
            { level: 'Medium', tagColor: 'orange', field: 'mediumLines' as const, hint: 'Collar, placket, piping, semi-critical styles' },
            { level: 'Hard / Critical', tagColor: 'red', field: 'hardLines' as const, hint: 'Complex jackets, multi-operation, heavy workmanship' },
          ]}
          columns={[
            {
              title: 'Style Level',
              width: 150,
              render: (_: any, r: any) => <Tag color={r.tagColor} style={{ margin: 0, fontWeight: 700 }}>{r.level}</Tag>,
            },
            {
              title: 'Assigned Sewing Lines',
              render: (_: any, r: { level: string; tagColor: string; field: 'easyLines' | 'mediumLines' | 'hardLines'; hint: string }) => (
                <Select
                  mode="tags"
                  style={{ width: '100%' }}
                  placeholder="Select or type line codes (e.g. UNIT-1-L01)"
                  value={rules[r.field]}
                  onChange={(vals) => updateField(r.field, vals)}
                  options={lineOptions}
                />
              ),
            },
            {
              title: 'Guidance',
              dataIndex: 'hint',
              width: 300,
              render: (v: string) => <span style={{ fontSize: 12, color: '#475569' }}>{v}</span>,
            },
          ]}
        />
      </Card>

      {/* 3. Custom Procedure / Client Rules */}
      <Card
        size="small"
        title={<span style={{ fontWeight: 700, color: '#0F4C5C' }}>3. Custom Factory Rules &amp; Procedures</span>}
        extra={
          <Button size="small" icon={<PlusOutlined />} onClick={addCustomRule}>
            Add Rule
          </Button>
        }
        style={{ borderColor: '#CBD5E1', borderRadius: 10 }}
      >
        <Table
          size="small"
          bordered
          pagination={false}
          rowKey="id"
          dataSource={rules.customRules}
          columns={[
            {
              title: 'Area',
              width: 145,
              render: (_: any, r: CustomRuleRow) => (
                <Select
                  size="small"
                  style={{ width: '100%' }}
                  value={r.area}
                  onChange={(v) => updateCustomRule(r.id, 'area', v)}
                  options={['Cutting Plan', 'Sewing Plan', 'WAP / T&A', '3M Check', 'Quality', 'Dispatch', 'General'].map((a) => ({ value: a, label: a }))}
                />
              ),
            },
            {
              title: 'Rule / Procedure',
              render: (_: any, r: CustomRuleRow) => (
                <Input
                  size="small"
                  value={r.rule}
                  placeholder="Describe the rule clearly..."
                  onChange={(e) => updateCustomRule(r.id, 'rule', e.target.value)}
                />
              ),
            },
            {
              title: 'Notes',
              width: 240,
              render: (_: any, r: CustomRuleRow) => (
                <Input
                  size="small"
                  value={r.notes}
                  placeholder="Optional notes"
                  onChange={(e) => updateCustomRule(r.id, 'notes', e.target.value)}
                />
              ),
            },
            {
              title: '',
              width: 52,
              align: 'center' as const,
              render: (_: any, r: CustomRuleRow) => (
                <Button size="small" danger type="text" icon={<DeleteOutlined />} onClick={() => removeCustomRule(r.id)} />
              ),
            },
          ]}
        />
      </Card>
    </Space>
  );
};
