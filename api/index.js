// 微信群签到API - PKC插件调用版
// 部署：Vercel + Vercel Blob（私有存储，BLOB_READ_WRITE_TOKEN 由绑定自动注入）
// 调用：GET /api?msg=签到&userId=xxx&userName=xxx&groupId=xxx
//       GET /api?msg=排行榜&groupId=xxx
// 返回：纯文本，PKC 直接转发到群里

function beijingDate(offsetDays = 0) {
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000 + offsetDays * 86400000);
  return now.toISOString().split('T')[0];
}

const BLOB_PATH = 'checkin-data.json';

function blobToken() {
  return process.env.BLOB_READ_WRITE_TOKEN || null;
}

// 读数据：先 list 找到文件，再带 token 下载（私有 Blob）
async function readData(token) {
  const listResp = await fetch(`https://blob.vercel-storage.com/?prefix=${encodeURIComponent(BLOB_PATH)}&limit=1`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!listResp.ok) throw new Error(`Blob list HTTP ${listResp.status}`);
  const { blobs } = await listResp.json();
  const blob = (blobs || []).find(b => b.pathname === BLOB_PATH);
  if (!blob) return { checkins: [] };
  const resp = await fetch(blob.url, { headers: { Authorization: `Bearer ${token}` } });
  if (!resp.ok) return { checkins: [] };
  try { return await resp.json(); } catch { return { checkins: [] }; }
}

async function writeData(token, data) {
  const resp = await fetch(`https://blob.vercel-storage.com/${BLOB_PATH}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-api-version': '7',
      'x-content-type': 'application/json',
      'x-add-random-suffix': '0',
      'x-allow-overwrite': '1',
      'x-cache-control-max-age': '0',
      'x-vercel-blob-access': 'private',
    },
    body: JSON.stringify(data),
  });
  if (!resp.ok) throw new Error(`Blob put HTTP ${resp.status}`);
}

function groupRanking(data, groupId) {
  const byUser = new Map();
  for (const r of data.checkins) {
    if (r.group_id !== groupId) continue;
    const cur = byUser.get(r.user_id);
    if (!cur || r.checkin_date > cur.checkin_date) byUser.set(r.user_id, r);
  }
  return [...byUser.values()]
    .sort((a, b) => b.total_days - a.total_days || a.checkin_date.localeCompare(b.checkin_date));
}

async function handleCheckin(token, userId, userName, groupId) {
  const data = await readData(token);
  const today = beijingDate(0);
  const yesterday = beijingDate(-1);
  const mine = data.checkins.filter(r => r.user_id === userId && r.group_id === groupId);
  const todayRecord = mine.find(r => r.checkin_date === today);
  const todayCount = data.checkins.filter(r => r.group_id === groupId && r.checkin_date === today).length;

  if (todayRecord) {
    const rank = groupRanking(data, groupId).findIndex(r => r.user_id === userId) + 1;
    return `${userName}，你今天已经签到过了！\n📅 已连续签到 ${todayRecord.total_days} 天\n🏆 当前排名第 ${rank} 名`;
  }

  const yesterdayRecord = mine.find(r => r.checkin_date === yesterday);
  const totalDays = yesterdayRecord ? yesterdayRecord.total_days + 1 : 1;
  data.checkins.push({
    user_id: userId,
    user_name: userName,
    group_id: groupId,
    checkin_date: today,
    total_days: totalDays,
    created_at: new Date().toISOString(),
  });
  await writeData(token, data);
  const rank = groupRanking(data, groupId).findIndex(r => r.user_id === userId) + 1;
  return `✅ 签到成功！\n👤 ${userName}\n📅 已连续签到 ${totalDays} 天\n🎯 今日第 ${todayCount + 1} 个签到\n🏆 当前排名第 ${rank} 名`;
}

async function handleRanking(token, groupId) {
  const data = await readData(token);
  const top = groupRanking(data, groupId).slice(0, 10);
  if (top.length === 0) return '📊 签到排行榜\n\n暂无签到记录，快来抢第一！';
  let message = '📊 签到排行榜 Top 10\n\n';
  top.forEach((r, i) => {
    const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
    message += `${medal} ${r.user_name} - 连签${r.total_days}天\n`;
  });
  return message.trimEnd();
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const params = { ...(req.query || {}), ...(typeof req.body === 'object' && req.body ? req.body : {}) };
    // PKC 拼接方式未知：把原始 URL 里 msg 之后、以及无 = 号的参数都兜底解析
    const rawUrl = decodeURIComponent(req.url || '');
    const msgMatch = rawUrl.match(/msg=([^&\s]+)/);
    const msg = ((params.msg || (msgMatch && msgMatch[1]) || '')).trim();
    const groupMatch = rawUrl.match(/groupId=([^&\s]+)/);
    const groupId = params.groupId || params.group_id || (groupMatch && groupMatch[1]) || 'default';
    let userId = params.userId || params.user_id || '';
    if (!userId) {
      // 形如 ?msg=签到&groupId=群1&userId=网名 / &userId网名 / ?msg=签到网名
      const m = rawUrl.match(/userId=?([^&\s]+)/);
      if (m) userId = m[1];
    }
    if (!userId) {
      // 无 = 号的裸参数（如 PKC 把网名直接拼在 ? 后面）
      for (const [k, v] of Object.entries(params)) {
        if (!['msg', 'groupId', 'group_id', 'action'].includes(k) && (v === '' || v == null)) {
          userId = k;
          break;
        }
      }
    }
    if (!userId && msg.startsWith('签到') && msg.length > 2) userId = msg.slice(2);
    // 统一清理 userId：去掉前缀、只取最后一段，存库和显示都用干净名
    if (userId) userId = String(userId).trim().split(/\s+/).pop();
    // PKC 传来的网名可能带群昵称前缀（如「请叫我小帆 张三」），只取最后一段
    const cleanName = (s) => String(s).trim().split(/\s+/).pop() || '群友';
    const userName = cleanName(params.userName || params.user_name || userId || '群友');

    const token = blobToken();
    if (!token) {
      return res.status(500).send('❌ 数据库未绑定：请在 Vercel 项目 Storage 里绑定 Blob 后重新部署');
    }

    if (msg.startsWith('排行榜') || params.action === 'ranking') {
      return res.status(200).send(await handleRanking(token, String(groupId)));
    }
    if (msg.startsWith('签到')) {
      if (!userId) return res.status(200).send('❌ 缺少参数：userId 为必填项');
      console.log('签到请求 rawUrl=', rawUrl, 'userId=', userId);
      return res.status(200).send(await handleCheckin(token, String(userId), String(userName), String(groupId)));
    }
    return res.status(200).send('💡 发送"签到"进行每日签到\n发送"排行榜"查看签到排行');
  } catch (error) {
    console.error('签到API错误:', error);
    return res.status(500).send(`❌ 服务器错误: ${error.message}`);
  }
};
