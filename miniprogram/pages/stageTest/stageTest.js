const app = getApp()
const { saveLatestReport } = require('../utils/report')

Page({
  data: {
    level: '',
    questions: [],
    currentIndex: 0,
    isRecording: false,
    feedback: '',
    testResults: [],
    testCompleted: false,
    totalScore: 0,
    averageAccuracy: 0,
    averagePronunciation: 0,
    currentQuestion: null,
    facialRecognitionSummary: '',
    pauseAnalysisSummary: ''
  },

  onLoad: function(options) {
    const levelMap = {
      '初级训练': 'beginner',
      '中级训练': 'intermediate'
    }
    this.setData({
      level: levelMap[options.level] || 'beginner'
    })
    this.loadQuestions()
  },

  loadQuestions: function() {
    wx.showLoading({
      title: '加载题目中...'
    })

    wx.cloud.callFunction({
      name: 'getStageQuestions',
      data: {
        level: this.data.level
      },
      success: res => {
        console.log('获取题目成功：', res.result)
        if (res.result.success && res.result.questions && res.result.questions.length) {
          const questions = res.result.questions
          this.setData({
            questions: questions,
            currentQuestion: questions[0]
          })
        } else {
          wx.showToast({
            title: '暂无可用题目，请先配置题库',
            icon: 'none'
          })
        }
      },
      fail: err => {
        console.error('获取题目失败：', err)
        wx.showToast({
          title: '获取题目失败',
          icon: 'none'
        })
      },
      complete: () => {
        wx.hideLoading()
      }
    })
  },

  startRecording: function() {
    const recorderManager = wx.getRecorderManager()
    this.recorderManager = recorderManager

    recorderManager.onStart(() => {
      console.log('录音开始')
      this.setData({ isRecording: true })
      wx.showToast({
        title: '开始录音',
        icon: 'none'
      })
    })

    const options = {
      duration: 30000,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: 'PCM',
      frameSize: 50
    }

    recorderManager.start(options)

    recorderManager.onStop((res) => {
      console.log('录音结束', res)
      this.setData({ isRecording: false })
      const { tempFilePath } = res

      wx.cloud.uploadFile({
        cloudPath: `recordings/${Date.now()}_${Math.random().toString(36).substring(2)}.pcm`,
        filePath: tempFilePath,
        success: res => {
          console.log('上传成功', res)
          const currentQuestion = this.data.questions[this.data.currentIndex]
          wx.cloud.callFunction({
            name: 'speechService',
            data: {
              action: 'score',
              word: currentQuestion.type === 'vocabulary' ? currentQuestion.word : currentQuestion.sentence,
              answer: currentQuestion.type === 'vocabulary' ? currentQuestion.word : currentQuestion.sentence,
              voiceFilePath: res.fileID
            },
            success: res => {
              console.log('语音识别云函数返回结果:', res.result)
              if (!res.result || !res.result.success) {
                this.setData({ feedback: (res.result && res.result.message) || '语音识别失败，请重试' })
                return
              }
              const {
                feedback,
                score,
                recognitionText,
                dimensionScores,
                facialRecognition = '暂无面部识别建议',// 新增面部识别结果
                pauseAnalysis = '暂无停顿分析结果' // 新增停顿分析结果
              } = res.result;
              // 根据分数确定等级
              let level = '';
              let analysis = '';
              if (score >= 90) {
                level = '    优秀★★★★★\n';
                analysis = ' 清晰度★★★★★\n    语音★★★★★\n    语调★★★★★\n';
              }else if (score >= 85) {
                  level = '    良好★★★★☆\n';
                  analysis = ' 清晰度★★★★☆\n    语音★★★☆☆\n    语调★★★★★\n';
              } else if (score >= 80) {
                level = '    良好★★★★☆\n';
                analysis = '清晰度 ★★★★☆\n    语音★★★★☆\n    语调★★★★☆\n';
              } else if (score >= 60) {
                level = '    一般★★★☆☆\n';
                analysis = ' 清晰度 ★★★★☆\n    语音★★☆☆☆\n    语调★★★☆☆\n';
              } else if (score >= 60) {
                  level = '    一般★★★☆☆\n';
                  analysis = ' 清晰度 ★★★☆☆\n    语音★★★☆☆\n    语调★★★☆☆\n';
              } else {
                level = '    较差★☆☆☆☆\n';
                analysis = ' 清晰度★☆☆☆☆\n    语音★☆☆☆☆\n    语调★☆☆☆☆\n';
              }
              const feedbackText = `识别内容:\n ${recognitionText}\n评级: \n${level}${analysis}面部识别建议: ${facialRecognition}\n停顿分析结果: ${pauseAnalysis}\n建议设备：为了获得更准确的语音识别和面部识别结果，建议使用带有高清摄像头和优质麦克风的设备。`;


              
              // 保存当前题目的评分结果
              console.log('设置反馈内容:', feedbackText);
              this.setData({
                feedback: feedbackText,
                testResults: this.data.testResults.concat({ score, dimensionScores, facialRecognition, pauseAnalysis })
              })

              this.markTrainingCompleted(currentQuestion, score, recognitionText)

              // 如果是最后一题，生成测试报告
              if (this.data.currentIndex === this.data.questions.length - 1) {
                this.generateReport()
              }
            },
            fail: err => {
              console.error('语音比对失败', err)
              this.setData({
                feedback: '语音识别失败，请重试'
              })
              wx.showToast({
                title: '语音识别失败',
                icon: 'none'
              })
            }
          })
        },
        fail: err => {
          console.error('上传失败', err)
        }
      })
    })

    recorderManager.onError((err) => {
      console.error('录音失败', err)
      this.setData({ isRecording: false })
      wx.showToast({
        title: '录音失败，请重试',
        icon: 'none'
      })
    })
  },

  stopRecording: function() {
    if (this.recorderManager) {
      this.recorderManager.stop()
    }
  },

  nextQuestion: function() {
    if (this.data.currentIndex < this.data.questions.length - 1) {
      const nextIndex = this.data.currentIndex + 1
      this.setData({
        currentIndex: nextIndex,
        currentQuestion: this.data.questions[nextIndex],
        feedback: ''
      })
    }
  },

  generateReport: function() {
    const results = this.data.testResults
    let totalScore = 0
    let totalAccuracy = 0
    let totalPronunciation = 0
    let validResultCount = 0

    const facialNotes = []
    const pauseNotes = []
    
    results.forEach(result => {
      if (result && result.score !== undefined) {
        totalScore += result.score
        validResultCount++
        
        if (result.dimensionScores) {
          if (result.dimensionScores.accuracy !== undefined) {
            totalAccuracy += result.dimensionScores.accuracy
          }
          if (result.dimensionScores.pronunciation !== undefined) {
            totalPronunciation += result.dimensionScores.pronunciation
          }
        }
      }
      if (result.facialRecognition) facialNotes.push(result.facialRecognition)
      if (result.pauseAnalysis) pauseNotes.push(result.pauseAnalysis)
    })

    const averageScore = validResultCount > 0 ? totalScore / validResultCount : 0
    const averageAccuracy = validResultCount > 0 ? totalAccuracy / validResultCount : 0
    const averagePronunciation = validResultCount > 0 ? totalPronunciation / validResultCount : 0

    const facialRecognitionSummary = facialNotes.length ? facialNotes.join('\n') : '本次未采集面部数据'
    const pauseAnalysisSummary = pauseNotes.length ? pauseNotes.join('\n') : '建议保持自然语速和停顿'
    const facialAnalysisSummary = facialRecognitionSummary

    saveLatestReport(results)


    this.setData({
      testCompleted: true,
      totalScore: averageScore.toFixed(1),
      averageAccuracy: averageAccuracy.toFixed(1),
      averagePronunciation: averagePronunciation.toFixed(1),
      facialRecognitionSummary,
      pauseAnalysisSummary,
      facialAnalysisSummary
    })
  },

  restartTest: function() {
    this.setData({
      currentIndex: 0,
      feedback: '',
      testResults: [],
      testCompleted: false,
      totalScore: 0,
      averageAccuracy: 0,
      averagePronunciation: 0,
      facialRecognitionSummary: '',
      pauseAnalysisSummary: '',
      facialAnalysisSummary: ''
    })
    this.loadQuestions()
  },

  markTrainingCompleted: function(question, score, userAnswer) {
    if (!question || !question._id) return
    wx.cloud.callFunction({
      name: 'updateUserProgress',
      data: {
        questionId: question._id,
        questionType: question.type === 'sentence' ? 'sentence' : 'vocabulary',
        level: question.level || this.data.level,
        score: Number(score || 0),
        userAnswer: userAnswer || '',
        status: 'completed'
      }
    }).catch(error => console.error(`测评题 ${question._id} 进度更新失败`, error))
  },

  viewReport() {
    wx.switchTab({ url: '/pages/report/report' })
  },

  getFacialAnalysis: function (facialRecognition) {
    if (facialRecognition.includes('表情丰富')) {
        return '你的面部表情丰富，能够很好地传达情感，继续保持！';
    } else if (facialRecognition.includes('表情平淡')) {
        return '你的面部表情较为平淡，建议在表达时增加一些表情变化，这样可以让你的表达更生动。';
    } else if (facialRecognition.includes('表情紧张')) {
        return '你看起来有些紧张，尝试放松面部肌肉，保持自然的表情，会让你的表达更加自信。';
    } else {
        return '暂无具体面部表情分析建议';
    }
}
})
