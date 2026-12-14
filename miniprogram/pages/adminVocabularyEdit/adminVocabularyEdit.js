// miniprogram/pages/adminVocabularyEdit/adminVocabularyEdit.js
const db = wx.cloud.database();

Page({
  data: {
    word: '', // 词汇题单词
    pronunciation: '', // 词汇题拼音
    difficulty: 0,
    difficultyText: ['初级', '中级', '高级'],
    isEdit: false,
    editingQuestion: null
  },

  onLoad: function(options) {
    const { id } = options;
    if (id) {
      // 加载要编辑的题目数据
      wx.cloud.callFunction({
        name: 'manageQuestions',
        data: {
          action: 'get_by_id',
          type: 'vocabulary',
          data: { _id: id }
        }
      }).then(res => {
        if (res.result.success && res.result.result) {
          const question = res.result.result;
          // 根据难度文本设置难度索引
          const difficultyIndex = this.data.difficultyText.indexOf(question.level);
          this.setData({
            editingQuestion: question,
            word: question.word || '',
            pronunciation: question.pronunciation || '',
            difficulty: difficultyIndex >= 0 ? difficultyIndex : 0,
            isEdit: true
          });
        }
      });
    }
  },

  // 处理单词输入
  onWordInput: function(e) {
    this.setData({
      word: e.detail.value
    });
  },

  // 处理拼音输入
  onPronunciationInput: function(e) {
    this.setData({
      pronunciation: e.detail.value
    });
  },

  // 设置难度等级
  setDifficulty: function(e) {
    const level = parseInt(e.currentTarget.dataset.level);
    this.setData({
      difficulty: level
    });
  },

  // 保存题目
  saveQuestion: function() {
    const { word, pronunciation, difficulty, isEdit, editingQuestion } = this.data;
    
    if (!word || !pronunciation) {
      wx.showToast({
        title: '请填写完整的词汇信息',
        icon: 'none'
      });
      return;
    }

    wx.showLoading({
      title: '保存中'
    });

    const data = {
      word: word,
      level: this.data.difficultyText[difficulty],
      pronunciation
    };
    
    // 编辑模式下添加_id字段
    if (isEdit && editingQuestion._id) {
      data._id = editingQuestion._id;
    }

    wx.cloud.callFunction({
      name: 'manageQuestions',
      data: {
        action: isEdit ? 'update' : 'add',
        type: 'vocabulary',
        data: data
      }
    }).then(res => {
      if (res.result.success) {
        wx.showToast({
          title: isEdit ? '更新成功' : '添加成功'
        });
        // 获取上一页实例并刷新数据
        const pages = getCurrentPages();
        const prevPage = pages[pages.length - 2];
        if (prevPage && prevPage.loadQuestions) {
          prevPage.loadQuestions();
        }
        // 返回上一页
        wx.navigateBack();
      } else {
        wx.showToast({
          title: '操作失败',
          icon: 'none'
        });
      }
      wx.hideLoading();
    }).catch(err => {
      console.error('操作失败：', err);
      wx.hideLoading();
      wx.showToast({
        title: '操作失败',
        icon: 'none'
      });
    });
  }
});