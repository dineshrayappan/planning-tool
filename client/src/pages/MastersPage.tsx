import React, { useState } from 'react';
import {
  Card,
  Tabs,
  Table,
  Button,
  Input,
  Space,
  Upload,
  Popconfirm,
  Modal,
  Form,
  InputNumber,
  Select,
  Switch,
  Tag,
  Divider,
  Typography,
  message,
} from 'antd';
import {
  DownloadOutlined,
  UploadOutlined,
  PlusOutlined,
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile } from '../api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';
import {
  SmvMasterSection,
  OperationMasterSection,
  ObtcChartSection,
  CapacityMaterialSection,
  TnaStagesMasterSection,
} from '../components/UploadedMastersSections';
import { PlanningRulesSection } from '../components/PlanningRulesSection';

interface FormFieldDef {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'select' | 'switch' | 'date' | 'factory';
  options?: string[];
  required?: boolean;
  initialValue?: any;
  placeholder?: string;
}

interface MasterDef {
  key: string;
  label: string;
  singular: string;
  columns: any[];
  formFields: FormFieldDef[];
}

const MASTER_DEFS: MasterDef[] = [
  {
    key: 'factories',
    label: 'Factories',
    singular: 'Factory',
    columns: [
      { title: 'Code', dataIndex: 'code', width: 100 },
      { title: 'Factory Name', dataIndex: 'name' },
      { title: 'Location', dataIndex: 'location' },
      { title: 'Floors', dataIndex: 'floors', width: 80 },
      { title: 'Lines', dataIndex: 'numberOfSewingLines', width: 80 },
    ],
    formFields: [
      { name: 'code', label: 'Factory Code', required: true, placeholder: 'e.g. UNIT-C' },
      { name: 'name', label: 'Factory Name', required: true, placeholder: 'e.g. Coimbatore Knits Unit C' },
      { name: 'location', label: 'Location', required: true, placeholder: 'City, State' },
      { name: 'floors', label: 'Floors', type: 'number', initialValue: 1 },
      { name: 'numberOfSewingLines', label: 'Number of Sewing Lines', type: 'number', initialValue: 4 },
    ],
  },
  {
    key: 'calendars',
    label: 'Calendars',
    singular: 'Calendar',
    columns: [
      { title: 'Calendar Name', dataIndex: 'name' },
      { title: 'Shift', dataIndex: 'shiftName' },
      { title: 'Timings', render: (_: any, r: any) => `${r.shiftStart} – ${r.shiftEnd}` },
      { title: 'Break (min)', dataIndex: 'breakMinutes', width: 110 },
      { title: 'Net Working Min', dataIndex: 'netWorkingMinutes', width: 140 },
      { title: 'Weekly Off', dataIndex: 'weeklyOffDays', render: (v: string[]) => v?.join(', ') },
    ],
    formFields: [
      { name: 'name', label: 'Calendar Name', required: true, placeholder: 'e.g. Unit A General Shift 2027' },
      { name: 'factoryId', label: 'Factory', type: 'factory' },
      { name: 'shiftName', label: 'Shift Name', initialValue: 'General Shift', required: true },
      { name: 'shiftStart', label: 'Shift Start (HH:MM)', initialValue: '08:00', required: true },
      { name: 'shiftEnd', label: 'Shift End (HH:MM)', initialValue: '17:00', required: true },
      { name: 'shiftMinutes', label: 'Total Shift Minutes', type: 'number', initialValue: 540, required: true },
      { name: 'breakMinutes', label: 'Break Minutes', type: 'number', initialValue: 60, required: true },
      { name: 'overtimeAllowed', label: 'Overtime Allowed', type: 'switch', initialValue: true },
      { name: 'maxOvertimeMinutes', label: 'Max Overtime (min/day)', type: 'number', initialValue: 120 },
    ],
  },
  {
    key: 'lines',
    label: 'Sewing Lines',
    singular: 'Sewing Line',
    columns: [
      { title: 'Line Code', dataIndex: 'lineCode', width: 100 },
      { title: 'Line Name', dataIndex: 'name' },
      { title: 'Categories', dataIndex: 'productCategories', render: (v: string[]) => v?.join(', ') },
      { title: 'Std / Max Ops', render: (_: any, r: any) => `${r.standardManpower} / ${r.maxManpower}` },
      { title: 'Std Eff %', dataIndex: 'standardEfficiency', render: (v: number) => `${v}%` },
      { title: 'Daily Cap', dataIndex: 'dailyCapacity', render: (v: number) => (v ? `${v} pcs` : 'Not calculated') },
      { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusBadge status={s} /> },
    ],
    formFields: [
      { name: 'lineCode', label: 'Line Code', required: true, placeholder: 'e.g. A-L5' },
      { name: 'name', label: 'Line Name', required: true, placeholder: 'e.g. Line 5 (Basic Tees)' },
      { name: 'factoryId', label: 'Factory', type: 'factory', required: true },
      { name: 'floor', label: 'Floor', type: 'number', initialValue: 1 },
      { name: 'standardManpower', label: 'Standard Operators', type: 'number', initialValue: 28, required: true },
      { name: 'maxManpower', label: 'Maximum Operators', type: 'number', initialValue: 32, required: true },
      { name: 'standardEfficiency', label: 'Standard Efficiency (%)', type: 'number', initialValue: 60, required: true },
      { name: 'shift', label: 'Shift', initialValue: 'General Shift' },
      { name: 'dailyCapacity', label: 'Daily Capacity (pcs)', type: 'number', initialValue: 700 },
      { name: 'status', label: 'Status', type: 'select', options: ['Active', 'Inactive', 'Maintenance', 'Unavailable'], initialValue: 'Active' },
    ],
  },
  {
    key: 'machines',
    label: 'Machines',
    singular: 'Machine',
    columns: [
      { title: 'Machine ID', dataIndex: 'machineId', width: 110 },
      { title: 'Name', dataIndex: 'name' },
      { title: 'Type', dataIndex: 'machineType' },
      { title: 'Stitch', dataIndex: 'stitchType' },
      { title: 'Qty', dataIndex: 'quantity', width: 70 },
      { title: 'Maint. Due', dataIndex: 'maintenanceDueDate', width: 120 },
      { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusBadge status={s} /> },
    ],
    formFields: [
      { name: 'machineId', label: 'Machine ID', required: true, placeholder: 'e.g. MCH-007' },
      { name: 'name', label: 'Machine Name', required: true, placeholder: 'e.g. Flatlock Pegasus W600' },
      { name: 'factoryId', label: 'Factory', type: 'factory', required: true },
      { name: 'machineType', label: 'Machine Type', required: true, placeholder: 'Single Needle / Overlock / Flatlock' },
      { name: 'stitchType', label: 'Stitch Type', placeholder: 'e.g. Lockstitch 301' },
      { name: 'quantity', label: 'Available Quantity', type: 'number', initialValue: 1, required: true },
      { name: 'maintenanceDueDate', label: 'Maintenance Due Date', type: 'date' },
      { name: 'status', label: 'Status', type: 'select', options: ['Available', 'In Use', 'Under Maintenance', 'Inactive'], initialValue: 'Available' },
    ],
  },
  {
    key: 'manpower',
    label: 'Manpower',
    singular: 'Employee',
    columns: [
      { title: 'Emp ID', dataIndex: 'employeeId', width: 120 },
      { title: 'Name', dataIndex: 'name' },
      { title: 'Department', dataIndex: 'department' },
      { title: 'Designation', dataIndex: 'designation' },
      { title: 'Skill Level', dataIndex: 'skillLevel' },
      { title: 'Helper?', dataIndex: 'isHelper', render: (v: boolean) => (v ? 'Yes (excluded)' : 'No') },
      { title: 'Availability', dataIndex: 'availability', render: (s: string) => <StatusBadge status={s} /> },
    ],
    formFields: [
      { name: 'employeeId', label: 'Employee ID', required: true, placeholder: 'e.g. EMP-OP-050' },
      { name: 'name', label: 'Full Name', required: true },
      { name: 'factoryId', label: 'Factory', type: 'factory', required: true },
      { name: 'department', label: 'Department', initialValue: 'Sewing', required: true },
      { name: 'designation', label: 'Designation', initialValue: 'Sewing Operator', required: true },
      { name: 'shift', label: 'Shift', initialValue: 'General Shift' },
      { name: 'skillLevel', label: 'Skill Level', type: 'select', options: ['Beginner', 'Intermediate', 'Advanced'], initialValue: 'Intermediate' },
      { name: 'historicalEfficiency', label: 'Historical Efficiency (%)', type: 'number', initialValue: 65 },
      { name: 'availability', label: 'Availability', type: 'select', options: ['Available', 'On Leave', 'Absent', 'Inactive'], initialValue: 'Available' },
      { name: 'isHelper', label: 'Helper (exclude from sewing capacity)', type: 'switch', initialValue: false },
    ],
  },
  {
    key: 'operation-breakdowns',
    label: 'Operations & SMV',
    singular: 'Style SMV',
    columns: [
      { title: 'Style No', dataIndex: 'styleNo', width: 130 },
      { title: 'Style Name', dataIndex: 'styleName' },
      { title: 'Category', dataIndex: 'productCategory' },
      { title: 'Complexity', dataIndex: 'complexity', render: (v: string) => v || '—', width: 105 },
      { title: 'Version', dataIndex: 'version', render: (v: number) => `v${v}`, width: 90 },
      { title: 'Ops Count', dataIndex: 'operations', render: (v: any[]) => v?.length || 0 },
      { title: 'Total SMV', dataIndex: 'totalSmv', render: (v: number) => <strong>{v} min</strong> },
      { title: 'Status', dataIndex: 'approved', render: (v: boolean) => <StatusBadge status={v ? 'Approved' : 'Pending Approval'} /> },
    ],
    formFields: [
      { name: 'styleNo', label: 'Style No', required: true, placeholder: 'e.g. ST-TEE-401' },
      { name: 'styleName', label: 'Style Name', required: true, placeholder: 'e.g. Crew Neck Cotton Tee' },
      { name: 'productCategory', label: 'Product Category', type: 'select', options: ['Kids', 'Women', 'Men', 'Babies', 'Knits', 'Woven', 'Fleece', 'Kidswear', 'Tops', 'Bottoms'], initialValue: 'Kids', required: true },
      { name: 'complexity', label: 'Complexity', type: 'select', options: ['Basic', 'Medium', 'Hard'], initialValue: 'Basic', required: true },
      { name: 'version', label: 'Version', type: 'number', initialValue: 1, required: true },
      { name: 'totalSmv', label: 'Total Garment SMV (min)', type: 'number', required: true, placeholder: 'e.g. 9.5' },
      { name: 'approved', label: 'Approved for Planning', type: 'switch', initialValue: true },
    ],
  },
  {
    key: 'threads',
    label: 'Thread Consumption',
    singular: 'Thread Spec',
    columns: [
      { title: 'Style No', dataIndex: 'styleNo' },
      { title: 'Operation', dataIndex: 'operationName' },
      { title: 'Stitch', dataIndex: 'seamStitchType' },
      { title: 'Thread Spec', dataIndex: 'threadSpec' },
      { title: 'Colour', dataIndex: 'threadColour' },
      { title: 'm / Garment', dataIndex: 'consumptionPerGarmentMetres' },
      { title: 'Wastage %', dataIndex: 'wastagePct', render: (v: number) => `${v}%` },
    ],
    formFields: [
      { name: 'styleNo', label: 'Style No', required: true, placeholder: 'e.g. ST-POLO-101' },
      { name: 'operationName', label: 'Operation Name', required: true, placeholder: 'e.g. Full Garment Combined' },
      { name: 'seamStitchType', label: 'Seam / Stitch Type', required: true, placeholder: 'e.g. 301 / 514' },
      { name: 'threadPosition', label: 'Thread Position', type: 'select', options: ['Needle', 'Bobbin', 'Looper', 'Combined'], initialValue: 'Combined' },
      { name: 'threadSpec', label: 'Thread Spec', required: true, placeholder: 'e.g. Poly Core 40/2' },
      { name: 'threadColour', label: 'Thread Colour', required: true, placeholder: 'e.g. Black' },
      { name: 'consumptionPerGarmentMetres', label: 'Consumption (m / garment)', type: 'number', required: true },
      { name: 'wastagePct', label: 'Wastage (%)', type: 'number', initialValue: 5, required: true },
      { name: 'usableMetresPerCone', label: 'Usable Metres / Cone', type: 'number', initialValue: 5000 },
    ],
  },
  {
    key: 'cutting-resources',
    label: 'Cutting Tables',
    singular: 'Cutting Table',
    columns: [
      { title: 'ID', dataIndex: 'resourceId', width: 110 },
      { title: 'Name', dataIndex: 'name' },
      { title: 'Type', dataIndex: 'machineType' },
      { title: 'Dimensions', render: (_: any, r: any) => `${r.tableLengthM}m × ${r.tableWidthM}m` },
      { title: 'Max Plies', dataIndex: 'maxLayHeightPlies', width: 100 },
      { title: 'Cap / Day', dataIndex: 'capacityPcsPerDay', render: (v: number) => `${v} pcs` },
      { title: 'Status', dataIndex: 'status', render: (s: string) => <StatusBadge status={s} /> },
    ],
    formFields: [
      { name: 'resourceId', label: 'Resource ID', required: true, placeholder: 'e.g. CT-TBL-04' },
      { name: 'name', label: 'Table / Resource Name', required: true, placeholder: 'e.g. Cutting Table 4' },
      { name: 'factoryId', label: 'Factory', type: 'factory', required: true },
      { name: 'machineType', label: 'Machine Type', required: true, placeholder: 'Spreading + Straight Knife' },
      { name: 'tableLengthM', label: 'Table Length (m)', type: 'number', initialValue: 10, required: true },
      { name: 'tableWidthM', label: 'Table Width (m)', type: 'number', initialValue: 1.8, required: true },
      { name: 'maxLayHeightPlies', label: 'Max Lay Height (plies)', type: 'number', initialValue: 80, required: true },
      { name: 'avgMinutesPerLay', label: 'Avg Minutes per Lay', type: 'number', initialValue: 60 },
      { name: 'capacityPcsPerDay', label: 'Daily Capacity (pcs)', type: 'number', initialValue: 1200, required: true },
      { name: 'requiredManpower', label: 'Required Manpower', type: 'number', initialValue: 4 },
      { name: 'status', label: 'Status', type: 'select', options: ['Available', 'In Use', 'Maintenance', 'Inactive'], initialValue: 'Available' },
    ],
  },
  {
    key: 'materials',
    label: 'Materials',
    singular: 'Material',
    columns: [
      { title: 'Code', dataIndex: 'materialCode', width: 140 },
      { title: 'Material Name', dataIndex: 'name' },
      { title: 'Category', dataIndex: 'category' },
      { title: 'Colour', dataIndex: 'colour' },
      { title: 'Usable Stock', render: (_: any, r: any) => `${r.usableStock} ${r.uom}` },
      { title: 'Incoming', render: (_: any, r: any) => `${r.incomingQty} ${r.uom}` },
      { title: 'Lead Time', dataIndex: 'standardLeadTimeDays', render: (v: number) => `${v} d` },
    ],
    formFields: [
      { name: 'materialCode', label: 'Material Code', required: true, placeholder: 'e.g. FAB-JRSY-BLK' },
      { name: 'name', label: 'Material Name', required: true, placeholder: 'e.g. Single Jersey 180 GSM' },
      { name: 'category', label: 'Category', type: 'select', options: ['Fabric', 'Sewing Thread', 'Trims', 'Accessories'], initialValue: 'Fabric', required: true },
      { name: 'specification', label: 'Specification', placeholder: 'GSM, composition, size...' },
      { name: 'colour', label: 'Colour', initialValue: 'Standard' },
      { name: 'uom', label: 'Unit of Measure', type: 'select', options: ['metres', 'kg', 'cones', 'pcs'], initialValue: 'metres', required: true },
      { name: 'supplier', label: 'Supplier' },
      { name: 'usableStock', label: 'Usable Stock', type: 'number', initialValue: 0 },
      { name: 'incomingQty', label: 'Incoming Qty', type: 'number', initialValue: 0 },
      { name: 'expectedReceiptDate', label: 'Expected Receipt Date', type: 'date' },
      { name: 'standardLeadTimeDays', label: 'Lead Time (days)', type: 'number', initialValue: 14 },
    ],
  },
  {
    key: 'processes',
    label: 'Process Routes',
    singular: 'Process',
    columns: [
      { title: 'Code', dataIndex: 'code', width: 90 },
      { title: 'Process Name', dataIndex: 'name' },
      { title: 'Department', dataIndex: 'department' },
      { title: 'Seq', dataIndex: 'defaultSequence', width: 70 },
      { title: 'Type', dataIndex: 'isInternal', render: (v: boolean) => (v ? 'Internal' : 'Job Work') },
      { title: 'Lead Time', dataIndex: 'standardLeadTimeDays', render: (v: number) => `${v} d` },
      { title: 'Capacity Unit', dataIndex: 'capacityUnit' },
    ],
    formFields: [
      { name: 'code', label: 'Process Code', required: true, placeholder: 'e.g. DYE' },
      { name: 'name', label: 'Process Name', required: true, placeholder: 'e.g. Garment Dyeing' },
      { name: 'department', label: 'Department', required: true, placeholder: 'e.g. VAP' },
      { name: 'responsibleDepartment', label: 'Responsible Dept / Vendor', required: true, initialValue: 'Internal Dept' },
      { name: 'defaultSequence', label: 'Default Sequence', type: 'number', initialValue: 5, required: true },
      { name: 'standardLeadTimeDays', label: 'Standard Lead Time (days)', type: 'number', initialValue: 2, required: true },
      { name: 'capacityUnit', label: 'Capacity Unit', initialValue: 'pcs/day' },
      { name: 'isInternal', label: 'In-House Process (off = Job Work)', type: 'switch', initialValue: true },
    ],
  },
];

