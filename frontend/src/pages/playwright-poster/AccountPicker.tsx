import { useMemo, useState, type ReactNode } from 'react';
import { Button, Checkbox, Input, Modal, Segmented } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import api from '../../config/axios';
import type { SocialAccount } from './types';

export type AccountQuota = { current: number; target: number };

interface AccountPickerProps {
  value?: string[];
  onChange?: (vals: string[]) => void;
  /** Gọi thêm sau onChange (Form.Item giữ onChange cho chính nó) */
  onSelectionChange?: (vals: string[]) => void;
  pages: SocialAccount[];
  personals: SocialAccount[];
  accountTargetValue: (account: SocialAccount) => string;
  viaNameOf: (account: SocialAccount) => string | undefined;
  /** Giữ cho tương thích chỗ gọi; danh sách Via giờ gom theo page id, không theo tên. */
  coAdminViasByPageName?: Map<string, string[]>;
  quotaByValue?: Map<string, AccountQuota>;
}

type Health = 'ok' | 'expired' | 'paused' | 'unverified' | 'noaccess';
/** Bằng chứng Via thật sự quản lý Trang (backend /connections/page-access-proof). */
type Proof = 'SCAN' | 'POSTED' | 'UNVERIFIED' | 'NO_ACCESS';
/** 1 kết nối = 1 Via đăng 1 Trang. */
type Conn = { value: string; via: string; health: Health };
/** 1 dòng trong danh sách: 1 Trang (mọi Via của nó) hoặc 1 nick cá nhân. */
type Item = { key: string; name: string; sortKey: string; letter: string; conns: Conn[]; personal: boolean };

const NO_VIA = 'Chưa rõ Via';
const ALL = '__all__';
const PERSONAL = '__personal__';
const cleanNickName = (s: string) => s.replace(/^👤\s*Nick Cá Nhân\s*\((.*)\)$/, '$1');

/** Khoá sắp xếp A→Z kiểu bảng chữ cái thường: bỏ dấu, Đ = D (Hồ đứng trước Hoàng). */
const baseKey = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();

const healthOf = (acc: SocialAccount, proof?: Proof): Health => {
  if (proof === 'NO_ACCESS') return 'noaccess';
  if (acc.tokenStatus === 'EXPIRED') return 'expired';
  if ((acc as SocialAccount & { paused?: boolean }).paused === true) return 'paused';
  if (proof === 'UNVERIFIED') return 'unverified';
  return 'ok';
};
const HEALTH_LABEL: Record<Health, string> = {
  ok: '',
  expired: 'hết cookie',
  paused: 'tạm dừng',
  unverified: 'chưa xác minh quyền',
  noaccess: 'không có quyền',
};
const RANK: Record<Health, number> = { ok: 0, paused: 1, expired: 2, unverified: 3, noaccess: 4 };

