import { useEffect, useRef, type ReactNode } from 'react';
import { Segmented } from 'antd';

/**
 * Thanh tab dùng chung cho TOÀN app (chuyển khu vực, chế độ, lọc trạng thái…).
 * Mọi tab đều đi qua component này để đổi 1 chỗ là cả app đổi theo.
 * Style nằm trong khối "HỆ THỐNG CHUNG" cuối index.css (.app-tabs*).
 */
export type AppTabTone = 'default' | 'error' | 'live' | 'ok';

export interface AppTabItem<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  /** Số đếm nhỏ cạnh nhãn; bỏ trống / null để ẩn. */
  count?: ReactNode;
  /** Màu của số đếm (lỗi đỏ, đang chạy xanh…). */
  tone?: AppTabTone;
  disabled?: boolean;
}

interface AppTabsProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  items: AppTabItem<T>[];
  size?: 'small' | 'middle' | 'large';
  /** Kéo giãn đều hết chiều ngang. */
  block?: boolean;
  className?: string;
  ariaLabel?: string;
}

function AppTabs<T extends string>({ value, onChange, items, size = 'middle', block, className, ariaLabel }: AppTabsProps<T>) {
  // Màn hình hẹp: thanh tab kéo ngang, tab đang chọn phải nằm trong tầm nhìn
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = ref.current;
    const on = bar?.querySelector<HTMLElement>('.ant-segmented-item-selected');
    if (!bar || !on || bar.scrollWidth <= bar.clientWidth) return;
    bar.scrollLeft = on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2;
  }, [value]);

  return (
    <Segmented<T>
      ref={ref}
      className={`app-tabs${className ? ` ${className}` : ''}`}
      size={size}
      block={block}
      value={value}
      onChange={onChange}
      aria-label={ariaLabel}
      options={items.map((it) => ({
        value: it.value,
        disabled: it.disabled,
        label: (
          <span className="app-tabs-label">
            {it.icon}
            <span>{it.label}</span>
            {it.count !== undefined && it.count !== null && it.count !== '' && (
              <em className={`app-tabs-count is-${it.count === 0 ? 'default' : it.tone ?? 'default'}`}>{it.count}</em>
            )}
          </span>
        ),
      }))}
    />
  );
}

export default AppTabs;
