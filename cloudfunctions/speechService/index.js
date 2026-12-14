const cloud = require('wx-server-sdk');
const https = require('https');
const querystring = require('querystring');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
let tokenCache = null;

function request(options, body, binary) {
  return new Promise((resolve, reject) => {
    const req = https.request(options, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        resolve(binary
          ? { statusCode: res.statusCode, headers: res.headers, buffer }
          : { statusCode: res.statusCode, text: buffer.toString('utf8') });
      });
    });
    req.setTimeout(20000, () => req.destroy(new Error('语音服务响应超时')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function getToken() {
  if (tokenCache && tokenCache.expiresAt > Date.now()) return tokenCache.value;
  const key = process.env.BAIDU_API_KEY;
  const secret = process.env.BAIDU_SECRET_KEY;
  if (!key || !secret) throw new Error('百度语音服务尚未配置');
  const path = `/oauth/2.0/token?grant_type=client_credentials&client_id=${encodeURIComponent(key)}&client_secret=${encodeURIComponent(secret)}`;
  const response = await request({ hostname: 'aip.baidubce.com', path, method: 'GET' });
  const data = JSON.parse(response.text);
  if (!data.access_token) throw new Error('百度语音服务鉴权失败，请检查 API Key 和 Secret Key');
  tokenCache = { value: data.access_token, expiresAt: Date.now() + Math.max(300, data.expires_in - 600) * 1000 };
  return tokenCache.value;
}

function normalize(text) {
  return String(text || '').toLowerCase().replace(/[\s，。！？、,.!?；;：:“”'‘’（）()]/g, '');
}

function similarity(leftText, rightText) {
  const left = normalize(leftText);
  const right = normalize(rightText);
  if (!left && !right) return 1;
  if (!left || !right) return 0;
  const matrix = Array.from({ length: left.length + 1 }, () => Array(right.length + 1).fill(0));
  for (let i = 0; i <= left.length; i += 1) matrix[i][0] = i;
  for (let j = 0; j <= right.length; j += 1) matrix[0][j] = j;
  for (let i = 1; i <= left.length; i += 1) {
    for (let j = 1; j <= right.length; j += 1) {
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1)
      );
    }
  }
  return Math.max(0, 1 - matrix[left.length][right.length] / Math.max(left.length, right.length));
}

async function recognize(fileID) {
  if (!fileID) throw new Error('缺少录音文件');
  const downloaded = await cloud.downloadFile({ fileID });
  const buffer = downloaded.fileContent;
  const token = await getToken();
  const body = JSON.stringify({
    format: 'pcm', rate: 16000, channel: 1, cuid: 'yuqiao_cloud', token,
    len: buffer.length, speech: buffer.toString('base64'), dev_pid: 1537
  });
  const response = await request({
    hostname: 'vop.baidu.com', path: '/server_api', method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
  }, body);
  const result = JSON.parse(response.text);
  if (result.err_no !== 0 || !result.result || !result.result[0]) throw new Error(result.err_msg || '未能识别语音');
  return result.result[0];
}

async function synthesize(text) {
  const value = String(text || '').trim().slice(0, 160);
  if (!value) throw new Error('没有可播放的文字');
  const token = await getToken();
  const form = querystring.stringify({ tex: value, tok: token, cuid: 'yuqiao_cloud', ctp: 1, lan: 'zh', spd: 5, pit: 5, vol: 10, per: 0, aue: 3 });
  const response = await request({
    hostname: 'tsn.baidu.com', path: '/text2audio', method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(form) }
  }, form, true);
  if (!(response.headers['content-type'] || '').includes('audio')) throw new Error('语音合成失败');
  return { success: true, audioBase64: response.buffer.toString('base64'), format: 'mp3' };
}

exports.main = async event => {
  const action = event.action || 'score';
  const fileID = String(event.voiceFilePath || '');
  try {
    if (action === 'synthesize') return await synthesize(event.text);

    const recognitionText = await recognize(fileID);
    if (action === 'recognize') {
      cloud.deleteFile({ fileList: [fileID] }).catch(() => {});
      return { success: true, text: recognitionText, recognitionText };
    }

    const referenceText = String(event.answer || event.word || '').trim();
    if (!referenceText) throw new Error('缺少参考文本');
    const ratio = similarity(recognitionText, referenceText);
    const accuracy = Math.round(ratio * 100);
    const referenceLength = normalize(referenceText).length;
    const recognizedLength = normalize(recognitionText).length;
    const lengthRatio = Math.min(referenceLength, recognizedLength) / Math.max(1, Math.max(referenceLength, recognizedLength));
    const fluency = Math.round(Math.min(100, accuracy * 0.8 + lengthRatio * 20));
    const score = Math.round(accuracy * 0.75 + fluency * 0.25);
    const feedback = score >= 90 ? '发音清晰准确，请继续保持。'
      : score >= 75 ? '整体表达不错，建议留意少量字音。'
        : score >= 60 ? '基本能够识别，建议放慢语速并分词练习。'
          : '建议先听标准发音，再逐字慢读并重新录音。';
    const dimensionScores = { accuracy, pronunciation: score, fluency, comprehension: accuracy, vocabulary: accuracy, complexity: fluency, overall: score };
    try {
      await db.collection('evaluations').add({
        data: { _openid: cloud.getWXContext().OPENID, type: 'pronunciation', referenceText, recognitionText, score, totalScore: score, dimensionScores, createTime: db.serverDate() }
      });
    } catch (error) {
      console.warn('[speechService] 评估记录保存失败', error.message);
    }
    cloud.deleteFile({ fileList: [fileID] }).catch(() => {});
    return { success: true, feedback, score, recognitionText, dimensionScores, facialRecognition: '本次未采集面部数据', pauseAnalysis: '建议保持自然语速和停顿' };
  } catch (error) {
    console.error('[speechService]', action, error);
    return { success: false, message: error.message || '语音服务暂时不可用', score: 0, recognitionText: '', dimensionScores: {} };
  }
};
