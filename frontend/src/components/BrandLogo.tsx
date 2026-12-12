import { Link } from 'react-router-dom';
import logoUrl from '../assets/logo.png';

type BrandLogoProps = {
  compact?: boolean;
  light?: boolean;
  to?: string;
  hideMark?: boolean;
};

const BrandLogo = ({ compact = false, light = false, to = '/', hideMark = false }: BrandLogoProps) => (
  <Link to={to} className={`brand-logo ${compact ? 'is-compact' : ''} ${light ? 'is-light' : ''}`} aria-label="PhuSocial - Trang chủ">
    {(!hideMark || compact) && (
      <span className="brand-logo-mark has-image" aria-hidden="true">
        <img src={logoUrl} alt="" draggable={false} />
      </span>
    )}
    {!compact && (
      <span className="brand-logo-copy">
        <b>PhuSocial</b>
        {light && <small>Đăng bài tự động</small>}
      </span>
    )}
  </Link>
);

export default BrandLogo;
