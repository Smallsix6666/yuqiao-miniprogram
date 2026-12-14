Page({
  data: {
    videoUrl: '',
    videoTitle: '',
    videoId: null,
    currentProgress: 0
  },

  onLoad(options) {
    // 接收视频信息
    if (options.url) {
      this.setData({
        videoUrl: decodeURIComponent(options.url),
        videoTitle: options.title || '视频播放',
        videoId: options.id
      });
    }
  },

  // 接收web-view发送的消息（可用于获取播放进度）
  onMessage(e) {
    const data = e.detail.data[0];
    if (data.progress) {
      this.setData({
        currentProgress: data.progress
      });
      // 存储播放进度到本地
      if (this.data.videoId) {
        wx.setStorageSync(`videoProgress_${this.data.videoId}`, data.progress);
      }
    }
    // 处理播放完成事件
    if (data.completed) {
      if (this.data.videoId) {
        wx.setStorageSync(`videoCompleted_${this.data.videoId}`, true);
      }
    }
  },

  // 从播放页返回视频列表页（上一级）
  navigateBack() {
    // 返回时更新列表页的进度信息
    const pages = getCurrentPages();
    const prevPage = pages[pages.length - 2];
    if (prevPage && prevPage.updateVideoProgress) {
      prevPage.updateVideoProgress({
        id: this.data.videoId,
        progress: this.data.currentProgress,
        completed: this.data.currentProgress >= 95 // 假设进度95%以上视为完成
      });
    }
    wx.navigateBack({ delta: 1 });
  }
});