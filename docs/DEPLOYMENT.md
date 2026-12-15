# 部署指南

## 1. 上线前必须处理

原工程曾在客户端和源码中暴露 DeepSeek、百度语音、讯飞与图普科技凭据。即使本版本已经移除硬编码，也必须到对应平台立即作废旧凭据并生成新凭据，不能继续使用旧 Key。

当前项目已经绑定并部署到云环境 `YOUR_CLOUDBASE_ENV_ID`。如以后迁移到其他 AppID 或云环境，需要同时修改 `miniprogram/app.js` 和 `miniprogram/envList.js`，并迁移数据库、云存储、云函数配置与服务密钥。

如果登录提示 `Environment not found` / `-501000`：先点击开发者工具的“云开发”开通环境，再选择当前 AppID 的环境，并重新上传部署第 4 节列出的云函数。仅修改代码无法代替在微信后台创建云环境。

## 2. 数据库集合

创建以下集合：

| 集合 | 用途 |
| --- | --- |
| `users` | 用户资料和密码哈希 |
| `user_progress` | 已完成题目和训练进度 |
| `vocabulary` | 词汇题库 |
| `sentence` | 语句题库（注意是单数） |
| `checkin_records` | 每日打卡历史（可选；核心连续/累计统计同时保存在用户资料中） |
| `evaluations` | 语音与综合评估记录 |
| `wristband_data` | 手环数据 |
| `admin` | 管理员账号 |
| `admin_sessions` | 8 小时有效的管理员会话 |
| `agent_plans` | 语桥 Agent 经用户确认后保存的练习计划（仅本人可读，经云函数写入） |
| `agent_pending_actions` | Agent 待确认写操作令牌（5 分钟过期，一次性使用） |
| `agent_traces` | Agent 每次运行的脱敏 Trace 摘要（工具步骤、耗时、调用次数） |

`agent_plans`、`agent_pending_actions`、`agent_traces` 会在云函数首次写入时尝试自动创建；若当前云环境不允许自动建表，请先在控制台手动创建这三个集合，权限保持“仅创建者可读写”或“所有用户不可读写”（只通过 `agentTool` 云函数访问）。

题库为空时，可以导入 `docs/seed/vocabulary.json` 和 `docs/seed/sentence.json`。正式使用前应由康复专业人员审核题目、难度和措辞。

数据库权限建议：普通用户不能读取其他用户资料、进度、打卡或评估记录；题库仅允许普通用户读取；题库写入和跨用户统计只能通过已鉴权云函数执行；`admin` 与 `admin_sessions` 禁止客户端直接读写。

## 3. 云函数环境变量

在云开发控制台配置：

| 变量 | 必需 | 用途 |
| --- | --- | --- |
| `BAIDU_API_KEY` | 是 | PCM 语音识别与语音合成 |
| `BAIDU_SECRET_KEY` | 是 | 百度语音鉴权 |
| `DEEPSEEK_API_KEY` | 否 | 仅旧版 `aiChat` 兼容方案需要；新版优先使用云开发内置 AI |
| `DEEPSEEK_MODEL` | 否 | 旧版兼容方案默认 `deepseek-chat` |
| `TUPUTECH_APP_ID` | 使用表情分析时必需 | 多模态表情分析 |
| `TUPUTECH_API_KEY` | 使用表情分析时必需 | 多模态表情分析 |

这些变量只能配置在云函数运行环境，禁止再次写入前端、Git 仓库或截图。

AI 对话默认使用小程序成长计划提供的 `hy3`：进入当前环境的“AI → 生文模型”，找到该模型并开启状态开关即可。项目基础库应保持在 `3.15.1` 或更高版本。

## 4. 部署云函数

在微信开发者工具中逐个“上传并部署：云端安装依赖”：

`login`、`register`、`userProfile`、`checkIn`、`updateUserProgress`、`getStageQuestions`、`speechService`、`aiChat`、`agentTool`、`multimodalRehabEvaluation`、`receiveWristbandData`、`adminLogin`、`manageQuestions`。

