const app = getApp();

const EMPTY_SCORES = {
  fluency: 0,
  accuracy: 0,
  comprehension: 0,
  vocabulary: 0,
  sentenceComplexity: 0
};

Page({
  data: {
    loading: true,
    user: { nickName: '康复训练用户', avatarUrl: '', slogan: '每天进步一点点' },
    stats: { completed: 0, consecutiveDays: 0, totalCheckInDays: 0, evaluationCount: 0, averageScore: 0 },
    latestReport: null,
    scores: EMPTY_SCORES,
    scoreItems: [],
    recommendation: '完成一次训练后，这里会给出个性化建议。'
  },

  async onLoad(options) {
    if (options.data) this.consumeReportPayload(options.data);
  },

  async onShow() {
    const loggedIn = await app.ensureSession();
    if (!loggedIn) {
      wx.navigateTo({ url: '/pages/login/login?targetPage=%2Fpages%2Freport%2Freport' });
      return;
    }
    await this.loadDashboard();
  },

  consumeReportPayload(raw) {
    try {
      const items = JSON.parse(decodeURIComponent(raw));
      const latestReport = this.buildReport(items);
      if (latestReport) wx.setStorageSync('latestReport', latestReport);
    } catch (error) {
      wx.showToast({ title: '测评数据解析失败', icon: 'none' });
    }
  },

  buildReport(items) {
    if (!Array.isArray(items) || !items.length) return null;
    const valid = items.filter(item => Number(item.score) > 0);
    if (!valid.length) return null;
    const average = key => Math.round(valid.reduce((sum, item) => {
      const dimensions = item.dimensionScores || {};
      return sum + Number(dimensions[key] || item.score || 0);
    }, 0) / valid.length);
    const scores = {
      fluency: average('fluency'),
      accuracy: average('accuracy'),
      comprehension: average('comprehension'),
      vocabulary: average('vocabulary'),
      sentenceComplexity: average('complexity')
    };
    return {
      averageScore: Math.round(valid.reduce((sum, item) => sum + Number(item.score || 0), 0) / valid.length),
      completedCount: valid.length,
      totalItems: items.length,
      scores,
      createdAt: Date.now()
    };
  },

  async loadDashboard() {
    this.setData({ loading: true });
    try {
      const response = await wx.cloud.callFunction({ name: 'userProfile', data: { action: 'get' } });
      const result = response.result || {};
      if (!result.success) throw new Error(result.message || '加载失败');

      const profile = result.user || {};
      const latestReport = wx.getStorageSync('latestReport') || result.latestEvaluation || null;
      const scores = latestReport && latestReport.scores ? latestReport.scores : EMPTY_SCORES;
      this.setData({
        user: {
          nickName: profile.nickName || profile.username || '康复训练用户',
          avatarUrl: profile.avatarUrl || '',
          slogan: (profile.profile && profile.profile.slogan) || '每天进步一点点'
        },
        stats: result.stats || this.data.stats,
        latestReport,
        scores,
        scoreItems: this.toScoreItems(scores),
        recommendation: this.getRecommendation(scores),
        loading: false
      });
    } catch (error) {
      const cached = app.globalData.userInfo || {};
      const latestReport = wx.getStorageSync('latestReport') || null;
      const scores = latestReport && latestReport.scores ? latestReport.scores : EMPTY_SCORES;
      this.setData({
        user: {
          nickName: cached.nickName || cached.username || '康复训练用户',
          avatarUrl: cached.avatarUrl || '',
          slogan: (cached.profile && cached.profile.slogan) || '每天进步一点点'
        },
        latestReport,
        scores,
        scoreItems: this.toScoreItems(scores),
        recommendation: this.getRecommendation(scores),
        loading: false
      });
      wx.showToast({ title: '已显示本地数据', icon: 'none' });
    }
  },

  toScoreItems(scores) {
    return [
      { key: 'fluency', label: '表达流畅', value: scores.fluency || 0 },
      { key: 'accuracy', label: '发音准确', value: scores.accuracy || 0 },
      { key: 'comprehension', label: '理解能力', value: scores.comprehension || 0 },
      { key: 'vocabulary', label: '词汇掌握', value: scores.vocabulary || 0 },
      { key: 'sentenceComplexity', label: '语句组织', value: scores.sentenceComplexity || 0 }
    ];
  },

  getRecommendation(scores) {
    const items = this.toScoreItems(scores).filter(item => item.value > 0);
    if (!items.length) return '完成一次训练后，这里会给出个性化建议。';
    items.sort((a, b) => a.value - b.value);
    const target = items[0];
    const tips = {
      fluency: '建议降低语速，按短语停顿，每天进行 10 分钟跟读。',
      accuracy: '建议先听标准发音，再分音节慢读并重复录音对比。',
      comprehension: '建议结合图片与生活场景理解题意，再用自己的话复述。',
      vocabulary: '建议每天复习 5 个高频词，并在完整句子中使用。',
      sentenceComplexity: '建议从“谁、在哪里、做什么”三个要素扩展句子。'
    };
    return `当前优先提升：${target.label}。${tips[target.key]}`;
  },

  goProfile() { wx.navigateTo({ url: '/pages/userInfo/userInfo' }); },
  goSettings() { wx.navigateTo({ url: '/pages/settings/settings' }); },
  goWristband() { wx.navigateTo({ url: '/pages/wristbandSetting/wristbandSetting' }); },
  startTraining() { wx.switchTab({ url: '/pages/index/index' }); }
});
