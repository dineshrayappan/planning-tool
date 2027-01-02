import React, { useMemo, useState, useEffect } from 'react';
import {
  Modal,
  Tabs,
  Table,
  Input,
  InputNumber,
  Select,
  Button,
  Space,
  Tag,
  Row,
  Col,
  Card,
  Alert,
  Empty,
  Switch,
  message,
} from 'antd';
import {
  SaveOutlined,
  PlusOutlined,
  DeleteOutlined,
  WarningOutlined,
  CheckCircleOutlined,
  FileExcelOutlined,
} from '@ant-design/icons';
import { api } from '../api';

const DEFAULT_TF: Record<string, { factor: number; needlePct: number; looperPct: number }> = {
  '4TOL': { factor: 18, needlePct: 0.25, looperPct: 0.75 },
  '3TOL': { factor: 15, needlePct: 0.2, looperPct: 0.8 },
  '2TFL': { factor: 5.5, needlePct: 0.25, looperPct: 0.75 },
  '3TFL': { factor: 18, needlePct: 0.3, looperPct: 0.7 },
  '4TFL': { factor: 24, needlePct: 0.35, looperPct: 0.65 },
  '5TFL': { factor: 28, needlePct: 0.3, looperPct: 0.7 },
  '6TFS': { factor: 33, needlePct: 0.3, looperPct: 0.7 },
  DNLS: { factor: 5, needlePct: 0.5, looperPct: 0.5 },
  SNLS: { factor: 2.5, needlePct: 0.5, looperPct: 0.5 },
  'ZIG ZAG': { factor: 15, needlePct: 0.5, looperPct: 0.5 },
  ZIGZAG: { factor: 7, needlePct: 0.5, looperPct: 0.5 },
  BARTACK: { factor: 50, needlePct: 0.5, looperPct: 0.5 },
  'O/E': { factor: 35, needlePct: 0.3, looperPct: 0.7 },
  BUTTONHOLE: { factor: 50, needlePct: 1, looperPct: 0 },
  BUTTON: { factor: 50, needlePct: 1, looperPct: 0 },
  'BUTTON HOLE': { factor: 50, needlePct: 1, looperPct: 0 },
  'BUTTON MC': { factor: 40, needlePct: 1, looperPct: 0 },
  MANUAL: { factor: 0, needlePct: 0, looperPct: 0 },
  MORGAN: { factor: 0, needlePct: 0, looperPct: 0 },
  TABLE: { factor: 0, needlePct: 0, looperPct: 0 },
  'I-TABLE': { factor: 0, needlePct: 0, looperPct: 0 },
  CHECKER: { factor: 0, needlePct: 0, looperPct: 0 },
};

const MANUAL_SET = new Set(['MANUAL', 'TABLE', 'I-TABLE', 'CHECKER', 'HELPER', 'NONE', '']);

export interface ObtcImportPreviewModalProps {
  open: boolean;
  previewData: any | null;
  existingChartId: string | null;
  onClose: () => void;
  onSaved: (savedChart: any) => void;
}

