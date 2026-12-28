import React, { useState } from 'react';
import { Button, Space, message } from 'antd';
import { FileExcelOutlined, FilePdfOutlined } from '@ant-design/icons';
import { postDownloadFile, TableExportPayload } from '../api';

interface PageExportButtonsProps {
  buildPayload: () => TableExportPayload;
  disabled?: boolean;
  size?: 'small' | 'middle';
}

export const PageExportButtons: React.FC<PageExportButtonsProps> = ({
  buildPayload,
  disabled = false,
  size = 'middle',
}) => {
  const [loadingFmt, setLoadingFmt] = useState<'excel' | 'pdf' | null>(null);

  const handleDownload = async (fmt: 'excel' | 'pdf') => {
    setLoadingFmt(fmt);
    try {
      const payload = buildPayload();
      const ext = fmt === 'excel' ? 'xlsx' : 'pdf';
      await postDownloadFile(
        `/exports/${fmt}`,
        payload,
        `${payload.fileName}.${ext}`
      );
      message.success(`${fmt === 'excel' ? 'Excel' : 'PDF'} report downloaded (${payload.rows.length} rows)!`);
    } catch (err: any) {
      message.error(err?.message || `Could not download ${fmt.toUpperCase()} report`);
    } finally {
      setLoadingFmt(null);
    }
  };

  return (
    <Space size={6} wrap>
      <Button
        size={size}
        icon={<FileExcelOutlined />}
        loading={loadingFmt === 'excel'}
        disabled={disabled || loadingFmt === 'pdf'}
        onClick={() => handleDownload('excel')}
        style={{
          borderColor: '#2F6F4E',
          color: '#1E563A',
          fontWeight: 600,
          background: '#F0FDF4',
        }}
      >
        Excel (.xlsx)
      </Button>
      <Button
        size={size}
        icon={<FilePdfOutlined />}
        loading={loadingFmt === 'pdf'}
        disabled={disabled || loadingFmt === 'excel'}
        onClick={() => handleDownload('pdf')}
        style={{
          borderColor: '#BE123C',
          color: '#9F1239',
          fontWeight: 600,
          background: '#FFF1F2',
        }}
      >
        PDF
      </Button>
    </Space>
  );
};
