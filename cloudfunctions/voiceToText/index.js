const cloud = require('wx-server-sdk');
const https = require('https');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
let tokenCache = null;

function request(options, body) {
  return new Promise((resolve, reject) => {
    const req = https.request(options, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.setTimeout(15000, () => req.destroy(new Error('语音服务响应超时')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function getToken() {
  if (tokenCache && tokenCache.expiresAt > Date.now()) return tokenCache.value;
  const key = process.env.BAIDU_API_KEY;
  const secret = process.env.BAIDU_SECRET_KEY;
  if (!key || !secret) throw new Error('语音识别服务尚未配置');
  const path = `/oauth/2.0/token?grant_type=client_credentials&client_id=${encodeURIComponent(key)}&client_secret=${encodeURIComponent(secret)}`;
  const data = JSON.parse(await request({ hostname: 'aip.baidubce.com', path, method: 'GET' }));
  if (!data.access_token) throw new Error('语音服务鉴权失败');
  tokenCache = { value: data.access_token, expiresAt: Date.now() + Math.max(300, data.expires_in - 600) * 1000 };
  return tokenCache.value;
}

exports.main = async (event) => {
  const fileID = String(event.voiceFilePath || '');
  if (!fileID) return { success: false, message: '缺少录音文件' };
  try {
    const downloaded = await cloud.downloadFile({ fileID });
    const buffer = downloaded.fileContent;
    const token = await getToken();
    const body = JSON.stringify({ format: 'pcm', rate: 16000, channel: 1, cuid: 'yuqiao_cloud', token, len: buffer.length, speech: buffer.toString('base64'), dev_pid: 1537 });
    const result = JSON.parse(await request({ hostname: 'vop.baidu.com', path: '/server_api', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, body));
    if (result.err_no !== 0 || !result.result || !result.result[0]) throw new Error(result.err_msg || '未能识别语音');
    cloud.deleteFile({ fileList: [fileID] }).catch(() => {});
    return { success: true, text: result.result[0], recognitionText: result.result[0] };
  } catch (error) {
    console.error('[voiceToText]', error);
    return { success: false, text: '', message: error.message || '语音识别失败' };
  }
};
