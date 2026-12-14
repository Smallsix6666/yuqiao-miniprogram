const app = getApp();

Page({
  data: {
    avatarUrl: '',
    nickName: '',
    slogan: '',
    rehabilitationGoal: '',
    saving: false
  },

  onLoad() {
    const user = app.globalData.userInfo || {};
    this.setData({
      avatarUrl: user.avatarUrl || '',
      nickName: user.nickName || user.username || '',
      slogan: (user.profile && user.profile.slogan) || '每天进步一点点',
      rehabilitationGoal: (user.profile && user.profile.rehabilitationGoal) || ''
    });
  },

  onChooseAvatar(e) { this.setData({ avatarUrl: e.detail.avatarUrl }); },
  onNickNameInput(e) { this.setData({ nickName: e.detail.value }); },
  onSloganInput(e) { this.setData({ slogan: e.detail.value }); },
  onGoalInput(e) { this.setData({ rehabilitationGoal: e.detail.value }); },

  async uploadAvatarIfNeeded() {
    const path = this.data.avatarUrl;
    if (!path || path.startsWith('cloud://') || path.startsWith('https://') || path.startsWith('/images/')) return path;
    const ext = path.split('.').pop() || 'jpg';
    const result = await wx.cloud.uploadFile({
      cloudPath: `avatars/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`,
      filePath: path
    });
    return result.fileID;
  },

  async save() {
    if (this.data.saving) return;
    if (!this.data.nickName.trim()) return wx.showToast({ title: '请输入昵称', icon: 'none' });
    this.setData({ saving: true });
    wx.showLoading({ title: '保存中', mask: true });
    try {
      const avatarUrl = await this.uploadAvatarIfNeeded();
      const response = await wx.cloud.callFunction({
        name: 'userProfile',
        data: {
          action: 'update',
          avatarUrl,
          nickName: this.data.nickName,
          slogan: this.data.slogan,
          rehabilitationGoal: this.data.rehabilitationGoal
        }
      });
      const result = response.result || {};
      if (!result.success) throw new Error(result.message || '保存失败');
      app.setSession(result.user, app.globalData.openid);
      wx.showToast({ title: '已保存', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 500);
    } catch (error) {
      wx.showToast({ title: error.message || '保存失败', icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ saving: false });
    }
  }
});
