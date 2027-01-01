import { lazy, Suspense, useImperativeHandle, useMemo, useRef, type Ref } from 'react';
import type React from 'react';
import { Form, Input, Modal, Select } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { Location } from 'react-router-dom';
import api from '../../config/axios';
import { formatScrapedCaption } from '../../utils/scrapedCaption';
import type { ItemPreview, PostLinkItem, SocialAccount } from '../playwright-poster/types';
import { useGroupHunter } from '../playwright-poster/useGroupHunter';
import { useNewsScraper } from '../playwright-poster/useNewsScraper';
import { useViralHunter } from '../playwright-poster/useViralHunter';

const ArticleBatchModal = lazy(() => import('../playwright-poster/ArticleBatchModal'));
const GroupHunterDrawer = lazy(() => import('../playwright-poster/GroupHunterDrawer'));
const ViralHunterDrawer = lazy(() => import('../playwright-poster/ViralHunterDrawer'));

export type SourceKind = 'NEWS' | 'GROUP' | 'TIKTOK';
export type ScrapeSourcesRef = { open: (kind: SourceKind) => void };
export type ScrapedRow = { url: string; caption: string; preview?: ItemPreview };
type Previews = Record<string, ItemPreview>;

interface Props {
  ref?: Ref<ScrapeSourcesRef>;
  setBulkText: React.Dispatch<React.SetStateAction<string>>;
  setBulkPreviews: React.Dispatch<React.SetStateAction<Previews>>;
  setBulkOpen: React.Dispatch<React.SetStateAction<boolean>>;
  /** review = mở màn duyệt từng bài (nút "Duyệt từng bài" của công cụ quét group) */
  onRows: (rows: ScrapedRow[], review: boolean) => void;
}

const noop = () => {};
const STILL: Location = { pathname: '', search: '', hash: '', state: null, key: '' };
const groupUrl = (u: string) => (/^http/.test(u.trim()) ? u.trim() : `https://www.facebook.com/groups/${u.trim().replace(/^groups\//, '')}`).replace(/\/$/, '');

