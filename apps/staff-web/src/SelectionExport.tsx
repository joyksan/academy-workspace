import { useContext, useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { apiResponse, isAccessDenied } from './api';
import { ToastContext } from './Toast';

export async function downloadWorkbook(path: string, filename: string, init: RequestInit) {
  return downloadStaffFile(path,filename,{...init,method:'POST'});
}

export async function downloadStaffFile(path:string, filename:string, init:RequestInit){
  const address=window.location.href;
  const response=await apiResponse(path,init);
  const blob = await response.blob();
  if (init.signal?.aborted || window.location.href!==address) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SelectionExport({ path, subject, ids, refresh }: {
  path: string; subject: '상담' | '청구'; ids: string[]; refresh: () => void;
}) {
  const toast = useContext(ToastContext);
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => request.current?.abort(), [path]);
  async function download() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      await downloadWorkbook(path, '선택한 ' + subject + '.xlsx', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
        signal: controller.signal,
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        if (isAccessDenied(error)) refresh();
        toast({ message: '엑셀을 내려받지 못했습니다. 선택한 기록을 다시 확인하세요.' });
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const label = busy ? '다운로드 중' : subject === '상담' ? '선택 항목 엑셀' : '엑셀 다운로드';
  return (
    <button type="button" aria-label={label} disabled={busy} onClick={() => void download()}>
      <Download size={15} aria-hidden />
      <span className="batch-long-label">{label}</span>
      <span className="batch-short-label">{busy ? '받는 중' : '엑셀'}</span>
    </button>
  );
}
