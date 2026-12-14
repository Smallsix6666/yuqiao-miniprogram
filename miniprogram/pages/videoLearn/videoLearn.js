Page({
  data: {
    activeTab: 0,
    recommendedVideos: [
      {
        id: 1,
        title: '汉语拼音字母表（跟读）',
        teacher: '宇宙中的尘埃2018',
        duration: '01:38',
        views: '48.1万',
        completed: false,
        progress: 0,
        image: '/images/video.jpg',
        isBilibili: true,
        bvid: 'BV1ZW421P7du',
        category: 1 // 新增：1-拼音入门
      },
      {
        id: 2,
        title: '三拼音节跟读规则',
        teacher: '宇宙中的尘埃2018',
        duration: '01:29',
        views: '11.2万',
        completed: false,
        progress: 0,
        image: '/images/video.jpg',
        isBilibili: true,
        bvid: 'BV17v4y1H7gi',
        category: 1 // 新增：1-拼音入门
      },
      {
        id: 3,                                
        title: '声母，韵母，整体认读音节，初学者能快速学零基础汉语拼音字母表',               
        teacher: 'bili_69930381313',                         
        duration: '02:27',                      
        views: '242',                         
        completed: false,
        progress: 0,
        image: '/images/video.jpg', 
        isBilibili: true,
        bvid: 'BV1vHChBQE97',                    
        category: 2                              
      }
    ],
    tabs: [
      '全部课程',
      '拼音入门',
      '声母韵母',
    ],
    filteredVideos: [], // 新增：用于存储过滤后的视频
    defaultImage: '/images/video.jpg',
    backupImages: [
      '/images/video.jpg'
    ]
  },

  onLoad() {
    this.loadVideoProgress();
    this.filterVideosByTab(0); // 新增：初始加载全部课程
  },

  // 加载本地存储的视频进度
  loadVideoProgress() {
    const updatedVideos = this.data.recommendedVideos.map(video => {
      const progress = wx.getStorageSync(`videoProgress_${video.id}`) || 0;
      const completed = wx.getStorageSync(`videoCompleted_${video.id}`) || false;
      return { ...video, progress, completed };
    });
    this.setData({ recommendedVideos: updatedVideos });
  },

  // 新增：根据当前标签过滤视频
  filterVideosByTab(tabIndex) {
    let filtered;
    if (tabIndex === 0) { // 全部课程
      filtered = this.data.recommendedVideos;
    } else { // 其他分类
      filtered = this.data.recommendedVideos.filter(video => video.category === tabIndex);
    }
    this.setData({ filteredVideos: filtered });
  },

  openVideoModal(e) {
    const videoId = e.currentTarget.dataset.id;
    // 修改：从过滤后的视频中查找
    const video = this.data.filteredVideos.find(v => v.id === videoId);
    if (!video) return;

    const videoUrl = `https://www.bilibili.com/video/${video.bvid}`;
    wx.navigateTo({
      url: `/pages/bilibiliPlayer/bilibiliPlayer?url=${encodeURIComponent(videoUrl)}&id=${video.id}&title=${encodeURIComponent(video.title)}`
    });
  },

  // 更新视频进度（从播放页返回时调用）
  updateVideoProgress(data) {
    if (!data.id) return;
    const updatedVideos = this.data.recommendedVideos.map(video => {
      if (video.id === data.id) {
        return { ...video, progress: data.progress, completed: data.completed };
      }
      return video;
    });
    this.setData({ recommendedVideos: updatedVideos }, () => {
      // 新增：更新后重新过滤视频
      this.filterVideosByTab(this.data.activeTab);
    });
  },

  onImageError(e) {
    const videoId = e.currentTarget.dataset.id;
    // 修改：从所有视频中查找
    const video = this.data.recommendedVideos.find(v => v.id === videoId);
    
    if (video.image === this.data.defaultImage) {
      this.replaceWithBackup(videoId, 0);
    } else {
      const updatedVideos = this.data.recommendedVideos.map(v => 
        v.id === videoId ? { ...v, image: this.data.defaultImage } : v
      );
      this.setData({ recommendedVideos: updatedVideos }, () => {
        this.filterVideosByTab(this.data.activeTab);
      });
    }
  },

  replaceWithBackup(videoId, index) {
    if (index >= this.data.backupImages.length) return;
    
    const updatedVideos = this.data.recommendedVideos.map(video => {
      if (video.id === videoId) {
        return { ...video, image: this.data.backupImages[index] };
      }
      return video;
    });
    
    this.setData({ recommendedVideos: updatedVideos }, () => {
      this.filterVideosByTab(this.data.activeTab);
      setTimeout(() => {
        const video = this.data.recommendedVideos.find(v => v.id === videoId);
        if (video.image === this.data.backupImages[index]) {
          this.replaceWithBackup(videoId, index + 1);
        }
      }, 3000);
    });
  },

  switchTab(e) {
    const index = e.currentTarget.dataset.index;
    this.setData({ activeTab: index }, () => {
      // 新增：切换标签时过滤视频
      this.filterVideosByTab(index);
    });
  },

  navigateBack() {
    wx.navigateBack({ delta: 1 });
  }
});
