import { useMemo, useState, type ReactNode } from 'react';
import { Button, Checkbox, Dropdown, Input, Modal, Select } from 'antd';
import { DownOutlined, ExpandOutlined, SearchOutlined } from '@ant-design/icons';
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
  /** Chọn nhiều nơi thì mỗi nơi chỉ nhận một phần bài (không phải nơi nào cũng đăng hết). */
  splitsPosts?: boolean;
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

// Ô chọn nơi đăng: MỘT danh sách Trang xếp A→Z, mỗi dòng 1 Trang và đúng 1 nút Via bên phải.
// Tick ô thì hệ thống chọn Via đăng được; bấm nút Via để chỉ định (chọn được nhiều Via).
export default function AccountPicker({
  value,
  onChange,
  onSelectionChange,
  pages,
  personals,
  accountTargetValue,
  viaNameOf,
  quotaByValue,
  splitsPosts = false,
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
      const pool = proven.length > 0 ? proven : usable.length > 0 ? usable : e.conns;
      // Trang còn Via sống thì bỏ Via hết cookie khỏi danh sách (trừ khi đang được chọn)
      const alive = pool.some((c) => c.health === 'ok') ? pool.filter((c) => c.health !== 'expired' || selectedSet.has(c.value)) : pool;
      const conns = alive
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
  }, [pages, personals, accountTargetValue, viaNameOf, proofById, selectedSet]);

  const viaOptions = useMemo(() => {
    const count = new Map<string, number>();
    items.forEach((it) => { if (!it.personal) it.conns.forEach((c) => count.set(c.via, (count.get(c.via) || 0) + 1)); });
    const vias = Array.from(count.entries()).sort((a, b) => b[1] - a[1]).map(([via, n]) => ({ label: `${via} (${n})`, value: via }));
    const nickCount = items.filter((it) => it.personal).length;
    return [
      { label: 'Mọi Via', value: ALL },
      ...vias,
      ...(nickCount > 0 ? [{ label: `Nick cá nhân (${nickCount})`, value: PERSONAL }] : []),
    ];
  }, [items]);

  const q = baseKey(search);
  const visible = useMemo(() => items
    .filter((it) => (viaFilter === ALL ? true : viaFilter === PERSONAL ? it.personal : !it.personal && it.conns.some((c) => c.via === viaFilter)))
    .filter((it) => !q || it.sortKey.includes(q) || it.conns.some((c) => baseKey(c.via).includes(q))),
  [items, viaFilter, q]);

  /** Số bài hôm nay (đã đăng + đang chờ) của từng Via, cộng mọi Trang Via đó giữ. */
  const loadByVia = useMemo(() => {
    const load = new Map<string, number>();
    items.forEach((it) => it.conns.forEach((c) => load.set(c.via, (load.get(c.via) || 0) + (quotaByValue?.get(c.value)?.current || 0))));
    return load;
  }, [items, quotaByValue]);
  /** Số Trang mỗi Via đang gánh trong lựa chọn hiện tại. */
  const countVias = (values: string[]) => {
    const set = new Set(values);
    const count = new Map<string, number>();
    items.forEach((it) => it.conns.forEach((c) => { if (set.has(c.value)) count.set(c.via, (count.get(c.via) || 0) + 1); }));
    return count;
  };
  /** Via dùng khi tick cả dòng: Via đang lọc; nếu không thì trong các Via tốt nhất, lấy Via gánh ít Trang nhất rồi tới ít bài hôm nay nhất. */
  const pickConn = (it: Item, count: Map<string, number>): Conn => {
    const filtered = viaFilter !== ALL && viaFilter !== PERSONAL ? it.conns.find((c) => c.via === viaFilter) : undefined;
    const best = filtered || it.conns.filter((c) => c.health === it.conns[0].health).reduce((a, b) => {
      const d = (count.get(b.via) || 0) - (count.get(a.via) || 0) || (loadByVia.get(b.via) || 0) - (loadByVia.get(a.via) || 0);
      return d < 0 ? b : a;
    });
    count.set(best.via, (count.get(best.via) || 0) + 1);
    return best;
  };
  const chosenOf = (it: Item) => it.conns.filter((c) => selectedSet.has(c.value));

  const emit = (next: string[]) => {
    onChange?.(next);
    onSelectionChange?.(next);
  };
  const setItem = (it: Item, on: boolean) => {
    const mine = new Set(it.conns.map((c) => c.value));
    const rest = selected.filter((v) => !mine.has(v));
    emit(on ? [...rest, pickConn(it, countVias(rest)).value] : rest);
  };
  const pickVia = (it: Item, c: Conn) => {
    if (selectedSet.has(c.value)) { emit(selected.filter((v) => v !== c.value)); return; }
    emit([...selected, c.value]);
  };
  const visibleChosen = visible.filter((it) => chosenOf(it).length > 0).length;
  // Chọn tất cả chỉ lấy nơi đăng được: Via tạm dừng, hết cookie, không có quyền thì bài sẽ nằm chờ hoặc lỗi
  const selectable = visible.filter((it) => it.conns[0].health === 'ok' || it.conns[0].health === 'unverified');
  const allChosen = visibleChosen > 0 && selectable.every((it) => chosenOf(it).length > 0);
  const setAllVisible = (on: boolean) => {
    const mine = new Set(visible.flatMap((it) => it.conns.map((c) => c.value)));
    const rest = selected.filter((v) => !mine.has(v));
    if (!on) { emit(rest); return; }
    // Trang ít Via xếp trước, Trang nhiều Via lấp vào chỗ còn nhẹ → chia đều hơn
    const count = countVias(rest);
    const chosen = new Map([...selectable]
      .sort((a, b) => a.conns.length - b.conns.length).map((it) => [it.key, pickConn(it, count).value]));
    emit([...rest, ...visible.flatMap((it) => chosen.get(it.key) ?? [])]);
  };

  // Theo đúng thứ tự đã chọn (cũng là thứ tự chia bài)
  // Tra thẳng từ kết nối, không qua items: Via bị ẩn khỏi danh sách mà đang được chọn vẫn phải hiện tên.
  const chosenByKey = new Map<string, string>();
  selected.forEach((v) => {
    const page = pages.find((a) => accountTargetValue(a) === v);
    if (page) { chosenByKey.set(page.platformAccountId || v, page.pageName || page.platformAccountId); return; }
    const nick = personals.find((a) => accountTargetValue(a) === v);
    chosenByKey.set(v, nick ? `${cleanNickName(nick.pageName || nick.platformAccountId)} (nick)` : v);
  });
  const chosenNames = Array.from(chosenByKey.values());
  const SHOWN_NAMES = 3;

  const quotaTag = (val: string) => {
    const quota = quotaByValue?.get(val);
    if (!quota) return null;
    return (
      <span className={`ap-quota${quota.current >= quota.target ? ' is-ok' : ''}`} title={`Hôm nay ${quota.current}/${quota.target} bài (đã đăng + đang chờ)`}>
        {quota.current}/{quota.target}
      </span>
    );
  };

  /** Nút Via duy nhất của dòng: 1 Via thì chỉ là chữ, nhiều Via thì mở danh sách để chỉ định. */
  const viaControl = (it: Item, chosen: Conn[]) => {
    const problem = it.conns.every((c) => c.health !== 'ok') ? HEALTH_LABEL[it.conns[0].health] : '';
    if (it.personal || it.conns.length === 1) {
      return <span className="ap-via-text">{it.personal ? '' : it.conns[0].via}{problem && <em>{problem}</em>}</span>;
    }
    const text = chosen.length === 0 ? `${it.conns.length} Via` : chosen.length === 1 ? chosen[0].via : `${chosen.length} Via đang chọn`;
    return (
      <Dropdown
        trigger={['click']}
        placement="bottomRight"
        menu={{
          selectable: true,
          multiple: true,
          selectedKeys: chosen.map((c) => c.value),
          items: it.conns.map((c) => ({ key: c.value, label: c.via, extra: HEALTH_LABEL[c.health] || undefined })),
          onClick: ({ key }) => { const c = it.conns.find((x) => x.value === key); if (c) pickVia(it, c); },
        }}
      >
        <Button type="text" size="small" className="ap-via-btn" aria-label={`Chọn Via đăng ${it.name}`}>
          {text}{problem && <em>{problem}</em>}<DownOutlined />
        </Button>
      </Dropdown>
    );
  };

  const renderItem = (it: Item) => {
    const chosen = chosenOf(it);
    const dead = it.conns.every((c) => c.health !== 'ok');
    return (
      <div key={it.key} className={`ap-item${dead ? ' is-dim' : ''}${chosen.length ? ' is-on' : ''}`}>
        <Checkbox checked={chosen.length > 0} onChange={(e) => setItem(it, e.target.checked)} aria-label={it.name} />
        <span className="ap-name" title={it.name} onClick={() => setItem(it, chosen.length === 0)}>{it.name}</span>
        {quotaTag((chosen[0] || it.conns[0]).value)}
        {viaControl(it, chosen)}
      </div>
    );
  };

  const firstNick = visible.findIndex((it) => it.personal);
  const rows: ReactNode[] = visible.flatMap((it, i) => (
    i === firstNick ? [<div key="h:nick" className="ap-letter is-wide">Nick cá nhân</div>, renderItem(it)] : [renderItem(it)]
  ));

  const summaryText = selected.length === 0 ? (
    <span className="ap-muted">Chưa chọn nơi đăng</span>
  ) : (
    <span title={chosenNames.join(', ')}>
      <b>{chosenNames.slice(0, SHOWN_NAMES).join(', ')}</b>
      {chosenNames.length > SHOWN_NAMES && <> +{chosenNames.length - SHOWN_NAMES}</>}
      {splitsPosts && chosenNames.length > 1 && <><span className="ap-sep">·</span>chia bài cho {chosenNames.length} nơi</>}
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
<Select size={big ? 'middle' : 'small'} className="ap-filter" value={viaFilter} onChange={setViaFilter} options={viaOptions} popupMatchSelectWidth={false} aria-label="Lọc theo Via" />
        {!big && <Button className="ap-expand" icon={<ExpandOutlined />} onClick={() => setBig(true)} title="Mở cửa sổ lớn, 2 cột" aria-label="Mở cửa sổ lớn" />}
      </div>

      <label className="ap-all">
        <Checkbox
          checked={allChosen}
          indeterminate={visibleChosen > 0 && !allChosen}
          onChange={() => setAllVisible(!allChosen)}
        />
        <span>Chọn tất cả đang đăng được</span>
        <span className="ap-muted">{visibleChosen}/{selectable.length}</span>
      </label>

      <div className="ap-list">
        {visible.length === 0 ? <div className="ap-empty">Không có Trang khớp</div> : rows}
      </div>
      <div className="ap-foot">Tick ô thì tự chia đều cho các Via còn hoạt động. Bấm tên Via để chỉ định.</div>
    </div>
  );

  return (
    <div className={`ap${open ? ' is-open' : ''}`}>
      {(selected.length > 0 || !open) && <div className="ap-summary">
        <div className="ap-summary-text">{summaryText}</div>
        <div className="ap-summary-actions">
          {selected.length > 0 && <Button size="small" type="link" className="ap-clear" onClick={() => emit([])}>Bỏ chọn hết</Button>}
          <Button size="small" type="link" onClick={() => setOpen((v) => !v)}>
            {open ? 'Thu gọn' : selected.length ? 'Sửa' : 'Chọn'}
          </Button>
        </div>
      </div>}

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
