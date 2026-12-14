// 云函数入口文件
const cloud = require('wx-server-sdk')
const request = require('request-promise')

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
})

// 图普科技API配置
const TUPUTECH_CONFIG = {
  appId: process.env.TUPUTECH_APP_ID || '',
  apiKey: process.env.TUPUTECH_API_KEY || '',
  baseUrl: 'https://api.tuputech.com/v3/recognition'
}

// 图普科技人脸特征分析API调用
class TupuTechFaceAnalyzer {
  constructor() {
    this.appId = TUPUTECH_CONFIG.appId
    this.apiKey = TUPUTECH_CONFIG.apiKey
  }

  // 调用图普科技人脸表情识别API
  async analyzeFacialExpression(imageUrl) {
    try {
      if (!this.appId || !this.apiKey) {
        console.warn('图普人脸分析服务尚未配置，跳过该维度');
        return null;
      }
      const options = {
        method: 'POST',
        uri: `${TUPUTECH_CONFIG.baseUrl}/face_expression_recognition`,
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          app_id: this.appId,
          timestamp: Math.floor(Date.now() / 1000),
          nonce: Math.random().toString(36).substring(7),
          image: {
            url: imageUrl
          },
          // 启用多个标签组合分析
          tags: ['emotion', 'mouth_state', 'eye_state', 'head_pose', 'facial_features']
        }),
        json: false
      }

      const response = await request(options)
      const result = JSON.parse(response)

