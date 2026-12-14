const app = getApp();

Page({
  data: {
    username: '',
    password: '',
    showPassword: false,
    isLoading: false,
    targetPage: '',
    showProfileSetup: false,
    profileSaving: false,
    wechatAvatarUrl: '',
    wechatNickName: '',
    avatarChosen: false
  },

  onLoad(options) {
    const cached = wx.getStorageSync('userInfo');
    this.setData({
      username: cached && cached.loginType === 'account' ? cached.username || '' : '',
      targetPage: options.targetPage ? decodeURIComponent(options.targetPage) : ''
    });
  },

  async onShow() {
    if (this.autoRedirected || this.data.isLoading) return;
    const loggedIn = await app.ensureSession();
    if (loggedIn) {
      if (this.needsWechatProfile(app.globalData.userInfo)) {
        this.openProfileSetup(app.globalData.userInfo);
        return;
      }
      this.autoRedirected = true;
      this.handleJump();
    }
  },

  onUsernameInput(e) { this.setData({ username: e.detail.value.trim() }); },
  onPasswordInput(e) { this.setData({ password: e.detail.value }); },
  togglePasswordVisibility() { this.setData({ showPassword: !this.data.showPassword }); },

  async login() {
    const { username, password, isLoading } = this.data;
    if (isLoading) return;
    if (!username || !password) {
      wx.showToast({ title: '请输入账号和密码', icon: 'none' });
      return;
    }
    await this.submitLogin({ loginType: 'account', username, password });
  },

  async wechatLogin() {
    if (this.data.isLoading) return;
    await this.submitLogin({ loginType: 'wechat' });
  },

  async submitLogin(data) {
    this.setData({ isLoading: true });
    wx.showLoading({ title: '正在登录', mask: true });
    try {
      const response = await wx.cloud.callFunction({ name: 'login', data });
      const result = response.result || {};
      if (!result.success) throw new Error(result.message || '登录失败');
      app.setSession(result.userInfo, result.openid);
      if (data.loginType === 'wechat' && this.needsWechatProfile(result.userInfo)) {
        wx.hideLoading();
        this.openProfileSetup(result.userInfo);
        return;
      }
      wx.showToast({ title: '登录成功', icon: 'success' });
      setTimeout(() => this.handleJump(), 500);
    } catch (error) {
      if (app.isCloudEnvironmentError(error)) {
        app.showCloudEnvironmentHelp();
      } else {
        wx.showToast({ title: error.message || error.errMsg || '登录失败，请重试', icon: 'none' });
      }
    } finally {
      wx.hideLoading();
      this.setData({ isLoading: false, password: '' });
    }
  },

  needsWechatProfile(user) {
    if (!user || user.loginType !== 'wechat') return false;
    const nickName = String(user.nickName || '').trim();
    const avatarUrl = String(user.avatarUrl || '').trim();
    return !avatarUrl || !nickName || nickName === '微信用户';
  },

  openProfileSetup(user) {
    const profile = user || {};
    const avatarUrl = profile.avatarUrl || '';
    this.setData({
      showProfileSetup: true,
      wechatAvatarUrl: avatarUrl,
      wechatNickName: profile.nickName === '微信用户' ? '' : (profile.nickName || ''),
      avatarChosen: !!profile.avatarUrl
    });
  },

  onChooseWechatAvatar(e) {
    const avatarUrl = e.detail && e.detail.avatarUrl;
    if (avatarUrl) this.setData({ wechatAvatarUrl: avatarUrl, avatarChosen: true });
  },

  onWechatNickNameInput(e) {
    this.setData({ wechatNickName: e.detail.value });
  },

  async uploadWechatAvatar() {
    const path = this.data.wechatAvatarUrl;
    if (!path || path.startsWith('cloud://') || path.startsWith('https://')) return path;
    if (path.startsWith('/images/')) return '';
    const suffix = (path.match(/\.([a-zA-Z0-9]+)(?:\?|$)/) || [])[1] || 'jpg';
    const upload = await wx.cloud.uploadFile({
      cloudPath: `avatars/${Date.now()}_${Math.random().toString(36).slice(2)}.${suffix}`,
      filePath: path
    });
    return upload.fileID;
  },

  async saveWechatProfile() {
    if (this.data.profileSaving) return;
    const nickName = this.data.wechatNickName.trim();
    if (!this.data.avatarChosen) {
      wx.showToast({ title: '请先选择头像', icon: 'none' });
      return;
    }
    if (!nickName) {
      wx.showToast({ title: '请填写昵称', icon: 'none' });
      return;
    }

    this.setData({ profileSaving: true });
    wx.showLoading({ title: '正在保存', mask: true });
    try {
      const currentUser = app.globalData.userInfo || {};
      const avatarUrl = await this.uploadWechatAvatar();
      const response = await wx.cloud.callFunction({
        name: 'userProfile',
        data: {
          action: 'update',
          avatarUrl,
          nickName,
          slogan: (currentUser.profile && currentUser.profile.slogan) || '每天进步一点点',
          rehabilitationGoal: (currentUser.profile && currentUser.profile.rehabilitationGoal) || ''
        }
      });
      const result = response.result || {};
      if (!result.success || !result.user) throw new Error(result.message || '资料保存失败');
      app.setSession(result.user, app.globalData.openid);
      this.setData({ showProfileSetup: false });
      wx.showToast({ title: '资料已同步', icon: 'success' });
      setTimeout(() => this.handleJump(), 500);
    } catch (error) {
      if (app.isCloudEnvironmentError(error)) app.showCloudEnvironmentHelp();
      else wx.showToast({ title: error.message || error.errMsg || '保存失败，请重试', icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ profileSaving: false });
    }
  },

  skipWechatProfile() {
    this.setData({ showProfileSetup: false });
    this.handleJump();
  },

  stopPropagation() {},

  handleJump() {
    const target = this.data.targetPage;
    const tabs = ['/pages/index/index', '/pages/test/test', '/pages/ai/ai', '/pages/report/report'];
    if (!target) return wx.switchTab({ url: '/pages/index/index' });
    if (tabs.includes(target)) return wx.switchTab({ url: target });
    wx.redirectTo({ url: target, fail: () => wx.switchTab({ url: '/pages/index/index' }) });
  },

  forgotPassword() {
    wx.showModal({
      title: '重置密码',
      content: '为保护训练数据，请联系项目管理员核验身份后重置密码。已登录用户可在“我的-设置”中修改密码。',
      showCancel: false
    });
  },
  toRegister() { wx.navigateTo({ url: '/pages/register/register' }); },
  toAdminLogin() { wx.navigateTo({ url: '/pages/adminLogin/adminLogin' }); }
});
