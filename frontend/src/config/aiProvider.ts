/**
 * Nhà cung cấp AI đang chọn (trang Cấu hình AI). Lưu ở trình duyệt; axios gắn header X-AI-* vào mọi request
 * tới backend để mọi tính năng AI (dịch tiêu đề, tóm tắt, Studio, chấm điểm...) gọi qua nhà cung cấp này.
 * Gemini là mặc định — key Gemini vẫn lưu riêng như cũ (getStoredGeminiKeys).
 */
export type AiProviderId = 'gemini' | 'openai' | 'anthropic' | 'compatible';

export interface AiProviderSettings {
  provider: AiProviderId;
  /** Model theo từng nhà cung cấp; rỗng = mặc định. */
  models: Partial<Record<AiProviderId, string>>;
  /** Key theo từng nhà cung cấp khác Gemini (nhiều key cách nhau dấu phẩy / xuống dòng). */
  keys: Partial<Record<Exclude<AiProviderId, 'gemini'>, string>>;
  /** Base URL: bắt buộc với API tương thích, tuỳ chọn với OpenAI (proxy). */
  baseUrls: Partial<Record<Exclude<AiProviderId, 'gemini'>, string>>;
}

export interface AiProviderMeta {
  id: AiProviderId;
  label: string;
  defaultModel: string;
  models: string[];
  keyPlaceholder: string;
  keyUrl?: string;
  baseUrlPlaceholder?: string;
  note: string;
}

export const AI_PROVIDERS: AiProviderMeta[] = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    defaultModel: '',
    models: ['gemini-3.5-flash', 'gemini-flash-latest', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'],
    keyPlaceholder: 'AIza…',
    keyUrl: 'https://aistudio.google.com/app/apikey',
    note: 'Mặc định. Tự đổi model dự phòng khi hết lượt. Key Gemini còn dùng cho giọng đọc AI.',
  },
  {
    id: 'openai',
    label: 'OpenAI (GPT / Codex)',
    defaultModel: 'gpt-5-mini',
    models: ['gpt-5-mini', 'gpt-5', 'gpt-5.1', 'gpt-4.1-mini', 'gpt-4o-mini'],
    keyPlaceholder: 'sk-…',
    keyUrl: 'https://platform.openai.com/api-keys',
    baseUrlPlaceholder: 'https://api.openai.com/v1 (để trống nếu dùng trực tiếp)',
    note: 'Dùng API key từ platform.openai.com (tài khoản ChatGPT/Codex không dùng thay key được).',
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    defaultModel: 'claude-sonnet-5-5',
    models: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'],
    keyPlaceholder: 'sk-ant-…',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    note: 'Dùng API key từ console.anthropic.com.',
  },
  {
    id: 'compatible',
    label: 'API tương thích OpenAI',
    defaultModel: '',
    models: ['deepseek-chat', 'openai/gpt-5-mini', 'llama-3.3-70b-versatile', 'qwen2.5:14b'],
    keyPlaceholder: 'Key của dịch vụ (Ollama nội bộ thì để trống)',
    baseUrlPlaceholder: 'VD https://openrouter.ai/api/v1, https://api.deepseek.com/v1, http://localhost:11434/v1',
    note: 'OpenRouter, DeepSeek, Groq, Ollama, LM Studio… bất kỳ dịch vụ nào có /chat/completions.',
  },
];

export const providerMeta = (id: AiProviderId): AiProviderMeta => AI_PROVIDERS.find((p) => p.id === id) || AI_PROVIDERS[0];

const STORAGE_KEY = 'toolzutter_ai_provider';
export const AI_PROVIDER_EVENT = 'ai-provider-changed';

const DEFAULTS: AiProviderSettings = { provider: 'gemini', models: {}, keys: {}, baseUrls: {} };

export const loadAiProvider = (): AiProviderSettings => {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (raw && typeof raw === 'object' && AI_PROVIDERS.some((p) => p.id === raw.provider)) {
      return { ...DEFAULTS, ...raw, models: raw.models || {}, keys: raw.keys || {}, baseUrls: raw.baseUrls || {} };
    }
  } catch {
    /* bỏ qua dữ liệu hỏng */
  }
  return DEFAULTS;
};

export const saveAiProvider = (s: AiProviderSettings) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  window.dispatchEvent(new CustomEvent(AI_PROVIDER_EVENT, { detail: s.provider }));
};

/** Cấu hình hiệu lực của nhà cung cấp đang chọn. */
export const activeAiConfig = (s: AiProviderSettings = loadAiProvider()) => {
  const p = s.provider;
  return {
    provider: p,
    model: (s.models[p] || '').trim(),
    key: p === 'gemini' ? '' : (s.keys[p] || '').trim(),
    baseUrl: p === 'gemini' ? '' : (s.baseUrls[p] || '').trim(),
  };
};

/** Key của nhà cung cấp khác Gemini đang chọn ('' khi đang dùng Gemini). */
export const activeExternalKey = (): string => {
  const c = activeAiConfig();
  if (c.provider === 'gemini') return '';
  // API tương thích nội bộ (Ollama) có thể không cần key — trả giá trị giả để các nút "cần key" không chặn
  return c.key || (c.provider === 'compatible' && c.baseUrl ? 'local' : '');
};

/** Header gửi kèm request tới backend. Header chỉ chứa ký tự ASCII nên key nhiều dòng được nối bằng dấu phẩy. */
export const aiHeaders = (): Record<string, string> => {
  const c = activeAiConfig();
  const h: Record<string, string> = { 'X-AI-Provider': c.provider };
  if (c.model) h['X-AI-Model'] = c.model;
  if (c.provider !== 'gemini') {
    if (c.key) h['X-AI-Key'] = c.key.split(/[\n\r,;\s]+/).filter(Boolean).join(',');
    if (c.baseUrl) h['X-AI-Base-Url'] = c.baseUrl;
  }
  return h;
};
