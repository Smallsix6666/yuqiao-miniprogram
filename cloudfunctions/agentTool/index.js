/**
 * 语桥计划 · Agent 云端工具网关（cloudfunctions/agentTool）
 *
 * 职责：
 * 1. 身份与权限：只信任 cloud.getWXContext().OPENID，所有数据按 _openid 隔离；
 * 2. 工具白名单与参数 Schema 校验（不信任客户端传来的工具名与参数）；
 * 3. 只读工具：get_learning_overview / search_vocabulary / search_sentences；
 * 4. 写操作两阶段确认：prepare 生成待确认令牌 → 用户在页面点击确认 → confirm 落库 agent_plans；
 *    确认令牌 5 分钟过期、仅本人可用、已确认的计划重复确认不会重复写入；
 * 5. Trace 日志：logTrace 只保存脱敏后的步骤摘要，用于评测与排查，不保存完整对话内容。
 *
 * 返回统一结构：{ ok: true, data } 或 { ok: false, error: { code, message } }
 */

const cloud = require('wx-server-sdk');
const crypto = require('crypto');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const STAGE_NAMES = ['初级训练', '中级训练', '高级训练'];
const STAGE_RULES = {
  '初级训练': { vocabulary: ['初级'], sentence: ['简单'] },
  '中级训练': { vocabulary: ['中级'], sentence: ['较简单', '中等'] },
  '高级训练': { vocabulary: ['高级'], sentence: ['较难', '困难'] }
};

const TOOL_SPECS = {
  get_learning_overview: {
    name: 'get_learning_overview',
    params: {},
    required: [],
    requiresConfirm: false
  },
  search_vocabulary: {
    name: 'search_vocabulary',
    params: {
      level: { type: 'enum', values: ['初级', '中级', '高级'] },
      keyword: { type: 'string', min: 1, max: 10 },
      limit: { type: 'integer', min: 1, max: 8 }
    },
    required: [],
    requiresConfirm: false
  },
  search_sentences: {
    name: 'search_sentences',
    params: {
      level: { type: 'enum', values: ['简单', '较简单', '中等', '较难', '困难'] },
      keyword: { type: 'string', min: 1, max: 12 },
      limit: { type: 'integer', min: 1, max: 8 }
    },
    required: [],
    requiresConfirm: false
  },
  save_practice_plan: {
    name: 'save_practice_plan',
    params: {
      title: { type: 'string', min: 1, max: 30 },
      focus: { type: 'string', min: 1, max: 60 },
      items: { type: 'stringArray', min: 1, max: 6, itemMin: 1, itemMax: 60 },
      reminder: { type: 'string', min: 1, max: 60 }
    },
    required: ['title', 'focus', 'items'],
    requiresConfirm: true
  }
};

/* ---------------------------- 通用工具函数 ---------------------------- */

