async function synthesizeAndPlay(text, options) {
  const value = String(text || '').trim();
  if (!value) throw new Error('没有可播放的文字');
  const response = await wx.cloud.callFunction({ name: 'speechService', data: { action: 'synthesize', text: value } });
  const result = response.result || {};
  if (!result.success || !result.audioBase64) throw new Error(result.message || '发音生成失败');

  const filePath = `${wx.env.USER_DATA_PATH}/yuqiao_tts_${Date.now()}.${result.format || 'mp3'}`;
  await new Promise((resolve, reject) => wx.getFileSystemManager().writeFile({
    filePath,
    data: result.audioBase64,
    encoding: 'base64',
    success: resolve,
    fail: reject
  }));
  const audio = wx.createInnerAudioContext();
  audio.src = filePath;
  if (options && options.onPlay) audio.onPlay(options.onPlay);
  audio.onEnded(() => { if (options && options.onEnded) options.onEnded(); audio.destroy(); });
  audio.onError(error => { if (options && options.onError) options.onError(error); audio.destroy(); });
  audio.play();
  return audio;
}

module.exports = { synthesizeAndPlay };
