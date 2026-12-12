import { useEffect, useMemo, useState } from 'react';
import { AutoComplete, Badge, Button, Input, Popconfirm, Select, Table, Tooltip, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined, SearchOutlined, ThunderboltOutlined } from '@ant-design/icons';
import api from '../config/axios';
import AppTabs from '../components/common/AppTabs';
import {
  AI_PROVIDERS,
  activeAiConfig,
  loadAiProvider,
  providerMeta,
  saveAiProvider,
  type AiProviderId,
  type AiProviderSettings,
} from '../config/aiProvider';
import {
  DAILY_LIMIT,
  getGeminiKeysOnly,
  loadNotes,
  maskKey,
  saveNotes,
  saveStoredGeminiKeys,
  splitKeys,
  statusView,
  type KeyHealthItem,
} from '../components/modals/AiSettingsModal';

type StatusFilter = 'ALL' | 'OK' | 'LIMIT' | 'BAD';

interface Row {
  key: string;
  idx: number;
  health?: KeyHealthItem;
}

/** Chọn nhà cung cấp AI (Gemini / OpenAI / Claude / API tương thích) — form phẳng nhãn trái, ô nhập phải. */
const ProviderSection = () => {
  const [settings, setSettings] = useState<AiProviderSettings>(() => loadAiProvider());
  const [savedProvider, setSavedProvider] = useState<AiProviderId>(() => loadAiProvider().provider);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ success: boolean; message: string } | null>(null);

  const p = settings.provider;
  const meta = providerMeta(p);
  const external = p !== 'gemini';
  const cfg = activeAiConfig(settings);
  const needsBaseUrl = p === 'compatible';
  const needsModel = p === 'compatible';
  const missing =
    (external && p !== 'compatible' && !cfg.key) ? 'Chưa nhập API key.'
      : needsBaseUrl && !cfg.baseUrl ? 'Chưa nhập Base URL.'
      : needsModel && !cfg.model ? 'Chưa nhập tên model.'
      : null;

  const patch = (fn: (s: AiProviderSettings) => AiProviderSettings) => {
    setSettings((s) => fn(s));
    setResult(null);
  };
  const setModel = (v: string) => patch((s) => ({ ...s, models: { ...s.models, [s.provider]: v } }));
  const setKey = (v: string) => patch((s) => (s.provider === 'gemini' ? s : { ...s, keys: { ...s.keys, [s.provider]: v } }));
  const setBaseUrl = (v: string) => patch((s) => (s.provider === 'gemini' ? s : { ...s, baseUrls: { ...s.baseUrls, [s.provider]: v } }));

  const headersOf = () => {
    const h: Record<string, string> = { 'X-AI-Provider': cfg.provider };
    if (cfg.model) h['X-AI-Model'] = cfg.model;
    if (external && cfg.key) h['X-AI-Key'] = cfg.key.split(/[\n\r,;\s]+/).filter(Boolean).join(',');
    if (external && cfg.baseUrl) h['X-AI-Base-Url'] = cfg.baseUrl;
    return h;
  };

  const handleSave = async () => {
    if (missing) {
      message.warning(missing);
      return;
    }
    setSaving(true);
    saveAiProvider(settings);
    setSavedProvider(settings.provider);
    try {
      // Đồng bộ cho việc chạy nền (bot Telegram, hàng đợi) — request từ giao diện đã tự gửi header
      await api.post('/ai/provider', { provider: cfg.provider, model: cfg.model, baseUrl: cfg.baseUrl, key: cfg.key });
      message.success(`Đã chuyển sang ${meta.label}.`);
    } catch {
      message.warning('Đã lưu trên trình duyệt; chưa đồng bộ được cho tác vụ chạy nền (backend chưa cập nhật?).');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (missing) {
      message.warning(missing);
      return;
    }
    setTesting(true);
    setResult(null);
    try {
      const res = await api.post(
        '/news-card/headline',
        {
          title: 'Kiểm tra kết nối hệ thống',
          content: `Đây là bài kiểm tra phản hồi từ ${meta.label}.`,
          ...(external ? {} : { apiKey: getGeminiKeysOnly() || undefined }),
        },
        { headers: headersOf() },
      );
      if (res.data?.success && res.data?.headline) {
        setResult({ success: true, message: `${meta.label} trả lời được: "${String(res.data.headline).slice(0, 70)}"` });
      } else {
        throw new Error(res.data?.error || 'AI không trả về kết quả');
      }
    } catch (e: any) {
      setResult({ success: false, message: `Gọi thử thất bại: ${e.response?.data?.error || e.message || 'Lỗi không xác định'}` });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="aip-card">
      <div className="aip-head">
        <div>
          <div className="aip-kicker">Nhà cung cấp AI</div>
          <div className="aip-title">Đang dùng: {providerMeta(savedProvider).label}</div>
        </div>
        <div className="aip-head-actions">
          <Button icon={<ThunderboltOutlined />} loading={testing} onClick={handleTest}>
            Gọi thử
          </Button>
          <Button type="primary" loading={saving} onClick={handleSave}>
            Lưu
          </Button>
        </div>
      </div>

      <div className="aip-form">
        <label className="aip-row">
          <span className="aip-label">Nhà cung cấp</span>
          <Select<AiProviderId>
            className="aip-field"
            value={p}
            onChange={(v) => patch((s) => ({ ...s, provider: v }))}
            options={AI_PROVIDERS.map((x) => ({ value: x.id, label: x.label }))}
          />
        </label>
        <label className="aip-row">
          <span className="aip-label">Model</span>
          <AutoComplete
            className="aip-field"
            value={settings.models[p] || ''}
            onChange={setModel}
            options={meta.models.map((m) => ({ value: m }))}
            filterOption={(input, opt) => String(opt?.value || '').toLowerCase().includes(input.toLowerCase())}
            placeholder={p === 'gemini' ? 'Tự động (gemini-3.5-flash, dự phòng khi hết lượt)' : meta.defaultModel ? `Mặc định: ${meta.defaultModel}` : 'Tên model của dịch vụ'}
            allowClear
          />
        </label>
        {external ? (
          <label className="aip-row">
            <span className="aip-label">API key</span>
            <Input.Password
              className="aip-field aip-mono"
              value={settings.keys[p as Exclude<AiProviderId, 'gemini'>] || ''}
              onChange={(e) => setKey(e.target.value)}
              placeholder={meta.keyPlaceholder}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        ) : (
          <div className="aip-row">
            <span className="aip-label">API key</span>
            <span className="aip-field aip-hint">Quản lý ở bảng Gemini API key bên dưới.</span>
          </div>
        )}
        {(p === 'openai' || p === 'compatible') && (
          <label className="aip-row">
            <span className="aip-label">Base URL</span>
            <Input
              className="aip-field aip-mono"
              value={settings.baseUrls[p] || ''}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={meta.baseUrlPlaceholder}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        )}
        <div className="aip-row">
          <span className="aip-label" />
          <span className="aip-field aip-hint">
            {meta.note}
            {meta.keyUrl && (
              <>
                {' '}
                <a className="aip-get-link" href={meta.keyUrl} target="_blank" rel="noreferrer">Lấy key</a>
              </>
            )}
          </span>
        </div>
      </div>

      {result && <div className={`aip-result ${result.success ? 'is-ok' : 'is-bad'}`}>{result.message}</div>}
    </section>
  );
};

/** Trang Cấu hình AI — chọn nhà cung cấp + bảng key Gemini chung, thêm/xoá/kiểm tra ngay trên trang. */
const AiSettings = () => {
  const [keys, setKeys] = useState<string[]>(() => splitKeys(getGeminiKeysOnly()));
  const [notes, setNotes] = useState<Record<string, string>>(() => loadNotes());
  const [draft, setDraft] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [health, setHealth] = useState<KeyHealthItem[]>([]);
  const [checking, setChecking] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [filter, setFilter] = useState<StatusFilter>('ALL');
  const [search, setSearch] = useState('');

  const fetchHealth = async (list: string[]) => {
    if (list.length === 0) {
      setHealth([]);
      return;
    }
    setChecking(true);
    try {
      const res = await api.post('/news-card/check-keys', { apiKey: list.join('\n') });
      if (res.data?.success && Array.isArray(res.data.results)) setHealth(res.data.results);
    } catch (e) {
      console.error('Lỗi kiểm tra trạng thái key:', e);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    fetchHealth(keys);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persist = (next: string[]) => {
    setKeys(next);
    saveStoredGeminiKeys(next.join('\n'));
    setTestResult(null);
    setHealth([]);
    fetchHealth(next);
  };

  const draftKeys = useMemo(() => splitKeys(draft), [draft]);

  const handleAdd = () => {
    if (draftKeys.length === 0) return;
    if (draftKeys.some((k) => k.length < 20)) {
      message.warning('Key có vẻ chưa đầy đủ. Key Gemini thường bắt đầu bằng "AIza" và dài khoảng 39 ký tự.');
      return;
    }
    const fresh = draftKeys.filter((k) => !keys.includes(k));
    if (fresh.length === 0) {
      message.info('Key này đã có trong danh sách.');
      return;
    }
    const note = draftNote.trim();
    if (note) {
      const next = { ...notes };
      fresh.forEach((k, i) => { next[k] = fresh.length > 1 ? `${note} ${i + 1}` : note; });
      setNotes(next);
      saveNotes(next);
    }
    persist([...keys, ...fresh]);
    setDraft('');
    setDraftNote('');
    message.success(fresh.length > 1 ? `Đã thêm ${fresh.length} key.` : 'Đã thêm key.');
  };

  const updateNote = (key: string, value: string) => {
    const next = { ...notes };
    if (value.trim()) next[key] = value.trim();
    else delete next[key];
    setNotes(next);
    saveNotes(next);
  };

  const handleRemove = (key: string) => {
    const next = { ...notes };
    delete next[key];
    setNotes(next);
    saveNotes(next);
    persist(keys.filter((k) => k !== key));
    message.success('Đã xoá key.');
  };

  const handleTest = async () => {
    setChecking(true);
    setTestResult(null);
    try {
      const res = await api.post('/news-card/headline', {
        title: 'Kiểm tra kết nối hệ thống',
        content: 'Đây là bài kiểm tra phản hồi từ Google Gemini AI.',
        apiKey: keys.join('\n'),
      }, { headers: { 'X-AI-Provider': 'gemini' } });
      if (res.data?.success && res.data?.headline) {
        setTestResult({ success: true, message: `AI trả lời được: "${res.data.headline.slice(0, 70)}"` });
        fetchHealth(keys);
      } else {
        throw new Error(res.data?.error || 'AI không trả về kết quả');
      }
    } catch (e: any) {
      setTestResult({ success: false, message: `Gọi thử thất bại: ${e.response?.data?.error || e.message || 'Lỗi không xác định'}` });
    } finally {
      setChecking(false);
    }
  };

  // check-keys trả về đúng thứ tự danh sách key.
  const rows: Row[] = keys.map((key, idx) => ({ key, idx, health: health[idx] }));
  const groupOf = (r: Row): StatusFilter | null => {
    const st = r.health?.status;
    if (st === 'HEALTHY') return 'OK';
    if (st === 'RATE_LIMITED') return 'LIMIT';
    if (st === 'INVALID' || st === 'ERROR') return 'BAD';
    return null;
  };
  const counts = {
    ALL: rows.length,
    OK: rows.filter((r) => groupOf(r) === 'OK').length,
    LIMIT: rows.filter((r) => groupOf(r) === 'LIMIT').length,
    BAD: rows.filter((r) => groupOf(r) === 'BAD').length,
  };
  const usedToday = health.reduce((acc, k) => acc + (k.callsToday || 0), 0);
  const q = search.trim().toLowerCase();
  const visible = rows.filter((r) => {
    if (filter !== 'ALL' && groupOf(r) !== filter) return false;
    if (!q) return true;
    return (notes[r.key] || `key ${r.idx + 1}`).toLowerCase().includes(q) || r.key.toLowerCase().includes(q);
  });

  const columns: ColumnsType<Row> = [
    {
      title: 'Tên gợi nhớ',
      key: 'note',
      render: (_, r) => (
        <Typography.Text
          className={`aip-note ${notes[r.key] ? '' : 'is-empty'}`}
          editable={{
            text: notes[r.key] || '',
            onChange: (v) => updateNote(r.key, v),
            onStart: () => setTimeout(() => (document.activeElement as HTMLTextAreaElement | null)?.select?.(), 0),
            maxLength: 40,
            triggerType: ['text', 'icon'],
            tooltip: 'Đặt tên',
          }}
        >
          {notes[r.key] || `Key ${r.idx + 1}`}
        </Typography.Text>
      ),
    },
    {
      title: 'API key',
      key: 'key',
      render: (_, r) => <code className="aip-key">{r.health?.masked || maskKey(r.key)}</code>,
    },
    {
      title: 'Trạng thái',
      key: 'status',
      width: 170,
      render: (_, r) => {
        const v = statusView(r.health, checking);
        return (
          <Tooltip title={v.bad || r.health?.status === 'RATE_LIMITED' ? r.health?.message : undefined}>
            <Badge status={v.badge} text={v.text} />
          </Tooltip>
        );
      },
    },
    {
      title: 'Lượt hôm nay',
      key: 'usage',
      width: 200,
      render: (_, r) => {
        const used = r.health?.callsToday || 0;
        const limit = r.health?.dailyLimitEstimate || DAILY_LIMIT;
        const pct = Math.min(100, Math.round((used / limit) * 100));
        return (
          <div className="aip-usage" title="Làm mới lúc 07:00 mỗi ngày">
            <span>{used.toLocaleString('vi-VN')} / {limit.toLocaleString('vi-VN')}</span>
            <i><b style={{ width: `${pct}%` }} /></i>
          </div>
        );
      },
    },
    {
      title: '',
      key: 'act',
      width: 80,
      align: 'right',
      render: (_, r) => (
        <Popconfirm title="Xoá key này?" okText="Xoá" cancelText="Huỷ" okButtonProps={{ danger: true }} onConfirm={() => handleRemove(r.key)}>
          <Button type="text" size="small" danger>Xoá</Button>
        </Popconfirm>
      ),
    },
  ];

  return (
    <div className="aip">
      <ProviderSection />
      <section className="aip-card">
        <div className="aip-head">
          <div>
            <div className="aip-kicker">Gemini API key · dùng cho Gemini và giọng đọc AI</div>
            <div className="aip-title">
              {keys.length} key · {counts.OK} hoạt động · {usedToday.toLocaleString('vi-VN')} lượt hôm nay
            </div>
          </div>
          <div className="aip-head-actions">
            <Button icon={<ReloadOutlined />} loading={checking} disabled={keys.length === 0} onClick={() => fetchHealth(keys)}>
              Kiểm tra lại
            </Button>
            <Button icon={<ThunderboltOutlined />} loading={checking} disabled={keys.length === 0} onClick={handleTest}>
              Gọi thử AI
            </Button>
          </div>
        </div>

        <div className="aip-add">
          <Input
            value={draftNote}
            onChange={(e) => setDraftNote(e.target.value)}
            placeholder="Tên gợi nhớ"
            maxLength={40}
            className="aip-add-note"
          />
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPressEnter={handleAdd}
            placeholder="Dán key AIza… (nhiều key cách nhau dấu phẩy)"
            autoComplete="off"
            spellCheck={false}
            className="aip-add-key"
          />
          <Button type="primary" icon={<PlusOutlined />} onClick={handleAdd} disabled={draftKeys.length === 0}>
            {draftKeys.length > 1 ? `Thêm ${draftKeys.length} key` : 'Thêm key'}
          </Button>
          <a className="aip-get-link" href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer">
            Lấy key miễn phí
          </a>
        </div>

        {testResult && (
          <div className={`aip-result ${testResult.success ? 'is-ok' : 'is-bad'}`}>{testResult.message}</div>
        )}

        <div className="aip-toolbar">
          <AppTabs<StatusFilter>
            size="small"
            value={filter}
            onChange={setFilter}
            items={[
              { value: 'ALL', label: 'Tất cả', count: counts.ALL },
              { value: 'OK', label: 'Hoạt động', count: counts.OK, tone: 'ok' },
              { value: 'LIMIT', label: 'Hết lượt', count: counts.LIMIT, tone: 'live' },
              { value: 'BAD', label: 'Key lỗi', count: counts.BAD, tone: 'error' },
            ]}
          />
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Tìm theo tên hoặc key"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="aip-search"
          />
        </div>

        <Table<Row>
          rowKey="key"
          size="middle"
          className="aip-table"
          columns={columns}
          dataSource={visible}
          pagination={visible.length > 20 ? { pageSize: 20, showSizeChanger: false } : false}
          locale={{ emptyText: keys.length === 0 ? 'Chưa có key nào — dán key ở ô phía trên.' : 'Không có key khớp bộ lọc.' }}
        />
      </section>
    </div>
  );
};

export default AiSettings;