      if (result.code === 0 && result.data && result.data.length > 0) {
        return this.formatFaceAnalysisResult(result.data[0])
      } else {
        console.error('图普API返回错误：', result)
        return null
      }
    } catch (error) {
      console.error('图普API调用失败：', error)
      return null
    }
  }

  // 格式化人脸分析结果
  formatFaceAnalysisResult(faceData) {
    const labels = faceData.labels || {}
    const emotions = labels.emotion || {}
    const mouth = labels.mouth_state || {}
    const eyes = labels.eye_state || {}
    const headPose = labels.head_pose || {}

    // 计算积极情绪得分（快乐、惊讶、平静）
    const positiveEmotions = {
      happy: emotions.happy?.probability || 0,
      surprise: emotions.surprise?.probability || 0,
      neutral: emotions.neutral?.probability || 0
    }

    // 计算消极情绪得分
    const negativeEmotions = {
      sad: emotions.sad?.probability || 0,
      angry: emotions.angry?.probability || 0,
      fear: emotions.fear?.probability || 0,
      disgust: emotions.disgust?.probability || 0
    }

    // 嘴巴开合度评估
    const mouthOpenness = {
      isOpen: mouth.open?.probability > 0.5 || false,
      openScore: mouth.open?.probability || 0,
      closeScore: mouth.close?.probability || 0,
      smileScore: mouth.smile?.probability || 0,
      // 开合幅度（根据概率估算）
      amplitude: Math.abs((mouth.open?.probability || 0) - (mouth.close?.probability || 0))
    }

    // 眼神接触评估
    const eyeContact = {
      open: eyes.open?.probability || 0,
      close: eyes.close?.probability || 0,
      blink: eyes.blink?.probability || 0,
      // 判断是否保持眼神接触
      hasEyeContact: (eyes.open?.probability || 0) > 0.7
    }

    // 头部姿态评估（用于判断专注度）
    const headPoseScore = {
      pitch: headPose.pitch?.value || 0,     // 俯仰角
      yaw: headPose.yaw?.value || 0,        // 偏航角
      roll: headPose.roll?.value || 0,      // 翻滚角
      // 判断头部姿态是否正常（正对摄像头）
      isNormal: Math.abs(headPose.pitch?.value || 0) < 30 && 
                 Math.abs(headPose.yaw?.value || 0) < 30
    }

    // 人脸特征细节
    const facialFeatures = labels.facial_features || {}

    return {
      emotions: {
        ...positiveEmotions,
        ...negativeEmotions,
        dominant: this.getDominantEmotion(emotions)
      },
      mouthOpenness,
      eyeContact,
      headPose: headPoseScore,
      facialFeatures: {
        hasBeard: facialFeatures.beard?.probability > 0.5 || false,
        hasGlasses: facialFeatures.glasses?.probability > 0.5 || false,
        hasMask: facialFeatures.mask?.probability > 0.5 || false,
        faceQuality: faceData.quality || 0
      },
      timestamp: Date.now(),
      confidence: faceData.confidence || 0.8
    }
  }

  // 获取主要情绪
  getDominantEmotion(emotions) {
    let maxProbability = 0
    let dominantEmotion = 'neutral'

    for (const [emotion, data] of Object.entries(emotions)) {
      if (data.probability > maxProbability) {
        maxProbability = data.probability
        dominantEmotion = emotion
      }
    }

    return dominantEmotion
  }

  // 基于多帧数据计算动态表情分析
  async analyzeDynamicExpression(imageUrls) {
    if (!imageUrls || imageUrls.length === 0) {
      return null
    }

    const analyses = []
    
    // 并发分析所有帧
    const promises = imageUrls.map(url => this.analyzeFacialExpression(url))
    const results = await Promise.all(promises)

    // 过滤有效结果
    const validResults = results.filter(r => r !== null)
    
    if (validResults.length === 0) {
      return null
    }

    // 计算表情动态变化
    return this.calculateDynamicMetrics(validResults)
  }

  // 计算动态表情指标
  calculateDynamicMetrics(frameAnalyses) {
    const emotions = {
      happy: [],
      surprise: [],
      neutral: [],
      sad: [],
      angry: []
    }

    const mouthHistory = []
    const eyeContactHistory = []

    // 收集所有帧的数据
    frameAnalyses.forEach(frame => {
      emotions.happy.push(frame.emotions.happy)
      emotions.surprise.push(frame.emotions.surprise)
      emotions.neutral.push(frame.emotions.neutral)
      emotions.sad.push(frame.emotions.sad)
      emotions.angry.push(frame.emotions.angry)
      mouthHistory.push(frame.mouthOpenness.amplitude)
      eyeContactHistory.push(frame.eyeContact.hasEyeContact ? 1 : 0)
    })

    // 计算平均情绪
    const avgEmotions = {
      happy: this.average(emotions.happy),
      surprise: this.average(emotions.surprise),
      neutral: this.average(emotions.neutral),
      sad: this.average(emotions.sad),
      angry: this.average(emotions.angry)
    }

    // 计算嘴部动作规律性
    const mouthRegularities = this.calculateRegularity(mouthHistory)
    
    // 计算眼神接触稳定性
    const eyeStability = this.average(eyeContactHistory)

    return {
      emotions: avgEmotions,
      mouthOpenness: {
        current: mouthHistory[mouthHistory.length - 1] || 0,
        history: mouthHistory,
        regularity: mouthRegularities
      },
      eyeContact: eyeStability > 0.7,
      dynamicScore: this.calculateDynamicScore(avgEmotions, mouthRegularities, eyeStability)
    }
  }

  // 辅助方法：计算平均值
  average(arr) {
    if (!arr || arr.length === 0) return 0
    return arr.reduce((sum, val) => sum + val, 0) / arr.length
  }

  // 辅助方法：计算规律性（方差倒数）
  calculateRegularity(arr) {
    if (!arr || arr.length === 0) return 0
    const mean = this.average(arr)
    const variance = arr.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / arr.length
    return Math.max(0, 1 - variance)
  }

  // 辅助方法：计算动态综合得分
  calculateDynamicScore(emotions, mouthRegularity, eyeStability) {
    const positiveScore = emotions.happy + emotions.surprise + emotions.neutral
    const negativeScore = emotions.sad + emotions.angry
    
    const emotionScore = Math.max(0, positiveScore - negativeScore)
    const mouthScore = mouthRegularity
    const eyeScore = eyeStability

    return (emotionScore * 0.5 + mouthScore * 0.3 + eyeScore * 0.2) * 100
  }
}

