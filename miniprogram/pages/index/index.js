const app = getApp();
const { getLocalProgress } = require('../utils/progress');

function chinaDate(date) {
  const value = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`;
}

function buildWeek(recentDates) {
  const checked = new Set(recentDates || []);
  const labels = ['日', '一', '二', '三', '四', '五', '六'];
  const items = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(Date.now() - offset * 86400000);
    const key = chinaDate(date);
    items.push({
      key,
      label: labels[date.getDay()],
      day: date.getDate(),
      checked: checked.has(key),
      today: offset === 0
    });
  }
  return items;
}

Page({
  data: {
    loading: true,
    greeting: '你好',
    userName: '康复训练用户',
    avatarUrl: '',
    completed: 0,
    total: 0,
    progress: 0,
    consecutiveDays: 0,
    totalCheckInDays: 0,
    hasCheckedIn: false,
    checkingIn: false,
    checkInError: '',
    weekDays: buildWeek([]),
    showCelebration: false,
    celebrationDays: 1,
    confettiPieces: new Array(14).fill(0)
  },

  async onShow() {
    const loggedIn = await app.ensureSession();
    if (!loggedIn) {
      wx.navigateTo({ url: '/pages/login/login?targetPage=%2Fpages%2Findex%2Findex' });
      return;
    }
    this.setGreeting();
    await this.loadHomeData();
  },

  onUnload() {
    if (this.celebrationTimer) clearTimeout(this.celebrationTimer);
  },

  setGreeting() {
    const hour = new Date().getHours();
    const greeting = hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
    this.setData({ greeting });
  },

  async loadHomeData() {
    this.setData({ loading: true, checkInError: '' });
    const fallbackUser = app.globalData.userInfo || {};
    try {
      const responses = await Promise.all([
        wx.cloud.callFunction({ name: 'userProfile', data: { action: 'get' } }).catch(error => ({ error })),
        wx.cloud.callFunction({ name: 'checkIn', data: { action: 'getCheckInStatus' } }).catch(error => ({ error }))
      ]);
      const profile = (responses[0] && responses[0].result) || {};
      const checkIn = (responses[1] && responses[1].result) || {};
      const user = profile.user || fallbackUser;
      let overallProgress = (profile.trainingProgress && profile.trainingProgress.overall) || {};
      if (!overallProgress.total) {
        overallProgress = await getLocalProgress(
          '',
          Number((profile.stats && profile.stats.completed) || 0),
          app.globalData.openid || ''
        ).catch(() => overallProgress);
      }
      const completed = Number(overallProgress.completed || (profile.stats && profile.stats.completed) || 0);
      const total = Number(overallProgress.total || (profile.stats && profile.stats.total) || 0);
      const checkInData = checkIn.data || checkIn;
      const checkInError = checkIn.success === false
        ? (checkIn.message || '打卡状态暂时无法加载')
        : (responses[1] && responses[1].error ? '网络波动，点击打卡可重试' : '');

      this.setData({
        userName: user.nickName || user.username || '康复训练用户',
        avatarUrl: user.avatarUrl || '',
        completed,
        total,
        progress: total ? Math.min(100, Math.round(completed / total * 100)) : 0,
        hasCheckedIn: !!checkInData.hasCheckedIn,
        consecutiveDays: Number(checkInData.consecutiveDays || (profile.stats && profile.stats.consecutiveDays) || 0),
        totalCheckInDays: Number(checkInData.totalDays || 0),
        weekDays: buildWeek(checkInData.recentDates || []),
        checkInError,
        loading: false
      });
    } catch (error) {
      this.setData({
        userName: fallbackUser.nickName || fallbackUser.username || '康复训练用户',
        avatarUrl: fallbackUser.avatarUrl || '',
        checkInError: '首页数据暂时无法同步，请稍后重试',
        loading: false
      });
    }
  },

  async handleCheckIn() {
    if (this.data.checkingIn) return;
    if (this.data.hasCheckedIn) {
      wx.showToast({ title: '今天已经打卡啦', icon: 'none' });
      return;
    }
    this.setData({ checkingIn: true, checkInError: '' });
    try {
      const response = await wx.cloud.callFunction({ name: 'checkIn', data: { action: 'checkIn' } });
      const result = response.result || {};
      if (!result.success) throw new Error(result.message || '打卡失败');
      const data = result.data || result;
      const consecutiveDays = Number(data.consecutiveDays || 1);
      this.setData({
        hasCheckedIn: true,
        consecutiveDays,
        totalCheckInDays: Number(data.totalDays || this.data.totalCheckInDays + 1),
        weekDays: buildWeek(data.recentDates || []),
        celebrationDays: consecutiveDays,
        showCelebration: !result.alreadyChecked
      });
      if (wx.vibrateShort) wx.vibrateShort({ type: 'light' });
      if (result.alreadyChecked) wx.showToast({ title: '今日已完成打卡', icon: 'success' });
    } catch (error) {
      const message = error.message || error.errMsg || '打卡失败，请稍后重试';
      this.setData({ checkInError: message });
      wx.showToast({ title: message.slice(0, 18), icon: 'none' });
    } finally {
      this.setData({ checkingIn: false });
    }
  },

  closeCelebration() {
    this.setData({ showCelebration: false });
  },

  continueTraining() {
    this.closeCelebration();
    wx.navigateTo({ url: '/pages/trainingLevel/trainingLevel' });
  },

  stopPropagation() {},

  openPage(e) {
    const url = e.currentTarget.dataset.url;
    if (url) wx.navigateTo({ url });
  },

  openTab(e) {
    const url = e.currentTarget.dataset.url;
    if (url) wx.switchTab({ url });
  }
});