function ok(data) {
  return { ok: true, data: data === undefined ? null : data };
}
function fail(code, message) {
  return { ok: false, error: { code, message } };
}
function pad(value) {
  return String(value).padStart(2, '0');
}
function chinaDate(offsetDays) {
  const offset = offsetDays || 0;
  const value = new Date(Date.now() + 8 * 60 * 60 * 1000 + offset * 86400000);
  return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
}
function formatDate(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  const date = value instanceof Date ? value : new Date(typeof value === 'number' ? value : (value && value.$date ? value.$date : NaN));
  if (isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}
function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function cleanText(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function isCollectionMissing(error) {
  const message = String((error && (error.errMsg || error.message || error.errCode)) || '');
  return /-502005|collection.*not.*exist|not exist.*collection|DATABASE_COLLECTION_NOT_EXIST/i.test(message);
}
async function ensureCollection(name) {
  try {
    if (typeof db.createCollection === 'function') await db.createCollection(name);
  } catch (error) {
    // 集合已存在时忽略
  }
}
async function withEnsure(name, task) {
  try {
    return await task();
  } catch (error) {
    if (!isCollectionMissing(error)) throw error;
    await ensureCollection(name);
    return await task();
  }
}
async function safe(promise, fallback) {
  try {
    return await promise;
  } catch (error) {
    return fallback;
  }
}

/* ---------------------------- 参数校验（服务端） ---------------------------- */

function validateArgs(spec, rawArgs) {
  function invalid(message) {
    return { ok: false, error: { code: 'INVALID_ARGUMENT', message } };
  }
  if (!spec || !spec.params) return invalid('未知的工具');
  let args = rawArgs;
  if (args === undefined || args === null) args = {};
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch (error) {
      return invalid('args 不是合法的 JSON 对象');
    }
  }
  if (typeof args !== 'object' || Array.isArray(args)) return invalid('args 必须是 JSON 对象');

  const paramNames = Object.keys(spec.params);
  for (let i = 0; i < Object.keys(args).length; i += 1) {
    const key = Object.keys(args)[i];
    if (paramNames.indexOf(key) === -1) return invalid(`参数 ${key} 不被允许`);
  }
  const required = spec.required || [];
  for (let i = 0; i < required.length; i += 1) {
    const name = required[i];
    if (args[name] === undefined || args[name] === null || args[name] === '') return invalid(`缺少必填参数 ${name}`);
  }

  const value = {};
  for (let i = 0; i < paramNames.length; i += 1) {
    const name = paramNames[i];
    if (args[name] === undefined || args[name] === null) continue;
    const rule = spec.params[name];
    const raw = args[name];
    if (rule.type === 'string') {
      if (typeof raw !== 'string') return invalid(`参数 ${name} 必须是字符串`);
      const text = cleanText(raw);
      if (text.length < rule.min || text.length > rule.max) return invalid(`参数 ${name} 长度需在 ${rule.min}-${rule.max} 字之间`);
      value[name] = text;
    } else if (rule.type === 'enum') {
      if (typeof raw !== 'string') return invalid(`参数 ${name} 必须是字符串`);
      const text = raw.trim();
      if (rule.values.indexOf(text) === -1) return invalid(`参数 ${name} 只能取：${rule.values.join('、')}`);
      value[name] = text;
    } else if (rule.type === 'integer') {
      let num = raw;
      if (typeof raw === 'string' && /^-?\d+$/.test(raw.trim())) num = Number(raw.trim());
      if (typeof num !== 'number' || !isFinite(num) || Math.floor(num) !== num) return invalid(`参数 ${name} 必须是整数`);
      if (num < rule.min || num > rule.max) return invalid(`参数 ${name} 必须在 ${rule.min} 到 ${rule.max} 之间`);
      value[name] = num;
    } else if (rule.type === 'stringArray') {
      if (!Array.isArray(raw)) return invalid(`参数 ${name} 必须是字符串数组`);
      if (raw.length < rule.min || raw.length > rule.max) return invalid(`参数 ${name} 需要 ${rule.min}-${rule.max} 项`);
      const list = [];
      for (let j = 0; j < raw.length; j += 1) {
        if (typeof raw[j] !== 'string') return invalid(`参数 ${name} 的每一项都必须是字符串`);
        const text = cleanText(raw[j]);
        if (text.length < rule.itemMin || text.length > rule.itemMax) return invalid(`参数 ${name} 的每一项长度需在 ${rule.itemMin}-${rule.itemMax} 字之间`);
        list.push(text);
      }
      value[name] = list;
    }
  }
  return { ok: true, value };
}

function buildPlanSummary(args) {
  const lines = [`计划标题：${args.title}`, `练习重点：${args.focus}`, '练习项：'];
  (args.items || []).forEach((item, index) => lines.push(`${index + 1}. ${item}`));
  if (args.reminder) lines.push(`提醒：${args.reminder}`);
  lines.push('保存位置：我的练习计划（仅本人可见）');
  return lines.join('\n');
}

/* ---------------------------- 只读工具实现 ---------------------------- */

async function getUser(openid) {
  const result = await db.collection('users').where({ _openid: openid }).limit(1).get();
  return result.data[0] || null;
}

async function getQuestionMeta(collectionName) {
  const collection = db.collection(collectionName);
  const countRes = await collection.count();
  const total = Number(countRes.total || 0);
  const tasks = [];
  for (let offset = 0; offset < total; offset += 100) {
    tasks.push(collection.field({ _id: true, level: true }).skip(offset).limit(100).get());
  }
  if (!tasks.length) return [];
  const results = await Promise.all(tasks);
  return results.reduce((items, result) => items.concat(result.data || []), []);
}

async function buildCheckIn(openid, user) {
  const stored = (user && user.checkIn) || {};
  const state = {
    lastDate: stored.lastDate || '',
    consecutiveDays: Number(stored.consecutiveDays || 0),
    totalDays: Number(stored.totalDays || 0)
  };
  if (!state.lastDate && !state.totalDays) {
    const legacy = await safe(db.collection('checkin_records').where({ _openid: openid }).orderBy('date', 'desc').limit(30).get(), { data: [] });
    const records = legacy.data || [];
    if (records.length) {
      state.lastDate = records[0].date || '';
      state.consecutiveDays = Number(records[0].consecutiveDays || 0);
      state.totalDays = Number(records[0].totalDays || records.length);
    }
  }
  const today = chinaDate(0);
  const yesterday = chinaDate(-1);
  return {
    hasCheckedIn: state.lastDate === today,
    consecutiveDays: (state.lastDate === today || state.lastDate === yesterday) ? state.consecutiveDays : 0,
    totalDays: state.totalDays
  };
}

async function getLearningOverview(args, openid, user) {
  const [progressRes, vocabularyMeta, sentenceMeta, evaluationRes, checkIn] = await Promise.all([
    safe(db.collection('user_progress').where({ _openid: openid }).limit(1).get(), { data: [] }),
    safe(getQuestionMeta('vocabulary'), []),
    safe(getQuestionMeta('sentence'), []),
    safe(db.collection('evaluations').where({ _openid: openid }).orderBy('createTime', 'desc').limit(3).get(), { data: [] }),
    buildCheckIn(openid, user)
  ]);

  const progress = progressRes.data[0] || {};
  const completedSet = new Set();
  (progress.completedQuestionIds || []).forEach(id => completedSet.add(String(id)));
  (Array.isArray(progress.completedItems) ? progress.completedItems : []).forEach(item => {
    if (item && item.questionId) completedSet.add(String(item.questionId));
  });

  function itemProgress(items) {
    const ids = Array.from(new Set((items || []).map(item => String(item._id || '')).filter(Boolean)));
    const completed = ids.filter(id => completedSet.has(id)).length;
    const total = ids.length;
    return { completed, total, percentage: total ? Math.min(100, Math.round((completed / total) * 100)) : 0 };
  }

  const stages = {};
  STAGE_NAMES.forEach(name => {
    const rule = STAGE_RULES[name];
    const items = vocabularyMeta.filter(item => rule.vocabulary.indexOf(item.level) !== -1)
      .concat(sentenceMeta.filter(item => rule.sentence.indexOf(item.level) !== -1));
    stages[name] = itemProgress(items);
  });
  const overall = itemProgress(vocabularyMeta.concat(sentenceMeta));

  const recentEvaluations = (evaluationRes.data || []).map(item => {
    const dims = item.dimensionScores || item.scores || {};
    return {
      score: Number(item.totalScore || item.averageScore || item.score || 0),
      fluency: Number(dims.fluency || 0),
      accuracy: Number(dims.accuracy || 0),
      createdAt: formatDate(item.createTime || item.createdAt)
    };
  });

  const weakHints = [];
  const rankedStages = STAGE_NAMES.map(name => Object.assign({ name }, stages[name]))
    .filter(stage => stage.total > 0)
    .sort((a, b) => a.percentage - b.percentage);
  if (rankedStages.length && rankedStages[0].percentage < 100) {
    weakHints.push(`「${rankedStages[0].name}」完成度最低（${rankedStages[0].percentage}%），建议优先练习`);
  }
  if (!checkIn.hasCheckedIn) weakHints.push('今天还没有打卡，完成练习后记得打卡');
  if (!recentEvaluations.length) {
    weakHints.push('还没有评估记录，完成一次阶段测试后能得到更准确的建议');
  } else if (recentEvaluations[0].score > 0 && recentEvaluations[0].score < 60) {
    weakHints.push(`最近一次评估 ${recentEvaluations[0].score} 分，建议从基础词汇和短句重新巩固`);
  }

  const profile = (user && user.profile) || {};
  return {
    user: {
      nickName: String((user && user.nickName) || '训练用户').slice(0, 20),
      goal: String(profile.rehabilitationGoal || '').slice(0, 100)
    },
    progress: {
      completed: overall.completed,
      total: overall.total,
      percent: overall.percentage,
      stages
    },
    checkIn,
    recentEvaluations,
    weakHints: weakHints.slice(0, 3)
  };
}

async function searchVocabulary(args) {
  const where = {};
  if (args.level) where.level = args.level;
  if (args.keyword) where.word = db.RegExp({ regexp: escapeRegExp(args.keyword), options: 'i' });
  const collection = db.collection('vocabulary');
  const query = Object.keys(where).length ? collection.where(where) : collection;
  const res = await query.field({ word: true, pronunciation: true, level: true }).limit(args.limit || 5).get();
  const items = (res.data || [])
    .map(item => ({ word: item.word || '', pronunciation: item.pronunciation || '', level: item.level || '' }))
    .filter(item => item.word);
  return { total: items.length, items };
}

async function searchSentences(args) {
  const where = {};
  if (args.level) where.level = args.level;
  if (args.keyword) where.sentence = db.RegExp({ regexp: escapeRegExp(args.keyword), options: 'i' });
  const collection = db.collection('sentence');
  const query = Object.keys(where).length ? collection.where(where) : collection;
  const res = await query.field({ topic: true, sentence: true, level: true }).limit(args.limit || 3).get();
  const items = (res.data || [])
    .map(item => ({ topic: item.topic || '', sentence: item.sentence || '', level: item.level || '' }))
    .filter(item => item.sentence);
  return { total: items.length, items };
}

const READ_TOOLS = {
  get_learning_overview: getLearningOverview,
  search_vocabulary: searchVocabulary,
  search_sentences: searchSentences
};

async function handleCall(openid, user, event) {
  const name = String((event && event.name) || '');
  const spec = TOOL_SPECS[name];
  if (!spec || spec.requiresConfirm || typeof READ_TOOLS[name] !== 'function') {
    return fail('UNKNOWN_TOOL', `工具 ${name.slice(0, 30)} 不存在或不允许调用`);
  }
  const checked = validateArgs(spec, event.args);
  if (!checked.ok) return fail(checked.error.code, checked.error.message);
  try {
    const data = await READ_TOOLS[name](checked.value, openid, user);
    return ok(data);
  } catch (error) {
    console.error('[agentTool][call]', name, error);
    if (isCollectionMissing(error)) return fail('STORAGE_NOT_READY', '题库或训练数据尚未准备好，请稍后再试');
    return fail('TOOL_ERROR', '工具执行失败，请稍后再试');
  }
}

/* ---------------------------- 写操作：两阶段确认 ---------------------------- */

async function handlePrepare(openid, event) {
  const name = String((event && event.name) || '');
  const spec = TOOL_SPECS[name];
  if (!spec || !spec.requiresConfirm) return fail('UNKNOWN_TOOL', '该工具不需要确认或不允许调用');
  const checked = validateArgs(spec, event.args);
  if (!checked.ok) return fail(checked.error.code, checked.error.message);

  const args = checked.value;
  const token = crypto.randomBytes(12).toString('hex');
  const createdAt = Date.now();
  const record = {
    _openid: openid,
    tool: name,
    args,
    summary: buildPlanSummary(args),
    status: 'pending',
    createdAt,
    expiresAt: createdAt + 5 * 60 * 1000
  };
  await withEnsure('agent_pending_actions', () => db.collection('agent_pending_actions').doc(token).set({ data: record }));
  return ok({ token, summary: record.summary, expiresAt: record.expiresAt });
}

async function handleConfirm(openid, event) {
  const token = String((event && event.token) || '');
  if (!/^[a-f0-9]{24}$/.test(token)) return fail('INVALID_TOKEN', '确认信息无效，请重新发起保存');

  let pending = null;
  try {
    const res = await db.collection('agent_pending_actions').doc(token).get();
    pending = res && res.data;
  } catch (error) {
    if (isCollectionMissing(error)) return fail('STORAGE_NOT_READY', '确认服务尚未准备好，请稍后再试');
    return fail('TOKEN_NOT_FOUND', '确认信息已失效，请重新发起保存');
  }
  if (!pending || pending._openid !== openid) return fail('TOKEN_NOT_FOUND', '确认信息已失效，请重新发起保存');
  if (pending.status === 'confirmed') {
    return ok({
      alreadyConfirmed: true,
      planId: pending.planId || '',
      title: (pending.args && pending.args.title) || '',
      message: '这份计划已经保存过了，无需重复保存'
    });
  }
  if (pending.status !== 'pending') return fail('TOKEN_INVALID', '这份计划已取消或已失效，请重新发起保存');
  if (Number(pending.expiresAt || 0) < Date.now()) {
    await withEnsure('agent_pending_actions', () => db.collection('agent_pending_actions').doc(token).update({ data: { status: 'expired' } })).catch(() => {});
    return fail('TOKEN_EXPIRED', '确认已超时（5 分钟），请重新发起保存');
  }

  const checked = validateArgs(TOOL_SPECS.save_practice_plan, pending.args);
  if (!checked.ok) return fail(checked.error.code, checked.error.message);
  const args = checked.value;
  const plan = {
    _openid: openid,
    title: args.title,
    focus: args.focus,
    items: args.items,
    reminder: args.reminder || '',
    status: 'active',
    source: 'agent',
    createdAt: db.serverDate(),
    updatedAt: db.serverDate()
  };
  const added = await withEnsure('agent_plans', () => db.collection('agent_plans').add({ data: plan }));
  await withEnsure('agent_pending_actions', () => db.collection('agent_pending_actions').doc(token).update({
    data: { status: 'confirmed', planId: added._id, confirmedAt: Date.now() }
  }));
  return ok({
    planId: added._id,
    title: plan.title,
    itemsCount: plan.items.length,
    message: '计划已保存到你的计划列表'
  });
}

async function handleCancel(openid, event) {
  const token = String((event && event.token) || '');
  if (!/^[a-f0-9]{24}$/.test(token)) return ok({ cancelled: true });
  try {
    const res = await db.collection('agent_pending_actions').doc(token).get();
    const pending = res && res.data;
    if (!pending || pending._openid !== openid) return ok({ cancelled: true });
    if (pending.status === 'confirmed') return fail('TOKEN_ALREADY_USED', '计划已经保存，无法取消');
    if (pending.status === 'pending') {
      await withEnsure('agent_pending_actions', () => db.collection('agent_pending_actions').doc(token).update({
        data: { status: 'cancelled', cancelledAt: Date.now() }
      }));
    }
    return ok({ cancelled: true });
  } catch (error) {
    return ok({ cancelled: true });
  }
}

/* ---------------------------- 计划列表（只读本人数据） ---------------------------- */

async function handleListPlans(openid) {
  try {
    const res = await withEnsure('agent_plans', () => db.collection('agent_plans')
      .where({ _openid: openid })
      .orderBy('createdAt', 'desc')
      .limit(5)
      .get());
    const plans = (res.data || []).map(item => ({
      id: item._id || '',
      title: String(item.title || '练习计划').slice(0, 30),
      focus: String(item.focus || '').slice(0, 60),
      items: (Array.isArray(item.items) ? item.items : []).slice(0, 6).map(text => String(text).slice(0, 60)),
      reminder: String(item.reminder || '').slice(0, 60),
      createdAt: formatDate(item.createdAt)
    }));
    return ok({ total: plans.length, plans });
  } catch (error) {
    console.error('[agentTool][listPlans]', error);
    if (isCollectionMissing(error)) return ok({ total: 0, plans: [] });
    return fail('TOOL_ERROR', '计划列表暂时无法读取，请稍后再试');
  }
}

/* ---------------------------- Trace 日志 ---------------------------- */

async function handleLogTrace(openid, trace) {
  if (!trace || typeof trace !== 'object') return fail('INVALID_ARGUMENT', 'trace 无效');
  const steps = (Array.isArray(trace.steps) ? trace.steps.slice(0, 12) : []).map(step => ({
    type: String((step && step.type) || '').slice(0, 16),
    name: String((step && step.name) || '').slice(0, 32),
    status: String((step && step.status) || '').slice(0, 16),
    durationMs: Math.max(0, Number(step && step.durationMs) || 0),
    summary: String((step && step.summary) || '').slice(0, 80)
  }));
  const record = {
    _openid: openid,
    traceId: String(trace.traceId || '').slice(0, 48),
    mode: trace.mode === 'rule' ? 'rule' : 'llm',
    status: String(trace.status || '').slice(0, 24),
    inputPreview: String(trace.inputPreview || '').slice(0, 60),
    durationMs: Math.max(0, Math.min(Number(trace.durationMs) || 0, 600000)),
    modelCalls: Math.max(0, Math.min(Number(trace.modelCalls) || 0, 50)),
    toolCalls: Math.max(0, Math.min(Number(trace.toolCalls) || 0, 50)),
    promptTokens: Math.max(0, Number(trace.promptTokens) || 0),
    completionTokens: Math.max(0, Number(trace.completionTokens) || 0),
    steps,
    createdAt: db.serverDate()
  };
  if (!record.traceId) return fail('INVALID_ARGUMENT', '缺少 traceId');
  await withEnsure('agent_traces', () => db.collection('agent_traces').add({ data: record }));
  return ok({ saved: true });
}

/* ---------------------------- 入口 ---------------------------- */

exports.main = async event => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return fail('UNAUTHORIZED', '登录状态无效，请重新登录后再试');
  const action = String((event && event.action) || 'call');
  try {
    if (action === 'logTrace') return await handleLogTrace(openid, event.trace);
    const user = await getUser(openid);
    if (!user) return fail('UNAUTHORIZED', '请先登录语桥计划');
    if (action === 'call') return await handleCall(openid, user, event);
    if (action === 'prepare') return await handlePrepare(openid, event);
    if (action === 'confirm') return await handleConfirm(openid, event);
    if (action === 'cancel') return await handleCancel(openid, event);
    if (action === 'listPlans') return await handleListPlans(openid);
    return fail('UNKNOWN_ACTION', '不支持的操作');
  } catch (error) {
    console.error('[agentTool]', action, error);
    if (isCollectionMissing(error)) return fail('STORAGE_NOT_READY', '数据集合尚未初始化，请稍后再试');
    return fail('INTERNAL_ERROR', '工具服务暂时不可用，请稍后再试');
  }
};