// 多模态康复评估模型
class MultimodalRehabModel {
  constructor() {
    // 图普人脸分析器
    this.faceAnalyzer = new TupuTechFaceAnalyzer()

    // 评估权重配置
    this.weights = {
      pronunciation: 0.4,    // 发音准确度权重 40%
      facialExpression: 0.35,  // 面部表情权重 35%
      rhythm: 0.15,           // 语音节奏权重 15%
      physiology: 0.10          // 生理指标（手环）权重 10%
    }

    // 康复等级标准
    this.recoveryLevels = {
      excellent: { minScore: 90, label: '优秀', stars: '★★★★★' },
      good: { minScore: 80, label: '良好', stars: '★★★★☆' },
      moderate: { minScore: 60, label: '中等', stars: '★★★☆☆' },
      poor: { minScore: 0, label: '需加强', stars: '★★☆☆☆' }
    }
  }

  // 多模态综合评估
  async evaluate(multimodalData) {
    const {
      voiceData,      // 语音数据
      facialData,     // 面部表情数据
      facialImageUrl, // 人脸图片URL（优先使用图普API分析）
      facialImageUrls,// 人脸图片URL数组（用于动态分析）
      wristbandData,  // 手环数据
      referenceText   // 参考文本
    } = multimodalData

    // 1. 发音评估
    const pronunciationScore = this.evaluatePronunciation(voiceData, referenceText)

    // 2. 面部表情评估（优先使用图普API）
    let facialScore = 70
    let detailedFacialData = facialData
    
    // 如果提供了人脸图片URL，使用图普API分析
    if (facialImageUrls && facialImageUrls.length > 0) {
      try {
        const faceAnalysis = await this.faceAnalyzer.analyzeDynamicExpression(facialImageUrls)
        if (faceAnalysis) {
          detailedFacialData = faceAnalysis
          facialScore = this.evaluateTupuFacialExpression(faceAnalysis)
        }
      } catch (error) {
        console.error('图普API分析失败，使用默认数据：', error)
        facialScore = this.evaluateFacialExpression(facialData)
      }
    } else if (facialImageUrl) {
      try {
        const faceAnalysis = await this.faceAnalyzer.analyzeFacialExpression(facialImageUrl)
        if (faceAnalysis) {
          detailedFacialData = faceAnalysis
          facialScore = this.evaluateTupuFacialExpression(faceAnalysis)
        }
      } catch (error) {
        console.error('图普API分析失败，使用默认数据：', error)
        facialScore = this.evaluateFacialExpression(facialData)
      }
    } else {
      facialScore = this.evaluateFacialExpression(facialData)
    }

    // 3. 语音节奏评估
    const rhythmScore = this.evaluateRhythm(voiceData)

    // 4. 生理指标评估（手环数据）
    const physiologyScore = this.evaluatePhysiology(wristbandData)

    // 5. 综合评分计算
    const totalScore = Math.round(
      pronunciationScore * this.weights.pronunciation +
      facialScore * this.weights.facialExpression +
      rhythmScore * this.weights.rhythm +
      physiologyScore * this.weights.physiology
    )

    // 6. 生成康复建议
    const suggestions = this.generateRehabilitationSuggestions({
      pronunciationScore,
      facialScore,
      rhythmScore,
      physiologyScore,
      totalScore,
      facialDetails: detailedFacialData // 包含详细的表情数据
    })

    // 7. 判断康复等级
    const recoveryLevel = this.getRecoveryLevel(totalScore)

    return {
      totalScore,
      recoveryLevel,
      dimensionScores: {
        pronunciation: pronunciationScore,
        facial: facialScore,
        rhythm: rhythmScore,
        physiology: physiologyScore
      },
      suggestions,
      confidence: this.calculateConfidence(voiceData, detailedFacialData, wristbandData),
      facialAnalysis: detailedFacialData // 返回详细的表情分析数据
    }
  }

