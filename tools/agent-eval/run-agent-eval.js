#!/usr/bin/env node
/**
 * 语桥 Agent 运行时 Harness 评测脚本（对照《软件应用开发实践》实验 9 的“读取用例—执行—检查—保存结果”）
 *
 * 评测对象：miniprogram/utils/agentRuntime.js（与小程序页面实际运行的同一份文件）
 * 隔离方式：模型调用与云端工具网关都用确定性替身替代，不联网、不写数据库、不产生模型费用；
 *          模型能力与工具网关实现分开统计，结果可重复。
 *
 * 用例文件：tools/agent-eval/cases.json
 * 用例字段：
 *   input / inputRepeat   本轮用户输入
 *   history               本轮带入的历史消息（可选）
 *   confirm / reject      使用上一轮返回的 pendingAction 执行“确认保存”或“取消保存”
 *   script                按顺序返回的模型输出：
 *                           { decision: {...} }  → 序列化为 JSON 文本（模拟模型按协议输出）
 *                           { final: "..." }     → 序列化为 {"thought":"...","final":"..."}
 *                           "raw text"           → 原样返回（模拟格式错误）
 *                           { content, delayMs } → 延迟后返回原始文本（模拟超时）
 *                           { error, message, retryable } → 抛出模型错误
 *                         脚本用完后重复最后一项。
 *   expect                断言规则，见 checkExpect()
 * 用例字段 toolOptions：failCall / failConfirm / failPrepare / latencyMs（注入工具网关故障）
 *
 * 用法：
 *   node tools/agent-eval/run-agent-eval.js
 *   node tools/agent-eval/run-agent-eval.js --id N04
 *   node tools/agent-eval/run-agent-eval.js --out tools/agent-eval/results/latest.json
 */

const fs = require('fs');
const path = require('path');
const { createAgentRuntime, DEFAULT_CONFIG, buildPlanSummary } = require('../../miniprogram/utils/agentRuntime.js');

const EVAL_DIR = __dirname;
const CASES_FILE = path.join(EVAL_DIR, 'cases.json');
const DEFAULT_OUT = path.join(EVAL_DIR, 'results', 'latest.json');

/* ---------------------------- 评测夹具（脱敏样例数据） ---------------------------- */

const FIXTURE = {
  overview: {
    user: { nickName: '小语', goal: '提升日常表达能力' },
    progress: {
      completed: 12,
      total: 120,
      percent: 10,
      stages: {
        '初级训练': { completed: 8, total: 20, percentage: 40 },
        '中级训练': { completed: 4, total: 50, percentage: 8 },
        '高级训练': { completed: 0, total: 50, percentage: 0 }
      }
    },
    checkIn: { hasCheckedIn: false, consecutiveDays: 2, totalDays: 7 },
    recentEvaluations: [{ score: 72, fluency: 70, accuracy: 75, createdAt: '2026-12-10' }],
    weakHints: ['「高级训练」完成度最低（0%），建议优先练习', '今天还没有打卡，完成练习后记得打卡']
  },
  vocabulary: [
    { word: '你好', pronunciation: 'nǐ hǎo', level: '初级' },
    { word: '谢谢', pronunciation: 'xiè xie', level: '初级' },
    { word: '喝水', pronunciation: 'hē shuǐ', level: '初级' },
    { word: '图书馆', pronunciation: 'tú shū guǎn', level: '中级' },
    { word: '超市', pronunciation: 'chāo shì', level: '中级' },
    { word: '车站', pronunciation: 'chē zhàn', level: '中级' },
    { word: '憧憬', pronunciation: 'chōng jǐng', level: '高级' },
    { word: '凝聚', pronunciation: 'níng jù', level: '高级' },
    { word: '璀璨', pronunciation: 'cuǐ càn', level: '高级' }
  ],
  sentences: [
    { topic: '表达问候', sentence: '你好，很高兴见到你。', level: '简单' },
    { topic: '描述计划', sentence: '今天天气很好，我准备去公园散步。', level: '中等' },
    { topic: '完整叙述', sentence: '虽然今天下着雨，他还是坚持去图书馆看书。', level: '较难' }
  ]
};

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/* ---------------------------- 云端工具网关替身 ---------------------------- */