// Ô chọn nơi đăng: MỘT danh sách Trang xếp A→Z (có chữ cái đầu nhóm), mỗi dòng 1 Trang. Via của Trang
// hiện ngay trên dòng — bấm tên Via để đăng bằng đúng Via đó, tick ô thì hệ thống chọn Via đăng được.
// Lọc theo Via ở thanh trên thay cho chế độ "Theo Via" riêng.
export default function AccountPicker({
  value,
  onChange,
  onSelectionChange,
  pages,
  personals,
  accountTargetValue,
  viaNameOf,
  quotaByValue,
}: AccountPickerProps) {
  const selected = useMemo(() => (Array.isArray(value) ? value : value ? [value as unknown as string] : []), [value]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const [open, setOpen] = useState(selected.length === 0);
  const [viaFilter, setViaFilter] = useState<string>(ALL);
  const [search, setSearch] = useState('');
  const [big, setBig] = useState(false);
  const { data: proofById } = useQuery<Record<string, Proof>>({
    queryKey: ['connections', 'page-access-proof'],
    queryFn: async () => (await api.get('/connections/page-access-proof')).data || {},
    staleTime: 60_000,
  });

  const items = useMemo<Item[]>(() => {
    const byPage = new Map<string, { name: string; conns: Conn[] }>();
    pages.forEach((acc) => {
      const name = acc.pageName || acc.platformAccountId;
      const key = acc.platformAccountId || baseKey(name);
      const entry = byPage.get(key) || { name, conns: [] };
      entry.conns.push({ value: accountTargetValue(acc), via: viaNameOf(acc) || NO_VIA, health: healthOf(acc, proofById?.[String(acc.id)]) });
      byPage.set(key, entry);
    });
    const list: Item[] = Array.from(byPage.entries()).map(([key, e]) => {
      const sortKey = baseKey(e.name);
      // Via đã gỡ quyền thì không hiện; Via chưa xác minh chỉ hiện khi Trang không còn Via nào khác.
      const usable = e.conns.filter((c) => c.health !== 'noaccess');
      const proven = usable.filter((c) => c.health !== 'unverified');
      const conns = (proven.length > 0 ? proven : usable.length > 0 ? usable : e.conns)
        .sort((a, b) => RANK[a.health] - RANK[b.health] || baseKey(a.via).localeCompare(baseKey(b.via)));
      return { key, name: e.name, sortKey, letter: (sortKey[0] || '#').toUpperCase(), conns, personal: false };
    });
    list.sort((a, b) => a.sortKey.localeCompare(b.sortKey, 'en') || a.name.localeCompare(b.name, 'vi'));
    const nicks: Item[] = personals
      .map((acc) => {
        const name = cleanNickName(acc.pageName || acc.platformAccountId);
        return { key: `p:${acc.id}`, name, sortKey: baseKey(name), letter: '', personal: true, conns: [{ value: accountTargetValue(acc), via: '', health: healthOf(acc) }] };
      })
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey, 'en'));
    return [...list, ...nicks];
  }, [pages, personals, accountTargetValue, viaNameOf, proofById]);

  const viaOptions = useMemo(() => {
    const count = new Map<string, number>();
    items.forEach((it) => { if (!it.personal) it.conns.forEach((c) => count.set(c.via, (count.get(c.via) || 0) + 1)); });
    const vias = Array.from(count.entries()).sort((a, b) => b[1] - a[1]).map(([via, n]) => ({ label: `${via} ${n}`, value: via }));
    const nickCount = items.filter((it) => it.personal).length;
    return [
      { label: 'Tất cả', value: ALL },
      ...vias,
      ...(nickCount > 0 ? [{ label: `Nick cá nhân ${nickCount}`, value: PERSONAL }] : []),
    ];
  }, [items]);

  const q = baseKey(search);
  const visible = useMemo(() => items
    .filter((it) => (viaFilter === ALL ? true : viaFilter === PERSONAL ? it.personal : !it.personal && it.conns.some((c) => c.via === viaFilter)))
    .filter((it) => !q || it.sortKey.includes(q) || it.conns.some((c) => baseKey(c.via).includes(q))),
  [items, viaFilter, q]);

  /** Kết nối sẽ dùng khi tick cả dòng: Via đang lọc, nếu không thì Via đăng được đầu tiên. */
  const defaultConn = (it: Item) => (viaFilter !== ALL && viaFilter !== PERSONAL && it.conns.find((c) => c.via === viaFilter)) || it.conns[0];
  const chosenOf = (it: Item) => it.conns.filter((c) => selectedSet.has(c.value));

  const emit = (next: string[]) => {
    onChange?.(next);
    onSelectionChange?.(next);
  };
  const setItem = (it: Item, on: boolean) => {
    const mine = new Set(it.conns.map((c) => c.value));
    const rest = selected.filter((v) => !mine.has(v));
    emit(on ? [...rest, defaultConn(it).value] : rest);
  };
  const pickVia = (it: Item, c: Conn) => {
    if (selectedSet.has(c.value)) { emit(selected.filter((v) => v !== c.value)); return; }
    emit([...selected, c.value]);
  };
  const visibleChosen = visible.filter((it) => chosenOf(it).length > 0).length;
  const setAllVisible = (on: boolean) => {
    const mine = new Set(visible.flatMap((it) => it.conns.map((c) => c.value)));
    const rest = selected.filter((v) => !mine.has(v));
    emit(on ? [...rest, ...visible.filter((it) => it.conns[0].health !== 'expired').map((it) => defaultConn(it).value)] : rest);
  };

  const pageCount = items.filter((it) => !it.personal && chosenOf(it).length > 0).length;
  const nickCount = items.filter((it) => it.personal && chosenOf(it).length > 0).length;

  const quotaTag = (val: string) => {
    const quota = quotaByValue?.get(val);
    if (!quota) return null;
    return (
      <span className={`ap-quota${quota.current >= quota.target ? ' is-ok' : ''}`} title={`Hôm nay ${quota.current}/${quota.target} bài (đã đăng + đang chờ)`}>
        {quota.current}/{quota.target}
      </span>
    );
  };

  const renderItem = (it: Item) => {
    const chosen = chosenOf(it);
    const dead = it.conns.every((c) => c.health !== 'ok');
    return (
      <div key={it.key} className={`ap-item${dead ? ' is-dim' : ''}${chosen.length ? ' is-on' : ''}`}>
        <Checkbox checked={chosen.length > 0} onChange={(e) => setItem(it, e.target.checked)} />
        {/* Tên Trang 1 dòng riêng (luôn đủ chữ), Via xếp dòng nhỏ bên dưới — không tranh chỗ nhau */}
        <div className="ap-item-main">
          <span className="ap-name" title={it.name} onClick={() => setItem(it, chosen.length === 0)}>{it.name}</span>
          {!it.personal && (
            <span className="ap-item-vias">
              {it.conns.map((c) => {
                const on = selectedSet.has(c.value);
                const note = HEALTH_LABEL[c.health];
                return (
                  <Button
                    key={c.value}
                    size="small"
                    type="text"
                    className={`ap-via-pick is-${c.health}${on ? ' is-on' : ''}`}
                    title={`${on ? 'Đang đăng bằng' : 'Đăng bằng'} Via ${c.via}${note ? ` (${note})` : ''}`}
                    onClick={() => pickVia(it, c)}
                  >
                    {c.via}{note && <em>{note}</em>}
                  </Button>
                );
              })}
            </span>
          )}
          {it.personal && HEALTH_LABEL[it.conns[0].health] && <span className="ap-item-note">{HEALTH_LABEL[it.conns[0].health]}</span>}
        </div>
        {quotaTag((chosen[0] || it.conns[0]).value)}
      </div>
    );
  };

  const rows: ReactNode[] = [];
  let lastLetter = '';
  visible.forEach((it) => {
    const head = it.personal ? 'Nick cá nhân' : it.letter;
    if (head !== lastLetter) {
      rows.push(<div key={`h:${head}`} className={`ap-letter${it.personal ? ' is-wide' : ''}`}>{head}</div>);
      lastLetter = head;
    }
    rows.push(renderItem(it));
  });

  const summaryText = selected.length === 0 ? (
    <span className="ap-muted">Chưa chọn nơi đăng</span>
  ) : (
    <span>
      {pageCount > 0 && <>Trang <b>{pageCount}</b></>}
      {pageCount > 0 && nickCount > 0 && <span className="ap-sep">·</span>}
      {nickCount > 0 && <>Nick cá nhân <b>{nickCount}</b></>}
    </span>
  );

  // Cùng 1 bảng chọn cho ô thu gọn và cho hộp lớn (big = 2 cột, cao gần hết màn hình)
  const panel = (big: boolean) => (
    <div className={`ap-panel${big ? ' is-big' : ''}`}>
      <div className="ap-bar">
        <Input
          size={big ? 'middle' : 'small'}
          allowClear
          autoFocus={big}
          prefix={<SearchOutlined />}
          placeholder="Tìm Trang hoặc Via"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="ap-search"
        />
        <Segmented size={big ? 'middle' : 'small'} className="ap-filter" value={viaFilter} onChange={(v) => setViaFilter(String(v))} options={viaOptions} />
      </div>

      <label className="ap-all">
        <Checkbox
          checked={visible.length > 0 && visibleChosen === visible.length}
          indeterminate={visibleChosen > 0 && visibleChosen < visible.length}
          onChange={(e) => setAllVisible(e.target.checked)}
        />
        <span>Chọn tất cả đang hiện</span>
        <span className="ap-muted">{visibleChosen}/{visible.length}</span>
      </label>

      <div className="ap-list">
        {visible.length === 0 ? <div className="ap-empty">Không có Trang khớp</div> : rows}
      </div>
      <div className="ap-foot">Tick ô: hệ thống chọn Via đăng được và tự đổi sang Via đã xác minh đang rảnh. Bấm tên Via: đăng đúng bằng Via đó.</div>
    </div>
  );

  return (
    <div className={`ap${open ? ' is-open' : ''}`}>
      <div className="ap-summary">
        <div className="ap-summary-text">{summaryText}</div>
        <div className="ap-summary-actions">
          {selected.length > 0 && <Button size="small" type="link" className="ap-clear" onClick={() => emit([])}>Bỏ chọn hết</Button>}
          <Button size="small" type="link" onClick={() => setBig(true)} title="Mở hộp lớn để chọn">Mở rộng</Button>
          <Button size="small" type="link" onClick={() => setOpen((v) => !v)}>
            {open ? 'Thu gọn' : selected.length ? 'Sửa' : 'Chọn'}
          </Button>
        </div>
      </div>

      {open && !big && panel(false)}

      <Modal
        open={big}
        onCancel={() => setBig(false)}
        title="Chọn nơi đăng"
        width={1040}
        centered
        destroyOnHidden
        rootClassName="ap-modal"
        footer={(
          <div className="ap-modal-foot">
            <span className="ap-summary-text">{summaryText}</span>
            <span>
              {selected.length > 0 && <Button type="text" className="ap-clear" onClick={() => emit([])}>Bỏ chọn hết</Button>}
              <Button type="primary" onClick={() => setBig(false)}>Xong</Button>
            </span>
          </div>
        )}
      >
        {panel(true)}
      </Modal>
    </div>
  );
}
