// 微信群签到API - PKC插件调用版
// 部署：Vercel + Upstash Redis（Vercel后台 Storage 里绑定 Upstash，环境变量自动注入）
// 调用：GET /api?msg=签到&userId=xxx&userName=xxx&groupId=xxx
//       GET /api?msg=排行榜&groupId=xxx
// 返回：纯文本，PKC 直接转发到群里

function beijingDate(offsetDays = 0) {
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000 + offsetDays * 86400000);
  return now.toISOString().split('T')[0];
}

function redisConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

async function redisCmd(cfg, args) {
  const resp = await fetch(cfg.url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!resp.ok) throw new Error(`Redis HTTP ${resp.status}`);
  const data = await resp.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

const DATA_KEY = 'checkin_data_v2';

async function readData(cfg) {
  const value = await redisCmd(cfg, ['GET', DATA_KEY]);
  if (!value) return { checkins: [] };
  try { return JSON.parse(value); } catch { return { checkins: [] }; }
}

async function writeData(cfg, data) {
  await redisCmd(cfg, ['SET', DATA_KEY, JSON.stringify(data)]);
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

async function handleCheckin(cfg, userId, userName, groupId) {
  const data = await readData(cfg);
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
  await writeData(cfg, data);
  const rank = groupRanking(data, groupId).findIndex(r => r.user_id === userId) + 1;
  return `✅ 签到成功！\n👤 ${userName}\n📅 已连续签到 ${totalDays} 天\n🎯 今日第 ${todayCount + 1} 个签到\n🏆 当前排名第 ${rank} 名`;
}

async function handleRanking(cfg, groupId) {
  const data = await readData(cfg);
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
    const msg = (params.msg || '').trim();
    const userId = params.userId || params.user_id || '';
    const userName = params.userName || params.user_name || '群友';
    const groupId = params.groupId || params.group_id || 'default';

    const cfg = redisConfig();
    if (!cfg) {
      return res.status(500).send('❌ 数据库未绑定：请在 Vercel 项目 Storage 里绑定 Upstash Redis 后重新部署');
    }

    if (msg === '排行榜' || params.action === 'ranking') {
      return res.status(200).send(await handleRanking(cfg, groupId));
    }
    if (msg === '签到') {
      if (!userId) return res.status(200).send('❌ 缺少参数：userId 为必填项');
      return res.status(200).send(await handleCheckin(cfg, String(userId), String(userName), String(groupId)));
    }
    return res.status(200).send('💡 发送"签到"进行每日签到\n发送"排行榜"查看签到排行');
  } catch (error) {
    console.error('签到API错误:', error);
    return res.status(500).send(`❌ 服务器错误: ${error.message}`);
  }
};
