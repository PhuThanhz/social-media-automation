import React from 'react';
import { Link } from 'react-router-dom';
import PublicLayout from '../components/layout/PublicLayout';

const queue = [
  { time: '08:30', title: 'Bản tin buổi sáng', state: 'Đã đăng', done: true },
  { time: '10:15', title: 'Mẹo chăm sóc thú cưng', state: 'Đang đăng', live: true },
  { time: '13:40', title: 'Video ngắn · Bản nháp 07', state: 'Chờ' },
  { time: '17:20', title: 'Điểm tin cuối ngày', state: 'Chờ' },
];

const features = [
  ['01', 'Xếp lịch', 'Chọn nội dung, kênh đăng và thời gian. PhuSocial xử lý phần còn lại.'],
  ['02', 'Săn bài', 'Theo dõi nội dung đang được quan tâm từ nhóm, fanpage và Threads.'],
  ['03', 'Làm media', 'Chuẩn bị ảnh, thẻ tin và video ngắn ngay trong cùng một ứng dụng.'],
  ['04', 'Chạy cục bộ', 'Cookie và dữ liệu làm việc nằm trên máy của bạn.'],
];

const Home: React.FC = () => (
  <PublicLayout>
    <div className="home-dark">
      <section className="dark-home-hero" aria-labelledby="home-title">
        <div className="public-container">
          <div className="dark-home-hero-grid">
            <div className="dark-home-copy">
              <h1 id="home-title">Đăng bài đúng lịch.<br />Không cần ngồi canh.</h1>
              <p>Gom lịch đăng, nguồn bài và công cụ media vào một nơi. Chạy trực tiếp trên máy của bạn.</p>
              <div className="dark-home-actions">
                <Link className="dark-home-primary" to="/login">Vào workspace <span>→</span></Link>
                <a className="dark-home-secondary" href="#features">Xem tính năng</a>
              </div>
            </div>

            <aside className="dark-home-queue" aria-label="Hàng đợi đăng bài hôm nay">
              <header><span>Hàng đợi hôm nay</span><strong>04 bài</strong></header>
              <div>
                {queue.map((item) => (
                  <div className="dark-home-queue-row" key={`${item.time}-${item.title}`}>
                    <time>{item.time}</time>
                    <span>{item.title}</span>
                    <small className={item.live ? 'is-live' : item.done ? 'is-done' : ''}>{item.state}</small>
                  </div>
                ))}
              </div>
            </aside>
          </div>

          <div className="dark-home-meta">
            <span>Chạy trên macOS & Windows</span>
            <span>Dữ liệu lưu cục bộ</span>
            <span>Giao diện tiếng Việt</span>
          </div>
        </div>
      </section>

      <section id="features" className="dark-home-features">
        <div className="public-container">
          <header className="dark-home-section-head">
            <span>Công cụ chính</span>
            <h2>Mọi thứ cần dùng.<br />Không thêm phần thừa.</h2>
          </header>

          <div className="dark-home-feature-list">
            {features.map(([number, title, description]) => (
              <article key={number}>
                <span>{number}</span>
                <h3>{title}</h3>
                <p>{description}</p>
              </article>
            ))}
          </div>

          <div className="dark-home-close">
            <p>Bắt đầu với lịch đăng đầu tiên.</p>
            <Link to="/login">Mở PhuSocial <span>→</span></Link>
          </div>
        </div>
      </section>
    </div>
  </PublicLayout>
);

export default Home;
