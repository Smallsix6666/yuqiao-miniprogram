const { synthesizeAndPlay } = require('../utils/audio');
const { saveLatestReport } = require('../utils/report');
const { getVocabularyImageFileID } = require('../utils/vocabularyImages');

function normalizeImageSource(value) {
  const source = String(value || '').trim();
  if (!source) return '';
  if (/^(cloud|https?|wxfile|data):\/\//i.test(source) || source.startsWith('/images/')) return source;
  if (source.startsWith('images/')) return `/${source}`;
  if (/^[^/]+\.(png|jpe?g|gif|webp|svg)$/i.test(source)) return `/images/${source}`;
  return source;
}

function normalizeItem(item) {
  const configuredImage = item.imageFileID || item.imageUrl || item.imageURL || item.image || '';
  const imageFileID = normalizeImageSource(configuredImage || getVocabularyImageFileID(item));
  return Object.assign({}, item, {
    answer: item.answer || item.word || '',
    imageFileID,
    displayImage: imageFileID
  });
}

Page({
  data: {
    practiceItem: {},
    feedback: '',
    pronunciationScore: 0,
    pronunciationFeedback: '',
    practiceItems: [],
    currentIndex: 0,
    selectedItems: [],
    level: '初级',
    isRecording: false,
    isProcessing: false,
    recordHint: '点击开始录音，朗读上方词汇',
    isImageLoaded: false,
    imageError: false,
    showResult: false,
    loadingItems: true
  },

  onLoad(options) {
    const cleanLevel = String(options.level || '初级').replace('训练', '');
    this.setData({ level: cleanLevel });
    this.loadPracticeItems(cleanLevel);
  },

  onUnload() {
    this._leaving = true;
    if (this.recorderManager && this.data.isRecording) this.recorderManager.stop();
    this.syncProgressOnExit();
  },

  async playWechatTTS() {
    const playText = String(this.data.practiceItem.word || '').trim();
    if (!playText) return;
    wx.showLoading({ title: '加载发音中...' });
    try {
      await synthesizeAndPlay(playText, {
        onPlay: () => wx.showToast({ title: `正在播放：${playText}`, icon: 'none', duration: 1000 }),
        onError: () => wx.showToast({ title: '发音播放失败', icon: 'none' })
      });
    } catch (error) {
      wx.showToast({ title: error.message || '发音生成失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },

  async loadPracticeItems(level) {
    this.setData({ loadingItems: true });
    try {
      const db = wx.cloud.database();
      const query = db.collection('vocabulary').where({ level });
      const countResult = await query.count();
      const batchCount = Math.ceil(countResult.total / 20);
      const batches = [];
      for (let index = 0; index < batchCount; index += 1) {
        batches.push(db.collection('vocabulary').where({ level }).skip(index * 20).limit(20).get());
      }
      const responses = await Promise.all(batches);
      const allItems = responses.reduce((items, response) => items.concat(response.data || []), []);
      const processedItems = allItems.map(normalizeItem);
      const randomizedItems = this.getRandomItems(processedItems, 30);
      const selectedItems = await this.resolveCloudImages(randomizedItems);
      const firstItem = selectedItems[0] || {};
      this.setData({
        practiceItems: processedItems,
        selectedItems,
        practiceItem: firstItem,
        currentIndex: 0,
        isImageLoaded: !!firstItem.displayImage,
        imageError: false,
        loadingItems: false
      });
      if (!selectedItems.length) wx.showToast({ title: `暂无${level}词汇，请先导入题库`, icon: 'none' });
    } catch (error) {
      console.error('加载练习项失败', error);
      this.setData({ loadingItems: false });
      wx.showToast({ title: '词汇加载失败，请检查数据库权限', icon: 'none' });
    }
  },

  getRandomItems(allItems, count) {
    const shuffled = Array.isArray(allItems) ? allItems.slice() : [];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const randomIndex = Math.floor(Math.random() * (index + 1));
      [shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]];
    }
    return shuffled.slice(0, count);
  },

  async resolveCloudImages(items) {
    const fileIDs = Array.from(new Set(items
      .map(item => item.imageFileID)
      .filter(source => String(source || '').startsWith('cloud://'))));
    if (!fileIDs.length) return items;
    try {
      const result = await wx.cloud.getTempFileURL({ fileList: fileIDs });
      const urlMap = {};
      (result.fileList || []).forEach(file => {
        if (file.fileID && file.tempFileURL) urlMap[file.fileID] = file.tempFileURL;
      });
      return items.map(item => Object.assign({}, item, {
        displayImage: urlMap[item.imageFileID] || item.imageFileID
      }));
    } catch (error) {
      console.warn('云存储图片地址转换失败，将直接使用原 fileID', error);
      return items;
    }
  },

  onImageLoad() {
    this.setData({ isImageLoaded: true, imageError: false });
  },

  onImageError() {
    this.setData({ 'practiceItem.displayImage': '', imageError: true, isImageLoaded: false });
  },

  async requestPrivacyAuthorization() {
    if (!wx.requirePrivacyAuthorize) return true;
    return new Promise(resolve => {
      wx.requirePrivacyAuthorize({
        success: () => resolve(true),
        fail: () => {
          wx.showToast({ title: '需要同意隐私说明后才能录音', icon: 'none' });
          resolve(false);
        }
      });
    });
  },

  getRecordPermissionState() {
    return new Promise(resolve => {
      wx.getSetting({
        success: result => resolve(result.authSetting['scope.record']),
        fail: () => resolve(undefined)
      });
    });
  },

  authorizeRecording() {
    return new Promise(resolve => {
      wx.authorize({
        scope: 'scope.record',
        success: () => resolve(true),
        fail: () => resolve(false)
      });
    });
  },

  openRecordSettings() {
    return new Promise(resolve => {
      wx.showModal({
        title: '需要麦克风权限',
        content: '请在设置中开启“麦克风”，用于录制朗读内容和发音评分。',
        confirmText: '去设置',
        success: modalResult => {
          if (!modalResult.confirm) return resolve(false);
          wx.openSetting({
            success: settingResult => resolve(!!settingResult.authSetting['scope.record']),
            fail: () => resolve(false)
          });
        },
        fail: () => resolve(false)
      });
    });
  },

  async ensureRecordPermission() {
    if (!(await this.requestPrivacyAuthorization())) return false;
    const state = await this.getRecordPermissionState();
    if (state === true) return true;
    if (state === false) return this.openRecordSettings();
    const granted = await this.authorizeRecording();
    if (granted) return true;
    return this.openRecordSettings();
  },

  toggleRecording() {
    if (this.data.isProcessing) return;
    if (this.data.isRecording) this.stopRecording();
    else this.startRecording();
  },

  setupRecorder() {
    const recorderManager = wx.getRecorderManager();
    this.recorderManager = recorderManager;
    if (recorderManager.offStart) recorderManager.offStart();
    if (recorderManager.offStop) recorderManager.offStop();
    if (recorderManager.offError) recorderManager.offError();

    recorderManager.onStart(() => {
      this.setData({
        isRecording: true,
        isProcessing: false,
        showResult: false,
        feedback: '',
        recordHint: '正在录音，再次点击结束'
      });
      wx.showToast({ title: '录音已开始', icon: 'none' });
    });
    recorderManager.onStop(result => this.handleRecordingStop(result));
    recorderManager.onError(error => {
      console.error('录音失败', error);
      this.setData({ isRecording: false, isProcessing: false, recordHint: '录音启动失败，请重试' });
      const message = /auth|permission|authorize/i.test(error.errMsg || '') ? '请检查麦克风权限' : '录音失败，请重试';
      wx.showToast({ title: message, icon: 'none' });
    });
  },

  async startRecording() {
    if (!this.data.practiceItem.word || this.data.isProcessing) return;
    if (!(await this.ensureRecordPermission())) return;

    this.setupRecorder();
    const currentItem = this.data.practiceItem;
    this.setData({ isProcessing: true, recordHint: '正在启动麦克风...' });
    try {
      this.recorderManager.start({
        duration: 60000,
        sampleRate: 16000,
        numberOfChannels: 1,
        encodeBitRate: 48000,
        format: 'PCM'
      });
    } catch (error) {
      console.error('启动录音失败', error);
      this.setData({ isProcessing: false, recordHint: '录音启动失败，请重试' });
      wx.showToast({ title: '无法启动录音', icon: 'none' });
    }
  },

  stopRecording() {
    if (!this.recorderManager || !this.data.isRecording) return;
    this.setData({ isProcessing: true, recordHint: '正在结束录音...' });
    this.recorderManager.stop();
  },

  async handleRecordingStop(recording) {
    this.setData({ isRecording: false });
    if (this._leaving) return;
    if (!recording.tempFilePath || Number(recording.duration || 0) < 400) {
      this.setData({ isProcessing: false, recordHint: '录音太短，请重新录制' });
      wx.showToast({ title: '请至少朗读半秒钟', icon: 'none' });
      return;
    }

    this.setData({ isProcessing: true, recordHint: '正在上传并分析发音...' });
    wx.showLoading({ title: '正在评分', mask: true });
    try {
      const uploadResult = await wx.cloud.uploadFile({
        cloudPath: `recordings/${Date.now()}_${Math.random().toString(36).slice(2)}.pcm`,
        filePath: recording.tempFilePath
      });
      const response = await wx.cloud.callFunction({
        name: 'speechService',
        data: {
          action: 'score',
          word: this.data.practiceItem.word,
          answer: this.data.practiceItem.answer,
          voiceFilePath: uploadResult.fileID
        }
      });
      const result = response.result || {};
      if (!result.success) throw new Error(result.message || result.feedback || '语音识别失败');
      await this.applyPronunciationResult(result);
      wx.showToast({ title: '评分完成', icon: 'success' });
    } catch (error) {
      console.error('录音评分失败', error);
      const message = error.message || error.errMsg || '语音识别失败，请重试';
      this.setData({ feedback: message, showResult: true });
      wx.showToast({ title: message.slice(0, 18), icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ isProcessing: false, recordHint: '点击重新录音' });
    }
  },

  async applyPronunciationResult(result) {
    const score = Number(result.score || 0);
    const recognitionText = result.recognitionText || '未识别到内容';
    const rating = score >= 90 ? '优秀' : score >= 75 ? '良好' : score >= 60 ? '继续加油' : '需要多练习';
    const pronunciationFeedback = `识别内容：${recognitionText}\n评价：${rating}\n${result.feedback || ''}`;
    let completedItem = null;
    const updatedItems = this.data.selectedItems.map((item, index) => {
      if (index !== this.data.currentIndex) return item;
      const updated = Object.assign({}, item, {
        userAnswer: recognitionText,
        score,
        dimensionScores: result.dimensionScores || {},
        status: 'completed'
      });
      completedItem = updated;
      return updated;
    });
    this.setData({
      pronunciationScore: score,
      pronunciationFeedback,
      feedback: pronunciationFeedback,
      selectedItems: updatedItems,
      showResult: true
    });
    if (completedItem && completedItem._id) {
      await this.updateUserProgress(completedItem._id, completedItem);
    }
    this.generateReport();
  },

  updateUserProgress(questionId, progressData = {}) {
    if (!questionId) return Promise.resolve();
    return wx.cloud.callFunction({
      name: 'updateUserProgress',
      data: Object.assign({ questionId, questionType: 'vocabulary', level: this.data.level, currentIndex: this.data.currentIndex }, progressData)
    }).catch(error => {
      console.error(`题目 ${questionId} 进度更新失败`, error);
      return null;
    });
  },

  syncProgressOnExit() {
    const { selectedItems, currentIndex, level } = this.data;
    if (!selectedItems.length) return;
    const completedItems = selectedItems.filter(item => item.userAnswer || item.score);
    const currentItem = selectedItems[currentIndex];
    if (completedItems.length) {
      wx.cloud.callFunction({
        name: 'updateUserProgress',
        data: {
          batchType: 'exit_completed',
          level,
          completedItems: completedItems.map(item => ({
            questionId: item._id,
            questionType: 'vocabulary',
            userAnswer: item.userAnswer,
            score: item.score,
            status: 'completed'
          }))
        }
      }).catch(() => {});
    }
    if (currentItem && currentItem._id && !completedItems.some(item => item._id === currentItem._id)) {
      this.updateUserProgress(currentItem._id, { status: 'browsed', currentIndex });
    }
  },

  switchItem(nextIndex) {
    const item = this.data.selectedItems[nextIndex];
    if (!item) return;
    this.setData({
      currentIndex: nextIndex,
      practiceItem: item,
      feedback: '',
      isImageLoaded: !!item.displayImage,
      imageError: false,
      pronunciationScore: 0,
      pronunciationFeedback: '',
      showResult: false,
      recordHint: '点击开始录音，朗读上方词汇'
    });
  },

  prevItem() {
    if (this.data.isRecording || this.data.isProcessing) return;
    if (this.data.currentIndex <= 0) {
      wx.showToast({ title: '已经是第一题了', icon: 'none' });
      return;
    }
    this.switchItem(this.data.currentIndex - 1);
  },

  nextItem() {
    if (this.data.isRecording || this.data.isProcessing) return;
    if (this.data.currentIndex < this.data.selectedItems.length - 1) {
      this.switchItem(this.data.currentIndex + 1);
      return;
    }
    if (!saveLatestReport(this.data.selectedItems)) {
      wx.showToast({ title: '请先完成至少一题训练', icon: 'none' });
      return;
    }
    wx.switchTab({ url: '/pages/report/report' });
  },

  generateReport() {
    saveLatestReport(this.data.selectedItems);
  }
});
