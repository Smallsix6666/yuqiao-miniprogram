const CLOUD_ENV_ID = 'YOUR_CLOUDBASE_ENV_ID';

App({
  globalData: {
    userInfo: null,
    isLoggedIn: false,
    openid: '',
    sessionReady: null,
    cloudEnvironmentError: false
  },

  onLaunch() {
    if (!wx.cloud) {
      wx.showModal({
        title: '版本过低',
        content: '请升级微信后再使用语桥计划。',
        showCancel: false
      });
      return;
    }

    wx.cloud.init({ env: CLOUD_ENV_ID, traceUser: true });

    this.globalData.sessionReady = this.restoreSession();
  },

  async restoreSession() {
    const cachedUser = wx.getStorageSync('userInfo');
    if (!cachedUser) return false;

    try {
      const response = await wx.cloud.callFunction({
        name: 'login',
        data: { loginType: 'session' }
      });
      const result = response.result || {};
      if (!result.success || !result.userInfo) {
        this.clearSession();
        return false;
      }
      this.setSession(result.userInfo, result.openid);
      return true;
    } catch (error) {
      if (this.isCloudEnvironmentError(error)) {
        this.globalData.cloudEnvironmentError = true;
        this.clearSession();
        return false;
      }
      // 网络临时不可用时保留本地会话，让基础训练仍可进入。
      this.globalData.userInfo = cachedUser;
      this.globalData.openid = cachedUser.openid || '';
      this.globalData.isLoggedIn = true;
      return true;
    }
  },

  setSession(userInfo, openid) {
    const safeUser = Object.assign({}, userInfo, { openid: openid || userInfo.openid || '' });
    delete safeUser.password;
    delete safeUser.passwordHash;
    this.globalData.userInfo = safeUser;
    this.globalData.openid = safeUser.openid;
    this.globalData.isLoggedIn = true;
    wx.setStorageSync('userInfo', safeUser);
    if (safeUser.openid) wx.setStorageSync('openid', safeUser.openid);
  },

  clearSession() {
    this.globalData.userInfo = null;
    this.globalData.openid = '';
    this.globalData.isLoggedIn = false;
    wx.removeStorageSync('userInfo');
    wx.removeStorageSync('openid');
  },

  async ensureSession() {
    if (this.globalData.isLoggedIn) return true;
    if (this.globalData.sessionReady) await this.globalData.sessionReady;
    return this.globalData.isLoggedIn;
  },

  isCloudEnvironmentError(error) {
    const message = [error && error.errCode, error && error.errMsg, error && error.message]
      .filter(Boolean)
      .join(' ');
    return /-501000|Environment not found|INVALID_ENV/i.test(message);
  },

  showCloudEnvironmentHelp() {
    wx.showModal({
      title: '云环境未配置',
      content: '请在微信开发者工具中开通云开发，选择当前 AppID 对应的云环境，然后重新上传并部署 login、userProfile 等云函数。',
      showCancel: false,
      confirmText: '我知道了'
    });
  },

  async callDeepseekApi(messages) {
    const loggedIn = await this.ensureSession();
    if (!loggedIn) throw new Error('请先登录');

    const safeMessages = (messages || []).slice(-20).map(item => ({
      role: item.role,
      content: String(item.content || '').slice(0, 2000)
    }));

    // 优先使用云开发内置 AI，无需把第三方 DeepSeek 密钥放进项目。
    const cloudAI = wx.cloud.extend && wx.cloud.extend.AI;
    if (cloudAI && cloudAI.createModel) {
      try {
        const model = cloudAI.createModel('cloudbase');
        const response = await model.generateText({
          model: 'hy3',
          messages: safeMessages
        });
        const content = response && response.choices && response.choices[0]
          && response.choices[0].message && response.choices[0].message.content;
        if (content) return content;
      } catch (error) {
        console.warn('[CloudBase AI]', error);
      }
    }

    // 兼容已经配置 DEEPSEEK_API_KEY 的旧云函数方案。
    const response = await wx.cloud.callFunction({ name: 'aiChat', data: { messages: safeMessages } });
    const result = response.result || {};
    if (!result.success) {
      throw new Error(result.message === 'AI 服务尚未配置'
        ? '请先在云开发控制台的“AI-生文模型”中开启 hy3'
        : (result.message || 'AI 服务暂时不可用'));
    }
    return result.content;
  }
});
