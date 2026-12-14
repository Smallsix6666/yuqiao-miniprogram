Page({
  data: { type: 'privacy', title: '隐私政策' },
  onLoad(options) {
    const type = options.type === 'user' ? 'user' : 'privacy';
    this.setData({ type, title: type === 'user' ? '用户协议' : '隐私政策' });
    wx.setNavigationBarTitle({ title: this.data.title });
  }
});
