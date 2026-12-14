const cloud = require('wx-server-sdk');
const https = require('https');
const querystring = require('querystring');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

function request(options, body, binary) {
  return new Promise((resolve, reject) => {
    const req = https.request(options, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        resolve(binary ? { statusCode: res.statusCode, headers: res.headers, buffer } : { statusCode: res.statusCode, text: buffer.toString('utf8') });
      });
    });
    req.setTimeout(15000, () => req.destroy(new Error('语音服务响应超时')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

exports.main = async (event) => {
  const apiKey = process.env.BAIDU_API_KEY;
  const secretKey = process.env.BAIDU_SECRET_KEY;
  const text = String(event.text || '').trim().slice(0, 160);
  if (!text) return { success: false, message: '没有可播放的文字' };
  if (!apiKey || !secretKey) return { success: false, message: '语音合成服务尚未配置' };

  try {
    const tokenPath = `/oauth/2.0/token?grant_type=client_credentials&client_id=${encodeURIComponent(apiKey)}&client_secret=${encodeURIComponent(secretKey)}`;
    const tokenResponse = await request({ hostname: 'aip.baidubce.com', path: tokenPath, method: 'GET' });
    const tokenData = JSON.parse(tokenResponse.text);
    if (!tokenData.access_token) throw new Error('语音服务鉴权失败');

    const form = querystring.stringify({ tex: text, tok: tokenData.access_token, cuid: 'yuqiao_cloud', ctp: 1, lan: 'zh', spd: 5, pit: 5, vol: 10, per: 0, aue: 3 });
    const audioResponse = await request({
      hostname: 'tsn.baidu.com', path: '/text2audio', method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(form) }
    }, form, true);
    const contentType = audioResponse.headers['content-type'] || '';
    if (!contentType.includes('audio')) throw new Error('语音合成失败');
    return { success: true, audioBase64: audioResponse.buffer.toString('base64'), format: 'mp3' };
  } catch (error) {
    console.error('[speechSynthesis]', error);
    return { success: false, message: error.message || '语音合成失败' };
  }
};
