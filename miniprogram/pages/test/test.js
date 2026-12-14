const app = getApp();

Page({
  data: {},
  
  async onLoad() {
    // 检查登录状态，未登录则跳转登录页
    const loggedIn = await app.ensureSession();
    if (!loggedIn) {
      wx.navigateTo({
        url: '/pages/login/login?targetPage=/pages/test/test'
      });
      return;
    }
  },
  
  // 跳转到发音测试（原阶段测试）
  goToStageTest() {
    wx.navigateTo({
      url: '/pages/stageTest/stageTest?level=初级训练',
      fail: (err) => {
        console.error('跳转发音测试失败：', err);
        wx.showToast({
          title: '跳转失败，请重试',
          icon: 'none'
        });
      }
    });
  },
  
  // 跳转到图片测试
  goToImageTest() {
    wx.navigateTo({
      url: '/pages/imageTest/imageTest',
      fail: (err) => {
        console.error('跳转图片测试失败：', err);
        wx.showToast({
          title: '跳转失败，请重试',
          icon: 'none'
        });
      }
    });
  }
});