  // 基于图普API结果的面部表情评估
  evaluateTupuFacialExpression(faceAnalysis) {
    if (!faceAnalysis) return 70

    const { emotions, mouthOpenness, eyeContact, headPose, dynamicScore } = faceAnalysis

    // 积极情绪得分（快乐、惊讶、平静）
    const positiveScore = (emotions.happy || 0) * 100 + 
                          (emotions.surprise || 0) * 90 +
                          (emotions.neutral || 0) * 80

    // 消极情绪扣分
    const negativePenalty = (emotions.sad || 0) * 50 + 
                            (emotions.angry || 0) * 60 +
                            (emotions.fear || 0) * 50

    // 嘴部动作得分（评估发音时的口型变化）
    let mouthScore = 70
    if (mouthOpenness && mouthOpenness.history) {
      // 评估嘴部动作的幅度和规律性
      const amplitudeScore = Math.min(100, (mouthOpenness.amplitude || 0) * 200)
      const regularityScore = (mouthOpenness.regularity || 0) * 100
      mouthScore = (amplitudeScore * 0.6 + regularityScore * 0.4)
    }

    // 眼神接触得分
    const eyeScore = (eyeContact ? 85 : 65)

    // 头部姿态得分（正对摄像头得分更高）
    const headPoseScore = (headPose && headPose.isNormal) ? 90 : 70

    // 综合表情得分
    let finalScore = (positiveScore * 0.4 - negativePenalty + mouthScore * 0.3 + eyeScore * 0.2 + headPoseScore * 0.1)
    
    // 如果有动态分析结果，综合考虑
    if (dynamicScore !== undefined) {
      finalScore = finalScore * 0.6 + dynamicScore * 0.4
    }

    return Math.max(0, Math.min(100, Math.round(finalScore)))
  }

  // 发音评估
  evaluatePronunciation(voiceData, referenceText) {
    const { recognitionText, confidence, audioDuration } = voiceData

    // 文本相似度计算
    const similarity = this.calculateTextSimilarity(recognitionText, referenceText)

    // 发音清晰度评分
    const clarityScore = confidence || 0.8

    // 时长合理性评分（参考文本长度和正常语速）
    const expectedDuration = referenceText.length * 0.15 // 每字约0.15秒
    const durationScore = 1 - Math.abs(audioDuration - expectedDuration) / expectedDuration
    const normalizedDuration = Math.max(0, Math.min(1, durationScore))

    // 综合发音评分
    return Math.round((similarity * 0.6 + clarityScore * 0.3 + normalizedDuration * 0.1) * 100)
  }

  // 面部表情评估
  evaluateFacialExpression(facialData) {
    if (!facialData || !facialData.emotions) return 70 // 无数据时给及格分

    const { emotions, mouthOpenness, eyeContact } = facialData

    // 积极情绪占比
    const positiveEmotions = emotions.happy + emotions.surprise + emotions.neutral
    const emotionScore = Math.min(100, positiveEmotions * 100)

    // 嘴巴开合度（评估发音时的口型）
    const mouthScore = this.evaluateMouthMovement(mouthOpenness)

    // 眼神接触（评估专注度）
    const eyeScore = eyeContact ? 85 : 60

    // 综合表情评分
    return Math.round(emotionScore * 0.5 + mouthScore * 0.3 + eyeScore * 0.2)
  }

  // 嘴部动作评估
  evaluateMouthMovement(mouthOpenness) {
    if (!mouthOpenness) return 60

    // 评估嘴巴开合的规律性
    const variance = this.calculateVariance(mouthOpenness.history)
    const regularity = Math.max(0, 1 - variance / 0.3) // 方差越小越规律

    // 评估开合幅度
    const amplitude = Math.max(...mouthOpenness.history)
    const amplitudeScore = Math.min(1, amplitude / 0.5) // 正常开合幅度

    return Math.round((regularity * 0.6 + amplitudeScore * 0.4) * 100)
  }

