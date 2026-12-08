const mysql = require('../worker/node_modules/mysql2/promise');

function pad(n) {
  return String(n).padStart(2, '0');
}

function formatMySQLDateTime(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Interleave posts round-robin by (group -> page) so consecutive posts
 * hit different groups and different pages.
 */
function interleaveByGroupAndPage(posts) {
  const byGroup = new Map();
  for (const p of posts) {
    const g = p.target_group_names || 'NO_GROUP';
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(p);
  }

  // Within each group, round-robin by page so same page doesn't repeat back-to-back
  const groupQueues = [];
  for (const [g, list] of byGroup.entries()) {
    const byPage = new Map();
    for (const p of list) {
      const key = p.finalTarget;
      if (!byPage.has(key)) byPage.set(key, []);
      byPage.get(key).push(p);
    }
    const pageQueues = Array.from(byPage.values());
    const mixed = [];
    let r = 0;
    let more = true;
    while (more) {
      more = false;
      for (const pq of pageQueues) {
        if (r < pq.length) {
          mixed.push(pq[r]);
          more = true;
        }
      }
      r++;
    }
    groupQueues.push({ group: g, items: mixed });
  }

  // Sort larger groups first for smoother distribution
  groupQueues.sort((a, b) => b.items.length - a.items.length);

  const result = [];
  let more = true;
  while (more) {
    more = false;
    for (const gq of groupQueues) {
      if (gq.items.length > 0) {
        result.push(gq.items.shift());
        more = true;
      }
    }
  }
  return result;
}

/**
 * Reorder listB minimally so that for every index i,
 * listB[i].target_group_names !== listA[i].target_group_names
 * (prevents targetsCurrentlyPublishing lock contention between Worker 1 & Worker 2).
 */
function deconflictPairs(listA, listB) {
  const b = [...listB];
  let conflictsFixed = 0;
  let remainingConflicts = 0;

  for (let i = 0; i < Math.min(listA.length, b.length); i++) {
    const gA = listA[i].target_group_names || 'NO_GROUP';
    const gB = b[i].target_group_names || 'NO_GROUP';
    if (gA === gB) {
      // Look ahead for the nearest item in b with a different group that also doesn't create a conflict at j
      let swapIdx = -1;
      for (let j = i + 1; j < b.length; j++) {
        const gBj = b[j].target_group_names || 'NO_GROUP';
        const gAj = j < listA.length ? (listA[j].target_group_names || 'NO_GROUP') : null;
        if (gBj !== gA && gB !== gAj) {
          swapIdx = j;
          break;
        }
      }
      if (swapIdx === -1) {
        // Fallback: any j ahead with gBj !== gA
        for (let j = i + 1; j < b.length; j++) {
          if ((b[j].target_group_names || 'NO_GROUP') !== gA) {
            swapIdx = j;
            break;
          }
        }
      }
      if (swapIdx !== -1) {
        const tmp = b[i];
        b[i] = b[swapIdx];
        b[swapIdx] = tmp;
        conflictsFixed++;
      } else {
        remainingConflicts++;
      }
    }
  }
  return { listB: b, conflictsFixed, remainingConflicts };
}

async function main() {
  const PAIR_INTERVAL_SECONDS = parseInt(process.env.PAIR_INTERVAL_SECONDS || '100', 10);
  const MIN_GAP_SECONDS = parseInt(process.env.MIN_GAP_SECONDS || '60', 10);
  const MAX_PER_HOUR = parseInt(process.env.MAX_PER_HOUR || '40', 10);

  const conn = await mysql.createConnection({
    host: '127.0.0.1',
    port: 3306,
    user: 'root',
    password: process.env.DB_PASSWORD || '26082003',
    database: 'autopost_saas'
  });

  try {
    // 1. Fetch all currently PENDING posts
    const [posts] = await conn.query(`
      SELECT pq.id, pq.target_fanpage_id, pq.target_group_names, pq.scheduled_at, LEFT(pq.title, 40) as title
      FROM post_queue pq
      WHERE pq.status = 'PENDING'
      ORDER BY pq.scheduled_at ASC, pq.id ASC
    `);

    console.log(`📊 Tổng bài PENDING cần tối ưu: ${posts.length}`);
    if (posts.length === 0) return;

    // Co-admin mapping: Thành An (Worker 3001) <-> Huỳnh Thạnh Phú (Worker 3002)
    // Exclusive to Thành An: :35 (PERSONAL_PROFILE)
    // Exclusive to Huỳnh Thạnh Phú: :152 (Tiệm Len Nhà Phú), :129 (Làm Kinh Tế)
    // Co-admin pages (both Vias OK):
    //   Làm Sen (61584834510803): 125 (An) <-> 110 (Phú)
    //   Làm Phước Hai (61589245661782): 126 (An) <-> 111 (Phú)
    //   Làm phước (61575018530670): 127 (An) <-> 90 (Phú)
    //   Làm Gì Mà Gấp (61551923480422): 128 (An) <-> 93 (Phú)

    const anExclusive = [];
    const phuExclusive = [];
    const coAdminByPage = {
      '61584834510803': [], // Làm Sen
      '61589245661782': [], // Làm Phước Hai
      '61575018530670': [], // Làm phước
      '61551923480422': []  // Làm Gì Mà Gấp
    };
    const coAdminPhuConn = {
      '61584834510803': '61584834510803:PERSONAL_COOKIE:110',
      '61589245661782': '61589245661782:PERSONAL_COOKIE:111',
      '61575018530670': '61575018530670:PERSONAL_COOKIE:90',
      '61551923480422': '61551923480422:PERSONAL_COOKIE:93'
    };
    const coAdminAnConn = {
      '61584834510803': '61584834510803:PERSONAL_COOKIE:125',
      '61589245661782': '61589245661782:PERSONAL_COOKIE:126',
      '61575018530670': '61575018530670:PERSONAL_COOKIE:127',
      '61551923480422': '61551923480422:PERSONAL_COOKIE:128'
    };

    for (const p of posts) {
      const t = p.target_fanpage_id || '';
      const pageId = t.split(':')[0];
      if (coAdminByPage[pageId] && !(p.target_group_names || '').startsWith('GROUP_ONLY_ANON')) {
        coAdminByPage[pageId].push(p);
      } else if (t.endsWith(':152') || t.endsWith(':129') || t.endsWith(':110') || t.endsWith(':111') || t.endsWith(':90') || t.endsWith(':93')) {
        phuExclusive.push({ ...p, finalTarget: t });
      } else {
        anExclusive.push({ ...p, finalTarget: t });
      }
    }

    // Target 50/50 split between Worker 1 (Thành An) and Worker 2 (Huỳnh Thạnh Phú)
    const anList = [...anExclusive];
    const phuList = [...phuExclusive];
    const targetHalf = Math.floor(posts.length / 2);

    // Move Làm Sen first (all to Phú), then balance remaining co-admin pages to exact 50/50
    const pageOrder = ['61584834510803', '61589245661782', '61575018530670', '61551923480422'];
    for (const pageId of pageOrder) {
      const list = coAdminByPage[pageId];
      for (const p of list) {
        if (phuList.length < targetHalf) {
          phuList.push({ ...p, finalTarget: coAdminPhuConn[pageId] });
        } else {
          anList.push({ ...p, finalTarget: coAdminAnConn[pageId] });
        }
      }
    }

    console.log(`⚖️ Chia tải 50/50 giữa 2 Worker:`);
    console.log(`   - Worker 1 (3001 - Via Thành An):        ${anList.length} bài`);
    console.log(`   - Worker 2 (3002 - Via Huỳnh Thạnh Phú): ${phuList.length} bài`);

    // Interleave each lane by group & page
    const laneAn = interleaveByGroupAndPage(anList);
    const lanePhuRaw = interleaveByGroupAndPage(phuList);

    // Deconflict pairs so Worker 1 & Worker 2 NEVER hit the same FB Group at the same slot
    const { listB: lanePhu, conflictsFixed, remainingConflicts } = deconflictPairs(laneAn, lanePhuRaw);
    console.log(`🔀 Chống đụng nhóm song song: đã tách ${conflictsFixed} cặp trùng nhóm (còn lại: ${remainingConflicts}).`);

    // Schedule pairs starting in 5 seconds, every PAIR_INTERVAL_SECONDS
    // Worker 1 at T + i * PAIR_INTERVAL_SECONDS
    // Worker 2 at T + i * PAIR_INTERVAL_SECONDS + 2s (fires in same 5s scheduler tick!)
    const startMs = Date.now() + 5 * 1000;
    const allUpdates = [];

    for (let i = 0; i < laneAn.length; i++) {
      const t = new Date(startMs + i * PAIR_INTERVAL_SECONDS * 1000);
      allUpdates.push({
        id: laneAn[i].id,
        finalTarget: laneAn[i].finalTarget,
        scheduledAt: formatMySQLDateTime(t),
        worker: 'W1-3001',
        group: laneAn[i].target_group_names
      });
    }

    for (let i = 0; i < lanePhu.length; i++) {
      const t = new Date(startMs + i * PAIR_INTERVAL_SECONDS * 1000 + 2000);
      allUpdates.push({
        id: lanePhu[i].id,
        finalTarget: lanePhu[i].finalTarget,
        scheduledAt: formatMySQLDateTime(t),
        worker: 'W2-3002',
        group: lanePhu[i].target_group_names
      });
    }

    await conn.beginTransaction();
    for (const u of allUpdates) {
      await conn.execute(
        `UPDATE post_queue
         SET target_fanpage_id = ?, scheduled_at = ?, window_deferred = NULL
         WHERE id = ? AND status = 'PENDING'`,
        [u.finalTarget, u.scheduledAt, u.id]
      );
    }
    await conn.commit();

    const sortedByTime = [...allUpdates].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
    console.log(`\n✅ ĐÃ CẬP NHẬT LỊCH SONG SONG 2 WORKER CHO ${allUpdates.length} BÀI!`);
    console.log(`   - Bắt đầu:   ${sortedByTime[0].scheduledAt}`);
    console.log(`   - Kết thúc:  ${sortedByTime[sortedByTime.length - 1].scheduledAt}`);
    console.log(`   - Tốc độ:    2 bài / ${PAIR_INTERVAL_SECONDS}s (~${Math.round(7200 / PAIR_INTERVAL_SECONDS)} bài/giờ tổng 2 worker)`);
    console.log(`   - min_gap=${MIN_GAP_SECONDS}s, max/h/nick=${MAX_PER_HOUR}`);

    console.log('\n📋 10 BÀI ĐẦU TIÊN (5 CẶP SONG SONG):');
    console.table(sortedByTime.slice(0, 10).map(x => ({
      id: x.id,
      worker: x.worker,
      scheduledAt: x.scheduledAt,
      target: x.finalTarget,
      group: x.group
    })));
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('❌ Lỗi:', err);
    process.exit(1);
  } finally {
    await conn.end();
  }
}

main();
