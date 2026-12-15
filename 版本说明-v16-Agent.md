# v16 语桥 Agent（工具调用 + 运行时 Harness）

在 v15 基础上新增内置 Agent，使《软件应用开发实践》实验 6～10 的工具调用、Agent 循环、运行时 Harness、评测与安全防护真正落到小程序业务中。

## 新增

- `miniprogram/utils/agentRuntime.js`：Agent 运行时 Harness（JSON 协议解析、工具白名单与参数 Schema、步数/工具次数/总时限/超时重试、重复调用拦截、写操作两阶段确认、输出检查、规则降级、执行 Trace）。
- `miniprogram/pages/agent/agent.*`：语桥 Agent 页面（阶段提示、执行过程折叠、确认卡片、我的计划面板、提交锁与会话版本校验）。
- `cloudfunctions/agentTool/`：云端工具网关（OPENID 鉴权、只读工具、写操作 prepare/confirm/cancel、计划列表、Trace 日志）。
- `tools/agent-eval/`：27 条运行时用例与前 6 项页面交互检查，及最近一次运行结果。
- `docs/AGENT.md`：设计、工具接口、Harness 规则、评测方法、真机验收步骤与已知限制。

## 修改

- `miniprogram/app.json`：注册 `pages/agent/agent`。
- `miniprogram/app.js`：新增 `callAgentModel`（优先 hy3，失败回退 `aiChat` 的 `task=agent`，保留 Agent 系统提示词）。
- `cloudfunctions/aiChat/index.js`：支持 `task=agent` 时使用运行时传入的系统提示词与低温度；普通 AI 学对话行为不变。
- `miniprogram/pages/ai/ai.*`：右上角新增“Agent”入口按钮；对话与状态逻辑未改动，保持与实验 9 评测基线一致。
- `miniprogram/pages/index/index.*`：首页“辅助学习”新增“语桥 Agent”入口。
- `README.md`、`docs/DEPLOYMENT.md`、`package.json`：补充部署步骤（新云函数 `agentTool`、集合与评测命令）。

## 部署

1. 微信开发者工具中上传并部署 `agentTool` 与 `aiChat`（云端安装依赖）。
2. 确认云开发控制台“AI → 生文模型”已开启 `hy3`；或给 `aiChat` 配置 `DEEPSEEK_API_KEY`。
3. 建议将 `agentTool` 超时时间调到 15～20 秒；如未自动建表，手动创建 `agent_plans`、`agent_pending_actions`、`agent_traces`。

## 验证

- `npm run validate`：`Validation passed: 336 files checked.`
- `npm test`：运行时评测 27/27 通过（100%），页面交互检查 6/6 通过。