export const ObtcImportPreviewModal: React.FC<ObtcImportPreviewModalProps> = ({
  open,
  previewData,
  existingChartId,
  onClose,
  onSaved,
}) => {
  const [header, setHeader] = useState<any>({});
  const [rows, setRows] = useState<any[]>([]);
  const [cuttingRows, setCuttingRows] = useState<any[]>([]);
  const [threadFactors, setThreadFactors] = useState<Record<string, any>>(DEFAULT_TF);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<string>('ob');
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (!previewData) return;
    setHeader({
      sourceFormat: previewData.sourceFormat || 'single_obtc',
      sheetsDetected: previewData.sheetsDetected || [],
      companyName: previewData.companyName || 'ESSTEE EXPORTS INDIA PVT,LTD',
      description: previewData.description || '',
      buyer: previewData.buyer || '',
      ioNo: previewData.ioNo || '',
      styleNo: previewData.styleNo || '',
      orderQty: Number(previewData.orderQty) || 0,
      productCategory: previewData.productCategory || 'Men',
      complexity: previewData.complexity || 'Basic',
      factory: previewData.factory || 'UNIT 1',
      preparedOn: previewData.preparedOn || new Date().toISOString().slice(0, 10),
      preparedBy: previewData.preparedBy || '',
      projectionDate: previewData.projectionDate || '',
      expectedCapacityMin: Number(previewData.expectedCapacityMin) || 0,
      expectedCapacityMax: Number(previewData.expectedCapacityMax) || 0,
      workingMin: Number(previewData.workingMin) || 600,
      noOfOperators: Number(previewData.noOfOperators) || 16,
      bodyAllowancePct: previewData.bodyAllowancePct ?? 20,
      contrastAllowancePct: previewData.contrastAllowancePct ?? 30,
      cpm: Number(previewData.cpm) || 0,
    });
    setRows(JSON.parse(JSON.stringify(previewData.rows || [])));
    setCuttingRows(JSON.parse(JSON.stringify(previewData.cuttingOb?.rows || [])));
    setThreadFactors({ ...DEFAULT_TF, ...(previewData.threadFactors || {}) });
    setWarnings(Array.isArray(previewData.warnings) ? previewData.warnings : []);
    setActiveTab('ob');
  }, [previewData]);

  // Live recalculated Sewing OB + Thread Consumption metrics
  const calc = useMemo(() => {
    const workingMin = Number(header.workingMin) || 600;
    const bodyAllow = 1 + (Number(header.bodyAllowancePct ?? 20) / 100);
    const contrastAllow = 1 + (Number(header.contrastAllowancePct ?? 30) / 100);

    const computedRows = rows.map((r, idx) => {
      const machine = String(r.machine || 'SNLS').toUpperCase().trim();
      const isHelper = Boolean(r.isHelper) || MANUAL_SET.has(machine);
      const smv = Number(r.smv) || 0;
      const seamCm = Number(r.seamCm) || 0;
      const freq = Number(r.freq) || 1;
      const allocWs = Number(r.allocWs) || 0;
      const allocMc = isHelper ? 0 : Number(r.allocMc ?? allocWs) || 0;
      const tfInfo = threadFactors[machine] || { factor: 0, needlePct: 0.35, looperPct: 0.65 };
      const factor = Number(r.threadFactor) > 0 ? Number(r.threadFactor) : tfInfo.factor;
      const threadCm = seamCm > 0 ? Number((factor * seamCm * freq).toFixed(2)) : Number(r.threadCm) || 0;
      const needleCm = Number((threadCm * (tfInfo.needlePct ?? 0.35)).toFixed(2));
      const looperCm = Number((threadCm * (tfInfo.looperPct ?? 0.65)).toFixed(2));
      return {
        ...r,
        sno: idx + 1,
        machine,
        isHelper,
        allocWs,
        allocMc,
        threadFactor: factor,
        threadCm,
        needleCm,
        looperCm,
        tgtHr: smv > 0 ? Math.round(60 / smv) : 0,
        balHr: smv > 0 && allocWs > 0 ? Math.round((60 / smv) * allocWs) : 0,
      };
    });

    const machineSmv = Number(
      computedRows.filter((r) => !r.isHelper).reduce((s, r) => s + (Number(r.smv) || 0), 0).toFixed(2)
    );
    const manualSmv = Number(
      computedRows.filter((r) => r.isHelper).reduce((s, r) => s + (Number(r.smv) || 0), 0).toFixed(2)
    );
    const totalSmv = Number((machineSmv + manualSmv).toFixed(2));
    const allocWsTotal = Number(computedRows.reduce((s, r) => s + r.allocWs, 0).toFixed(2));
    const allocMcTotal = Number(
      computedRows.filter((r) => !r.isHelper).reduce((s, r) => s + r.allocMc, 0).toFixed(2)
    );
    const ops = Number(header.noOfOperators) || Math.max(1, Math.round(allocMcTotal || 1));
    const target100 = machineSmv > 0 ? Math.round((ops * workingMin) / machineSmv) : 0;
    const target70 = Math.round(target100 * 0.7);
    const targetHr70 = Math.round(target70 / (workingMin / 60 || 10));

    const finalRows = computedRows.map((r) => ({
      ...r,
      wsReqd: workingMin > 0 && r.smv > 0 ? Number(((target100 * r.smv) / workingMin).toFixed(2)) : 0,
      diff: r.balHr - targetHr70,
    }));

    const needleTotalCm = Number(finalRows.reduce((s, r) => s + r.needleCm, 0).toFixed(2));
    const looperTotalCm = Number(finalRows.reduce((s, r) => s + r.looperCm, 0).toFixed(2));
    const totalConsumptionCm = Number(finalRows.reduce((s, r) => s + r.threadCm, 0).toFixed(2));
    const bodyRawM = finalRows.filter((r) => r.type === 'B').reduce((s, r) => s + r.threadCm, 0) / 100;
    const contrastRawM = finalRows.filter((r) => r.type === 'C').reduce((s, r) => s + r.threadCm, 0) / 100;
    const bodyTotalM = Number((bodyRawM * bodyAllow).toFixed(2));
    const contrastTotalM = Number((contrastRawM * contrastAllow).toFixed(2));
    const orderQty = Math.max(0, Number(header.orderQty) || 0);
    const estimatedCones5000m =
      orderQty > 0 ? Math.ceil(((bodyTotalM + contrastTotalM) * orderQty) / 5000) : 0;

    // Machine & grade summaries
    const mcMap = new Map<string, { req: number; sam: number }>();
    const grMap = new Map<string, number>();
    for (const r of finalRows) {
      if (!r.isHelper) {
        const pm = mcMap.get(r.machine) || { req: 0, sam: 0 };
        mcMap.set(r.machine, { req: pm.req + r.allocMc, sam: pm.sam + (Number(r.smv) || 0) });
      }
      const gk = String(r.grade || (r.isHelper ? 'HELPER' : 'UNSPEC')).toUpperCase();
      grMap.set(gk, (grMap.get(gk) || 0) + r.allocWs);
    }
    const machineSummary = Array.from(mcMap.entries()).map(([machine, v]) => ({
      machine,
      req: Number(v.req.toFixed(2)),
      sam: Number(v.sam.toFixed(2)),
    }));
    const gradeSummary = Array.from(grMap.entries()).map(([grade, req]) => ({
      grade,
      req: Number(req.toFixed(2)),
    }));

    const efficiencyTargets = [35, 45, 55, 65, 75, 85, 95].map((effPct) => ({
      effPct,
      target: Math.round(target100 * (effPct / 100)),
    }));

    const cpm = Number(header.cpm) || 0;
    const costingPerPc = cpm > 0 ? Number((totalSmv * cpm).toFixed(2)) : 0;
    const expensesPerPc = Number((costingPerPc * 0.2).toFixed(2));
    const cmt = Number((costingPerPc + expensesPerPc).toFixed(2));

    const sewingBalMin = finalRows
      .filter((r) => !r.isHelper && r.balHr > 0)
      .reduce((min, r) => Math.min(min, r.balHr), Infinity);
    const balancedEffPct =
      sewingBalMin < Infinity && ops * workingMin > 0
        ? Math.round(((sewingBalMin * (workingMin / 60) * machineSmv) / (ops * workingMin)) * 100)
        : 0;

    return {
      rows: finalRows,
      machineSmv,
      manualSmv,
      totalSmv,
      allocWsTotal,
      allocMcTotal,
      target100,
      target70,
      targetHr70,
      balancedEffPct,
      needleTotalCm,
      looperTotalCm,
      totalConsumptionCm,
      bodyRawM: Number(bodyRawM.toFixed(2)),
      contrastRawM: Number(contrastRawM.toFixed(2)),
      bodyTotalM,
      contrastTotalM,
      estimatedCones5000m,
      machineSummary,
      gradeSummary,
      efficiencyTargets,
      costingPerPc,
      expensesPerPc,
      cmt,
    };
  }, [rows, header, threadFactors]);

  // Live recalculated Cutting OB metrics
  const cutCalc = useMemo(() => {
    if (cuttingRows.length === 0) return null;
    const workingMin = Number(header.workingMin) || 600;
    const totalSmv = Number(cuttingRows.reduce((s, r) => s + (Number(r.smv) || 0), 0).toFixed(2));
    const machineSmv = Number(
      cuttingRows.filter((r) => !r.isHelper).reduce((s, r) => s + (Number(r.smv) || 0), 0).toFixed(2)
    );
    const helperSmv = Number(
      cuttingRows.filter((r) => r.isHelper).reduce((s, r) => s + (Number(r.smv) || 0), 0).toFixed(2)
    );
    const workstations = Number(cuttingRows.reduce((s, r) => s + (Number(r.allocWs) || 0), 0).toFixed(2));
    const output100 = totalSmv > 0 ? Math.round((workstations * workingMin) / totalSmv) : 0;

    const mcMap = new Map<string, { req: number; sam: number }>();
    for (const r of cuttingRows) {
      const mk = String(r.machine || 'MANUAL').toUpperCase();
      const prev = mcMap.get(mk) || { req: 0, sam: 0 };
      mcMap.set(mk, { req: prev.req + (Number(r.allocWs) || 0), sam: prev.sam + (Number(r.smv) || 0) });
    }
    return {
      rows: cuttingRows.map((r, i) => ({
        ...r,
        sno: i + 1,
        targetHr100: (Number(r.smv) || 0) > 0 ? Math.round(60 / Number(r.smv)) : 0,
        wsReqd: workingMin > 0 && (Number(r.smv) || 0) > 0 ? Number(((output100 * Number(r.smv)) / workingMin).toFixed(2)) : 0,
      })),
      totalSmv,
      machineSmv,
      helperSmv,
      workstations,
      output100,
      workingMin,
      machineSummary: Array.from(mcMap.entries()).map(([machine, v]) => ({
        machine,
        req: Number(v.req.toFixed(2)),
        sam: Number(v.sam.toFixed(2)),
      })),
      efficiencyTargets: [35, 45, 55, 65, 75, 85, 95].map((effPct) => ({
        effPct,
        target: Math.round(output100 * (effPct / 100)),
      })),
    };
  }, [cuttingRows, header.workingMin]);

  const handleConfirmSave = async () => {
    if (!String(header.styleNo || '').trim()) {
      message.error('Style No is required before saving.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        companyName: header.companyName,
        description: header.description,
        buyer: header.buyer,
        ioNo: header.ioNo,
        styleNo: String(header.styleNo).trim(),
        orderQty: Number(header.orderQty) || 0,
        productCategory: header.productCategory,
        complexity: header.complexity,
        sourceFormat: header.sourceFormat,
        factory: header.factory,
        preparedOn: header.preparedOn,
        preparedBy: header.preparedBy,
        projectionDate: header.projectionDate || '',
        expectedCapacityMin:
          Number(header.expectedCapacityMin) ||
          (calc.totalSmv > 0
            ? Math.max(100, Math.round(((Number(header.noOfOperators) || 16) * (Number(header.workingMin) || 600) * 0.35) / calc.totalSmv))
            : 0),
        expectedCapacityMax:
          Number(header.expectedCapacityMax) ||
          (calc.totalSmv > 0
            ? Math.max(200, Math.round(((Number(header.noOfOperators) || 16) * (Number(header.workingMin) || 600) * 0.8) / calc.totalSmv))
            : 0),
        workingMin: Number(header.workingMin) || 600,
        noOfOperators: Number(header.noOfOperators) || 16,
        allowanceFactor: Number((1 + (Number(header.bodyAllowancePct ?? 20) / 100)).toFixed(2)),
        bodyAllowancePct: Number(header.bodyAllowancePct ?? 20),
        contrastAllowancePct: Number(header.contrastAllowancePct ?? 30),
        cpm: Number(header.cpm) || 0,
        costingPerPc: calc.costingPerPc,
        expensesPerPc: calc.expensesPerPc,
        cmt: calc.cmt,
        rows: calc.rows,
        totalSmv: calc.totalSmv,
        machineSmv: calc.machineSmv,
        manualSmv: calc.manualSmv,
        target100: calc.target100,
        target70: calc.target70,
        targetHr70: calc.targetHr70,
        balancedEffPct: calc.balancedEffPct,
        allocWsTotal: calc.allocWsTotal,
        allocMcTotal: calc.allocMcTotal,
        needleTotalCm: calc.needleTotalCm,
        looperTotalCm: calc.looperTotalCm,
        totalConsumptionCm: calc.totalConsumptionCm,
        bodyTotalM: calc.bodyTotalM,
        contrastTotalM: calc.contrastTotalM,
        estimatedCones5000m: calc.estimatedCones5000m,
        machineSummary: calc.machineSummary,
        gradeSummary: calc.gradeSummary,
        efficiencyTargets: calc.efficiencyTargets,
        threadFactors,
        cuttingOb: cutCalc,
      };

      const res = existingChartId
        ? await api.put(`/uploaded-masters/ob-charts/${existingChartId}`, payload)
        : await api.post('/uploaded-masters/ob-charts', payload);

      message.success(
        `${existingChartId ? 'Updated' : 'Saved'} OB&TC Chart for ${payload.styleNo}${cutCalc ? ` (with Cutting OB ${cutCalc.totalSmv} SMV)` : ''}!`
      );
      onSaved(res.data);
    } catch (err: any) {
      message.error(err?.response?.data?.error || 'Could not save OB&TC chart');
    } finally {
      setSaving(false);
    }
  };

  const machineOptions = Object.keys(threadFactors).map((m) => ({ value: m, label: m }));

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={1280}
      centered
      destroyOnClose
      styles={{
        body: {
          maxHeight: '78vh',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          padding: '12px 20px',
        },
      }}
      title={
        <Space wrap size={8}>
          <FileExcelOutlined style={{ color: '#217346' }} />
          <span>{header.styleNo ? `OB & Thread Chart — ${header.styleNo}` : 'Import Preview'}</span>
          <Tag color={header.sourceFormat === 'multi_ob_tc_cutting' ? 'purple' : 'blue'} style={{ margin: 0 }}>
            {header.sourceFormat === 'multi_ob_tc_cutting' ? 'OB + TC + Cutting' : 'OB & TC'}
          </Tag>
          {existingChartId ? (
            <Tag color="orange" style={{ margin: 0 }}>Saved / Update</Tag>
          ) : (
            <Tag color="green" style={{ margin: 0 }}>New</Tag>
          )}
          {warnings.length > 0 && (
            <Tag
              color="warning"
              style={{ cursor: 'pointer', margin: 0 }}
              icon={<WarningOutlined />}
              onClick={() => setActiveTab('warnings')}
            >
              {warnings.length} Notice{warnings.length > 1 ? 's' : ''}
            </Tag>
          )}
        </Space>
      }
      footer={[
        <Button key="cancel" onClick={onClose}>
          Cancel
        </Button>,
        <Button
          key="save"
          type="primary"
          icon={<SaveOutlined />}
          loading={saving}
          onClick={handleConfirmSave}
        >
          {existingChartId ? 'Save Changes' : 'Confirm & Save Chart'}
        </Button>,
      ]}
    >
      {/* FROZEN TOP BOX (Header Details + KPIs never scroll away!) */}
      <div style={{ flexShrink: 0 }}>
        <Card size="small" style={{ background: '#F8FAFC', borderColor: '#E2E8F0' }} bodyStyle={{ padding: '10px 14px' }}>
          <Row gutter={[10, 6]}>
            <Col xs={12} md={4}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>Style No *</div>
              <Input size="small" value={header.styleNo} onChange={(e) => setHeader({ ...header, styleNo: e.target.value })} />
            </Col>
            <Col xs={12} md={4}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>Buyer</div>
              <Input size="small" value={header.buyer} onChange={(e) => setHeader({ ...header, buyer: e.target.value })} />
            </Col>
            <Col xs={12} md={3}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>IO No</div>
              <Input size="small" value={header.ioNo} onChange={(e) => setHeader({ ...header, ioNo: e.target.value })} />
            </Col>
            <Col xs={12} md={3}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>Order Qty</div>
              <InputNumber size="small" min={0} style={{ width: '100%' }} value={header.orderQty} onChange={(v) => setHeader({ ...header, orderQty: Number(v) || 0 })} />
            </Col>
            <Col xs={12} md={3}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>Category</div>
              <Select
                size="small"
                style={{ width: '100%' }}
                value={header.productCategory}
                onChange={(v) => setHeader({ ...header, productCategory: v })}
                options={[{ value: 'Kids' }, { value: 'Women' }, { value: 'Men' }, { value: 'Babies' }]}
              />
            </Col>
            <Col xs={12} md={3}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>Complexity</div>
              <Select
                size="small"
                style={{ width: '100%' }}
                value={header.complexity}
                onChange={(v) => setHeader({ ...header, complexity: v })}
                options={[{ value: 'Basic' }, { value: 'Medium' }, { value: 'Hard' }]}
              />
            </Col>
            <Col xs={12} md={4}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>Factory / Unit</div>
              <Input size="small" value={header.factory} onChange={(e) => setHeader({ ...header, factory: e.target.value })} />
            </Col>

            <Col xs={24} md={8}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>Description</div>
              <Input size="small" value={header.description} onChange={(e) => setHeader({ ...header, description: e.target.value })} />
            </Col>
            <Col xs={8} md={3}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>Work Min</div>
              <InputNumber size="small" min={60} style={{ width: '100%' }} value={header.workingMin} onChange={(v) => setHeader({ ...header, workingMin: Number(v) || 600 })} />
            </Col>
            <Col xs={8} md={3}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>Operators</div>
              <InputNumber size="small" min={1} style={{ width: '100%' }} value={header.noOfOperators} onChange={(v) => setHeader({ ...header, noOfOperators: Number(v) || 1 })} />
            </Col>
            <Col xs={8} md={3}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>Body Allow %</div>
              <InputNumber size="small" min={0} max={100} style={{ width: '100%' }} value={header.bodyAllowancePct} onChange={(v) => setHeader({ ...header, bodyAllowancePct: Number(v) || 0 })} />
            </Col>
            <Col xs={8} md={3}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>Contrast %</div>
              <InputNumber size="small" min={0} max={100} style={{ width: '100%' }} value={header.contrastAllowancePct} onChange={(v) => setHeader({ ...header, contrastAllowancePct: Number(v) || 0 })} />
            </Col>
            <Col xs={8} md={2}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>CPM</div>
              <InputNumber size="small" min={0} step={0.1} style={{ width: '100%' }} value={header.cpm} onChange={(v) => setHeader({ ...header, cpm: Number(v) || 0 })} />
            </Col>
            <Col xs={8} md={2}>
              <div style={{ fontSize: 10.5, color: '#64748B' }}>Prepared By</div>
              <Input size="small" value={header.preparedBy} onChange={(e) => setHeader({ ...header, preparedBy: e.target.value })} />
            </Col>
            <Col xs={12} md={4}>
              <div style={{ fontSize: 10.5, color: '#0F4C5C', fontWeight: 600 }}>Projection Date</div>
              <Input size="small" type="date" value={header.projectionDate || ''} onChange={(e) => setHeader({ ...header, projectionDate: e.target.value })} />
            </Col>
            <Col xs={8} md={3}>
              <div style={{ fontSize: 10.5, color: '#0F4C5C', fontWeight: 600 }}>Cap Min (pcs/d)</div>
              <InputNumber
                size="small"
                min={0}
                style={{ width: '100%' }}
                placeholder="e.g. 300"
                value={header.expectedCapacityMin || undefined}
                onChange={(v) => setHeader({ ...header, expectedCapacityMin: Number(v) || 0 })}
              />
            </Col>
            <Col xs={8} md={3}>
              <div style={{ fontSize: 10.5, color: '#0F4C5C', fontWeight: 600 }}>Cap Max (pcs/d)</div>
              <InputNumber
                size="small"
                min={0}
                style={{ width: '100%' }}
                placeholder="e.g. 900"
                value={header.expectedCapacityMax || undefined}
                onChange={(v) => setHeader({ ...header, expectedCapacityMax: Number(v) || 0 })}
              />
            </Col>
          </Row>

          {/* Compact Live KPI Strip */}
          <Space wrap size={6} style={{ marginTop: 8 }}>
            <Tag color="blue" style={{ margin: 0 }}>SMV: <strong>{calc.totalSmv}</strong></Tag>
            <Tag style={{ margin: 0 }}>M/C: <strong>{calc.machineSmv}</strong></Tag>
            <Tag style={{ margin: 0 }}>Manual: <strong>{calc.manualSmv}</strong></Tag>
            <Tag style={{ margin: 0 }}>W/S: <strong>{calc.allocWsTotal}</strong></Tag>
            <Tag style={{ margin: 0 }}>MCs: <strong>{calc.allocMcTotal}</strong></Tag>
            <Tag color="green" style={{ margin: 0 }}>Tgt @100%: <strong>{calc.target100}</strong></Tag>
            <Tag color="geekblue" style={{ margin: 0 }}>Tgt @70%: <strong>{calc.target70}</strong></Tag>
            {(() => {
              const ops = Number(header.noOfOperators) || 16;
              const wm = Number(header.workingMin) || 600;
              const lo = Number(header.expectedCapacityMin) || (calc.totalSmv > 0 ? Math.max(100, Math.round((ops * wm * 0.35) / calc.totalSmv)) : 0);
              const hi = Number(header.expectedCapacityMax) || (calc.totalSmv > 0 ? Math.max(200, Math.round((ops * wm * 0.8) / calc.totalSmv)) : 0);
              return lo > 0 && hi > 0 ? (
                <Tag color="cyan" style={{ margin: 0 }}>
                  Daily Cap: <strong>{lo.toLocaleString()}–{hi.toLocaleString()} pcs/d</strong>
                </Tag>
              ) : null;
            })()}
            {header.projectionDate && (
              <Tag color="processing" style={{ margin: 0 }}>
                Proj: <strong>{header.projectionDate}</strong>
              </Tag>
            )}
            <Tag style={{ margin: 0 }}>Body: <strong>{calc.bodyTotalM} m</strong></Tag>
            {calc.contrastTotalM > 0 && <Tag style={{ margin: 0 }}>Contrast: <strong>{calc.contrastTotalM} m</strong></Tag>}
            {calc.estimatedCones5000m > 0 && <Tag color="purple" style={{ margin: 0 }}>Cones: <strong>{calc.estimatedCones5000m}</strong></Tag>}
            {header.cpm > 0 && <Tag color="gold" style={{ margin: 0 }}>CMT: <strong>{calc.cmt}</strong></Tag>}
            {cutCalc && <Tag color="cyan" style={{ margin: 0 }}>Cutting: <strong>{cutCalc.totalSmv} SMV</strong> ({cutCalc.output100}/d)</Tag>}
          </Space>
        </Card>
      </div>

      {/* SCROLLABLE DETAILS AREA ONLY (Header stays frozen at top!) */}
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 4 }}>
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          size="small"
          tabBarStyle={{ position: 'sticky', top: 0, zIndex: 5, background: '#FFFFFF', marginBottom: 10 }}
          items={[
            {
              key: 'ob',
              label: `1. Sewing OB (${calc.rows.length})`,
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <Button
                      size="small"
                      icon={<PlusOutlined />}
                      onClick={() =>
                        setRows([
                          ...rows,
                          {
                            stage: 'BEFORE PROCESS',
                            operation: '',
                            grade: 'C',
                            machine: 'SNLS',
                            opGroup: 'S/N',
                            isHelper: false,
                            smv: 0.35,
                            seamCm: 0,
                            freq: 1,
                            type: 'B',
                            allocWs: 1,
                            allocMc: 1,
                          },
                        ])
                      }
                    >
                      Add Sewing Operation
                    </Button>
                  </div>
                  <Table
                    size="small"
                    pagination={false}
                    scroll={{ x: 1120, y: 310 }}
                    rowKey={(_, i) => String(i)}
                    dataSource={calc.rows}
                    columns={[
                      { title: '#', dataIndex: 'sno', width: 42 },
                      {
                        title: 'Operation',
                        width: 210,
                        render: (_: any, r: any, idx: number) => (
                          <Input size="small" value={r.operation} onChange={(e) => { const n = [...rows]; n[idx] = { ...n[idx], operation: e.target.value }; setRows(n); }} />
                        ),
                      },
                      {
                        title: 'Grade',
                        width: 78,
                        render: (_: any, r: any, idx: number) => (
                          <Select
                            size="small"
                            style={{ width: '100%' }}
                            value={r.grade || (r.isHelper ? 'HELPER' : 'C')}
                            options={[{ value: 'A' }, { value: 'B' }, { value: 'C' }, { value: 'HELPER' }]}
                            onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], grade: v }; setRows(n); }}
                          />
                        ),
                      },
                      {
                        title: 'Machine',
                        width: 115,
                        render: (_: any, r: any, idx: number) => (
                          <Select
                            showSearch
                            size="small"
                            style={{ width: '100%' }}
                            value={r.machine}
                            options={machineOptions}
                            onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], machine: v, isHelper: MANUAL_SET.has(v) }; setRows(n); }}
                          />
                        ),
                      },
                      {
                        title: 'Group',
                        width: 105,
                        render: (_: any, r: any, idx: number) => (
                          <Input size="small" value={r.opGroup || ''} onChange={(e) => { const n = [...rows]; n[idx] = { ...n[idx], opGroup: e.target.value }; setRows(n); }} />
                        ),
                      },
                      {
                        title: 'SMV',
                        width: 72,
                        render: (_: any, r: any, idx: number) => (
                          <InputNumber size="small" min={0} step={0.05} style={{ width: '100%' }} value={r.smv} onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], smv: Number(v) || 0 }; setRows(n); }} />
                        ),
                      },
                      {
                        title: 'Helper',
                        width: 65,
                        align: 'center' as const,
                        render: (_: any, r: any, idx: number) => (
                          <Switch
                            size="small"
                            checked={Boolean(r.isHelper)}
                            onChange={(chk) => { const n = [...rows]; n[idx] = { ...n[idx], isHelper: chk, allocMc: chk ? 0 : n[idx].allocWs }; setRows(n); }}
                          />
                        ),
                      },
                      {
                        title: 'Alloc W/S',
                        width: 78,
                        render: (_: any, r: any, idx: number) => (
                          <InputNumber size="small" min={0} step={0.5} style={{ width: '100%' }} value={r.allocWs} onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], allocWs: Number(v) || 0, allocMc: r.isHelper ? 0 : Number(v) || 0 }; setRows(n); }} />
                        ),
                      },
                      { title: 'Req @100%', dataIndex: 'wsReqd', width: 78 },
                      { title: 'Tgt/Hr', dataIndex: 'tgtHr', width: 68 },
                      {
                        title: '',
                        width: 40,
                        render: (_: any, __: any, idx: number) => (
                          <Button size="small" danger type="text" icon={<DeleteOutlined />} onClick={() => setRows(rows.filter((_, i) => i !== idx))} />
                        ),
                      },
                    ]}
                  />
                  <Row gutter={[12, 12]}>
                    <Col xs={24} md={8}>
                      <Card size="small" title={`Sewing Machines (${calc.allocMcTotal})`}>
                        <Table
                          size="small"
                          pagination={false}
                          rowKey="machine"
                          dataSource={calc.machineSummary}
                          columns={[
                            { title: 'Machine', dataIndex: 'machine' },
                            { title: 'Req', dataIndex: 'req', width: 60 },
                            { title: 'SAM', dataIndex: 'sam', width: 65 },
                          ]}
                        />
                      </Card>
                    </Col>
                    <Col xs={24} md={7}>
                      <Card size="small" title={`Grade Split (${calc.allocWsTotal} WS)`}>
                        <Table
                          size="small"
                          pagination={false}
                          rowKey="grade"
                          dataSource={calc.gradeSummary}
                          columns={[
                            { title: 'Grade', dataIndex: 'grade' },
                            { title: 'Operators', dataIndex: 'req', width: 85 },
                          ]}
                        />
                      </Card>
                    </Col>
                    <Col xs={24} md={9}>
                      <Card size="small" title="Efficiency vs Daily Target">
                        <Table
                          size="small"
                          pagination={false}
                          rowKey="effPct"
                          dataSource={calc.efficiencyTargets}
                          columns={[
                            { title: 'Efficiency', dataIndex: 'effPct', render: (v: number) => `${v}%` },
                            { title: 'Daily Target (pcs)', dataIndex: 'target', render: (v: number) => <strong>{v.toLocaleString()}</strong> },
                          ]}
                        />
                      </Card>
                    </Col>
                  </Row>
                </Space>
              ),
            },
            {
              key: 'tc',
              label: `2. Thread Consumption (TC)`,
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <Card size="small" style={{ background: '#EFF6FF', borderColor: '#BFDBFE' }}>
                    <Row gutter={[12, 8]}>
                      <Col xs={12} md={4}><div style={{ fontSize: 11, color: '#475569' }}>Raw Total (cm)</div><strong>{calc.totalConsumptionCm} cm</strong></Col>
                      <Col xs={12} md={4}><div style={{ fontSize: 11, color: '#475569' }}>Body Raw / +{header.bodyAllowancePct}%</div><strong>{calc.bodyRawM} → {calc.bodyTotalM} m</strong></Col>
                      <Col xs={12} md={5}><div style={{ fontSize: 11, color: '#475569' }}>Contrast Raw / +{header.contrastAllowancePct}%</div><strong>{calc.contrastRawM} → {calc.contrastTotalM} m</strong></Col>
                      <Col xs={12} md={5}><div style={{ fontSize: 11, color: '#475569' }}>Needle / Looper (cm)</div><strong>{calc.needleTotalCm} / {calc.looperTotalCm}</strong></Col>
                      <Col xs={12} md={6}><div style={{ fontSize: 11, color: '#475569' }}>Cones Req (5000m @ {(header.orderQty || 0).toLocaleString()} pcs)</div><strong style={{ color: '#1D4ED8' }}>{calc.estimatedCones5000m} cones</strong></Col>
                    </Row>
                  </Card>
                  <Table
                    size="small"
                    pagination={false}
                    scroll={{ x: 960, y: 340 }}
                    rowKey={(_, i) => String(i)}
                    dataSource={calc.rows}
                    columns={[
                      { title: '#', dataIndex: 'sno', width: 42 },
                      { title: 'Operation', dataIndex: 'operation', width: 210 },
                      { title: 'Machine', dataIndex: 'machine', width: 95, render: (v: string) => <Tag>{v}</Tag> },
                      {
                        title: 'Thread Type',
                        width: 95,
                        render: (_: any, r: any, idx: number) => (
                          <Select
                            size="small"
                            style={{ width: '100%' }}
                            value={r.type || '-'}
                            options={[
                              { value: 'B', label: 'B (Body)' },
                              { value: 'C', label: 'C (Contrast)' },
                              { value: '-', label: 'None' },
                            ]}
                            onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], type: v }; setRows(n); }}
                          />
                        ),
                      },
                      {
                        title: 'Length (cm)',
                        width: 95,
                        render: (_: any, r: any, idx: number) => (
                          <InputNumber size="small" min={0} style={{ width: '100%' }} value={r.seamCm} onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], seamCm: Number(v) || 0 }; setRows(n); }} />
                        ),
                      },
                      {
                        title: 'Factor',
                        width: 85,
                        render: (_: any, r: any, idx: number) => (
                          <InputNumber size="small" min={0} step={0.5} style={{ width: '100%' }} value={r.threadFactor} onChange={(v) => { const n = [...rows]; n[idx] = { ...n[idx], threadFactor: Number(v) || 0 }; setRows(n); }} />
                        ),
                      },
                      { title: 'Cons (cm)', dataIndex: 'threadCm', width: 95, render: (v: number) => <strong>{v}</strong> },
                      { title: 'Needle (cm)', dataIndex: 'needleCm', width: 90 },
                      { title: 'Looper (cm)', dataIndex: 'looperCm', width: 90 },
                    ]}
                  />
                </Space>
              ),
            },
            {
              key: 'cutting',
              label: `3. Cutting OB (${cuttingRows.length})`,
              children: cutCalc ? (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <Space wrap size={8}>
                    <Tag color="cyan">Total Cutting SMV: <strong>{cutCalc.totalSmv}</strong></Tag>
                    <Tag>Machine SMV: <strong>{cutCalc.machineSmv}</strong></Tag>
                    <Tag>Helper/Manual SMV: <strong>{cutCalc.helperSmv}</strong></Tag>
                    <Tag>Workstations: <strong>{cutCalc.workstations}</strong></Tag>
                    <Tag color="green">Output @100%: <strong>{cutCalc.output100.toLocaleString()} pcs/day</strong></Tag>
                    <Button
                      size="small"
                      icon={<PlusOutlined />}
                      onClick={() =>
                        setCuttingRows([
                          ...cuttingRows,
                          { operation: '', grade: 'MANUAL', machine: 'MANUAL', smv: 0.1, isHelper: true, allocWs: 1 },
                        ])
                      }
                    >
                      Add Cutting Op
                    </Button>
                  </Space>
                  <Table
                    size="small"
                    pagination={false}
                    scroll={{ x: 850, y: 300 }}
                    rowKey={(_, i) => String(i)}
                    dataSource={cutCalc.rows}
                    columns={[
                      { title: '#', dataIndex: 'sno', width: 42 },
                      {
                        title: 'Cutting Operation',
                        width: 240,
                        render: (_: any, r: any, idx: number) => (
                          <Input size="small" value={r.operation} onChange={(e) => { const n = [...cuttingRows]; n[idx] = { ...n[idx], operation: e.target.value }; setCuttingRows(n); }} />
                        ),
                      },
                      {
                        title: 'Machine',
                        width: 120,
                        render: (_: any, r: any, idx: number) => (
                          <Input size="small" value={r.machine} onChange={(e) => { const n = [...cuttingRows]; n[idx] = { ...n[idx], machine: e.target.value.toUpperCase() }; setCuttingRows(n); }} />
                        ),
                      },
                      {
                        title: 'SMV',
                        width: 85,
                        render: (_: any, r: any, idx: number) => (
                          <InputNumber size="small" min={0} step={0.02} style={{ width: '100%' }} value={r.smv} onChange={(v) => { const n = [...cuttingRows]; n[idx] = { ...n[idx], smv: Number(v) || 0 }; setCuttingRows(n); }} />
                        ),
                      },
                      {
                        title: 'Alloc WS',
                        width: 85,
                        render: (_: any, r: any, idx: number) => (
                          <InputNumber size="small" min={0} step={0.5} style={{ width: '100%' }} value={r.allocWs} onChange={(v) => { const n = [...cuttingRows]; n[idx] = { ...n[idx], allocWs: Number(v) || 0 }; setCuttingRows(n); }} />
                        ),
                      },
                      { title: 'Req @100%', dataIndex: 'wsReqd', width: 85 },
                      { title: 'Target/Hr', dataIndex: 'targetHr100', width: 85 },
                      {
                        title: '',
                        width: 40,
                        render: (_: any, __: any, idx: number) => (
                          <Button size="small" danger type="text" icon={<DeleteOutlined />} onClick={() => setCuttingRows(cuttingRows.filter((_, i) => i !== idx))} />
                        ),
                      },
                    ]}
                  />
                  <Row gutter={[12, 12]}>
                    <Col xs={24} md={10}>
                      <Card size="small" title="Cutting Machines">
                        <Table
                          size="small"
                          pagination={false}
                          rowKey="machine"
                          dataSource={cutCalc.machineSummary}
                          columns={[
                            { title: 'Machine', dataIndex: 'machine' },
                            { title: 'WS / Qty', dataIndex: 'req' },
                            { title: 'SAM', dataIndex: 'sam' },
                          ]}
                        />
                      </Card>
                    </Col>
                    <Col xs={24} md={14}>
                      <Card size="small" title="Cutting Efficiency vs Target">
                        <Table
                          size="small"
                          pagination={false}
                          rowKey="effPct"
                          dataSource={cutCalc.efficiencyTargets}
                          columns={[
                            { title: 'Efficiency', dataIndex: 'effPct', render: (v: number) => `${v}%` },
                            { title: 'Daily Cutting Target', dataIndex: 'target', render: (v: number) => <strong>{v.toLocaleString()} pcs</strong> },
                          ]}
                        />
                      </Card>
                    </Col>
                  </Row>
                </Space>
              ) : (
                <Empty description="No CUTTING OB sheet in this file (single-sheet OB&TC upload). You can still add Cutting ops below.">
                  <Button
                    size="small"
                    icon={<PlusOutlined />}
                    onClick={() =>
                      setCuttingRows([{ operation: 'SPREADING', grade: 'MANUAL', machine: 'MANUAL', smv: 0.1, isHelper: true, allocWs: 1 }])
                    }
                  >
                    Add Cutting OB Row
                  </Button>
                </Empty>
              ),
            },
            {
              key: 'warnings',
              label: `4. Warnings & Fixes (${warnings.length})`,
              children:
                warnings.length === 0 ? (
                  <Alert type="success" showIcon icon={<CheckCircleOutlined />} message="No Excel formula errors or header quirks detected — clean import!" />
                ) : (
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    {warnings.map((w, i) => (
                      <Alert key={i} type="warning" showIcon message={w} />
                    ))}
                  </Space>
                ),
            },
          ]}
        />
      </div>
    </Modal>
  );
};
