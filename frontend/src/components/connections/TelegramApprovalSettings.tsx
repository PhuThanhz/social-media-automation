import { useEffect, useState } from 'react';
import { App, Button, InputNumber, Select, Switch } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../config/axios';

type QueueMode = 'OFF' | 'ALL' | 'PAGES';

interface ApprovalView {
  queueMode: QueueMode;
  queuePages: number[];
  leadMinutes: number;
  hotEnabled: boolean;
  hotLevel: 'HOT' | 'RISING';
  hotMaxPerHour: number;
  pendingCount: number;
  hasChats: boolean;
  pages: { id: number; name: string; kind: 'PAGE' | 'THREADS' }[];
}

type Form = Pick<ApprovalView, 'queueMode' | 'queuePages' | 'leadMinutes' | 'hotEnabled' | 'hotLevel' | 'hotMaxPerHour'>;

const errorText = (err: unknown) => {
  const e = err as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message || e?.message || 'Có lỗi xảy ra';
};

const pick = (v: ApprovalView): Form => ({
  queueMode: v.queueMode,
  queuePages: v.queuePages,
  leadMinutes: v.leadMinutes,
  hotEnabled: v.hotEnabled,
  hotLevel: v.hotLevel,
  hotMaxPerHour: v.hotMaxPerHour,
});

/** Duyệt bài qua Telegram: giữ bài hàng đợi chờ bấm Duyệt + gửi bài hot Hộp bài. Nằm trong card Telegram bot. */
export default function TelegramApprovalSettings({ botReady }: { botReady: boolean }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ['telegramApproval'],
    queryFn: async () => (await api.get('/telegram/approval')).data as ApprovalView,
    refetchInterval: 30000,
  });
  const [form, setForm] = useState<Form | null>(null);

  useEffect(() => {
    if (data && !form) setForm(pick(data));
  }, [data, form]);

  const save = useMutation({
    mutationFn: async (f: Form) => (await api.put('/telegram/approval', f)).data as ApprovalView,
    onSuccess: (res) => {
      queryClient.setQueryData(['telegramApproval'], res);
      setForm(pick(res));
      message.success('Đã lưu cài đặt duyệt bài');
    },
    onError: (err) => message.error(errorText(err)),
  });

  if (!data || !form) return null;

  const set = (patch: Partial<Form>) => setForm({ ...form, ...patch });
  const dirty = JSON.stringify(form) !== JSON.stringify(pick(data));
  const pageOptions = data.pages.map((p) => ({ value: p.id, label: p.kind === 'THREADS' ? `${p.name} (Threads)` : p.name }));

  return (
    <>
      <div className="tg-row">
        <label>Duyệt hàng đợi</label>
        <div className="tg-control tg-control-col">
          <div className="tg-control">
            <Select<QueueMode>
              value={form.queueMode}
              onChange={(v) => set({ queueMode: v })}
              className="tg-approval-mode"
              options={[
                { value: 'OFF', label: 'Tắt — bài đăng theo lịch như cũ' },
                { value: 'ALL', label: 'Mọi Trang phải duyệt' },
                { value: 'PAGES', label: 'Chỉ các Trang chọn dưới đây' },
              ]}
            />
            {form.queueMode !== 'OFF' && (
              <>
                <span className="tg-help">Gửi duyệt trước</span>
                <InputNumber
                  min={5}
                  max={1440}
                  value={form.leadMinutes}
                  onChange={(v) => set({ leadMinutes: Number(v) || 30 })}
                  className="tg-approval-num"
                />
                <span className="tg-help">phút</span>
              </>
            )}
          </div>
          {form.queueMode === 'PAGES' && (
            <Select
              mode="multiple"
              value={form.queuePages}
              onChange={(v) => set({ queuePages: v })}
              options={pageOptions}
              placeholder="Chọn Trang cần duyệt"
              optionFilterProp="label"
              className="tg-approval-pages"
              maxTagCount="responsive"
            />
          )}
          <span className="tg-help">
            Gần tới giờ đăng, bot giữ bài lại và gửi lên Telegram kèm nút Duyệt / Bỏ / Sửa caption / Viết lại AI.
            Chưa ai bấm Duyệt thì bài không đăng. Bài bạn tự gửi qua bot và bài Đăng ngay không bị hỏi lại.
            {data.pendingCount > 0 && <> Đang chờ duyệt: <b>{data.pendingCount}</b> bài — gõ /duyet trong Telegram.</>}
          </span>
        </div>
      </div>

      <div className="tg-row">
        <label>Bài hot Hộp bài</label>
        <div className="tg-control tg-control-col">
          <div className="tg-control">
            <Switch checked={form.hotEnabled} onChange={(v) => set({ hotEnabled: v })} />
            {form.hotEnabled && (
              <>
                <Select
                  value={form.hotLevel}
                  onChange={(v) => set({ hotLevel: v })}
                  className="tg-approval-level"
                  options={[
                    { value: 'HOT', label: 'Chỉ bài Rất nóng (≥ 300 tương tác/giờ)' },
                    { value: 'RISING', label: 'Cả bài Đang lên (≥ 60 tương tác/giờ)' },
                  ]}
                />
                <span className="tg-help">tối đa</span>
                <InputNumber
                  min={1}
                  max={30}
                  value={form.hotMaxPerHour}
                  onChange={(v) => set({ hotMaxPerHour: Number(v) || 6 })}
                  className="tg-approval-num"
                />
                <span className="tg-help">bài/giờ</span>
              </>
            )}
          </div>
          <span className="tg-help">
            Bài mới quét (trong 24 giờ) đang lên nhanh được gửi lên Telegram để duyệt: Duyệt = nối đuôi vào Trang của tuyến
            (tuyến chưa gán Trang thì dùng các Trang chọn lần trước trong bot), Sửa = mở bài nháp để chọn Trang, Bỏ = bỏ qua khỏi Hộp bài.
          </span>
        </div>
      </div>

      <div className="tg-row">
        <label />
        <div className="tg-control">
          <Button
            type="primary"
            disabled={!dirty || (form.queueMode === 'PAGES' && form.queuePages.length === 0)}
            loading={save.isPending}
            onClick={() => save.mutate(form)}
          >
            Lưu cài đặt duyệt
          </Button>
          {dirty && <Button onClick={() => setForm(pick(data))}>Huỷ thay đổi</Button>}
          {!botReady && <span className="tg-error">Bot chưa bật hoặc chưa ghép chat — bot sẽ không giữ bài nào cho tới khi có chat nhận duyệt.</span>}
        </div>
      </div>
    </>
  );
}
