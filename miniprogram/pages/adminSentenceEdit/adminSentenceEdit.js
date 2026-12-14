Page({
  data: {
    topic: '',
    sentence: '',
    difficulty: 0,
    difficultyText: ['简单', '较简单', '中等', '较难', '困难'],
    isEdit: false,
    editingQuestion: null
  },

  onLoad(options) {
    if (!options.id) return;
    wx.cloud.callFunction({
      name: 'manageQuestions',
      data: {
        adminToken: (wx.getStorageSync('adminInfo') || {}).token,
        action: 'get_by_id',
        type: 'sentence',
        data: { _id: options.id }
      }
    }).then(response => {
      const result = response.result || {};
      if (!result.success || !result.result) throw new Error(result.message || '加载失败');
      const question = result.result;
      const difficulty = this.data.difficultyText.indexOf(question.level);
      this.setData({
        topic: question.topic || '',
        sentence: question.sentence || '',
        difficulty: difficulty >= 0 ? difficulty : 0,
        editingQuestion: question,
        isEdit: true
      });
    }).catch(error => wx.showToast({ title: error.message || '加载失败', icon: 'none' }));
  },

  onTopicInput(e) { this.setData({ topic: e.detail.value }); },
  onSentenceInput(e) { this.setData({ sentence: e.detail.value }); },
  setDifficulty(e) { this.setData({ difficulty: Number(e.currentTarget.dataset.level) }); },

  async saveQuestion() {
    const { topic, sentence, difficulty, difficultyText, isEdit, editingQuestion } = this.data;
    if (!topic.trim() || !sentence.trim()) return wx.showToast({ title: '请填写完整的语句信息', icon: 'none' });
    const data = { topic: topic.trim(), sentence: sentence.trim(), level: difficultyText[difficulty] };
    if (isEdit && editingQuestion && editingQuestion._id) data._id = editingQuestion._id;
    wx.showLoading({ title: '保存中', mask: true });
    try {
      const response = await wx.cloud.callFunction({
        name: 'manageQuestions',
        data: {
          adminToken: (wx.getStorageSync('adminInfo') || {}).token,
          action: isEdit ? 'update' : 'add',
          type: 'sentence',
          data
        }
      });
      const result = response.result || {};
      if (!result.success) throw new Error(result.message || '保存失败');
      wx.showToast({ title: isEdit ? '更新成功' : '添加成功', icon: 'success' });
      const pages = getCurrentPages();
      const previous = pages[pages.length - 2];
      if (previous && previous.loadQuestions) previous.loadQuestions();
      setTimeout(() => wx.navigateBack(), 400);
    } catch (error) {
      wx.showToast({ title: error.message || '保存失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  }
});
