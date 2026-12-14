const app = getApp(); 
const { getLocalProgress } = require('../utils/progress');

Page({
    data: {
        level: '',
        progress: 0 ,// 圆形进度百分比
        total: 0, // 当前阶段题库中的真实训练总量
        completed: 0 // 已完成数量
    },
    onLoad: function (options) {
      this.setData({
        level: options.level || '训练阶段' 
      });
      if (app.globalData.isLoggedIn) {
        this.getUserProgress();
      }
    },
    onShow: function () {
      if (app.globalData.isLoggedIn) {
        this.getUserProgress();
      } else {
        console.log('未登录，无法获取进度');
      }
  },
  
  async getUserProgress() {
      try {
        const res = await wx.cloud.callFunction({
        name: 'userProfile',
        data: { action: 'get' }
        });
        const result = res.result || {};
        if (!result.success) throw new Error(result.message || '获取进度失败');
        const stages = (result.trainingProgress && result.trainingProgress.stages) || {};
        let stageProgress = stages[this.data.level] || {};
        if (!stageProgress.total) {
          stageProgress = await getLocalProgress(
            this.data.level,
            Number((result.stats && result.stats.completed) || 0),
            app.globalData.openid || ''
          );
        }
        this.setData({
            completed: Number(stageProgress.completed || 0),
            total: Number(stageProgress.total || 0),
            progress: Number(stageProgress.percentage || 0)
        });
      } catch (err) {
          console.error('获取进度失败：', err);
          wx.showToast({
              title: '获取进度失败',
              icon: 'none'
          });
      }
  },

    /*onLoad: function (options) {
        const savedProgress = wx.getStorageSync('userTrainingProgress') || 0;
        this.setData({
            level: options.level || '训练阶段',
            userProgress: savedProgress
        });
    },*/

    goToCombinedPractice: function(){
        wx.navigateTo({
          url: `/pages/combinedPractice/combinedPractice?level=${this.data.level}`,
        })
    },

    goToSentencePractice: function(){
        wx.navigateTo({
          url: `/pages/sentencePractice/sentencePractice?level=${this.data.level}`,
        })
    },

    goToReport: function () {
        wx.switchTab({
            url: '/pages/report/report'
        });
    }
});
