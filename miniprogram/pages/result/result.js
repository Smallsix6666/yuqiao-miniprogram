Page({
  data: {
    testType: '',
    score: '',
    correctCount: 0,
    totalCount: 0,
    accuracy: '',
    resultText: '',
    evaluation: ''
  },
  
  onLoad(options) {
    // 从URL参数获取分数信息
    const type = options.type === 'identification' ? '语词听觉辨认' : '执行指令测试';
    const scoreParts = options.score.split('/');
    const correct = parseInt(scoreParts[0]);
    const total = parseInt(scoreParts[1]);
    const accuracy = Math.round((correct / total) * 100);
    
    // 根据准确率生成评价
    let resultText = '';
    let evaluation = '';
    
    if (accuracy >= 90) {
      resultText = '优秀';
      evaluation = '你的表现非常出色！能够准确理解并执行指令，认知能力良好。';
    } else if (accuracy >= 70) {
      resultText = '良好';
      evaluation = '你做得很好！大部分指令都能正确执行，只有少数需要注意。继续保持练习！';
    } else if (accuracy >= 50) {
      resultText = '一般';
      evaluation = '你的表现基本合格，但还有提升空间。建议多进行类似训练，提高注意力和反应能力。';
    } else {
      resultText = '需加强';
      evaluation = '别灰心，认知能力可以通过训练提高。建议每天进行针对性练习，逐步提升理解和执行能力。';
    }
    
    this.setData({
      testType: type,
      score: `${correct}/${total}`,
      correctCount: correct,
      totalCount: total,
      accuracy: `${accuracy}%`,
      resultText: resultText,
      evaluation: evaluation
    });
  },
  
  // 重新测试
  retryTest() {
    const testType = this.data.testType === '语词听觉辨认' ? 'identification' : 'instruction';
    wx.navigateBack({
      delta: 1,
      success: () => {
        setTimeout(() => {
          wx.navigateTo({
            url: `/pages/${testType}/${testType}`
          });
        }, 300);
      }
    });
  },
  
  // 返回首页
  backToHome() {
    wx.navigateBack({
      delta: 2
    });
  }
});