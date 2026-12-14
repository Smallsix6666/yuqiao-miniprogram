Page({
  goToTrainingWithLevel: function (e) {
      const level = e.currentTarget.dataset.level;
      wx.navigateTo({
          url: `/pages/training/training?level=${level}`
      });
  }
});