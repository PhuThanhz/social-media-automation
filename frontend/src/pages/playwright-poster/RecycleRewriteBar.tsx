import { useEffect, useRef, useState } from 'react';
import { App, Button, Select } from 'antd';
import { UndoOutlined } from '@ant-design/icons';
import api from '../../config/axios';
import { getStoredGeminiKeys } from '../../components/modals/AiSettingsModal';
import type { ItemPreview, PostLinkItem } from './types';

const MODES = [
  { value: 'REWRITE', label: 'Viết lại câu chữ' },
  { value: 'HOOK', label: 'Đổi câu mở đầu' },
  { value: 'ENGAGEMENT', label: 'Thêm câu hỏi cuối bài' },
  { value: 'SHORTEN', label: 'Rút gọn' },
];

type Props = {
  /** Các bài lấy từ Kho xào lại đang có trong danh sách soạn */
  items: PostLinkItem[];
  previews: Record<string, ItemPreview>;
  setCaption: (id: string, caption: string) => void;
  onReview: () => void;
};

/** Viết lại hàng loạt chữ của bài cũ bằng AI. Chữ gốc giữ lại để trả về được. */
export default function RecycleRewriteBar({ items, previews, setCaption, onReview }: Props) {
  const { message } = App.useApp();
  const [mode, setMode] = useState('REWRITE');
  const [done, setDone] = useState<number | null>(null);
  const [originals, setOriginals] = useState<Record<string, string>>({});
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);

  const textOf = (item: PostLinkItem) => (item.customCaption ?? previews[item.id]?.caption ?? '').trim();
  const waiting = items.filter((i) => !(i.id in originals) && textOf(i));
  const loading = items.filter((i) => previews[i.id]?.loading).length;
  const changed = items.filter((i) => i.id in originals);
  if (items.length === 0) return null;

  const run = async () => {
    stop.current = false;
    setDone(0);
    const list = [...waiting];
    const total = list.length;
    let next = 0;
    let ok = 0;
    let error = '';
    const lane = async () => {
      while (next < total && !stop.current) {
        const item = list[next++];
        const original = textOf(item);
        try {
          const { data } = await api.post('/tools/gemini-rewrite', { content: original, mode, platform: 'FACEBOOK', keepLanguage: 'true', apiKey: getStoredGeminiKeys() });
          const text = String(data?.rewritten || '').trim();
          if (!text) throw new Error(data?.error || 'AI không trả nội dung');
          if (stop.current) return;
          setOriginals((cur) => ({ ...cur, [item.id]: original }));
          setCaption(item.id, text);
          ok += 1;
        } catch (err) {
          const e = err as { response?: { data?: { error?: string } }; message?: string };
          error = e.response?.data?.error || e.message || 'Lỗi AI';
          if (ok === 0) next = total; // bài đầu đã lỗi (thiếu key, hết lượt): dừng, không gọi tiếp
        }
        setDone((n) => (n ?? 0) + 1);
      }
    };
    await Promise.all([lane(), lane()]);
    setDone(null);
    if (error) message.warning(`AI viết lại được ${ok} trên ${total} bài. ${error}`, 8);
    else message.success(`AI đã viết lại ${ok} bài. Xem lại từng bài trước khi đăng.`);
  };
  const undo = () => {
    changed.forEach((i) => setCaption(i.id, originals[i.id]));
    setOriginals({});
  };

  return (
    <div className="rs-rewrite">
      <span><b>{items.length} bài từ Kho xào lại</b>{loading > 0 ? `, đang lấy nội dung ${loading} bài` : changed.length > 0 ? `, đã viết lại ${changed.length} bài` : ''}</span>
      <Select value={mode} onChange={setMode} options={MODES} disabled={done !== null} aria-label="Cách viết lại" />
      <Button type={waiting.length > 0 ? 'primary' : 'default'} loading={done !== null} disabled={waiting.length === 0 || loading > 0} onClick={() => void run()}>
        {done !== null ? `Đang viết ${done}/${done + waiting.length}` : waiting.length > 0 ? `AI viết lại ${waiting.length} bài` : 'Đã viết lại hết'}
      </Button>
      {changed.length > 0 && done === null && <Button icon={<UndoOutlined />} onClick={undo}>Trả về chữ gốc</Button>}
      <Button type={waiting.length > 0 ? 'default' : 'primary'} disabled={done !== null} onClick={onReview}>Duyệt từng bài</Button>
    </div>
  );
}
