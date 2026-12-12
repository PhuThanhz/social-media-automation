import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Modal, Button, Input, Select, message, Collapse } from 'antd';
import { CopyOutlined, ClearOutlined, LoadingOutlined, LoginOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../config/axios';
import AppTabs from '../common/AppTabs';
import {
  FacebookCookies,
  INITIAL_FACEBOOK_COOKIES,
  parseAllFacebookCookies,
  buildCookieString,
  countCookies,
} from '@/utils/cookieHelper';

const { TextArea } = Input;

export interface QuickCookieAccount {
  id: number;
  platformAccountId: string;
  pageName?: string;
  platform: string;
  accountType?: string;
  accessToken?: string;
  tokenStatus?: string;
  postingIdentityAccountId?: number;
}

interface QuickUpdateCookieModalProps {
  open: boolean;
  onClose: () => void;
  targetAccountId?: number;
  accounts?: QuickCookieAccount[];
  onSuccess?: () => void;
}

export function extractCookieFields(rawStr: string, defaultCUser: string = '') {
  return parseAllFacebookCookies(rawStr, defaultCUser);
}

const isProfileAccount = (a: QuickCookieAccount) =>
  a.platform === 'FACEBOOK_PROFILE' || a.accountType === 'PERSONAL_PROFILE_COOKIE';

/** c_user (UID nick Via) mà kết nối này đang dùng để đăng. */
const cUserOf = (a: QuickCookieAccount, all: QuickCookieAccount[]): string => {
  if (isProfileAccount(a) && /^\d+$/.test(a.platformAccountId || '')) return a.platformAccountId;
  const via = a.postingIdentityAccountId ? all.find((x) => x.id === a.postingIdentityAccountId) : undefined;
  const viaCUser = via?.accessToken?.match(/c_user=([^;]+)/)?.[1]?.trim();
  if (viaCUser) return viaCUser;
  const own = a.accessToken?.match(/c_user=([^;]+)/)?.[1]?.trim() || '';
  return own && own !== a.platformAccountId ? own : '';
};

/** 1 nick Via = 1 cookie; mọi Page/Nhóm đăng bằng nick đó dùng chung cookie này. */
interface ViaEntry {
  key: string;
  cUser: string;
  name: string;
  /** Kết nối đại diện để lưu (ưu tiên kết nối nick cá nhân); backend tự áp cho mọi kết nối cùng c_user. */
  representativeId: number;
  memberIds: number[];
  pageCount: number;
  expired: boolean;
}

export const QuickUpdateCookieModal: React.FC<QuickUpdateCookieModalProps> = ({
  open,
  onClose,
  targetAccountId,
  accounts: externalAccounts,
  onSuccess,
}) => {
  const queryClient = useQueryClient();
  const [selectedAccountId, setSelectedAccountId] = useState<number | undefined>(targetAccountId);
  const [inputMode, setInputMode] = useState<'COLUMNS' | 'RAW'>('RAW');
  const [rawCookieInput, setRawCookieInput] = useState<string>('');
  const [cookies, setCookies] = useState<FacebookCookies>({ ...INITIAL_FACEBOOK_COOKIES, extraPairs: {} });

  // Lấy danh sách kết nối nếu không truyền sẵn
  const { data: fetchedAccounts = [] } = useQuery<QuickCookieAccount[]>({
    queryKey: ['socialAccounts'],
    queryFn: async () => (await api.get('/connections')).data,
    enabled: open && !externalAccounts,
  });

  const allAccounts = externalAccounts || fetchedAccounts;
  const cookieAccounts = useMemo(
    () => allAccounts.filter((a) => a.platform !== 'FACEBOOK_GROUP' && a.accountType !== 'PAGE_TOKEN'),
    [allAccounts]
  );

  // Gom các kết nối theo nick Via (c_user)
  const viaEntries = useMemo<ViaEntry[]>(() => {
    const map = new Map<string, QuickCookieAccount[]>();
    cookieAccounts.forEach((a) => {
      const key = cUserOf(a, allAccounts) || `id:${a.id}`;
      map.set(key, [...(map.get(key) || []), a]);
    });
    const entries = Array.from(map.entries()).map(([key, members]) => {
      const profile = members.find(isProfileAccount);
      const cUser = key.startsWith('id:') ? '' : key;
      const viaAcc = profile || allAccounts.find((x) => isProfileAccount(x) && x.platformAccountId === cUser);
      const name = (viaAcc?.pageName || '').replace(/^👤\s*Nick Cá Nhân\s*\((.*)\)$/, '$1')
        || (members.length === 1 ? members[0].pageName || members[0].platformAccountId : `Nick ${cUser}`);
      return {
        key,
        cUser,
        name,
        representativeId: (profile || members[0]).id,
        memberIds: members.map((m) => m.id),
        pageCount: members.filter((m) => !isProfileAccount(m)).length,
        expired: members.some((m) => m.tokenStatus === 'EXPIRED'),
      };
    });
    return entries.sort((a, b) => Number(b.expired) - Number(a.expired) || b.pageCount - a.pageCount || a.name.localeCompare(b.name, 'vi'));
  }, [cookieAccounts, allAccounts]);

  const expiredVias = useMemo(() => viaEntries.filter((v) => v.expired), [viaEntries]);
  const currentVia = useMemo(
    () => viaEntries.find((v) => v.memberIds.includes(selectedAccountId as number)),
    [viaEntries, selectedAccountId]
  );
  const currentAccount = useMemo(
    () => cookieAccounts.find((a) => a.id === selectedAccountId),
    [cookieAccounts, selectedAccountId]
  );
  const existingCUser = currentVia?.cUser || '';

  // Nạp cookie hiện có; Via hết hạn thì để trống cho người dùng dán ngay
  useEffect(() => {
    if (!open) return;
    if (!currentAccount) {
      setCookies({ ...INITIAL_FACEBOOK_COOKIES, extraPairs: {} });
      setRawCookieInput('');
      return;
    }
    if (currentVia?.expired) {
      setCookies({ ...INITIAL_FACEBOOK_COOKIES, extraPairs: {} });
      setRawCookieInput('');
      setInputMode('RAW');
    } else if (currentAccount.accessToken) {
      const parsed = parseAllFacebookCookies(currentAccount.accessToken, existingCUser);
      setCookies(parsed.cookies);
      setRawCookieInput(currentAccount.accessToken);
    } else {
      setCookies({ ...INITIAL_FACEBOOK_COOKIES, extraPairs: {} });
      setRawCookieInput('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currentAccount?.id, currentVia?.expired]);

  // Mở modal: mở từ 1 Page thì chọn Via của Page đó; không thì chọn Via hết hạn đầu tiên
  useEffect(() => {
    if (!open || viaEntries.length === 0) return;
    const fromTarget = targetAccountId ? viaEntries.find((v) => v.memberIds.includes(targetAccountId)) : undefined;
    const pick = fromTarget || expiredVias[0] || viaEntries[0];
    setSelectedAccountId(pick.representativeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, targetAccountId, viaEntries.length]);

  const updateCookieField = (field: keyof FacebookCookies, val: string) => {
    setCookies((prev) => ({ ...prev, [field]: val.trim() }));
  };

  // Tính chuỗi đầy đủ và tính hợp lệ theo thời gian thực
  const parsedData = useMemo(() => {
    if (inputMode === 'RAW') {
      if (!rawCookieInput.trim()) {
        return { cookies: { ...INITIAL_FACEBOOK_COOKIES, extraPairs: {} }, isValid: false, fullCookie: '', count: 0, hasSecuritySuite: false };
      }
      return parseAllFacebookCookies(rawCookieInput, existingCUser);
    }
    return {
      cookies,
      isValid: Boolean(cookies.cUser && cookies.xs),
      fullCookie: buildCookieString(cookies),
      count: countCookies(cookies),
      hasSecuritySuite: Boolean(cookies.cUser && cookies.xs && (cookies.datr || cookies.sb)),
    };
  }, [inputMode, rawCookieInput, cookies, existingCUser]);

  const targetCUser = parsedData.cookies.cUser || existingCUser;
  const cUserMismatch = Boolean(existingCUser && parsedData.cookies.cUser && parsedData.cookies.cUser !== existingCUser);
  const linkedCount = useMemo(() => {
    if (!targetCUser) return currentVia?.memberIds.length || 1;
    return allAccounts.filter((a) => (cUserOf(a, allAccounts) || parseAllFacebookCookies(a.accessToken || '').cookies.cUser) === targetCUser).length || 1;
  }, [allAccounts, targetCUser, currentVia]);
  const linkedGroupCount = useMemo(() => {
    if (!currentVia?.cUser) return 0;
    return allAccounts.filter((a) => a.platform === 'FACEBOOK_GROUP'
      && (cUserOf(a, allAccounts) || parseAllFacebookCookies(a.accessToken || '').cookies.cUser) === currentVia.cUser).length;
  }, [allAccounts, currentVia]);

  const updateMutation = useMutation({
    mutationFn: async ({ id, accessToken }: { id: number; accessToken: string }) => {
      const res = await api.put(`/connections/${id}`, { accessToken, tokenStatus: 'OK' });
      return res.data;
    },
    onSuccess: () => {
      message.success(`Đã cập nhật cookie Via ${currentVia?.name || targetCUser} cho ${linkedCount} Page/Nhóm`);
      ['socialAccounts', 'connections', 'postQueue', 'postQueuePlaywright', 'managedFacebookPages', 'facebookPageAccess']
        .forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
      onSuccess?.();
      onClose();
    },
    onError: (err: any) => {
      message.error(err.response?.data?.message || 'Có lỗi xảy ra khi cập nhật cookie');
    },
  });

  // Đăng nhập lại nick trong cửa sổ Chrome do worker mở — không cần F12 lấy cookie
  const [relogin, setRelogin] = useState<{ id?: string; status: string; message?: string } | null>(null);
  const reloginPollRef = useRef<number | null>(null);
  const stopRelogin = () => {
    if (reloginPollRef.current) window.clearInterval(reloginPollRef.current);
    reloginPollRef.current = null;
  };
  useEffect(() => () => stopRelogin(), []);
  useEffect(() => {
    if (open) return;
    stopRelogin();
    setRelogin((cur) => {
      if (cur?.id && cur.status === 'WAITING') api.post(`/connections/fb-login/${cur.id}/cancel`).catch(() => {});
      return null;
    });
  }, [open]);

  const startRelogin = async () => {
    if (!selectedAccountId) return;
    stopRelogin();
    setRelogin({ status: 'STARTING', message: 'Đang mở cửa sổ Chrome…' });
    try {
      const res = await api.post('/connections/fb-login/start', { accountId: selectedAccountId });
      const id = res.data?.sessionId as string;
      setRelogin({ id, status: 'WAITING', message: 'Đang mở cửa sổ Chrome…' });
      reloginPollRef.current = window.setInterval(async () => {
        try {
          const st = (await api.get(`/connections/fb-login/${id}`)).data;
          setRelogin({ id, status: st.status, message: st.message });
          if (st.status === 'WAITING') return;
          stopRelogin();
          if (st.status === 'SUCCESS') {
            message.success(`Đã lấy cookie mới cho Via ${currentVia?.name || ''}, áp cho ${st.updatedCount || 0} kết nối.`);
            ['socialAccounts', 'connections', 'postQueue', 'postQueuePlaywright', 'managedFacebookPages', 'facebookPageAccess']
              .forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
            onSuccess?.();
            onClose();
          }
        } catch { /* thử lại lượt sau */ }
      }, 2000);
    } catch (err: any) {
      setRelogin({ status: 'FAILED', message: err?.response?.data?.message || 'Không mở được cửa sổ đăng nhập' });
    }
  };
  const cancelRelogin = () => {
    stopRelogin();
    if (relogin?.id) api.post(`/connections/fb-login/${relogin.id}/cancel`).catch(() => {});
    setRelogin(null);
  };
  const reloginBusy = relogin?.status === 'STARTING' || relogin?.status === 'WAITING';

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        message.warning('Clipboard đang trống');
        return;
      }
      const parsed = parseAllFacebookCookies(text, existingCUser);
      setCookies(parsed.cookies);
      setRawCookieInput(text);
      if (!parsed.isValid) message.info(`Đã dán ${parsed.count} cookie, nhưng còn thiếu c_user hoặc xs`);
    } catch {
      message.error('Không đọc được clipboard, hãy bấm vào ô và nhấn Ctrl+V');
    }
  };

  const handleClearAll = () => {
    setCookies({ ...INITIAL_FACEBOOK_COOKIES, extraPairs: {} });
    setRawCookieInput('');
  };

  const handleSave = () => {
    if (!selectedAccountId) {
      message.error('Hãy chọn Via cần cập nhật');
      return;
    }
    if (!parsedData.isValid) {
      message.error('Cần có ít nhất c_user và xs');
      return;
    }
    updateMutation.mutate({ id: selectedAccountId, accessToken: parsedData.fullCookie });
  };

  const field = (key: keyof FacebookCookies, label: string, secret = false, hint?: string) => {
    const Comp = secret ? Input.Password : Input;
    return (
      <label className="qcm2-field" title={hint}>
        <span>{label}</span>
        <Comp value={cookies[key] as string} onChange={(e) => updateCookieField(key, e.target.value)} className="font-mono" size="small" />
      </label>
    );
  };

  const c = parsedData.cookies;
  const checks: { label: string; ok: boolean }[] = [
    { label: 'xs', ok: !!c.xs },
    { label: 'datr', ok: !!c.datr },
    { label: 'sb', ok: !!c.sb },
    { label: 'fr', ok: !!c.fr },
    { label: 'wd', ok: !!c.wd },
  ];
  const statusText = parsedData.count === 0
    ? { cls: '', text: 'Chưa có cookie' }
    : !parsedData.isValid
      ? { cls: 'is-error', text: 'Thiếu c_user hoặc xs' }
      : parsedData.hasSecuritySuite
        ? { cls: 'is-ok', text: 'Đủ chống checkpoint' }
        : { cls: 'is-warn', text: 'Nên có thêm datr, sb' };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={560}
      centered
      className="quick-cookie-modal qcm2"
      destroyOnHidden
      title={
        <div className="qcm2-title">
          <div>Cập nhật cookie Via</div>
          {expiredVias.length > 0 && <span className="qcm2-title-sub">{expiredVias.length} Via đang hết hạn</span>}
        </div>
      }
    >
      <div className="qcm2-body">
        {/* Chọn Via: mỗi nick 1 dòng, kèm số Page dùng chung cookie */}
        <div>
          <div className="qcm2-label">Via (nick Facebook)</div>
          <Select
            value={currentVia?.representativeId}
            onChange={setSelectedAccountId}
            className="qcm2-select"
            placeholder="Chọn Via"
            showSearch
            optionFilterProp="label"
            options={viaEntries.map((v) => ({
              value: v.representativeId,
              label: v.name,
              entry: v,
            }))}
            optionRender={(opt) => {
              const v = (opt.data as any).entry as ViaEntry;
              return (
                <div className="qcm2-opt">
                  <span className="qcm2-opt-name">{v.name}</span>
                  <span className="qcm2-opt-meta">{v.pageCount > 0 ? `${v.pageCount} page` : 'nick'}</span>
                  <span className={`qcm2-opt-status${v.expired ? ' is-expired' : ''}`}>{v.expired ? 'Hết hạn' : 'OK'}</span>
                </div>
              );
            }}
            labelRender={() => (currentVia ? (
              <span className="qcm2-opt">
                <span className="qcm2-opt-name">{currentVia.name}</span>
                <span className={`qcm2-opt-status${currentVia.expired ? ' is-expired' : ''}`}>{currentVia.expired ? 'Hết hạn' : 'OK'}</span>
              </span>
            ) : null)}
          />
          {currentVia && (
            <div className={`qcm2-note${currentVia.expired ? ' is-error' : ''}`}>
              {currentVia.expired
                ? `Cookie hết hạn — ${currentVia.pageCount || 1} page dùng Via này sẽ đăng lỗi cho tới khi cập nhật.`
                : `Áp cho ${currentVia.pageCount} page${linkedGroupCount ? ` · ${linkedGroupCount} nhóm` : ''}${currentVia.cUser ? ` · UID ${currentVia.cUser}` : ''}`}
            </div>
          )}
        </div>

        <div className={`qcm2-relogin${relogin && !reloginBusy ? ' is-warn' : ''}`}>
          <div className="qcm2-relogin-text">
            {relogin ? (
              <>{reloginBusy && <LoadingOutlined />} {relogin.message}</>
            ) : (
              <>Không có sẵn cookie? Đăng nhập lại nick này trong Chrome, hệ thống tự lấy cookie.</>
            )}
          </div>
          {reloginBusy ? (
            <Button size="small" onClick={cancelRelogin}>Huỷ</Button>
          ) : (
            <Button size="small" type={currentVia?.expired ? 'primary' : 'default'} icon={<LoginOutlined />} onClick={startRelogin} disabled={!currentVia}>
              {relogin ? 'Thử lại' : 'Đăng nhập bằng Chrome'}
            </Button>
          )}
        </div>

        <div className="qcm2-or"><span>hoặc dán cookie</span></div>

        <div className="qcm2-mode-row">
          <AppTabs<'COLUMNS' | 'RAW'>
            size="small"
            ariaLabel="Cách nhập cookie"
            value={inputMode}
            onChange={(newMode) => {
              if (newMode === 'RAW' && inputMode === 'COLUMNS') setRawCookieInput(buildCookieString(cookies));
              else if (newMode === 'COLUMNS' && inputMode === 'RAW') setCookies(parseAllFacebookCookies(rawCookieInput, existingCUser).cookies);
              setInputMode(newMode);
            }}
            items={[
              { value: 'RAW', label: 'Dán chuỗi' },
              { value: 'COLUMNS', label: 'Từng cột' },
            ]}
          />
          <div className="qcm2-mode-actions">
            <Button size="small" type="text" icon={<CopyOutlined />} onClick={handlePasteClipboard}>Dán từ clipboard</Button>
            {(rawCookieInput || parsedData.count > 0) && (
              <Button size="small" type="text" icon={<ClearOutlined />} onClick={handleClearAll}>Xóa</Button>
            )}
          </div>
        </div>

        {inputMode === 'RAW' ? (
          <TextArea
            rows={4}
            value={rawCookieInput}
            onChange={(e) => setRawCookieInput(e.target.value)}
            placeholder="c_user=…; xs=…; datr=…; sb=… (chuỗi cookie từ extension hoặc tool khác)"
            className="qcm2-textarea font-mono"
          />
        ) : (
          <div className="qcm2-cols">
            {field('cUser', 'c_user', false, 'UID Facebook')}
            {field('xs', 'xs', true, 'Mã phiên đăng nhập')}
            {field('datr', 'datr', false, 'Nhận diện thiết bị quen, giảm checkpoint')}
            {field('sb', 'sb', false, 'Ràng buộc phiên với trình duyệt')}
            {field('fr', 'fr', true)}
            {field('wd', 'wd', false, 'Kích thước màn hình')}
            <Collapse
              ghost
              size="small"
              className="qcm2-more"
              items={[{
                key: 'extra',
                label: 'Thêm locale, vpd, dpr… (không bắt buộc)',
                children: (
                  <div className="qcm2-cols">
                    {field('locale', 'locale')}
                    {field('vpd', 'vpd')}
                    {field('dpr', 'dpr')}
                    {field('presence', 'presence')}
                    {field('pas', 'pas')}
                    {field('wl_cbv', 'wl_cbv')}
                  </div>
                ),
              }]}
            />
          </div>
        )}

        {/* Nhận diện: 1 dòng chữ */}
        <div className="qcm2-detect">
          <span className={`qcm2-detect-status ${statusText.cls}`}>{statusText.text}</span>
          {parsedData.count > 0 && (
            <>
              <span className="qcm2-detect-sep">·</span>
              <span>{parsedData.count} cookie</span>
              {c.cUser && <><span className="qcm2-detect-sep">·</span><span className="font-mono">c_user {c.cUser}</span></>}
              <span className="qcm2-detect-sep">·</span>
              {checks.map((k) => (
                <span key={k.label} className={`qcm2-chk${k.ok ? ' is-ok' : ''}`}>{k.label}</span>
              ))}
            </>
          )}
        </div>
        {cUserMismatch && (
          <div className="qcm2-note is-warn">
            Cookie này là của UID {parsedData.cookies.cUser}, khác Via đang chọn ({existingCUser}). Kiểm tra lại trước khi lưu.
          </div>
        )}

        <div className="qcm2-footer">
          <Button onClick={onClose}>Đóng</Button>
          <Button type="primary" onClick={handleSave} loading={updateMutation.isPending} disabled={!parsedData.isValid}>
            Lưu cookie
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default QuickUpdateCookieModal;