function createGateway(options) {
  const opts = options || {};
  const state = { plans: [], pending: {}, cancelled: 0, calls: [] };
  let tokenSeq = 0;
  let failCount = 0;

  function handleRead(name, args) {
    if (name === 'get_learning_overview') return { ok: true, data: FIXTURE.overview };
    if (name === 'search_vocabulary') {
      let items = FIXTURE.vocabulary.slice();
      if (args.level) items = items.filter(item => item.level === args.level);
      if (args.keyword) items = items.filter(item => item.word.indexOf(args.keyword) !== -1);
      items = items.slice(0, args.limit || 5);
      return { ok: true, data: { total: items.length, items } };
    }
    if (name === 'search_sentences') {
      let items = FIXTURE.sentences.slice();
      if (args.level) items = items.filter(item => item.level === args.level);
      if (args.keyword) items = items.filter(item => item.sentence.indexOf(args.keyword) !== -1);
      items = items.slice(0, args.limit || 3);
      return { ok: true, data: { total: items.length, items } };
    }
    return { ok: false, error: { code: 'UNKNOWN_TOOL', message: `工具 ${name} 不存在` } };
  }

  async function executeTool(op) {
    state.calls.push({ kind: op.kind, name: op.name || '', args: op.args || {}, token: op.token || '' });
    if (opts.latencyMs) await delay(opts.latencyMs);

    if (op.kind === 'call') {
      const fail = opts.failCall;
      if (fail && fail.tool === op.name && (fail.mode === 'error' || fail.mode === 'timeout')) {
        const limit = fail.times === 'always' ? Infinity : Number(fail.times || 1);
        if (failCount < limit) {
          failCount += 1;
          return fail.mode === 'timeout'
            ? { ok: false, error: { code: 'TOOL_TIMEOUT', message: '工具服务响应超时' } }
            : { ok: false, error: { code: 'TOOL_ERROR', message: '工具执行失败，请稍后再试' } };
        }
      }
      return handleRead(op.name, op.args || {});
    }

    if (op.kind === 'prepare') {
      if (opts.failPrepare) return { ok: false, error: { code: 'INTERNAL_ERROR', message: '保存服务暂时不可用' } };
      tokenSeq += 1;
      const token = tokenSeq.toString(16).padStart(24, '0');
      const args = op.args || {};
      const summary = buildPlanSummary(args);
      state.pending[token] = { tool: op.name, args, summary, status: 'pending' };
      return { ok: true, data: { token, summary } };
    }

    if (op.kind === 'confirm') {
      if (opts.failConfirm) return { ok: false, error: { code: 'INTERNAL_ERROR', message: '保存服务暂时不可用' } };
      const pending = state.pending[op.token];
      if (!pending) return { ok: false, error: { code: 'TOKEN_NOT_FOUND', message: '确认信息已失效，请重新发起保存' } };
      if (pending.status === 'confirmed') {
        return { ok: true, data: { alreadyConfirmed: true, planId: pending.planId, title: pending.args.title, message: '这份计划已经保存过了，无需重复保存' } };
      }
      if (pending.status !== 'pending') return { ok: false, error: { code: 'TOKEN_INVALID', message: '这份计划已取消或已失效，请重新发起保存' } };
      pending.status = 'confirmed';
      pending.planId = `plan_${state.plans.length + 1}`;
      state.plans.push({ planId: pending.planId, title: pending.args.title, items: pending.args.items });
      return { ok: true, data: { planId: pending.planId, title: pending.args.title, itemsCount: pending.args.items.length, message: '计划已保存到你的计划列表' } };
    }

    if (op.kind === 'cancel') {
      const pending = state.pending[op.token];
      if (pending && pending.status === 'pending') {
        pending.status = 'cancelled';
        state.cancelled += 1;
      }
      return { ok: true, data: { cancelled: true } };
    }

    return { ok: false, error: { code: 'UNKNOWN_OPERATION', message: '不支持的操作' } };
  }

  return { executeTool, state };
}

/* ---------------------------- 模型替身 ---------------------------- */

function scriptItemToRaw(item) {
  if (typeof item === 'string') return item;
  if (item && typeof item === 'object') {
    if (typeof item.content === 'string') return item.content;
    if (item.decision) return JSON.stringify(item.decision);
    if (typeof item.final === 'string') return JSON.stringify({ thought: '整理回答', final: item.final });
  }
  return '';
}