  // 语音节奏评估
  evaluateRhythm(voiceData) {
    if (!voiceData || !voiceData.pauses) return 70

    const { pauses, audioDuration, wordCount } = voiceData

    // 停顿次数合理性（每句话3-5次停顿为宜）
    const expectedPauses = Math.max(1, Math.floor(wordCount / 3))
    const pauseCountScore = 1 - Math.abs(pauses.length - expectedPauses) / expectedPauses
    const normalizedPauseCount = Math.max(0, Math.min(1, pauseCountScore))

    // 停顿时长合理性（每次停顿0.3-0.8秒为宜）
    const validPauses = pauses.filter(p => p >= 0.3 && p <= 0.8)
    const pauseDurationScore = validPauses.length / pauses.length || 0.8

    // 节奏稳定性（评估停顿间隔的一致性）
    const rhythmStability = this.calculateRhythmStability(pauses)

    return Math.round(
      (normalizedPauseCount * 0.4 + pauseDurationScore * 0.3 + rhythmStability * 0.3) * 100
    )
  }

  // 生理指标评估（手环数据）
  evaluatePhysiology(wristbandData) {
    if (!wristbandData) return 70 // 无数据时给及格分

    const { heartRate, skinConductance, movement } = wristbandData

    // 心率评估（保持平稳）
    const heartRateScore = this.evaluateHeartRate(heartRate)

    // 皮肤电导评估（评估紧张程度）
    const edaScore = this.evaluateSkinConductance(skinConductance)

    // 运动幅度评估（评估练习时的积极性）
    const movementScore = this.evaluateMovement(movement)

    return Math.round(heartRateScore * 0.4 + edaScore * 0.3 + movementScore * 0.3)
  }

  // 心率评估
  evaluateHeartRate(heartRate) {
    if (!heartRate) return 70

    // 正常静息心率范围 60-100
    const targetRange = { min: 60, max: 100 }
    const variance = heartRate.current - heartRate.baseline
    const stabilityScore = 1 - Math.abs(variance) / 20

    // 心率在正常范围内且平稳
    if (heartRate.current >= targetRange.min && heartRate.current <= targetRange.max) {
      return Math.max(0, Math.min(100, stabilityScore * 100))
    }
    return Math.max(0, Math.min(100, (1 - variance / 30) * 100))
  }

  // 皮肤电导评估
  evaluateSkinConductance(skinConductance) {
    if (!skinConductance) return 70

    // 皮肤电导较低表示放松，较高表示紧张
    const { average, baseline } = skinConductance
    const stressLevel = Math.abs(average - baseline) / baseline

    // 压力越小分数越高
    return Math.max(0, Math.min(100, (1 - stressLevel) * 100))
  }

  // 运动幅度评估
  evaluateMovement(movement) {
    if (!movement) return 70

    // 适当的运动表示积极参与
    const { intensity, frequency } = movement

    // 运动强度适中得分高
    const intensityScore = Math.max(0, Math.min(100, (1 - Math.abs(intensity - 0.5) / 0.5) * 100))

    // 运动频率适中得分高
    const frequencyScore = Math.max(0, Math.min(100, frequency * 100))

    return Math.round((intensityScore + frequencyScore) / 2)
  }

