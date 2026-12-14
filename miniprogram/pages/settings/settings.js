const app = getApp();

Page({
  data: {
    reminder: true,
    soundFeedback: true,
    isAccountUser: false,
    oldPassword: '',
    newPassword: '',
    savingPassword: false
  },
  onLoad() {
    const preferences = wx.getStorageSync('preferences') || {};
    const user = app.globalData.userInfo || {};
    this.setData({
      reminder: preferences.reminder !== false,
      soundFeedback: preferences.soundFeedback !== false,
      isAccountUser: user.loginType === 'account' || !!user.passwordHash
    });
  },
  updatePreference(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ [key]: e.detail.value });
    wx.setStorageSync('preferences', { reminder: this.data.reminder, soundFeedback: this.data.soundFeedback });
  },
  onOldPassword(e) { this.setData({ oldPassword: e.detail.value }); },
  onNewPassword(e) { this.setData({ newPassword: e.detail.value }); },
  async changePassword() {
    if (!this.data.oldPassword || !this.data.newPassword) return wx.showToast({ title: '请完整填写密码', icon: 'none' });
    this.setData({ savingPassword: true });
    try {
      const response = await wx.cloud.callFunction({ name: 'userProfile', data: { action: 'changePassword', oldPassword: this.data.oldPassword, newPassword: this.data.newPassword } });
      const result = response.result || {};
      if (!result.success) throw new Error(result.message || '修改失败');
      this.setData({ oldPassword: '', newPassword: '' });
      wx.showToast({ title: '密码已更新', icon: 'success' });
    } catch (error) { wx.showToast({ title: error.message || '修改失败', icon: 'none' }); }
    finally { this.setData({ savingPassword: false }); }
  },
  openPermissions() { wx.openSetting(); },
  openAgreement(e) { wx.navigateTo({ url: `/pages/agreement/agreement?type=${e.currentTarget.dataset.type}` }); },
  clearCache() {
    wx.removeStorageSync('latestReport');
    wx.showToast({ title: '本地缓存已清理', icon: 'success' });
  },
  logout() {
    wx.showModal({ title: '退出登录', content: '退出后不会删除云端训练数据。', success: res => {
      if (res.confirm) { app.clearSession(); wx.reLaunch({ url: '/pages/login/login' }); }
    }});
  }
});
