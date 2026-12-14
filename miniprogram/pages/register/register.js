const app = getApp();

Page({
  data: {
    username: '',
    password: '',
    confirmPassword: '',
    showPassword: false,
    showConfirmPassword: false,
    isLoading: false // 防止重复提交
  },

  // 输入处理
  onUsernameInput(e) {
    this.setData({ username: e.detail.value.trim() });
  },

  onPasswordInput(e) {
    this.setData({ password: e.detail.value });
  },

  onConfirmPasswordInput(e) {
    this.setData({ confirmPassword: e.detail.value });
  },

  // 切换密码可见性
  togglePasswordVisibility() {
    this.setData({ showPassword: !this.data.showPassword });
  },

  toggleConfirmPasswordVisibility() {
    this.setData({ showConfirmPassword: !this.data.showConfirmPassword });
  },

  // 注册核心逻辑
  register() {
    if (this.data.isLoading) return; // 防止重复提交

    const { username, password, confirmPassword } = this.data;
    
    // 1. 基础校验
    if (!username) {
      wx.showToast({ title: '请输入用户名', icon: 'none' });
      return;
    }
    if (!password) {
      wx.showToast({ title: '请输入密码', icon: 'none' });
      return;
    }
    if (password !== confirmPassword) {
      wx.showToast({ title: '两次密码不一致', icon: 'none' });
      return;
    }

    // 2. 格式校验
    const usernameReg = /^[a-zA-Z0-9]{3,20}$/;
    if (!usernameReg.test(username)) {
      wx.showToast({ title: '用户名需3-20位字母/数字', icon: 'none' });
      return;
    }

    const passwordReg = /^(?=.*[a-zA-Z])(?=.*\d).{8,32}$/;
    if (!passwordReg.test(password)) {
      wx.showToast({ title: '密码需8-32位且包含字母和数字', icon: 'none' });
      return;
    }

    // 3. 调用云函数注册
    this.setData({ isLoading: true });
    console.log('开始注册，参数:', { username, password: '******' });

    wx.cloud.callFunction({
      name: 'register', // 云函数名称，必须与实际部署的一致
      data: {
        username: username.trim(),
        password
      },
      success: (res) => {
        this.setData({ isLoading: false });
        console.log('云函数返回结果:', res.result);

        if (res.result.success) {
          wx.showToast({
            title: '注册成功',
            icon: 'success',
            duration: 1500,
            success: () => {
              setTimeout(() => {
                wx.redirectTo({ url: '/pages/login/login' });
              }, 1500);
            }
          });
        } else {
          // 显示云函数返回的具体错误（如用户名已存在）
          wx.showToast({
            title: res.result.message || '注册失败',
            icon: 'none',
            duration: 2000
          });
        }
      },
      fail: (err) => {
        this.setData({ isLoading: false });
        console.error('云函数调用失败:', err);
        wx.showToast({ title: '网络错误，请稍后重试', icon: 'none' });
      }
    });
  },

  // 页面导航功能
  goToLogin() {
    wx.redirectTo({ url: '/pages/login/login' });
  },

  showUserAgreement() {
    wx.navigateTo({ url: '/pages/agreement/agreement?type=user' });
  },

  showPrivacyPolicy() {
    wx.navigateTo({ url: '/pages/agreement/agreement?type=privacy' });
  },

  goBack() {
    wx.navigateBack();
  },

  onLogoError(e) {
    e.target.setData({ src: '/assets/icons/default-logo.svg' });
  }
});
