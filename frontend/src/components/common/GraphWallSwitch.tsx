import { useMemo, useState } from 'react';
import { App, Button, Switch } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../config/axios';
import GraphPageImportModal from '../modals/GraphPageImportModal';

interface Conn {
  id: number; platform: string; platformAccountId: string; pageName: string; accountType: string;
  tokenStatus?: string | null; graphPageId?: string | null; graphPosting?: boolean | null;
}
interface WallPage { id: string; name: string; connId: number; hasToken: boolean; on: boolean }

/**
 * Công tắc "Đăng lên tường qua Graph API" đặt ngay dưới ô chọn nơi đăng. targets dạng "pageId:LOẠI:mã kết nối".
 * Cài đặt thuộc về Trang: bật một lần là mọi Via và mọi bài lên tường Trang đó đều theo.
 */
export default function GraphWallSwitch({ targets, onChanged }: { targets: (string | null | undefined)[]; onChanged?: () => void }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [connectOpen, setConnectOpen] = useState(false);
  const { data: conns } = useQuery<Conn[]>({
    queryKey: ['connections', 'graph-wall'],
    queryFn: async () => { const d = (await api.get('/connections')).data; return Array.isArray(d) ? d : []; },
    staleTime: 30_000,
  });

  const key = targets.filter(Boolean).join(',');
  const pages = useMemo<WallPage[]>(() => {
    const all = conns ?? [];
    const live = new Set(all.filter((c) => c.accountType === 'PAGE_TOKEN' && c.tokenStatus !== 'EXPIRED').map((c) => c.platformAccountId));
    const ids = new Set(key.split(',').filter(Boolean).filter((t) => t.split(':')[1] !== 'PAGE_TOKEN').map((t) => t.split(':')[0]));
    return [...ids].flatMap((id) => {
      const mine = all.filter((c) => c.platformAccountId === id && c.platform === 'FACEBOOK_PAGE' && c.accountType === 'PERSONAL_COOKIE');
      if (mine.length === 0) return [];
      const graphId = mine.find((c) => c.graphPageId)?.graphPageId || id;
      const hasToken = live.has(graphId);
      return [{ id, name: mine[0].pageName, connId: (mine.find((c) => c.graphPageId) ?? mine[0]).id, hasToken, on: hasToken && mine.some((c) => c.graphPosting) }];
    });
  }, [conns, key]);

  const refresh = () => {
    ['connections', 'pageMonitor'].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
    onChanged?.();
  };
  const ready = pages.filter((p) => p.hasToken);
  const on = ready.filter((p) => p.on);
  const missing = pages.filter((p) => !p.hasToken);

  const toggle = useMutation({
    mutationFn: async (enabled: boolean) => {
      for (const p of ready) if (p.on !== enabled) await api.put(`/connections/${p.connId}/graph-posting`, { enabled });
    },
    onSuccess: (_, enabled) => message.success(enabled ? 'Bài lên tường Trang sẽ đăng qua Graph API' : 'Bài lên tường Trang quay lại đăng bằng cookie'),
    onError: (e: any) => message.error(e?.response?.data?.message || e?.response?.data?.error || 'Không đổi được cách đăng'),
    onSettled: refresh,
  });

  if (pages.length === 0) return null;
  const one = pages.length === 1;
  const names = missing.slice(0, 3).map((p) => p.name).join(', ') + (missing.length > 3 ? ` và ${missing.length - 3} Trang khác` : '');
  return (
    <div className="gws">
      {ready.length > 0 && (
        <label className="gws-row">
          <Switch checked={on.length === ready.length} loading={toggle.isPending} onChange={(v) => toggle.mutate(v)} />
          <span>
            <b>Đăng lên tường qua Graph API{!one && ` (${on.length}/${pages.length} Trang)`}</b>
            <small>Áp dụng cho mọi bài lên tường {one ? 'Trang này' : 'các Trang này'}. Đăng vào nhóm vẫn dùng cookie.</small>
          </span>
        </label>
      )}
      {missing.length > 0 && (
        <div className="gws-row">
          <span><small>{one ? 'Trang này' : names} chưa kết nối Graph API nên đăng bằng cookie.</small></span>
          <Button size="small" onClick={() => setConnectOpen(true)}>Kết nối Graph API</Button>
        </div>
      )}
      <GraphPageImportModal open={connectOpen} onClose={() => { setConnectOpen(false); refresh(); }} />
    </div>
  );
}
