const { saveLatestReport } = require('../utils/report');

Page({
  data: {
    practiceItem: {},
    practiceItems: [],
    currentIndex: 0,
    selectedItems: [],
    level: '初级',
    userInput: '',       // 用户输入内容
    showResult: false,   // 是否显示评估结果
    accuracy: 0,         // 准确度
    feedback: ''         // 评估反馈
  },

  onLoad: function (options) {
    // 处理训练级别
    const rawLevel = options.level || '初级';
    const cleanLevel = rawLevel.replace('训练', '');
    this.setData({ level: cleanLevel });
    // 加载题目
    this.loadPracticeItems(cleanLevel);
  },

  loadPracticeItems: function () {
    // 云数据库获取词汇数据
    const db = wx.cloud.database()
    const MAX_LIMIT = 20
    db.collection('vocabulary').count().then(countRes => {
      const total = countRes.total
      console.log('数据库实际总数:', total)
      const batchTimes = Math.ceil(total / MAX_LIMIT)
      const tasks = []
      for (let i = 0; i < batchTimes; i++) {
        tasks.push(db.collection('vocabulary').skip(i * MAX_LIMIT).limit(MAX_LIMIT).get())
      }
      return Promise.all(tasks)
    }).then(res => {
      const allItems = res.reduce((acc, cur) => acc.concat(cur.data), [])
      console.log('实际获取总数据量:', allItems.length)
      // 设置正确答案为word字段
      const processedItems = allItems.map(item => ({
        ...item,
        answer: item.word  // 正确答案取自word字段（不展示）
      }));
      // 随机选择题目
      const selectedItems = this.getRandomItems(processedItems, 5);
      this.setData({
        practiceItems: processedItems,
        selectedItems: selectedItems,
        practiceItem: selectedItems[0], // 初始显示第一题
        currentIndex: 0
      });
    }).catch(err => {
      console.error('加载练习项失败', err);
      wx.showToast({ title: '加载题目失败', icon: 'none' });
    });
  },

  // 随机选择题目
  getRandomItems: function (allItems, count) {
    if (!Array.isArray(allItems) || allItems.length === 0) {
      return [];
    }
    const shuffled = allItems.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled.slice(0, count);
  },

  // 监听输入变化
  onInputChange: function(e) {
    this.setData({
      userInput: e.detail.value,
      showResult: false  // 输入变化时隐藏结果
    });
  },

  // 提交答案并评估
  submitAnswer: function() {
    const { userInput, practiceItem } = this.data;
    const correctAnswer = practiceItem.answer || '';
    
    if (!userInput.trim()) {
      wx.showToast({ title: '请输入内容', icon: 'none' });
      return;
    }
    // 计算准确度
    const accuracy = this.calculateAccuracy(userInput, correctAnswer);
    // 生成反馈
    let feedback = '';
    if (accuracy === 100) {
      feedback = '太棒了，完全正确！';
    } else if (accuracy >= 70) {
      feedback = '不错哦，很接近正确答案了！';
    } else if (accuracy >= 30) {
      feedback = '还需要努力，再试试吧！';
    } else {
      feedback = `不太对哦，正确答案是：${correctAnswer}`;
    }
    const selectedItems = this.data.selectedItems.slice();
    selectedItems[this.data.currentIndex] = Object.assign({}, selectedItems[this.data.currentIndex], {
      score: accuracy,
      userAnswer: userInput.trim(),
      dimensionScores: { comprehension: accuracy, vocabulary: accuracy, accuracy }
    });
    this.setData({ accuracy, feedback, showResult: true, selectedItems });
  },

  // 计算输入与正确答案的匹配度
  calculateAccuracy: function(input, answer) {
    if (!input || !answer) return 0;
    // 小写比较，提升容错性
    const inputLower = input.toLowerCase();
    const answerLower = answer.toLowerCase();
    // 完全匹配
    if (inputLower === answerLower) return 100;
    // 计算字符匹配数
    let matchCount = 0;
    const minLength = Math.min(inputLower.length, answerLower.length);
    for (let i = 0; i < minLength; i++) {
      if (inputLower[i] === answerLower[i]) matchCount++;
    }
    // 基于最长字符串计算准确度
    const maxLength = Math.max(inputLower.length, answerLower.length);
    return Math.round((matchCount / maxLength) * 100);
  },

  // 上一题
  prevItem: function () {
    const { currentIndex, selectedItems } = this.data;
    if (currentIndex > 0) {
      this.setData({
        currentIndex: currentIndex - 1,
        practiceItem: selectedItems[currentIndex - 1],
        userInput: '',
        showResult: false,
        accuracy: 0,
        feedback: ''
      });
    } else {
      wx.showToast({ title: '已经是第一题了', icon: 'none' });
    }
  },

  // 下一题（最后一题跳转到报告页）
  nextItem: function () {
    const { currentIndex, selectedItems } = this.data;
    if (currentIndex < selectedItems.length - 1) {
      this.setData({
        currentIndex: currentIndex + 1,
        practiceItem: selectedItems[currentIndex + 1],
        userInput: '',
        showResult: false,
        accuracy: 0,
        feedback: ''
      });
    } else {
      if (!saveLatestReport(selectedItems)) {
        wx.showToast({ title: '请先提交本题答案', icon: 'none' });
        return;
      }
      wx.switchTab({ url: '/pages/report/report' });
    }
  }
});