export const MastersPage: React.FC = () => {
  const { selectedFactoryId, user } = useAuth();
  const queryClient = useQueryClient();
  const [sectionTab, setSectionTab] = useState<'ob-thread' | 'tna-master' | 'factory-setup'>('ob-thread');
  const [setupSubTab, setSetupSubTab] = useState<'factory' | 'smv' | 'operations' | 'cap-mat'>('factory');
  const [activeKey, setActiveKey] = useState('factories');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<any | null>(null);
  const [viewingStyle, setViewingStyle] = useState<any | null>(null);
  const [form] = Form.useForm();

  const currentDef = MASTER_DEFS.find((m) => m.key === activeKey)!;
  const canDeactivate = user?.role === 'Admin' || user?.role === 'PPC Manager';

  const { data = [], isLoading } = useQuery({
    queryKey: ['master', activeKey, selectedFactoryId, search],
    queryFn: async () =>
      (
        await api.get(`/masters/${activeKey}`, {
          params: { factoryId: selectedFactoryId || undefined, search: search || undefined },
        })
      ).data,
  });

  const { data: factories = [] } = useQuery({
    queryKey: ['factories-selector'],
    queryFn: async () => (await api.get('/masters/factories')).data,
  });

  const { data: styleThreads = [] } = useQuery({
    queryKey: ['style-threads', viewingStyle?.styleNo],
    enabled: !!viewingStyle?.styleNo,
    queryFn: async () =>
      (await api.get('/masters/threads', { params: { search: viewingStyle.styleNo } })).data,
  });

  const deactivateMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/masters/${activeKey}/${id}`),
    onSuccess: () => {
      message.success('Record deactivated');
      queryClient.invalidateQueries({ queryKey: ['master', activeKey] });
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not deactivate'),
  });

  const saveMutation = useMutation({
    mutationFn: (payload: any) => {
      if (editingRecord?._id) {
        return api.put(`/masters/${activeKey}/${editingRecord._id}`, payload);
      }
      return api.post(`/masters/${activeKey}`, payload);
    },
    onSuccess: (res: any) => {
      const autoLines = Number(res?.data?._autoCreatedLines) || 0;
      if (activeKey === 'factories' && autoLines > 0) {
        message.success(
          `${currentDef.singular} ${editingRecord ? 'updated' : 'added'} — auto-created ${autoLines} sewing line(s) in Sewing Lines & Planning Management!`
        );
      } else {
        message.success(`${currentDef.singular} ${editingRecord ? 'updated' : 'added'} manually`);
      }
      queryClient.invalidateQueries({ queryKey: ['master', activeKey] });
      if (activeKey === 'factories' || activeKey === 'lines' || activeKey === 'cutting-resources') {
        queryClient.invalidateQueries({ queryKey: ['factories-selector'] });
        queryClient.invalidateQueries({ queryKey: ['master', 'lines'] });
        queryClient.invalidateQueries({ queryKey: ['pm-order-detail'] });
        queryClient.invalidateQueries({ queryKey: ['production-board'] });
        queryClient.invalidateQueries({ queryKey: ['cutting-board'] });
        queryClient.invalidateQueries({ queryKey: ['excel-ledger'] });
      }
      setModalOpen(false);
      setEditingRecord(null);
      form.resetFields();
    },
    onError: (err: any) => message.error(err.response?.data?.error || 'Could not save record'),
  });

  const openAddModal = () => {
    setEditingRecord(null);
    form.resetFields();
    const defaults: Record<string, any> = {};
    for (const f of currentDef.formFields) {
      if (f.initialValue !== undefined) defaults[f.name] = f.initialValue;
      if (f.type === 'factory') defaults[f.name] = selectedFactoryId || factories[0]?._id;
    }
    form.setFieldsValue(defaults);
    setModalOpen(true);
  };

  const openEditModal = (record: any) => {
    setEditingRecord(record);
    form.resetFields();
    form.setFieldsValue(record);
    setModalOpen(true);
  };

  const handleSubmit = (vals: any) => {
    const payload = { ...vals };
    // Ensure manual Operation Breakdown has at least one operation so backend SMV check succeeds
    if (activeKey === 'operation-breakdowns' && (!editingRecord || !editingRecord.operations?.length)) {
      payload.operations = [
        {
          sequence: 1,
          name: 'Manual Combined Operations',
          smv: Number(vals.totalSmv) || 1,
          machineType: 'Single Needle Lockstitch',
          skillRequired: 'Intermediate',
          workstations: 1,
        },
      ];
    }
    if (activeKey === 'calendars' && !editingRecord) {
      payload.workingDaysOfWeek = [1, 2, 3, 4, 5, 6];
      payload.weeklyOffDays = ['Sunday'];
      payload.holidays = [];
    }
    saveMutation.mutate(payload);
  };

  const handleImport = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await api.post(`/masters/${activeKey}/import`, fd);
      message.success(`Imported ${res.data.imported} row(s)`);
      queryClient.invalidateQueries({ queryKey: ['master', activeKey] });
    } catch (err: any) {
      message.error(err.response?.data?.error || 'Import failed');
    }
    return false;
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <Typography.Text style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.12em', color: '#3B82F6' }}>
            Production setup
          </Typography.Text>
          <h2>Master Data</h2>
          <Typography.Text style={{ color: '#64748B' }}>
            Maintain operation standards, style SAM values, OB & thread consumption charts, and factory masters.
          </Typography.Text>
        </div>
        {sectionTab === 'factory-setup' && setupSubTab === 'factory' && (
          <Space wrap>
            <Button
              icon={<DownloadOutlined />}
              onClick={() => downloadFile(`/masters/${activeKey}/export`, `${activeKey}.xlsx`)}
            >
              Export Excel
            </Button>
            <Upload accept=".xlsx,.xls" showUploadList={false} beforeUpload={handleImport}>
              <Button icon={<UploadOutlined />}>Import Excel</Button>
            </Upload>
            <Button type="primary" icon={<PlusOutlined />} onClick={openAddModal}>
              Add {currentDef.singular}
            </Button>
          </Space>
        )}
      </div>

      <Card className="stat-card">
        <Tabs
          activeKey={sectionTab}
          onChange={(k) => setSectionTab(k as any)}
          items={[
            {
              key: 'ob-thread',
              label: 'Style OB&TC Charts (Single Source)',
              children: <ObtcChartSection />,
            },
            {
              key: 'tna-master',
              label: 'T&A Stages Master',
              children: <TnaStagesMasterSection />,
            },
            {
              key: 'planning-rules',
              label: 'Planning Rules',
              children: <PlanningRulesSection />,
            },
            {
              key: 'factory-setup',
              label: 'Factory Setup (One-time)',
              children: (
                <Tabs
                  type="card"
                  size="small"
                  activeKey={setupSubTab}
                  onChange={(k) => setSetupSubTab(k as any)}
                  items={[
                    {
                      key: 'factory',
                      label: 'Lines, Machines, Manpower & Stock',
                      children: (
                        <>
                          <Tabs
                            activeKey={activeKey}
                            onChange={(k) => {
                              setActiveKey(k);
                              setSearch('');
                            }}
                            items={MASTER_DEFS.map((m) => ({ key: m.key, label: m.label }))}
                          />

                          <Input
                            allowClear
                            prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
                            placeholder={`Search ${currentDef.label.toLowerCase()}...`}
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            style={{ width: 280, marginBottom: 16 }}
                          />

                          <Table
                            loading={isLoading}
                            rowKey="_id"
                            dataSource={data}
                            pagination={{ pageSize: 10 }}
                            scroll={{ x: 900 }}
                            columns={[
                              ...currentDef.columns,
                              {
                                title: 'Action',
                                width: canDeactivate ? (activeKey === 'operation-breakdowns' ? 230 : 160) : (activeKey === 'operation-breakdowns' ? 160 : 90),
                                render: (_: any, r: any) => (
                                  <Space size={6}>
                                    {activeKey === 'operation-breakdowns' && (
                                      <Button size="small" icon={<EyeOutlined />} onClick={() => setViewingStyle(r)}>
                                        Details
                                      </Button>
                                    )}
                                    <Button size="small" icon={<EditOutlined />} onClick={() => openEditModal(r)}>
                                      Edit
                                    </Button>
                                    {canDeactivate && (
                                      <Popconfirm
                                        title="Deactivate this record? Existing approved plans will not be changed."
                                        onConfirm={() => deactivateMutation.mutate(r._id)}
                                        okText="Deactivate"
                                      >
                                        <Button size="small" danger icon={<DeleteOutlined />}>
                                          Off
                                        </Button>
                                      </Popconfirm>
                                    )}
                                  </Space>
                                ),
                              },
                            ]}
                          />
                        </>
                      ),
                    },
                    { key: 'smv', label: 'Legacy SMV Styles', children: <SmvMasterSection /> },
                    { key: 'operations', label: 'Operation & Machine List', children: <OperationMasterSection /> },
                    { key: 'cap-mat', label: 'Efficiency & Materials View', children: <CapacityMaterialSection /> },
                  ]}
                />
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title={`Style Details — ${viewingStyle?.styleNo || ''} (${viewingStyle?.styleName || ''})`}
        open={viewingStyle !== null}
        onCancel={() => setViewingStyle(null)}
        footer={null}
        width={860}
      >
        {viewingStyle && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
              <Tag color="blue">Category: {viewingStyle.productCategory}</Tag>
              <Tag>Version: v{viewingStyle.version}</Tag>
              <Tag color="geekblue">Total SMV: {viewingStyle.totalSmv} min</Tag>
              <StatusBadge status={viewingStyle.approved ? 'Approved' : 'Pending Approval'} />
            </div>

            <div>
              <Typography.Text strong style={{ display: 'block', marginBottom: 8 }}>
                Process Route
              </Typography.Text>
              <Space wrap size={8}>
                {(viewingStyle.processRoute || []).length === 0 ? (
                  <Typography.Text type="secondary">Default factory route will be used.</Typography.Text>
                ) : (
                  (viewingStyle.processRoute || []).map((step: any, idx: number) => (
                    <React.Fragment key={step.processCode}>
                      <Tag
                        style={{
                          padding: '4px 10px',
                          background: step.isInternal ? '#EFF6FF' : '#F5F3FF',
                          borderColor: step.isInternal ? '#BFDBFE' : '#DDD6FE',
                          color: step.isInternal ? '#1D4ED8' : '#5B21B6',
                        }}
                      >
                        {step.sequence}. {step.processName} ({step.leadTimeDays}d · {step.isInternal ? 'Internal' : 'Job Work'})
                      </Tag>
                      {idx < viewingStyle.processRoute.length - 1 && <span style={{ color: '#94A3B8' }}>→</span>}
                    </React.Fragment>
                  ))
                )}
              </Space>
            </div>

            <Divider style={{ margin: '4px 0' }} />

            <div>
              <Typography.Text strong style={{ display: 'block', marginBottom: 8 }}>
                Operation Breakdown ({(viewingStyle.operations || []).length} operations)
              </Typography.Text>
              <Table
                size="small"
                pagination={false}
                rowKey="sequence"
                dataSource={viewingStyle.operations || []}
                columns={[
                  { title: 'Seq', dataIndex: 'sequence', width: 55 },
                  { title: 'Operation', dataIndex: 'name' },
                  { title: 'SMV (min)', dataIndex: 'smv', width: 90, render: (v: number) => <strong>{v}</strong> },
                  { title: 'Machine Type', dataIndex: 'machineType' },
                  { title: 'Stitch', dataIndex: 'stitchType', width: 70 },
                  { title: 'Skill', dataIndex: 'skillRequired', width: 100 },
                  { title: 'WS', dataIndex: 'workstations', width: 55 },
                ]}
              />
            </div>

            <Divider style={{ margin: '4px 0' }} />

            <div>
              <Typography.Text strong style={{ display: 'block', marginBottom: 8 }}>
                Thread Consumption
              </Typography.Text>
              <Table
                size="small"
                pagination={false}
                rowKey="_id"
                dataSource={styleThreads}
                locale={{ emptyText: 'No thread specs linked to this style yet.' }}
                columns={[
                  { title: 'Operation', dataIndex: 'operationName' },
                  { title: 'Seam / Stitch', dataIndex: 'seamStitchType' },
                  { title: 'Spec', dataIndex: 'threadSpec' },
                  { title: 'Colour', dataIndex: 'threadColour' },
                  { title: 'm / pc', dataIndex: 'consumptionPerGarmentMetres' },
                  { title: 'Wastage %', dataIndex: 'wastagePct', render: (v: number) => `${v}%` },
                ]}
              />
            </div>
          </Space>
        )}
      </Modal>

      <Modal
        title={`${editingRecord ? 'Edit' : 'Add'} ${currentDef.singular} (Manual Entry)`}
        open={modalOpen}
        onCancel={() => {
          setModalOpen(false);
          setEditingRecord(null);
        }}
        onOk={() => form.submit()}
        okText={editingRecord ? 'Save Changes' : `Add ${currentDef.singular}`}
        confirmLoading={saveMutation.isPending}
        width={640}
      >
        <Form form={form} layout="vertical" onFinish={handleSubmit}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
            {currentDef.formFields.map((f) => (
              <Form.Item
                key={f.name}
                name={f.name}
                label={f.label}
                valuePropName={f.type === 'switch' ? 'checked' : 'value'}
                rules={f.required ? [{ required: true, message: `Enter ${f.label}` }] : undefined}
              >
                {f.type === 'number' ? (
                  <InputNumber style={{ width: '100%' }} min={0} placeholder={f.placeholder} />
                ) : f.type === 'factory' ? (
                  <Select
                    placeholder="Select factory"
                    options={factories.map((fac: any) => ({
                      value: fac._id,
                      label: `${fac.code} — ${fac.name}`,
                    }))}
                  />
                ) : f.type === 'select' ? (
                  <Select options={(f.options || []).map((o) => ({ value: o, label: o }))} />
                ) : f.type === 'switch' ? (
                  <Switch />
                ) : f.type === 'date' ? (
                  <Input type="date" />
                ) : (
                  <Input placeholder={f.placeholder} />
                )}
              </Form.Item>
            ))}
          </div>
        </Form>
      </Modal>
    </div>
  );
};
