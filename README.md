# 微信群签到API

给 PKC 微信插件调用的群签到接口，部署在 Vercel，数据存 Upstash Redis（免费额度够群用）。

## 部署（只做一次）

1. Vercel 导入本仓库部署（框架选 Other，不用改任何设置）。
2. 打开 Vercel 项目 → **Storage** → **Create Database** → 选 **Upstash Redis**（免费档）→ 创建后点 **Connect Project** 绑定到本项目。环境变量 `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` 会自动注入，不用手动填。
3. 回到 Deployments，点最新一次部署右侧 `···` → **Redeploy** 重新部署一次，让环境变量生效。

## 调用方式

群友打「签到」：

```
GET https://你的域名.vercel.app/api?msg=签到&userId={微信ID}&userName={昵称}&groupId={群ID}
```

返回纯文本，PKC 直接转发到群里：

```
✅ 签到成功！
👤 张三
📅 已连续签到 3 天
🎯 今日第 5 个签到
🏆 当前排名第 2 名
```

群友打「排行榜」：

```
GET https://你的域名.vercel.app/api?msg=排行榜&groupId={群ID}
```

## 说明

- 按北京时间算日期，断签后连签天数重新从 1 算。
- 不同群用 groupId 区分，互不干扰；不传 groupId 默认 default。
- 零依赖，Node 18+ 自带 fetch 调 Upstash REST 接口。
