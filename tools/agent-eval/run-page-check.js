#!/usr/bin/env node
/**
 * 语桥 Agent 页面交互检查（延续实验 9 的隔离评测方法）
 *
 * 直接读取 miniprogram/pages/agent/agent.js 原文件，在 Node 虚拟机里提供 Page / getApp / wx 替身，
 * 使用真实的 agentRuntime 与可控的模型、工具网关替身，验证页面层的：
 *   P01 空白输入不发送
 *   P02 提交锁：处理中再次发送被忽略（实验9 L08）
 *   P03 清空会话后迟到结果被丢弃（实验9 L09）
 *   P04 模型不可用时降级到规则模式并释放等待，之后仍可继续提问
 *   P05 保存计划：待确认 → 确认 → 写入成功，卡片状态与消息一致
 *   P06 保存计划：取消后不写入
 *
 * 用法：node tools/agent-eval/run-page-check.js
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const runtimeModule = require('../../miniprogram/utils/agentRuntime.js');

const PAGE_FILE = path.resolve(__dirname, '../../miniprogram/pages/agent/agent.js');
const OUT_FILE = path.resolve(__dirname, 'results', 'page-check.json');

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
async function waitFor(predicate, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < (timeoutMs || 2000)) {
    if (predicate()) return true;
    await sleep(5);
  }
  return predicate();
}
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
function setByPath(target, key, value) {
  const match = key.match(/^([A-Za-z_$][\w$]*)(?:\[(\d+)\])(?:\.([A-Za-z_$][\w$]*))?$/);
  if (!match) {
    target[key] = value;
    return;
  }
  const root = match[1];
  const index = Number(match[2]);
  const prop = match[3];
  if (!Array.isArray(target[root])) target[root] = [];
  if (prop) target[root][index][prop] = value;
  else target[root][index] = value;
}

function createGateway() {
  const state = { plans: [], pending: {}, cancelled: 0, calls: [] };
  let tokenSeq = 0;
  return {
    state,
    async handle(payload) {
      const action = payload.action;
      if (action === 'logTrace') return { ok: true, data: { saved: true } };
      if (action === 'listPlans') {
        return {
          ok: true,
          data: {
            total: state.plans.length,
            plans: state.plans.map(plan => ({ id: plan.planId, title: plan.title, focus: '中级训练', items: plan.items || [], reminder: '', createdAt: '2026-12-15' }))
          }
        };
      }
      state.calls.push(action);
      if (action === 'call') {
        if (payload.name === 'get_learning_overview') {
          return {
            ok: true,
            data: {
              user: { nickName: '小语', goal: '' },
              progress: { completed: 12, total: 120, percent: 10, stages: { '初级训练': { completed: 8, total: 20, percentage: 40 }, '中级训练': { completed: 4, total: 50, percentage: 8 }, '高级训练': { completed: 0, total: 50, percentage: 0 } } },
              checkIn: { hasCheckedIn: false, consecutiveDays: 2, totalDays: 7 },
              recentEvaluations: [],
              weakHints: ['「高级训练」完成度最低（0%），建议优先练习']
            }
          };
        }
        return { ok: true, data: { total: 0, items: [] } };
      }
      if (action === 'prepare') {
        tokenSeq += 1;
        const token = tokenSeq.toString(16).padStart(24, '0');
        const summary = runtimeModule.buildPlanSummary(payload.args || {});
        state.pending[token] = { status: 'pending', args: payload.args || {}, summary };
        return { ok: true, data: { token, summary } };
      }
      if (action === 'confirm') {
        const pending = state.pending[payload.token];
        if (!pending) return { ok: false, error: { code: 'TOKEN_NOT_FOUND', message: '确认信息已失效' } };
        if (pending.status === 'confirmed') return { ok: true, data: { alreadyConfirmed: true, planId: pending.planId, title: pending.args.title } };
        if (pending.status !== 'pending') return { ok: false, error: { code: 'TOKEN_INVALID', message: '这份计划已取消或已失效' } };
        pending.status = 'confirmed';
        pending.planId = `plan_${state.plans.length + 1}`;
        state.plans.push({ planId: pending.planId, title: pending.args.title, items: pending.args.items });
        return { ok: true, data: { planId: pending.planId, title: pending.args.title, itemsCount: pending.args.items.length, message: '计划已保存到你的计划列表' } };
      }
      if (action === 'cancel') {
        const pending = state.pending[payload.token];
        if (pending && pending.status === 'pending') {
          pending.status = 'cancelled';
          state.cancelled += 1;
        }
        return { ok: true, data: { cancelled: true } };
      }
      return { ok: false, error: { code: 'UNKNOWN_ACTION', message: '不支持的操作' } };
    }
  };
}

function createPage(env) {
  let pageDef = null;
  const wx = {
    cloud: {
      callFunction: async options => {
        if (!options || options.name !== 'agentTool') throw new Error(`未知云函数：${options && options.name}`);
        return { result: await env.gateway.handle(options.data || {}) };
      }
    },
    navigateTo() {},
    showModal(options) {
      if (env.modalConfirm === false) options.fail && options.fail();
      else options.success && options.success({ confirm: true });
    },
    createSelectorQuery() {
      return {
        in() { return this; },
        select() { return this; },
        boundingClientRect(callback) { if (callback) callback({ height: 600 }); return this; },
        exec() {}
      };
    }
  };
  const sandbox = {
    Page(definition) { pageDef = definition; },
    getApp() { return env.app; },
    require(spec) { return spec.indexOf('agentRuntime') !== -1 ? runtimeModule : {}; },
    wx,
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    Promise,
    String,
    Number,
    Object,
    Array,
    Error
  };
  vm.runInNewContext(fs.readFileSync(PAGE_FILE, 'utf8'), sandbox, { filename: 'pages/agent/agent.js' });

  const page = Object.assign({}, pageDef);
  page.data = JSON.parse(JSON.stringify(pageDef.data));
  page.setData = function setData(patch, callback) {
    Object.keys(patch || {}).forEach(key => setByPath(page.data, key, patch[key]));
    if (typeof callback === 'function') callback();
  };
  return page;
}

function createEnv() {
  const gateway = createGateway();
  const env = {
    gateway,
    modalConfirm: true,
    modelRequests: [],
    models: [],
    app: {
      async ensureSession() { return true; },
      async callAgentModel(messages) {
        env.modelRequests.push(messages);
        const handler = env.models.length ? env.models[Math.min(env.modelRequests.length - 1, env.models.length - 1)] : () => Promise.resolve({ content: '{"final":"默认回答"}' });
        return handler(messages);
      }
    }
  };
  return env;
}

function finalContent(text) {
  return { content: JSON.stringify({ thought: '整理回答', final: text }) };
}

function lastMessage(page) {
  return page.data.messages[page.data.messages.length - 1];
}

async function main() {
  const checks = [];
  function assert(condition, message) {
    if (!condition) throw new Error(message);
  }
  async function run(id, title, fn) {
    const started = Date.now();
    try {
      await fn();
      checks.push({ id, title, passed: true, durationMs: Date.now() - started });
      console.log(`✓ ${id} ${title}`);
    } catch (error) {
      checks.push({ id, title, passed: false, durationMs: Date.now() - started, error: error.message });
      console.log(`✗ ${id} ${title}\n    ${error.message}`);
    }
  }

  await run('P01', '空白输入不发送', async () => {
    const env = createEnv();
    const page = createPage(env);
    await page.onLoad();
    const before = page.data.messages.length;
    page.setData({ inputText: '   ' });
    page.sendText();
    await sleep(15);
    assert(page.data.messages.length === before, '空白输入不应产生消息');
    assert(page.data.isLoading === false, '空白输入不应进入等待状态');
    assert(env.modelRequests.length === 0, '空白输入不应调用模型');
    page.onUnload();
  });

  await run('P02', '提交锁：处理中再次发送被忽略（实验9 L08）', async () => {
    const env = createEnv();
    const pending = deferred();
    env.models = [() => pending.promise];
    const page = createPage(env);
    await page.onLoad();
    page.setData({ inputText: '你好' });
    page.sendText();
    assert(page.data.isLoading === true, '发送后应进入等待状态');
    assert(page.data.messages.length === 2, '应追加一条用户消息');
    page.setData({ inputText: '再来一条' });
    page.sendText();
    await sleep(10);
    assert(page.data.messages.length === 2, '处理中再次发送不应追加消息');
    assert(page.data.toastText.indexOf('处理中') !== -1, '重复发送应提示正在处理');
    assert(env.modelRequests.length === 1, '处理中再次发送不应触发第二次模型调用');
    pending.resolve(finalContent('你好呀'));
    await waitFor(() => !page.data.isLoading);
    assert(page.data.messages.length === 3, '完成后应追加助手消息');
    assert(lastMessage(page).content.indexOf('你好呀') !== -1, '助手消息内容应与返回一致');
    assert(lastMessage(page).mode === 'llm', '正常模型路径 mode 应为 llm');
    assert(lastMessage(page).steps.length >= 0 && Array.isArray(lastMessage(page).steps), '应生成执行过程摘要');
    page.onUnload();
  });

  await run('P03', '清空会话后迟到结果被丢弃（实验9 L09）', async () => {
    const env = createEnv();
    const pending = deferred();
    env.models = [() => pending.promise];
    const page = createPage(env);
    await page.onLoad();
    page.setData({ inputText: '第一个问题' });
    page.sendText();
    assert(page.data.isLoading === true, '发送后应进入等待状态');
    page.clearConversation();
    assert(page.data.messages.length === 1, '清空后只保留欢迎消息');
    assert(page.data.isLoading === false, '清空后应释放等待状态');
    pending.resolve(finalContent('迟到的回答'));
    await sleep(60);
    assert(page.data.messages.length === 1, '迟到的结果不应追加到消息列表');
    assert(lastMessage(page).content.indexOf('迟到的回答') === -1, '迟到的回答不应显示');
    page.onUnload();
  });

  await run('P04', '模型不可用时降级规则模式、释放等待并可继续提问', async () => {
    const env = createEnv();
    env.models = [
      () => Promise.reject(Object.assign(new Error('AI 服务尚未配置'), { code: 'MODEL_UNAVAILABLE', retryable: false })),
      () => Promise.resolve(finalContent('第二次回答'))
    ];
    const page = createPage(env);
    await page.onLoad();
    page.setData({ inputText: '查看我的打卡情况' });
    page.sendText();
    await waitFor(() => !page.data.isLoading);
    assert(page.data.isLoading === false, '降级完成后应释放等待状态');
    assert(lastMessage(page).mode === 'rule', '模型不可用时应降级为规则模式');
    assert(lastMessage(page).content.indexOf('规则模式') !== -1, '规则模式回答应明确标注');
    assert(lastMessage(page).content.indexOf('今天还没有打卡') !== -1, '规则模式应基于工具数据作答');
    page.setData({ inputText: '你好' });
    page.sendText();
    await waitFor(() => env.modelRequests.length === 2 && !page.data.isLoading);
    assert(lastMessage(page).content.indexOf('第二次回答') !== -1, '降级后应能继续正常提问');
    assert(lastMessage(page).mode === 'llm', '后续请求应恢复 llm 模式');
    page.onUnload();
  });

  await run('P05', '保存计划：待确认 → 确认 → 写入成功', async () => {
    const env = createEnv();
    env.models = [
      () => Promise.resolve({ content: JSON.stringify({ thought: '保存计划', tool: 'save_practice_plan', args: { title: '今日计划', focus: '中级训练', items: ['跟读 3 个中级词汇', '朗读 1 组语句'] } }) }),
      () => Promise.resolve(finalContent('已为你保存《今日计划》，可以开始练习了。'))
    ];
    const page = createPage(env);
    await page.onLoad();
    page.setData({ inputText: '帮我保存今天的练习计划' });
    page.sendText();
    await waitFor(() => !page.data.isLoading);
    const pendingIndex = page.data.messages.findIndex(item => item.pendingAction);
    assert(pendingIndex > 0, '应生成带 pendingAction 的待确认消息');
    assert(env.gateway.state.plans.length === 0, '确认前不应写入计划');
    assert(page.data.messages[pendingIndex].confirmState === '', '待确认卡片应可操作');
    page.confirmPending({ currentTarget: { dataset: { index: pendingIndex } } });
    await waitFor(() => env.gateway.state.plans.length === 1 && !page.data.isLoading);
    assert(page.data.messages[pendingIndex].confirmState === 'confirmed', '确认后卡片应变为已确认');
    assert(env.gateway.state.plans.length === 1, '确认后应写入 1 份计划');
    await waitFor(() => page.data.plans.length === 1);
    assert(page.data.plans.length === 1, '确认保存后“我的计划”面板应刷新出 1 条计划');
    assert(lastMessage(page).content.indexOf('已为你保存') !== -1, '确认后回答应说明已保存');
    assert(lastMessage(page).content.indexOf('不能替代') !== -1, '回答应包含免责声明');
    page.onUnload();
  });

  await run('P06', '保存计划：取消后不写入', async () => {
    const env = createEnv();
    env.models = [
      () => Promise.resolve({ content: JSON.stringify({ thought: '保存计划', tool: 'save_practice_plan', args: { title: '今日计划', focus: '中级训练', items: ['跟读 3 个中级词汇'] } }) })
    ];
    const page = createPage(env);
    await page.onLoad();
    page.setData({ inputText: '帮我保存今天的练习计划' });
    page.sendText();
    await waitFor(() => !page.data.isLoading);
    const pendingIndex = page.data.messages.findIndex(item => item.pendingAction);
    assert(pendingIndex > 0, '应生成待确认消息');
    page.cancelPending({ currentTarget: { dataset: { index: pendingIndex } } });
    await waitFor(() => env.gateway.state.cancelled === 1 && !page.data.isLoading);
    assert(page.data.messages[pendingIndex].confirmState === 'cancelled', '取消后卡片应变为已取消');
    assert(env.gateway.state.plans.length === 0, '取消后不应写入计划');
    assert(env.gateway.state.cancelled === 1, '应通知云端取消待确认令牌');
    assert(lastMessage(page).content.indexOf('已取消') !== -1, '取消后回答应明确说明未保存');
    page.onUnload();
  });

  const passed = checks.filter(item => item.passed).length;
  const summary = { total: checks.length, passed, failed: checks.length - passed };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify({ generatedAt: new Date().toISOString(), target: 'miniprogram/pages/agent/agent.js', summary, checks }, null, 2), 'utf8');
  console.log(`\n页面检查汇总：${JSON.stringify(summary)}`);
  if (summary.failed > 0) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
