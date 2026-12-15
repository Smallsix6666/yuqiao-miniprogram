// pages/agent/agent.js
// 语桥 Agent 页面：负责界面交互、模型适配注入与运行时事件展示。
// 控制逻辑（提交锁、会话版本校验、工具预算、确认流程）由 utils/agentRuntime.js 与 cloudfunctions/agentTool 承担。
const app = getApp();
const { createAgentRuntime } = require('../../utils/agentRuntime');

const SUGGESTIONS = [
  '根据我的进度制定今天的练习计划',
  '推荐 3 个中级词汇',
  '查看我的打卡情况',
  '我最近一次评估怎么样'
];

function formatTime(date) {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function truncateText(text, max) {
  const value = String(text === undefined || text === null ? '' : text);
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

// 把运行时步骤转换为页面展示用的标题与摘要
function summarizeSteps(steps) {
  return (steps || []).map(step => {
    const type = step.type;
    const status = step.status || 'ok';
    if (type === 'tool') {
      const label = step.label || step.name || '工具';
      const parts = [];
      if (step.confirmed) parts.push('已确认');
      if (step.resultSummary) parts.push(step.resultSummary);
      if (step.durationMs !== undefined) parts.push(`${step.durationMs}ms`);
      if (step.attempts > 1) parts.push(`尝试 ${step.attempts} 次`);
      return {
        status,
        title: status === 'ok' ? `调用工具 · ${label}` : `工具失败 · ${label}`,
        detail: truncateText(parts.join(' · '), 100)
      };
    }
    if (type === 'guard') {
      return { status: status === 'error' ? 'error' : 'ok', title: '运行检查', detail: truncateText(step.message || '', 100) };
    }
    if (type === 'confirm') {
      let title = '确认结果';
      if (status === 'pending') title = '等待确认 · 保存练习计划';
      else if (status === 'cancelled') title = '已取消保存';
      else if (status === 'error') title = '确认未完成';
      return { status, title, detail: truncateText(step.summary || step.resultSummary || '', 100) };
    }
    if (type === 'model_error') {
      return {
        status: 'error',
        title: `模型调用失败${step.attempt ? `（第 ${step.attempt} 次）` : ''}`,
        detail: truncateText(step.message || '', 100)
      };
    }
    return { status, title: type || '步骤', detail: truncateText(step.message || step.summary || '', 100) };
  });
}

Page({
  data: {
    messages: [],
    inputText: '',
    isLoading: false,
    stageText: '',
    liveSteps: [],
    scrollTop: 0,
    suggestions: SUGGESTIONS,
    plans: [],
    showPlans: false,
    showToast: false,
    toastText: ''
  },

  async onLoad() {
    this._epoch = 0;
    this._runSeq = 0;
    this._scrollTick = 0;
    this.runtime = createAgentRuntime({
      callModel: messages => app.callAgentModel(messages),
      executeTool: request => this.callToolGateway(request)
    });
    const loggedIn = await app.ensureSession();
    if (!loggedIn) {
      wx.navigateTo({ url: '/pages/login/login?targetPage=%2Fpages%2Fagent%2Fagent' });
      return;
    }
    this.setData({ messages: [this.buildWelcome()] });
    this.refreshPlans();
  },

  // 读取本人已保存的练习计划（只读，最多 5 条）
  async refreshPlans() {
    const res = await this.callToolGateway({ kind: 'plans' });
    if (res && res.ok && res.data && Array.isArray(res.data.plans)) {
      this.setData({ plans: res.data.plans });
    }
  },

  togglePlans() {
    this.setData({ showPlans: !this.data.showPlans });
  },

  onUnload() {
    // 页面卸载后到达的结果直接丢弃
    this._epoch += 1;
    this._runSeq += 1;
    if (this._toastTimer) clearTimeout(this._toastTimer);
  },

  buildWelcome() {
    return {
      id: `welcome_${Date.now()}`,
      isUser: false,
      content: '你好，我是语桥 Agent。我可以读取你的训练进度、打卡和评估记录，帮你推荐词汇、语句，或制定今日练习计划。涉及保存计划时，我一定会先征求你的确认。',
      time: formatTime(new Date()),
      steps: [],
      showSteps: false,
      status: 'completed',
      mode: 'llm',
      pendingAction: null,
      confirmState: ''
    };
  },

  onInputChange(e) {
    this.setData({ inputText: e.detail.value });
  },

  useSuggestion(e) {
    const text = e.currentTarget.dataset.text || '';
    if (!text || this.data.isLoading) return;
    this.setData({ inputText: text });
    this.sendText();
  },

  sendText() {
    const text = String(this.data.inputText || '').trim();
    if (!text) return;
    // 提交锁：处理中再次发送会被忽略，避免重复请求与乱序（实验9 的 L08/L10 修订）
    if (this.data.isLoading) {
      this.showToast('上一个任务还在处理中，请稍候');
      return;
    }
    const epoch = this._epoch;
    const runId = (this._runSeq += 1);
    const history = this.buildHistory();
    const userMessage = {
      id: `u_${Date.now()}_${runId}`,
      isUser: true,
      content: text,
      time: formatTime(new Date()),
      steps: [],
      showSteps: false,
      status: 'completed'
    };
    this.setData({
      messages: this.data.messages.concat([userMessage]),
      inputText: ''
    }, () => this.scrollToBottom());
    this.executeAgent({ message: text, history, epoch, runId });
  },

  // 统一执行入口：普通提问 / 确认保存 / 取消保存
  async executeAgent(params) {
    const { message, history, confirmedAction, rejectedAction, epoch, runId, sourceIndex } = params;
    const liveSteps = [];
    this.setData({
      isLoading: true,
      stageText: rejectedAction ? '正在取消…' : (confirmedAction ? '正在提交你的确认…' : '正在理解你的问题…'),
      liveSteps: []
    });

    let result;
    try {
      result = await this.runtime.run({
        message: message || '',
        history: history || [],
        confirmedAction: confirmedAction || null,
        rejectedAction: rejectedAction || null
      }, {
        onEvent: event => {
          if (epoch !== this._epoch || runId !== this._runSeq || !event) return;
          if (event.type === 'stage') {
            this.setData({ stageText: event.text });
          } else if (event.type === 'tool_start') {
            this.setData({ stageText: `正在${event.label || '调用工具'}…` });
          } else if (event.type === 'tool_end') {
            liveSteps.push(`${event.ok ? '✓' : '✗'} ${event.label || event.name}`);
            this.setData({ liveSteps: liveSteps.slice(-6) });
          } else if (event.type === 'notice') {
            liveSteps.push(`· ${event.text}`);
            this.setData({ liveSteps: liveSteps.slice(-6) });
          }
        }
      });
    } catch (error) {
      console.error('[Agent] run failed', error);
      result = {
        ok: false,
        status: 'error',
        mode: 'llm',
        answer: 'Agent 运行出现异常，请稍后再试。',
        steps: [],
        usage: {},
        traceId: ''
      };
    }

    // 会话已清空、页面已卸载或已有新任务：丢弃迟到结果（实验9 的 L09 修订）
    if (epoch !== this._epoch || runId !== this._runSeq) return;

    const assistantMessage = this.buildAssistantMessage(result);
    const updates = {
      messages: this.data.messages.concat([assistantMessage]),
      isLoading: false,
      stageText: '',
      liveSteps: []
    };
    if (typeof sourceIndex === 'number' && this.data.messages[sourceIndex]) {
      const confirmation = result.confirmation || {};
      let state = 'failed';
      if (result.status === 'cancelled') state = 'cancelled';
      else if (confirmation.attempted && confirmation.ok) state = 'confirmed';
      else if (confirmation.attempted && !confirmation.ok) state = 'failed';
      else if (result.status === 'completed') state = 'confirmed';
      updates[`messages[${sourceIndex}].confirmState`] = state;
    }
    this.setData(updates, () => this.scrollToBottom());
    if (result.confirmation && result.confirmation.attempted && result.confirmation.ok) {
      this.refreshPlans();
    }

    const preview = message || (confirmedAction ? `[确认保存] ${(confirmedAction.args && confirmedAction.args.title) || ''}` : '');
    this.logTrace(result, preview);
  },

  buildAssistantMessage(result) {
    return {
      id: `a_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      isUser: false,
      content: result.answer || '（Agent 没有返回内容）',
      time: formatTime(new Date()),
      steps: summarizeSteps(result.steps || []),
      showSteps: false,
      status: result.status || 'completed',
      mode: result.mode || 'llm',
      pendingAction: result.pendingAction || null,
      confirmState: '',
      traceId: result.traceId || ''
    };
  },

  toggleSteps(e) {
    const index = Number(e.currentTarget.dataset.index);
    const message = this.data.messages[index];
    if (!message) return;
    this.setData({ [`messages[${index}].showSteps`]: !message.showSteps });
  },

  confirmPending(e) {
    const index = Number(e.currentTarget.dataset.index);
    if (this.data.isLoading) {
      this.showToast('正在处理中，请稍候');
      return;
    }
    const message = this.data.messages[index];
    if (!message || !message.pendingAction || message.confirmState) return;
    const epoch = this._epoch;
    const runId = (this._runSeq += 1);
    this.setData({ [`messages[${index}].confirmState`]: 'submitting' });
    this.executeAgent({
      history: this.buildHistory(index),
      confirmedAction: message.pendingAction,
      epoch,
      runId,
      sourceIndex: index
    });
  },

  cancelPending(e) {
    const index = Number(e.currentTarget.dataset.index);
    if (this.data.isLoading) {
      this.showToast('正在处理中，请稍候');
      return;
    }
    const message = this.data.messages[index];
    if (!message || !message.pendingAction || message.confirmState) return;
    const epoch = this._epoch;
    const runId = (this._runSeq += 1);
    this.setData({ [`messages[${index}].confirmState`]: 'cancelled' });
    this.executeAgent({
      history: this.buildHistory(index),
      rejectedAction: message.pendingAction,
      epoch,
      runId
    });
  },

  clearConversation() {
    wx.showModal({
      title: '确认清空',
      content: '清空后将开始新对话，正在处理中的结果也不会再显示。',
      success: res => {
        if (!res.confirm) return;
        // 递增会话版本并释放等待：旧任务的回调结果会被丢弃
        this._epoch += 1;
        this._runSeq += 1;
        this.setData({
          messages: [this.buildWelcome()],
          inputText: '',
          isLoading: false,
          stageText: '',
          liveSteps: []
        }, () => this.scrollToBottom());
        this.showToast('对话已清空');
      }
    });
  },

  // 最近几轮对话作为上下文（只保留文本，不带执行步骤）
  buildHistory(upToIndex) {
    const end = typeof upToIndex === 'number' ? upToIndex : this.data.messages.length;
    const turns = [];
    this.data.messages.slice(0, end).forEach(item => {
      if (!item || !item.content) return;
      if (item.isUser) {
        turns.push({ role: 'user', content: String(item.content).slice(0, 300) });
        return;
      }
      if (item.status === 'cancelled' || item.status === 'rejected') return;
      turns.push({ role: 'assistant', content: String(item.content).slice(0, 400) });
    });
    return turns.slice(-8);
  },

  // 与云端工具网关通信：只发送操作类型、工具名、参数与令牌
  async callToolGateway(request) {
    const kind = request && request.kind;
    let data;
    if (kind === 'trace') data = { action: 'logTrace', trace: request.trace || {} };
    else if (kind === 'plans') data = { action: 'listPlans' };
    else if (kind === 'call') data = { action: 'call', name: request.name, args: request.args || {} };
    else if (kind === 'prepare') data = { action: 'prepare', name: request.name, args: request.args || {} };
    else if (kind === 'confirm') data = { action: 'confirm', token: request.token || '' };
    else if (kind === 'cancel') data = { action: 'cancel', token: request.token || '' };
    else return { ok: false, error: { code: 'UNKNOWN_OPERATION', message: '不支持的工具操作' } };

    try {
      const response = await wx.cloud.callFunction({ name: 'agentTool', data });
      const result = response && response.result;
      if (!result || typeof result !== 'object') {
        return { ok: false, error: { code: 'TOOL_ERROR', message: '工具服务没有返回有效数据' } };
      }
      return result;
    } catch (error) {
      const text = (error && (error.errMsg || error.message)) || '';
      const isTimeout = /timeout|timed out|超时/i.test(text);
      return {
        ok: false,
        error: {
          code: isTimeout ? 'TOOL_TIMEOUT' : 'NETWORK_ERROR',
          message: isTimeout ? '工具服务响应超时' : '工具服务连接失败，请检查网络'
        }
      };
    }
  },

  // 把一次运行的脱敏摘要写入 agent_traces，供评测与排查使用（失败不影响界面）
  logTrace(result, input) {
    if (!result || !result.traceId) return;
    const usage = result.usage || {};
    const steps = (result.steps || []).map(step => ({
      type: step.type,
      name: step.name,
      status: step.status,
      durationMs: step.durationMs || 0,
      summary: step.resultSummary || step.message || step.summary || ''
    }));
    this.callToolGateway({
      kind: 'trace',
      trace: {
        traceId: result.traceId,
        mode: result.mode,
        status: result.status,
        inputPreview: String(input || '').slice(0, 60),
        durationMs: result.durationMs || 0,
        modelCalls: usage.modelCalls || 0,
        toolCalls: usage.toolCalls || 0,
        promptTokens: usage.promptTokens || 0,
        completionTokens: usage.completionTokens || 0,
        steps
      }
    });
  },

  scrollToBottom() {
    setTimeout(() => {
      wx.createSelectorQuery().in(this).select('.chat-list').boundingClientRect(rect => {
        if (!rect) return;
        this._scrollTick = (this._scrollTick || 0) + 1;
        this.setData({ scrollTop: Math.ceil(rect.height) + 100 + this._scrollTick });
      }).exec();
    }, 80);
  },

  showToast(text) {
    this.setData({ showToast: true, toastText: text });
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.setData({ showToast: false });
    }, 2000);
  }
});
