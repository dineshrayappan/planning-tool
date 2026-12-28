import axios from 'axios';

const storedBase =
  typeof window !== 'undefined' ? window.localStorage.getItem('spt_api_base')?.trim() : '';
const envBase = (import.meta.env.VITE_API_BASE_URL || '').trim();
const resolvedBase = (storedBase || envBase || '/api').replace(/\/+$/, '');

export const api = axios.create({
  baseURL: resolvedBase,
});

export const API_BASE_URL = resolvedBase;

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('spt_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401 && !window.location.pathname.includes('/login')) {
      localStorage.removeItem('spt_token');
      localStorage.removeItem('spt_user');
      window.location.href = '/login';
    }
    return Promise.reject(err);
  }
);

export async function downloadFile(url: string, filename: string) {
  const res = await api.get(url, { responseType: 'blob' });
  const blobUrl = window.URL.createObjectURL(new Blob([res.data]));
  const link = document.createElement('a');
  link.href = blobUrl;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(blobUrl);
}

export interface ExportColumnDef {
  header: string;
  width?: number;
  align?: 'left' | 'center' | 'right';
}

export interface TableExportPayload {
  title: string;
  subtitle?: string;
  filtersSummary?: string;
  fileName: string;
  columns: ExportColumnDef[];
  rows: Array<Array<string | number | null | undefined>>;
  totalsRow?: Array<string | number | null | undefined>;
}

export async function postDownloadFile(url: string, body: TableExportPayload, filename: string) {
  try {
    const res = await api.post(url, body, { responseType: 'blob' });
    const blobUrl = window.URL.createObjectURL(new Blob([res.data]));
    const link = document.createElement('a');
    link.href = blobUrl;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(blobUrl);
  } catch (err: any) {
    if (err?.response?.data instanceof Blob) {
      const txt = await err.response.data.text();
      try {
        const parsed = JSON.parse(txt);
        throw new Error(parsed.error || 'Download failed');
      } catch {
        throw new Error(txt || 'Download failed');
      }
    }
    throw err;
  }
}
