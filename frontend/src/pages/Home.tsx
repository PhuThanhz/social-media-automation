import React from 'react';
import { Link } from 'react-router-dom';
import PublicLayout from '../components/layout/PublicLayout';

// Link cố định luôn trỏ bản mới nhất (CI gắn file tên cố định vào mỗi Release)
const RELEASE = 'https://github.com/PhuThanhz/social-media-automation/releases/latest/download';

const features = [
  ['Lịch đăng', 'Tự đăng đúng giờ.'],
  ['Săn bài', 'Bài hot, lấy về một chạm.'],
  ['Media', 'Ảnh, thẻ tin, video ngắn.'],
];

const Home: React.FC = () => (
  <PublicLayout>
    <main className="ap-home">
      <section className="ap-home-hero" aria-labelledby="home-title">
        <img className="ap-home-icon" src="/logo.png" alt="" />
        <h1 id="home-title">PhuSocial</h1>
        <p>Đăng bài tự động.</p>
        <div className="ap-home-actions">
          <Link className="ap-btn ap-btn-primary" to="/login">Đăng nhập</Link>
          <a className="ap-btn ap-btn-link" href={`${RELEASE}/PhuSocial-Pro-Setup.exe`}>Tải cho Windows</a>
          <a className="ap-btn ap-btn-link" href={`${RELEASE}/PhuSocial-Pro.dmg`}>Tải cho Mac</a>
        </div>
      </section>

      <section id="features" className="ap-home-features" aria-label="Tính năng">
        {features.map(([title, text]) => (
          <article key={title}>
            <h3>{title}</h3>
            <p>{text}</p>
          </article>
        ))}
      </section>
    </main>
  </PublicLayout>
);

export default Home;