  // 生成康复建议
  generateRehabilitationSuggestions(scores) {
    const { pronunciationScore, facialScore, rhythmScore, physiologyScore, totalScore, facialDetails } = scores

    const suggestions = []

    // 发音建议
    if (pronunciationScore < 70) {
      suggestions.push({
        category: '发音',
        suggestion: '建议多听标准发音，注意舌位和口型，慢速跟读练习'
      })
    } else if (pronunciationScore >= 70 && pronunciationScore < 85) {
      suggestions.push({
        category: '发音',
        suggestion: '发音基本准确，注意细节发音和连读技巧'
      })
    } else {
      suggestions.push({
        category: '发音',
        suggestion: '发音优秀，继续保持'
      })
    }

    // 面部表情建议（基于图普API的详细分析）
    if (facialDetails && facialDetails.emotions) {
      const dominantEmotion = facialDetails.emotions.dominant || 'neutral'
      
      if (dominantEmotion === 'sad' || dominantEmotion === 'angry' || dominantEmotion === 'fear') {
        suggestions.push({
          category: '表情',
          suggestion: `检测到表情为${this.translateEmotion(dominantEmotion)}，建议练习时保持积极、自然的表情`
        })
      } else if (dominantEmotion === 'neutral') {
        suggestions.push({
          category: '表情',
          suggestion: '表情较为平静，可以尝试添加更丰富的情感表达'
        })
      } else if (dominantEmotion === 'happy') {
        suggestions.push({
          category: '表情',
          suggestion: '表情非常积极自然，与语音配合默契'
        })
      } else {
        suggestions.push({
          category: '表情',
          suggestion: '表情较为自然，可以更生动一些'
        })
      }

      // 嘴部动作建议
      if (facialDetails.mouthOpenness && facialDetails.mouthOpenness.regularity !== undefined) {
        if (facialDetails.mouthOpenness.regularity < 0.5) {
          suggestions.push({
            category: '口型',
            suggestion: '嘴部动作不够规律，建议对着镜子练习发音时的口型变化'
          })
        }
      }

      // 眼神接触建议
      if (!facialDetails.eyeContact) {
        suggestions.push({
          category: '眼神',
          suggestion: '建议练习时保持正视前方，提升专注度和表达效果'
        })
      }

      // 头部姿态建议
      if (facialDetails.headPose && !facialDetails.headPose.isNormal) {
        suggestions.push({
          category: '姿态',
          suggestion: '建议保持正对摄像头的姿态，这样可以更好地配合语音表达'
        })
      }
    } else {
      // 默认表情建议（没有详细数据时）
      if (facialScore < 70) {
        suggestions.push({
          category: '表情',
          suggestion: '建议对着镜子练习，保持自然的面部表情，适当配合口型'
        })
      } else if (facialScore >= 70 && facialScore < 85) {
        suggestions.push({
          category: '表情',
          suggestion: '表情较为自然，可以更生动一些'
        })
      } else {
        suggestions.push({
          category: '表情',
          suggestion: '表情很棒，与语音配合默契'
        })
      }
    }

    // 节奏建议
    if (rhythmScore < 70) {
      suggestions.push({
        category: '节奏',
        suggestion: '注意控制语速和停顿，模仿标准朗读的节奏'
      })
    } else if (rhythmScore >= 70 && rhythmScore < 85) {
      suggestions.push({
        category: '节奏',
        suggestion: '节奏基本合理，注意断句位置'
      })
    } else {
      suggestions.push({
        category: '节奏',
        suggestion: '节奏掌握很好'
      })
    }

    // 生理状态建议（基于手环）
    if (physiologyScore < 70) {
      suggestions.push({
        category: '状态',
        suggestion: '建议练习前深呼吸放松，保持平稳的心态和呼吸'
      })
    } else {
      suggestions.push({
        category: '状态',
        suggestion: '身心状态良好，练习效果最佳'
      })
    }

    // 综合建议
    if (totalScore >= 90) {
      suggestions.push({
        category: '综合',
        suggestion: '康复效果显著！各项指标优秀，建议增加练习难度'
      })
    } else if (totalScore >= 70) {
      suggestions.push({
        category: '综合',
        suggestion: '康复进展良好，继续保持练习'
      })
    } else if (totalScore >= 50) {
      suggestions.push({
        category: '综合',
        suggestion: '需要加强练习，建议每天练习30分钟以上'
      })
    } else {
      suggestions.push({
        category: '综合',
        suggestion: '康复初期，建议配合专业指导进行基础练习'
      })
    }

    return suggestions
  }

