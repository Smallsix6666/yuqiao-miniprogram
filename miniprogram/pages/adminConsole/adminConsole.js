// miniprogram/pages/adminConsole/adminConsole.js
const app = getApp();

Page({
  data: {
    activeTab: 'questions',  // 当前激活的标签页：questions-题目管理，progress-用户进度
    userProgressList: [],
    totalUsers: 0,
    totalQuestions: 0,
    averageCompletion: 0,
    loading: false,
    questions: [],  // 题目列表
    questionType: 'vocabulary',  // 当前选中的题目类型：vocabulary-词汇，sentence-句子
    searchQuery: '',  // 搜索关键词
    levelIndex: 0,  // 当前选中的难度级别索引
    newQuestion: {  // 新题目表单数据
      type: 'vocabulary',
      word: '',
      sentence: '',
      topic: '',
      level: '初级'
    },
    levelOptions: ['初级','中级','高级']
  },

  onLoad: function() {
    // 检查管理员登录状态
    const adminInfo = wx.getStorageSync('adminInfo');
    if (!adminInfo) {
      wx.redirectTo({
        url: '/pages/adminLogin/adminLogin'
      });
      return;
    }
    // 初始化 levelOptions
    let levelOptions = this.data.questionType === 'vocabulary' ? ['初级','中级','高级'] : ['简单','较简单','中等','较难','难'];
    this.setData({
      levelOptions: levelOptions
    });
    this.loadQuestions();
    this.loadQuestionStats();
  },

  // 切换标签页
  switchTab: function(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ activeTab: tab });
    // 切换到题目管理时刷新题目列表
    if(tab === 'questions'){
      this.loadQuestions();
    }
  },

  // 切换题目类型
  switchQuestionType: function(e) {
    const type = e.currentTarget.dataset.type;
    let level = '初级';
    // 词汇和句子难度体系不同，词汇：初级/中级/高级，句子：简单/较简单/中等/较难/难
    let levelOptions = type === 'vocabulary' ? ['初级','中级','高级'] : ['简单','较简单','中等','较难','难'];
    this.setData({
      questionType: type,
      'newQuestion.type': type,
      'newQuestion.level': levelOptions[0],
      levelOptions: levelOptions
    });
    this.loadQuestions();
  },

  // 加载题目列表
  loadQuestions: function() {
    this.setData({ loading: true });
    const collection = this.data.questionType === 'vocabulary' ? 'vocabulary' : 'sentence';
    wx.cloud.callFunction({
      name: 'manageQuestions',
      data: {
        adminToken: (wx.getStorageSync('adminInfo') || {}).token,
        action: 'get',
        type: collection,
        data: {
          level: this.data.newQuestion.level
        }
      }
    })
      .then(res => {
        let questions = res.result.result || [];
        // 根据搜索关键词筛选
        if (this.data.searchQuery) {
          const query = this.data.searchQuery.toLowerCase();
          questions = questions.filter(q => {
            if (this.data.questionType === 'vocabulary') {
              return q.word.toLowerCase().includes(query);
            } else {
              return q.topic.toLowerCase().includes(query) || 
                     q.sentence.toLowerCase().includes(query);
            }
          });
        }
        this.setData({
          questions: questions,
          loading: false
        });
      })
      .catch(err => {
        console.error('获取题目列表失败：', err);
        wx.showToast({
          title: '加载失败',
          icon: 'none'
        });
        this.setData({ loading: false });
      });
  },

  // 添加新题目
  addQuestion: function(e) {
    const type = e.currentTarget.dataset.type;
    wx.navigateTo({
      url: type === 'vocabulary' ? '/pages/adminVocabularyEdit/adminVocabularyEdit' : '/pages/adminSentenceEdit/adminSentenceEdit'
    });
  },

  // 编辑题目
  editQuestion: function(e) {
    const id = e.currentTarget.dataset.id;
    const type = this.data.questionType;
    wx.navigateTo({
      url: type === 'vocabulary' ?
        `/pages/adminVocabularyEdit/adminVocabularyEdit?id=${id}` :
        `/pages/adminSentenceEdit/adminSentenceEdit?id=${id}`
    });
  },

  // 删除题目
  deleteQuestion: function(e) {
    const id = e.currentTarget.dataset.id;
    const collection = this.data.questionType === 'vocabulary' ? 'vocabulary' : 'sentence';

    wx.showModal({
      title: '确认删除',
      content: '确定要删除这个题目吗？',
      success: (res) => {
        if (res.confirm) {
          wx.cloud.callFunction({
          name: 'manageQuestions',
          data: {
            adminToken: (wx.getStorageSync('adminInfo') || {}).token,
            action: 'delete',
            type: collection,
            data: { _id: id }
          }
        })
            .then(() => {
              wx.showToast({
                title: '删除成功',
                icon: 'success'
              });
              this.loadQuestions();
              this.loadQuestionStats();
            })
            .catch(err => {
              console.error('删除题目失败：', err);
              wx.showToast({
                title: '删除失败',
                icon: 'none'
              });
            });
        }
      }
    });
  },

  // 表单输入处理
  onInput: function(e) {
    const { field } = e.currentTarget.dataset;
    let value = e.detail.value;
    // picker 组件返回的是索引，需要转换为对应难度
    if(field === 'level'){
      let options = this.data.levelOptions || (this.data.questionType === 'vocabulary' ? ['初级','中级','高级'] : ['简单','较简单','中等','较难','难']);
      value = options[parseInt(value)] || value;
      // 切换难度时刷新题目
      this.setData({
        [`newQuestion.level`]: value,
        levelIndex: parseInt(value)
      });
      this.loadQuestions();
      return;
    }
    this.setData({
      [`newQuestion.${field}`]: value
    });
  },

  // 搜索输入处理
  onSearchInput: function(e) {
    this.setData({
      searchQuery: e.detail.value
    });
    this.loadQuestions();
  },

  // 加载用户进度数据
  loadUserProgress: function() {
    this.loadQuestionStats();
  },

  // 加载题目统计数据
  loadQuestionStats: function() {
    wx.cloud.callFunction({
      name: 'manageQuestions',
      data: {
        adminToken: (wx.getStorageSync('adminInfo') || {}).token,
        action: 'get_stats',
        type: 'vocabulary',
        data: {}
      }
    }).then(response => {
      const result = response.result || {};
      if (!result.success) throw new Error(result.message || '加载失败');
      const stats = result.result || {};
      const totalQuestions = Number(stats.totalQuestions || 0);
      const progressList = stats.progressList || [];
      let totalCompleted = 0;
      const formattedList = progressList.map(item => {
        const completed = Number(item.completedCount || 0);
        totalCompleted += completed;
        return Object.assign({}, item, {
          completionRate: totalQuestions ? `${(completed / totalQuestions * 100).toFixed(1)}%` : '0%',
          lastPracticeTime: item.updatedAt ? new Date(item.updatedAt).toLocaleString() : '未知'
        });
      });
      this.setData({
        totalQuestions,
        userProgressList: formattedList,
        totalUsers: progressList.length,
        averageCompletion: progressList.length ? (totalCompleted / progressList.length).toFixed(1) : 0,
        loading: false
      });
    }).catch(error => {
      wx.showToast({ title: error.message || '统计加载失败', icon: 'none' });
      this.setData({ loading: false });
    });
  },

  // 导出统计数据
  exportStats: function() {
    const stats = {
      totalUsers: this.data.totalUsers,
      totalQuestions: this.data.totalQuestions,
      averageCompletion: this.data.averageCompletion,
      userProgressList: this.data.userProgressList
    };

    // 将统计数据转换为CSV格式
    let csv = '用户ID,完成题目数,句子练习数,普通练习数,完成率,最后练习时间\n';
    stats.userProgressList.forEach(user => {
      csv += `${user._openid},${user.completedCount},${user.sentenceCount || 0},${user.normalCount || 0},${user.completionRate},${user.lastPracticeTime}\n`;
    });

    // 使用小程序API保存文件
    const fs = wx.getFileSystemManager();
    const filePath = `${wx.env.USER_DATA_PATH}/practice_stats_${Date.now()}.csv`;

    fs.writeFile({
      filePath: filePath,
      data: csv,
      encoding: 'utf8',
      success: () => {
        wx.showToast({
          title: '导出成功',
          icon: 'success'
        });
      },
      fail: (err) => {
        console.error('导出失败：', err);
        wx.showToast({
          title: '导出失败',
          icon: 'none'
        });
      }
    });
  },

  // 刷新数据
  onPullDownRefresh: function() {
    this.loadQuestionStats();
    wx.stopPullDownRefresh();
  },

  // 退出登录
  logout: function() {
    wx.showModal({
      title: '确认退出',
      content: '确定要退出管理员账号吗？',
      success: (res) => {
        if (res.confirm) {
          // 清除管理员登录状态
          wx.removeStorageSync('adminInfo');
          app.globalData.isAdminLoggedIn = false;
          app.globalData.adminInfo = null;
          // 返回登录页
          wx.redirectTo({
            url: '/pages/adminLogin/adminLogin'
          });
        }
      }
    });
  }
});