新版将语音识别、发音评分和语音合并到 `speechService`，因此百度语音的 `BAIDU_API_KEY`、`BAIDU_SECRET_KEY` 只需在这一个云函数中配置一次。`checkPronunciation`、`voiceToText`、`speechSynthesis` 仅作为旧版兼容函数保留。

### 4.1 语桥 Agent 云函数 `agentTool`

- 无需新增环境变量或第三方密钥：Agent 的模型调用沿用小程序端 `wx.cloud.extend.AI` 的 `hy3`，失败时回退到已配置 `DEEPSEEK_API_KEY` 的 `aiChat`（`task=agent`）。
- `agentTool` 是独立的工具网关云函数，不调用外部网络，只访问云数据库；建议在云开发控制台把它的超时时间设为 15～20 秒（默认 3 秒在题库较大时可能偏紧）。
- 部署后可在控制台测试：`{"action":"call","name":"get_learning_overview","args":{}}`，登录用户应返回 `{ "ok": true, "data": {...} }`；未登录用户应返回 `UNAUTHORIZED`。
- 新增代码与评测说明见 [AGENT.md](AGENT.md)。

`getToken` 仅保留为旧版本兼容入口，已经弃用。

## 5. 初始化管理员

在 `admin` 集合创建一条临时记录：

```json
{
  "username": "your_admin_name",
  "password": "one-time-strong-password",
  "role": "admin"
}
```

首次成功登录后，云函数会生成 `passwordHash` 并删除明文 `password`。随后在控制台确认迁移已完成。管理员会话绑定微信 OpenID，8 小时后自动失效。

## 6. 微信后台配置

- 声明并审核麦克风、相机和蓝牙相关隐私用途。
- AI、语音与表情请求由云函数发出，不需要把第三方 API 域名加入小程序前端 request 合法域名。
- `web-view` 打开 Bilibili 仍受微信业务域名和平台规则限制。正式产品建议将已获得授权的视频上传到云存储并改用原生 `<video>`，不要依赖外部网页播放器。

## 7. 发布前验收

- 新用户注册、退出、再次登录；旧账号首次登录后的密码迁移。
- 微信快捷登录、头像选择、昵称填写与会话恢复；新资料应同步显示在首页、AI 对话和个人中心。
- 资料头像上传、昵称/目标保存、密码修改。
- 打卡在北京时间跨日时的连续天数、累计天数、重复点击幂等性与成功动画。
- 词汇/语句 PCM 录音、识别文本、评分、报告持久化。
- AI 连续对话、语音输入、回复朗读；缺少环境变量时应显示可理解错误。
- 空题库、网络中断、拒绝麦克风/相机/蓝牙权限时不崩溃。
- 管理员会话过期后，题库增删改查全部被云端拒绝。
- iPhone/Android 真机的安全区、字体放大、低网速与弱蓝牙环境。

### 词汇图片与录音说明

- `vocabulary` 集合中的原配图字段为 `imageFileID`。程序会兼容云存储 fileID、HTTPS 地址、`/images/...` 路径和单独的本地文件名，并将云文件 ID 转换成临时访问地址。更换云环境时，必须同时迁移云存储文件，不能只导入数据库记录。
- 录音首次使用会在用户点击按钮后申请麦克风权限。还需要在微信公众平台的《用户隐私保护指引》中声明麦克风用途。
- 录音和权限必须以手机“预览/真机调试”结果为准，开发者工具模拟器可能无法稳定使用电脑麦克风。
- 发音评分依赖 `checkPronunciation` 云函数，以及云函数环境变量 `BAIDU_API_KEY`、`BAIDU_SECRET_KEY`。没有配置时仍可录音，但无法完成语音识别评分。

## 8. 自动校验

```bash
npm run validate
```

脚本会检查 JavaScript/JSON 语法、WXML 标签、路由文件和本地图片引用。它不能替代微信开发者工具编译、云函数联调和真机测试。