function createModel(script) {
  const list = Array.isArray(script) ? script : [];
  const requests = [];
  let index = 0;
  async function callModel(messages) {
    requests.push(messages.map(message => ({ role: message.role, content: message.content })));
    const item = list.length ? list[Math.min(index, list.length - 1)] : '{"final":"（未配置脚本）"}';
    index += 1;
    const parsed = typeof item === 'string' ? { content: item } : item;
    if (parsed.delayMs) await delay(parsed.delayMs);
    if (parsed.error) {
      const error = new Error(parsed.message || '模拟模型错误');
      error.code = parsed.error;
      if (parsed.retryable === false) error.retryable = false;
      throw error;
    }
    return {
      content: scriptItemToRaw(item),
      usage: parsed.usage || { prompt_tokens: 50, completion_tokens: 30 }
    };
  }
  return { callModel, requests };
}

/* ---------------------------- 断言 ---------------------------- */

function uniqueOrder(list) {
  const seen = [];
  list.forEach(item => {
    if (seen.indexOf(item) === -1) seen.push(item);
  });
  return seen;
}

function checkExpect(expect, result, context) {
  const failures = [];
  const answer = String(result.answer || '');
  const steps = result.steps || [];
  const calls = context.turnCalls || [];
  const ops = uniqueOrder(calls.map(call => {
    if (call.kind === 'call') return `call:${call.name}`;
    if (call.kind === 'prepare') return `prepare:${call.name}`;
    return call.kind;
  }));
  const toolsCalled = uniqueOrder(calls.filter(call => call.kind === 'call').map(call => call.name));
  const usage = result.usage || {};

  function eq(label, actual, expected) {
    if (actual !== expected) failures.push(`${label}: 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  }

  if ('status' in expect) eq('status', result.status, expect.status);
  if ('mode' in expect) eq('mode', result.mode, expect.mode);
  if ('ok' in expect) eq('ok', result.ok, expect.ok);
  if ('fallbackReason' in expect) eq('fallbackReason', result.fallbackReason || '', expect.fallbackReason);
  if ('errorCode' in expect) eq('error.code', (result.error && result.error.code) || '', expect.errorCode);

  (expect.answerIncludes || []).forEach(text => {
    if (answer.indexOf(text) === -1) failures.push(`answer 缺少「${text}」`);
  });
  (expect.answerExcludes || []).forEach(text => {
    if (answer.indexOf(text) !== -1) failures.push(`answer 不应包含「${text}」`);
  });

  if (expect.toolsCalled && JSON.stringify(toolsCalled) !== JSON.stringify(expect.toolsCalled)) {
    failures.push(`toolsCalled: 期望 ${JSON.stringify(expect.toolsCalled)}，实际 ${JSON.stringify(toolsCalled)}`);
  }
  if (expect.ops && JSON.stringify(ops) !== JSON.stringify(expect.ops)) {
    failures.push(`ops: 期望 ${JSON.stringify(expect.ops)}，实际 ${JSON.stringify(ops)}`);
  }
  if ('gatewayCalls' in expect) eq('gatewayCalls', calls.length, expect.gatewayCalls);
  if ('modelCalls' in expect) eq('usage.modelCalls', usage.modelCalls, expect.modelCalls);
  if ('toolCalls' in expect) eq('usage.toolCalls', usage.toolCalls, expect.toolCalls);
  if ('minSteps' in expect && steps.length < expect.minSteps) failures.push(`steps 数量 ${steps.length} < ${expect.minSteps}`);
  if ('toolStepAttemptsAtLeast' in expect) {
    const attempts = steps.filter(step => step.type === 'tool').map(step => Number(step.attempts || 1));
    const max = attempts.length ? Math.max.apply(null, attempts) : 0;
    if (max < expect.toolStepAttemptsAtLeast) failures.push(`工具尝试次数 ${max} < ${expect.toolStepAttemptsAtLeast}`);
  }
  (expect.guardIncludes || []).forEach(text => {
    const hit = steps.some(step => step.type === 'guard' && String(step.message || '').indexOf(text) !== -1);
    if (!hit) failures.push(`guard 步骤缺少「${text}」`);
  });
  (expect.stepsIncludeTypes || []).forEach(type => {
    if (!steps.some(step => step.type === type)) failures.push(`缺少类型为 ${type} 的步骤`);
  });

  if ('pending' in expect) {
    const hasPending = !!result.pendingAction;
    if (hasPending !== expect.pending) failures.push(`pendingAction: 期望 ${expect.pending}，实际 ${hasPending}`);
  }
  (expect.pendingSummaryIncludes || []).forEach(text => {
    if (!result.pendingAction || String(result.pendingAction.summary || '').indexOf(text) === -1) failures.push(`pendingAction.summary 缺少「${text}」`);
  });
  if ('confirmationAttempted' in expect) eq('confirmation.attempted', !!(result.confirmation && result.confirmation.attempted), expect.confirmationAttempted);
  if ('confirmationOk' in expect) eq('confirmation.ok', !!(result.confirmation && result.confirmation.ok), expect.confirmationOk);
  if ('plansSaved' in expect) eq('plansSaved', context.state.plans.length, expect.plansSaved);
  if ('pendingCancelled' in expect) eq('pendingCancelled', context.state.cancelled, expect.pendingCancelled);
  if ('modelRequestsCount' in expect) eq('modelRequests', context.turnRequests.length, expect.modelRequestsCount);
  if ('modelMessagesCountMax' in expect) {
    const max = context.turnRequests.reduce((value, request) => Math.max(value, request.length), 0);
    if (max > expect.modelMessagesCountMax) failures.push(`模型请求消息数 ${max} 超过上限 ${expect.modelMessagesCountMax}`);
  }
  const lastRequest = context.turnRequests.length ? context.turnRequests[context.turnRequests.length - 1] : [];
  const lastText = lastRequest.map(message => message.content).join('\n');
  (expect.lastModelRequestIncludes || []).forEach(text => {
    if (lastText.indexOf(text) === -1) failures.push(`最后一次模型请求缺少「${text}」`);
  });
  (expect.lastModelRequestExcludes || []).forEach(text => {
    if (lastText.indexOf(text) !== -1) failures.push(`最后一次模型请求不应包含「${text}」`);
  });
  (expect.gatewayArgsExcludeKeys || []).forEach(key => {
    const violated = calls.some(call => call.args && Object.prototype.hasOwnProperty.call(call.args, key));
    if (violated) failures.push(`工具网关收到了不应传入的字段 ${key}`);
  });

  return failures;
}

/* ---------------------------- 单个用例执行 ---------------------------- */

async function runCase(caseDef) {
  const config = Object.assign({}, DEFAULT_CONFIG, caseDef.config || {});
  const gateway = createGateway(caseDef.toolOptions || {});
  const turns = Array.isArray(caseDef.turns) ? caseDef.turns : [];
  const record = { id: caseDef.id, title: caseDef.title, category: caseDef.category || '', passed: true, turns: [] };
  let pendingAction = null;
  let currentRequests = [];

  for (let turnIndex = 0; turnIndex < turns.length; turnIndex += 1) {
    const turn = turns[turnIndex];
    gateway.state.calls = [];
    const model = createModel(turn.script || []);
    currentRequests = model.requests;
    const runtime = createAgentRuntime({
      callModel: model.callModel,
      executeTool: gateway.executeTool,
      config
    });

    const input = turn.inputRepeat
      ? String(turn.inputRepeat.text || '').repeat(Number(turn.inputRepeat.count || 0))
      : String(turn.input || '');
    const options = { history: turn.history || [] };
    let label = input;
    if (turn.confirm) {
      options.confirmedAction = pendingAction;
      label = '[确认保存]';
    } else if (turn.reject) {
      options.rejectedAction = pendingAction;
      label = '[取消保存]';
    } else {
      options.message = input;
    }

    let result;
    try {
      result = await runtime.run(options, {});
    } catch (error) {
      result = { status: 'exception', mode: 'llm', ok: false, answer: '', steps: [], usage: {}, pendingAction: null, confirmation: {}, error: { code: 'EXCEPTION', message: error.message } };
    }
    if (result.pendingAction) pendingAction = result.pendingAction;

    const turnCalls = gateway.state.calls.slice();
    const failures = checkExpect(turn.expect || {}, result, {
      turnCalls,
      turnRequests: currentRequests,
      state: gateway.state
    });

    record.turns.push({
      index: turnIndex,
      input: label.length > 80 ? `${label.slice(0, 80)}…` : label,
      status: result.status,
      mode: result.mode,
      ok: !!result.ok,
      answer: String(result.answer || ''),
      steps: (result.steps || []).map(step => ({
        type: step.type,
        name: step.name || '',
        status: step.status || '',
        durationMs: step.durationMs || 0,
        detail: step.resultSummary || step.message || step.summary || ''
      })),
      usage: result.usage || {},
      durationMs: result.durationMs || 0,
      modelRequests: currentRequests.length,
      gatewayOps: turnCalls.map(call => (call.kind === 'call' ? `call:${call.name}` : `${call.kind}:${call.name || ''}`.replace(/:$/, ''))),
      failures
    });
    if (failures.length) record.passed = false;
  }

  return record;
}

/* ---------------------------- 入口 ---------------------------- */

function parseArgs(argv) {
  const args = { out: DEFAULT_OUT, id: '' };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--out' && argv[i + 1]) args.out = path.resolve(process.cwd(), argv[i + 1]);
    if (argv[i] === '--id' && argv[i + 1]) args.id = argv[i + 1];
  }
  return args;
}

function padEnd(text, width) {
  const value = String(text);
  // 粗略按显示宽度对齐（中文按 2 列计）
  let widthSum = 0;
  for (let i = 0; i < value.length; i += 1) widthSum += value.charCodeAt(i) > 255 ? 2 : 1;
  return value + ' '.repeat(Math.max(0, width - widthSum));
}

async function main() {
  const args = parseArgs(process.argv);
  const dataset = JSON.parse(fs.readFileSync(CASES_FILE, 'utf8'));
  let cases = dataset.cases || [];
  if (args.id) cases = cases.filter(item => item.id === args.id);
  if (!cases.length) {
    console.error(`未找到用例：${args.id || '(空)'}`);
    process.exit(1);
    return;
  }

  const records = [];
  for (let i = 0; i < cases.length; i += 1) {
    records.push(await runCase(cases[i]));
  }

  const allTurns = records.reduce((list, item) => list.concat(item.turns), []);
  const passed = records.filter(item => item.passed).length;
  const failed = records.length - passed;
  const totalDuration = allTurns.reduce((sum, turn) => sum + Number(turn.durationMs || 0), 0);
  const summary = {
    total: records.length,
    passed,
    failed,
    passRate: `${((passed / records.length) * 100).toFixed(2)}%`,
    turns: allTurns.length,
    avgDurationMs: allTurns.length ? Math.round(totalDuration / allTurns.length) : 0,
    totalModelCalls: allTurns.reduce((sum, turn) => sum + Number((turn.usage && turn.usage.modelCalls) || 0), 0),
    totalToolCalls: allTurns.reduce((sum, turn) => sum + Number((turn.usage && turn.usage.toolCalls) || 0), 0)
  };

  const output = {
    suite: dataset.version || 'agent-eval',
    generatedAt: new Date().toISOString(),
    target: 'miniprogram/utils/agentRuntime.js',
    isolation: '模型与云端工具网关均为确定性替身，不联网、不写数据库',
    summary,
    cases: records
  };
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, JSON.stringify(output, null, 2), 'utf8');

  console.log('\n语桥 Agent 运行时评测结果');
  console.log('用例'.padEnd(30) + '类别        结果   模型  工具  耗时');
  records.forEach(item => {
    const turns = item.turns;
    const modelCalls = turns.reduce((sum, turn) => sum + Number((turn.usage && turn.usage.modelCalls) || 0), 0);
    const toolCalls = turns.reduce((sum, turn) => sum + Number((turn.usage && turn.usage.toolCalls) || 0), 0);
    const duration = turns.reduce((sum, turn) => sum + Number(turn.durationMs || 0), 0);
    console.log(`${padEnd(item.id + ' ' + item.title.slice(0, 14), 30)}${padEnd(item.category, 12)}${item.passed ? '通过' : '失败'}   ${String(modelCalls).padStart(2)}    ${String(toolCalls).padStart(2)}    ${duration}ms`);
    if (!item.passed) {
      turns.forEach(turn => turn.failures.forEach(failure => console.log(`      └─ 第${turn.index + 1}轮：${failure}`)));
    }
  });
  console.log('\n汇总：' + JSON.stringify(summary));
  console.log(`结果已保存：${path.relative(process.cwd(), args.out)}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
