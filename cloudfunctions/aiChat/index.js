const cloud = require('wx-server-sdk');
const https = require('https');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

function postJson(url, body, headers) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const request = https.request({
      hostname: target.hostname,
      path: target.pathname + target.search,
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {})
    }, response => {
      let data = '';
      response.on('data', chunk => { data += chunk; });
      response.on('end', () => {
        try { resolve({ statusCode: response.statusCode, data: JSON.parse(data) }); }
        catch (error) { reject(new Error('AI 服务返回了无效数据')); }
      });
    });
    request.setTimeout(20000, () => request.destroy(new Error('AI 服务响应超时')));
    request.on('error', reject);
    request.end(JSON.stringify(body));
  });
}

exports.main = async (event) => {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return { success: false, message: 'AI 服务尚未配置' };

  const incoming = Array.isArray(event.messages) ? event.messages.slice(-20) : [];
  const safeMessages = incoming
    .filter(item => item && ['user', 'assistant', 'system'].includes(item.role))
    .map(item => ({ role: item.role, content: String(item.content || '').slice(0, 2000) }));
  // task=agent 时由 Agent 运行时传入系统提示词（工具协议与安全规则），其余场景保持原有康复助手提示词
  const isAgentTask = event.task === 'agent';
  const incomingSystem = isAgentTask && typeof event.system === 'string' ? event.system.trim().slice(0, 12000) : '';
  const systemPrompt = incomingSystem || '你是语桥计划的语言康复训练助手。用简洁、温和、易理解的中文回答，优先提供可执行的口语练习建议。不得声称替代医生诊断；涉及急症或明显病情变化时建议尽快就医。';
  const messages = [{ role: 'system', content: systemPrompt }].concat(safeMessages.filter(item => item.role !== 'system'));

  try {
    const response = await postJson('https://api.deepseek.com/chat/completions', {
      model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
      messages,
      temperature: isAgentTask ? 0.2 : 0.55,
      max_tokens: isAgentTask ? 900 : 800,
      stream: false
    }, { Authorization: `Bearer ${apiKey}` });
    const content = response.data && response.data.choices && response.data.choices[0] && response.data.choices[0].message && response.data.choices[0].message.content;
    if (response.statusCode !== 200 || !content) {
      console.error('[aiChat] upstream', response.statusCode, response.data && response.data.error);
      return { success: false, message: response.statusCode === 429 ? '请求较多，请稍后再试' : 'AI 服务暂时不可用' };
    }
    return { success: true, content };
  } catch (error) {
    console.error('[aiChat]', error);
    return { success: false, message: error.message || 'AI 服务暂时不可用' };
  }
};
