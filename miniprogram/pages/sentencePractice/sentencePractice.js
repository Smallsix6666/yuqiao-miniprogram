const db = wx.cloud.database();
const { saveLatestReport } = require('../utils/report');

const SENTENCE_LEVELS = {
  '初级训练': ['简单'],
  '中级训练': ['较简单', '中等'],
  '高级训练': ['较难', '困难']
};

Page({
  data: {
    practiceItems: [],
    stageLevel: '',
    currentIndex: 0,
    practiceItem: {
      abbreviation: '加载中...', // 缩写语句（练习提示）
      fullExample: '加载中...'    // 完整语句（评分基准）
    },
    answerComparison: null,
    userAnswer: '',
    score: 0,
    feedback: '',
    isRecording: false,
    isCameraOpen: false,
    facialAnalysis: '',
    pauseFeedback: '',
    comprehensiveFeedback: '',
    showToast: false,
    toastMessage: '',
    toastType: 'info',
    recorderManager: null,
    audioChunks: [],
    // 新增：手环数据
    wristbandConnected: false,
    realtimeFeedback: null,
    heartRate: 0,
    stressLevel: '适中',
    multimodalScore: 0,
    // 新增：人脸图片捕获
    cameraContext: null,
    facialImageUrls: [], // 录音过程中捕获的人脸图片URL数组
    captureInterval: null // 定时捕获图片的定时器
  },

  onLoad: function(options = {}) {
    this.setData({ stageLevel: options.level || '' });
    this.loadPracticeItems();
    this.requestPermissions();
    this.startWristbandMonitoring(); // 开始手环数据监听
    // 初始化相机上下文
    this.setData({
      cameraContext: wx.createCameraContext()
    });
  },

  // 页面卸载时停止手环监听
  onUnload: function() {
    this.stopWristbandMonitoring();
  },

  // 返回上一页
  navigateBack() {
    wx.navigateBack({
      delta: 1,
      fail: () => {
        wx.switchTab({ url: '/pages/index/index', fail: () => this.showToast('返回失败', 'error') });
      }
    });
  },

  // 显示提示弹窗
  showToast(message, type = "info") {
    this.setData({ showToast: true, toastMessage: message, toastType: type });
    setTimeout(() => this.setData({ showToast: false }), 3000);
  },

  // 隐藏提示弹窗
  hideToast() {
    this.setData({ showToast: false });
  },

  // 申请权限（摄像头和录音）
  requestPermissions() {
    wx.getSetting({
      success: (res) => {
        // 摄像头权限
        if (!res.authSetting['scope.camera']) {
          wx.authorize({
            scope: 'scope.camera',
            success: () => console.log('摄像头权限已授权'),
            fail: () => wx.showModal({
              title: '提示',
              content: '请授权摄像头权限以获得更好的练习体验',
              success: (res) => res.confirm && wx.openSetting()
            })
          });
        }
        // 录音权限
        if (!res.authSetting['scope.record']) {
          wx.authorize({
            scope: 'scope.record',
            success: () => console.log('录音权限已授权'),
            fail: () => wx.showModal({
              title: '提示',
              content: '请授权录音权限以进行练习',
              success: (res) => res.confirm && wx.openSetting()
            })
          });
        }
      }
    });
  },

  // 加载题目数据（替换为云数据库获取，原模拟数据逻辑已移除）
  loadPracticeItems: async function() {
    try {
      // 从云数据库"sentence"集合获取数据
      const levels = SENTENCE_LEVELS[this.data.stageLevel] || [];
      const collection = db.collection('sentence');
      const createQuery = () => levels.length
        ? collection.where({ level: db.command.in(levels) })
        : collection;
      const countResult = await createQuery().count();
      const batchSize = 20;
      const tasks = [];
      for (let offset = 0; offset < countResult.total; offset += batchSize) {
        tasks.push(createQuery().skip(offset).limit(batchSize).get());
      }
      const responses = await Promise.all(tasks);
      const items = responses.reduce((all, response) => all.concat(response.data || []), []);

      // 数据格式适配：确保数据库字段（topic对应abbreviation，sentence对应fullExample）
      const validItems = items.filter(item => {
        // 校验数据库中必须包含topic和sentence字段，且sentence不为空字符串
        return item.topic && item.sentence && typeof item.sentence === 'string' && item.sentence.trim() !== '';
      }).map(item => ({
        _id: item._id,
        level: item.level,
        // 映射为页面所需的字段格式
        abbreviation: item.topic, // 数据库topic字段 → 页面abbreviation（练习提示）
        fullExample: item.sentence // 数据库sentence字段 → 页面fullExample（完整语句）
      }));

      // 处理无有效数据的情况
      if (validItems.length === 0) {
        this.showToast('无有效题目数据（请检查数据库）', 'error');
        // 提供默认题目避免页面空白，保持与原模拟数据格式一致
        const defaultItems = [
          { abbreviation: "他在看书", fullExample: "小明正坐在书房里认真地阅读一本历史书" },
          { abbreviation: "雨下得很大", fullExample: "夏天的午后，瓢泼大雨倾盆而下，路面很快积起了水洼" },
          { abbreviation: "她很开心", fullExample: "收到生日礼物的那一刻，小红的脸上洋溢着灿烂的笑容" },
          { abbreviation: "太阳出来了", fullExample: "清晨，金色的太阳从东方缓缓升起，照亮了整个村庄" }
        ];
        this.setData({
          practiceItems: defaultItems,
          practiceItem: defaultItems[0]
        });
        return;
      }

      // 随机打乱题目（与原模拟数据逻辑一致）
      const shuffledItems = validItems.sort(() => Math.random() - 0.5);
      this.setData({
        practiceItems: shuffledItems,
        practiceItem: shuffledItems[0]
      });

      this.showToast(`成功加载 ${shuffledItems.length} 道题`, 'success');
    } catch (err) {
      console.error('获取题目失败：', err);
      this.showToast('获取题目失败，请重试', 'error');
      // 网络错误时提供默认题目，保持与原模拟数据格式一致
      const defaultItems = [
        { abbreviation: "他在看书", fullExample: "小明正坐在书房里认真地阅读一本历史书" },
        { abbreviation: "雨下得很大", fullExample: "夏天的午后，瓢泼大雨倾盆而下，路面很快积起了水洼" },
        { abbreviation: "她很开心", fullExample: "收到生日礼物的那一刻，小红的脸上洋溢着灿烂的笑容" },
        { abbreviation: "太阳出来了", fullExample: "清晨，金色的太阳从东方缓缓升起，照亮了整个村庄" }
      ];
      this.setData({
        practiceItems: defaultItems,
        practiceItem: defaultItems[0]
      });
    }
  },

  // 输入框内容变化
  onInput(e) {
    this.setData({ userAnswer: e.detail.value });
  },

  // 检查答案（与完整语句比对）
  checkAnswer() {
    const currentItem = this.data.practiceItems[this.data.currentIndex];
    const userAnswer = this.data.userAnswer.trim();
    const correctAnswer = currentItem.fullExample;

    if (!userAnswer) {
      this.showToast('请输入答案', 'warning');
      return;
    }

    // 移除标点符号增强容错性
    const userAnswerClean = userAnswer.replace(/[，。！？、,.!?]/g, '');
    const correctAnswerClean = correctAnswer.replace(/[，。！？、,.!?]/g, '');

    // 评分逻辑
    let score = 0;
    let analysis = '';
    if (userAnswerClean === correctAnswerClean) {
      score = 100;
      analysis = '完美！你的答案与完整语句完全一致。';
    } else if (this.calculateSimilarity(userAnswerClean, correctAnswerClean) > 0.8) {
      score = 80;
      analysis = '非常好！与完整语句高度相似，仅有少量差异。';
    } else if (this.calculateSimilarity(userAnswerClean, correctAnswerClean) > 0.6) {
      score = 60;
      analysis = '不错！基本符合完整语句的表达，部分细节可优化。';
    } else if (this.calculateSimilarity(userAnswerClean, correctAnswerClean) > 0.4) {
      score = 40;
      analysis = '已表达核心意思，但与完整语句差异较明显。';
    } else {
      score = 20;
      analysis = '与完整语句差距较大，建议参考示例优化表达。';
    }

    this.setData({
      answerComparison: { correctAnswer, userAnswer, score, analysis },
      score
    });

    // 更新当前题目的练习记录
    const updatedItems = [...this.data.practiceItems];
    updatedItems[this.data.currentIndex] = {
      ...currentItem,
      userAnswer,
      score
    };
    this.setData({ practiceItems: updatedItems });

    this.markTrainingCompleted(currentItem, score, userAnswer);

    this.generateReport();
    this.showToast('答案已提交', 'success');
  },

  // 文本相似度计算（编辑距离算法）
  calculateSimilarity(str1, str2) {
    const len1 = str1.length;
    const len2 = str2.length;
    const matrix = Array(len1 + 1).fill().map(() => Array(len2 + 1).fill(0));

    // 初始化边界
    for (let i = 0; i <= len1; i++) matrix[i][0] = i;
    for (let j = 0; j <= len2; j++) matrix[0][j] = j;

    // 计算编辑距离
    for (let i = 1; i <= len1; i++) {
      for (let j = 1; j <= len2; j++) {
        const cost = str1[i - 1] === str2[j - 1] ? 0 : 1;
        matrix[i][j] = Math.min(
          matrix[i - 1][j] + 1,    // 删除
          matrix[i][j - 1] + 1,    // 插入
          matrix[i - 1][j - 1] + cost // 替换
        );
      }
    }

    // 计算相似度（1 - 编辑距离/最长字符串长度）
    return 1 - matrix[len1][len2] / Math.max(len1, len2);
  },

  // 跳转到报告页（核心修改：确保正确跳转至report页面）
  navigateToReport() {
    // 验证是否有练习数据
    const validRecords = this.data.practiceItems.filter(item => item.score !== undefined);
    if (validRecords.length === 0) {
      this.showToast('请先完成至少一题练习', 'warning');
      return;
    }

    saveLatestReport(this.data.practiceItems);
    wx.switchTab({
      url: '/pages/report/report',
      fail: () => this.showToast('跳转报告页失败', 'error')
    });
  },

  // 生成报告
  generateReport() {
    const report = {
      totalQuestions: this.data.practiceItems.length,
      currentQuestion: this.data.currentIndex + 1,
      currentScore: this.data.score,
      suggestions: this.generateSuggestions(this.data.score)
    };
    this.setData({ report });
  },

  // 生成建议
  generateSuggestions(score) {
    if (score >= 90) return '你的表达与完整语句完全一致，非常出色！';
    if (score >= 70) return '整体表达接近完整语句，注意细节即可。';
    if (score >= 50) return '已掌握核心表达，可参考完整语句丰富细节。';
    return '建议模仿完整语句的表达结构，增加细节描述。';
  },

  markTrainingCompleted(item, score, userAnswer) {
    if (!item || !item._id) return;
    wx.cloud.callFunction({
      name: 'updateUserProgress',
      data: {
        questionId: item._id,
        questionType: 'sentence',
        level: item.level || this.data.stageLevel,
        score: Number(score || 0),
        userAnswer: userAnswer || '',
        status: 'completed'
      }
    }).catch(error => console.error(`语句 ${item._id} 进度更新失败`, error));
  },

  // 上一题
  prevItem() {
    if (this.data.currentIndex > 0) {
      const newIndex = this.data.currentIndex - 1;
      this.setData({
        currentIndex: newIndex,
        practiceItem: this.data.practiceItems[newIndex],
        userAnswer: '',
        answerComparison: null,
        feedback: '',
        facialAnalysis: '',
        pauseFeedback: '',
        comprehensiveFeedback: ''
      });
      this.showToast(`第${newIndex + 1}题`);
    } else {
      this.showToast('已经是第一题了', 'info');
    }
  },

  // 下一题（最后一题跳转报告页）
  nextItem() {
    if (this.data.currentIndex < this.data.practiceItems.length - 1) {
      const newIndex = this.data.currentIndex + 1;
      this.setData({
        currentIndex: newIndex,
        practiceItem: this.data.practiceItems[newIndex],
        userAnswer: '',
        answerComparison: null,
        feedback: '',
        facialAnalysis: '',
        pauseFeedback: '',
        comprehensiveFeedback: ''
      });
      this.showToast(`第${newIndex + 1}题`);
    } else {
      // 最后一题点击下一题时跳转报告页
      this.navigateToReport();
    }
  },

  // 切换录音状态
  toggleRecording() {
    this.data.isRecording ? this.stopRecording() : this.startRecording();
  },

  // 开始录音
  startRecording() {
    const recorderManager = wx.getRecorderManager();
    this.setData({ recorderManager, audioChunks: [], facialImageUrls: [] });

    recorderManager.onFrameRecorded((res) => {
      if (!res.isLastFrame) this.data.audioChunks.push(res.frameBuffer);
    });

    recorderManager.onStart(() => {
      console.log('录音开始');
      this.setData({ isRecording: true, isCameraOpen: true });
      this.showToast('开始录音...');
      
      // 开始定时捕获人脸图片（每0.5秒捕获一次）
      this.startCapturingFacialImages();
    });

    const options = {
      duration: 120000,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: 'PCM',
      frameSize: 50
    };

    recorderManager.start(options);

    recorderManager.onError((err) => {
      console.error('录音失败', err);
      this.setData({ isRecording: false, isCameraOpen: false });
      this.stopCapturingFacialImages(); // 停止捕获图片
      this.showToast('录音失败，请重试', 'error');
    });
  },

  // 开始定时捕获人脸图片
  startCapturingFacialImages() {
    const cameraContext = this.data.cameraContext;
    if (!cameraContext) {
      console.warn('相机上下文未初始化');
      return;
    }

    // 每0.5秒捕获一张照片，用于动态表情分析
    this.captureInterval = setInterval(() => {
      cameraContext.takePhoto({
        quality: 'low', // 使用低质量图片减少传输时间
        success: (res) => {
          // 上传图片到云存储
          wx.cloud.uploadFile({
            cloudPath: `facialImages/${Date.now()}_${Math.random().toString(36).substring(2)}.jpg`,
            filePath: res.tempImagePath,
            success: (uploadRes) => {
              // 保存图片URL
              const imageUrls = this.data.facialImageUrls;
              imageUrls.push(uploadRes.fileID);
              
              // 限制最多保存10张图片
              if (imageUrls.length > 10) {
                imageUrls.shift();
              }
              
              this.setData({ facialImageUrls: imageUrls });
              console.log(`人脸图片已上传，当前共 ${imageUrls.length} 张`);
            },
            fail: (err) => {
              console.error('上传人脸图片失败：', err);
            }
          });
        },
        fail: (err) => {
          console.error('捕获人脸图片失败：', err);
        }
      });
    }, 500); // 每500ms捕获一次
  },

  // 停止捕获人脸图片
  stopCapturingFacialImages() {
    if (this.captureInterval) {
      clearInterval(this.captureInterval);
      this.captureInterval = null;
      console.log('已停止捕获人脸图片');
    }
  },

  // 停止录音
  stopRecording() {
    const { recorderManager } = this.data;
    if (!recorderManager) return;

    // 停止捕获人脸图片
    this.stopCapturingFacialImages();

    recorderManager.stop();

    recorderManager.onStop((res) => {
      console.log('录音结束', res);
      this.setData({ isRecording: false, isCameraOpen: false });
      this.showToast('录音已停止');

      const { tempFilePath } = res;
      wx.cloud.uploadFile({
        cloudPath: `recordings/${Date.now()}_${Math.random().toString(36).substring(2)}.pcm`,
        filePath: tempFilePath,
        success: (uploadRes) => this.processRecording(uploadRes.fileID),
        fail: (err) => {
          console.error('录音上传失败', err);
          this.showToast('录音保存失败', 'error');
        }
      });
    });
  },

  // 开始手环数据监听
  startWristbandMonitoring() {
    const app = getApp();

    // 定时查询手环实时状态
    this.wristbandTimer = setInterval(() => {
      if (app.globalData.isLoggedIn) {
        wx.cloud.callFunction({
          name: 'receiveWristbandData',
          data: {
            action: 'getRealtimeStatus',
            openid: app.globalData.openid
          },
          success: (res) => {
            if (res.success && res.data) {
              const status = res.data;
              this.updateWristbandStatus(status);
            }
          },
          fail: (err) => {
            console.error('获取手环状态失败：', err);
          }
        });
      }
    }, 3000); // 每3秒查询一次
  },

  // 停止手环监听
  stopWristbandMonitoring() {
    if (this.wristbandTimer) {
      clearInterval(this.wristbandTimer);
      this.wristbandTimer = null;
    }
  },

  // 更新手环状态
  updateWristbandStatus(status) {
    if (!status) return;

    const updates = {
      wristbandConnected: true
    };

    // 心率数据
    if (status.heartRate) {
      updates.heartRate = status.heartRate.current;
    }

    // 紧张度
    if (status.skin_conductance) {
      updates.stressLevel = status.skin_conductance.tensionLevel;
    }

    // 实时反馈
    if (status.heartRate && status.heartRate.feedback) {
      updates.realtimeFeedback = status.heartRate.feedback.message;
    }

    this.setData(updates);
  },

  // 处理录音分析（使用多模态评估）
  processRecording(fileID) {
    const currentItem = this.data.practiceItems[this.data.currentIndex];
    const referenceSentence = currentItem.fullExample;
    const app = getApp();

    wx.showLoading({ title: '综合评估中...' });

    // 获取手环实时数据
    wx.cloud.callFunction({
      name: 'receiveWristbandData',
      data: {
        action: 'getRealtimeStatus',
        openid: app.globalData.openid
      },
      success: (wristRes) => {
        const wristbandData = wristRes.success ? wristRes.data : null;

        // 准备多模态评估数据
        const multimodalData = {
          voiceData: {
            recognitionText: referenceSentence, // 临时占位，实际应从ASR获取
            confidence: 0.85,
            audioDuration: 3.5,
            pauses: [0.8, 1.2, 0.6], // 示例停顿数据
            wordCount: referenceSentence.length
          },
          // 如果有人脸图片，传给图普API进行动态表情分析
          facialImageUrls: this.data.facialImageUrls.length > 0 ? this.data.facialImageUrls : undefined,
          // 默认的面部表情数据（图普API分析失败时使用）
          facialData: {
            emotions: {
              happy: 0.7,
              surprise: 0.1,
              neutral: 0.2
            },
            mouthOpenness: {
              current: 0.6,
              history: [0.5, 0.7, 0.6, 0.4, 0.8]
            },
            eyeContact: true
          },
          wristbandData: wristbandData || {
            heartRate: {
              current: this.data.heartRate || 72,
              baseline: 70
            },
            skinConductance: {
              average: 4.5,
              baseline: 5
            },
            movement: {
              intensity: 0.5,
              frequency: 0.6
            }
          },
          referenceText: referenceSentence
        };

        console.log('准备进行多模态评估，人脸图片数量：', this.data.facialImageUrls.length);

        // 调用多模态评估模型（会自动使用图普API分析人脸）
        wx.cloud.callFunction({
          name: 'multimodalRehabEvaluation',
          data: multimodalData,
          success: (res) => {
            wx.hideLoading();

            if (res.success) {
              const evaluationResult = res.result;

              // 更新多模态评分
              this.setData({
                multimodalScore: evaluationResult.totalScore,
                score: evaluationResult.totalScore
              });
              this.markTrainingCompleted(currentItem, evaluationResult.totalScore, referenceSentence);

              // 生成反馈内容
              this.generateMultimodalFeedback(evaluationResult, referenceSentence);

              // 显示各个维度的详细评分
              this.showDimensionScores(evaluationResult);
            } else {
              this.showToast('评估失败，请重试', 'error');
            }
          },
          fail: (err) => {
            wx.hideLoading();
            console.error('多模态评估失败：', err);
            this.showToast('评估失败，请重试', 'error');
          }
        });
      },
      fail: (err) => {
        wx.hideLoading();
        console.error('获取手环数据失败：', err);
        // 即使手环数据获取失败，也继续评估（不使用手环数据）
        this.fallbackEvaluation(fileID, referenceSentence);
      }
    });
  },

  // 降级评估（手环数据不可用时）
  fallbackEvaluation(fileID, referenceSentence) {
    wx.showLoading({ title: '评估中...' });

    wx.cloud.callFunction({
      name: 'speechService',
      data: {
        action: 'score',
        word: referenceSentence,
        answer: referenceSentence,
        voiceFilePath: fileID
      },
      success: (res) => {
        wx.hideLoading();
        
        const { feedback, score, recognitionText, dimensionScores } = res.result;
        
        // 评级逻辑
        let level = '';
        let analysis = '';
        if (score >= 90) {
          level = '    优秀★★★★★\n';
          analysis = ' 音准★★★★★\n    语音★★★★★\n    语调★★★★★\n';
        } else if (score >= 85) {
          level = '    良好★★★★☆\n';
          analysis = ' 音准★★★★☆\n    语音★★★☆☆\n    语调★★★★★\n';
        } else if (score >= 80) {
          level = '    良好★★★★☆\n';
          analysis = ' 音准★★★★☆\n    语音★★★★☆\n    语调★★★★☆\n';
        } else if (score >= 60) {
          level = '    一般★★★☆☆\n';
          analysis = ' 音准★★★★☆\n    语音★★☆☆☆\n    语调★★★☆☆\n';
        } else {
          level = '    较差★☆☆☆☆\n';
          analysis = ' 音准★☆☆☆☆\n    语音★☆☆☆☆\n    语调★☆☆☆☆\n';
        }

        // 语音反馈
        let pronunciationFeedback = `识别内容:\n ${recognitionText}\n参考完整语句:\n ${referenceSentence}\n评级:\n${level}${analysis}`;
        this.setData({ feedback: pronunciationFeedback, score });

        // 面部表情分析（降级处理）
        const facialAnalysis = '建议发音时保持自然表情，增强口型清晰度';
        this.setData({ facialAnalysis });

        // 综合反馈
        let comprehensiveFeedback = '';
        if (score >= 80) {
          comprehensiveFeedback = '你的发音非常出色，与完整语句的表达效果一致！';
        } else if (score < 60) {
          comprehensiveFeedback = '建议多模仿完整语句的发音和语气，同时保持积极的表情。';
        } else {
          comprehensiveFeedback = '可参考完整语句的节奏和情感表达，进一步提升练习效果。';
        }
        this.setData({ comprehensiveFeedback });

        // 停顿间隙分析（简化处理）
        const pauseFeedback = '建议参考完整语句的停顿节奏';
        this.setData({ pauseFeedback });

        // 合并反馈
        const feedbackText = [
          pronunciationFeedback,
          facialAnalysis ? `\n\n面部表情分析：${facialAnalysis}` : '',
          pauseFeedback ? `\n\n停顿间隙建议：${pauseFeedback}` : '',
          comprehensiveFeedback ? `\n\n综合建议：${comprehensiveFeedback}` : ''
        ].join('');
        this.setData({ feedback: feedbackText });

        // 更新练习数据
        const updatedPracticeItems = this.data.practiceItems.map((item, index) =>
          index === this.data.currentIndex
            ? { ...item, userAnswer: recognitionText, score, dimensionScores }
            : item
        );
        this.setData({ practiceItems: updatedPracticeItems });
        this.markTrainingCompleted(currentItem, score, recognitionText);
      },
      fail: err => {
        wx.hideLoading();
        console.error('语音比对失败', err);
        this.setData({ feedback: '语音识别失败，请重试' });
        this.showToast('语音识别失败', 'error');
      }
    });
  },

  // 生成多模态反馈内容
  generateMultimodalFeedback(evaluationResult, referenceSentence) {
    const { totalScore, recoveryLevel, dimensionScores, suggestions, confidence } = evaluationResult;

    let feedbackText = `综合评分：${totalScore} 分\n`;
    feedbackText += `康复等级：${recoveryLevel.label} ${recoveryLevel.stars}\n`;
    feedbackText += `评估置信度：${(confidence * 100).toFixed(0)}%\n\n`;

    // 各维度评分
    feedbackText += '【详细评分】\n';
    feedbackText += `🎤 发音准确度：${dimensionScores.pronunciation} 分\n`;
    feedbackText += `😊 面部表情：${dimensionScores.facial} 分\n`;
    feedbackText += `🎵 语音节奏：${dimensionScores.rhythm} 分\n`;
    feedbackText += `⌚ 生理状态：${dimensionScores.physiology} 分\n\n`;

    // 手环实时反馈
    if (this.data.realtimeFeedback) {
      feedbackText += '【实时状态】\n';
      feedbackText += `❤️ 心率：${this.data.heartRate} bpm\n`;
      feedbackText += `😰 紧张度：${this.data.stressLevel}\n`;
      feedbackText += `💡 提示：${this.data.realtimeFeedback}\n\n`;
    }

    // 个性化建议
    feedbackText += '【康复建议】\n';
    suggestions.forEach(suggestion => {
      const icons = {
        '发音': '🎤',
        '表情': '😊',
        '节奏': '🎵',
        '状态': '⌚',
        '综合': '📊'
      };
      feedbackText += `${icons[suggestion.category] || '💡'} ${suggestion.category}：${suggestion.suggestion}\n`;
    });

    this.setData({ feedback: feedbackText });
  },

  // 显示各维度评分（可选：用图表展示）
  showDimensionScores(evaluationResult) {
    const { dimensionScores } = evaluationResult;
    console.log('各维度评分：', dimensionScores);
    // 这里可以集成图表库（如 ECharts）展示各维度评分
    // 暂时只在反馈文本中展示
  }
});