  // 获取康复等级
  getRecoveryLevel(score) {
    if (score >= this.recoveryLevels.excellent.minScore) {
      return this.recoveryLevels.excellent
    } else if (score >= this.recoveryLevels.good.minScore) {
      return this.recoveryLevels.good
    } else if (score >= this.recoveryLevels.moderate.minScore) {
      return this.recoveryLevels.moderate
    } else {
      return this.recoveryLevels.poor
    }
  }

  // 计算置信度
  calculateConfidence(voiceData, facialData, wristbandData) {
    let confidence = 0
    let totalWeight = 0

    if (voiceData && voiceData.recognitionText) {
      confidence += voiceData.confidence || 0.8 * 0.5
      totalWeight += 0.5
    }

    if (facialData && facialData.emotions) {
      confidence += 0.7 * 0.3
      totalWeight += 0.3
    }

    if (wristbandData) {
      confidence += 0.6 * 0.2
      totalWeight += 0.2
    }

    return totalWeight > 0 ? (confidence / totalWeight).toFixed(2) : 0.5
  }

  // 辅助方法：文本相似度
  calculateTextSimilarity(text1, text2) {
    // 简化的编辑距离算法
    const len1 = text1.length
    const len2 = text2.length
    const matrix = Array(len1 + 1).fill().map(() => Array(len2 + 1).fill(0))

    for (let i = 0; i <= len1; i++) matrix[i][0] = i
    for (let j = 0; j <= len2; j++) matrix[0][j] = j

    for (let i = 1; i <= len1; i++) {
      for (let j = 1; j <= len2; j++) {
        const cost = text1[i - 1] === text2[j - 1] ? 0 : 1
        matrix[i][j] = Math.min(
          matrix[i - 1][j] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j - 1] + cost
        )
      }
    }

    return 1 - matrix[len1][len2] / Math.max(len1, len2)
  }

  // 辅助方法：计算方差
  calculateVariance(arr) {
    if (!arr || arr.length === 0) return 0
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length
    return arr.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / arr.length
  }

  // 辅助方法：节奏稳定性
  calculateRhythmStability(pauses) {
    if (!pauses || pauses.length < 2) return 0.8
    const variance = this.calculateVariance(pauses)
    return Math.max(0, 1 - variance / 0.5)
  }

  // 辅助方法：情绪翻译
  translateEmotion(emotion) {
    const emotionMap = {
      'happy': '开心',
      'sad': '悲伤',
      'angry': '生气',
      'fear': '恐惧',
      'surprise': '惊讶',
      'disgust': '厌恶',
      'neutral': '平静'
    }
    return emotionMap[emotion] || emotion
  }
}

// 云函数主入口
exports.main = async (event) => {
  const model = new MultimodalRehabModel()
  const { action, ...data } = event

  try {
    // 支持多种操作类型
    if (action === 'analyzeFacialExpression') {
      // 单独分析人脸表情
      const { imageUrl } = data
      const faceAnalyzer = new TupuTechFaceAnalyzer()
      const result = await faceAnalyzer.analyzeFacialExpression(imageUrl)
      
      return {
        success: true,
        data: result
      }
    } else if (action === 'analyzeDynamicExpression') {
      // 动态表情分析（多帧）
      const { imageUrls } = data
      const faceAnalyzer = new TupuTechFaceAnalyzer()
      const result = await faceAnalyzer.analyzeDynamicExpression(imageUrls)
      
      return {
        success: true,
        data: result
      }
    } else {
      // 综合多模态评估
      const result = await model.evaluate(event)
      
      return {
        success: true,
        result
      }
    }
  } catch (error) {
    console.error('多模态评估失败：', error)
    return {
      success: false,
      error: error.message
    }
  }
}
