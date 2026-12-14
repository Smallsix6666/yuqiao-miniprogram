// miniprogram/pages/adminLogin/adminLogin.js
const app = getApp();

Page({
  data: {
    username: '',
    password: '',
  },

  onUsernameInput(e) {
    this.setData({
      username: e.detail.value
    });
  },

  onPasswordInput(e) {
    this.setData({
      password: e.detail.value
    });
  },

  backToUserLogin() {
    wx.redirectTo({
      url: '/pages/login/login'
    });
  },

  adminLogin() {
    const { username, password } = this.data;
    if (!username || !password) {
      wx.showToast({
        title: '用户名和密码不能为空',
        icon: 'none'
      });
      return;
    }

    wx.cloud.callFunction({
      name: 'adminLogin',
      data: {
        username,
        password
      },
      success: res => {
        if (res.result.success) {
          wx.showToast({
            title: '登录成功',
            icon: 'success',
            success: () => {
              setTimeout(() => {
                // 更新全局管理员登录状态和信息
                app.globalData.isAdminLoggedIn = true;
                app.globalData.adminInfo = res.result.adminInfo;
                wx.setStorageSync('adminInfo', res.result.adminInfo);
                // 跳转到管理员控制台
                wx.redirectTo({
                  url: '/pages/adminConsole/adminConsole'
                });
              }, 1500);
            }
          });
        } else {
          wx.showToast({
            title: res.result.message || '登录失败',
            icon: 'none'
          });
        }
      },
      fail: err => {
        console.error('管理员登录失败', err);
        wx.showToast({
          title: '登录失败，请稍后重试',
          icon: 'none'
        });
      }
    });
  }
});