/** Các công cụ cào có sẵn của trang Playwright (báo, group, kênh TikTok), nối vào danh sách bài Graph API. */
export default function ScrapeSources({ ref, setBulkText, setBulkPreviews, setBulkOpen, onRows }: Props) {
  const [form] = Form.useForm();
  const { data: accounts } = useQuery({ queryKey: ['socialAccounts'], queryFn: async () => (await api.get<SocialAccount[]>('/connections')).data });

  // Công cụ cũ ghi bài qua setPreviews rồi setLinkItems của trang Playwright: gom lại và chuyển sang danh sách ở đây
  const previews = useRef<Previews>({});
  const setPreviews: React.Dispatch<React.SetStateAction<Previews>> = (v) => { previews.current = typeof v === 'function' ? v(previews.current) : v; };
  const receive = (review: boolean): React.Dispatch<React.SetStateAction<PostLinkItem[]>> => (v) => {
    const list = typeof v === 'function' ? v([]) : v;
    const rows = list.filter((i) => i.url).map((i) => ({ url: i.url, caption: i.customCaption || previews.current[i.id]?.caption || '', preview: previews.current[i.id] }));
    previews.current = {};
    if (rows.length) onRows(rows, review);
  };
  // Video quét từ group mới chỉ có ảnh bìa: bỏ bản tạm để bảng dán link tự cào lại video thật
  const setDrawerPreviews: React.Dispatch<React.SetStateAction<Previews>> = (v) => setBulkPreviews((prev) => {
    const next = typeof v === 'function' ? v(prev) : v;
    return Object.fromEntries(Object.entries(next).filter(([, p]) => !p.isPlaceholderVideoThumb));
  });

  const news = useNewsScraper({ location: STILL, setLinkItems: receive(false), setPreviews, navigate: noop as never, late: () => ({ batchInterval: 20 }) });
  const viral = useViralHunter({ setBulkText, setScheduleChoice: noop, setBulkModalVisible: setBulkOpen });
  const group = useGroupHunter({
    setBulkText, setBulkDrawerPreviews: setDrawerPreviews, formatMultiLineCaption: formatScrapedCaption, setScheduleChoice: noop, form,
    setBulkModalVisible: setBulkOpen, setPreviews, setLinkItems: receive(true), setSwipeReviewIndex: noop, setSwipeMediaIndex: noop,
    setSwipeDecisions: noop, setSwipeReviewOpen: noop, linkItems: [], socialAccounts: accounts,
    late: () => ({ socialAccounts: undefined, setSmartGroupId: noop }),
  });

  useImperativeHandle(ref, () => ({
    open: (kind) => {
      if (kind === 'NEWS') news.setShowArticleBatchModal(true);
      else if (kind === 'GROUP') group.setGroupHunterDrawerVisible(true);
      else viral.setHunterDrawerVisible(true);
    },
  }));

  // Nhóm nguồn hay quét: đã lưu + nguồn cào trong kết nối, trừ nhóm đích của người dùng
  const { favoriteGroups, removedFavoriteUrls, favoriteGroupSearch, favoriteGroupCategoryFilter, favoriteGroupsExpanded } = group;
  const allFavoriteGroups = useMemo(() => {
    const mine = (accounts || []).filter((a) => a.accountType !== 'CRAWL_SOURCE' && a.platformAccountId).map((a) => a.platformAccountId);
    const mineNames = new Set((accounts || []).filter((a) => a.accountType !== 'CRAWL_SOURCE').map((a) => (a.pageName || '').trim().toLowerCase()).filter(Boolean));
    const removed = new Set((removedFavoriteUrls || []).map(groupUrl));
    const seen = new Set<string>();
    return [
      ...(favoriteGroups || []).map((g) => ({ name: g.name, url: groupUrl(g.url), isConnected: false })),
      ...(accounts || []).filter((a) => a.accountType === 'CRAWL_SOURCE')
        .map((a) => ({ name: a.pageName || a.platformAccountId, url: groupUrl(a.accessToken?.startsWith('http') ? a.accessToken : a.platformAccountId), isConnected: true })),
    ].filter((g) => !seen.has(g.url) && seen.add(g.url) && !removed.has(g.url)
      && !mineNames.has((g.name || '').trim().toLowerCase()) && !mine.some((id) => g.url.includes(id)))
      .map((g) => ({ ...g, category: (/phim|cinema|movie|cartoon|netflix/i.test(`${g.name} ${g.url}`) ? 'PHIM' : 'GENERAL') as 'PHIM' | 'GENERAL' }));
  }, [accounts, favoriteGroups, removedFavoriteUrls]);
  const filteredFavoriteGroups = useMemo(() => {
    const q = favoriteGroupSearch.trim().toLowerCase();
    return allFavoriteGroups.filter((g) => (favoriteGroupCategoryFilter === 'ALL' || g.category === favoriteGroupCategoryFilter)
      && (!q || `${g.name} ${g.url}`.toLowerCase().includes(q)));
  }, [allFavoriteGroups, favoriteGroupSearch, favoriteGroupCategoryFilter]);
  const showAll = favoriteGroupsExpanded || !!favoriteGroupSearch.trim() || favoriteGroupCategoryFilter === 'PHIM';

  return (
    <Suspense fallback={null}>
      <Form form={form} component={false} />
      {news.showArticleBatchModal && <ArticleBatchModal {...news} />}
      {viral.hunterDrawerVisible && <ViralHunterDrawer {...viral} />}
      {group.groupHunterDrawerVisible && (
        <GroupHunterDrawer
          {...group}
          groupHunterDateRange={group.groupHunterDateRange as never}
          setGroupHunterDateRange={group.setGroupHunterDateRange as never}
          allFavoriteGroups={allFavoriteGroups}
          filteredFavoriteGroups={filteredFavoriteGroups}
          visibleFavoriteGroups={showAll ? filteredFavoriteGroups : filteredFavoriteGroups.slice(0, 10)}
          groupScanViaId={group.selectedScrapeAccountId}
        />
      )}
      <Modal title="Thêm kênh báo hoặc RSS" open={news.showAddChannelModal} onCancel={() => news.setShowAddChannelModal(false)}
        onOk={news.handleAddCustomChannel} okText="Lưu kênh" cancelText="Huỷ" width={480}>
        <div className="gp-form">
          <label>Tên kênh<Input placeholder="VD: VnEconomy BĐS" value={news.newChannelName} onChange={(e) => news.setNewChannelName(e.target.value)} /></label>
          <label>Link chuyên mục hoặc RSS<Input placeholder="https://..." value={news.newChannelUrl} onChange={(e) => news.setNewChannelUrl(e.target.value)} /></label>
          <label>Chủ đề<Select value={news.newChannelCategory} onChange={news.setNewChannelCategory} options={[
            { label: 'Bất động sản', value: 'bds' }, { label: 'Công nghệ', value: 'tech' }, { label: 'Tài chính, kinh tế', value: 'finance' },
            { label: 'Sức khoẻ, đời sống', value: 'health' }, { label: 'Khác', value: 'other' },
          ]} /></label>
        </div>
      </Modal>
    </Suspense>
  );
}
